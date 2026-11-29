//! Replace macOS documents after the new bytes and metadata have been prepared.
use std::{
    fs::{self, File, OpenOptions, Permissions},
    io::{self, Write},
    os::{fd::AsRawFd, unix::fs::PermissionsExt},
    path::{Path, PathBuf},
    time::SystemTime,
};

use serde::Deserialize;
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

fn permitted_destination(webview: &Webview, requested: &Path) -> Result<PathBuf, String> {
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
            || (!static_scope.is_allowed(path) && !picker_scope.is_allowed(path))
        {
            return Err(forbidden());
        }
    }
    Ok(destination)
}

fn replace_file(path: &Path, write: impl FnOnce(&mut File) -> io::Result<()>) -> io::Result<()> {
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
    if let Some(original) = original {
        // Both descriptors remain open. Darwin copies Finder metadata, xattrs and permissions without copying file data.
        let result = unsafe {
            libc::fcopyfile(
                original.as_raw_fd(),
                staged.as_file().as_raw_fd(),
                std::ptr::null_mut(),
                libc::COPYFILE_METADATA,
            )
        };
        if result != 0 {
            return Err(io::Error::last_os_error());
        }
        staged.as_file().set_modified(SystemTime::now())?;
    }
    staged.as_file().sync_all()?;
    staged.persist(path).map_err(|error| error.error)?;
    Ok(())
}

#[tauri::command]
pub async fn replace_document_file(webview: Webview, request: Request<'_>) -> Result<(), String> {
    let path = request
        .headers()
        .get("path")
        .ok_or("Missing document path")?;
    let path = percent_encoding::percent_decode(path.as_bytes())
        .decode_utf8()
        .map_err(|error| error.to_string())?;
    let path = SafePathBuf::new(PathBuf::from(path.as_ref())).map_err(|error| error.to_string())?;
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("Expected document bytes".into());
    };
    let destination = permitted_destination(&webview, path.as_ref())?;
    // The request owns the bytes, so no serialized copy needs to cross a second task boundary.
    replace_file(&destination, |file| file.write_all(bytes)).map_err(|error| error.to_string())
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
        replace_file(&document, |staged| staged.write_all(b"new design")).unwrap();
        assert_eq!(fs::read(&document).unwrap(), b"new design");
        assert_eq!(
            document.metadata().unwrap().permissions().mode() & 0o777,
            0o640
        );
    }
}
