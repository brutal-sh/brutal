use std::{
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
};

use percent_encoding::percent_decode_str;
use tauri::{
    http::{Request, Response, StatusCode},
    AppHandle, Manager, UriSchemeContext, UriSchemeResponder, Webview, Wry,
};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_fs::FsExt;
use url::Url;

use super::{
    document_grants::DocumentReadGrant,
    policy::{require_editor, DockBounds, PREVIEW_LABEL},
    viewport, PreviewStatus,
};

pub(crate) const SCHEME: &str = "brutal-document-html";
const UNAVAILABLE: &str = "The local HTML preview is no longer available.";

#[derive(Default)]
pub(crate) struct DocumentHtml(Mutex<Selections>);

#[derive(Default)]
struct Selections {
    pending: Option<Arc<Selection>>,
    active: Option<Arc<Selection>>,
}

struct Selection {
    id: String,
    route: Url,
    folder: PathBuf,
    relative_folder: PathBuf,
    grant: DocumentReadGrant,
    ready: AtomicBool,
}

impl Selection {
    fn new(id: String, document: &Path, address: &str) -> Result<Self, String> {
        let valid_id = id.len() == 36
            && id.bytes().enumerate().all(|(index, ch)| match index {
                8 | 13 | 18 | 23 => ch == b'-',
                _ => ch.is_ascii_hexdigit(),
            });
        if !valid_id {
            return Err(UNAVAILABLE.into());
        }
        let address = address.trim();
        let relative = address
            .strip_prefix("./")
            .filter(|value| !value.is_empty() && value.len() <= 4096)
            .ok_or("Enter an HTML path beginning with ./ in this document's folder.")?;
        // Validate segments before URL parsing can normalize parent components away.
        let path = relative.split(['?', '#']).next().unwrap_or_default();
        let relative_path = decode_path(path)?;
        if !relative_path
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("html"))
        {
            return Err("Choose an .html page.".into());
        }
        let relative_folder = relative_path.parent().ok_or(UNAVAILABLE)?.to_owned();
        let folder = document.parent().ok_or(UNAVAILABLE)?.join(&relative_folder);
        let route = Url::parse(&format!("{SCHEME}://localhost/{id}/document/{relative}"))
            .map_err(|_| "The local HTML address is invalid.")?;
        Ok(Self {
            id,
            route,
            folder,
            relative_folder,
            grant: DocumentReadGrant::default(),
            ready: AtomicBool::new(false),
        })
    }

    fn resource(&self, url: &Url) -> Result<PathBuf, String> {
        if url.scheme() != SCHEME
            || url.host_str() != Some("localhost")
            || !url.username().is_empty()
            || url.password().is_some()
            || url.port().is_some()
        {
            return Err(UNAVAILABLE.into());
        }
        let prefix = format!("/{}/document/", self.id);
        let route = url.path().strip_prefix(&prefix).ok_or(UNAVAILABLE)?;
        let path = decode_path(route)?;
        let resource = path
            .strip_prefix(&self.relative_folder)
            .map_err(|_| UNAVAILABLE)?;
        if resource.as_os_str().is_empty() {
            return Err(UNAVAILABLE.into());
        }
        Ok(resource.to_owned())
    }
}

fn decode_path(address: &str) -> Result<PathBuf, String> {
    address
        .split('/')
        .map(|part| {
            let decoded = percent_decode_str(part)
                .decode_utf8()
                .map_err(|_| "The local HTML address is invalid.")?;
            if decoded.is_empty() || decoded.starts_with('.') || decoded.contains(['/', '\\', '\0'])
            {
                return Err("The local HTML address leaves the selected folder.".into());
            }
            Ok(decoded.into_owned())
        })
        .collect()
}

impl DocumentHtml {
    pub(crate) fn shutdown(&self) {
        if let Ok(mut state) = self.0.lock() {
            for selection in [state.pending.take(), state.active.take()]
                .into_iter()
                .flatten()
            {
                let _ = selection.grant.revoke();
            }
        }
    }

