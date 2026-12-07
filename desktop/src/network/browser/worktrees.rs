//! Associate canvas browser sessions with servers running in user-selected local Git worktrees.

#[cfg(target_os = "macos")]
mod listener;
#[cfg(target_os = "macos")]
mod managed;
#[cfg(target_os = "macos")]
pub(crate) mod writeback;

use std::{
    collections::HashMap,
    env, fs,
    io::{self, Read},
    net::Ipv4Addr,
    path::{Path, PathBuf},
    process::{Child, Command, ExitStatus, Stdio},
    sync::{Arc, Mutex, MutexGuard},
    thread,
    time::{Duration, Instant},
};
use url::{Host, Url};

#[cfg(target_os = "macos")]
pub(crate) mod refs;

const PROBE_TIMEOUT: Duration = Duration::from_secs(3);
const MAX_PROBE_OUTPUT_BYTES: u64 = 16 * 1024;
const INVALID_WORKTREE: &str = "Select the root of an existing Git worktree.";
#[cfg(target_os = "macos")]
const CONNECT_TIMEOUT: Duration = Duration::from_millis(300);

/// The editor must authorize the worktree through a native folder selection or an already
/// approved selection. A path supplied by a document or preview is not that authorization.
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WorktreePreviewInput {
    pub session: String,
    pub worktree_root: PathBuf,
    pub endpoint: String,
    pub script: Option<String>,
}

#[derive(Clone, Debug, Eq, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorktreePreview {
    pub session: String,
    pub worktree_root: PathBuf,
    pub url: String,
    #[serde(skip)]
    port: u16,
}

#[derive(Clone, Default)]
pub struct WorktreePreviews {
    state: Arc<Mutex<PreviewState>>,
}

#[derive(Default)]
struct PreviewState {
    entries: HashMap<String, PreviewEntry>,
    startups: HashMap<String, Arc<()>>,
    #[cfg(target_os = "macos")]
    closed: bool,
}

struct PreviewEntry {
    preview: WorktreePreview,
    #[cfg(target_os = "macos")]
    owned: Option<OwnedPreview>,
    #[cfg(target_os = "macos")]
    review: Option<writeback::PendingReview>,
}

#[cfg(target_os = "macos")]
struct OwnedPreview {
    process: managed::ManagedProcess,
}

pub(super) struct WorktreeStartup {
    previews: WorktreePreviews,
    session: String,
    ticket: Arc<()>,
}

impl WorktreeStartup {
    fn is_current(&self, state: &PreviewState) -> bool {
        state
            .startups
            .get(&self.session)
            .is_some_and(|ticket| Arc::ptr_eq(ticket, &self.ticket))
    }
}

impl Drop for WorktreeStartup {
    fn drop(&mut self) {
        if let Ok(mut state) = self.previews.lock() {
            if self.is_current(&state) {
                state.startups.remove(&self.session);
            }
        }
    }
}

impl PreviewState {
    fn check_available(&self, preview: &WorktreePreview) -> Result<(), String> {
        #[cfg(target_os = "macos")]
        if self.closed {
            return Err("The editor is closing.".into());
        }
        if self.entries.contains_key(&preview.session) {
            return Err("Close this canvas browser before choosing another worktree.".into());
        }
        if self
            .entries
            .values()
            .any(|entry| entry.preview.port == preview.port)
        {
            return Err("Another canvas browser is using that preview port.".into());
        }
        if self
            .entries
            .values()
            .any(|entry| entry.preview.worktree_root == preview.worktree_root)
        {
            return Err("Another canvas browser is attached to that worktree.".into());
        }
        Ok(())
    }
}

impl WorktreePreviews {
    pub(super) fn begin_start(&self, session: &str) -> Result<WorktreeStartup, String> {
        let mut state = self.lock()?;
        #[cfg(target_os = "macos")]
        if state.closed {
            return Err("The editor is closing.".into());
        }
        if state.startups.contains_key(session) || state.entries.contains_key(session) {
            return Err("A worktree preview is already starting or open.".into());
        }
        let ticket = Arc::new(());
        state.startups.insert(session.into(), Arc::clone(&ticket));
        Ok(WorktreeStartup {
            previews: self.clone(),
            session: session.into(),
            ticket,
        })
    }

