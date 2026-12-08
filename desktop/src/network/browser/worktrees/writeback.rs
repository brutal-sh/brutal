use std::{
    ffi::{OsStr, OsString},
    fs::{File, Metadata},
    io::{Read, Write},
    ops::Range,
    os::unix::{ffi::OsStrExt, fs::MetadataExt},
    path::{Component, Path, PathBuf},
    time::SystemTime,
};

use rustix::fs::{openat, renameat, unlinkat, AtFlags, Mode, OFlags, CWD};
use serde::{Deserialize, Serialize};
use tauri::{Manager, Webview};

use super::{
    git_command, probe_output, verified_worktree, worktree_git_executable, WorktreePreviews,
};
use crate::{
    files::save::{copy_file_metadata, permitted_destination},
    network::browser::{
        canvas::session_label,
        canvas_navigation::{self, SourcePage},
        policy::require_editor,
    },
};

mod literal;
mod occurrences;

use literal::SourceSyntax;
use occurrences::{find_occurrences, SourceOccurrence};

const MAX_SOURCE_BYTES: u64 = 1024 * 1024;
const PREVIEW_CHANGED: &str = "The live preview changed. Review the change again.";
const STALE: &str = "The source file or branch changed. Review the change again.";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SourceChangeInput {
    session: String,
    token: String,
    #[serde(rename = "sourceURL")]
    source_url: String,
    path: PathBuf,
    before: String,
    after: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceChange {
    path: PathBuf,
    branch: String,
    occurrences: Vec<SourceOccurrence>,
}

#[derive(Eq, PartialEq)]
struct Snapshot {
    parent: (u64, u64),
    file: (u64, u64),
    change_time: (i64, i64, i64, i64),
    bytes: String,
}

struct Target {
    parent: File,
    name: OsString,
    file: File,
    snapshot: Snapshot,
}

pub(super) struct Review {
    token: String,
    source_url: String,
    path: PathBuf,
    git: GitState,
    original: Snapshot,
    matches: Vec<Range<usize>>,
    replacement: String,
}

#[derive(Eq, PartialEq)]
struct GitState {
    branch: String,
    head: Vec<u8>,
    index_entry: Vec<u8>,
}

fn identity(metadata: &Metadata) -> (u64, u64) {
    (metadata.dev(), metadata.ino())
}

fn directory(parent: impl std::os::fd::AsFd, path: impl rustix::path::Arg) -> Result<File, String> {
    openat(
        parent,
        path,
        OFlags::RDONLY | OFlags::DIRECTORY | OFlags::NOFOLLOW | OFlags::CLOEXEC,
        Mode::empty(),
    )
    .map(File::from)
    .map_err(|_| {
        "Choose a regular file inside the attached worktree without symbolic links.".into()
    })
}

impl Target {
    fn open(root: &Path, relative: &Path, access: OFlags) -> Result<Self, String> {
        let mut parent = directory(CWD, root)?;
        let mut parts = relative.components().peekable();
        while let Some(Component::Normal(part)) = parts.next() {
            if parts.peek().is_none() {
                let mut file = File::from(
                    openat(
                        &parent,
                        part,
                        access | OFlags::NOFOLLOW | OFlags::NONBLOCK | OFlags::CLOEXEC,
                        Mode::empty(),
                    )
                    .map_err(|_| "Choose a regular source file without symbolic links.")?,
                );
                let metadata = file
                    .metadata()
                    .map_err(|_| "Could not inspect the source file.")?;
                if !metadata.is_file() || metadata.nlink() != 1 || metadata.len() > MAX_SOURCE_BYTES
                {
                    return Err(
                        "Choose a regular UTF-8 source file up to 1 MiB without links.".into(),
                    );
                }
                let mut bytes = Vec::new();
                (&mut file)
                    .take(MAX_SOURCE_BYTES + 1)
                    .read_to_end(&mut bytes)
                    .map_err(|_| "Could not read the source file.")?;
                if bytes.len() as u64 > MAX_SOURCE_BYTES || bytes.contains(&0) {
                    return Err("Choose a UTF-8 text file up to 1 MiB.".into());
                }
                let snapshot = Snapshot {
                    parent: identity(&parent.metadata().map_err(|_| STALE)?),
                    file: identity(&metadata),
                    change_time: (
                        metadata.mtime(),
                        metadata.mtime_nsec(),
                        metadata.ctime(),
                        metadata.ctime_nsec(),
                    ),
                    bytes: String::from_utf8(bytes).map_err(|_| "Choose a UTF-8 text file.")?,
                };
                return Ok(Self {
                    parent,
                    name: part.to_owned(),
                    file,
                    snapshot,
                });
            }
            parent = directory(&parent, part)?;
        }
        Err("Choose a source file inside the attached worktree.".into())
    }
}

fn relative_target<'a>(root: &Path, path: &'a Path) -> Result<&'a Path, String> {
    let relative = path
        .strip_prefix(root)
        .map_err(|_| "Choose a source file inside the attached worktree.")?;
    if relative.as_os_str().is_empty()
        || !relative
            .components()
            .all(|part| matches!(part, Component::Normal(_)))
    {
        return Err("Choose a source file inside the attached worktree.".into());
    }
    Ok(relative)
}

