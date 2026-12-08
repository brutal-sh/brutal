use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
};

use percent_encoding::percent_decode_str;
use tauri::{
    http::{Request, Response, StatusCode},
    AppHandle, Emitter, EventTarget, Manager, UriSchemeContext, UriSchemeResponder, Webview, Wry,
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
pub(crate) struct CanvasDocumentHtml(Mutex<HashMap<String, Arc<DocumentHtml>>>);

#[derive(Default)]
struct Selections {
    closed: bool,
    pending: Option<Arc<Selection>>,
    active: Option<Arc<Selection>>,
    additional_folders: Vec<Arc<Selection>>,
}

struct Selection {
    id: String,
    document: PathBuf,
    entry: String,
    address_prefix: String,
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
        if address.len() > 4098 {
            return Err("The local HTML address is too long.".into());
        }
        let mut base = document.parent().ok_or(UNAVAILABLE)?.to_owned();
        let mut relative = address;
        if let Some(tail) = relative.strip_prefix("./") {
            relative = tail;
        } else if relative.starts_with("../") {
            // Resolve parent steps from the saved document itself. They never enter the
            // virtual URL, where URL normalization could escape the request's namespace.
            let saved = document
                .canonicalize()
                .map_err(|_| "Open the saved local document before previewing HTML.")?;
            base = saved.parent().ok_or(UNAVAILABLE)?.to_owned();
            while let Some(tail) = relative.strip_prefix("../") {
                if !base.pop() {
                    return Err("The local HTML address goes above the filesystem root.".into());
                }
                relative = tail;
            }
        } else {
            return Err("Enter an HTML path beginning with ./ or ../.".into());
        }
        // Validate segments before URL parsing can normalize parent components away.
        let path = relative.split(['?', '#']).next().unwrap_or_default();
        let relative_path = decode_path(path)?;
        if !is_html(&relative_path) {
            return Err("Choose an .html page.".into());
        }
        let relative_folder = relative_path.parent().ok_or(UNAVAILABLE)?.to_owned();
        let folder = base.join(&relative_folder);
        if folder.parent().is_none() {
            return Err("Choose an HTML page in a folder below the filesystem root.".into());
        }
        let route = Url::parse(&format!("{SCHEME}://localhost/{id}/document/{relative}"))
            .map_err(|_| "The local HTML address is invalid.")?;
        Ok(Self {
            id,
            document: document.to_owned(),
            entry: address.to_owned(),
            address_prefix: address[..address.len() - relative.len()].to_owned(),
            route,
            folder,
            relative_folder,
            grant: DocumentReadGrant::default(),
            ready: AtomicBool::new(false),
        })
    }

    fn approve(
        &self,
        picked: &Path,
        is_allowed: impl Fn(&Path) -> bool,
    ) -> Result<(), &'static str> {
        if picked != self.folder {
            return Err("Choose the folder containing the requested HTML page.");
        }
        self.grant
            .approve(picked, is_allowed)
            .map_err(|_| "The local HTML folder is unavailable.")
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

    fn target(&self, address: &str) -> Result<Option<Url>, String> {
        let Some(relative) = address.trim().strip_prefix(self.address_prefix.as_str()) else {
            return Ok(None);
        };
        if relative.len() > 4096 {
            return Err("The local HTML address is too long.".into());
        }
        let path = decode_path(relative.split(['?', '#']).next().unwrap_or_default())?;
        if !is_html(&path) {
            return Err("Choose an .html page.".into());
        }
        if !path.starts_with(&self.relative_folder) {
            return Ok(None);
        }
        let target = Url::parse(&format!(
            "{SCHEME}://localhost/{}/document/{relative}",
            self.id
        ))
        .map_err(|_| "The local HTML address is invalid.")?;
        self.resource(&target)?;
        Ok(Some(target))
    }
}

fn is_html(path: &Path) -> bool {
    path.extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("html"))
}

