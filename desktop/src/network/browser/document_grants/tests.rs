use std::{
    cell::Cell,
    fs,
    io::ErrorKind,
    os::unix::fs::{symlink, PermissionsExt},
};

use tempfile::{Builder, TempDir};

use super::*;

fn preview_fixture() -> TempDir {
    Builder::new().prefix("brutal-preview-").tempdir().unwrap()
}

#[test]
fn selected_document_folder_serves_owned_pages_and_assets() {
    let fixture = preview_fixture();
    let project = fixture.path().canonicalize().unwrap().join("project");
    let site = project.join("site");
    let images = site.join("images");
    fs::create_dir_all(&images).unwrap();
    fs::write(project.join("design.pen"), b"owned document").unwrap();
    fs::write(site.join("home.html"), b"Orchid").unwrap();
    fs::write(site.join("style.css"), b"body { color: purple; }").unwrap();
    fs::write(images.join("marker.svg"), b"<svg/>").unwrap();

    let grant = DocumentReadGrant::default();
    assert_eq!(
        grant
            .read(Path::new("home.html"), |_| true, |bytes| bytes)
            .unwrap_err()
            .kind(),
        ErrorKind::PermissionDenied
    );
    grant.approve(&site, |path| path == site).unwrap();
    for (address, expected) in [
        ("home.html", b"Orchid".as_slice()),
        ("style.css", b"body { color: purple; }"),
        ("images/marker.svg", b"<svg/>"),
    ] {
        let delivered = grant
            .read(
                Path::new(address),
                |path| path == site.join(address),
                |bytes| bytes,
            )
            .unwrap();
        assert_eq!(delivered, expected);
    }
    assert_eq!(
        grant
            .read(Path::new("missing.html"), |_| true, |_| ())
            .unwrap_err()
            .kind(),
        ErrorKind::NotFound
    );
}

#[test]
fn selected_folder_does_not_require_read_access_to_its_ancestors() {
    let fixture = preview_fixture();
    let parent = fixture.path().canonicalize().unwrap().join("search-only");
    let site = parent.join("site");
    fs::create_dir_all(&site).unwrap();
    fs::write(site.join("page.html"), b"Orchid").unwrap();
    fs::set_permissions(&parent, fs::Permissions::from_mode(0o100)).unwrap();

    let ancestor_read = fs::read_dir(&parent);
    let grant = DocumentReadGrant::default();
    let loaded = grant
        .approve(&site, |_| true)
        .and_then(|_| grant.read(Path::new("page.html"), |_| true, |bytes| bytes));

    fs::set_permissions(&parent, fs::Permissions::from_mode(0o700)).unwrap();
    assert_eq!(
        ancestor_read.unwrap_err().kind(),
        ErrorKind::PermissionDenied
    );
    assert_eq!(loaded.unwrap(), b"Orchid");
}

#[test]
fn each_preview_keeps_its_own_selection_and_revocation() {
    let fixture = preview_fixture();
    let root = fixture.path().canonicalize().unwrap();
    let site = root.join("site");
    let shared = root.join("Shared Site");
    fs::create_dir(&site).unwrap();
    fs::create_dir(&shared).unwrap();
    fs::write(site.join("page.html"), b"Orchid").unwrap();
    fs::write(shared.join("page.html"), b"Citrus").unwrap();

    let first = DocumentReadGrant::default();
    let second = DocumentReadGrant::default();
    first.approve(&site, |_| true).unwrap();
    assert!(first.approve(&shared, |_| true).is_err());
    second.approve(&shared, |_| true).unwrap();
    first.revoke().unwrap();
    first.revoke().unwrap();
    assert_eq!(
        first
            .read(Path::new("page.html"), |_| true, |_| ())
            .unwrap_err()
            .kind(),
        ErrorKind::PermissionDenied
    );
    assert!(first.approve(&site, |_| true).is_err());
    let other = second
        .read(Path::new("page.html"), |_| true, |bytes| bytes)
        .unwrap();
    assert_eq!(other, b"Citrus");
}

