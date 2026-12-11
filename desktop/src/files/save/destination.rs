use std::{
    fs, io,
    os::unix::fs::MetadataExt,
    path::{Path, PathBuf},
};

fn resolve_document(path: &Path) -> io::Result<PathBuf> {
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

pub(super) fn document_destination(requested: &Path, config: &Path) -> io::Result<PathBuf> {
    let destination = resolve_document(requested)?;
    let managed = match fs::metadata(config) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(destination),
        Err(error) => return Err(error),
    };
    // Compare directory identities so the volume decides case and Unicode equivalence.
    for path in [requested, destination.as_path()] {
        for parent in path.ancestors().skip(1) {
            let directory = fs::metadata(parent)?;
            if (directory.dev(), directory.ino()) == (managed.dev(), managed.ino()) {
                return Err(io::Error::new(
                    io::ErrorKind::PermissionDenied,
                    "Brutal manages this folder. Choose a project folder for your document.",
                ));
            }
        }
    }
    Ok(destination)
}
