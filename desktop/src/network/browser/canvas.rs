use serde::Deserialize;
use tauri::{webview::WebviewBuilder, LogicalPosition, LogicalSize, Manager, Webview, WebviewUrl};

use super::{
    policy::{preview_url, require_editor, DockBounds, CANVAS_BROWSER_PREFIX},
    validate_bounds, viewport,
};

fn session_label(session: &str) -> Result<String, String> {
    if session.len() != 36
        || !session.bytes().enumerate().all(|(index, byte)| {
            if matches!(index, 8 | 13 | 18 | 23) {
                byte == b'-'
            } else {
                byte.is_ascii_hexdigit() && !byte.is_ascii_uppercase()
            }
        })
    {
        return Err("Invalid canvas browser session.".into());
    }
    Ok(format!("{CANVAS_BROWSER_PREFIX}{session}"))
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
            let returned_focus = viewport::park(&view).await?;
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
        let builder = WebviewBuilder::new(label, WebviewUrl::External(target))
            .incognito(true)
            .disable_drag_drop_handler()
            .on_navigation(move |url| preview_url(url.as_str(), dev_url.as_ref()).is_ok())
            .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
            .on_download(|_, _| false)
            .on_permission_request(|_, _| tauri::webview::PermissionResponse::Deny);
        webview
            .window()
            .add_child(
                builder,
                LogicalPosition::new(bounds.x, bounds.y),
                LogicalSize::new(bounds.width, bounds.height),
            )
            .map_err(|error| error.to_string())?
    };
    viewport::set_bounds(&view, bounds, size).await?;
    viewport::visible(&view, true).await
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CanvasBrowserAction {
    Close,
    Back,
    Forward,
    Reload,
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
        CanvasBrowserAction::Reload => view.reload(),
    }
    .map_err(|error| error.to_string())
}
