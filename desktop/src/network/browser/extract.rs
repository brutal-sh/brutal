use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::time::{sleep, timeout_at, Instant};

const SCRIPT: &str = concat!(
    "(() => {\n",
    include_str!("extract/styles.js"),
    "\n",
    include_str!("extract/media.js"),
    "\n",
    include_str!("extract/geometry.js"),
    "\n",
    include_str!("extract/decorations.js"),
    "\n",
    include_str!("extract/traversal.js"),
    "\n",
    include_str!("extract/elements.js"),
    "\n",
    include_str!("extract.js"),
    "\nreturn extractPage\n})()"
);
const IDENTIFY_RASTER: &str = include_str!("identify-raster.js");
const MAX_PAYLOAD_BYTES: usize = 16 * 1024 * 1024;
const LAZY_IMAGE_WAIT: Duration = Duration::from_secs(3);
const LAZY_IMAGE_POLL: Duration = Duration::from_millis(100);

fn validate_result(input: &str, request_id: &str) -> Result<serde_json::Value, String> {
    if input.len() > MAX_PAYLOAD_BYTES {
        return Err("The page exceeds the editable import payload limit.".into());
    }
    let value: serde_json::Value = serde_json::from_str(input)
        .map_err(|_| "The browser returned an invalid page description.")?;
    if value.get("requestId").and_then(|id| id.as_str()) != Some(request_id) {
        return Err("The browser returned an expired import response. Try again.".into());
    }
    if let Some(error) = value.get("error").and_then(|error| error.as_str()) {
        return Err(error.chars().take(500).collect());
    }
    Ok(value)
}

pub async fn page(
    view: &tauri::Webview,
    request_id: &str,
    selected: bool,
    target: &url::Url,
    drag_token: Option<&str>,
) -> Result<serde_json::Value, String> {
    page_with_metadata(view, request_id, selected, target, drag_token, false).await
}

pub async fn page_with_metadata(
    view: &tauri::Webview,
    request_id: &str,
    selected: bool,
    target: &url::Url,
    drag_token: Option<&str>,
    include_metadata: bool,
) -> Result<serde_json::Value, String> {
    let argument = serde_json::to_string(request_id).map_err(|e| e.to_string())?;
    let url = serde_json::to_string(target.as_str()).map_err(|e| e.to_string())?;
    let drag = drag_token.is_some();
    let drag_token = serde_json::to_string(&drag_token).map_err(|e| e.to_string())?;
    let macos = cfg!(target_os = "macos");
    let run = |phase| {
        let script = format!(
            "(() => {{ {IDENTIFY_RASTER}\nreturn ({SCRIPT})({argument}, {selected}, \"{phase}\", {url}, {macos}, {drag_token}, {include_metadata}); }})()"
        );
        async move {
            if drag {
                evaluate_drag(view, script, request_id).await
            } else {
                evaluate(view, script, request_id).await
            }
        }
    };
    let first = run("prepare").await?;
    if first.get("pendingImages").and_then(|value| value.as_bool()) != Some(true) {
        return Ok(first);
    }

    let deadline = Instant::now() + LAZY_IMAGE_WAIT;
    while Instant::now() < deadline {
        sleep(LAZY_IMAGE_POLL).await;
        let Ok(state) = timeout_at(deadline, run("status")).await else {
            break;
        };
        let state = state?;
        match state.get("pendingImages").and_then(|value| value.as_bool()) {
            Some(false) => break,
            Some(true) => {}
            None => return Err("The browser returned invalid image preparation state.".into()),
        }
    }
    // A slow or broken image is still reported by the final extractor at its own element path.
    run("finish").await
}

/// Keep the trusted gesture receipt in a JavaScript world the site cannot modify.
#[cfg(target_os = "macos")]
pub(super) async fn evaluate_drag(
    view: &tauri::Webview,
    script: String,
    request_id: &str,
) -> Result<serde_json::Value, String> {
    use block2::RcBlock;
    use objc2::{runtime::AnyObject, MainThreadMarker};
    use objc2_foundation::{NSError, NSString};
    use objc2_web_kit::{WKContentWorld, WKWebView};
    use std::cell::RefCell;

    let (sender, receiver) = tokio::sync::oneshot::channel();
    let script = format!("JSON.stringify({script})");
    view.with_webview(move |native| {
        let Some(mtm) = MainThreadMarker::new() else {
            let _ = sender.send(Err("Browser drag needs the main thread."));
            return;
        };
        let pending = RefCell::new(Some(sender));
        let completion = RcBlock::new(move |value: *mut AnyObject, error: *mut NSError| {
            let result = if error.is_null() {
                unsafe { value.as_ref() }
                    .and_then(AnyObject::downcast_ref::<NSString>)
                    .map(ToString::to_string)
                    .ok_or("The browser returned an invalid drag response.")
            } else {
                Err("The browser could not read the dragged element. Try again.")
            };
            if let Some(sender) = pending.borrow_mut().take() {
                let _ = sender.send(result);
            }
        });
        // The entire operation, including the callback, stays on WebKit's main thread.
        unsafe {
            let view = &*native.inner().cast::<WKWebView>();
            view.evaluateJavaScript_inFrame_inContentWorld_completionHandler(
                &NSString::from_str(&script),
                None,
                &WKContentWorld::defaultClientWorld(mtm),
                Some(&completion),
            );
        }
    })
    .map_err(|error| error.to_string())?;
    let result = tokio::time::timeout(Duration::from_secs(5), receiver)
        .await
        .map_err(|_| "The browser drag response timed out.")?
        .map_err(|_| "The browser closed before the drag finished.")??;
    validate_result(&result, request_id)
}

#[cfg(not(target_os = "macos"))]
pub(super) async fn evaluate_drag(
    _view: &tauri::Webview,
    _script: String,
    _request_id: &str,
) -> Result<serde_json::Value, String> {
    Err("Dragging elements from live canvas browsers requires macOS.".into())
}

pub(super) async fn evaluate(
    view: &tauri::Webview,
    script: String,
    request_id: &str,
) -> Result<serde_json::Value, String> {
    if request_id.len() != 36
        || !request_id
            .bytes()
            .all(|byte| byte.is_ascii_hexdigit() || byte == b'-')
    {
        return Err("Invalid browser import request identifier.".into());
    }
    let (sender, receiver) = tokio::sync::oneshot::channel();
    let sender = Arc::new(Mutex::new(Some(sender)));
    view.eval_with_callback(script, move |result| {
        if let Ok(mut pending) = sender.lock() {
            if let Some(sender) = pending.take() {
                let _ = sender.send(result);
            }
        }
    })
    .map_err(|e| e.to_string())?;
    let result = tokio::time::timeout(Duration::from_secs(15), receiver)
        .await
        .map_err(|_| "Page extraction timed out. The design was not changed.")?
        .map_err(|_| "The browser closed before extraction finished.")?;
    validate_result(&result, request_id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_expired_malformed_and_oversized_payloads() {
        assert!(validate_result("not json", "request").is_err());
        assert!(validate_result(r#"{"requestId":"old"}"#, "request").is_err());
        assert!(validate_result(&" ".repeat(MAX_PAYLOAD_BYTES + 1), "request").is_err());
        assert!(validate_result(r#"{"requestId":"request","nodes":[]}"#, "request").is_ok());
    }
}