fn git_state(root: &Path, path: &Path) -> Result<GitState, String> {
    if verified_worktree(root)? != root {
        return Err(STALE.into());
    }
    let git = worktree_git_executable(root)?;
    let run = |args: &[&OsStr]| {
        probe_output(
            git_command(&git, root)
                .env("GIT_ALLOW_PROTOCOL", "")
                .env("GIT_NO_LAZY_FETCH", "1")
                .args([
                    "-c",
                    "core.fsmonitor=false",
                    "-c",
                    "core.hooksPath=/dev/null",
                ])
                .args(args),
        )
    };
    let branch = run(&["symbolic-ref".as_ref(), "--quiet".as_ref(), "HEAD".as_ref()])
        .ok()
        .and_then(|bytes| String::from_utf8(bytes).ok())
        .and_then(|branch| branch.strip_suffix('\n').map(str::to_owned))
        .filter(|branch| branch.starts_with("refs/heads/"))
        .ok_or("Switch to a named Git branch to review a source change.")?;
    let head = run(&["rev-parse".as_ref(), "--verify".as_ref(), "HEAD".as_ref()])
        .map_err(|_| "Could not read the worktree commit.")?;
    let tracked = run(&[
        "--literal-pathspecs".as_ref(),
        "ls-files".as_ref(),
        "--stage".as_ref(),
        "-z".as_ref(),
        "--".as_ref(),
        path.as_os_str(),
    ])
    .map_err(|_| "Could not verify the selected file in Git.")?;
    let record = tracked
        .strip_suffix(&[0])
        .filter(|record| !record.contains(&0))
        .and_then(|record| {
            let separator = record.iter().position(|byte| *byte == b'\t')?;
            Some(record.split_at(separator))
        });
    if !record.is_some_and(|(entry, name)| {
        (entry.starts_with(b"100644 ") || entry.starts_with(b"100755 "))
            && entry.ends_with(b" 0")
            && name.get(1..) == Some(path.as_os_str().as_bytes())
    }) {
        return Err("Choose a Git-tracked regular source file without merge conflicts.".into());
    }
    Ok(GitState {
        branch,
        head,
        index_entry: tracked,
    })
}

impl Review {
    fn prepare(root: &Path, input: SourceChangeInput) -> Result<(Self, SourceChange), String> {
        let relative = relative_target(root, &input.path)?;
        let git = git_state(root, relative)?;
        let original = Target::open(root, relative, OFlags::RDONLY)?.snapshot;
        let syntax = SourceSyntax::for_path(relative)?;
        let (replacement, locations) =
            find_occurrences(&original.bytes, &input.before, &input.after, syntax)?;
        let (matches, occurrences) = locations.into_iter().unzip();
        let display = SourceChange {
            path: relative.to_owned(),
            branch: git.branch.trim_start_matches("refs/heads/").to_owned(),
            occurrences,
        };
        Ok((
            Self {
                token: input.token,
                source_url: input.source_url,
                path: input.path,
                git,
                original,
                matches,
                replacement,
            },
            display,
        ))
    }

