use super::extract;

const SCRIPT: &str = include_str!("picker.js");
const LAYOUT: &str = include_str!("picker-layout.js");

#[derive(Clone, Copy, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub enum PickerAction {
    Start,
    Stop,
    Read,
    Select,
    Context,
}

pub(super) async fn update(
    view: &tauri::Webview,
    request_id: &str,
    action: PickerAction,
    index: Option<usize>,
) -> Result<serde_json::Value, String> {
    update_scoped(view, request_id, action, index, None).await
}

pub(super) async fn update_scoped(
    view: &tauri::Webview,
    request_id: &str,
    action: PickerAction,
    index: Option<usize>,
    drag_token: Option<&str>,
) -> Result<serde_json::Value, String> {
    if matches!(action, PickerAction::Select) && !index.is_some_and(|value| value < 64) {
        return Err("Choose an available element breadcrumb.".into());
    }
    let argument = serde_json::to_string(&serde_json::json!({
        "requestId": request_id, "action": action, "index": index, "dragToken": drag_token,
        "keyboardExit": cfg!(target_os = "macos") && drag_token.is_none()
    }))
    .map_err(|e| e.to_string())?;
    let script = if matches!(action, PickerAction::Start) {
        format!("({SCRIPT})({argument}, ({LAYOUT}))")
    } else {
        format!("({SCRIPT})({argument})")
    };
    if drag_token.is_some() {
        extract::evaluate_drag(view, script, request_id).await
    } else {
        extract::evaluate(view, script, request_id).await
    }
}

#[cfg(target_os = "macos")]
pub(super) fn stop_sidebar(view: &tauri::Webview) -> Result<(), String> {
    // The canvas drag picker lives in the isolated client world.
    view.eval("window.__openPenElementPicker?.stop?.()")
        .map_err(|error| error.to_string())
}

#[cfg(target_os = "macos")]
pub(super) fn cancel_canvas_drag(
    view: &objc2_web_kit::WKWebView,
    mtm: objc2::MainThreadMarker,
    token: &str,
    picked_only: Option<impl Fn() + 'static>,
) {
    use block2::RcBlock;
    use objc2::runtime::AnyObject;
    use objc2_foundation::{NSError, NSNumber, NSString};
    use objc2_web_kit::WKContentWorld;

    let token = serde_json::Value::String(token.to_owned());
    let method = if picked_only.is_some() {
        "cancelPickedDrag"
    } else {
        "cancelDrag"
    };
    let script = format!("window.__openPenElementPicker?.{method}({token})");
    let completion = picked_only.map(|on_cancel| {
        RcBlock::new(move |value: *mut AnyObject, error: *mut NSError| {
            if error.is_null()
                && unsafe { value.as_ref() }
                    .and_then(AnyObject::downcast_ref::<NSNumber>)
                    .is_some_and(NSNumber::boolValue)
            {
                on_cancel();
            }
        })
    });
    // The guest cannot change the picker in WebKit's isolated world.
    unsafe {
        view.evaluateJavaScript_inFrame_inContentWorld_completionHandler(
            &NSString::from_str(&script),
            None,
            &WKContentWorld::defaultClientWorld(mtm),
            completion.as_deref(),
        );
    }
}

pub(super) async fn stage(
    view: &tauri::Webview,
    hidden: bool,
) -> Result<serde_json::Value, String> {
    const REQUEST_ID: &str = "00000000-0000-4000-8000-000000000000";
    let argument = serde_json::json!({
        "requestId": REQUEST_ID,
        "action": if hidden { "suspend" } else { "resume" }
    });
    extract::evaluate(view, format!("({SCRIPT})({argument})"), REQUEST_ID).await
}

pub(super) fn selection_rect(
    state: &serde_json::Value,
) -> Result<Option<super::capture::CaptureRect>, String> {
    match state.get("pick") {
        None | Some(serde_json::Value::Null) => Ok(None),
        Some(pick) => serde_json::from_value(
            pick.get("box")
                .ok_or("The selected element has no capture bounds.")?
                .clone(),
        )
        .map(Some)
        .map_err(|_| "The selected element has invalid capture bounds.".into()),
    }
}
