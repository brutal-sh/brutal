//! Observe main-frame navigation while preserving Wry's delegate and policies.
use dispatch2::{run_on_main, MainThreadBound};
use objc2::{
    define_class, ffi, msg_send,
    rc::Retained,
    runtime::{AnyObject, Bool, NSObject, ProtocolObject, Sel},
    sel, DefinedClass, MainThreadOnly, Message,
};
use objc2_app_kit::NSEventModifierFlags;
use objc2_foundation::{
    ns_string, NSError, NSObjectProtocol, NSURLErrorCancelled, NSURLErrorDomain,
    NSURLErrorFailingURLErrorKey, NSURL,
};
use objc2_web_kit::{
    WKNavigation, WKNavigationAction, WKNavigationActionPolicy, WKNavigationDelegate,
    WKNavigationResponse, WKNavigationResponsePolicy, WKNavigationType, WKWebView,
};
use std::{
    cell::{Cell, RefCell},
    ptr,
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc,
    },
};
use tauri::{Emitter, EventTarget, Manager, Webview};
use tokio::sync::oneshot;
use url::{Origin, Url};

use super::{
    canvas::canvas_browser_target,
    dock_history::{DockHistory, DockSetup, RestartEntry, RestartHistory},
    dock_resume::Scroll,
    viewport,
    worktrees::WorktreePreviews,
};

mod history;
mod lifecycle;
mod page;
mod policy;
pub(super) use history::*;
pub(super) use lifecycle::*;
pub(super) use page::*;

type ResponseHandler = block2::Block<dyn Fn(WKNavigationResponsePolicy)>;

const EMPTY_PAGE_URL: &str = "about:blank";

