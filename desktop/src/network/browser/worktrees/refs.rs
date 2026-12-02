//! Local branch operations for the worktree selected in the editor's folder picker.
use std::{
    path::{Path, PathBuf},
    process::Command,
};

use serde::{Deserialize, Serialize};
use tauri::{Manager, Webview};
use tauri_plugin_fs::FsExt;

use super::{git_command, probe_output, verified_worktree, WorktreePreviews};
use crate::network::browser::policy::require_editor;

const BUSY_BRANCH: &str = "That branch is already checked out in another worktree.";
const DIRTY: &str = "This worktree has uncommitted changes. Finish them before changing branches.";
const STALE: &str = "The worktree changed. Review the current branch and try again.";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Branches {
    root: PathBuf,
    current: Option<String>,
    head: String,
    branches: Vec<LocalBranch>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LocalBranch {
    name: String,
    checked_out_elsewhere: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BranchChange {
    worktree_root: PathBuf,
    expected_root: PathBuf,
    expected_branch: Option<String>,
    expected_head: String,
    branch: String,
    create: bool,
}

struct WorktreeGit<'a> {
    executable: PathBuf,
    root: &'a Path,
}

impl<'a> WorktreeGit<'a> {
    fn new(root: &'a Path) -> Result<Self, String> {
        let executable = which::which("git")
            .ok()
            .and_then(|path| path.canonicalize().ok())
            .filter(|path| !path.starts_with(root))
            .ok_or("Could not locate Git.")?;
        Ok(Self { executable, root })
    }

    fn command(&self) -> Command {
        let mut command = git_command(&self.executable, self.root);
        command
            .env("GIT_ALLOW_PROTOCOL", "")
            .env("GIT_NO_LAZY_FETCH", "1")
            .env("GIT_NO_REPLACE_OBJECTS", "1")
            .args([
                "-c",
                "core.hooksPath=/dev/null",
                "-c",
                "core.fsmonitor=false",
                "-c",
                "core.untrackedCache=false",
                "-c",
                "maintenance.auto=false",
                "-c",
                "gc.auto=0",
            ]);
        command
    }

    fn read(&self, arguments: &[&str], message: &str) -> Result<String, String> {
        let output = probe_output(self.command().args(arguments)).map_err(|_| message)?;
        String::from_utf8(output).map_err(|_| message.to_owned())
    }

    fn branches(&self) -> Result<Branches, String> {
        let error = "Could not read the local Git branches.";
        let current = self.read(&["branch", "--show-current"], error)?;
        let current = current.strip_suffix('\n').unwrap_or(&current);
        let head = self.read(
            &["rev-parse", "--verify", "HEAD"],
            "This worktree needs an initial commit before changing branches.",
        )?;
        let refs = self.read(
            &[
                "for-each-ref",
                "--format=%(refname)%00%(if)%(worktreepath)%(then)1%(else)0%(end)",
                "refs/heads/",
            ],
            error,
        )?;
        let branches = refs
            .lines()
            .map(|record| {
                let (reference, checked_out) = record.split_once('\0').ok_or(error)?;
                let name = reference.strip_prefix("refs/heads/").ok_or(error)?;
                Ok(LocalBranch {
                    name: name.into(),
                    checked_out_elsewhere: checked_out == "1" && name != current,
                })
            })
            .collect::<Result<_, String>>()?;
        Ok(Branches {
            root: self.root.to_owned(),
            current: (!current.is_empty()).then(|| current.to_owned()),
            head: head.trim_end().to_owned(),
            branches,
        })
    }

    fn change(&self, input: &BranchChange) -> Result<(), String> {
        let current = self.branches()?;
        if current.root != input.expected_root
            || current.current != input.expected_branch
            || current.head != input.expected_head
        {
            return Err(STALE.into());
        }
        let branch = input.branch.as_str();
        if branch.len() > 240
            || branch.starts_with('-')
            || self
                .read(
                    &["check-ref-format", &format!("refs/heads/{branch}")],
                    "Enter a valid local branch name.",
                )
                .is_err()
        {
            return Err("Enter a valid local branch name.".into());
        }
        match current.branches.iter().find(|entry| entry.name == branch) {
            Some(_) if input.create => {
                return Err("A local branch with that name already exists.".into())
            }
            Some(entry) if entry.checked_out_elsewhere => return Err(BUSY_BRANCH.into()),
            None if !input.create => return Err("Choose an existing local branch.".into()),
            _ => {}
        }
        if current.current.as_deref() == Some(branch) {
            return Ok(());
        }
        // Git status and checkout can execute configured clean/smudge/process filters.
        let config_keys = self.read(
            &["config", "--null", "--name-only", "--list"],
            "Could not check the repository's checkout settings.",
        )?;
        if config_keys
            .split('\0')
            .any(|key| key.starts_with("filter."))
        {
            return Err(
                "This repository uses Git file filters. Change branches in your Git client.".into(),
            );
        }
        if input.create {
            let status = self.read(
                &[
                    "status",
                    "--porcelain=v1",
                    "-z",
                    "--untracked-files=normal",
                    "--ignore-submodules=dirty",
                ],
                "Could not check for uncommitted changes.",
            )?;
            if !status.is_empty() {
                return Err(DIRTY.into());
            }
        }
        // A regular switch carries non-conflicting edits and refuses writes that would overwrite them.
        let mut command = self.command();
        command.args([
            "switch",
            "--quiet",
            "--no-guess",
            "--no-overwrite-ignore",
            "--no-recurse-submodules",
        ]);
        if input.create {
            command.args(["--no-track", "--create", branch]);
        } else {
            command.args(["--", branch]);
        }
        probe_output(&mut command)
            .map(|_| ())
            .map_err(|_| "Git refused the branch change. Check for local files or another checkout, then try again.".into())
    }
}

fn selected_worktree(webview: &Webview, selected: &Path) -> Result<PathBuf, String> {
    let scope = webview.fs_scope();
    if !scope.is_allowed(selected) {
        return Err("Choose the worktree folder before using its branches.".into());
    }
    let root = verified_worktree(selected)?;
    if !scope.is_allowed(&root) {
        return Err("Choose the worktree folder before using its branches.".into());
    }
    Ok(root)
}

#[tauri::command]
pub async fn worktree_local_branches(
    webview: Webview,
    worktree_root: PathBuf,
) -> Result<Branches, String> {
    require_editor(webview.label())?;
    tauri::async_runtime::spawn_blocking(move || {
        let root = selected_worktree(&webview, &worktree_root)?;
        WorktreeGit::new(&root)?.branches()
    })
    .await
    .map_err(|_| "Could not read the local Git branches.")?
}

#[tauri::command]
pub async fn worktree_change_branch(webview: Webview, input: BranchChange) -> Result<(), String> {
    require_editor(webview.label())?;
    let previews = webview.state::<WorktreePreviews>().inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let root = selected_worktree(&webview, &input.worktree_root)?;
        // Serialize editor-owned branch changes with worktree attachment and source approval.
        let _guard = previews.lock()?;
        WorktreeGit::new(&root)?.change(&input)
    })
    .await
    .map_err(|_| "Could not change the local Git branch.")?
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;

    struct Fixture {
        temporary: tempfile::TempDir,
        orchid: PathBuf,
        citrus: PathBuf,
    }

    fn git(root: &Path, args: &[&str]) {
        WorktreeGit::new(root)
            .unwrap()
            .read(args, "Fixture Git command failed")
            .unwrap();
    }

    impl Fixture {
        fn new() -> Self {
            let temporary = tempfile::tempdir().unwrap();
            let root = temporary.path().canonicalize().unwrap();
            let orchid = root.join("Orchid");
            let citrus = root.join("Citrus");
            fs::create_dir(&orchid).unwrap();
            git(&orchid, &["init", "-q", "-b", "orchid"]);
            fs::write(orchid.join("index.html"), "Orchid\n").unwrap();
            git(&orchid, &["add", "index.html"]);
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
            fs::write(citrus.join("index.html"), "Citrus\n").unwrap();
            git(&citrus, &["add", "index.html"]);
            git(
                &citrus,
                &[
                    "-c",
                    "user.name=Brutal test",
                    "-c",
                    "user.email=brutal@example.invalid",
                    "-c",
                    "commit.gpgsign=false",
                    "commit",
                    "-qm",
                    "Diverged fixture",
                ],
            );
            Self {
                temporary,
                orchid,
                citrus,
            }
        }

        fn change(&self, before: &Branches, branch: &str, create: bool) -> Result<(), String> {
            WorktreeGit::new(&self.orchid)
                .unwrap()
                .change(&BranchChange {
                    worktree_root: self.orchid.clone(),
                    expected_root: before.root.clone(),
                    expected_branch: before.current.clone(),
                    expected_head: before.head.clone(),
                    branch: branch.into(),
                    create,
                })
        }

        fn branches(&self, root: &Path) -> Branches {
            WorktreeGit::new(root).unwrap().branches().unwrap()
        }
    }

    #[test]
    fn creates_and_switches_back_in_one_worktree_while_protecting_the_other() {
        let fixture = Fixture::new();
        let before = fixture.branches(&fixture.orchid);
        let sibling = fixture.branches(&fixture.citrus);
        assert!(before
            .branches
            .iter()
            .any(|branch| branch.name == "citrus" && branch.checked_out_elsewhere));
        assert_eq!(
            fixture.change(&before, "citrus", false),
            Err(BUSY_BRANCH.into())
        );
        assert_eq!(fixture.branches(&fixture.orchid).current, before.current);
        fixture.change(&before, "qa/refs-review", true).unwrap();
        let created = fixture.branches(&fixture.orchid);
        assert_eq!(created.current.as_deref(), Some("qa/refs-review"));
        assert_eq!(created.head, before.head);
        assert_eq!(fixture.change(&before, "orchid", false), Err(STALE.into()));
        fixture.change(&created, "orchid", false).unwrap();
        let after = fixture.branches(&fixture.orchid);
        assert_eq!(after.current, before.current);
        assert_eq!(after.head, before.head);
        assert!(after
            .branches
            .iter()
            .any(|branch| branch.name == "qa/refs-review"));
        let untouched = fixture.branches(&fixture.citrus);
        assert_eq!(untouched.current, sibling.current);
        assert_eq!(untouched.head, sibling.head);
        assert_eq!(
            fs::read_to_string(fixture.citrus.join("index.html")).unwrap(),
            "Citrus\n"
        );
    }

    #[test]
    fn switches_without_overwriting_local_files_and_rejects_non_worktree_root() {
        let fixture = Fixture::new();
        git(&fixture.orchid, &["branch", "qa/switch-target"]);
        git(&fixture.orchid, &["branch", "qa/conflicting", "citrus"]);
        let before = fixture.branches(&fixture.orchid);
        let path = fixture.orchid.join("index.html");
        fs::write(&path, "Staged content\n").unwrap();
        git(&fixture.orchid, &["add", "index.html"]);
        fs::write(&path, "Unstaged content\n").unwrap();
        let untracked = fixture.orchid.join("notes.txt");
        fs::write(&untracked, "Local notes\n").unwrap();
        assert_eq!(fixture.change(&before, "qa/dirty", true), Err(DIRTY.into()));
        fixture.change(&before, "qa/switch-target", false).unwrap();
        let switched = fixture.branches(&fixture.orchid);
        assert_eq!(switched.current.as_deref(), Some("qa/switch-target"));
        assert_eq!(switched.head, before.head);
        assert!(fixture.change(&switched, "qa/conflicting", false).is_err());
        let after_conflict = fixture.branches(&fixture.orchid);
        assert_eq!(after_conflict.current, switched.current);
        assert_eq!(after_conflict.head, switched.head);
        fixture.change(&after_conflict, "orchid", false).unwrap();
        let after = fixture.branches(&fixture.orchid);
        assert_eq!(after.current, before.current);
        assert!(!after
            .branches
            .iter()
            .any(|branch| branch.name == "qa/dirty"));
        assert_eq!(fs::read_to_string(path).unwrap(), "Unstaged content\n");
        assert_eq!(fs::read_to_string(untracked).unwrap(), "Local notes\n");
        let index = WorktreeGit::new(&fixture.orchid)
            .unwrap()
            .read(&["show", ":index.html"], "Read fixture index")
            .unwrap();
        assert_eq!(index, "Staged content\n");
        let plain = fixture.temporary.path().join("Plain");
        fs::create_dir(&plain).unwrap();
        assert!(verified_worktree(&plain).is_err());
    }

    #[test]
    fn refuses_filter_execution_and_invalid_branch_names() {
        let fixture = Fixture::new();
        let before = fixture.branches(&fixture.orchid);
        for name in ["--force", "@{-1}", "bad name", "../escape"] {
            assert_eq!(
                fixture.change(&before, name, true),
                Err("Enter a valid local branch name.".into())
            );
        }
        git(
            &fixture.orchid,
            &["config", "filter.synthetic.required", "true"],
        );
        assert!(fixture
            .change(&before, "qa/refused", true)
            .unwrap_err()
            .contains("Git file filters"));
        assert_eq!(fixture.branches(&fixture.orchid).current, before.current);
    }
}
