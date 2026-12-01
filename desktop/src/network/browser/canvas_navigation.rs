//! Report main-frame navigation failures while preserving Wry's own delegate and policies.
use objc2::{
    define_class, ffi, msg_send,
    rc::Retained,
    runtime::{AnyObject, Bool, NSObject, ProtocolObject, Sel},
    sel, DefinedClass, MainThreadOnly, Message,
};
use objc2_foundation::{
    NSError, NSObjectProtocol, NSURLErrorCancelled, NSURLErrorDomain, NSURLErrorFailingURLErrorKey,
    NSURL,
};
use objc2_web_kit::{WKNavigation, WKNavigationDelegate, WKWebView};
use std::{cell::RefCell, ptr};
use tauri::{Emitter, EventTarget, Manager, Webview};
use url::Url;

use super::{policy::preview_url, viewport};

struct NavigationState {
    original: Retained<ProtocolObject<dyn WKNavigationDelegate>>,
    navigation: RefCell<Option<Retained<WKNavigation>>>,
    failed: RefCell<Option<Url>>,
    destination: Option<Url>,
    report: Box<dyn Fn(bool)>,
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
        #[unsafe(method(webView:didStartProvisionalNavigation:))]
        fn started(&self, view: &WKWebView, navigation: Option<&WKNavigation>) {
            *self.ivars().navigation.borrow_mut() = navigation.map(|nav| nav.retain());
            self.set_failed(None);
            let original = &self.ivars().original;
            if original.respondsToSelector(sel!(webView:didStartProvisionalNavigation:)) {
                unsafe { original.webView_didStartProvisionalNavigation(view, navigation) };
            }
        }

        #[unsafe(method(webView:didFinishNavigation:))]
        fn finished(&self, view: &WKWebView, navigation: Option<&WKNavigation>) {
            if self.matches(navigation) {
                self.ivars().navigation.borrow_mut().take();
                self.set_failed(None);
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
    fn matches(&self, navigation: Option<&WKNavigation>) -> bool {
        match (self.ivars().navigation.borrow().as_deref(), navigation) {
            (Some(current), Some(navigation)) => ptr::eq(current, navigation),
            (None, None) => true,
            _ => false,
        }
    }

    fn set_failed(&self, url: Option<Url>) {
        let failed = url.is_some();
        let previous = self.ivars().failed.replace(url).is_some();
        if previous != failed {
            (self.ivars().report)(failed);
        }
    }

    fn failed(&self, navigation: Option<&WKNavigation>, error: &NSError) {
        if !self.matches(navigation) {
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
            .and_then(|url| preview_url(&url.to_string(), self.ivars().destination.as_ref()).ok());
        self.set_failed(target);
    }
}

static DELEGATE_KEY: u8 = 0;

pub(super) async fn attach(view: &Webview, editor: &Webview, session: &str) -> Result<(), String> {
    let app = editor.app_handle().clone();
    let destination = app.config().build.dev_url.clone();
    let editor_target = EventTarget::webview(editor.label().to_owned());
    let event = format!("canvas-browser-failed:{session}");
    viewport::with_view(view, move |native, mtm| {
        let original = unsafe { native.navigationDelegate() }
            .ok_or("The browser navigation delegate is unavailable.")?;
        let delegate = mtm.alloc::<CanvasNavigation>().set_ivars(NavigationState {
            original,
            navigation: RefCell::new(None),
            failed: RefCell::new(None),
            destination,
            report: Box::new(move |failed| {
                let _ = app.emit_to(editor_target.clone(), &event, failed);
            }),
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

pub(super) async fn failed_url(view: &Webview) -> Result<Option<Url>, String> {
    viewport::with_view(view, |native, _| {
        // The associated object is a CanvasNavigation and lives as long as this view.
        let delegate = unsafe {
            ffi::objc_getAssociatedObject(
                ptr::from_ref(native).cast(),
                ptr::from_ref(&DELEGATE_KEY).cast(),
            )
            .cast::<CanvasNavigation>()
            .as_ref()
        };
        Ok(delegate.and_then(|delegate| delegate.ivars().failed.borrow().clone()))
    })
    .await
}
