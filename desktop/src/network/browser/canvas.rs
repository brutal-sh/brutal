use std::time::Duration;

use serde::Deserialize;
use tauri::{webview::WebviewBuilder, LogicalPosition, LogicalSize, Manager, Webview, WebviewUrl};
use tauri_plugin_fs::FsExt;
use tokio::sync::{Semaphore, SemaphorePermit};
use url::{Origin, Url};

#[cfg(target_os = "macos")]
use super::{canvas_input, canvas_navigation, document_html};
use super::{
    capture, extract, page_url,
    picker::{self, PickerAction},
    policy::{preview_url, require_editor, DockBounds, CANVAS_BROWSER_PREFIX},
    popups, validate_bounds, viewport,
    worktrees::{WorktreePreview, WorktreePreviewInput, WorktreePreviews},
};

pub(super) fn session_label(session: &str) -> Result<String, String> {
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

#[tauri::command]
pub async fn canvas_browser_location(
    app: tauri::AppHandle,
    webview: Webview,
    session: String,
) -> Result<Option<String>, String> {
    require_editor(webview.label())?;
    let Some(view) = app.get_webview(&session_label(&session)?) else {
        return Ok(None);
    };
    let location = page_url::read(&view).await?;
    if location.loading {
        return Ok(None);
    }
    let url = location.url;
    // A provisional failure can leave the old page visible. Use the same address Reload retries.
    #[cfg(target_os = "macos")]
    let url = canvas_navigation::failed_url(&view).await?.or(url);
    let Some(url) = url else {
        return Ok(None);
    };
    #[cfg(target_os = "macos")]
    if url.scheme() == document_html::SCHEME {
        return Ok(document_address(&view, &url));
    }
    // Keep placeholder and other internal URLs inside the native preview.
    Ok(matches!(url.scheme(), "http" | "https").then(|| url.to_string()))
}

#[cfg(target_os = "macos")]
pub(super) fn document_address(view: &Webview, url: &Url) -> Option<String> {
    view.app_handle()
        .state::<document_html::CanvasDocumentHtml>()
        .get(view.label())?
        .address(url)
}

#[tauri::command]
pub async fn canvas_browser_navigate(
    app: tauri::AppHandle,
    webview: Webview,
    session: String,
    url: String,
    document_request_id: Option<String>,
) -> Result<bool, String> {
    require_editor(webview.label())?;
    let label = session_label(&session)?;
    let view = app
        .get_webview(&label)
        .ok_or("The canvas browser closed.")?;
    #[cfg(target_os = "macos")]
    if let Some(owner) = app
        .state::<document_html::CanvasDocumentHtml>()
        .get(&label)
        .filter(|owner| owner.has_active())
    {
        let target = match document_request_id.as_deref() {
            Some(request) => owner.approve_navigation(request, &url)?,
            None => match owner.approved_target(&url)? {
                Some(target) => target,
                None if url.starts_with("./") || url.starts_with("../") => return Ok(false),
                None => return Err("Local HTML previews use explicitly approved folders.".into()),
            },
        };
        if let Err(error) = view.navigate(target) {
            if let Some(request) = document_request_id {
                app.state::<document_html::CanvasDocumentHtml>()
                    .discard(&label, &request)?;
            }
            return Err(error.to_string());
        }
        return Ok(true);
    }
    if document_request_id.is_some() {
        return Err("The local HTML preview is no longer available.".into());
    }
    let approved_origin = worktree_origin(&app, &session)?;
    let target = canvas_browser_target(
        &url,
        app.config().build.dev_url.as_ref(),
        approved_origin.as_ref(),
    )?;
    view.navigate(target).map_err(|error| error.to_string())?;
    Ok(true)
}

pub(super) fn worktree_origin(
    app: &tauri::AppHandle,
    session: &str,
) -> Result<Option<Origin>, String> {
    app.state::<WorktreePreviews>()
        .get(session)?
        .map(|preview| {
            Url::parse(&preview.url)
                .map(|url| url.origin())
                .map_err(|_| "The worktree preview address is invalid.".into())
        })
        .transpose()
}

async fn detach_worktree(app: &tauri::AppHandle, session: String) -> Result<(), String> {
    let previews = app.state::<WorktreePreviews>().inner().clone();
    tauri::async_runtime::spawn_blocking(move || previews.detach(&session).map(|_| ()))
        .await
        .map_err(|_| "Could not close the worktree preview.")?
}

pub(super) fn canvas_browser_target(
    input: &str,
    editor_dev_url: Option<&Url>,
    approved_origin: Option<&Origin>,
) -> Result<Url, String> {
    let url = preview_url(input, editor_dev_url)?;
    if approved_origin.is_some_and(|origin| url.origin() != *origin) {
        return Err("This preview can only open pages on its attached local server.".into());
    }
    Ok(url)
}

/// Reserve the local endpoint before a newly placed canvas browser starts navigating.
#[tauri::command]
pub async fn canvas_browser_attach_worktree(
    app: tauri::AppHandle,
    webview: Webview,
    input: WorktreePreviewInput,
) -> Result<WorktreePreview, String> {
    require_editor(webview.label())?;
    let label = session_label(&input.session)?;
    if !cfg!(target_os = "macos") {
        return Err("Worktree previews are available on macOS.".into());
    }
    if app.get_webview(&label).is_some() {
        return Err("Attach the worktree before opening the canvas browser.".into());
    }
    let session = input.session.clone();
    let previews = app.state::<WorktreePreviews>().inner().clone();
    // Reserve cancellation before the blocking folder and script checks begin.
    let startup = if input.script.is_some() {
        Some(previews.begin_start(&session)?)
    } else {
        None
    };
    let scope = app.fs_scope();
    let dev_url = app.config().build.dev_url.clone();
    let preview = tauri::async_runtime::spawn_blocking(move || {
        if !scope.is_allowed(&input.worktree_root) {
            return Err("Choose the worktree folder before attaching the preview.".into());
        }
        previews.attach(input, dev_url.as_ref(), startup)
    })
    .await
    .map_err(|_| "Could not check the worktree preview.")??;
    if app.get_webview(&label).is_some() {
        detach_worktree(&app, session).await?;
        return Err("Attach the worktree before opening the canvas browser.".into());
    }
    Ok(preview)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CanvasBrowserPlacement {
    bounds: DockBounds,
    clip: Option<DockBounds>,
    viewport: viewport::Size,
}

impl CanvasBrowserPlacement {
    fn visible_bounds(&self, editor: &Webview) -> Result<DockBounds, String> {
        let bounds = self.bounds;
        let Some(clip) = self.clip else {
            validate_bounds(editor, &bounds)?;
            return Ok(bounds);
        };
        if !cfg!(target_os = "macos") {
            return Err("Clipped canvas browsers are available on macOS.".into());
        }
        DockBounds {
            x: 0.0,
            y: 0.0,
            ..bounds
        }
        .validate(bounds.width, bounds.height)?;
        validate_bounds(editor, &clip)?;
        if !bounds.x.is_finite()
            || !bounds.y.is_finite()
            || clip.x < bounds.x
            || clip.y < bounds.y
            || clip.x + clip.width > bounds.x + bounds.width
            || clip.y + clip.height > bounds.y + bounds.height
        {
            return Err("The visible browser area must fit inside the canvas browser.".into());
        }
        Ok(clip)
    }
}

/// Only the editor can create or position a child. A hidden child keeps its current page.
#[tauri::command]
pub async fn canvas_browser_sync(
    app: tauri::AppHandle,
    webview: Webview,
    session: String,
    url: String,
    placement: Option<CanvasBrowserPlacement>,
    document_request_id: Option<String>,
    keep_media_playing: Option<bool>,
) -> Result<(), String> {
    require_editor(webview.label())?;
    let label = session_label(&session)?;
    let view = app.get_webview(&label);
    let Some(placement) = placement else {
        if let Some(view) = view {
            let returned_focus =
                viewport::canvas_visibility(&view, false, keep_media_playing.unwrap_or(false))
                    .await?;
            if returned_focus {
                webview.set_focus().map_err(|error| error.to_string())?;
            }
        }
        return Ok(());
    };
    let bounds = placement.bounds;
    let visible = placement.visible_bounds(&webview)?;
    let size = placement.viewport.validate()?;
    let document_relative = url.starts_with("./") || url.starts_with("../");
    if document_relative != document_request_id.is_some() {
        return Err("The canvas browser needs a current local HTML grant.".into());
    }
    #[cfg(target_os = "macos")]
    let local_target = document_request_id
        .as_deref()
        .map(|request| {
            app.state::<document_html::CanvasDocumentHtml>()
                .target(&label, request, &url)
        })
        .transpose()?;
    #[cfg(not(target_os = "macos"))]
    if document_request_id.is_some() {
        return Err("Local HTML previews are available on macOS.".into());
    }
    let view = if let Some(view) = view {
        view
    } else {
        let dev_url = app.config().build.dev_url.clone();
        let approved_origin = worktree_origin(&app, &session)?;
        #[cfg(target_os = "macos")]
        let target = match local_target {
            Some(target) if approved_origin.is_none() => target,
            Some(_) => return Err("A worktree preview cannot use a local HTML grant.".into()),
            None => canvas_browser_target(&url, dev_url.as_ref(), approved_origin.as_ref())?,
        };
        #[cfg(not(target_os = "macos"))]
        let target = canvas_browser_target(&url, dev_url.as_ref(), approved_origin.as_ref())?;
        #[cfg(target_os = "macos")]
        let local = document_request_id.is_some();
        // Install the navigation observer before starting the first real request.
        let initial = if cfg!(target_os = "macos") {
            url::Url::parse("about:blank").map_err(|error| error.to_string())?
        } else {
            target.clone()
        };
        let policy_origin = approved_origin.clone();
        let navigation_app = app.clone();
        let navigation_owner = label.clone();
        #[cfg(target_os = "macos")]
        let (popup_app, popup_owner, popup_origin) =
            (app.clone(), label.clone(), approved_origin.clone());
        #[cfg(target_os = "macos")]
        let (local_editor, local_label, local_session) =
            (webview.clone(), label.clone(), session.clone());
        let builder = WebviewBuilder::new(label, WebviewUrl::External(initial))
            .incognito(true)
            .disable_drag_drop_handler()
            .on_navigation(move |url| {
                #[cfg(target_os = "macos")]
                if local {
                    let Some(owner) = local_editor
                        .state::<document_html::CanvasDocumentHtml>()
                        .get(&local_label)
                    else {
                        return false;
                    };
                    let allowed = owner.navigation_owner(url).is_some();
                    if !allowed && owner.has_active() {
                        document_html::report_blocked_navigation(
                            &local_editor,
                            url,
                            Some(&local_session),
                        );
                    }
                    return allowed;
                }
                canvas_browser_target(url.as_str(), dev_url.as_ref(), policy_origin.as_ref())
                    .is_ok()
            })
            .on_page_load(move |_, load| {
                if matches!(load.event(), tauri::webview::PageLoadEvent::Started) {
                    popups::dismiss(&navigation_app, &navigation_owner);
                }
            })
            .on_new_window(move |_url, _features| {
                #[cfg(target_os = "macos")]
                {
                    if local {
                        return tauri::webview::NewWindowResponse::Deny;
                    }
                    return popups::offer(
                        &popup_app,
                        &popup_owner,
                        _url,
                        popup_origin.as_ref(),
                        _features,
                    );
                }
                #[cfg(not(target_os = "macos"))]
                tauri::webview::NewWindowResponse::Deny
            })
            .on_download(|_, _| false)
            .on_permission_request(|_, _| tauri::webview::PermissionResponse::Deny);
        let child = webview
            .window()
            .add_child(
                builder,
                LogicalPosition::new(visible.x, visible.y),
                LogicalSize::new(visible.width, visible.height),
            )
            .map_err(|error| error.to_string())?;
        #[cfg(target_os = "macos")]
        {
            let approved_target = approved_origin.map(|_| target.clone());
            let attached = async {
                popups::require_user_gesture(&child).await?;
                canvas_navigation::attach(&child, &webview, &session, approved_target).await?;
                canvas_input::attach(&child, &webview, &session).await?;
                child.navigate(target).map_err(|error| error.to_string())
            }
            .await;
            if let Err(error) = attached {
                let _ = canvas_input::detach(&child).await;
                let _ = child.close();
                return Err(error);
            }
        }
        child
    };
    #[cfg(target_os = "macos")]
    viewport::set_canvas_bounds(&view, bounds, size, visible).await?;
    #[cfg(not(target_os = "macos"))]
    viewport::set_bounds(&view, bounds, size).await?;
    viewport::canvas_visibility(&view, true, false)
        .await
        .map(|_| ())
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CanvasBrowserFrame {
    Backdrop,
    Parked,
    #[serde(rename = "parked-fallback")]
    ParkedFallback,
    Attachment,
}

impl CanvasBrowserFrame {
    async fn acquire(self, captures: &Semaphore) -> Result<SemaphorePermit<'_>, String> {
        const BUSY: &str = "The canvas is preparing other browser frames.";
        const SLOT_WAIT: Duration = Duration::from_millis(1500);
        match self {
            Self::Attachment | Self::ParkedFallback => {
                tokio::time::timeout(SLOT_WAIT, captures.acquire())
                    .await
                    .map_err(|_| BUSY)?
                    .map_err(|_| BUSY.into())
            }
            Self::Backdrop | Self::Parked => captures.try_acquire().map_err(|_| BUSY.into()),
        }
    }
}

#[cfg(target_os = "macos")]
pub(super) fn canvas_frame_document_grant(
    owners: &document_html::CanvasDocumentHtml,
    label: &str,
    url: &Url,
    frame: CanvasBrowserFrame,
) -> Option<String> {
    if url.scheme() != document_html::SCHEME || matches!(frame, CanvasBrowserFrame::Attachment) {
        return None;
    }
    owners.get(label)?.navigation_owner(url)
}

/// Read a small still from the existing child without blocking its placement queue.
#[tauri::command]
pub async fn canvas_browser_frame(
    app: tauri::AppHandle,
    webview: Webview,
    session: String,
    frame: CanvasBrowserFrame,
) -> Result<tauri::ipc::Response, String> {
    require_editor(webview.label())?;
    static CAPTURES: Semaphore = Semaphore::const_new(2);
    let background_permit = if matches!(frame, CanvasBrowserFrame::Attachment) {
        None
    } else {
        Some(frame.acquire(&CAPTURES).await?)
    };
    let view = app
        .get_webview(&session_label(&session)?)
        .filter(|view| view.window().label() == webview.window().label())
        .ok_or("Open the browser on the canvas first.")?;
    let location = page_url::read(&view).await?;
    let url = location
        .url
        .filter(|_| !location.loading)
        .ok_or("Wait for the canvas browser to finish loading.")?;
    let web_page = matches!(url.scheme(), "http" | "https");
    #[cfg(target_os = "macos")]
    let authorized_document = || {
        canvas_frame_document_grant(
            &app.state::<document_html::CanvasDocumentHtml>(),
            view.label(),
            &url,
            frame,
        )
    };
    #[cfg(target_os = "macos")]
    let document_grant = authorized_document();
    #[cfg(target_os = "macos")]
    let capture_allowed = web_page || document_grant.is_some();
    #[cfg(not(target_os = "macos"))]
    let capture_allowed = web_page;
    if !capture_allowed {
        return Err("The current canvas browser page cannot be captured.".into());
    }
    const CHANGED: &str = "The canvas browser changed during capture.";
    #[cfg(target_os = "macos")]
    let page = canvas_navigation::source_page(&view, url.to_string())
        .await
        .map_err(|_| CHANGED)?;
    let _permit = match background_permit {
        Some(permit) => permit,
        None => frame.acquire(&CAPTURES).await?,
    };
    #[cfg(target_os = "macos")]
    if !page.is_current() || (document_grant.is_some() && authorized_document() != document_grant) {
        return Err(CHANGED.into());
    }
    let bounds = viewport::bounds(&view)
        .await?
        .ok_or("The browser viewport is not ready.")?;
    let width = bounds
        .width
        .min(420.0)
        .min(bounds.width * 420.0 / bounds.height);
    let bytes = if matches!(
        frame,
        CanvasBrowserFrame::Parked | CanvasBrowserFrame::ParkedFallback
    ) {
        capture::parked_backdrop(&view, width).await?
    } else {
        capture::backdrop(&view, width).await?
    };
    let after = page_url::read(&view).await?;
    if after.loading || after.url.as_ref() != Some(&url) {
        return Err(CHANGED.into());
    }
    #[cfg(target_os = "macos")]
    if !page.is_current() || (document_grant.is_some() && authorized_document() != document_grant) {
        return Err(CHANGED.into());
    }
    Ok(tauri::ipc::Response::new(bytes))
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CanvasBrowserAction {
    Close,
    Focus,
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
    Context,
}

/// The editor can use only the element held by the named native page's current drag.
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
    #[cfg(target_os = "macos")]
    if matches!(action, CanvasBrowserDragAction::Stop) {
        canvas_input::drag(&view, &token, canvas_input::Drag::Clear).await?;
    }
    let current = page_url::read(&view).await?;
    let url = current
        .url
        .filter(|_| !current.loading)
        .ok_or("Wait for the browser to finish loading.")?;
    let target = canvas_browser_target(
        url.as_str(),
        app.config().build.dev_url.as_ref(),
        worktree_origin(&app, &session)?.as_ref(),
    )?;
    #[cfg(target_os = "macos")]
    match action {
        CanvasBrowserDragAction::Start => {
            canvas_input::drag(&view, &token, canvas_input::Drag::Arm).await?;
        }
        CanvasBrowserDragAction::Extract | CanvasBrowserDragAction::Context => {
            canvas_input::drag(&view, &token, canvas_input::Drag::Check).await?;
        }
        _ => {}
    }
    let result = match action {
        CanvasBrowserDragAction::Extract => {
            extract::page(&view, &request_id, true, &target, Some(&token)).await
        }
        action => {
            let picker_action = match action {
                CanvasBrowserDragAction::Start => PickerAction::Start,
                CanvasBrowserDragAction::Stop => PickerAction::Stop,
                CanvasBrowserDragAction::Read => PickerAction::Read,
                CanvasBrowserDragAction::Context => PickerAction::Context,
                CanvasBrowserDragAction::Extract => unreachable!(),
            };
            picker::update_scoped(&view, &request_id, picker_action, None, Some(&token)).await
        }
    };
    let checked = async {
        let result = result?;
        let after = page_url::read(&view).await?;
        if after.loading
            || after.url.as_ref() != Some(&target)
            || result.get("url").and_then(|value| value.as_str()) != Some(target.as_str())
        {
            return Err("The browser page changed during the drag. Try again.".into());
        }
        #[cfg(target_os = "macos")]
        match action {
            CanvasBrowserDragAction::Start => {
                canvas_input::drag(&view, &token, canvas_input::Drag::Check).await?;
            }
            CanvasBrowserDragAction::Extract | CanvasBrowserDragAction::Context => {
                canvas_input::drag(&view, &token, canvas_input::Drag::Extracted).await?;
            }
            _ => {}
        }
        Ok(result)
    }
    .await;
    #[cfg(target_os = "macos")]
    if checked.is_err() && matches!(action, CanvasBrowserDragAction::Start) {
        let _ = canvas_input::drag(&view, &token, canvas_input::Drag::Clear).await;
        let _ =
            picker::update_scoped(&view, &request_id, PickerAction::Stop, None, Some(&token)).await;
    }
    checked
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
    #[cfg(target_os = "macos")]
    if matches!(action, CanvasBrowserAction::Close) {
        app.state::<document_html::CanvasDocumentHtml>()
            .close(&label);
    } else if matches!(
        action,
        CanvasBrowserAction::Back | CanvasBrowserAction::Forward
    ) && app
        .state::<document_html::CanvasDocumentHtml>()
        .get(&label)
        .is_some_and(|owner| owner.has_active())
    {
        if let Some(view) = app.get_webview(&label) {
            return viewport::navigate_history(&view, matches!(action, CanvasBrowserAction::Back))
                .await;
        }
    }
    match (action, app.get_webview(&label)) {
        (CanvasBrowserAction::Close, view) => {
            popups::close_owned(&app, &label);
            let close = if let Some(view) = view {
                #[cfg(target_os = "macos")]
                let _ = canvas_input::detach(&view).await;
                #[cfg(target_os = "macos")]
                let retired = canvas_navigation::retire(&view).await;
                let detached = viewport::detach(&view).await;
                let closed = view.close().map_err(|error| error.to_string());
                popups::close_owned(&app, &label);
                let result = detached.and(closed);
                #[cfg(target_os = "macos")]
                let result = result.and(retired);
                result
            } else {
                Ok(())
            };
            let released = detach_worktree(&app, session).await;
            return close.and(released);
        }
        (_, None) => return Ok(()),
        (CanvasBrowserAction::Focus, Some(view)) => view.set_focus(),
        (CanvasBrowserAction::Back, Some(view)) => {
            #[cfg(target_os = "macos")]
            if canvas_navigation::recover_previous_page(&view).await? {
                return Ok(());
            }
            view.eval("history.back()")
        }
        (CanvasBrowserAction::Forward, Some(view)) => view.eval("history.forward()"),
        (CanvasBrowserAction::Reload, Some(view)) => {
            #[cfg(target_os = "macos")]
            if let Some(target) = canvas_navigation::failed_url(&view).await? {
                return view.navigate(target).map_err(|error| error.to_string());
            }
            view.reload()
        }
    }
    .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn attachment_and_missing_still_can_wait_while_routine_refreshes_skip_busy_slots() {
        use std::{
            future::Future,
            pin::pin,
            task::{Context, Waker},
        };

        tauri::async_runtime::block_on(async {
            let captures = Semaphore::new(2);
            let first = CanvasBrowserFrame::Backdrop
                .acquire(&captures)
                .await
                .unwrap();
            let second = CanvasBrowserFrame::Parked.acquire(&captures).await.unwrap();
            assert!(CanvasBrowserFrame::Parked.acquire(&captures).await.is_err());

            let mut attachment = pin!(CanvasBrowserFrame::Attachment.acquire(&captures));
            let mut missing_still = pin!(CanvasBrowserFrame::ParkedFallback.acquire(&captures));
            let mut context = Context::from_waker(Waker::noop());
            assert!(attachment.as_mut().poll(&mut context).is_pending());
            assert!(missing_still.as_mut().poll(&mut context).is_pending());
            drop((first, second));
            assert!(CanvasBrowserFrame::Backdrop
                .acquire(&captures)
                .await
                .is_err());
            let attached = attachment.await.unwrap();
            let recovered = missing_still.await.unwrap();
            assert_eq!(captures.available_permits(), 0);
            drop((attached, recovered));
            assert_eq!(captures.available_permits(), 2);
        });
    }

    #[test]
    fn attached_canvas_browser_keeps_navigation_on_the_approved_origin() {
        let origin = Url::parse("http://127.0.0.1:39177/initial")
            .unwrap()
            .origin();
        assert!(
            canvas_browser_target("http://127.0.0.1:39177/another", None, Some(&origin)).is_ok()
        );
        for redirected in [
            "http://127.0.0.1:39178/",
            "https://127.0.0.1:39177/",
            "http://localhost:39177/",
            "https://example.com/",
        ] {
            assert!(canvas_browser_target(redirected, None, Some(&origin)).is_err());
        }
        assert!(canvas_browser_target("https://example.com/", None, None).is_ok());
    }
}
