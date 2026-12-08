use std::{fs, path::Path};

use tempfile::Builder;

use crate::network::browser::canvas::{canvas_frame_document_grant, CanvasBrowserFrame};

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
    let target = owner.approved_target(detail_address).unwrap().unwrap();
    assert_eq!(owner.address(&target).as_deref(), Some(detail_address));
    assert_eq!(owner.navigation_owner(&target).as_deref(), Some(FIRST));
    for frame in [
        CanvasBrowserFrame::Backdrop,
        CanvasBrowserFrame::Parked,
        CanvasBrowserFrame::ParkedFallback,
    ] {
        assert_eq!(
            canvas_frame_document_grant(&canvas, "canvas-a", &target, frame).as_deref(),
            Some(FIRST)
        );
        assert!(canvas_frame_document_grant(&canvas, "canvas-b", &target, frame).is_none());
    }
    assert!(canvas_frame_document_grant(
        &canvas,
        "canvas-a",
        &target,
        CanvasBrowserFrame::Attachment,
    )
    .is_none());
    for outside in [
        "./unselected/denied.html",
        "./site/%2e%2e/unselected/denied.html",
        "./site/asset.svg",
        "http://127.0.0.1:63083/detail.html",
    ] {
        assert!(owner.approved_target(outside).ok().flatten().is_none());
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
    assert!(
        canvas_frame_document_grant(&canvas, "canvas-a", &target, CanvasBrowserFrame::Parked,)
            .is_none()
    );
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
fn parent_entry_requires_its_exact_folder_and_keeps_navigation_inside_it() {
    let fixture = Builder::new()
        .prefix("brutal-parent-html-")
        .tempdir()
        .unwrap();
    let root = fixture.path().canonicalize().unwrap();
    let project = root.join("Project");
    let shared = root.join("Shared Site");
    let unselected = root.join("Unselected");
    fs::create_dir_all(project.join("designs")).unwrap();
    fs::create_dir_all(shared.join("nested")).unwrap();
    fs::create_dir(&unselected).unwrap();
    let document = project.join("fixture.pen");
    let nested_document = project.join("designs/fixture.pen");
    for path in [&document, &nested_document] {
        fs::write(path, "{}").unwrap();
    }
    fs::write(shared.join("parent.html"), "Citrus").unwrap();
    fs::write(shared.join("nested/detail.html"), "Citrus detail").unwrap();
    fs::write(shared.join("marker.svg"), "<svg/>").unwrap();
    fs::write(unselected.join("denied.html"), "Unselected").unwrap();

    let address = "../Shared%20Site/parent.html?fixture=1#heading";
    let dock = DocumentHtml::default();
    let cancelled = Arc::new(Selection::new(FIRST.into(), &document, address).unwrap());
    dock.begin(cancelled.clone()).unwrap();
    assert_eq!(cancelled.folder, shared);
    assert!(cancelled.approve(&root, |_| true).is_err());
    assert!(cancelled.approve(&unselected, |_| true).is_err());
    dock.discard(FIRST).unwrap();
    assert!(cancelled.approve(&shared, |_| true).is_err());
    assert!(dock.activate(FIRST).is_err());

    let selected = Arc::new(Selection::new(SECOND.into(), &document, address).unwrap());
    dock.begin(selected.clone()).unwrap();
    assert!(dock.activate(SECOND).is_err());
    assert!(selected.approve(&shared, |_| false).is_err());
    selected.approve(&shared, |_| true).unwrap();
    let page = selected.resource(&selected.route).unwrap();
    assert_eq!(
        selected.grant.read(&page, |_| true, |bytes| bytes).unwrap(),
        b"Citrus"
    );
    selected.ready.store(true, Ordering::Release);
    dock.activate(SECOND).unwrap();
    assert_eq!(dock.address(&selected.route).as_deref(), Some(address));

    let detail = selected.route.join("nested/detail.html").unwrap();
    assert_eq!(
        dock.address(&detail).as_deref(),
        Some("../Shared%20Site/nested/detail.html")
    );
    let marker = selected
        .resource(&detail.join("../marker.svg").unwrap())
        .unwrap();
    assert_eq!(
        selected
            .grant
            .read(&marker, |_| true, |bytes| bytes)
            .unwrap(),
        b"<svg/>"
    );
    let denied = detail.join("../../Unselected/denied.html").unwrap();
    assert!(dock.navigation_owner(&denied).is_none());
    assert!(dock.address(&cancelled.route).is_none());

    dock.retire_active().unwrap();
    assert!(dock.address(&selected.route).is_none());
    assert!(selected.grant.read(&page, |_| true, |_| ()).is_err());
    let two_levels = Selection::new(
        THIRD.into(),
        &nested_document,
        "../../Shared%20Site/parent.html",
    )
    .unwrap();
    assert_eq!(two_levels.folder, shared);
    assert_eq!(two_levels.address_prefix, "../../");
    for input in [
        "../Shared%20Site/../parent.html",
        "../Shared%20Site/%2e%2e/parent.html",
        "../Shared%20Site/a%2fb.html",
    ] {
        assert!(Selection::new(THIRD.into(), &document, input).is_err());
    }
    let levels = document.parent().unwrap().ancestors().count() - 1;
    for count in [levels, levels + 1] {
        let address = "../".repeat(count) + "parent.html";
        assert!(Selection::new(THIRD.into(), &document, &address).is_err());
    }
}

#[test]
fn parent_canvas_tile_grant_is_independent_of_the_dock_grant() {
    let fixture = Builder::new()
        .prefix("brutal-parent-canvas-")
        .tempdir()
        .unwrap();
    let root = fixture.path().canonicalize().unwrap();
    let project = root.join("Project");
    let shared = root.join("Shared Site");
    fs::create_dir(&project).unwrap();
    fs::create_dir(&shared).unwrap();
    let document = project.join("fixture.pen");
    fs::write(&document, "{}").unwrap();
    fs::write(shared.join("parent.html"), "Citrus").unwrap();
    let address = "../Shared%20Site/parent.html";
    let dock = DocumentHtml::default();
    let canvas = CanvasDocumentHtml::default();
    let first = Arc::new(Selection::new(FIRST.into(), &document, address).unwrap());
    let second = Arc::new(Selection::new(SECOND.into(), &document, address).unwrap());
    dock.begin(first.clone()).unwrap();
    first.approve(&shared, |_| true).unwrap();
    first.ready.store(true, Ordering::Release);
    dock.activate(FIRST).unwrap();
    canvas.begin("canvas-a".into(), second.clone()).unwrap();

    assert!(canvas.target("canvas-a", FIRST, address).is_err());
    assert!(canvas.target("canvas-a", SECOND, address).is_err());
    second.approve(&shared, |_| true).unwrap();
    second.ready.store(true, Ordering::Release);
    assert_eq!(
        canvas.target("canvas-a", SECOND, address).unwrap(),
        second.route
    );
    assert_ne!(first.route, second.route);
    let attached = canvas.get("canvas-a").unwrap();
    let same_folder = "../Shared%20Site/parent.html?fixture=2#heading";
    let target = attached.approved_target(same_folder).unwrap().unwrap();
    assert_eq!(attached.address(&target).as_deref(), Some(same_folder));
    assert_eq!(second.resource(&target).unwrap(), Path::new("parent.html"));
    assert!(attached
        .approved_target("./Shared%20Site/parent.html")
        .unwrap()
        .is_none());
    assert!(attached
        .approved_target("../Unselected/parent.html")
        .unwrap()
        .is_none());
    canvas.close("canvas-a");

    let file = Path::new("parent.html");
    assert!(canvas.target("canvas-a", SECOND, address).is_err());
    assert!(second.grant.read(file, |_| true, |_| ()).is_err());
    assert_eq!(dock.address(&first.route).as_deref(), Some(address));
    assert_eq!(
        first.grant.read(file, |_| true, |bytes| bytes).unwrap(),
        b"Citrus"
    );
}

#[test]
fn attached_canvas_folder_approval_keeps_both_routes_scoped_to_the_same_tile() {
    let fixture = Builder::new()
        .prefix("brutal-sidebar-html-")
        .tempdir()
        .unwrap();
    let root = fixture.path().canonicalize().unwrap();
    let project = root.join("Project");
    let site = project.join("site");
    let sibling = root.join("Citrus");
    fs::create_dir_all(&site).unwrap();
    fs::create_dir(&sibling).unwrap();
    let document = project.join("fixture.pen");
    let other_document = project.join("other.pen");
    fs::write(&document, "{}").unwrap();
    fs::write(&other_document, "{}").unwrap();
    fs::write(site.join("local.html"), "Orchid").unwrap();
    fs::write(sibling.join("parent.html"), "Citrus").unwrap();
    let secondary = "../Citrus/parent.html?fixture=1#heading";
    let canvas = CanvasDocumentHtml::default();
    let first = Arc::new(Selection::new(FIRST.into(), &document, ADDRESS).unwrap());
    let owner = canvas.begin("canvas-a".into(), first.clone()).unwrap();
    first.approve(&site, |_| true).unwrap();
    first.ready.store(true, Ordering::Release);
    assert_eq!(
        canvas.target("canvas-a", FIRST, ADDRESS).unwrap(),
        first.route
    );

    let unrelated = Arc::new(Selection::new(THIRD.into(), &other_document, secondary).unwrap());
    assert!(canvas.begin("canvas-a".into(), unrelated).is_err());
    let next = Arc::new(Selection::new(SECOND.into(), &document, secondary).unwrap());
    canvas.begin("canvas-a".into(), next.clone()).unwrap();
    assert!(owner.approved_target(secondary).unwrap().is_none());
    assert!(owner.resolve(&next.route).is_none());
    assert!(owner.approve_navigation(SECOND, secondary).is_err());
    assert!(next.approve(&site, |_| true).is_err());

    next.approve(&sibling, |_| true).unwrap();
    next.ready.store(true, Ordering::Release);
    assert!(owner.approve_navigation(SECOND, ADDRESS).is_err());
    assert_eq!(
        owner.approve_navigation(SECOND, secondary).unwrap(),
        next.route
    );
    assert!(owner.approve_navigation(SECOND, secondary).is_err());
    assert_eq!(owner.address(&next.route).as_deref(), Some(secondary));
    assert_eq!(owner.address(&first.route).as_deref(), Some(ADDRESS));
    assert_eq!(owner.navigation_owner(&first.route).as_deref(), Some(FIRST));
    assert_eq!(owner.navigation_owner(&next.route).as_deref(), Some(SECOND));
    assert!(DocumentHtml::default()
        .navigation_owner(&next.route)
        .is_none());
    assert!(owner
        .approved_target("../Unselected/no.html")
        .unwrap()
        .is_none());
    let (active, file) = owner.resolve(&next.route).unwrap();
    assert_eq!(
        active.grant.read(&file, |_| true, |bytes| bytes).unwrap(),
        b"Citrus"
    );
    assert_eq!(
        canvas.target("canvas-a", FIRST, ADDRESS).unwrap(),
        first.route
    );
    canvas.close("canvas-a");
    assert!(owner.resolve(&first.route).is_none());
    assert!(owner.resolve(&next.route).is_none());
    assert!(active.grant.read(&file, |_| true, |_| ()).is_err());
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
    for input in ["./site/%2e%2e/local.html", "./site/a%2fb.html"] {
        assert!(Selection::new(FIRST.into(), Path::new("/first/file.pen"), input).is_err());
    }
}

#[test]
fn recent_document_confirmation_only_continues_the_matching_live_request() {
    let document = Path::new("/project/saved.pen");
    let other = Path::new("/project/other.pen");
    let state = DocumentHtml::default();
    let pending = Arc::new(Selection::new(FIRST.into(), document, ADDRESS).unwrap());
    state.begin(pending).unwrap();

    assert!(!state
        .accepts_document_choice(FIRST, document, None)
        .unwrap());
    assert!(state
        .accepts_document_choice(FIRST, document, Some(other))
        .is_err());
    assert!(state
        .accepts_document_choice(FIRST, document, Some(document))
        .unwrap());
    assert!(state.activate(FIRST).is_err());

    state.discard(FIRST).unwrap();
    let next = Arc::new(Selection::new(SECOND.into(), document, ADDRESS).unwrap());
    state.begin(next).unwrap();
    assert!(!state
        .accepts_document_choice(FIRST, document, Some(document))
        .unwrap());
    assert!(state
        .accepts_document_choice(SECOND, document, Some(document))
        .unwrap());
    state.shutdown();
    assert!(!state
        .accepts_document_choice(SECOND, document, Some(document))
        .unwrap());
}
