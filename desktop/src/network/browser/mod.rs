//! An isolated child webview. Visited content has no app commands or plugin capabilities.
pub mod canvas;
#[cfg(target_os = "macos")]
pub mod read_text;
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
mod screenshot;
mod viewport;
pub(crate) mod worktrees;

use policy::{require_editor, DockBounds, DockBoundsError, PREVIEW_LABEL};
use preview_scope::{existing, preview_operation, preview_view};
use std::sync::atomic::{AtomicU64, Ordering};
use tauri::{
    webview::{PageLoadEvent, WebviewBuilder},
    LogicalPosition, LogicalSize, Manager, Webview, WebviewUrl,
};

static NAVIGATION_GENERATION: AtomicU64 = AtomicU64::new(0);
static CAPTURE_GENERATION: AtomicU64 = AtomicU64::new(0);

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewStatus {
    url: String,
    title: String,
    x: f64,
    y: f64,
    window_label: String,
    width: f64,
    height: f64,
    capture_available: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    document_relative: bool,
    loading: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    navigation_failed: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    failed_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    can_go_back: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    can_go_forward: Option<bool>,
}

async fn status(
    view: &Webview,
    location: page_url::PageLocation,
) -> Result<Option<PreviewStatus>, String> {
    let Some(bounds) = viewport::bounds(view).await? else {
        return Ok(None);
    };
    let canvas = view.label().starts_with(policy::CANVAS_BROWSER_PREFIX);
    #[cfg(target_os = "macos")]
    let failed = if canvas || view.label() == PREVIEW_LABEL {
        canvas_navigation::failed_url(view).await?
    } else {
        None
    };
    #[cfg(not(target_os = "macos"))]
    let failed: Option<url::Url> = None;
    let Some(url) = location.url.or_else(|| failed.clone()) else {
        return Ok(None);
    };
    #[cfg(target_os = "macos")]
    let logical = if view.label() == PREVIEW_LABEL {
        canvas_navigation::dock_history_availability(view).await?
    } else {
        None
    };
    #[cfg(not(target_os = "macos"))]
    let logical: Option<(bool, bool)> = None;
    let can_go_back = if failed
        .as_ref()
        .is_some_and(|target| target != &url && matches!(url.scheme(), "http" | "https"))
    {
        Some(true)
    } else {
        logical.map(|(back, _)| back).or(location.can_go_back)
    };
    #[cfg(target_os = "macos")]
    let document_address = if url.scheme() == document_html::SCHEME {
        let address = if canvas {
            canvas::document_address(view, &url)
        } else {
            view.app_handle()
                .state::<document_html::DocumentHtml>()
                .address(&url)
        };
        let Some(address) = address else {
            return Ok(None);
        };
        Some(address)
    } else {
        None
    };
    #[cfg(not(target_os = "macos"))]
    let document_address: Option<String> = None;
    let document_relative = document_address.is_some();
    if canvas && !document_relative && !matches!(url.scheme(), "http" | "https") {
        return Ok(None);
    }
    Ok(Some(PreviewStatus {
        x: bounds.x,
        y: bounds.y,
        window_label: view.window().label().into(),
        title: if document_relative {
            "Local HTML".into()
        } else {
            url.host_str().unwrap_or("Browser preview").into()
        },
        url: document_address.unwrap_or_else(|| url.to_string()),
        width: bounds.width,
        height: bounds.height,
        capture_available: cfg!(target_os = "macos") && !document_relative,
        document_relative,
        loading: location.loading,
        navigation_failed: failed.is_some(),
        failed_url: failed.map(Into::into),
        can_go_back,
        can_go_forward: logical
            .map(|(_, forward)| forward)
            .or(location.can_go_forward),
    }))
}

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