    /// Performs blocking I/O. Call off the main thread and discard the attachment if the
    /// owning browser session closes before the caller can install it.
    pub(super) fn attach(
        &self,
        input: WorktreePreviewInput,
        editor_dev_url: Option<&Url>,
        startup: Option<WorktreeStartup>,
    ) -> Result<WorktreePreview, String> {
        if input.session.trim().is_empty() {
            return Err("Choose a canvas browser session.".into());
        }
        let (url, port) = local_url(&input.endpoint, editor_dev_url)?;
        let worktree_root = verified_worktree(&input.worktree_root)?;
        let preview = WorktreePreview {
            session: input.session,
            worktree_root,
            url: url.into(),
            port,
        };
        if let Some(script) = input.script {
            #[cfg(target_os = "macos")]
            return self.start(
                preview,
                script,
                startup.ok_or("The worktree preview was canceled.")?,
            );
            #[cfg(not(target_os = "macos"))]
            {
                drop((script, startup));
                return Err("Worktree previews are available on macOS.".into());
            }
        }
        verify_server_worktree(preview.port, &preview.worktree_root)?;
        let mut state = self.lock()?;
        if state
            .entries
            .get(&preview.session)
            .is_some_and(|entry| entry.preview == preview)
        {
            return Ok(preview);
        }
        state.check_available(&preview)?;
        state.entries.insert(
            preview.session.clone(),
            PreviewEntry {
                preview: preview.clone(),
                #[cfg(target_os = "macos")]
                owned: None,
                #[cfg(target_os = "macos")]
                review: None,
            },
        );
        Ok(preview)
    }

    #[cfg(target_os = "macos")]
    fn start(
        &self,
        preview: WorktreePreview,
        script: String,
        startup: WorktreeStartup,
    ) -> Result<WorktreePreview, String> {
        const CANCELED: &str = "The worktree preview was canceled.";
        if !startup.is_current(&*self.lock()?) {
            return Err(CANCELED.into());
        }
        let launch = managed::Launch::prepare(&preview.worktree_root, script, preview.port)?;
        let pid = {
            let mut state = self.lock()?;
            if !startup.is_current(&state) {
                return Err(CANCELED.into());
            }
            state.check_available(&preview)?;
            let process = launch.spawn()?;
            let pid = process.id();
            state.entries.insert(
                preview.session.clone(),
                PreviewEntry {
                    preview: preview.clone(),
                    review: None,
                    owned: Some(OwnedPreview { process }),
                },
            );
            pid
        };
        let ready = managed::wait_for_listener(preview.port, &preview.worktree_root, pid, || {
            self.lock().is_ok_and(|state| startup.is_current(&state))
        });
        let mut state = self.lock()?;
        if !startup.is_current(&state) {
            return Err(CANCELED.into());
        }
        if let Err(error) = ready {
            let failed = state.entries.remove(&preview.session);
            drop(state);
            drop(failed);
            return Err(error);
        }
        Ok(preview)
    }

    pub fn get(&self, session: &str) -> Result<Option<WorktreePreview>, String> {
        Ok(self
            .lock()?
            .entries
            .get(session)
            .map(|entry| entry.preview.clone()))
    }

    /// Revalidate the attached listener before accepting a new main-frame response.
    #[cfg(target_os = "macos")]
    pub(super) fn verify_listener(&self, session: &str) -> Result<(), String> {
        const CLOSED: &str = "The worktree preview is no longer attached.";
        let (preview, process) = {
            let state = self.lock()?;
            let entry = state.entries.get(session).ok_or(CLOSED)?;
            (
                entry.preview.clone(),
                entry.owned.as_ref().map(|owned| owned.process.id()),
            )
        };
        match process {
            Some(process) => {
                listener::verify_managed_worktree(preview.port, &preview.worktree_root, process)?
            }
            None => listener::verify_worktree(preview.port, &preview.worktree_root)?,
        }
        if self.get(session)?.as_ref() != Some(&preview) {
            return Err(CLOSED.into());
        }
        Ok(())
    }

    /// Releases the association and stops any server started by Brutal for this session.
    pub fn detach(&self, session: &str) -> Result<Option<WorktreePreview>, String> {
        let entry = {
            let mut state = self.lock()?;
            state.startups.remove(session);
            state.entries.remove(session)
        };
        Ok(entry.map(|entry| entry.preview))
    }

    #[cfg(target_os = "macos")]
    pub(crate) fn shutdown(&self) {
        let Ok(mut state) = self.lock() else { return };
        state.closed = true;
        state.startups.clear();
        let entries = std::mem::take(&mut state.entries);
        drop(state);
        managed::stop_all(
            entries
                .into_values()
                .filter_map(|entry| entry.owned.map(|owned| owned.process)),
        );
    }

