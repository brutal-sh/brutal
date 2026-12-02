#[cfg(target_os = "macos")]
use super::canvas_navigation;
use super::{canvas, exports, policy::PREVIEW_LABEL, CAPTURE_GENERATION, NAVIGATION_GENERATION};
use std::sync::atomic::Ordering;
use tauri::{Manager, Webview};

pub(super) enum PreviewGeneration {
    Dock {
        navigation: u64,
        capture: u64,
    },
    #[cfg(target_os = "macos")]
    Canvas(canvas_navigation::SidebarPage),
}

impl PreviewGeneration {
    fn dock() -> Self {
        Self::Dock {
            navigation: NAVIGATION_GENERATION.load(Ordering::SeqCst),
            capture: CAPTURE_GENERATION.load(Ordering::SeqCst),
        }
    }

    // Cancelling a standalone screenshot leaves the dock's picker selection in place.
    // A canvas cancellation releases the sidebar and retires its picker as well.
    pub(super) fn picker_is_current(&self) -> bool {
        match self {
            Self::Dock { navigation, .. } => {
                NAVIGATION_GENERATION.load(Ordering::SeqCst) == *navigation
            }
            #[cfg(target_os = "macos")]
            Self::Canvas(page) => page.is_current(),
        }
    }

    pub(super) fn is_current(&self) -> bool {
        match self {
            Self::Dock { capture, .. } => {
                self.picker_is_current() && CAPTURE_GENERATION.load(Ordering::SeqCst) == *capture
            }
            #[cfg(target_os = "macos")]
            Self::Canvas(page) => page.is_current(),
        }
    }
}

pub(super) fn existing(app: &tauri::AppHandle) -> Result<Webview, String> {
    app.get_webview(PREVIEW_LABEL)
        .ok_or_else(|| "Open a page in the preview first.".into())
}

pub(super) fn preview_view(
    app: &tauri::AppHandle,
    session: Option<&str>,
) -> Result<Option<Webview>, String> {
    match session {
        Some(session) => Ok(app.get_webview(&canvas::session_label(session)?)),
        None => Ok(app.get_webview(PREVIEW_LABEL)),
    }
}

pub(super) async fn preview_operation(
    app: &tauri::AppHandle,
    session: Option<&str>,
    address: &str,
) -> Result<(Webview, url::Url, PreviewGeneration), String> {
    let dev_url = app.config().build.dev_url.as_ref();
    let Some(session) = session else {
        let target = exports::target(address, dev_url)?;
        return Ok((existing(app)?, target, PreviewGeneration::dock()));
    };
    #[cfg(target_os = "macos")]
    {
        let target = canvas::canvas_browser_target(
            address,
            dev_url,
            canvas::worktree_origin(app, session)?.as_ref(),
        )?;
        let view = preview_view(app, Some(session))?.ok_or("The canvas browser closed.")?;
        let page = canvas_navigation::sidebar_page(&view, target.to_string()).await?;
        Ok((view, target, PreviewGeneration::Canvas(page)))
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = session;
        Err("Inspecting a canvas browser in the sidebar requires macOS.".into())
    }
}
