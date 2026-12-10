use super::*;

pub(super) async fn open_target(
    app: &tauri::AppHandle,
    webview: &Webview,
    target: url::Url,
    bounds: DockBounds,
    zoom: Option<f64>,
    viewport: Option<viewport::Size>,
    #[cfg(target_os = "macos")] snapshot: Option<dock_resume::Snapshot>,
    #[cfg(target_os = "macos")] restart: Option<dock_history::RestartHistory>,
) -> Result<PreviewStatus, String> {
    #[cfg(target_os = "macos")]
    let restore_ticket = dock_resume::next_ticket();
    let zoom = policy::preview_zoom(zoom)?;
    let size = viewport
        .unwrap_or(viewport::Size {
            width: bounds.width / zoom,
            height: bounds.height / zoom,
        })
        .validate()?;
    validate_bounds(webview, &bounds)?;
    #[cfg(target_os = "macos")]
    retire_local(app, &target).await?;
    let view = if let Some(view) = app.get_webview(PREVIEW_LABEL) {
        popups::dismiss(app, PREVIEW_LABEL);
        view.navigate(target.clone()).map_err(|e| e.to_string())?;
        view
    } else {
        let child = create_child(app, webview, &target, bounds)?;
        #[cfg(target_os = "macos")]
        if let Err(error) =
            start_child(app, &child, &target, snapshot, restart, restore_ticket).await
        {
            let _ = child.close();
            return Err(error);
        }
        child
    };
    viewport::set_bounds(&view, bounds, size).await?;
    viewport::visible(&view, true).await?;
    let mut location = page_url::read(&view).await?;
    #[cfg(target_os = "macos")]
    if target.scheme() == document_html::SCHEME && location.url.as_ref() != Some(&target) {
        location.url = Some(target.clone());
        location.loading = true;
    }
    location.url.get_or_insert(target);
    status(&view, location)
        .await?
        .ok_or("The browser closed before its viewport was ready.".into())
}

#[cfg(target_os = "macos")]
async fn retire_local(app: &tauri::AppHandle, target: &url::Url) -> Result<(), String> {
    let local = app.state::<document_html::DocumentHtml>();
    if target.scheme() != document_html::SCHEME && local.has_active() {
        local.retire_active()?;
        if let Some(previous) = app.get_webview(PREVIEW_LABEL) {
            close_child(app, &previous).await?;
        }
    }
    Ok(())
}

fn navigation_filter(
    dev_url: Option<url::Url>,
    #[cfg(target_os = "macos")] local_editor: Webview,
    #[cfg(target_os = "macos")] local_owner: Option<String>,
) -> impl Fn(&url::Url) -> bool {
    move |url| {
        let ordinary = || exports::target(url.as_str(), dev_url.as_ref()).is_ok();
        #[cfg(target_os = "macos")]
        let allowed = match &local_owner {
            Some(owner) => {
                let local = local_editor.state::<document_html::DocumentHtml>();
                let allowed = local.navigation_owner(url).as_ref() == Some(owner);
                if !allowed && local.has_active() {
                    document_html::report_blocked_navigation(&local_editor, url, None);
                }
                allowed
            }
            None => ordinary(),
        };
        #[cfg(not(target_os = "macos"))]
        let allowed = ordinary();
        if allowed {
            #[cfg(target_os = "macos")]
            dock_resume::navigation_started(url);
            NAVIGATION_GENERATION.fetch_add(1, Ordering::SeqCst);
        }
        allowed
    }
}

#[cfg(target_os = "macos")]
fn local_owner(app: &tauri::AppHandle, target: &url::Url) -> Result<Option<String>, String> {
    let local_owner = if target.scheme() == document_html::SCHEME {
        Some(
            app.state::<document_html::DocumentHtml>()
                .navigation_owner(target)
                .ok_or("The local HTML preview is no longer available.")?,
        )
    } else {
        None
    };
    Ok(local_owner)
}

fn create_child(
    app: &tauri::AppHandle,
    webview: &Webview,
    target: &url::Url,
    bounds: DockBounds,
) -> Result<Webview, String> {
    let dev_url = app.config().build.dev_url.clone();
    #[cfg(target_os = "macos")]
    let initial = url::Url::parse("about:blank").map_err(|error| error.to_string())?;
    #[cfg(not(target_os = "macos"))]
    let initial = target.clone();
    let navigation_app = app.clone();
    #[cfg(not(target_os = "macos"))]
    let local_child = false;
    #[cfg(target_os = "macos")]
    let local_owner = local_owner(app, target)?;
    #[cfg(target_os = "macos")]
    let local_child = local_owner.is_some();
    let builder = WebviewBuilder::new(PREVIEW_LABEL, WebviewUrl::External(initial))
        .incognito(true)
        .disable_drag_drop_handler()
        .on_navigation(navigation_filter(
            dev_url,
            #[cfg(target_os = "macos")]
            webview.clone(),
            #[cfg(target_os = "macos")]
            local_owner,
        ))
        .on_page_load(move |view, payload| match payload.event() {
            PageLoadEvent::Started => popups::dismiss(&navigation_app, PREVIEW_LABEL),
            PageLoadEvent::Finished => history::completed(&view, payload.url()),
        });
    // Keep the dock’s display backing outside WebKit so page snapshots can retain alpha.
    #[cfg(target_os = "macos")]
    let builder = builder.background_color(tauri::webview::Color(255, 255, 255, 0));
    add_preview_child(
        webview,
        builder,
        bounds,
        local_child,
        None,
        PREVIEW_LABEL.into(),
    )
}

#[cfg(target_os = "macos")]
async fn start_child(
    app: &tauri::AppHandle,
    child: &Webview,
    target: &url::Url,
    snapshot: Option<dock_resume::Snapshot>,
    restart: Option<dock_history::RestartHistory>,
    restore_ticket: u64,
) -> Result<(), String> {
    popups::require_user_gesture(child).await?;
    let setup = snapshot.as_ref().map_or_else(
        || dock_history::DockSetup {
            logical: restart.clone(),
            archived_native: None,
        },
        |snapshot| snapshot.dock_setup.clone(),
    );
    if matches!(target.scheme(), "http" | "https") {
        canvas_navigation::observe_dock(child, setup).await?;
    }
    let restored = match snapshot {
        Some(snapshot) => {
            let (state, scroll) = snapshot.into_parts();
            dock_resume::schedule_scroll(restore_ticket, scroll);
            dock_resume::Snapshot::restore_state(child, state)
                .await
                .is_ok()
        }
        None => false,
    };
    if !restored {
        let ticket = dock_resume::next_ticket();
        if let Some(offset) = restart.and_then(|history| history.current().offset) {
            if let Some(scroll) = dock_resume::Scroll::from_restart(
                target,
                offset,
                app.config().build.dev_url.as_ref(),
            ) {
                dock_resume::schedule_scroll(ticket, scroll);
            }
        }
        child
            .navigate(target.clone())
            .map_err(|error| error.to_string())?;
    }
    Ok(())
}
