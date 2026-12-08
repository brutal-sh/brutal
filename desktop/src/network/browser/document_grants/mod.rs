use std::{
    ffi::OsStr,
    fs::File,
    io::{self, Read},
    os::unix::fs::MetadataExt,
    path::{Component, Path, PathBuf},
    sync::{Mutex, MutexGuard},
};

use rustix::fs::{openat, Mode, OFlags, CWD};

const DIRECTORY: OFlags = OFlags::RDONLY
    .union(OFlags::DIRECTORY)
    .union(OFlags::NOFOLLOW_ANY)
    .union(OFlags::CLOEXEC);
const REGULAR_FILE: OFlags = OFlags::RDONLY
    .union(OFlags::NOFOLLOW)
    .union(OFlags::NONBLOCK)
    .union(OFlags::CLOEXEC);
const MAX_RESOURCE_BYTES: u64 = 16 * 1024 * 1024;
const RESOURCE_EXTENSIONS: &[&str] = &["html", "css", "svg", "png", "jpg", "jpeg", "webp", "gif"];

struct ApprovedRoot {
    directory: File,
    path: PathBuf,
}

#[derive(Default)]
enum GrantState {
    #[default]
    Pending,
    Active(ApprovedRoot),
    Revoked,
}

/// One native grant for a selected content root. Create it before starting the picker and
/// revoke it when the owner goes away, including while the picker or a read is pending.
#[derive(Default)]
pub(super) struct DocumentReadGrant(Mutex<GrantState>);

impl DocumentReadGrant {
    /// Called by the trusted editor on the result of its dedicated native folder picker.
    /// The caller supplies the existing native path restrictions.
    pub(super) fn approve(
        &self,
        selected_folder: &Path,
        is_allowed: impl Fn(&Path) -> bool,
    ) -> io::Result<()> {
        {
            let state = self.state()?;
            require_pending(&state)?;
        }
        let folders = folder_components(selected_folder)?;
        let path = Path::new("/").join(folders.iter().collect::<PathBuf>());
        if !is_allowed(&path) {
            return Err(denied());
        }
        let directory = open_selected_folder(&path)?;
        let mut state = self.state()?;
        require_pending(&state)?;
        *state = GrantState::Active(ApprovedRoot { directory, path });
        Ok(())
    }

    /// Resolve a decoded resource path relative to the selected directory. Deliver
    /// the result synchronously so revocation and publication are ordered. The
    /// callback must not re-enter this grant.
    pub(super) fn read<T>(
        &self,
        relative: &Path,
        is_allowed: impl Fn(&Path) -> bool,
        deliver: impl FnOnce(Vec<u8>) -> T,
    ) -> io::Result<T> {
        let (pinned, folder) = {
            let state = self.state()?;
            let root = require_active(&state)?;
            (root.directory.try_clone()?, root.path.clone())
        };
        let components = visible_components(relative.components())?;
        let (name, directories) = components.split_last().ok_or_else(denied)?;
        let allowed_type = Path::new(name).extension().is_some_and(|extension| {
            RESOURCE_EXTENSIONS
                .iter()
                .any(|kind| extension.eq_ignore_ascii_case(kind))
        });
        let path = folder.join(components.iter().collect::<PathBuf>());
        if !allowed_type || !is_allowed(&path) {
            return Err(denied());
        }
        let mut directory = open_selected_folder(&folder)?;
        let selected = pinned.metadata()?;
        let current = directory.metadata()?;
        if (selected.dev(), selected.ino()) != (current.dev(), current.ino()) {
            return Err(denied());
        }
        for name in directories {
            directory = File::from(openat(&directory, *name, DIRECTORY, Mode::empty())?);
        }
        let resource = File::from(openat(&directory, *name, REGULAR_FILE, Mode::empty())?);
        let metadata = resource.metadata()?;
        if !metadata.is_file() || metadata.len() > MAX_RESOURCE_BYTES {
            return Err(denied());
        }
        let mut bytes = Vec::new();
        resource
            .take(MAX_RESOURCE_BYTES + 1)
            .read_to_end(&mut bytes)?;
        if bytes.len() as u64 > MAX_RESOURCE_BYTES {
            return Err(denied());
        }
        let state = self.state()?;
        require_active(&state)?;
        Ok(deliver(bytes))
    }

    pub(super) fn revoke(&self) -> io::Result<()> {
        *self.state()? = GrantState::Revoked;
        Ok(())
    }

    fn state(&self) -> io::Result<MutexGuard<'_, GrantState>> {
        self.0.lock().map_err(|_| denied())
    }
}

fn folder_components(folder: &Path) -> io::Result<Vec<&OsStr>> {
    let mut components = folder.components();
    if components.next() != Some(Component::RootDir) {
        return Err(denied());
    }
    visible_components(components)
}

fn open_selected_folder(folder: &Path) -> io::Result<File> {
    // The Open panel grants the selected folder. Traverse its ancestors without opening
    // them for reading, and let Darwin reject symlinks in any path component.
    Ok(File::from(openat(CWD, folder, DIRECTORY, Mode::empty())?))
}

fn visible_components<'a>(path: impl Iterator<Item = Component<'a>>) -> io::Result<Vec<&'a OsStr>> {
    let names = path
        .map(|part| match part {
            Component::Normal(name) if !name.as_encoded_bytes().starts_with(b".") => Ok(name),
            _ => Err(denied()),
        })
        .collect::<io::Result<Vec<_>>>()?;
    if names.is_empty() {
        return Err(denied());
    }
    Ok(names)
}

fn require_pending(state: &GrantState) -> io::Result<()> {
    if matches!(state, GrantState::Pending) {
        Ok(())
    } else {
        Err(denied())
    }
}

fn require_active(state: &GrantState) -> io::Result<&ApprovedRoot> {
    match state {
        GrantState::Active(root) => Ok(root),
        GrantState::Pending | GrantState::Revoked => Err(denied()),
    }
}

fn denied() -> io::Error {
    io::Error::new(
        io::ErrorKind::PermissionDenied,
        "Local preview access denied.",
    )
}

#[cfg(test)]
mod tests;
