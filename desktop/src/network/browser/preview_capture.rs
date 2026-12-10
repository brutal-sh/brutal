use super::*;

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
    include_metadata: Option<bool>,
) -> Result<serde_json::Value, String> {
    require_editor(webview.label())?;
    let (view, target, generation) = preview_operation(&app, session.as_deref(), &url).await?;
    let location = page_url::read(&view).await?;
    if !generation.is_current() || location.loading || location.url.as_ref() != Some(&target) {
        return Err("Wait for the page to finish loading, then import again.".into());
    }
    let result = extract::page_with_metadata(
        &view,
        &request_id,
        selected.unwrap_or(false),
        &target,
        None,
        include_metadata.unwrap_or(false),
    )
    .await?;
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
        let rect = selection(&staged, selected.unwrap_or(false))?;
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

fn selection(
    staged: &serde_json::Value,
    selected: bool,
) -> Result<Option<capture::CaptureRect>, String> {
    if !selected {
        return Ok(None);
    }
    picker::selection_rect(staged)?
        .map(Some)
        .ok_or_else(|| "The element selection is no longer available. Select it again.".into())
}