struct NavigationState {
    original: Retained<ProtocolObject<dyn WKNavigationDelegate>>,
    navigation: RefCell<Option<Retained<WKNavigation>>>,
    revision: Arc<AtomicU64>,
    sidebar_revision: Arc<AtomicU64>,
    closing: Cell<bool>,
    close_committed: RefCell<Option<oneshot::Sender<()>>>,
    failed: RefCell<Option<Url>>,
    committed_page_ready: Cell<bool>,
    initial_scroll: RefCell<Option<Scroll>>,
    dock_history: Option<RefCell<DockHistory>>,
    playback_suspended: Cell<bool>,
    editor_dev_url: Option<Url>,
    approved_origin: Option<Origin>,
    approved_target: Option<Url>,
    worktree: Option<(WorktreePreviews, String)>,
    report: Box<dyn Fn(&'static str)>,
    open_link: Option<Box<dyn Fn(Url)>>,
}

define_class!(
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[ivars = NavigationState]
    struct CanvasNavigation;

    unsafe impl NSObjectProtocol for CanvasNavigation {
        #[unsafe(method(respondsToSelector:))]
        fn responds(&self, selector: Sel) -> Bool {
            let own: Bool = unsafe { msg_send![super(self), respondsToSelector: selector] };
            Bool::new(own.as_bool() || self.ivars().original.respondsToSelector(selector))
        }
    }

    impl CanvasNavigation {
        #[unsafe(method_id(forwardingTargetForSelector:))]
        fn forward(&self, _selector: Sel) -> Retained<AnyObject> {
            unsafe { Retained::cast_unchecked(self.ivars().original.clone()) }
        }
    }

    unsafe impl WKNavigationDelegate for CanvasNavigation {
        #[unsafe(method(webView:decidePolicyForNavigationAction:decisionHandler:))]
        fn action_policy(
            &self,
            view: &WKWebView,
            action: &WKNavigationAction,
            handler: &block2::Block<dyn Fn(WKNavigationActionPolicy)>,
        ) {
            let state = self.ivars();
            if state.closing.get() {
                let blank = unsafe {
                    action.targetFrame().is_some_and(|frame| frame.isMainFrame())
                        && action.request().URL()
                            .and_then(|url| url.absoluteString())
                            .is_some_and(|url| url.to_string() == EMPTY_PAGE_URL)
                };
                handler.call((if blank {
                    WKNavigationActionPolicy::Allow
                } else {
                    WKNavigationActionPolicy::Cancel
                },));
                return;
            }
            state.record_request(action);
            if state.open_command_link(action, handler) {
                return;
            }
            if state.original.respondsToSelector(sel!(
                webView:decidePolicyForNavigationAction:decisionHandler:
            )) {
                unsafe {
                    state.original.webView_decidePolicyForNavigationAction_decisionHandler(
                        view, action, handler,
                    )
                };
            } else {
                handler.call((WKNavigationActionPolicy::Allow,));
            }
        }

        #[unsafe(method(webView:decidePolicyForNavigationResponse:decisionHandler:))]
        fn response_policy(
            &self,
            view: &WKWebView,
            response: &WKNavigationResponse,
            handler: &ResponseHandler,
        ) {
            let state = self.ivars();
            if state.closing.get() {
                let blank = unsafe {
                    response.isForMainFrame()
                        && response.response().URL()
                            .and_then(|url| url.absoluteString())
                            .is_some_and(|url| url.to_string() == EMPTY_PAGE_URL)
                };
                handler.call((if blank {
                    WKNavigationResponsePolicy::Allow
                } else {
                    WKNavigationResponsePolicy::Cancel
                },));
                return;
            }
            if state.approved_origin.is_some() && unsafe { response.isForMainFrame() } {
                let target = unsafe { response.response().URL() }
                    .and_then(|url| url.absoluteString())
                    .and_then(|url| {
                        canvas_browser_target(
                            &url.to_string(),
                            state.editor_dev_url.as_ref(),
                            state.approved_origin.as_ref(),
                        )
                        .ok()
                    });
                let Some(target) = target else {
                    self.reject_response(state.approved_target.clone(), handler);
                    return;
                };
                if let Some(worktree) = state.worktree.clone() {
                    self.check_worktree_response(view, response, handler, target, worktree);
                    return;
                }
            }
            self.forward_response(view, response, handler);
        }

        #[unsafe(method(webView:didStartProvisionalNavigation:))]
        fn started(&self, view: &WKWebView, navigation: Option<&WKNavigation>) {
            if self.ivars().closing.get() {
                return;
            }
            if self.ivars().navigation.borrow().is_some() {
                self.ivars().initial_scroll.take();
            }
            self.ivars().revision.fetch_add(1, Ordering::SeqCst);
            super::canvas_input::navigation_started(view);
            *self.ivars().navigation.borrow_mut() = navigation.map(|nav| nav.retain());
            self.ivars().failed.borrow_mut().take();
            (self.ivars().report)("loading");
            let original = &self.ivars().original;
            if original.respondsToSelector(sel!(webView:didStartProvisionalNavigation:)) {
                unsafe { original.webView_didStartProvisionalNavigation(view, navigation) };
            }
        }

        #[unsafe(method(webView:didCommitNavigation:))]
        fn committed(&self, view: &WKWebView, navigation: Option<&WKNavigation>) {
            let state = self.ivars();
            if state.closing.get() {
                let blank = unsafe { view.URL() }
                    .and_then(|url| url.absoluteString())
                    .is_some_and(|url| url.to_string() == EMPTY_PAGE_URL);
                if blank {
                    if let Some(committed) = state.close_committed.borrow_mut().take() {
                        let _ = committed.send(());
                    }
                }
                return;
            }
            if self.matches(navigation) {
                state.committed_page_ready.set(false);
            }
            let original = &state.original;
            if original.respondsToSelector(sel!(webView:didCommitNavigation:)) {
                unsafe { original.webView_didCommitNavigation(view, navigation) };
            }
        }

        #[unsafe(method(webView:didFinishNavigation:))]
        fn finished(&self, view: &WKWebView, navigation: Option<&WKNavigation>) {
            if self.ivars().closing.get() {
                return;
            }
            if self.matches(navigation) {
                self.ivars().navigation.borrow_mut().take();
                if let Some(history) = &self.ivars().dock_history {
                    history.borrow_mut().observe_commit(view);
                }
                if let Some(scroll) = self.ivars().initial_scroll.take() {
                    scroll.apply_native(view, self.mtm());
                }
                self.ivars().committed_page_ready.set(true);
                self.ivars().failed.borrow_mut().take();
                (self.ivars().report)("ready");
            }
            let original = &self.ivars().original;
            if original.respondsToSelector(sel!(webView:didFinishNavigation:)) {
                unsafe { original.webView_didFinishNavigation(view, navigation) };
            }
        }

        #[unsafe(method(webView:didFailProvisionalNavigation:withError:))]
        fn failed_provisional(&self, view: &WKWebView, navigation: Option<&WKNavigation>, error: &NSError) {
            self.failed(navigation, error);
            let original = &self.ivars().original;
            if original.respondsToSelector(sel!(webView:didFailProvisionalNavigation:withError:)) {
                unsafe { original.webView_didFailProvisionalNavigation_withError(view, navigation, error) };
            }
        }

        #[unsafe(method(webView:didFailNavigation:withError:))]
        fn failed_committed(&self, view: &WKWebView, navigation: Option<&WKNavigation>, error: &NSError) {
            self.failed(navigation, error);
            let original = &self.ivars().original;
            if original.respondsToSelector(sel!(webView:didFailNavigation:withError:)) {
                unsafe { original.webView_didFailNavigation_withError(view, navigation, error) };
            }
        }
    }
);

static DELEGATE_KEY: u8 = 0;

fn delegate(native: &WKWebView) -> Option<&CanvasNavigation> {
    // The associated object is a CanvasNavigation and lives as long as this view.
    unsafe {
        ffi::objc_getAssociatedObject(
            ptr::from_ref(native).cast(),
            ptr::from_ref(&DELEGATE_KEY).cast(),
        )
        .cast::<CanvasNavigation>()
        .as_ref()
    }
}