    fn apply(
        &self,
        root: &Path,
        occurrence: usize,
        is_current: impl Fn() -> bool,
    ) -> Result<(), String> {
        let range = self
            .matches
            .get(occurrence)
            .ok_or("Choose a reviewed source location.")?;
        let relative = relative_target(root, &self.path)?;
        let target = Target::open(root, relative, OFlags::RDWR)?;
        if target.snapshot != self.original {
            return Err(STALE.into());
        }
        let stage = format!(".brutal-writeback-{}", self.token);
        let mut output = File::from(
            openat(
                &target.parent,
                stage.as_str(),
                OFlags::WRONLY | OFlags::CREATE | OFlags::EXCL | OFlags::NOFOLLOW | OFlags::CLOEXEC,
                Mode::RUSR | Mode::WUSR,
            )
            .map_err(|_| "Could not prepare the source change.")?,
        );
        let result = (|| {
            let bytes = self.original.bytes.as_bytes();
            output
                .write_all(&bytes[..range.start])
                .and_then(|_| output.write_all(self.replacement.as_bytes()))
                .and_then(|_| output.write_all(&bytes[range.end..]))
                .map_err(|_| "Could not prepare the source change.")?;
            copy_file_metadata(&target.file, &output)
                .map_err(|_| "Could not preserve source file metadata.")?;
            output
                .set_modified(SystemTime::now())
                .and_then(|_| output.sync_all())
                .map_err(|_| "Could not prepare the source change.")?;
            if git_state(root, relative).map_err(|_| STALE)? != self.git
                || Target::open(root, relative, OFlags::RDONLY)
                    .map_err(|_| STALE)?
                    .snapshot
                    != self.original
            {
                return Err(STALE);
            }
            if !is_current() {
                return Err(PREVIEW_CHANGED);
            }
            renameat(
                &target.parent,
                stage.as_str(),
                &target.parent,
                target.name.as_os_str(),
            )
            .map_err(|_| "Could not replace the reviewed source file.")?;
            Ok(())
        })();
        if result.is_err() {
            let _ = unlinkat(&target.parent, stage.as_str(), AtFlags::empty());
        }
        result.map_err(str::to_owned)
    }
}

pub(super) struct PendingReview {
    change: Review,
    page: SourcePage,
}

async fn live_source(webview: &Webview, session: &str, url: String) -> Result<SourcePage, String> {
    let guest = webview
        .get_webview(&session_label(session)?)
        .ok_or("Reopen the attached preview.")?;
    canvas_navigation::source_page(&guest, url).await
}

#[tauri::command]
pub async fn review_worktree_source_change(
    webview: Webview,
    input: SourceChangeInput,
) -> Result<SourceChange, String> {
    require_editor(webview.label())?;
    session_label(&input.token)?;
    let page = live_source(&webview, &input.session, input.source_url.clone()).await?;
    let previews = webview.state::<WorktreePreviews>().inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut state = previews.lock()?;
        let entry = state
            .entries
            .get_mut(&input.session)
            .ok_or("Attach this preview to a worktree first.")?;
        permitted_destination(&webview, &input.path, false)?;
        entry.review = None;
        let (change, display) = Review::prepare(&entry.preview.worktree_root, input)?;
        if !page.is_current() {
            return Err(PREVIEW_CHANGED.into());
        }
        entry.review = Some(PendingReview { change, page });
        Ok(display)
    })
    .await
    .map_err(|_| "Could not review the source change.")?
}