    fn begin(&self, selection: Arc<Selection>) -> Result<(), String> {
        let mut state = self.0.lock().map_err(|_| UNAVAILABLE)?;
        if let Some(previous) = state.pending.replace(selection) {
            previous.grant.revoke().map_err(|_| UNAVAILABLE)?;
        }
        Ok(())
    }

    fn pending_is_ready(state: &Selections, request_id: &str) -> bool {
        state.pending.as_ref().is_some_and(|pending| {
            pending.id == request_id && pending.ready.load(Ordering::Acquire)
        })
    }

    fn activate(&self, request_id: &str) -> Result<Arc<Selection>, String> {
        let mut state = self.0.lock().map_err(|_| UNAVAILABLE)?;
        if !Self::pending_is_ready(&state, request_id) {
            return Err(UNAVAILABLE.into());
        }
        let selection = state.pending.take().ok_or(UNAVAILABLE)?;
        if let Some(previous) = state.active.replace(selection.clone()) {
            previous.grant.revoke().map_err(|_| UNAVAILABLE)?;
        }
        Ok(selection)
    }

    fn active(&self) -> Option<Arc<Selection>> {
        self.0.lock().ok()?.active.clone()
    }

    pub(super) fn has_active(&self) -> bool {
        self.active().is_some()
    }

    pub(super) fn retire_active(&self) -> Result<(), String> {
        let mut state = self.0.lock().map_err(|_| UNAVAILABLE)?;
        if let Some(selection) = state.active.take() {
            selection.grant.revoke().map_err(|_| UNAVAILABLE)?;
        }
        Ok(())
    }

    fn discard(&self, id: &str) -> Result<(), String> {
        let mut state = self.0.lock().map_err(|_| UNAVAILABLE)?;
        if state
            .pending
            .as_ref()
            .is_some_and(|pending| pending.id == id)
        {
            if let Some(selection) = state.pending.take() {
                selection.grant.revoke().map_err(|_| UNAVAILABLE)?;
            }
        }
        if state.active.as_ref().is_some_and(|active| active.id == id) {
            if let Some(selection) = state.active.take() {
                selection.grant.revoke().map_err(|_| UNAVAILABLE)?;
            }
        }
        Ok(())
    }

    pub(super) fn navigation_owner(&self, url: &Url) -> Option<String> {
        let selection = self.active()?;
        let path = selection.resource(url).ok()?;
        path.extension()
            .filter(|ext| ext.eq_ignore_ascii_case("html"))?;
        Some(selection.id.clone())
    }

    pub(super) fn address(&self, url: &Url) -> Option<String> {
        let active = self.active()?;
        active.resource(url).ok()?;
        let prefix = format!("/{}/document/", active.id);
        Some(format!("./{}", url.as_str().split_once(&prefix)?.1))
    }
}

#[tauri::command]
pub async fn browser_preview_choose_document_html(
    app: AppHandle,
    webview: Webview,
    request_id: String,
    document: PathBuf,
    address: String,
) -> Result<bool, String> {
    require_editor(webview.label())?;
    if !document.is_absolute() || !app.fs_scope().is_allowed(&document) || !document.is_file() {
        return Err(
            "Open the saved local document with the file picker before previewing HTML.".into(),
        );
    }
    let selection = Arc::new(Selection::new(request_id, &document, &address)?);
    if app.fs_scope().is_forbidden(&selection.folder) {
        return Err("The local HTML folder is unavailable.".into());
    }
    let state = app.state::<DocumentHtml>();
    state.begin(selection.clone())?;
    let (result, completed) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_title("Choose the folder containing this HTML page")
        .set_parent(&webview.window())
        .set_directory(&selection.folder)
        .pick_folder(move |path| {
            let _ = result.send(path);
        });

    let result = async {
        let Some(picked) = completed.await.map_err(|_| UNAVAILABLE)? else {
            return Ok(false);
        };
        let picked = picked.into_path().map_err(|_| UNAVAILABLE)?;
        if picked != selection.folder {
            return Err("Choose the folder containing the requested HTML page.".into());
        }
        let app = app.clone();
        let selected = selection.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let scope = app.fs_scope();
            let allowed = |path: &Path| !scope.is_forbidden(path);
            selected
                .grant
                .approve(&picked, allowed)
                .map_err(|_| "The local HTML folder is unavailable.")?;
            let resource = selected
                .resource(&selected.route)
                .map_err(|_| "The local HTML address is invalid.")?;
            selected
                .grant
                .read(&resource, allowed, |_| ())
                .map_err(|error| {
                    if error.kind() == std::io::ErrorKind::NotFound {
                        "The local HTML page was not found."
                    } else {
                        "The local HTML page is unavailable."
                    }
                })?;
            selected.ready.store(true, Ordering::Release);
            Ok(true)
        })
        .await
        .map_err(|_| UNAVAILABLE)?
        .map_err(str::to_owned)
    }
    .await;
    if !matches!(result, Ok(true)) {
        state.discard(&selection.id)?;
    }
    result
}

