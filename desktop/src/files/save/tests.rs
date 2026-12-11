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