#[tauri::command]
pub async fn finish_worktree_source_change(
    webview: Webview,
    session: String,
    token: String,
    approve: bool,
    occurrence: Option<usize>,
) -> Result<(), String> {
    require_editor(webview.label())?;
    let previews = webview.state::<WorktreePreviews>().inner().clone();
    let live_page = if approve {
        let source_url = previews
            .lock()?
            .entries
            .get(&session)
            .and_then(|entry| entry.review.as_ref())
            .filter(|review| review.change.token == token && review.page.is_current())
            .map(|review| review.change.source_url.clone())
            .ok_or("This source review is no longer available.")?;
        Some(live_source(&webview, &session, source_url).await?)
    } else {
        None
    };
    tauri::async_runtime::spawn_blocking(move || {
        let mut state = previews.lock()?;
        let entry = state.entries.get_mut(&session);
        let Some(entry) = entry.filter(|entry| {
            entry
                .review
                .as_ref()
                .is_some_and(|review| review.change.token == token)
        }) else {
            return if approve {
                Err("This source review is no longer available.".into())
            } else {
                Ok(())
            };
        };
        let review = entry
            .review
            .take()
            .ok_or("This source review is no longer available.")?;
        if let Some(live_page) = live_page {
            let is_current = || review.page.is_current() && live_page.is_current();
            if !is_current() {
                return Err(PREVIEW_CHANGED.into());
            }
            permitted_destination(&webview, &review.change.path, false)?;
            let occurrence = occurrence.ok_or("Choose a reviewed source location.")?;
            review
                .change
                .apply(&entry.preview.worktree_root, occurrence, is_current)?;
        }
        Ok(())
    })
    .await
    .map_err(|_| "Could not complete the source review.")?
}

#[cfg(test)]
mod tests {
    use std::{fs, os::unix::fs::symlink};

    use super::*;

    const TEST_CHANGE_ID: &str = "00000000-0000-0000-0000-000000000000";
    const BEFORE: &str = "Orchid dashboard ready";
    const AFTER: &str = "Orchid dashboard reviewed";
    const ORIGINAL: &str = "<main>\n<h1>Orchid dashboard ready</h1>\n</main>\n";
    const EDITED: &str = "<main>\n<h1>Orchid dashboard reviewed</h1>\n</main>\n";

    struct Fixture {
        _temp: tempfile::TempDir,
        orchid: PathBuf,
        citrus: PathBuf,
    }

    fn git(root: &Path, args: &[&str]) {
        let git = which::which("git").unwrap();
        probe_output(
            git_command(&git, root)
                .args(["-c", "core.hooksPath=/dev/null"])
                .args(args),
        )
        .unwrap();
    }

    impl Fixture {
        fn new() -> Self {
            let temp = tempfile::tempdir().unwrap();
            let root = temp.path().canonicalize().unwrap();
            let orchid = root.join("orchid");
            let citrus = root.join("citrus");
            fs::create_dir(&orchid).unwrap();
            git(&orchid, &["init", "-q", "-b", "orchid"]);
            fs::write(orchid.join("index.html"), ORIGINAL).unwrap();
            git(&orchid, &["add", "--", "index.html"]);
            git(
                &orchid,
                &[
                    "-c",
                    "user.name=Brutal test",
                    "-c",
                    "user.email=brutal@example.invalid",
                    "-c",
                    "commit.gpgsign=false",
                    "commit",
                    "-qm",
                    "Fixture",
                ],
            );
            git(
                &orchid,
                &["worktree", "add", "-qb", "citrus", citrus.to_str().unwrap()],
            );
            fs::write(
                citrus.join("index.html"),
                ORIGINAL.replace("Orchid", "Citrus"),
            )
            .unwrap();
            Self {
                _temp: temp,
                orchid,
                citrus,
            }
        }

        fn input(&self, path: PathBuf) -> SourceChangeInput {
            SourceChangeInput {
                session: "test".into(),
                token: TEST_CHANGE_ID.into(),
                source_url: "http://127.0.0.1:62831/".into(),
                path,
                before: BEFORE.into(),
                after: AFTER.into(),
            }
        }

        fn path(&self) -> PathBuf {
            self.orchid.join("index.html")
        }

        fn review(&self) -> (Review, SourceChange) {
            Review::prepare(&self.orchid, self.input(self.path())).unwrap()
        }
    }

