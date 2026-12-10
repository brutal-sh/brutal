//! An isolated child webview. Visited content has no app commands or plugin capabilities.
pub mod canvas;
#[cfg(target_os = "macos")]
mod canvas_input;
#[cfg(target_os = "macos")]
mod canvas_navigation;
mod capture;
mod clear;
#[cfg(target_os = "macos")]
mod dock_history;
#[cfg(target_os = "macos")]
mod dock_resume;
#[cfg(target_os = "macos")]
mod document_grants;
#[cfg(target_os = "macos")]
pub(crate) mod document_html;
pub mod exports;
mod extract;
pub mod history;
mod page_url;
mod picker;
pub mod policy;
pub(crate) mod popups;
mod preview_scope;
mod raster;
#[cfg(target_os = "macos")]
pub mod read_text;
mod screenshot;
mod viewport;
pub(crate) mod worktrees;

mod dock_action;
mod dock_open;
mod preview_capture;
mod preview_status;
pub use dock_action::*;
use dock_open::open_target;
use policy::{require_editor, DockBounds, DockBoundsError, PREVIEW_LABEL};
pub use preview_capture::*;
use preview_scope::{existing, preview_operation, preview_view};
use preview_status::status;
pub use preview_status::PreviewStatus;
use std::sync::atomic::{AtomicU64, Ordering};
use tauri::{
    webview::{PageLoadEvent, WebviewBuilder},
    LogicalPosition, LogicalSize, Manager, Webview, WebviewUrl,
};

static NAVIGATION_GENERATION: AtomicU64 = AtomicU64::new(0);
static CAPTURE_GENERATION: AtomicU64 = AtomicU64::new(0);

fn editor_window_size(view: &Webview) -> Result<LogicalSize<f64>, String> {
    let window = view.window();
    let size = window.inner_size().map_err(|e| e.to_string())?;
    let scale = window.scale_factor().map_err(|e| e.to_string())?;
    Ok(size.to_logical(scale))
}

fn validate_bounds(view: &Webview, bounds: &DockBounds) -> Result<(), String> {
    let window = editor_window_size(view)?;
    bounds
        .validate(window.width, window.height)
        .map_err(Into::into)
}

#[tauri::command]
pub async fn browser_preview_open(
    app: tauri::AppHandle,
    webview: Webview,
    url: String,
    bounds: DockBounds,
    zoom: Option<f64>,
    viewport: Option<viewport::Size>,
    dock_session: Option<String>,
    restart_history: Option<serde_json::Value>,
) -> Result<PreviewStatus, String> {
    require_editor(webview.label())?;
    let target = exports::target(&url, app.config().build.dev_url.as_ref())?;
    #[cfg(target_os = "macos")]
    let snapshot = dock_session
        .as_deref()
        .filter(|id| dock_resume::valid_id(id))
        .and_then(dock_resume::forget)
        .filter(|snapshot| snapshot.scroll.matches(&target));
    #[cfg(target_os = "macos")]
    let restart = restart_history
        .and_then(|history| serde_json::from_value::<dock_history::RestartHistory>(history).ok())
        .and_then(|history| history.validated(&target, app.config().build.dev_url.as_ref()));
    #[cfg(not(target_os = "macos"))]
    let _ = (dock_session, restart_history);
    open_target(
        &app,
        &webview,
        target,
        bounds,
        zoom,
        viewport,
        #[cfg(target_os = "macos")]
        snapshot,
        #[cfg(target_os = "macos")]
        restart,
    )
    .await
}

#[cfg(target_os = "macos")]
#[tauri::command]
pub async fn browser_preview_restart_history(
    app: tauri::AppHandle,
    webview: Webview,
) -> Result<Option<dock_history::RestartHistory>, String> {
    require_editor(webview.label())?;
    let Some(view) = app.get_webview(PREVIEW_LABEL) else {
        return Ok(None);
    };
    Ok(dock_resume::restart_history(&view).await)
}

