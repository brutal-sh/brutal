//! Match WebKit's file blobs with the file URLs from the same AppKit drop.
use objc2::{
    rc::Weak,
    runtime::{AnyObject, Bool, Imp, ProtocolObject, Sel},
    sel,
};
use objc2_app_kit::{NSDraggingInfo, NSPasteboardTypeFileURL};
use objc2_foundation::{NSString, NSURL};
use std::{
    cell::RefCell,
    path::PathBuf,
    sync::{Mutex, OnceLock},
    time::{Duration, Instant},
};
use tauri::{Manager, Webview, WebviewWindow};
use tauri_plugin_fs::FsExt;

type PerformDrop =
    unsafe extern "C-unwind" fn(&AnyObject, Sel, *const ProtocolObject<dyn NSDraggingInfo>) -> Bool;

struct DropReceipt {
    recorded: Instant,
    paths: Vec<PathBuf>,
}

static ORIGINAL_DROP: OnceLock<PerformDrop> = OnceLock::new();
thread_local! {
    static EDITOR_VIEW: RefCell<Option<Weak<AnyObject>>> = const { RefCell::new(None) };
}
static DROP_RECEIPT: Mutex<Option<DropReceipt>> = Mutex::new(None);

fn file_url_path(value: &NSString) -> Option<PathBuf> {
    let path = url::Url::parse(&value.to_string())
        .ok()?
        .to_file_path()
        .ok()?;
    let native_url = NSURL::URLWithString(value)?;
    if !native_url.isFileReferenceURL() {
        return Some(path);
    }

    // Finder may send an opaque file reference instead of its filesystem path.
    let path_url = native_url.filePathURL()?;
    url::Url::parse(&path_url.absoluteString()?.to_string())
        .ok()?
        .to_file_path()
        .ok()
}

fn file_urls(info: &ProtocolObject<dyn NSDraggingInfo>) -> Vec<PathBuf> {
    let Some(items) = info.draggingPasteboard().pasteboardItems() else {
        return Vec::new();
    };
    // A URL item and a WebKit File correspond in pasteboard order. If even one item is
    // unrecognized, leave the whole drop to WebKit instead of guessing from the file names.
    items
        .iter()
        .map(|item| {
            let url = item.stringForType(unsafe { NSPasteboardTypeFileURL })?;
            file_url_path(&url)
        })
        .collect::<Option<_>>()
        .unwrap_or_default()
}

extern "C-unwind" fn perform_drop(
    view: &AnyObject,
    selector: Sel,
    info: *const ProtocolObject<dyn NSDraggingInfo>,
) -> Bool {
    let Some(original) = ORIGINAL_DROP.get() else {
        return Bool::NO;
    };
    let is_editor = EDITOR_VIEW.with_borrow(|editor| {
        editor
            .as_ref()
            .and_then(Weak::load)
            .as_deref()
            .is_some_and(|editor| std::ptr::eq(editor, view))
    });
    if !is_editor {
        return unsafe { original(view, selector, info) };
    }

    // AppKit keeps the dragging info alive while invoking this method.
    let paths = unsafe { info.as_ref() }.map(file_urls).unwrap_or_default();
    if let Ok(mut receipt) = DROP_RECEIPT.lock() {
        *receipt = (!paths.is_empty()).then(|| DropReceipt {
            recorded: Instant::now(),
            paths,
        });
    }
    let accepted = unsafe { original(view, selector, info) };
    if !accepted.as_bool() {
        if let Ok(mut receipt) = DROP_RECEIPT.lock() {
            *receipt = None;
        }
    }
    accepted
}

pub fn install(webview: &Webview) -> tauri::Result<()> {
    webview.with_webview(|native| {
        // with_webview owns the live view on AppKit's main thread.
        let view = unsafe { &*native.inner().cast::<AnyObject>() };
        // WebKit installs a KVO subclass at runtime. Find Wry's class below it and
        // replace only its implementation, leaving the view's class and WebKit intact.
        let Some(class) = std::iter::successors(Some(view.class()), |class| class.superclass())
            .find(|class| {
                class
                    .superclass()
                    .is_some_and(|parent| parent.name() == c"WKWebView")
            })
        else {
            return;
        };
        let selector = sel!(performDragOperation:);
        let methods = class.instance_methods();
        let Some(method) = methods.iter().find(|method| method.name() == selector) else {
            return;
        };

        if ORIGINAL_DROP.get().is_none() {
            // This AppKit selector receives NSDraggingInfo and returns Objective-C BOOL.
            let original =
                unsafe { std::mem::transmute::<Imp, PerformDrop>(method.implementation()) };
            if ORIGINAL_DROP.set(original).is_err() {
                return;
            }
            let wrapper = unsafe { std::mem::transmute::<PerformDrop, Imp>(perform_drop) };
            unsafe { method.set_implementation(wrapper) };
        }
        EDITOR_VIEW.with_borrow_mut(|editor| *editor = Some(Weak::new(view)));
    })
}

#[tauri::command]
pub async fn claim_native_document_drop(
    window: WebviewWindow,
    file_names: Vec<String>,
) -> Vec<Option<String>> {
    if window.label() != "main" {
        return Vec::new();
    }
    let Some(receipt) = DROP_RECEIPT.lock().ok().and_then(|mut drop| drop.take()) else {
        return Vec::new();
    };
    if receipt.recorded.elapsed() > Duration::from_secs(3)
        || receipt.paths.len() != file_names.len()
        || !receipt
            .paths
            .iter()
            .zip(&file_names)
            .all(|(path, name)| path.file_name().is_some_and(|file| file == name.as_str()))
    {
        return Vec::new();
    }
    tauri::async_runtime::spawn_blocking(move || {
        let app = window.app_handle();
        receipt
            .paths
            .into_iter()
            .map(|path| {
                let path = crate::launch::args::file_association_path(path)?;
                app.fs_scope().allow_file(&path).ok()?;
                path.into_os_string().into_string().ok()
            })
            .collect()
    })
    .await
    .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_finder_file_reference_to_the_original_path() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory
            .path()
            .canonicalize()
            .unwrap()
            .join("Identity QA.pen");
        std::fs::write(&path, "fixture").unwrap();
        let native_url = NSURL::fileURLWithPath(&NSString::from_str(path.to_str().unwrap()));
        let reference_url = native_url.fileReferenceURL().unwrap();
        assert!(reference_url.isFileReferenceURL());
        assert_eq!(
            file_url_path(&reference_url.absoluteString().unwrap()),
            Some(path.clone())
        );
        assert_eq!(
            file_url_path(&native_url.absoluteString().unwrap()),
            Some(path)
        );
    }
}