    #[test]
    fn exact_review_changes_only_the_selected_tracked_file_in_its_worktree() {
        let fixture = Fixture::new();
        let other_path = fixture.citrus.join("index.html");
        let other = fs::read(&other_path).unwrap();
        let (review, display) = fixture.review();
        assert_eq!(display.branch, "orchid");
        assert_eq!(display.path, Path::new("index.html"));
        assert_eq!(display.occurrences.len(), 1);
        let location = &display.occurrences[0];
        assert_eq!((location.line, location.column), (2, 5));
        assert_eq!(location.before, "<h1>Orchid dashboard ready</h1>");
        assert_eq!(location.after, "<h1>Orchid dashboard reviewed</h1>");
        assert_eq!(fs::read_to_string(fixture.path()).unwrap(), ORIGINAL);
        review.apply(&fixture.orchid, 0, || true).unwrap();
        assert_eq!(fs::read_to_string(fixture.path()).unwrap(), EDITED);
        assert_eq!(fs::read(other_path).unwrap(), other);
    }

    #[test]
    fn reviews_rendered_punctuation_only_in_markup_text() {
        let fixture = Fixture::new();
        let other = fs::read(fixture.citrus.join("index.html")).unwrap();
        let original = concat!(
            "<!-- Orchid &amp; Citrus -->\n",
            "<main title=\"Orchid &amp; Citrus\">\n",
            "  <h1>Orchid &amp; Citrus</h1>\n",
            "  <h2>Orchid &#38; Citrus</h2>\n",
            "</main>\n",
        );
        fs::write(fixture.path(), original).unwrap();
        let mut input = fixture.input(fixture.path());
        input.before = "Orchid & Citrus".into();
        input.after = "Design <West> & Notes".into();
        let (review, display) = Review::prepare(&fixture.orchid, input).unwrap();
        assert_eq!(display.occurrences.len(), 2);
        let location = &display.occurrences[1];
        assert_eq!(location.line, 4);
        assert!(location.before.contains("Orchid &#38; Citrus"));
        assert!(location.after.contains("Design &lt;West&gt; &amp; Notes"));
        review.apply(&fixture.orchid, 1, || true).unwrap();
        assert_eq!(
            fs::read_to_string(fixture.path()).unwrap(),
            original.replace("Orchid &#38; Citrus", "Design &lt;West&gt; &amp; Notes")
        );
        assert_eq!(fs::read(fixture.citrus.join("index.html")).unwrap(), other);
    }

    #[test]
    fn reviews_distinct_exact_locations_with_overlaps_and_unicode_columns() {
        assert!(find_occurrences("other", "missing", "new", SourceSyntax::Plain).is_err());
        let (_, overlap) = find_occurrences("aaaa", "aa", "new", SourceSyntax::Plain).unwrap();
        assert_eq!(overlap.len(), 3);
        assert_eq!(overlap[1].0, 1..3);
        assert_eq!(overlap[1].1.column, 2);
        let (_, unicode) = find_occurrences(
            "é\r\n🌱 Orchid Orchid\r\n",
            "Orchid",
            "Iris",
            SourceSyntax::Plain,
        )
        .unwrap();
        assert_eq!(unicode.len(), 2);
        let location = &unicode[1].1;
        assert_eq!((location.line, location.column), (2, 10));
        assert_eq!(location.before, "🌱 Orchid Orchid");
        assert_eq!(location.after, "🌱 Orchid Iris");
    }

    #[test]
    fn jsx_review_escapes_literal_text_and_matches_only_text_children() {
        let source = concat!(
            "const unused = 'Orchid & Citrus';\r\n",
            "export const headings = <main title=\"Orchid &amp; Citrus\">\r\n",
            "  {/* Orchid &amp; Citrus */}\r\n",
            "  <h1>🌱 Orchid &amp; Citrus</h1>\r\n",
            "  <h2>Orchid &#38; Citrus</h2>\r\n",
            "  <p>{'Orchid & Citrus'}</p>\r\n",
            "</main>;\r\n",
        );
        let before = "Orchid & Citrus";
        let after = "Design <West> & Notes {Q}";
        let expected = "Design &lt;West&gt; &amp; Notes &#123;Q&#125;";
        for syntax in [SourceSyntax::Jsx, SourceSyntax::Tsx] {
            let (replacement, matches) = find_occurrences(source, before, after, syntax).unwrap();
            assert_eq!(replacement, expected);
            assert_eq!(matches.len(), 2);
            assert_eq!((matches[0].1.line, matches[0].1.column), (4, 9));
            assert_eq!(matches[1].1.line, 5);
            let mut edited = source.to_owned();
            edited.replace_range(matches[1].0.clone(), &replacement);
            let (_, matched_again) =
                find_occurrences(&edited, after, "Review complete", syntax).unwrap();
            assert_eq!(matched_again.len(), 1);
            assert_eq!(matched_again[0].1.line, 5);
        }
    }