    fn lock(&self) -> Result<MutexGuard<'_, PreviewState>, String> {
        self.state
            .lock()
            .map_err(|_| "Could not read the worktree previews.".into())
    }
}

#[cfg(target_os = "macos")]
fn verify_server_worktree(port: u16, worktree_root: &Path) -> Result<(), String> {
    listener::verify_worktree(port, worktree_root)
}

#[cfg(not(target_os = "macos"))]
fn verify_server_worktree(_port: u16, _worktree_root: &Path) -> Result<(), String> {
    Err("Worktree previews are available on macOS.".into())
}

fn local_url(input: &str, editor_dev_url: Option<&Url>) -> Result<(Url, u16), String> {
    let url = Url::parse(input.trim()).map_err(|_| "Enter a full local preview URL.")?;
    if !matches!(url.scheme(), "http" | "https")
        || url.host() != Some(Host::Ipv4(Ipv4Addr::LOCALHOST))
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err("Use a local HTTP or HTTPS address at 127.0.0.1 without credentials.".into());
    }
    let Some(port) = url.port().filter(|port| *port != 0) else {
        return Err("Enter an explicit preview port other than the protocol's default.".into());
    };
    if editor_dev_url.is_some_and(|editor| editor.port_or_known_default() == Some(port)) {
        return Err("Choose a different port from the editor.".into());
    }
    Ok((url, port))
}

fn verified_worktree(path: &Path) -> Result<PathBuf, String> {
    if !path.is_absolute() {
        return Err("Select the worktree's root folder.".into());
    }
    let root = path
        .canonicalize()
        .map_err(|_| "Could not open the selected worktree folder.")?;
    if !root.is_dir() || !root.join(".git").exists() {
        return Err(INVALID_WORKTREE.into());
    }
    let git = worktree_git_executable(&root)?;
    if git_worktree_root(&root, &git).as_ref() != Some(&root) {
        return Err(INVALID_WORKTREE.into());
    }
    Ok(root)
}

/// Canonical repository root of either a selected folder or a listener's working directory.
fn git_worktree_root(directory: &Path, git: &Path) -> Option<PathBuf> {
    let output =
        probe_output(git_command(git, directory).args(["rev-parse", "--show-toplevel"])).ok()?;
    let reported = std::str::from_utf8(&output)
        .ok()
        .and_then(|path| path.strip_suffix('\n'));
    #[cfg(windows)]
    let reported = reported.map(|path| path.strip_suffix('\r').unwrap_or(path));
    reported.and_then(|path| fs::canonicalize(path).ok())
}

fn worktree_git_executable(root: &Path) -> Result<PathBuf, String> {
    let unavailable =
        "Git is unavailable. Install Git or make it available in your login shell, then try again.";
    let candidates = which::which_all("git").map_err(|_| unavailable)?;
    select_worktree_git(root, candidates, git_candidate_available).ok_or_else(|| unavailable.into())
}

fn select_worktree_git(
    root: &Path,
    candidates: impl Iterator<Item = PathBuf>,
    mut available: impl FnMut(&Path) -> bool,
) -> Option<PathBuf> {
    candidates
        .filter_map(|path| path.canonicalize().ok())
        .filter(|path| !path.starts_with(root))
        .find(|path| available(path))
}

fn git_candidate_available(path: &Path) -> bool {
    if cfg!(target_os = "macos") && path == Path::new("/usr/bin/git") {
        // macOS ships this launcher even without Git. Checking the developer directory
        // avoids opening the install prompt and lets a later PATH entry supply Git.
        return probe_output(Command::new("/usr/bin/xcode-select").arg("--print-path"))
            .ok()
            .and_then(|output| String::from_utf8(output).ok())
            .is_some_and(|directory| {
                Path::new(directory.trim_end_matches(['\r', '\n']))
                    .join("usr/bin/git")
                    .is_file()
            });
    }
    true
}

