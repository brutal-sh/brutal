use super::*;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CanvasBrowserPlacement {
    bounds: DockBounds,
    clip: Option<DockBounds>,
    viewport: viewport::Size,
}

impl CanvasBrowserPlacement {
    fn visible_bounds(&self, editor: &Webview) -> Result<DockBounds, String> {
        let bounds = self.bounds;
        let Some(clip) = self.clip else {
            validate_bounds(editor, &bounds)?;
            return Ok(bounds);
        };
        if !cfg!(target_os = "macos") {
            return Err("Clipped canvas browsers are available on macOS.".into());
        }
        DockBounds {
            x: 0.0,
            y: 0.0,
            ..bounds
        }
        .validate(bounds.width, bounds.height)?;
        validate_bounds(editor, &clip)?;
        if !bounds.x.is_finite()
            || !bounds.y.is_finite()
            || clip.x < bounds.x
            || clip.y < bounds.y
            || clip.x + clip.width > bounds.x + bounds.width
            || clip.y + clip.height > bounds.y + bounds.height
        {
            return Err("The visible browser area must fit inside the canvas browser.".into());
        }
        Ok(clip)
    }
}

/// Only the editor can create or position a child. A hidden child keeps its current page.
#[tauri::command]
pub async fn canvas_browser_sync(
    app: tauri::AppHandle,
    webview: Webview,
    session: String,
    url: String,
    placement: Option<CanvasBrowserPlacement>,
    document_request_id: Option<String>,
    keep_media_playing: Option<bool>,
    initial_viewport: Option<InitialViewport>,
) -> Result<(), String> {
    require_editor(webview.label())?;
    let label = session_label(&session)?;
    let view = app.get_webview(&label);
    let Some(placement) = placement else {
        return hide(&webview, view, keep_media_playing.unwrap_or(false)).await;
    };
    let visible = placement.visible_bounds(&webview)?;
    let size = placement.viewport.validate()?;
    let local_target = local_target(&app, &label, &url, document_request_id.as_deref())?;
    let view = match view {
        Some(view) => view,
        None => {
            let child = Child {
                app: &app,
                webview: &webview,
                session: &session,
                label,
            };
            child
                .open(
                    &url,
                    local_target,
                    initial_viewport,
                    placement.bounds,
                    size,
                    visible,
                )
                .await?
        }
    };
    #[cfg(target_os = "macos")]
    viewport::set_canvas_bounds(&view, placement.bounds, size, visible).await?;
    #[cfg(not(target_os = "macos"))]
    viewport::set_bounds(&view, placement.bounds, size).await?;
    viewport::canvas_visibility(&view, true, false)
        .await
        .map(|_| ())
}

async fn hide(
    editor: &Webview,
    view: Option<Webview>,
    keep_media_playing: bool,
) -> Result<(), String> {
    if let Some(view) = view {
        if viewport::canvas_visibility(&view, false, keep_media_playing).await? {
            editor.set_focus().map_err(|error| error.to_string())?;
        }
    }
    Ok(())
}

fn local_target(
    app: &tauri::AppHandle,
    label: &str,
    url: &str,
    document_request_id: Option<&str>,
) -> Result<Option<Url>, String> {
    let document_relative = url.starts_with("./") || url.starts_with("../");
    if document_relative != document_request_id.is_some() {
        return Err("The canvas browser needs a current local HTML grant.".into());
    }
    #[cfg(target_os = "macos")]
    return document_request_id
        .map(|request| {
            app.state::<document_html::CanvasDocumentHtml>()
                .target(label, request, url)
        })
        .transpose();
    #[cfg(not(target_os = "macos"))]
    match document_request_id {
        Some(_) => Err("Local HTML previews are available on macOS.".into()),
        None => Ok(None),
    }
}

struct Child<'a> {
    app: &'a tauri::AppHandle,
    webview: &'a Webview,
    session: &'a str,
    label: String,
}