    #[test]
    fn jsx_review_preserves_named_entities_and_source_line_wraps() {
        let source = concat!(
            "export const headings = <main title=\"Orchid &mdash; Citrus\">\r\n",
            "  {/* Orchid &mdash; Citrus */}\r\n",
            "  <h1>Orchid &mdash; Citrus</h1>\r\n",
            "  <h2>\r\n",
            "    Orchid\r\n",
            "    &mdash; Citrus\r\n",
            "  </h2>\r\n",
            "  <p>Keep &CounterClockwiseContourIntegral; literal & use &frac12;</p>\r\n",
            "  <p>{first & second}</p>\r\n",
            "</main>;\r\n",
        );
        for syntax in [SourceSyntax::Jsx, SourceSyntax::Tsx] {
            let (replacement, matches) =
                find_occurrences(source, "Orchid — Citrus", "Iris <West>", syntax).unwrap();
            assert_eq!(matches.len(), 2);
            assert_eq!(matches[0].1.line, 3);
            let (range, preview) = &matches[1];
            assert_eq!((preview.line, preview.column), (5, 5));
            assert_eq!(&source[range.clone()], "Orchid\r\n    &mdash; Citrus");
            let mut edited = source.to_owned();
            edited.replace_range(range.clone(), &replacement);
            assert_eq!(
                edited,
                source.replace("Orchid\r\n    &mdash; Citrus", "Iris &lt;West&gt;")
            );
            assert!(find_occurrences(source, "∳", "Review complete", syntax).is_err());
            let (_, fraction) = find_occurrences(source, "½", "¼", syntax).unwrap();
            assert_eq!(fraction.len(), 1);
            assert_eq!(&source[fraction[0].0.clone()], "&frac12;");
            let (_, literal) =
                find_occurrences(source, "literal & use", "Review complete", syntax).unwrap();
            assert_eq!(&source[literal[0].0.clone()], "literal & use");
            assert!(find_occurrences(source, "first & second", "Review complete", syntax).is_err());
        }
    }

    #[test]
    fn jsx_line_folding_preserves_boundaries_and_rejects_context_changing_edits() {
        let source = "const heading = <h2>first\n  Orchid &#32;\n  Citrus\n  last</h2>;";
        let before = "Orchid   Citrus";
        let (_, reviewed) = find_occurrences(source, before, "Iris", SourceSyntax::Tsx).unwrap();
        let (range, preview) = &reviewed[0];
        assert_eq!((preview.line, preview.column), (2, 3));
        assert_eq!(&source[range.clone()], "Orchid &#32;\n  Citrus");
        assert!(find_occurrences(source, before, "", SourceSyntax::Tsx).is_err());
        let (_, word) = find_occurrences(source, "Citrus", "Iris", SourceSyntax::Tsx).unwrap();
        assert_eq!(&source[word[0].0.clone()], "Citrus");
    }

    #[test]
    fn markup_review_rejects_an_edit_that_forms_an_entity_at_its_boundary() {
        let jsx = "const view = <><span>X</span><p>Read &Xcopy;</p></>;";
        let (_, locations) = find_occurrences(jsx, "X", "", SourceSyntax::Tsx).unwrap();
        assert_eq!(locations.len(), 1);
        assert_eq!(
            locations[0].1.after,
            "const view = <><span></span><p>Read &Xcopy;</p></>;"
        );
        let html = "<p>Read &Xcopy;</p>";
        assert!(find_occurrences(html, "X", "", SourceSyntax::Html).is_err());
        let (replacement, _) =
            find_occurrences(jsx, "X", "A\u{2028}B\u{2029}C", SourceSyntax::Tsx).unwrap();
        assert_eq!(replacement, "A&#8232;B&#8233;C");
    }