pub(super) fn report_blocked_navigation(editor: &Webview, url: &Url, session: Option<&str>) {
    if url.scheme() == SCHEME && is_html(Path::new(url.path())) {
        let _ = editor.emit_to(
            EventTarget::webview(editor.label().to_owned()),
            "browser-preview:local-navigation-blocked",
            session,
        );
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
            state.closed = true;
            let _ = Self::revoke_additional_folders(&mut state);
            for selection in [state.pending.take(), state.active.take()]
                .into_iter()
                .flatten()
            {
                let _ = selection.grant.revoke();
            }
        }
    }

    fn revoke_additional_folders(state: &mut Selections) -> Result<(), String> {
        let mut result = Ok(());
        for folder in state.additional_folders.drain(..) {
            result = folder
                .grant
                .revoke()
                .map_err(|_| UNAVAILABLE.into())
                .and(result);
        }
        result
    }

    fn begin(&self, selection: Arc<Selection>) -> Result<(), String> {
        let mut state = self.0.lock().map_err(|_| UNAVAILABLE)?;
        if state.closed {
            return Err(UNAVAILABLE.into());
        }
        if let Some(previous) = state.pending.replace(selection) {
            previous.grant.revoke().map_err(|_| UNAVAILABLE)?;
        }
        Ok(())
    }

    fn is_pending(&self, request_id: &str) -> Result<bool, String> {
        let state = self.0.lock().map_err(|_| UNAVAILABLE)?;
        Ok(state
            .pending
            .as_ref()
            .is_some_and(|pending| pending.id == request_id))
    }

    fn accepts_document_choice(
        &self,
        request_id: &str,
        document: &Path,
        picked: Option<&Path>,
    ) -> Result<bool, String> {
        if !self.is_pending(request_id)? {
            return Ok(false);
        }
        match picked {
            None => Ok(false),
            Some(path) if path == document => Ok(true),
            Some(_) => Err("Choose the document already open in Brutal.".into()),
        }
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
        Self::revoke_additional_folders(&mut state)?;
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
            Self::revoke_additional_folders(&mut state)?;
            if let Some(selection) = state.active.take() {
                selection.grant.revoke().map_err(|_| UNAVAILABLE)?;
            }
        }
        if let Some(index) = state
            .additional_folders
            .iter()
            .position(|folder| folder.id == id)
        {
            state
                .additional_folders
                .remove(index)
                .grant
                .revoke()
                .map_err(|_| UNAVAILABLE)?;
        }
        Ok(())
    }

    fn resolve(&self, url: &Url) -> Option<(Arc<Selection>, PathBuf)> {
        let state = self.0.lock().ok()?;
        let initial = state.active.as_ref()?;
        std::iter::once(initial)
            .chain(&state.additional_folders)
            .find_map(|folder| Some((folder.clone(), folder.resource(url).ok()?)))
    }

    pub(super) fn navigation_owner(&self, url: &Url) -> Option<String> {
        let (selection, path) = self.resolve(url)?;
        is_html(&path).then(|| selection.id.clone())
    }

    pub(super) fn address(&self, url: &Url) -> Option<String> {
        let (active, _) = self.resolve(url)?;
        let prefix = format!("/{}/document/", active.id);
        Some(format!(
            "{}{}",
            active.address_prefix,
            url.as_str().split_once(&prefix)?.1
        ))
    }

    pub(super) fn approved_target(&self, address: &str) -> Result<Option<Url>, String> {
        let state = self.0.lock().map_err(|_| UNAVAILABLE)?;
        let initial = state.active.as_ref().ok_or(UNAVAILABLE)?;
        for folder in std::iter::once(initial).chain(&state.additional_folders) {
            if let Some(target) = folder.target(address)? {
                return Ok(Some(target));
            }
        }
        Ok(None)
    }

    pub(super) fn approve_navigation(&self, request: &str, address: &str) -> Result<Url, String> {
        let mut state = self.0.lock().map_err(|_| UNAVAILABLE)?;
        let initial = state.active.as_ref().ok_or(UNAVAILABLE)?;
        let pending = state.pending.as_ref().ok_or(UNAVAILABLE)?;
        if !Self::pending_is_ready(&state, request)
            || pending.document != initial.document
            || pending.entry != address
        {
            return Err(UNAVAILABLE.into());
        }
        let selection = state.pending.take().ok_or(UNAVAILABLE)?;
        let target = selection.route.clone();
        // Keep explicitly approved folders for this same tile's Back/Forward history.
        state.additional_folders.push(selection);
        Ok(target)
    }
}

impl CanvasDocumentHtml {
    fn begin(&self, label: String, selection: Arc<Selection>) -> Result<Arc<DocumentHtml>, String> {
        let mut owners = self.0.lock().map_err(|_| UNAVAILABLE)?;
        let owner = owners.entry(label).or_default();
        if owner
            .active()
            .is_some_and(|initial| initial.document != selection.document)
        {
            return Err(UNAVAILABLE.into());
        }
        owner.begin(selection)?;
        Ok(owner.clone())
    }

    pub(super) fn get(&self, label: &str) -> Option<Arc<DocumentHtml>> {
        self.0.lock().ok()?.get(label).cloned()
    }

    pub(super) fn discard(&self, label: &str, request_id: &str) -> Result<(), String> {
        let mut owners = self.0.lock().map_err(|_| UNAVAILABLE)?;
        if let Some(owner) = owners.get(label) {
            owner.discard(request_id)?;
            let empty = {
                let state = owner.0.lock().map_err(|_| UNAVAILABLE)?;
                state.active.is_none() && state.pending.is_none()
            };
            if empty {
                owners.remove(label);
            }
        }
        Ok(())
    }

    pub(super) fn close(&self, label: &str) {
        if let Ok(mut owners) = self.0.lock() {
            if let Some(owner) = owners.remove(label) {
                owner.shutdown();
            }
        }
    }