fn probe_output(command: &mut Command) -> io::Result<Vec<u8>> {
    let mut child = command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()?;
    let status = match wait_for_probe(&mut child) {
        Ok(status) => status,
        Err(error) => {
            let _ = child.kill();
            let _ = child.wait();
            return Err(error);
        }
    };
    if !status.success() {
        return Err(io::Error::other("Process probe exited unsuccessfully."));
    }
    let mut output = Vec::new();
    child
        .stdout
        .take()
        .ok_or_else(|| io::Error::other("Process probe output is missing."))?
        .take(MAX_PROBE_OUTPUT_BYTES + 1)
        .read_to_end(&mut output)?;
    if output.len() as u64 > MAX_PROBE_OUTPUT_BYTES {
        return Err(io::Error::other("Process probe output is too large."));
    }
    Ok(output)
}

fn git_command(git: &Path, root: &Path) -> Command {
    let mut command = Command::new(git);
    for (name, _) in env::vars_os() {
        if name
            .to_string_lossy()
            .to_ascii_uppercase()
            .starts_with("GIT_")
        {
            command.env_remove(name);
        }
    }
    command
        .current_dir(root)
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env(
            "GIT_CONFIG_GLOBAL",
            if cfg!(windows) { "NUL" } else { "/dev/null" },
        )
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_OPTIONAL_LOCKS", "0");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command
}

