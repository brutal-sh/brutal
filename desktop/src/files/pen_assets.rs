use std::{
    ffi::OsStr,
    fs::File,
    io::{self, Read},
    path::{Component, Path, PathBuf},
};

use rustix::fs::{openat, Mode, OFlags, CWD};
use tauri::{ipc::Response, Manager};
use tauri_plugin_fs::FsExt;

const MAX_ASSET_BYTES: u64 = 128 * 1024 * 1024;
const DIRECTORY: OFlags = OFlags::RDONLY
    .union(OFlags::DIRECTORY)
    .union(OFlags::NOFOLLOW)
    .union(OFlags::CLOEXEC);
const REGULAR_FILE: OFlags = OFlags::RDONLY
    .union(OFlags::NOFOLLOW)
    .union(OFlags::NONBLOCK)
    .union(OFlags::CLOEXEC);

fn invalid_path() -> io::Error {
    io::Error::new(io::ErrorKind::InvalidInput, "Invalid Pen companion path.")
}

fn is_package_id(value: &OsStr) -> bool {
    value.to_str().is_some_and(|id| {
        id.len() == 36
            && id.bytes().enumerate().all(|(index, byte)| match index {
                8 | 13 | 18 | 23 => byte == b'-',
                _ => byte.is_ascii_hexdigit(),
            })
    })
}

fn managed_package<'a>(home: &Path, document: &'a Path) -> io::Result<(&'a OsStr, &'a OsStr)> {
    let relative = document.strip_prefix(home).map_err(|_| invalid_path())?;
    let parts: Vec<_> = relative.components().collect();
    let [Component::Normal(app), Component::Normal(documents), Component::Normal(package), Component::Normal(file)] =
        parts.as_slice()
    else {
        return Err(invalid_path());
    };
    if *app != ".pencil"
        || *documents != "documents"
        || !is_package_id(package)
        || !Path::new(file)
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("pen"))
    {
        return Err(invalid_path());
    }
    Ok((package, file))
}

