//! Replace macOS documents after the new bytes and metadata have been prepared.
use std::{
    fs::{self, File, OpenOptions, Permissions},
    io::{self, Read, Write},
    os::{
        fd::AsRawFd,
        unix::fs::{MetadataExt, OpenOptionsExt, PermissionsExt},
    },
    path::{Path, PathBuf},
    time::SystemTime,
};

use serde::{Deserialize, Serialize};
use tauri::{
    ipc::{InvokeBody, Request},
    path::SafePathBuf,
    utils::config::FsScope,
    Webview,
};
use tauri_plugin_fs::FsExt;

#[derive(Debug, Deserialize)]
#[serde(untagged)]
enum WriteScopeEntry {
    Path(PathBuf),
    Object { path: PathBuf },
}

impl WriteScopeEntry {
    fn path(&self) -> &Path {
        match self {
            Self::Path(path) | Self::Object { path } => path,
        }
    }
}

fn document_destination(path: &Path) -> io::Result<PathBuf> {
    if let Some(parent) = path.parent().filter(|_| path.is_absolute()) {
        if let Some(name) = path.file_name() {
            return match path.canonicalize() {
                Ok(existing) => Ok(existing),
                Err(error) if error.kind() == io::ErrorKind::NotFound => {
                    // A dangling link cannot safely identify an existing document.
                    match path.symlink_metadata() {
                        Err(error) if error.kind() == io::ErrorKind::NotFound => {
                            Ok(parent.canonicalize()?.join(name))
                        }
                        _ => Err(error),
                    }
                }
                Err(error) => Err(error),
            };
        }
    }
    Err(io::Error::new(
        io::ErrorKind::InvalidInput,
        "Invalid document path",
    ))
}

pub(crate) fn permitted_destination(
    webview: &Webview,
    requested: &Path,
    authorized_companion: bool,
) -> Result<PathBuf, String> {
    let forbidden = || format!("forbidden path: {}", requested.display());
    if webview.label() != "main" {
        return Err(forbidden());
    }
    // Use the existing write grant, including command-specific denies and picker grants.
    let scope = webview
        .resolve_command_scope::<WriteScopeEntry>("fs", "write_file")
        .map_err(|error| error.to_string())?
        .ok_or_else(forbidden)?;
    let global = scope.global_scope();
    let command = scope.command_scope();
    let static_scope = tauri::scope::fs::Scope::new(
        webview,
        &FsScope::Scope {
            allow: global
                .allows()
                .iter()
                .chain(command.allows())
                .map(|entry| entry.path().to_path_buf())
                .collect(),
            deny: global
                .denies()
                .iter()
                .chain(command.denies())
                .map(|entry| entry.path().to_path_buf())
                .collect(),
            require_literal_leading_dot: Some(true),
        },
    )
    .map_err(|error| error.to_string())?;
    let picker_scope = webview.fs_scope();
    let destination = document_destination(requested).map_err(|error| error.to_string())?;
    for path in [requested, destination.as_path()] {
        if static_scope.is_forbidden(path)
            || picker_scope.is_forbidden(path)
            || (!authorized_companion
                && !static_scope.is_allowed(path)
                && !picker_scope.is_allowed(path))
        {
            return Err(forbidden());
        }
    }
    Ok(destination)
}

pub(crate) fn copy_file_metadata(original: &File, staged: &File) -> io::Result<()> {
    // Both descriptors stay open while Darwin copies Finder metadata, xattrs and permissions.
    let result = unsafe {
        libc::fcopyfile(
            original.as_raw_fd(),
            staged.as_raw_fd(),
            std::ptr::null_mut(),
            libc::COPYFILE_METADATA,
        )
    };
    if result == 0 {
        Ok(())
    } else {
        Err(io::Error::last_os_error())
    }
}

#[derive(Serialize)]
pub struct DocumentFileReplacement {
    previous: Option<(u64, u64)>,
    current: (u64, u64),
}

fn file_identity(file: &File) -> io::Result<(u64, u64)> {
    let metadata = file.metadata()?;
    Ok((metadata.dev(), metadata.ino()))
}

fn replace_file(
    path: &Path,
    write: impl FnOnce(&mut File) -> io::Result<()>,
) -> io::Result<DocumentFileReplacement> {
    let parent = path
        .parent()
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "Missing document folder"))?;
    let original = match fs::symlink_metadata(path) {
        Ok(metadata) if metadata.is_file() => Some(OpenOptions::new().write(true).open(path)?),
        Ok(_) => {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "Destination is not a regular file",
            ))
        }
        Err(error) if error.kind() == io::ErrorKind::NotFound => None,
        Err(error) => return Err(error),
    };
    let mut staged = tempfile::Builder::new()
        .prefix(".brutal-save-")
        .permissions(Permissions::from_mode(if original.is_some() {
            0o600
        } else {
            0o666
        }))
        .tempfile_in(parent)?;
    write(staged.as_file_mut())?;
    let previous = original.as_ref().map(file_identity).transpose()?;
    if let Some(original) = original {
        copy_file_metadata(&original, staged.as_file())?;
        staged.as_file().set_modified(SystemTime::now())?;
    }
    staged.as_file().sync_all()?;
    let current = file_identity(staged.as_file())?;
    staged.persist(path).map_err(|error| error.error)?;
    Ok(DocumentFileReplacement { previous, current })
}

#[tauri::command]
pub async fn replace_document_file(
    webview: Webview,
    request: Request<'_>,
) -> Result<DocumentFileReplacement, String> {
    let path = requested_document(&request)?;
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("Expected document bytes".into());
    };
    let destination = permitted_destination(&webview, path.as_ref(), false)?;
    // The request owns the bytes, so no serialized copy needs to cross a second task boundary.
    replace_file(&destination, |file| file.write_all(bytes)).map_err(|error| error.to_string())
}

