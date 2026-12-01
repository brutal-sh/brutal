use serde::Deserialize;
use tauri::{webview::WebviewBuilder, LogicalPosition, LogicalSize, Manager, Webview, WebviewUrl};

#[cfg(target_os = "macos")]
use super::canvas_navigation;
use super::{
    capture, extract, page_url,
    picker::{self, PickerAction},
    policy::{preview_url, require_editor, DockBounds, CANVAS_BROWSER_PREFIX},
    validate_bounds, viewport,
};

fn session_label(session: &str) -> Result<String, String> {
    if !valid_identifier(session) {
        return Err("Invalid canvas browser session.".into());
    }
    Ok(format!("{CANVAS_BROWSER_PREFIX}{session}"))
}

fn valid_identifier(value: &str) -> bool {
    value.len() == 36
        && value.bytes().enumerate().all(|(index, byte)| {
            if matches!(index, 8 | 13 | 18 | 23) {
                byte == b'-'
            } else {
                byte.is_ascii_hexdigit() && !byte.is_ascii_uppercase()
            }
        })
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CanvasBrowserPlacement {
    bounds: DockBounds,
    viewport: viewport::Size,
}

/// Only the editor can create or position a child. A hidden child keeps its current page.
#[tauri::command]
pub async fn canvas_browser_sync(
    app: tauri::AppHandle,
    webview: Webview,
    session: String,
    url: String,
    placement: Option<CanvasBrowserPlacement>,
) -> Result<(), String> {
    require_editor(webview.label())?;
    let label = session_label(&session)?;
    let view = app.get_webview(&label);
    let Some(placement) = placement else {
        if let Some(view) = view {
            let returned_focus = viewport::canvas_visibility(&view, false).await?;
            if returned_focus {
                webview.set_focus().map_err(|error| error.to_string())?;
            }
        }
        return Ok(());
    };
    let bounds = placement.bounds;
    validate_bounds(&webview, &bounds)?;
    let size = placement.viewport.validate()?;
    let view = if let Some(view) = view {
        view
    } else {
        let dev_url = app.config().build.dev_url.clone();
        let target = preview_url(&url, dev_url.as_ref())?;
        // Install the navigation observer before starting the first real request.
        let initial = if cfg!(target_os = "macos") {
            url::Url::parse("about:blank").map_err(|error| error.to_string())?
        } else {
            target.clone()
        };
        let builder = WebviewBuilder::new(label, WebviewUrl::External(initial))
            .incognito(true)
            .disable_drag_drop_handler()
            .on_navigation(move |url| preview_url(url.as_str(), dev_url.as_ref()).is_ok())
            .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
            .on_download(|_, _| false)
            .on_permission_request(|_, _| tauri::webview::PermissionResponse::Deny);
        let child = webview
            .window()
            .add_child(
                builder,
                LogicalPosition::new(bounds.x, bounds.y),
                LogicalSize::new(bounds.width, bounds.height),
            )
            .map_err(|error| error.to_string())?;
        #[cfg(target_os = "macos")]
        if let Err(error) = canvas_navigation::attach(&child, &webview, &session)
            .await
            .and_then(|_| child.navigate(target).map_err(|error| error.to_string()))
        {
            let _ = child.close();
            return Err(error);
        }
        child
    };
    viewport::set_bounds(&view, bounds, size).await?;
    viewport::canvas_visibility(&view, true).await.map(|_| ())
}

/// Read a small still from the existing child without blocking its placement queue.
#[tauri::command]
pub async fn canvas_browser_frame(
    app: tauri::AppHandle,
    webview: Webview,
    session: String,
    parked: bool,
) -> Result<tauri::ipc::Response, String> {
    require_editor(webview.label())?;
    static CAPTURES: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(2);
    let _permit = CAPTURES
        .try_acquire()
        .map_err(|_| "The canvas is preparing other browser frames.")?;
    let view = app
        .get_webview(&session_label(&session)?)
        .ok_or("Open the browser on the canvas first.")?;
    let bounds = viewport::bounds(&view)
        .await?
        .ok_or("The browser viewport is not ready.")?;
    let width = bounds
        .width
        .min(420.0)
        .min(bounds.width * 420.0 / bounds.height);
    let location = page_url::read(&view).await?;
    if location.loading || location.url.is_none() {
        return Err("Wait for the canvas browser to finish loading.".into());
    }
    let bytes = if parked {
        capture::parked_backdrop(&view, width).await?
    } else {
        capture::backdrop(&view, width).await?
    };
    let after = page_url::read(&view).await?;
    if after.loading || after.url != location.url {
        return Err("The canvas browser changed during capture.".into());
    }
    Ok(tauri::ipc::Response::new(bytes))
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CanvasBrowserAction {
    Close,
    Back,
    Forward,
    Reload,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CanvasBrowserDragAction {
    Start,
    Stop,
    Read,
    Extract,
}

/// The editor can import only the element held by the named native page's current drag.
#[tauri::command]
pub async fn canvas_browser_drag(
    app: tauri::AppHandle,
    webview: Webview,
    session: String,
    request_id: String,
    token: String,
    action: CanvasBrowserDragAction,
) -> Result<serde_json::Value, String> {
    require_editor(webview.label())?;
    if !valid_identifier(&token) {
        return Err("Invalid element drag identifier.".into());
    }
    let view = app
        .get_webview(&session_label(&session)?)
        .ok_or("Open the browser on the canvas first.")?;
    let current = page_url::read(&view).await?;
    let url = current
        .url
        .filter(|_| !current.loading)
        .ok_or("Wait for the browser to finish loading.")?;
    let target = preview_url(url.as_str(), app.config().build.dev_url.as_ref())?;
    let result = match action {
        CanvasBrowserDragAction::Extract => {
            extract::page(&view, &request_id, true, &target, Some(&token)).await?
        }
        action => {
            let picker_action = match action {
                CanvasBrowserDragAction::Start => PickerAction::Start,
                CanvasBrowserDragAction::Stop => PickerAction::Stop,
                CanvasBrowserDragAction::Read => PickerAction::Read,
                CanvasBrowserDragAction::Extract => unreachable!(),
            };
            picker::update_scoped(&view, &request_id, picker_action, None, Some(&token)).await?
        }
    };
    let after = page_url::read(&view).await?;
    if after.loading
        || after.url.as_ref() != Some(&target)
        || result.get("url").and_then(|value| value.as_str()) != Some(target.as_str())
    {
        return Err("The browser page changed during the drag. Try again.".into());
    }
    if matches!(action, CanvasBrowserDragAction::Extract) {
        webview.set_focus().map_err(|error| error.to_string())?;
    }
    Ok(result)
}

#[tauri::command]
pub async fn canvas_browser_action(
    app: tauri::AppHandle,
    webview: Webview,
    session: String,
    action: CanvasBrowserAction,
) -> Result<(), String> {
    require_editor(webview.label())?;
    let label = session_label(&session)?;
    let Some(view) = app.get_webview(&label) else {
        return Ok(());
    };
    match action {
        CanvasBrowserAction::Close => {
            viewport::detach(&view).await?;
            view.close().map_err(|error| error.to_string())?;
            return Ok(());
        }
        CanvasBrowserAction::Back => view.eval("history.back()"),
        CanvasBrowserAction::Forward => view.eval("history.forward()"),
        CanvasBrowserAction::Reload => {
            #[cfg(target_os = "macos")]
            if let Some(target) = canvas_navigation::failed_url(&view).await? {
                return view.navigate(target).map_err(|error| error.to_string());
            }
            view.reload()
        }
    }
    .map_err(|error| error.to_string())
}