#[test]
fn revoked_picker_result_cannot_create_a_grant() {
    let fixture = preview_fixture();
    let folder = fixture.path().canonicalize().unwrap();
    let grant = DocumentReadGrant::default();
    let checked = Cell::new(false);
    let result = grant.approve(&folder, |_| {
        checked.set(true);
        grant.revoke().unwrap();
        true
    });
    assert!(checked.get());
    assert_eq!(result.unwrap_err().kind(), ErrorKind::PermissionDenied);
    assert!(grant.approve(&folder, |_| true).is_err());
}

#[test]
fn revocation_during_a_read_prevents_delivery() {
    let fixture = preview_fixture();
    let folder = fixture.path().canonicalize().unwrap();
    fs::write(folder.join("page.html"), b"Orchid").unwrap();
    let grant = DocumentReadGrant::default();
    grant.approve(&folder, |_| true).unwrap();
    let checked = Cell::new(false);
    let result = grant.read(
        Path::new("page.html"),
        |_| {
            checked.set(true);
            grant.revoke().unwrap();
            true
        },
        |_| panic!("Revoked read delivered its resource"),
    );
    assert!(checked.get());
    assert_eq!(result.unwrap_err().kind(), ErrorKind::PermissionDenied);
}

#[test]
fn restricted_paths_cannot_be_read_through_the_grant() {
    let fixture = preview_fixture();
    let root = fixture.path().canonicalize().unwrap();
    let site = root.join("site");
    let sibling = root.join("sibling");
    fs::create_dir(&site).unwrap();
    fs::create_dir(&sibling).unwrap();
    fs::write(sibling.join("outside.html"), b"owned but unselected").unwrap();
    fs::write(site.join(".private.html"), b"hidden").unwrap();
    fs::write(site.join("data.pen"), b"unsupported type").unwrap();
    fs::write(site.join("restricted.html"), b"policy denied").unwrap();
    fs::create_dir(site.join("directory.html")).unwrap();
    File::create(site.join("large.html"))
        .unwrap()
        .set_len(MAX_RESOURCE_BYTES + 1)
        .unwrap();
    symlink(sibling.join("outside.html"), site.join("link.html")).unwrap();
    symlink(&sibling, site.join("alias")).unwrap();
    symlink(&root, root.join("ancestor")).unwrap();

    let denied = DocumentReadGrant::default();
    assert!(denied.approve(&site.join("alias"), |_| true).is_err());
    assert!(denied
        .approve(&root.join("ancestor/site"), |_| true)
        .is_err());
    assert!(denied.approve(&site, |_| false).is_err());

    let grant = DocumentReadGrant::default();
    grant.approve(&site, |_| true).unwrap();
    for resource in [
        "../sibling/outside.html",
        ".private.html",
        "data.pen",
        "restricted.html",
        "directory.html",
        "large.html",
        "link.html",
        "alias/outside.html",
    ] {
        assert!(
            grant
                .read(
                    Path::new(resource),
                    |path| path != site.join("restricted.html"),
                    |_| (),
                )
                .is_err(),
            "unexpectedly read {resource}"
        );
    }
    assert!(grant
        .read(&sibling.join("outside.html"), |_| true, |_| ())
        .is_err());
}

#[test]
fn replacing_the_selected_directory_does_not_transfer_a_grant() {
    let fixture = preview_fixture();
    let root = fixture.path().canonicalize().unwrap();
    let site = root.join("site");
    fs::create_dir(&site).unwrap();
    fs::write(site.join("page.html"), b"original").unwrap();
    let grant = DocumentReadGrant::default();
    grant.approve(&site, |_| true).unwrap();

    fs::rename(&site, root.join("relocated")).unwrap();
    fs::create_dir(&site).unwrap();
    fs::write(site.join("page.html"), b"replacement").unwrap();
    assert_eq!(
        grant
            .read(Path::new("page.html"), |_| true, |_| ())
            .unwrap_err()
            .kind(),
        ErrorKind::PermissionDenied
    );
}
