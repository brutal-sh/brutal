use std::{fs, path::Path};

use tempfile::Builder;

use super::*;

const FIRST: &str = "11111111-2222-4333-8444-555555555555";
const SECOND: &str = "11111111-2222-4333-8444-555555555556";
const THIRD: &str = "11111111-2222-4333-8444-555555555557";
const ADDRESS: &str = "./site/local.html";

#[test]
fn canvas_owners_keep_relative_links_inside_each_approved_folder() {
    let fixture = Builder::new().prefix("brutal-html-").tempdir().unwrap();
    let root = fixture.path().canonicalize().unwrap();
    let canvas = CanvasDocumentHtml::default();
    let prepare = |label: &str, id: &str, name: &str| {
        let project = root.join(name);
        let folder = project.join("site");
        fs::create_dir_all(folder.join("nested")).unwrap();
        fs::write(folder.join("local.html"), name).unwrap();
        fs::write(
            folder.join("nested/detail.html"),
            b"<a href='../local.html'>Back</a>",
        )
        .unwrap();
        fs::create_dir(project.join("unselected")).unwrap();
        fs::write(
            project.join("unselected/denied.html"),
            b"owned unselected fixture",
        )
        .unwrap();
        let document = project.join("fixture.pen");
        fs::write(&document, "{}").unwrap();
        let selected = Arc::new(Selection::new(id.into(), &document, ADDRESS).unwrap());
        canvas.begin(label.into(), selected.clone()).unwrap();
        selected.grant.approve(&folder, |_| true).unwrap();
        selected.ready.store(true, Ordering::Release);
        selected
    };
    let first = prepare("canvas-a", FIRST, "Orchid");
    let second = prepare("canvas-b", SECOND, "Citrus");
    assert!(canvas.target("canvas-b", FIRST, ADDRESS).is_err());
    assert!(canvas
        .target("canvas-a", FIRST, "./site/other.html")
        .is_err());
    assert_eq!(
        canvas.target("canvas-a", FIRST, ADDRESS).unwrap(),
        first.route
    );
    assert_eq!(
        canvas.target("canvas-b", SECOND, ADDRESS).unwrap(),
        second.route
    );
    let detail = first.route.join("nested/detail.html").unwrap();
    let owner = canvas.get("canvas-a").unwrap();
    let detail_address = "./site/nested/detail.html?q=preview#marker";
    let target = owner.approved_target(detail_address).unwrap();
    assert_eq!(owner.address(&target).as_deref(), Some(detail_address));
    assert_eq!(owner.navigation_owner(&target).as_deref(), Some(FIRST));
    for outside in [
        "./unselected/denied.html",
        "./site/%2e%2e/unselected/denied.html",
        "./site/asset.svg",
        "http://127.0.0.1:63083/detail.html",
    ] {
        assert!(owner.approved_target(outside).is_err());
    }
    let within_grant = detail.join("../local.html").unwrap();
    assert_eq!(
        first.resource(&within_grant).unwrap(),
        Path::new("local.html")
    );
    let outside_grant = detail.join("../../unselected/denied.html").unwrap();
    assert!(first.resource(&outside_grant).is_err());
    assert!(second.resource(&within_grant).is_err());
    assert_eq!(
        first
            .grant
            .read(Path::new("missing.html"), |_| true, |_| ())
            .unwrap_err()
            .kind(),
        std::io::ErrorKind::NotFound
    );
    canvas.close("canvas-a");
    assert!(canvas.target("canvas-a", FIRST, ADDRESS).is_err());
    assert!(owner.approved_target(detail_address).is_err());
    assert!(first
        .grant
        .read(Path::new("local.html"), |_| true, |_| ())
        .is_err());
    assert_eq!(
        second
            .grant
            .read(Path::new("local.html"), |_| true, |bytes| bytes)
            .unwrap(),
        b"Citrus"
    );
    let fresh =
        Arc::new(Selection::new(THIRD.into(), &root.join("Orchid/fixture.pen"), ADDRESS).unwrap());
    canvas.begin("canvas-a".into(), fresh).unwrap();
    assert!(canvas.target("canvas-a", FIRST, ADDRESS).is_err());
    assert!(canvas.target("canvas-a", THIRD, ADDRESS).is_err());
}

#[test]
fn dock_routes_match_only_the_active_selection_and_approved_subtree() {
    let fixture = Builder::new().prefix("brutal-html-").tempdir().unwrap();
    let project = fixture.path().canonicalize().unwrap();
    let document = project.join("fixture.pen");
    fs::write(&document, "{}").unwrap();
    let folder = project.join("site");
    fs::create_dir(&folder).unwrap();
    fs::write(folder.join("local.html"), "<p>Orchid</p>").unwrap();
    let dock = DocumentHtml::default();
    let selection = Arc::new(Selection::new(FIRST.into(), &document, ADDRESS).unwrap());
    assert_eq!(selection.folder, folder);
    dock.begin(selection.clone()).unwrap();
    assert!(dock.activate(FIRST).is_err());
    selection.grant.approve(&folder, |_| true).unwrap();
    selection.ready.store(true, Ordering::Release);
    assert!(dock.activate(SECOND).is_err());
    dock.activate(FIRST).unwrap();

    assert_eq!(dock.address(&selection.route).as_deref(), Some(ADDRESS));
    let asset = selection.route.join("marker.svg").unwrap();
    assert_eq!(selection.resource(&asset).unwrap(), Path::new("marker.svg"));
    assert!(dock.navigation_owner(&asset).is_none());
    let sibling = selection.route.join("../elsewhere/deep.html").unwrap();
    assert!(dock.navigation_owner(&sibling).is_none());
    let web = Url::parse("https://example.test/").unwrap();
    assert!(dock.navigation_owner(&web).is_none());
    assert_eq!(
        dock.navigation_owner(&selection.route).as_deref(),
        Some(FIRST)
    );

    dock.discard(FIRST).unwrap();
    assert!(dock.address(&selection.route).is_none());
    assert!(dock.navigation_owner(&selection.route).is_none());
    assert!(selection
        .grant
        .read(Path::new("local.html"), |_| true, |_| ())
        .is_err());
}

#[test]
fn cancelled_selection_cannot_activate_after_another_document_opens() {
    let first =
        Arc::new(Selection::new(FIRST.into(), Path::new("/first/file.pen"), ADDRESS).unwrap());
    let second =
        Arc::new(Selection::new(SECOND.into(), Path::new("/second/file.pen"), ADDRESS).unwrap());
    let dock = DocumentHtml::default();
    dock.begin(first.clone()).unwrap();
    dock.discard(FIRST).unwrap();
    dock.begin(second.clone()).unwrap();
    // A late completion cannot replace or retire the newer pending selection.
    first.ready.store(true, Ordering::Release);
    assert!(dock.activate(FIRST).is_err());
    dock.discard(FIRST).unwrap();
    assert_eq!(
        dock.0
            .lock()
            .unwrap()
            .pending
            .as_ref()
            .map(|pending| pending.id.as_str()),
        Some(SECOND)
    );
    for input in [
        "../site/local.html",
        "./site/%2e%2e/local.html",
        "./site/a%2fb.html",
    ] {
        assert!(Selection::new(FIRST.into(), Path::new("/first/file.pen"), input).is_err());
    }
}
