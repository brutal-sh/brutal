//! A web page can request a destination, but only the editor can accept it.
#[cfg(target_os = "macos")]
mod native_close;

use serde::{Deserialize, Serialize};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};
use tauri::{Emitter, Manager, Webview};
use url::{Origin, Url};

#[cfg(target_os = "macos")]
use std::sync::atomic::AtomicU64;
#[cfg(target_os = "macos")]
use tauri::{
    webview::{NewWindowFeatures, NewWindowResponse},
    WebviewUrl, WebviewWindowBuilder,
};

use super::{
    canvas::canvas_browser_target,
    policy::{require_editor, POPUP_PREFIX},
};

const DISMISSED: &str = "browser-popup-dismissed";

#[derive(Clone, Serialize)]
struct PopupNotice {
    id: String,
    origin: String,
}

struct PopupRequest {
    notice: PopupNotice,
    owner: String,
    target: Url,
    approved_origin: Option<Origin>,
    window_label: String,
    accepted: Arc<AtomicBool>,
}

#[derive(Default)]
pub(crate) struct PopupRequests {
    #[cfg(target_os = "macos")]
    sequence: AtomicU64,
    pending: Mutex<Option<PopupRequest>>,
}

#[cfg(target_os = "macos")]
pub(super) async fn require_user_gesture(view: &Webview) -> Result<(), String> {
    super::viewport::with_view(view, |native, _| {
        unsafe {
            native
                .configuration()
                .preferences()
                .setJavaScriptCanOpenWindowsAutomatically(false);
        }
        Ok(())
    })
    .await
}

#[cfg(target_os = "macos")]
pub(super) fn offer(
    app: &tauri::AppHandle,
    owner: &str,
    target: Url,
    scope: Option<&Origin>,
    features: NewWindowFeatures,
) -> NewWindowResponse<tauri::Wry> {
    let dev = app.config().build.dev_url.clone();
    let Ok(target) = canvas_browser_target(target.as_str(), dev.as_ref(), scope) else {
        return NewWindowResponse::Deny;
    };
    let Ok(blank) = Url::parse("about:blank") else {
        return NewWindowResponse::Deny;
    };
    if app.get_webview(owner).is_none() {
        return NewWindowResponse::Deny;
    }
    let requests = app.state::<PopupRequests>();
    let Ok(mut pending) = requests.pending.lock() else {
        return NewWindowResponse::Deny;
    };
    if pending.is_some() {
        return NewWindowResponse::Deny;
    }
    let notice = PopupNotice {
        id: requests
            .sequence
            .fetch_add(1, Ordering::Relaxed)
            .to_string(),
        origin: target.origin().ascii_serialization(),
    };
    let window_label = format!("{POPUP_PREFIX}{owner}-{}", notice.id);
    let accepted = Arc::new(AtomicBool::new(false));
    *pending = Some(PopupRequest {
        notice: notice.clone(),
        owner: owner.to_string(),
        target,
        approved_origin: scope.cloned(),
        window_label: window_label.clone(),
        accepted: Arc::clone(&accepted),
    });
    drop(pending);

    // WebKit needs the related WKWebView before its callback returns to preserve window.opener.
    // Keep it hidden and block its navigation until the editor approves this request.
    let origin = scope.cloned();
    let candidate = WebviewWindowBuilder::new(app, window_label, WebviewUrl::External(blank))
        .window_features(features)
        .title(format!("Browser preview · {}", notice.origin))
        .inner_size(700.0, 540.0)
        .center()
        .visible(false)
        .focused(false)
        .disable_drag_drop_handler()
        .on_navigation(move |url| {
            url.as_str() == "about:blank"
                || (accepted.load(Ordering::Acquire)
                    && canvas_browser_target(url.as_str(), dev.as_ref(), origin.as_ref()).is_ok())
        })
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .on_download(|_, _| false)
        .on_permission_request(|_, _| tauri::webview::PermissionResponse::Deny)
        .build();
    let Ok(window) = candidate else {
        dismiss(app, owner);
        return NewWindowResponse::Deny;
    };
    if app
        .emit_to(
            tauri::EventTarget::webview("main"),
            "browser-popup-request",
            &notice,
        )
        .is_err()
    {
        dismiss(app, owner);
        return NewWindowResponse::Deny;
    }
    NewWindowResponse::Create { window }
}

