use std::{
    env, fs,
    io::Read,
    mem::MaybeUninit,
    net::{Ipv4Addr, SocketAddrV4, TcpListener, TcpStream},
    os::unix::process::CommandExt,
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    thread,
    time::{Duration, Instant},
};

use super::{listener, CONNECT_TIMEOUT};

const STARTUP_TIMEOUT: Duration = Duration::from_secs(12);
const STOP_GRACE: Duration = Duration::from_millis(150);
const MAX_MANIFEST_BYTES: u64 = 1024 * 1024;
const LOOPBACK: &str = "127.0.0.1";

pub(super) struct Launch {
    npm: PathBuf,
    root: PathBuf,
    script: String,
    port: u16,
}

impl Launch {
    pub(super) fn prepare(root: &Path, script: String, port: u16) -> Result<Self, String> {
        if script.is_empty()
            || script.len() > 80
            || script.starts_with('-')
            || !script.bytes().all(|byte| {
                byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b':' | b'.')
            })
        {
            return Err("Enter the name of an npm script from package.json.".into());
        }
        let manifest = read_manifest(root)?;
        if !manifest["scripts"][&script]
            .as_str()
            .is_some_and(|s| !s.trim().is_empty())
        {
            return Err(format!(
                "The selected worktree has no npm script named {script}."
            ));
        }
        let npm = which::which("npm")
            .ok()
            .and_then(|path| path.canonicalize().ok())
            .filter(|path| !path.starts_with(root))
            .ok_or("Could not find npm outside the selected worktree.")?;
        Ok(Self {
            npm,
            root: root.into(),
            script,
            port,
        })
    }

    pub(super) fn spawn(self) -> Result<ManagedProcess, String> {
        let address = SocketAddrV4::new(Ipv4Addr::LOCALHOST, self.port);
        TcpListener::bind(address).map_err(|_| {
            "That preview port is already in use. Choose another port or attach the running server."
        })?;
        let mut command = Command::new(self.npm);
        command
            .args(["run", &self.script])
            .current_dir(self.root)
            .env_clear()
            .env("HOST", LOOPBACK)
            .env("HOSTNAME", LOOPBACK)
            .env("PORT", self.port.to_string())
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .process_group(0);
        for key in ["PATH", "HOME", "TMPDIR", "LANG", "LC_ALL", "LC_CTYPE"] {
            if let Some(value) = env::var_os(key) {
                command.env(key, value);
            }
        }
        command
            .spawn()
            .map(|child| ManagedProcess {
                child,
                stopped: false,
            })
            .map_err(|_| "Could not start npm in the selected worktree.".into())
    }
}

fn read_manifest(root: &Path) -> Result<serde_json::Value, String> {
    let path = root
        .join("package.json")
        .canonicalize()
        .map_err(|_| "Choose a worktree with a package.json at its root.")?;
    if !path.starts_with(root) || !path.is_file() {
        return Err("Choose a worktree with a package.json at its root.".into());
    }
    let mut bytes = Vec::new();
    fs::File::open(path)
        .and_then(|file| file.take(MAX_MANIFEST_BYTES + 1).read_to_end(&mut bytes))
        .map_err(|_| "Could not read the worktree's package.json.")?;
    if bytes.len() as u64 > MAX_MANIFEST_BYTES {
        return Err("The worktree's package.json is too large.".into());
    }
    serde_json::from_slice(&bytes).map_err(|_| "The worktree's package.json is invalid.".into())
}

pub(super) struct ManagedProcess {
    child: Child,
    stopped: bool,
}

impl ManagedProcess {
    pub(super) fn id(&self) -> u32 {
        self.child.id()
    }
    fn signal(&self, signal: libc::c_int) {
        // The unreaped child holds its PID until both signals have been sent to its group.
        // Only this command creates the group, with the child's PID as its identity.
        let Ok(group) = libc::pid_t::try_from(self.id()) else {
            return;
        };
        if group <= 0 {
            return;
        }
        unsafe {
            libc::killpg(group, signal);
        }
    }

    fn finish(&mut self) {
        self.signal(libc::SIGKILL);
        let _ = self.child.wait();
        self.stopped = true;
    }
}

impl Drop for ManagedProcess {
    fn drop(&mut self) {
        if !self.stopped {
            self.signal(libc::SIGTERM);
            thread::sleep(STOP_GRACE);
            self.finish();
        }
    }
}

pub(super) fn stop_all(processes: impl Iterator<Item = ManagedProcess>) {
    let mut processes: Vec<_> = processes.collect();
    if processes.is_empty() {
        return;
    }
    for process in &processes {
        process.signal(libc::SIGTERM);
    }
    thread::sleep(STOP_GRACE);
    for process in &mut processes {
        process.finish();
    }
}

fn exited(pid: u32) -> bool {
    let mut info = MaybeUninit::<libc::siginfo_t>::zeroed();
    // WNOWAIT keeps the PID reserved until the owning Child signals the group and reaps it.
    unsafe {
        let status = libc::waitid(
            libc::P_PID,
            pid,
            info.as_mut_ptr(),
            libc::WEXITED | libc::WNOHANG | libc::WNOWAIT,
        );
        status == 0 && info.assume_init().si_pid() != 0
    }
}

pub(super) fn wait_for_listener(
    port: u16,
    root: &Path,
    process: u32,
    is_current: impl Fn() -> bool,
) -> Result<(), String> {
    let address = SocketAddrV4::new(Ipv4Addr::LOCALHOST, port);
    let deadline = Instant::now() + STARTUP_TIMEOUT;
    loop {
        if !is_current() {
            return Err("The worktree preview was canceled.".into());
        }
        if exited(process) {
            return Err("The npm script exited before opening the preview. Check that the project dependencies are installed and the script starts a server.".into());
        }
        if TcpStream::connect_timeout(&address.into(), CONNECT_TIMEOUT).is_ok() {
            return listener::verify_managed_worktree(port, root, process);
        }
        if Instant::now() >= deadline {
            return Err("The npm script did not open the preview port. Check that it listens on 127.0.0.1 and uses the selected port.".into());
        }
        thread::sleep(Duration::from_millis(75));
    }
}
