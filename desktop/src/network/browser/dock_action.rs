use super::*;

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
        return cancel_canvas_capture(&app, &session, action).await;
    }
    if matches!(action, PreviewAction::CancelCapture) {
        CAPTURE_GENERATION.fetch_add(1, Ordering::SeqCst);
        return Ok(());
    }
    let dock_session = dock_session.as_deref();
    #[cfg(target_os = "macos")]
    let dock_session = dock_session.filter(|id| dock_resume::valid_id(id));
    if matches!(action, PreviewAction::Forget) {
        #[cfg(target_os = "macos")]
        if let Some(id) = dock_session {
            dock_resume::forget(id);
        }
        return Ok(());
    }
    let closing = matches!(action, PreviewAction::Close | PreviewAction::Suspend);
    #[cfg(target_os = "macos")]
    prepare_action(&app, &action, closing, dock_session)?;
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
    run_action(&app, &webview, &view, action).await
}

async fn cancel_canvas_capture(
    app: &tauri::AppHandle,
    session: &str,
    action: PreviewAction,
) -> Result<(), String> {
    if !matches!(action, PreviewAction::CancelCapture) {
        return Err("Use the canvas browser controls for this action.".into());
    }
    #[cfg(target_os = "macos")]
    if let Some(view) = preview_view(app, Some(session))? {
        canvas_navigation::cancel_sidebar_operations(&view).await?;
        picker::stop_sidebar(&view)?;
    }
    #[cfg(not(target_os = "macos"))]
    canvas::session_label(session)?;
    Ok(())
}

#[cfg(target_os = "macos")]
fn prepare_action(
    app: &tauri::AppHandle,
    action: &PreviewAction,
    closing: bool,
    dock_session: Option<&str>,
) -> Result<(), String> {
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
    Ok(())
}

async fn run_action(
    app: &tauri::AppHandle,
    webview: &Webview,
    view: &Webview,
    action: PreviewAction,
) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    if matches!(action, PreviewAction::Back | PreviewAction::Forward)
        && step_history(app, view, matches!(action, PreviewAction::Back)).await?
    {
        return Ok(());
    }
    match action {
        PreviewAction::Back => view.eval("history.back()"),
        PreviewAction::Forward => view.eval("history.forward()"),
        PreviewAction::Reload => return reload(app, view).await,
        PreviewAction::Focus => view.set_focus(),
        PreviewAction::Close | PreviewAction::Suspend => {
            close_child(app, view).await?;
            webview.set_focus()
        }
        PreviewAction::Forget | PreviewAction::CancelCapture => Ok(()),
    }
    .map_err(|e| e.to_string())
}

async fn reload(app: &tauri::AppHandle, view: &Webview) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    if let Some(target) = canvas_navigation::failed_url(view).await? {
        return view.navigate(target).map_err(|error| error.to_string());
    }
    let location = page_url::read(view).await?;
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
    .map_err(|e| e.to_string())
}

#[cfg(target_os = "macos")]
async fn step_history(app: &tauri::AppHandle, view: &Webview, back: bool) -> Result<bool, String> {
    if app.state::<document_html::DocumentHtml>().has_active() {
        viewport::navigate_history(view, back).await?;
        return Ok(true);
    }
    if back && canvas_navigation::recover_previous_page(view).await? {
        canvas_navigation::cancel_dock_history_step(view).await?;
        return Ok(true);
    }
    let location = page_url::read(view).await?;
    if location.loading
        && canvas_navigation::dock_history_availability(view)
            .await?
            .is_some()
    {
        return Ok(true);
    }
    if !location.loading {
        let position = match location.url {
            Some(url) => dock_resume::current_scroll(view, url).await,
            None => None,
        };
        if let Some(destination) =
            canvas_navigation::dock_history_destination(view, back, position).await?
        {
            if let Some(destination) = destination {
                navigate_to_entry(app, view, destination).await?;
            }
            return Ok(true);
        }
    }
    Ok(false)
}

#[cfg(target_os = "macos")]
async fn navigate_to_entry(
    app: &tauri::AppHandle,
    view: &Webview,
    destination: dock_history::RestartEntry,
) -> Result<(), String> {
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
        canvas_navigation::cancel_dock_history_step(view).await?;
        return Err(error.to_string());
    }
    Ok(())
}