impl Child<'_> {
    async fn open(
        &self,
        url: &str,
        local_target: Option<Url>,
        initial_viewport: Option<InitialViewport>,
        bounds: DockBounds,
        size: viewport::Size,
        visible: DockBounds,
    ) -> Result<Webview, String> {
        let app = self.app;

        let initial_viewport = initial_viewport
            .map(InitialViewport::validated)
            .transpose()?;
        let dev_url = app.config().build.dev_url.clone();
        let approved_origin = worktree_origin(app, self.session)?;
        let local = local_target.is_some();
        let target = match local_target {
            Some(target) if approved_origin.is_none() => target,
            Some(_) => return Err("A worktree preview cannot use a local HTML grant.".into()),
            None => canvas_browser_target(url, dev_url.as_ref(), approved_origin.as_ref())?,
        };
        let child = self.create_child(&target, approved_origin.clone(), visible, local)?;
        #[cfg(target_os = "macos")]
        {
            let approved_target = approved_origin.map(|_| target.clone());
            let attached = async {
                self.attach(&child, approved_target).await?;
                if let Some((zoom, offset)) = initial_viewport {
                    // Lay out at the full tile size before the first navigation can finish.
                    viewport::set_canvas_bounds(&child, bounds, size, visible).await?;
                    canvas_navigation::restore_initial_viewport(
                        &child,
                        target.clone(),
                        zoom,
                        offset,
                    )
                    .await?;
                }
                child.navigate(target).map_err(|error| error.to_string())
            }
            .await;
            if let Err(error) = attached {
                let _ = canvas_input::detach(&child).await;
                let _ = viewport::detach(&child).await;
                let _ = child.close();
                return Err(error);
            }
        }
        Ok(child)
    }

    #[cfg(target_os = "macos")]
    async fn attach(&self, child: &Webview, approved_target: Option<Url>) -> Result<(), String> {
        popups::require_user_gesture(child).await?;
        canvas_navigation::attach(child, self.webview, self.session, approved_target).await?;
        canvas_input::attach(child, self.webview, self.session).await
    }

    fn create_child(
        &self,
        target: &Url,
        approved_origin: Option<Origin>,
        visible: DockBounds,
        local: bool,
    ) -> Result<Webview, String> {
        let app = self.app;
        let webview = self.webview;
        let label = self.label.clone();
        // Install the navigation observer before starting the first real request.
        let initial = if cfg!(target_os = "macos") {
            url::Url::parse("about:blank").map_err(|error| error.to_string())?
        } else {
            target.clone()
        };
        let navigation_app = app.clone();
        let navigation_owner = label.clone();
        let builder = WebviewBuilder::new(label, WebviewUrl::External(initial))
            .incognito(true)
            .disable_drag_drop_handler()
            .on_navigation(self.navigation_filter(local, approved_origin.clone()))
            .on_page_load(move |_, load| {
                if matches!(load.event(), tauri::webview::PageLoadEvent::Started) {
                    popups::dismiss(&navigation_app, &navigation_owner);
                }
            });
        add_preview_child(
            webview,
            builder,
            visible,
            local,
            approved_origin,
            self.label.clone(),
        )
    }

    fn navigation_filter(
        &self,
        local: bool,
        policy_origin: Option<Origin>,
    ) -> impl Fn(&Url) -> bool + Send + 'static {
        let dev_url = self.app.config().build.dev_url.clone();
        #[cfg(target_os = "macos")]
        let (local_editor, local_label, local_session) = (
            self.webview.clone(),
            self.label.clone(),
            self.session.to_owned(),
        );
        move |url| {
            #[cfg(target_os = "macos")]
            if local {
                let Some(owner) = local_editor
                    .state::<document_html::CanvasDocumentHtml>()
                    .get(&local_label)
                else {
                    return false;
                };
                let allowed = owner.navigation_owner(url).is_some();
                if !allowed && owner.has_active() {
                    document_html::report_blocked_navigation(
                        &local_editor,
                        url,
                        Some(&local_session),
                    );
                }
                return allowed;
            }
            canvas_browser_target(url.as_str(), dev_url.as_ref(), policy_origin.as_ref()).is_ok()
        }
    }
}
