use std::{
    collections::BTreeSet,
    ffi::OsStr,
    fs,
    net::{Ipv4Addr, SocketAddrV4, TcpStream},
    os::unix::ffi::OsStrExt,
    path::{Path, PathBuf},
    process::Command,
};

use super::{git_worktree_root, probe_output, worktree_git_executable, CONNECT_TIMEOUT};

const COULD_NOT_VERIFY: &str = "Could not verify which Git worktree owns that preview server.";
const WRONG_WORKTREE: &str =
    "That preview server is running outside the selected Git worktree. Check the folder and port.";
const MAX_LISTENERS: usize = 8;

pub(super) fn verify_worktree(port: u16, root: &Path) -> Result<(), String> {
    let address = SocketAddrV4::new(Ipv4Addr::LOCALHOST, port);
    TcpStream::connect_timeout(&address.into(), CONNECT_TIMEOUT)
        .map_err(|_| "Start the worktree's preview server and try again.")?;
    verify_owners(port, root, None)
}

pub(super) fn verify_managed_worktree(port: u16, root: &Path, process: u32) -> Result<(), String> {
    verify_owners(port, root, Some(process))
}

fn verify_owners(port: u16, root: &Path, process: Option<u32>) -> Result<(), String> {
    let pids = owners_of_port(port)?;
    let git = worktree_git_executable(root)?;
    for pid in &pids {
        if let Some(group) = process {
            let actual = unsafe { libc::getpgid(*pid as libc::pid_t) };
            if actual <= 0 || actual as u32 != group {
                return Err(
                    "The preview port was opened by a different process. Choose another port."
                        .into(),
                );
            }
        }
        let directory = working_directory(*pid)?;
        // Check the Git identity as well as containment. A separate nested repository can also
        // have a valid listening socket within the selected directory.
        if !directory.starts_with(root)
            || git_worktree_root(&directory, &git).as_deref() != Some(root)
        {
            return Err(WRONG_WORKTREE.into());
        }
    }
    if owners_of_port(port)? != pids {
        return Err("The preview server changed while checking it. Try attaching again.".into());
    }
    Ok(())
}

fn owners_of_port(port: u16) -> Result<BTreeSet<u32>, String> {
    let output = probe_output(Command::new("/usr/sbin/lsof").args([
        "-nP",
        "-a",
        &format!("-iTCP:{port}"),
        "-sTCP:LISTEN",
        "-F0pn",
    ]))
    .map_err(|_| COULD_NOT_VERIFY)?;
    let owners = parse_listeners(&output, port);
    if owners.is_empty() || owners.len() > MAX_LISTENERS {
        return Err(COULD_NOT_VERIFY.into());
    }
    Ok(owners)
}

fn parse_listeners(output: &[u8], port: u16) -> BTreeSet<u32> {
    let exact = format!("127.0.0.1:{port}");
    let mapped = format!("[::ffff:127.0.0.1]:{port}");
    let wildcard = format!("*:{port}");
    let mut listeners = BTreeSet::new();
    let mut pid = None;
    for (field, value) in fields(output) {
        match field {
            b'p' => pid = std::str::from_utf8(value).ok().and_then(|v| v.parse().ok()),
            b'n' if [exact.as_bytes(), mapped.as_bytes(), wildcard.as_bytes()].contains(&value) => {
                if let Some(pid) = pid {
                    listeners.insert(pid);
                }
            }
            _ => {}
        }
    }
    listeners
}

fn working_directory(pid: u32) -> Result<PathBuf, String> {
    let output = probe_output(Command::new("/usr/sbin/lsof").args([
        "-nP",
        "-a",
        "-p",
        &pid.to_string(),
        "-d",
        "cwd",
        "-F0n",
    ]))
    .map_err(|_| COULD_NOT_VERIFY)?;
    let cwd = fields(&output)
        .find_map(|(field, path)| (field == b'n').then(|| OsStr::from_bytes(path)))
        .ok_or(COULD_NOT_VERIFY)?;
    fs::canonicalize(cwd).map_err(|_| COULD_NOT_VERIFY.into())
}

fn fields(output: &[u8]) -> impl Iterator<Item = (u8, &[u8])> {
    output.split(|byte| *byte == 0).filter_map(|record| {
        let field = record.strip_prefix(b"\n").unwrap_or(record);
        field.split_first().map(|(id, rest)| (*id, rest))
    })
}