fn requested_document(request: &Request<'_>) -> Result<SafePathBuf, String> {
    let path = request
        .headers()
        .get("path")
        .ok_or("Missing document path")?;
    let path = percent_encoding::percent_decode(path.as_bytes())
        .decode_utf8()
        .map_err(|error| error.to_string())?;
    SafePathBuf::new(PathBuf::from(path.as_ref())).map_err(|error| error.to_string())
}

fn pen_image_name(name: &str) -> bool {
    let Some((hash, extension)) = name
        .strip_prefix("brutal-image-")
        .and_then(|suffix| suffix.split_once('.'))
    else {
        return false;
    };
    hash.len() == 40
        && hash
            .bytes()
            .all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f'))
        && matches!(extension, "png" | "jpeg" | "gif" | "webp")
}

fn match_existing_image(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let file = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)?;
    let metadata = file.metadata()?;
    if metadata.is_file() && metadata.len() == bytes.len() as u64 {
        let mut existing = Vec::new();
        file.take(bytes.len() as u64 + 1)
            .read_to_end(&mut existing)?;
        if existing == bytes {
            return Ok(());
        }
    }
    Err(io::Error::new(
        io::ErrorKind::AlreadyExists,
        "A different file occupies a Pen image path.",
    ))
}

fn write_image_asset(path: &Path, bytes: &[u8]) -> io::Result<()> {
    match match_existing_image(path, bytes) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => {}
        result => return result,
    }
    let parent = path
        .parent()
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "Missing document folder"))?;
    let mut staged = tempfile::Builder::new()
        .prefix(".brutal-image-")
        .permissions(Permissions::from_mode(0o666))
        .tempfile_in(parent)?;
    staged.write_all(bytes)?;
    staged.as_file().sync_all()?;
    match staged.persist_noclobber(path) {
        Ok(_) => Ok(()),
        Err(error) if error.error.kind() == io::ErrorKind::AlreadyExists => {
            match_existing_image(path, bytes)
        }
        Err(error) => Err(error.error),
    }
}

#[tauri::command]
pub async fn write_pen_image(webview: Webview, request: Request<'_>) -> Result<(), String> {
    let path = requested_document(&request)?;
    let name = request
        .headers()
        .get("asset")
        .and_then(|header| header.to_str().ok())
        .filter(|name| pen_image_name(name))
        .ok_or("Invalid Pen image name")?;
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("Expected image bytes".into());
    };
    let document = permitted_destination(&webview, path.as_ref(), false)?;
    if !document
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("pen"))
    {
        return Err("Pen images require a .pen document".into());
    }
    let asset = document.with_file_name(name);
    // The verified .pen grants only this generated sibling, including within a Pen-managed folder.
    // Explicit deny rules still apply. Existing links and unrelated files may not be replaced.
    if permitted_destination(&webview, &asset, true)? != asset {
        return Err("A link occupies a Pen image path".into());
    }
    write_image_asset(&asset, bytes).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn interrupted_staging_keeps_previous_document_and_removes_staging_file() {
        let directory = tempfile::tempdir().unwrap();
        let document = directory.path().join("document.brut");
        fs::write(&document, b"prior design").unwrap();
        let failure = replace_file(&document, |staged| {
            staged.write_all(b"incomplete")?;
            assert_eq!(fs::read(&document)?, b"prior design");
            Err(io::Error::other("simulated interrupted write"))
        });
        assert!(failure.is_err());
        assert_eq!(fs::read(&document).unwrap(), b"prior design");
        assert_eq!(fs::read_dir(directory.path()).unwrap().count(), 1);
    }

    #[test]
    fn replaces_document_contents_and_preserves_permissions() {
        let directory = tempfile::tempdir().unwrap();
        let document = directory.path().join("document.brut");
        fs::write(&document, b"prior design").unwrap();
        fs::set_permissions(&document, Permissions::from_mode(0o640)).unwrap();
        let original = file_identity(&File::open(&document).unwrap()).unwrap();
        let replacement =
            replace_file(&document, |staged| staged.write_all(b"new design")).unwrap();
        assert_eq!(replacement.previous, Some(original));
        assert_eq!(
            replacement.current,
            file_identity(&File::open(&document).unwrap()).unwrap()
        );
        assert_ne!(replacement.current, original);
        assert_eq!(fs::read(&document).unwrap(), b"new design");
        assert_eq!(
            document.metadata().unwrap().permissions().mode() & 0o777,
            0o640
        );
    }

    #[test]
    fn image_asset_writes_reuse_identical_bytes_and_leave_conflicts_alone() {
        let directory = tempfile::tempdir().unwrap();
        let name = "brutal-image-0123456789012345678901234567890123456789.png";
        assert!(pen_image_name(name));
        assert!(!pen_image_name(&format!("../{name}")));
        let asset = directory.path().join(name);
        write_image_asset(&asset, b"image bytes").unwrap();
        write_image_asset(&asset, b"image bytes").unwrap();
        assert!(write_image_asset(&asset, b"other bytes").is_err());
        assert_eq!(fs::read(asset).unwrap(), b"image bytes");
        assert_eq!(fs::read_dir(directory.path()).unwrap().count(), 1);
    }

    #[test]
    fn image_asset_writer_refuses_a_symbolic_link() {
        let directory = tempfile::tempdir().unwrap();
        let target = directory.path().join("unrelated");
        let asset = directory.path().join("asset.png");
        fs::write(&target, b"image bytes").unwrap();
        std::os::unix::fs::symlink(&target, &asset).unwrap();
        assert!(write_image_asset(&asset, b"image bytes").is_err());
        assert!(asset.symlink_metadata().unwrap().is_symlink());
    }
}