fn wait_for_probe(child: &mut Child) -> io::Result<ExitStatus> {
    let deadline = Instant::now() + PROBE_TIMEOUT;
    loop {
        if let Some(status) = child.try_wait()? {
            return Ok(status);
        }
        if Instant::now() >= deadline {
            return Err(io::ErrorKind::TimedOut.into());
        }
        thread::sleep(Duration::from_millis(10));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(target_os = "macos")]
    #[test]
    fn closing_during_preflight_cancels_the_old_launch_without_canceling_its_replacement() {
        let previews = WorktreePreviews::default();
        let session = "orchid";
        let canceled = previews.begin_start(session).unwrap();
        assert!(previews.begin_start(session).is_err());
        assert_eq!(previews.detach(session).unwrap(), None);
        let replacement = previews.begin_start(session).unwrap();
        let fixture = tempfile::tempdir().unwrap();
        let preview = WorktreePreview {
            session: session.into(),
            worktree_root: fixture.path().into(),
            url: "http://127.0.0.1:63071/".into(),
            port: 63071,
        };
        assert_eq!(
            previews.start(preview, "dev".into(), canceled),
            Err("The worktree preview was canceled.".into())
        );
        assert!(replacement.is_current(&previews.lock().unwrap()));
        assert_eq!(previews.get(session).unwrap(), None);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn skips_an_unavailable_git_and_never_uses_one_from_the_worktree() {
        let temporary = tempfile::tempdir().unwrap();
        let fixture = temporary.path().canonicalize().unwrap();
        let root = fixture.join("worktree");
        fs::create_dir(&root).unwrap();
        let inside = root.join("git");
        fs::write(&inside, "").unwrap();
        let outside_link = fixture.join("outside-link");
        std::os::unix::fs::symlink(&inside, &outside_link).unwrap();
        let unavailable = fixture.join("unavailable-git");
        fs::write(&unavailable, "").unwrap();
        let installed = worktree_git_executable(&root).unwrap();
        let mut inspected = Vec::new();
        let resolved = select_worktree_git(
            &root,
            [outside_link, unavailable.clone(), installed.clone()].into_iter(),
            |candidate| {
                inspected.push(candidate.to_owned());
                candidate != unavailable
            },
        )
        .unwrap();
        assert_eq!(inspected, [unavailable, installed.clone()]);
        assert_eq!(resolved, installed);
        probe_output(git_command(&resolved, &root).args(["init", "--quiet"])).unwrap();
        assert_eq!(git_worktree_root(&root, &resolved), Some(root));
    }

    #[test]
    fn permits_only_explicit_local_ports_outside_the_editor() {
        let editor = Url::parse("http://localhost:1420").unwrap();
        assert!(local_url("http://127.0.0.1:45451/path?q=1", Some(&editor)).is_ok());
        for rejected in [
            "http://127.0.0.1",
            "http://127.0.0.1:0",
            "http://localhost:45451",
            "http://192.0.2.1:45451",
            "http://127.0.0.1:1420",
            "http://user:secret@127.0.0.1:45451",
            "file:///tmp/preview",
            "tauri://localhost",
        ] {
            assert!(local_url(rejected, Some(&editor)).is_err(), "{rejected}");
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn keeps_two_worktrees_authorized_across_a_recycled_listener_port() {
        use std::net::{TcpListener, TcpStream};

        fn run_git(root: &Path, args: &[&str]) {
            let git = which::which("git").unwrap();
            let result = git_command(&git, root).args(args).status().unwrap();
            assert!(result.success(), "{args:?}");
        }

        struct TestServer {
            process: Child,
            url: String,
        }

        impl Drop for TestServer {
            fn drop(&mut self) {
                let _ = self.process.kill();
                let _ = self.process.wait();
            }
        }

        fn listen(directory: &Path, port: u16) -> TestServer {
            let allocation = TcpListener::bind((Ipv4Addr::LOCALHOST, port)).unwrap();
            let address = allocation.local_addr().unwrap();
            drop(allocation);
            let mut server = TestServer {
                process: Command::new("/usr/bin/nc")
                    .args(["-l", "-k", "127.0.0.1", &address.port().to_string()])
                    .current_dir(directory)
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .spawn()
                    .unwrap(),
                url: format!("http://{address}"),
            };
            let deadline = Instant::now() + PROBE_TIMEOUT;
            while TcpStream::connect_timeout(&address, CONNECT_TIMEOUT).is_err() {
                assert!(server.process.try_wait().unwrap().is_none());
                assert!(Instant::now() < deadline);
                thread::sleep(Duration::from_millis(10));
            }
            server
        }

        let fixture = tempfile::tempdir().unwrap();
        let main = fixture.path().join("main");
        let linked = fixture.path().join("linked checkout");
        fs::create_dir(&main).unwrap();
        run_git(&main, &["init", "--quiet"]);
        run_git(
            &main,
            &[
                "-c",
                "user.name=Preview Test",
                "-c",
                "user.email=preview@example.invalid",
                "-c",
                "commit.gpgsign=false",
                "commit",
                "--quiet",
                "--allow-empty",
                "-m",
                "Fixture",
            ],
        );
        run_git(
            &main,
            &[
                "worktree",
                "add",
                "--quiet",
                "--detach",
                linked.to_str().unwrap(),
            ],
        );
        let plain = fixture.path().join("not a worktree");
        fs::create_dir(&plain).unwrap();
        let nested = linked.join("nested");
        fs::create_dir(&nested).unwrap();
        assert!(verified_worktree(&plain).is_err());
        assert!(verified_worktree(&nested).is_err());

        let previews = WorktreePreviews::default();
        let first_server = listen(&main, 0);
        let mut second_server = listen(&nested, 0);
        let attach = |session: &str, root: &Path, endpoint: &str| {
            previews.attach(
                WorktreePreviewInput {
                    session: session.into(),
                    worktree_root: root.into(),
                    endpoint: endpoint.into(),
                    script: None,
                },
                None,
                None,
            )
        };
        assert!(attach("wrong worktree", &main, &second_server.url)
            .unwrap_err()
            .contains("outside the selected Git worktree"));
        let first = attach("first", &main, &first_server.url).unwrap();
        let second = attach("second", &linked, &second_server.url).unwrap();
        assert_eq!(first.worktree_root, main.canonicalize().unwrap());
        assert_eq!(second.worktree_root, linked.canonicalize().unwrap());
        assert!(attach("wrong port", &linked, &first_server.url).is_err());
        assert!(attach("first", &linked, &second_server.url).is_err());
        assert_eq!(
            attach("second", &linked, &second_server.url).unwrap(),
            second
        );
        assert!(previews.verify_listener("first").is_ok());
        drop(first_server);
        assert!(previews.verify_listener("first").is_err());
        let restarted = listen(&main, first.port);
        assert!(previews.verify_listener("first").is_ok());
        drop(restarted);
        let recycled = listen(&nested, first.port);
        assert_eq!(Url::parse(&recycled.url).unwrap().as_str(), first.url);
        assert!(previews
            .verify_listener("first")
            .unwrap_err()
            .contains("outside the selected Git worktree"));
        assert!(previews.verify_listener("second").is_ok());
        drop(recycled);
        let mut recovered = listen(&main, first.port);
        assert!(previews.verify_listener("first").is_ok());
        assert_eq!(previews.detach("first").unwrap(), Some(first));
        assert!(previews.verify_listener("first").is_err());
        assert!(previews.get("first").unwrap().is_none());
        assert_eq!(previews.get("second").unwrap(), Some(second));
        assert!(recovered.process.try_wait().unwrap().is_none());
        assert!(second_server.process.try_wait().unwrap().is_none());
        assert!(main.join(".git").is_dir());
        assert!(linked.join(".git").is_file());
    }
}
