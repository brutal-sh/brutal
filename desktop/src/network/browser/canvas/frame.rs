use super::*;
use std::time::Duration;

use tokio::sync::{Semaphore, SemaphorePermit};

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
pub(in crate::network::browser) fn canvas_frame_document_grant(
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

    let url = loaded_url(&view).await?;
    let document_grant = frame_grant(&app, &view, &url, frame)?;
    const CHANGED: &str = "The canvas browser changed during capture.";
    #[cfg(target_os = "macos")]
    let page = canvas_navigation::source_page(&view, url.to_string())
        .await
        .map_err(|_| CHANGED)?;
    #[cfg(target_os = "macos")]
    let current = || {
        page.is_current()
            && (document_grant.is_none()
                || frame_grant(&app, &view, &url, frame).ok().flatten() == document_grant)
    };
    let _permit = match background_permit {
        Some(permit) => permit,
        None => frame.acquire(&CAPTURES).await?,
    };
    #[cfg(target_os = "macos")]
    if !current() {
        return Err(CHANGED.into());
    }
    let bytes = capture_frame(&view, frame).await?;
    let after = page_url::read(&view).await?;
    if after.loading || after.url.as_ref() != Some(&url) {
        return Err(CHANGED.into());
    }
    #[cfg(target_os = "macos")]
    if !current() {
        return Err(CHANGED.into());
    }
    Ok(tauri::ipc::Response::new(bytes))
}

async fn loaded_url(view: &Webview) -> Result<Url, String> {
    let location = page_url::read(view).await?;
    location
        .url
        .filter(|_| !location.loading)
        .ok_or_else(|| "Wait for the canvas browser to finish loading.".into())
}

fn frame_grant(
    app: &tauri::AppHandle,
    view: &Webview,
    url: &Url,
    frame: CanvasBrowserFrame,
) -> Result<Option<String>, String> {
    let web_page = matches!(url.scheme(), "http" | "https");
    #[cfg(target_os = "macos")]
    let document_grant = canvas_frame_document_grant(
        &app.state::<document_html::CanvasDocumentHtml>(),
        view.label(),
        url,
        frame,
    );
    #[cfg(not(target_os = "macos"))]
    let document_grant = None;
    if !web_page && document_grant.is_none() {
        return Err("The current canvas browser page cannot be captured.".into());
    }
    Ok(document_grant)
}

async fn capture_frame(view: &Webview, frame: CanvasBrowserFrame) -> Result<Vec<u8>, String> {
    let bounds = viewport::bounds(view)
        .await?
        .ok_or("The browser viewport is not ready.")?;
    let width = bounds
        .width
        .min(420.0)
        .min(bounds.width * 420.0 / bounds.height);
    if matches!(
        frame,
        CanvasBrowserFrame::Parked | CanvasBrowserFrame::ParkedFallback
    ) {
        capture::parked_backdrop(view, width).await
    } else {
        capture::backdrop(view, width).await
    }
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
}
