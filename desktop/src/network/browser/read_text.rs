use std::{cell::RefCell, time::Duration};

use block2::RcBlock;
use objc2::{runtime::AnyObject, MainThreadMarker};
use objc2_foundation::{NSError, NSString};
use objc2_web_kit::{WKContentWorld, WKWebView};
use tauri::{Manager, Webview};
use tokio::sync::oneshot;

use super::{canvas, canvas_navigation, page_url, policy::require_editor, viewport};

const SCRIPT: &str = include_str!("read_text.js");
const CHANGED: &str = "The shared browser changed. Share the current view again.";

async fn visible_text(view: &Webview, url: &str) -> Result<String, String> {
    let url = serde_json::to_string(url).map_err(|_| CHANGED)?;
    let script = format!("({SCRIPT})({url})");
    let (sender, receiver) = oneshot::channel();
    view.with_webview(move |platform| {
        let Some(mtm) = MainThreadMarker::new() else {
            let _ = sender.send(None);
            return;
        };
        let sender = RefCell::new(Some(sender));
        let callback = RcBlock::new(move |value: *mut AnyObject, error: *mut NSError| {
            let value = if error.is_null() {
                unsafe { value.as_ref() }
                    .and_then(AnyObject::downcast_ref::<NSString>)
                    .map(ToString::to_string)
            } else {
                None
            };
            if let Some(sender) = sender.borrow_mut().take() {
                let _ = sender.send(value);
            }
        });
        // Use the isolated main-frame world. The site cannot replace its DOM helpers.
        unsafe {
            let view = &*platform.inner().cast::<WKWebView>();
            view.evaluateJavaScript_inFrame_inContentWorld_completionHandler(
                &NSString::from_str(&script),
                None,
                &WKContentWorld::defaultClientWorld(mtm),
                Some(&callback),
            );
        }
    })
    .map_err(|_| CHANGED)?;
    tokio::time::timeout(Duration::from_secs(3), receiver)
        .await
        .map_err(|_| "The shared browser took too long to respond.")?
        .map_err(|_| CHANGED)?
        .ok_or_else(|| CHANGED.into())
}

#[tauri::command]
pub async fn canvas_browser_read_text(
    app: tauri::AppHandle,
    webview: Webview,
    session: String,
) -> Result<String, String> {
    require_editor(webview.label())?;
    let view = app
        .get_webview(&canvas::session_label(&session)?)
        .filter(|view| view.window().label() == webview.window().label())
        .ok_or("The shared browser is closed.")?;
    if viewport::hidden(&view).await? {
        return Err("Bring the shared browser into view or resume it first.".into());
    }
    let location = page_url::read(&view).await?;
    let url = location
        .url
        .filter(|url| !location.loading && matches!(url.scheme(), "http" | "https"))
        .ok_or("Wait for the shared browser to finish loading.")?;
    if canvas_navigation::failed_url(&view).await?.is_some() {
        return Err("The shared browser could not load its page.".into());
    }
    let page = canvas_navigation::source_page(&view, url.to_string())
        .await
        .map_err(|_| CHANGED)?;
    let text = visible_text(&view, url.as_str()).await?;
    let after = page_url::read(&view).await?;
    let hidden = viewport::hidden(&view).await?;
    if hidden || !page.is_current() || after.loading || after.url.as_ref() != Some(&url) {
        return Err(CHANGED.into());
    }
    Ok(text)
}