async fn open_target(
    app: &tauri::AppHandle,
    webview: &Webview,
    target: url::Url,
    bounds: DockBounds,
    zoom: Option<f64>,
    viewport: Option<viewport::Size>,
    #[cfg(target_os = "macos")] snapshot: Option<dock_resume::Snapshot>,
    #[cfg(target_os = "macos")] restart: Option<dock_history::RestartHistory>,
) -> Result<PreviewStatus, String> {
    #[cfg(target_os = "macos")]
    let restore_ticket = dock_resume::next_ticket();
    let zoom = policy::preview_zoom(zoom)?;
    let size = viewport
        .unwrap_or(viewport::Size {
            width: bounds.width / zoom,
            height: bounds.height / zoom,
        })
        .validate()?;
    validate_bounds(webview, &bounds)?;
    #[cfg(target_os = "macos")]
    {
        let local = app.state::<document_html::DocumentHtml>();
        if target.scheme() != document_html::SCHEME && local.has_active() {
            local.retire_active()?;
            if let Some(previous) = app.get_webview(PREVIEW_LABEL) {
                close_child(app, &previous).await?;
            }
        }
    }
    let dev_url = app.config().build.dev_url.clone();
    let view = if let Some(view) = app.get_webview(PREVIEW_LABEL) {
        popups::dismiss(app, PREVIEW_LABEL);
        view.navigate(target.clone()).map_err(|e| e.to_string())?;
        view
    } else {
        #[cfg(target_os = "macos")]
        let initial = url::Url::parse("about:blank").map_err(|error| error.to_string())?;
        #[cfg(not(target_os = "macos"))]
        let initial = target.clone();
        let navigation_app = app.clone();
        #[cfg(target_os = "macos")]
        let popup_app = app.clone();
        #[cfg(target_os = "macos")]
        let local_editor = webview.clone();
        #[cfg(target_os = "macos")]
        let local_owner = if target.scheme() == document_html::SCHEME {
            Some(
                app.state::<document_html::DocumentHtml>()
                    .navigation_owner(&target)
                    .ok_or("The local HTML preview is no longer available.")?,
            )
        } else {
            None
        };
        #[cfg(target_os = "macos")]
        let local_child = local_owner.is_some();
        let builder = WebviewBuilder::new(PREVIEW_LABEL, WebviewUrl::External(initial))
            .incognito(true)
            .disable_drag_drop_handler()
            .on_navigation(move |url| {
                let ordinary = || exports::target(url.as_str(), dev_url.as_ref()).is_ok();
                #[cfg(target_os = "macos")]
                let allowed = match &local_owner {
                    Some(owner) => {
                        let local = local_editor.state::<document_html::DocumentHtml>();
                        let allowed = local.navigation_owner(url).as_ref() == Some(owner);
                        if !allowed && local.has_active() {
                            document_html::report_blocked_navigation(&local_editor, url, None);
                        }
                        allowed
                    }
                    None => ordinary(),
                };
                #[cfg(not(target_os = "macos"))]
                let allowed = ordinary();
                if allowed {
                    #[cfg(target_os = "macos")]
                    dock_resume::navigation_started(url);
                    NAVIGATION_GENERATION.fetch_add(1, Ordering::SeqCst);
                }
                allowed
            })
            .on_page_load(move |view, payload| match payload.event() {
                PageLoadEvent::Started => popups::dismiss(&navigation_app, PREVIEW_LABEL),
                PageLoadEvent::Finished => history::completed(&view, payload.url()),
            })
            .on_new_window(move |_url, _features| {
                #[cfg(target_os = "macos")]
                {
                    if local_child {
                        return tauri::webview::NewWindowResponse::Deny;
                    }
                    return popups::offer(&popup_app, PREVIEW_LABEL, _url, None, _features);
                }
                #[cfg(not(target_os = "macos"))]
                tauri::webview::NewWindowResponse::Deny
            })
            .on_download(|_, _| false)
            .on_permission_request(|_, _| tauri::webview::PermissionResponse::Deny);
        // Keep the dock’s display backing outside WebKit so page snapshots can retain alpha.
        #[cfg(target_os = "macos")]
        let builder = builder.background_color(tauri::webview::Color(255, 255, 255, 0));
        let child = webview
            .window()
            .add_child(
                builder,
                LogicalPosition::new(bounds.x, bounds.y),
                LogicalSize::new(bounds.width, bounds.height),
            )
            .map_err(|e| e.to_string())?;
        #[cfg(target_os = "macos")]
        {
            if let Err(error) = popups::require_user_gesture(&child).await {
                let _ = child.close();
                return Err(error);
            }
            let setup = snapshot.as_ref().map_or_else(
                || dock_history::DockSetup {
                    logical: restart.clone(),
                    archived_native: None,
                },
                |snapshot| snapshot.dock_setup.clone(),
            );
            if matches!(target.scheme(), "http" | "https") {
                if let Err(error) = canvas_navigation::observe_dock(&child, setup).await {
                    let _ = child.close();
                    return Err(error);
                }
            }
            let restored = match snapshot {
                Some(snapshot) => {
                    let (state, scroll) = snapshot.into_parts();
                    dock_resume::schedule_scroll(restore_ticket, scroll);
                    dock_resume::Snapshot::restore_state(&child, state)
                        .await
                        .is_ok()
                }
                None => false,
            };
            if !restored {
                let ticket = dock_resume::next_ticket();
                if let Some(offset) = restart.and_then(|history| history.current().offset) {
                    if let Some(scroll) = dock_resume::Scroll::from_restart(
                        &target,
                        offset,
                        app.config().build.dev_url.as_ref(),
                    ) {
                        dock_resume::schedule_scroll(ticket, scroll);
                    }
                }
                if let Err(error) = child.navigate(target.clone()) {
                    let _ = child.close();
                    return Err(error.to_string());
                }
            }
        }
        child
    };
    viewport::set_bounds(&view, bounds, size).await?;
    viewport::visible(&view, true).await?;
    let mut location = page_url::read(&view).await?;
    #[cfg(target_os = "macos")]
    if target.scheme() == document_html::SCHEME && location.url.as_ref() != Some(&target) {
        location.url = Some(target.clone());
        location.loading = true;
    }
    location.url.get_or_insert(target);
    status(&view, location)
        .await?
        .ok_or("The browser closed before its viewport was ready.".into())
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

#[tauri::command]
pub async fn browser_preview_picker(
    app: tauri::AppHandle,
    webview: Webview,
    url: String,
    request_id: String,
    action: picker::PickerAction,
    index: Option<usize>,
    session: Option<String>,
) -> Result<serde_json::Value, String> {
    require_editor(webview.label())?;
    let (view, target, generation) = preview_operation(&app, session.as_deref(), &url).await?;
    let location = page_url::read(&view).await?;
    if !generation.picker_is_current() || location.loading || location.url.as_ref() != Some(&target)
    {
        return Err("Wait for the page to finish loading, then select an element.".into());
    }
    let result = picker::update(&view, &request_id, action, index).await?;
    let location = page_url::read(&view).await?;
    if !generation.picker_is_current() || location.loading || location.url.as_ref() != Some(&target)
    {
        return Err("The browser page changed. Select the element again.".into());
    }
    #[cfg(target_os = "macos")]
    let result = if matches!(
        result.get("action").and_then(serde_json::Value::as_str),
        Some("focus-picker" | "focus-styles")
    ) {
        // A delayed poll must not take keyboard focus back from a different view.
        if viewport::has_keyboard_focus(&view).await? && generation.picker_is_current() {
            webview.set_focus().map_err(|error| error.to_string())?;
            result
        } else {
            let mut result = result;
            result["action"] = serde_json::Value::Null;
            result
        }
    } else {
        result
    };
    Ok(result)
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PreviewAction {
    Back,
    Forward,
    Reload,
    Focus,
    Close,
    Suspend,
    Forget,
    CancelCapture,
}

#[tauri::command]
pub async fn browser_preview_action(
    app: tauri::AppHandle,
    webview: Webview,
    action: PreviewAction,
    session: Option<String>,
    dock_session: Option<String>,
) -> Result<(), String> {
    require_editor(webview.label())?;
    if let Some(session) = session {
        if !matches!(action, PreviewAction::CancelCapture) {
            return Err("Use the canvas browser controls for this action.".into());
        }
        #[cfg(target_os = "macos")]
        if let Some(view) = preview_view(&app, Some(&session))? {
            canvas_navigation::cancel_sidebar_operations(&view).await?;
            picker::stop_sidebar(&view)?;
        }
        #[cfg(not(target_os = "macos"))]
        canvas::session_label(&session)?;
        return Ok(());
    }
    if matches!(action, PreviewAction::CancelCapture) {
        CAPTURE_GENERATION.fetch_add(1, Ordering::SeqCst);
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    let dock_session = dock_session
        .as_deref()
        .filter(|id| dock_resume::valid_id(id));
    #[cfg(not(target_os = "macos"))]
    let _ = dock_session;
    if matches!(action, PreviewAction::Forget) {
        #[cfg(target_os = "macos")]
        if let Some(id) = dock_session {
            dock_resume::forget(id);
        }
        return Ok(());
    }
    let closing = matches!(action, PreviewAction::Close | PreviewAction::Suspend);
    #[cfg(target_os = "macos")]
    {
        if !matches!(action, PreviewAction::Focus) {
            dock_resume::next_ticket();
        }
        if closing {
            app.state::<document_html::DocumentHtml>().retire_active()?;
        }
        if matches!(action, PreviewAction::Close) {
            if let Some(id) = dock_session {
                dock_resume::forget(id);
            }
        }
    }
    let Some(view) = app.get_webview(PREVIEW_LABEL) else {
        return if closing {
            Ok(())
        } else {
            Err("Open a page in the preview first.".into())
        };
    };
    #[cfg(target_os = "macos")]
    if matches!(action, PreviewAction::Suspend) {
        if let Some(id) = dock_session {
            dock_resume::suspend(&view, id, app.config().build.dev_url.clone()).await;
        }
    }
    #[cfg(target_os = "macos")]
    if matches!(action, PreviewAction::Back | PreviewAction::Forward)
        && app.state::<document_html::DocumentHtml>().has_active()
    {
        return viewport::navigate_history(&view, matches!(action, PreviewAction::Back)).await;
    }
    #[cfg(target_os = "macos")]
    if matches!(action, PreviewAction::Back | PreviewAction::Forward) {
        let back = matches!(action, PreviewAction::Back);
        if back && canvas_navigation::recover_previous_page(&view).await? {
            canvas_navigation::cancel_dock_history_step(&view).await?;
            return Ok(());
        }
        let location = page_url::read(&view).await?;
        if location.loading
            && canvas_navigation::dock_history_availability(&view)
                .await?
                .is_some()
        {
            return Ok(());
        }
        if !location.loading {
            let position = match location.url {
                Some(url) => dock_resume::current_scroll(&view, url).await,
                None => None,
            };
            if let Some(destination) =
                canvas_navigation::dock_history_destination(&view, back, position).await?
            {
                if let Some(destination) = destination {
                    let dev = app.config().build.dev_url.as_ref();
                    let url = dock_resume::restart_target(&destination.url, dev)
                        .ok_or("The saved browser address is no longer available.")?;
                    let ticket = dock_resume::next_ticket();
                    if let Some(scroll) = destination
                        .offset
                        .and_then(|offset| dock_resume::Scroll::from_restart(&url, offset, dev))
                    {
                        dock_resume::schedule_scroll(ticket, scroll);
                    }
                    if let Err(error) = view.navigate(url) {
                        canvas_navigation::cancel_dock_history_step(&view).await?;
                        return Err(error.to_string());
                    }
                }
                return Ok(());
            }
        }
    }
    match action {
        PreviewAction::Back => view.eval("history.back()"),
        PreviewAction::Forward => view.eval("history.forward()"),
        PreviewAction::Reload => {
            #[cfg(target_os = "macos")]
            if let Some(target) = canvas_navigation::failed_url(&view).await? {
                return view.navigate(target).map_err(|error| error.to_string());
            }
            let location = page_url::read(&view).await?;
            if location.loading {
                // WK reload can stall a first navigation before its response commits.
                let url = location
                    .url
                    .ok_or("Wait for the browser address to be ready.")?;
                #[cfg(target_os = "macos")]
                if url.scheme() == document_html::SCHEME {
                    if app
                        .state::<document_html::DocumentHtml>()
                        .navigation_owner(&url)
                        .is_none()
                    {
                        return Err("The local HTML preview is no longer available.".into());
                    }
                    return view.navigate(url).map_err(|e| e.to_string());
                }
                view.navigate(exports::target(
                    url.as_str(),
                    app.config().build.dev_url.as_ref(),
                )?)
            } else {
                view.reload()
            }
        }
        PreviewAction::Focus => view.set_focus(),
        PreviewAction::Close | PreviewAction::Suspend => {
            close_child(&app, &view).await?;
            webview.set_focus()
        }
        PreviewAction::Forget | PreviewAction::CancelCapture => Ok(()),
    }
    .map_err(|e| e.to_string())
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
pub async fn browser_preview_backdrop(
    app: tauri::AppHandle,
    webview: Webview,
    url: String,
    session: Option<String>,
) -> Result<tauri::ipc::Response, String> {
    require_editor(webview.label())?;
    let (view, target, generation) = preview_operation(&app, session.as_deref(), &url).await?;
    let location = page_url::read(&view).await?;
    if !generation.is_current() || location.loading || location.url.as_ref() != Some(&target) {
        return Err("Wait for the page to finish loading before opening this popup.".into());
    }
    // A popup frame must not change page animation/scroll state or hold closing behind a slow page.
    let bounds = viewport::bounds(&view)
        .await?
        .ok_or("The browser viewport is not ready.")?;
    let bytes = tokio::time::timeout(std::time::Duration::from_secs(1), async {
        #[cfg(target_os = "macos")]
        if session.is_some() && viewport::hidden(&view).await? {
            return capture::parked_backdrop(&view, bounds.width).await;
        }
        capture::backdrop(&view, bounds.width).await
    })
    .await
    .map_err(|_| "The browser frame was not ready in time.")??;
    let location = page_url::read(&view).await?;
    if !generation.is_current() || location.loading || location.url.as_ref() != Some(&target) {
        return Err("The browser page changed before its popup was ready.".into());
    }
    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command]
pub async fn browser_preview_screenshot(
    app: tauri::AppHandle,
    webview: Webview,
    url: String,
    request_id: String,
    scope: screenshot::Scope,
    session: Option<String>,
) -> Result<tauri::ipc::Response, String> {
    require_editor(webview.label())?;
    let (view, target, generation) = preview_operation(&app, session.as_deref(), &url).await?;
    screenshot::run(&view, &target, &request_id, scope, &generation)
        .await
        .map(tauri::ipc::Response::new)
}

#[tauri::command]
pub async fn browser_preview_extract(
    app: tauri::AppHandle,
    webview: Webview,
    url: String,
    request_id: String,
    selected: Option<bool>,
    session: Option<String>,
) -> Result<serde_json::Value, String> {
    require_editor(webview.label())?;
    let (view, target, generation) = preview_operation(&app, session.as_deref(), &url).await?;
    let location = page_url::read(&view).await?;
    if !generation.is_current() || location.loading || location.url.as_ref() != Some(&target) {
        return Err("Wait for the page to finish loading, then import again.".into());
    }
    let result =
        extract::page(&view, &request_id, selected.unwrap_or(false), &target, None).await?;
    let location = page_url::read(&view).await?;
    if !generation.is_current()
        || location.loading
        || location.url.as_ref() != Some(&target)
        || result.get("url").and_then(|url| url.as_str()) != Some(target.as_str())
    {
        return Err("The preview changed during extraction. Import again.".into());
    }
    raster::hydrate(&view, &request_id, &target, result, generation).await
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

#[tauri::command]
pub async fn browser_preview_capture(
    app: tauri::AppHandle,
    webview: Webview,
    url: String,
    selected: Option<bool>,
) -> Result<tauri::ipc::Response, String> {
    require_editor(webview.label())?;
    let target = exports::target(&url, app.config().build.dev_url.as_ref())?;
    let view = existing(&app)?;
    let _lease = screenshot::acquire()?;
    if page_url::read(&view).await?.url.as_ref() != Some(&target) {
        return Err("The preview navigated. Wait for it to load and capture again.".into());
    }
    let staged = picker::stage(&view, true).await?;
    let captured = async {
        let rect = if selected.unwrap_or(false) {
            Some(
                picker::selection_rect(&staged)?
                    .ok_or("The element selection is no longer available. Select it again.")?,
            )
        } else {
            None
        };
        let scale = capture::pixel_ratio(&view).await?;
        let bytes = capture::snapshot(&view).await?;
        if capture::pixel_ratio(&view).await? != scale {
            return Err("The browser zoom changed during capture. Try again.".into());
        }
        Ok::<_, String>((bytes, rect, scale))
    }
    .await;
    let restored = picker::stage(&view, false).await;
    let (bytes, rect, scale) = captured?;
    let restored = restored?;
    if selected.unwrap_or(false) && picker::selection_rect(&restored)? != rect {
        return Err("The selected element moved during capture. Try again.".into());
    }
    let bytes = if let Some(rect) = rect {
        let size = view
            .size()
            .map_err(|error| error.to_string())?
            .to_logical::<f64>(scale);
        capture::crop(bytes, rect, size.width, size.height)?
    } else {
        bytes
    };
    if page_url::read(&view).await?.url.as_ref() != Some(&target) {
        return Err("The preview changed during capture. Try again.".into());
    }
    Ok(tauri::ipc::Response::new(bytes))
}