    #[test]
    fn markup_review_rejects_non_rendered_text_and_partial_character_references() {
        let html = concat!(
            "<main data-label=\"Orchid\"><!-- Orchid -->",
            "<script>const item = 'Orchid';</script>",
            "<template><p>Orchid</p></template>",
            "<p>&NotEqualTilde; Citrus</p></main>",
        );
        for original in ["Orchid", "≂"] {
            assert!(
                find_occurrences(html, original, "Review complete", SourceSyntax::Html).is_err()
            );
        }
    }

    #[test]
    fn applies_only_the_chosen_occurrence_and_rejects_an_invalid_location() {
        let fixture = Fixture::new();
        let repeated = format!("{ORIGINAL}{ORIGINAL}");
        fs::write(fixture.path(), &repeated).unwrap();
        let (review, display) = fixture.review();
        assert_eq!(display.occurrences.len(), 2);
        assert_eq!(display.occurrences[1].line, 5);
        assert!(review.apply(&fixture.orchid, 2, || true).is_err());
        assert_eq!(fs::read_to_string(fixture.path()).unwrap(), repeated);
        review.apply(&fixture.orchid, 1, || true).unwrap();
        assert_eq!(
            fs::read_to_string(fixture.path()).unwrap(),
            format!("{ORIGINAL}{EDITED}")
        );
    }

    #[test]
    fn rejects_untracked_files_outside_paths_and_links() {
        let fixture = Fixture::new();
        let orphan = fixture.orchid.join("untracked.html");
        fs::write(&orphan, ORIGINAL).unwrap();
        for path in [orphan, fixture.citrus.join("index.html")] {
            assert!(Review::prepare(&fixture.orchid, fixture.input(path)).is_err());
        }
        let (review, _) = fixture.review();
        let path = fixture.path();
        let outside = fixture.citrus.join("index.html");
        let other = fs::read(&outside).unwrap();
        fs::remove_file(&path).unwrap();
        symlink(&outside, &path).unwrap();
        assert!(Review::prepare(&fixture.orchid, fixture.input(path.clone())).is_err());
        assert!(review.apply(&fixture.orchid, 0, || true).is_err());
        fs::remove_file(&path).unwrap();
        fs::hard_link(&outside, &path).unwrap();
        assert!(Review::prepare(&fixture.orchid, fixture.input(path)).is_err());
        assert_eq!(fs::read(outside).unwrap(), other);
    }

    #[test]
    fn rejects_changed_bytes_branch_index_and_preview() {
        let fixture = Fixture::new();
        let path = fixture.path();
        let (review, _) = fixture.review();
        let changed = format!("<!-- Local edit -->\n{ORIGINAL}");
        fs::write(&path, &changed).unwrap();
        assert!(review.apply(&fixture.orchid, 0, || true).is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), changed);

        fs::write(&path, ORIGINAL).unwrap();
        let (review, _) = fixture.review();
        git(&fixture.orchid, &["branch", "-m", "orchid-new"]);
        assert!(review.apply(&fixture.orchid, 0, || true).is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), ORIGINAL);

        let (review, _) = fixture.review();
        git(
            &fixture.orchid,
            &["update-index", "--chmod=+x", "index.html"],
        );
        assert!(review.apply(&fixture.orchid, 0, || true).is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), ORIGINAL);

        let (review, _) = fixture.review();
        assert_eq!(
            review.apply(&fixture.orchid, 0, || false),
            Err(PREVIEW_CHANGED.into())
        );
        assert_eq!(fs::read_to_string(&path).unwrap(), ORIGINAL);
        assert!(!fixture
            .orchid
            .join(format!(".brutal-writeback-{}", review.token))
            .exists());
    }
}