#[tauri::command]
pub async fn browser_preview_open_document_html(
    app: AppHandle,
    webview: Webview,
    request_id: String,
    bounds: DockBounds,
    zoom: Option<f64>,
    viewport: Option<viewport::Size>,
) -> Result<PreviewStatus, String> {
    require_editor(webview.label())?;
    let state = app.state::<DocumentHtml>();
    {
        let pending = state.0.lock().map_err(|_| UNAVAILABLE)?;
        if !DocumentHtml::pending_is_ready(&pending, &request_id) {
            return Err(UNAVAILABLE.into());
        }
    }
    // Close the previous trust context before making the new resource ID active.
    if let Some(previous) = app.get_webview(PREVIEW_LABEL) {
        super::close_child(&app, &previous).await?;
    }
    let selection = state.activate(&request_id)?;
    let result = super::open_target(
        &app,
        &webview,
        selection.route.clone(),
        bounds,
        zoom,
        viewport,
    )
    .await;
    if result.is_err() {
        state.discard(&request_id)?;
    }
    result
}

#[tauri::command]
pub fn browser_preview_discard_document_html(
    app: AppHandle,
    webview: Webview,
    request_id: String,
) -> Result<(), String> {
    require_editor(webview.label())?;
    app.state::<DocumentHtml>().discard(&request_id)
}

pub(crate) fn serve(
    context: UriSchemeContext<'_, Wry>,
    request: Request<Vec<u8>>,
    responder: UriSchemeResponder,
) {
    let app = context.app_handle().clone();
    let active = (context.webview_label() == PREVIEW_LABEL && request.method() == "GET")
        .then(|| app.state::<DocumentHtml>().active())
        .flatten();
    let Some(selection) = active else {
        responder.respond(error_response(StatusCode::FORBIDDEN));
        return;
    };
    let resource = Url::parse(&request.uri().to_string())
        .ok()
        .and_then(|url| selection.resource(&url).ok());
    let Some(resource) = resource else {
        responder.respond(error_response(StatusCode::FORBIDDEN));
        return;
    };
    tauri::async_runtime::spawn_blocking(move || {
        let scope = app.fs_scope();
        let mut responder = Some(responder);
        let result = selection.grant.read(
            &resource,
            |path| !scope.is_forbidden(path),
            |bytes| {
                if let Some(responder) = responder.take() {
                    responder.respond(response(StatusCode::OK, resource_type(&resource), bytes));
                }
            },
        );
        if let (Err(error), Some(responder)) = (result, responder) {
            let status = if error.kind() == std::io::ErrorKind::NotFound {
                StatusCode::NOT_FOUND
            } else {
                StatusCode::FORBIDDEN
            };
            responder.respond(error_response(status));
        }
    });
}

fn resource_type(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|ext| ext.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase()
        .as_str()
    {
        "html" => "text/html; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        _ => "application/octet-stream",
    }
}

fn error_response(status: StatusCode) -> Response<Vec<u8>> {
    let message = if status == StatusCode::NOT_FOUND {
        "The local HTML resource was not found."
    } else {
        "The local HTML resource is outside the approved preview."
    };
    response(
        status,
        "text/plain; charset=utf-8",
        message.as_bytes().to_vec(),
    )
}

