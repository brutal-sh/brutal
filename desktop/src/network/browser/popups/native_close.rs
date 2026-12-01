//! Close an approved detached browser when its DOM window closes.
use objc2::{
    define_class, ffi, msg_send,
    rc::Retained,
    runtime::{AnyObject, Bool, NSObject, ProtocolObject, Sel},
    sel, DefinedClass, MainThreadOnly,
};
use objc2_foundation::NSObjectProtocol;
use objc2_web_kit::{WKUIDelegate, WKWebView};
use std::ptr;
use tauri::{Manager, Webview};

struct PopupCloseState {
    original: Retained<ProtocolObject<dyn WKUIDelegate>>,
    app: tauri::AppHandle,
    label: String,
}

define_class!(
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[ivars = PopupCloseState]
    struct PopupCloseDelegate;

    unsafe impl NSObjectProtocol for PopupCloseDelegate {
        #[unsafe(method(respondsToSelector:))]
        fn responds(&self, selector: Sel) -> Bool {
            let own: Bool = unsafe { msg_send![super(self), respondsToSelector: selector] };
            Bool::new(own.as_bool() || self.ivars().original.respondsToSelector(selector))
        }
    }

    impl PopupCloseDelegate {
        #[unsafe(method_id(forwardingTargetForSelector:))]
        fn forward(&self, _selector: Sel) -> Retained<AnyObject> {
            unsafe { Retained::cast_unchecked(self.ivars().original.clone()) }
        }
    }

    unsafe impl WKUIDelegate for PopupCloseDelegate {
        #[unsafe(method(webViewDidClose:))]
        fn did_close(&self, view: &WKWebView) {
            let state = self.ivars();
            let app = state.app.clone();
            let label = state.label.clone();
            if state.original.respondsToSelector(sel!(webViewDidClose:)) {
                unsafe { state.original.webViewDidClose(view) };
            }
            // Tauri dispatches the window destruction to the main loop from the worker.
            tauri::async_runtime::spawn(async move {
                super::destroy_candidate(&app, &label);
            });
        }
    }
);

static DELEGATE_KEY: u8 = 0;

pub(super) async fn attach(view: &Webview) -> Result<(), String> {
    let app = view.app_handle().clone();
    let label = view.label().to_owned();
    super::super::viewport::with_view(view, move |native, mtm| {
        let original =
            unsafe { native.UIDelegate() }.ok_or("The browser window delegate is unavailable.")?;
        let delegate = mtm
            .alloc::<PopupCloseDelegate>()
            .set_ivars(PopupCloseState {
                original,
                app,
                label,
            });
        let delegate: Retained<PopupCloseDelegate> = unsafe { msg_send![super(delegate), init] };
        // WKWebView's delegate property is weak. Only this popup retains the wrapper.
        unsafe {
            ffi::objc_setAssociatedObject(
                ptr::from_ref(native).cast_mut().cast(),
                ptr::from_ref(&DELEGATE_KEY).cast(),
                Retained::as_ptr(&delegate).cast_mut().cast(),
                ffi::OBJC_ASSOCIATION_RETAIN_NONATOMIC,
            );
            native.setUIDelegate(Some(ProtocolObject::from_ref(&*delegate)));
        }
        Ok(())
    })
    .await
}
