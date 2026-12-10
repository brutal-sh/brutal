mod actions;
mod frame;
mod sync;
pub use actions::*;
pub use frame::*;
pub use sync::*;

use serde::Deserialize;
use tauri::{webview::WebviewBuilder, Manager, Webview, WebviewUrl};
use tauri_plugin_fs::FsExt;
use url::{Origin, Url};

use super::{
    add_preview_child, capture, extract, page_url,
    picker::{self, PickerAction},
    policy::{preview_url, require_editor, DockBounds, CANVAS_BROWSER_PREFIX},
    popups, validate_bounds, viewport,
    worktrees::{WorktreePreview, WorktreePreviewInput, WorktreePreviews},
};
#[cfg(target_os = "macos")]
use super::{canvas_input, canvas_navigation, document_html};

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
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct InitialViewport {
    zoom: Option<f64>,
    scroll_x: Option<f64>,
    scroll_y: Option<f64>,
}

impl InitialViewport {
    fn validated(self) -> Result<(f64, [f64; 2]), String> {
        let offset = [
            self.scroll_x.unwrap_or_default(),
            self.scroll_y.unwrap_or_default(),
        ];
        if !offset.iter().all(|n| n.is_finite()) {
            return Err("The browser scroll position is invalid.".into());
        }
        Ok((super::policy::restored_preview_zoom(self.zoom)?, offset))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saved_viewport_limits_valid_file_zoom_without_losing_scroll() {
        let restore = |zoom| {
            InitialViewport {
                zoom,
                scroll_x: Some(-20.0),
                scroll_y: Some(540.0),
            }
            .validated()
        };
        for (zoom, expected) in [
            (None, 1.0),
            (Some(0.05), 0.1),
            (Some(1.25), 1.25),
            (Some(10.0), 8.0),
        ] {
            assert_eq!(restore(zoom).unwrap(), (expected, [-20.0, 540.0]));
        }
        for invalid in [0.0, -1.0, f64::NAN, f64::INFINITY] {
            assert!(restore(Some(invalid)).is_err());
        }
        assert!(super::super::policy::preview_zoom(Some(10.0)).is_err());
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
