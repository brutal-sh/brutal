use std::{
    io,
    path::{Path, PathBuf},
};

use rustix::fs::{
    openat, renameat_with, statat, AtFlags, FileType, Mode, OFlags, RenameFlags, CWD,
};
use tauri::{path::SafePathBuf, Webview};

use super::save::permitted_destination;

fn renamed_path(path: &Path, name: &str) -> Result<PathBuf, String> {
    let name = name.trim();
    if name.is_empty()
        || name.starts_with('.')
        || name.contains(['/', '\\', ':'])
        || name.chars().any(char::is_control)
    {
        return Err("Enter a valid filename.".into());
    }
    let extension = path
        .extension()
        .and_then(|extension| extension.to_str())
        .filter(|extension| {
            ["brut", "pen", "fig"]
                .iter()
                .any(|supported| extension.eq_ignore_ascii_case(supported))
        })
        .ok_or("Only saved Brutal, Pen and Figma documents can be renamed.")?;
    Ok(path.with_file_name(format!("{name}.{extension}")))
}

fn rename_sibling(source: &Path, destination: &Path) -> io::Result<()> {
    let invalid = || io::Error::new(io::ErrorKind::InvalidInput, "Invalid document path.");
    let parent = source.parent().ok_or_else(invalid)?;
    if destination.parent() != Some(parent) {
        return Err(invalid());
    }
    let from = source.file_name().ok_or_else(invalid)?;
    let to = destination.file_name().ok_or_else(invalid)?;
    let directory = openat(
        CWD,
        parent,
        OFlags::RDONLY | OFlags::DIRECTORY | OFlags::NOFOLLOW | OFlags::CLOEXEC,
        Mode::empty(),
    )?;
    let metadata = statat(&directory, from, AtFlags::SYMLINK_NOFOLLOW)?;
    if FileType::from_raw_mode(metadata.st_mode) != FileType::RegularFile {
        return Err(invalid());
    }
    if metadata.st_mode & 0o222 == 0 {
        return Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            "The original document is read-only.",
        ));
    }
    if from != to {
        renameat_with(&directory, from, &directory, to, RenameFlags::NOREPLACE)?;
    }
    Ok(())
}

#[tauri::command]
pub fn rename_document_file(
    webview: Webview,
    path: SafePathBuf,
    name: String,
) -> Result<PathBuf, String> {
    let requested = path.as_ref();
    let destination = renamed_path(requested, &name)?;
    let source = permitted_destination(&webview, requested, false)?;
    let permitted = permitted_destination(&webview, &destination, false)?;
    // Preserve the name the user opened, and refuse a symlink as the document itself.
    let parent = source.parent().ok_or("Missing document folder.")?;
    let from = requested.file_name().ok_or("Missing document filename.")?;
    let to = destination.file_name().ok_or("Missing new filename.")?;
    if source.file_name() != Some(from) || permitted.parent() != Some(parent) {
        return Err("Rename requires a local document in its original folder.".into());
    }
    rename_sibling(&source, &parent.join(to)).map_err(|error| {
        if error.kind() == io::ErrorKind::AlreadyExists {
            "A file with that name already exists.".into()
        } else {
            error.to_string()
        }
    })?;
    Ok(destination)
}

#[cfg(test)]
mod tests {
    use std::{fs, os::unix::fs::MetadataExt};

    use super::*;

    #[test]
    fn rename_keeps_the_file_identity_and_refuses_to_replace_a_sibling() {
        let directory = tempfile::tempdir().unwrap();
        let original = directory.path().join("Original.pen");
        let taken = directory.path().join("Taken.pen");
        let renamed = renamed_path(&original, "Renamed design").unwrap();
        fs::write(&original, b"original").unwrap();
        fs::write(&taken, b"existing").unwrap();
        let inode = fs::metadata(&original).unwrap().ino();

        let error = rename_sibling(&original, &taken).unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::AlreadyExists);
        assert_eq!(fs::read(&taken).unwrap(), b"existing");
        assert_eq!(fs::read(&original).unwrap(), b"original");

        rename_sibling(&original, &renamed).unwrap();
        assert!(!original.exists());
        assert_eq!(fs::metadata(&renamed).unwrap().ino(), inode);
        assert_eq!(fs::read(&renamed).unwrap(), b"original");
        assert!(renamed_path(&renamed, "../outside").is_err());
    }
}