fn read_asset(home: &Path, document: &Path, relative: &Path, limit: u64) -> io::Result<Vec<u8>> {
    let (package, document_name) = managed_package(home, document)?;
    let parts = relative
        .components()
        .map(|part| match part {
            Component::Normal(name) if !name.as_encoded_bytes().starts_with(b".") => Ok(name),
            _ => Err(invalid_path()),
        })
        .collect::<io::Result<Vec<_>>>()?;
    let (file, directories) = parts.split_last().ok_or_else(invalid_path)?;

    // Anchor each open to its parent descriptor. A renamed or symlinked component
    // cannot redirect the next open outside the directory we already opened.
    let mut directory = openat(CWD, home, DIRECTORY, Mode::empty())?;
    for name in [OsStr::new(".pencil"), OsStr::new("documents"), package] {
        directory = openat(&directory, name, DIRECTORY, Mode::empty())?;
    }
    let design = File::from(openat(
        &directory,
        document_name,
        REGULAR_FILE,
        Mode::empty(),
    )?);
    if !design.metadata()?.is_file() {
        return Err(invalid_path());
    }
    for name in directories {
        directory = openat(&directory, *name, DIRECTORY, Mode::empty())?;
    }
    let asset = File::from(openat(&directory, *file, REGULAR_FILE, Mode::empty())?);
    let metadata = asset.metadata()?;
    if !metadata.is_file() || metadata.len() > limit {
        return Err(invalid_path());
    }
    let mut bytes = Vec::new();
    asset.take(limit + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > limit {
        return Err(invalid_path());
    }
    Ok(bytes)
}

/// The Open dialog grants the document file. A Pen-managed package may also
/// contain references to companion assets under the same document UUID.
#[tauri::command]
pub async fn read_managed_pen_asset(
    app: tauri::AppHandle,
    webview: tauri::Webview,
    document: PathBuf,
    relative: PathBuf,
    max_bytes: Option<u64>,
) -> Result<Response, String> {
    if webview.label() != "main" {
        return Err("Only the editor can read Pen companion files.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let home = app.path().home_dir().map_err(|error| error.to_string())?;
        let home = home.canonicalize().map_err(|error| error.to_string())?;
        let scope = app.fs_scope();
        let (package, name) =
            managed_package(&home, &document).map_err(|error| error.to_string())?;
        let selected = home
            .join(".pencil")
            .join("documents")
            .join(package)
            .join(name);
        if !scope.is_allowed(&selected) {
            return Err("Choose the Pen document before reading its companion files.".into());
        }
        let limit = max_bytes.unwrap_or(MAX_ASSET_BYTES).min(MAX_ASSET_BYTES);
        read_asset(&home, &selected, &relative, limit)
            .map(Response::new)
            .map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        fs,
        os::unix::fs::symlink,
        sync::atomic::{AtomicU64, Ordering},
        time::{SystemTime, UNIX_EPOCH},
    };

    static NEXT_FIXTURE: AtomicU64 = AtomicU64::new(0);

    struct Fixture(PathBuf);

    impl Fixture {
        fn new() -> Self {
            let unique = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .expect("system clock")
                .as_nanos();
            let sequence = NEXT_FIXTURE.fetch_add(1, Ordering::Relaxed);
            let process = std::process::id();
            let home = std::env::temp_dir()
                .join(format!("brutal-pen-assets-{process}-{unique}-{sequence}"));
            fs::create_dir(&home).expect("create fixture");
            Self(home)
        }

        fn design(&self) -> PathBuf {
            self.0
                .join(".pencil/documents/6e108ac1-16a5-4c2e-bb85-02e5dfc35229/Fixture.pen")
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn reads_only_regular_assets_beneath_the_managed_design() {
        let fixture = Fixture::new();
        let document = fixture.design();
        let package = document.parent().expect("package");
        fs::create_dir_all(package.join("images/nested")).expect("create asset folders");
        fs::write(&document, b"document").expect("write design fixture");
        fs::write(package.join("images/nested/image.png"), b"image").expect("write asset fixture");
        fs::write(fixture.0.join("outside.png"), b"outside").expect("write control");
        symlink(
            fixture.0.join("outside.png"),
            package.join("image-link.png"),
        )
        .expect("create file link");
        symlink(&fixture.0, package.join("folder-link")).expect("create directory link");

        let read = |path: &str, limit| read_asset(&fixture.0, &document, Path::new(path), limit);
        assert_eq!(
            read("images/nested/image.png", 5).expect("read asset"),
            b"image"
        );
        assert!(read("images/nested/image.png", 4).is_err());
        assert!(read("images/nested", 64).is_err());
        assert!(read("../outside.png", 64).is_err());
        assert!(read("image-link.png", 64).is_err());
        assert!(read("folder-link/outside.png", 64).is_err());
        assert!(read(".hidden", 64).is_err());
        assert!(read(fixture.0.join("outside.png").to_str().expect("path"), 64).is_err());
    }

    #[test]
    fn requires_a_real_document_in_an_unredirected_package() {
        let fixture = Fixture::new();
        let document = fixture.design();
        let package = document.parent().expect("package");
        let other = fixture.0.join("other");
        fs::create_dir_all(&other).expect("create control folder");
        fs::create_dir_all(package.parent().expect("managed documents")).expect("create packages");
        fs::write(other.join("Fixture.pen"), b"document").expect("write control");
        fs::write(other.join("image.png"), b"image").expect("write image");
        let asset = Path::new("image.png");
        assert!(read_asset(&fixture.0, &other.join("Fixture.pen"), asset, 64).is_err());
        symlink(&other, package).expect("create package link");
        assert!(read_asset(&fixture.0, &document, asset, 64).is_err());
        fs::remove_file(package).expect("remove fixture link");
        fs::create_dir(package).expect("create actual package");
        fs::write(package.join(asset), b"image").expect("write image");
        assert!(read_asset(&fixture.0, &document, asset, 64).is_err());
        symlink(other.join("Fixture.pen"), &document).expect("create document link");
        assert!(read_asset(&fixture.0, &document, asset, 64).is_err());
    }
}
