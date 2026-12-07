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
            if let Some(dock_history) = &state.dock_history {
                let request = unsafe { action.request() };
                if unsafe { action.targetFrame() }.is_some_and(|frame| unsafe { frame.isMainFrame() })
                {
                    let target = request.HTTPMethod()
                        .filter(|method| method.to_string() == "GET")
                        .and_then(|_| request.URL())
                        .and_then(|url| url.absoluteString())
                        .and_then(|url| super::dock_resume::restart_target(
                            &url.to_string(), state.editor_dev_url.as_ref()
                        ));
                    dock_history.borrow_mut().set_request(target, unsafe { action.navigationType() });
                }
            }
            if let Some(open_link) = &state.open_link {
                let command_link = unsafe {
                    action.navigationType() == WKNavigationType::LinkActivated
                        && action.modifierFlags().contains(NSEventModifierFlags::Command)
                        && !action.shouldPerformDownload()
                };
                if command_link {
                    let url = unsafe { action.request().URL() }.and_then(|url| url.absoluteString());
                    let target = url.and_then(|url| {
                        canvas_browser_target(
                            &url.to_string(),
                            state.editor_dev_url.as_ref(),
                            state.approved_origin.as_ref(),
                        )
                        .ok()
                    });
                    handler.call((WKNavigationActionPolicy::Cancel,));
                    if let Some(target) = target {
                        open_link(target);
                    }
                    return;
                }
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

impl CanvasNavigation {
    fn forward_response(
        &self,
        view: &WKWebView,
        response: &WKNavigationResponse,
        handler: &ResponseHandler,
    ) {
        let original = &self.ivars().original;
        if original.respondsToSelector(sel!(
            webView:decidePolicyForNavigationResponse:decisionHandler:
        )) {
            unsafe {
                original.webView_decidePolicyForNavigationResponse_decisionHandler(
                    view, response, handler,
                )
            };
        } else {
            handler.call((WKNavigationResponsePolicy::Allow,));
        }
    }

    fn reject_response(&self, target: Option<Url>, handler: &ResponseHandler) {
        let state = self.ivars();
        state.navigation.borrow_mut().take();
        state.failed.replace(target);
        (state.report)("failed");
        handler.call((WKNavigationResponsePolicy::Cancel,));
    }

    fn check_worktree_response(
        &self,
        view: &WKWebView,
        response: &WKNavigationResponse,
        handler: &ResponseHandler,
        target: Url,
        (previews, session): (WorktreePreviews, String),
    ) {
        let revision = self.ivars().revision.load(Ordering::SeqCst);
        let decision = MainThreadBound::new(
            (
                self.retain(),
                view.retain(),
                response.retain(),
                handler.copy(),
            ),
            self.mtm(),
        );
        tauri::async_runtime::spawn(async move {
            let allowed = tauri::async_runtime::spawn_blocking(move || {
                previews.verify_listener(&session).is_ok()
            })
            .await
            .unwrap_or(false);
            run_on_main(move |mtm| {
                let (delegate, view, response, handler) = decision.into_inner(mtm);
                if delegate.ivars().revision.load(Ordering::SeqCst) != revision {
                    handler.call((WKNavigationResponsePolicy::Cancel,));
                } else if allowed {
                    delegate.forward_response(&view, &response, &handler);
                } else {
                    delegate.reject_response(Some(target), &handler);
                }
            });
        });
    }

    fn matches(&self, navigation: Option<&WKNavigation>) -> bool {
        match (self.ivars().navigation.borrow().as_deref(), navigation) {
            (Some(current), Some(navigation)) => ptr::eq(current, navigation),
            (None, None) => true,
            _ => false,
        }
    }

    fn failed(&self, navigation: Option<&WKNavigation>, error: &NSError) {
        if self.ivars().closing.get() || !self.matches(navigation) {
            return;
        }
        self.ivars().navigation.borrow_mut().take();
        if &*error.domain() != unsafe { NSURLErrorDomain } || error.code() == NSURLErrorCancelled {
            return;
        }
        let target = error
            .userInfo()
            .objectForKey(unsafe { NSURLErrorFailingURLErrorKey })
            .and_then(|value| value.downcast::<NSURL>().ok())
            .and_then(|url| url.absoluteString())
            .and_then(|url| {
                canvas_browser_target(
                    &url.to_string(),
                    self.ivars().editor_dev_url.as_ref(),
                    self.ivars().approved_origin.as_ref(),
                )
                .ok()
            })
            .or_else(|| self.ivars().approved_target.clone());
        if let Some(target) = target {
            self.ivars().failed.replace(Some(target));
            (self.ivars().report)("failed");
        }
    }
}

static DELEGATE_KEY: u8 = 0;

pub(super) async fn attach(
    view: &Webview,
    editor: &Webview,
    session: &str,
    approved_target: Option<Url>,
) -> Result<(), String> {
    let app = editor.app_handle().clone();
    let editor_target = EventTarget::webview(editor.label().to_owned());
    let status_event = format!("canvas-browser-status:{session}");
    let link_event = format!("canvas-browser-link:{session}");
    let link_app = app.clone();
    let link_target = editor_target.clone();
    let worktree = approved_target.as_ref().map(|_| {
        (
            app.state::<WorktreePreviews>().inner().clone(),
            session.to_owned(),
        )
    });
    install(
        view,
        approved_target,
        worktree,
        None,
        move |status| {
            let _ = app.emit_to(editor_target.clone(), &status_event, status);
        },
        Some(move |target: Url| {
            let url: String = target.into();
            let _ = link_app.emit_to(link_target.clone(), &link_event, url);
        }),
    )
    .await
}

pub(super) async fn observe_dock(view: &Webview, setup: DockSetup) -> Result<(), String> {
    install(view, None, None, Some(setup), |_| {}, None::<fn(Url)>).await
}

pub(super) async fn constrain_popup(view: &Webview, target: Url) -> Result<(), String> {
    install(view, Some(target), None, None, |_| {}, None::<fn(Url)>).await
}

async fn install(
    view: &Webview,
    approved_target: Option<Url>,
    worktree: Option<(WorktreePreviews, String)>,
    dock_history: Option<DockSetup>,
    report: impl Fn(&'static str) + Send + 'static,
    open_link: Option<impl Fn(Url) + Send + 'static>,
) -> Result<(), String> {
    let approved_origin = approved_target.as_ref().map(Url::origin);
    let editor_dev_url = view.app_handle().config().build.dev_url.clone();
    viewport::with_view(view, move |native, mtm| {
        let original = unsafe { native.navigationDelegate() }
            .ok_or("The browser navigation delegate is unavailable.")?;
        let dock_history = dock_history.map(|setup| RefCell::new(DockHistory::new(setup)));
        let delegate = mtm.alloc::<CanvasNavigation>().set_ivars(NavigationState {
            original,
            navigation: RefCell::new(None),
            revision: Arc::default(),
            sidebar_revision: Arc::default(),
            closing: Cell::new(false),
            close_committed: RefCell::new(None),
            failed: RefCell::new(None),
            committed_page_ready: Cell::new(false),
            dock_history,
            playback_suspended: Cell::new(false),
            editor_dev_url,
            approved_origin,
            approved_target,
            worktree,
            report: Box::new(report),
            open_link: open_link.map(|route| Box::new(route) as Box<dyn Fn(Url)>),
        });
        let delegate: Retained<CanvasNavigation> = unsafe { msg_send![super(delegate), init] };
        // WKWebView's delegate property is weak. This view alone retains the wrapper.
        unsafe {
            ffi::objc_setAssociatedObject(
                ptr::from_ref(native).cast_mut().cast(),
                ptr::from_ref(&DELEGATE_KEY).cast(),
                Retained::as_ptr(&delegate).cast_mut().cast(),
                ffi::OBJC_ASSOCIATION_RETAIN_NONATOMIC,
            );
            native.setNavigationDelegate(Some(ProtocolObject::from_ref(&*delegate)));
        }
        Ok(())
    })
    .await
}

pub(super) struct SourcePage {
    revision: Arc<AtomicU64>,
    reviewed: u64,
}

impl SourcePage {
    pub(super) fn is_current(&self) -> bool {
        self.revision.load(Ordering::SeqCst) == self.reviewed
    }
}

pub(super) struct SidebarPage {
    page: SourcePage,
    sidebar: SourcePage,
}

impl SidebarPage {
    pub(super) fn same_document(&self) -> bool {
        self.page.is_current()
    }

    pub(super) fn is_current(&self) -> bool {
        self.same_document() && self.sidebar.is_current()
    }
}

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

pub(super) fn set_playback_suspended(view: &WKWebView, suspended: bool) {
    let Some(owner) = delegate(view) else {
        return;
    };
    // Balance WebKit's interruption calls even when the view remains hidden.
    if owner.ivars().playback_suspended.replace(suspended) != suspended {
        unsafe { view.setAllMediaPlaybackSuspended_completionHandler(suspended, None) };
    }
}

fn review_revision(revision: &Arc<AtomicU64>) -> SourcePage {
    SourcePage {
        reviewed: revision.load(Ordering::SeqCst),
        revision: revision.clone(),
    }
}

fn review_page(native: &WKWebView, url: &str) -> Result<SourcePage, String> {
    let delegate = delegate(native).ok_or("Reopen the attached preview.")?;
    let current = unsafe { native.URL() }
        .and_then(|url| url.absoluteString())
        .and_then(|url| Url::parse(&url.to_string()).ok());
    if unsafe { native.isLoading() } || current.as_ref().map(Url::as_str) != Some(url) {
        return Err(
            "The live preview changed. Return to the imported page and review again.".into(),
        );
    }
    Ok(review_revision(&delegate.ivars().revision))
}

pub(super) async fn source_page(view: &Webview, url: String) -> Result<SourcePage, String> {
    viewport::with_view(view, move |native, _| review_page(native, &url)).await
}

pub(super) async fn sidebar_page(view: &Webview, url: String) -> Result<SidebarPage, String> {
    viewport::with_view(view, move |native, _| {
        let page = review_page(native, &url)?;
        let delegate = delegate(native).ok_or("Reopen the attached preview.")?;
        Ok(SidebarPage {
            page,
            sidebar: review_revision(&delegate.ivars().sidebar_revision),
        })
    })
    .await
}

pub(super) async fn cancel_sidebar_operations(view: &Webview) -> Result<(), String> {
    viewport::with_view(view, |native, _| {
        if let Some(delegate) = delegate(native) {
            delegate
                .ivars()
                .sidebar_revision
                .fetch_add(1, Ordering::SeqCst);
        }
        Ok(())
    })
    .await
}

pub(super) async fn retire(view: &Webview) -> Result<(), String> {
    let (committed, completion) = oneshot::channel();
    viewport::with_view(view, move |native, _| {
        let state = delegate(native)
            .ok_or("The browser navigation delegate is unavailable.")?
            .ivars();
        state.closing.set(true);
        state.revision.fetch_add(1, Ordering::SeqCst);
        state.sidebar_revision.fetch_add(1, Ordering::SeqCst);
        state.close_committed.replace(Some(committed));
        native.setHidden(true);
        // A detached WKWebView can retain its page and active connections until app exit.
        // Commit empty app-owned content before asking the runtime to drop the child.
        unsafe {
            native.setUIDelegate(None);
            native.stopLoading();
            native.loadHTMLString_baseURL(ns_string!("<!doctype html>"), None)
        }
        .ok_or("The browser page could not be retired.")?;
        Ok(())
    })
    .await?;
    tokio::time::timeout(std::time::Duration::from_secs(1), completion)
        .await
        .map_err(|_| "The browser did not retire its page in time.")?
        .map_err(|_| "The browser closed before retiring its page.".to_owned())
}

pub(super) async fn settled_dock_history(view: &Webview) -> Result<Option<RestartHistory>, String> {
    viewport::with_view(view, |native, _| {
        let history = delegate(native).and_then(|delegate| {
            let state = delegate.ivars();
            if state.closing.get()
                || !state.committed_page_ready.get()
                || state.failed.borrow().is_some()
                || unsafe { native.isLoading() }
            {
                return None;
            }
            state.dock_history.as_ref()?.borrow().snapshot(native)
        });
        Ok(history)
    })
    .await
}

pub(super) async fn dock_history_availability(
    view: &Webview,
) -> Result<Option<(bool, bool)>, String> {
    viewport::with_view(view, |native, _| {
        Ok(delegate(native).and_then(|delegate| {
            delegate
                .ivars()
                .dock_history
                .as_ref()?
                .borrow()
                .availability()
        }))
    })
    .await
}

pub(super) async fn dock_history_destination(
    view: &Webview,
    back: bool,
    position: Option<Scroll>,
) -> Result<Option<Option<RestartEntry>>, String> {
    viewport::with_view(view, move |native, _| {
        Ok(delegate(native).and_then(|delegate| {
            delegate
                .ivars()
                .dock_history
                .as_ref()?
                .borrow_mut()
                .destination(native, back, position.as_ref())
        }))
    })
    .await
}

pub(super) async fn cancel_dock_history_step(view: &Webview) -> Result<(), String> {
    viewport::with_view(view, |native, _| {
        if let Some(history) = delegate(native).and_then(|d| d.ivars().dock_history.as_ref()) {
            history.borrow_mut().cancel_step()
        }
        Ok(())
    })
    .await
}

pub(super) async fn failed_url(view: &Webview) -> Result<Option<Url>, String> {
    viewport::with_view(view, |native, _| {
        Ok(delegate(native).and_then(|delegate| delegate.ivars().failed.borrow().clone()))
    })
    .await
}

/// A failed provisional load can leave the previous page live without a history entry.
pub(super) async fn recover_previous_page(view: &Webview) -> Result<bool, String> {
    viewport::with_view(view, |native, _| {
        let Some(delegate) = delegate(native) else {
            return Ok(false);
        };
        let state = delegate.ivars();
        if state.closing.get() || !state.committed_page_ready.get() {
            return Ok(false);
        }
        let current = unsafe { native.URL() }
            .and_then(|url| url.absoluteString())
            .and_then(|url| Url::parse(&url.to_string()).ok())
            .filter(|url| matches!(url.scheme(), "http" | "https"));
        let mut failed = state.failed.borrow_mut();
        if !matches!((current.as_ref(), failed.as_ref()), (Some(current), Some(target)) if current != target) {
            return Ok(false);
        }
        failed.take();
        drop(failed);
        (state.report)("ready");
        Ok(true)
    })
    .await
}