    pub(crate) fn shutdown(&self) {
        if let Ok(mut owners) = self.0.lock() {
            for (_, owner) in owners.drain() {
                owner.shutdown();
            }
        }
    }

    pub(super) fn target(&self, label: &str, request: &str, address: &str) -> Result<Url, String> {
        let owner = self.get(label).ok_or(UNAVAILABLE)?;
        if let Some(active) = owner.active() {
            if active.id == request && active.entry == address {
                return Ok(active.route.clone());
            }
            return Err(UNAVAILABLE.into());
        }
        {
            let state = owner.0.lock().map_err(|_| UNAVAILABLE)?;
            if state
                .pending
                .as_ref()
                .is_none_or(|pending| pending.entry != address)
            {
                return Err(UNAVAILABLE.into());
            }
        }
        Ok(owner.activate(request)?.route.clone())
    }
}

async fn choose_saved_document(
    app: &AppHandle,
    webview: &Webview,
    document: &Path,
) -> Result<Option<PathBuf>, String> {
    let (result, completed) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_title("Choose the open document to preview its local HTML")
        .set_parent(&webview.window())
        .set_directory(document.parent().ok_or(UNAVAILABLE)?)
        .set_file_name(document.file_name().ok_or(UNAVAILABLE)?.to_string_lossy())
        .pick_file(move |path| {
            let _ = result.send(path);
        });
    completed
        .await
        .map_err(|_| UNAVAILABLE)?
        .map(|path| path.into_path().map_err(|_| UNAVAILABLE.into()))
        .transpose()
}

#[tauri::command]
pub async fn browser_preview_choose_document_html(
    app: AppHandle,
    webview: Webview,
    request_id: String,
    document: PathBuf,
    address: String,
    canvas_session: Option<String>,
) -> Result<bool, String> {
    require_editor(webview.label())?;
    let scope = app.fs_scope();
    if !document.is_absolute() || scope.is_forbidden(&document) || !document.is_file() {
        return Err("Open a saved local document before previewing HTML.".into());
    }
    let needs_document_choice = !scope.is_allowed(&document);
    let selection = Arc::new(Selection::new(request_id, &document, &address)?);
    if app.fs_scope().is_forbidden(&selection.folder) {
        return Err("The local HTML folder is unavailable.".into());
    }
    let canvas = canvas_session
        .as_deref()
        .map(super::canvas::session_label)
        .transpose()?
        .map(|label| {
            app.state::<CanvasDocumentHtml>()
                .begin(label, selection.clone())
        })
        .transpose()?;
    let dock = app.state::<DocumentHtml>();
    let state = canvas.as_deref().unwrap_or(&dock);
    if canvas.is_none() {
        state.begin(selection.clone())?;
    }
    let result = async {
        if needs_document_choice {
            if !state.is_pending(&selection.id)? {
                return Ok(false);
            }
            let picked = choose_saved_document(&app, &webview, &document).await?;
            if !state.accepts_document_choice(&selection.id, &document, picked.as_deref())? {
                return Ok(false);
            }
        }

        let (result, completed) = tokio::sync::oneshot::channel();
        app.dialog()
            .file()
            .set_title("Choose the folder containing this HTML page")
            .set_parent(&webview.window())
            .set_directory(&selection.folder)
            .pick_folder(move |path| {
                let _ = result.send(path);
            });
        let Some(picked) = completed.await.map_err(|_| UNAVAILABLE)? else {
            return Ok(false);
        };
        let picked = picked.into_path().map_err(|_| UNAVAILABLE)?;
        let app = app.clone();
        let selected = selection.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let scope = app.fs_scope();
            let allowed = |path: &Path| !scope.is_forbidden(path);
            selected.approve(&picked, allowed)?;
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
        None,
        None,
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
    canvas_session: Option<String>,
) -> Result<(), String> {
    require_editor(webview.label())?;
    if let Some(session) = canvas_session {
        let label = super::canvas::session_label(&session)?;
        return app
            .state::<CanvasDocumentHtml>()
            .discard(&label, &request_id);
    }
    app.state::<DocumentHtml>().discard(&request_id)
}

pub(crate) fn serve(
    context: UriSchemeContext<'_, Wry>,
    request: Request<Vec<u8>>,
    responder: UriSchemeResponder,
) {
    let app = context.app_handle().clone();
    let url = match Url::parse(&request.uri().to_string()) {
        Ok(url) if request.method() == "GET" => url,
        _ => {
            responder.respond(error_response(StatusCode::FORBIDDEN));
            return;
        }
    };
    let resolved = if context.webview_label() == PREVIEW_LABEL {
        app.state::<DocumentHtml>().resolve(&url)
    } else {
        app.state::<CanvasDocumentHtml>()
            .get(context.webview_label())
            .and_then(|owner| owner.resolve(&url))
    };
    let Some((selection, resource)) = resolved else {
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
mod tests;
