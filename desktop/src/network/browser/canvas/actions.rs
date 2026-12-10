use super::*;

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
    let checked = perform_drag(&view, &request_id, &token, action, &target).await;
    #[cfg(target_os = "macos")]
    if checked.is_err() && matches!(action, CanvasBrowserDragAction::Start) {
        let _ = canvas_input::drag(&view, &token, canvas_input::Drag::Clear).await;
        let _ =
            picker::update_scoped(&view, &request_id, PickerAction::Stop, None, Some(&token)).await;
    }
    checked
}

async fn perform_drag(
    view: &Webview,
    request_id: &str,
    token: &str,
    action: CanvasBrowserDragAction,
    target: &Url,
) -> Result<serde_json::Value, String> {
    let result = match action {
        CanvasBrowserDragAction::Extract => {
            extract::page(view, request_id, true, target, Some(token)).await
        }
        action => {
            let picker_action = match action {
                CanvasBrowserDragAction::Start => PickerAction::Start,
                CanvasBrowserDragAction::Stop => PickerAction::Stop,
                CanvasBrowserDragAction::Read => PickerAction::Read,
                CanvasBrowserDragAction::Context => PickerAction::Context,
                CanvasBrowserDragAction::Extract => unreachable!(),
            };
            picker::update_scoped(view, request_id, picker_action, None, Some(token)).await
        }
    }?;
    let after = page_url::read(view).await?;
    if after.loading
        || after.url.as_ref() != Some(target)
        || result.get("url").and_then(|value| value.as_str()) != Some(target.as_str())
    {
        return Err("The browser page changed during the drag. Try again.".into());
    }
    #[cfg(target_os = "macos")]
    match action {
        CanvasBrowserDragAction::Start => {
            canvas_input::drag(view, token, canvas_input::Drag::Check).await?;
        }
        CanvasBrowserDragAction::Extract | CanvasBrowserDragAction::Context => {
            canvas_input::drag(view, token, canvas_input::Drag::Extracted).await?;
        }
        _ => {}
    }
    Ok(result)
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
        (CanvasBrowserAction::Close, view) => return close(&app, &label, view, session).await,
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

async fn close(
    app: &tauri::AppHandle,
    label: &str,
    view: Option<Webview>,
    session: String,
) -> Result<(), String> {
    popups::close_owned(app, label);
    let close = if let Some(view) = view {
        #[cfg(target_os = "macos")]
        let _ = canvas_input::detach(&view).await;
        #[cfg(target_os = "macos")]
        let retired = canvas_navigation::retire(&view).await;
        let detached = viewport::detach(&view).await;
        let closed = view.close().map_err(|error| error.to_string());
        popups::close_owned(app, label);
        let result = detached.and(closed);
        #[cfg(target_os = "macos")]
        let result = result.and(retired);
        result
    } else {
        Ok(())
    };
    let released = detach_worktree(app, session).await;
    close.and(released)
}