fn response(status: StatusCode, mime: &'static str, bytes: Vec<u8>) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header("Content-Type", mime)
        .header("Cache-Control", "no-store")
        .header("Referrer-Policy", "no-referrer")
        .header("X-Content-Type-Options", "nosniff")
        .header("Content-Security-Policy", "default-src 'none'; script-src 'none'; style-src brutal-document-html:; img-src brutal-document-html:; base-uri 'none'; form-action 'none'; sandbox")
        .body(bytes)
        .expect("static local preview response headers")
}

#[cfg(test)]
mod tests {
    use std::{fs, path::Path};

    use tempfile::Builder;

    use super::*;

    const FIRST: &str = "11111111-2222-4333-8444-555555555555";
    const SECOND: &str = "11111111-2222-4333-8444-555555555556";
    const ADDRESS: &str = "./site/local.html";

    #[test]
    fn dock_routes_match_only_the_active_selection_and_approved_subtree() {
        let fixture = Builder::new().prefix("brutal-html-").tempdir().unwrap();
        let project = fixture.path().canonicalize().unwrap();
        let document = project.join("fixture.pen");
        fs::write(&document, "{}").unwrap();
        let folder = project.join("site");
        fs::create_dir(&folder).unwrap();
        fs::write(folder.join("local.html"), "<p>Orchid</p>").unwrap();
        let dock = DocumentHtml::default();
        let selection = Arc::new(Selection::new(FIRST.into(), &document, ADDRESS).unwrap());
        assert_eq!(selection.folder, folder);
        dock.begin(selection.clone()).unwrap();
        assert!(dock.activate(FIRST).is_err());
        selection.grant.approve(&folder, |_| true).unwrap();
        selection.ready.store(true, Ordering::Release);
        assert!(dock.activate(SECOND).is_err());
        dock.activate(FIRST).unwrap();

        assert_eq!(dock.address(&selection.route).as_deref(), Some(ADDRESS));
        let asset = selection.route.join("marker.svg").unwrap();
        assert_eq!(selection.resource(&asset).unwrap(), Path::new("marker.svg"));
        assert!(dock.navigation_owner(&asset).is_none());
        let sibling = selection.route.join("../elsewhere/deep.html").unwrap();
        assert!(dock.navigation_owner(&sibling).is_none());
        let web = Url::parse("https://example.test/").unwrap();
        assert!(dock.navigation_owner(&web).is_none());
        assert_eq!(
            dock.navigation_owner(&selection.route).as_deref(),
            Some(FIRST)
        );

        dock.discard(FIRST).unwrap();
        assert!(dock.address(&selection.route).is_none());
        assert!(dock.navigation_owner(&selection.route).is_none());
        assert!(selection
            .grant
            .read(Path::new("local.html"), |_| true, |_| ())
            .is_err());
    }

    #[test]
    fn cancelled_selection_cannot_activate_after_another_document_opens() {
        let first =
            Arc::new(Selection::new(FIRST.into(), Path::new("/first/file.pen"), ADDRESS).unwrap());
        let second = Arc::new(
            Selection::new(SECOND.into(), Path::new("/second/file.pen"), ADDRESS).unwrap(),
        );
        let dock = DocumentHtml::default();
        dock.begin(first.clone()).unwrap();
        dock.discard(FIRST).unwrap();
        dock.begin(second.clone()).unwrap();
        // A late completion cannot replace or retire the newer pending selection.
        first.ready.store(true, Ordering::Release);
        assert!(dock.activate(FIRST).is_err());
        dock.discard(FIRST).unwrap();
        assert_eq!(
            dock.0
                .lock()
                .unwrap()
                .pending
                .as_ref()
                .map(|pending| pending.id.as_str()),
            Some(SECOND)
        );
        for input in [
            "../site/local.html",
            "./site/%2e%2e/local.html",
            "./site/a%2fb.html",
        ] {
            assert!(Selection::new(FIRST.into(), Path::new("/first/file.pen"), input).is_err());
        }
    }
}