#[tauri::command]
pub async fn browser_preview_status(
    app: tauri::AppHandle,
    webview: Webview,
    session: Option<String>,
) -> Result<Option<PreviewStatus>, String> {
    require_editor(webview.label())?;
    let Some(view) = preview_view(&app, session.as_deref())? else {
        return Ok(None);
    };
    let location = page_url::read(&view).await?;
    #[cfg(target_os = "macos")]
    if session.is_none() {
        dock_resume::restore_scroll_when_ready(&view, &location);
    }
    status(&view, location).await
}

#[tauri::command]
pub async fn browser_preview_clear_site_data(
    app: tauri::AppHandle,
    webview: Webview,
    url: String,
) -> Result<(), String> {
    require_editor(webview.label())?;
    let target = exports::target(&url, app.config().build.dev_url.as_ref())?;
    clear::run(&existing(&app)?, &target).await
}

async fn close_child(app: &tauri::AppHandle, view: &Webview) -> Result<(), String> {
    popups::close_owned(app, PREVIEW_LABEL);
    NAVIGATION_GENERATION.fetch_add(1, Ordering::SeqCst);
    let detached = viewport::detach(view).await;
    view.close().map_err(|e| e.to_string())?;
    popups::close_owned(app, PREVIEW_LABEL);
    detached
}

#[tauri::command]
pub async fn browser_preview_resize(
    app: tauri::AppHandle,
    webview: Webview,
    bounds: DockBounds,
    zoom: Option<f64>,
    viewport: Option<viewport::Size>,
) -> Result<(), String> {
    require_editor(webview.label())?;
    let zoom = policy::preview_zoom(zoom)?;
    let size = viewport
        .unwrap_or(viewport::Size {
            width: bounds.width / zoom,
            height: bounds.height / zoom,
        })
        .validate()?;
    validate_bounds(&webview, &bounds)?;
    let view = existing(&app)?;
    viewport::set_bounds(&view, bounds, size).await
}

/// Hides the native surface behind editor dialogs; the web page stays loaded.
#[tauri::command]
pub async fn browser_preview_layout(
    app: tauri::AppHandle,
    webview: Webview,
    bounds: Option<DockBounds>,
    zoom: Option<f64>,
    viewport: Option<viewport::Size>,
) -> Result<Option<String>, String> {
    require_editor(webview.label())?;
    let zoom = policy::preview_zoom(zoom)?;
    let Some(view) = app.get_webview(PREVIEW_LABEL) else {
        return Ok(None);
    };
    if let Some(bounds) = bounds {
        let window = editor_window_size(&webview)?;
        let fit = bounds.validate(window.width, window.height);
        if fit == Err(DockBoundsError::Invalid) {
            return Err(DockBoundsError::Invalid.into());
        }
        let size = viewport
            .unwrap_or(viewport::Size {
                width: bounds.width / zoom,
                height: bounds.height / zoom,
            })
            .validate()?;
        if let Err(reason) = fit {
            // The editor and native window can report different frames while resizing.
            return Ok(Some(reason.into()));
        }
        viewport::set_bounds(&view, bounds, size).await?;
        viewport::visible(&view, true).await?;
    } else {
        // Hiding a focused WKWebView does not return keyboard ownership to the editor.
        viewport::visible(&view, false).await?;
        webview.set_focus().map_err(|e| e.to_string())?;
    }
    Ok(None)
}

fn add_preview_child(
    editor: &Webview,
    builder: WebviewBuilder<tauri::Wry>,
    bounds: DockBounds,
    local: bool,
    origin: Option<url::Origin>,
    owner: String,
) -> Result<Webview, String> {
    #[cfg(target_os = "macos")]
    let app = editor.app_handle().clone();
    let builder = builder
        .on_new_window(move |_url, _features| {
            #[cfg(target_os = "macos")]
            if !local {
                return popups::offer(&app, &owner, _url, origin.as_ref(), _features);
            }
            tauri::webview::NewWindowResponse::Deny
        })
        .on_download(|_, _| false)
        .on_permission_request(|_, _| tauri::webview::PermissionResponse::Deny);
    editor
        .window()
        .add_child(
            builder,
            LogicalPosition::new(bounds.x, bounds.y),
            LogicalSize::new(bounds.width, bounds.height),
        )
        .map_err(|error| error.to_string())
}