fn destroy_candidate(app: &tauri::AppHandle, label: &str) {
    if let Some(window) = app.get_webview_window(label) {
        let _ = window.destroy();
    }
}

pub(super) fn dismiss(app: &tauri::AppHandle, owner: &str) {
    let requests = app.state::<PopupRequests>();
    let request = requests.pending.lock().ok().and_then(|mut pending| {
        if pending
            .as_ref()
            .is_some_and(|request| request.owner == owner)
        {
            pending.take()
        } else {
            None
        }
    });
    if let Some(request) = request {
        destroy_candidate(app, &request.window_label);
        let _ = app.emit_to(
            tauri::EventTarget::webview("main"),
            DISMISSED,
            request.notice.id,
        );
    }
}

pub(super) fn close_owned(app: &tauri::AppHandle, owner: &str) {
    dismiss(app, owner);
    let prefix = format!("{POPUP_PREFIX}{owner}-");
    for (label, window) in app.webview_windows() {
        if label.starts_with(&prefix) {
            let _ = window.destroy();
        }
    }
}

pub(crate) fn close_all(app: &tauri::AppHandle) {
    if let Ok(mut pending) = app.state::<PopupRequests>().pending.lock() {
        *pending = None;
    }
    for (label, window) in app.webview_windows() {
        if label.starts_with(POPUP_PREFIX) {
            let _ = window.destroy();
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PopupChoice {
    Here,
    Canvas,
    Window,
    Cancel,
}

#[tauri::command]
pub async fn browser_popup_resolve(
    app: tauri::AppHandle,
    webview: Webview,
    id: String,
    choice: PopupChoice,
) -> Result<Option<String>, String> {
    require_editor(webview.label())?;
    let request = {
        let requests = app.state::<PopupRequests>();
        let mut pending = requests
            .pending
            .lock()
            .map_err(|_| "The browser request is unavailable.")?;
        if pending
            .as_ref()
            .is_some_and(|request| request.notice.id == id)
        {
            pending.take()
        } else {
            None
        }
    };
    if matches!(choice, PopupChoice::Cancel) {
        if let Some(request) = request {
            destroy_candidate(&app, &request.window_label);
        }
        return Ok(None);
    }
    let request = request.ok_or("This browser request has expired.")?;
    let routed = route(&app, &request, choice).await;
    if routed.is_err() {
        destroy_candidate(&app, &request.window_label);
    }
    routed
}

async fn route(
    app: &tauri::AppHandle,
    request: &PopupRequest,
    choice: PopupChoice,
) -> Result<Option<String>, String> {
    let source = app
        .get_webview(&request.owner)
        .ok_or("The source browser was closed.")?;
    let dev = app.config().build.dev_url.as_ref();
    let target = canvas_browser_target(
        request.target.as_str(),
        dev,
        request.approved_origin.as_ref(),
    )?;
    match choice {
        PopupChoice::Here => {
            destroy_candidate(app, &request.window_label);
            source.navigate(target).map_err(|error| error.to_string())?;
            Ok(None)
        }
        PopupChoice::Canvas => {
            destroy_candidate(app, &request.window_label);
            Ok(Some(target.into()))
        }
        PopupChoice::Window => {
            let window = app
                .get_webview_window(&request.window_label)
                .ok_or("The popup was closed.")?;
            #[cfg(target_os = "macos")]
            {
                let guest = app
                    .get_webview(&request.window_label)
                    .ok_or("The popup was closed.")?;
                if request.approved_origin.is_some() {
                    super::canvas_navigation::constrain_popup(&guest, target.clone()).await?;
                }
                native_close::attach(&guest).await?;
            }
            request.accepted.store(true, Ordering::Release);
            window.navigate(target).map_err(|error| error.to_string())?;
            window.show().map_err(|error| error.to_string())?;
            window.set_focus().map_err(|error| error.to_string())?;
            Ok(None)
        }
        PopupChoice::Cancel => Ok(None),
    }
}
