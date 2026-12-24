//! The programs running now, by their file and their command line: a worktree one of them runs from, or names, is kept.
//! What holds a file or a working folder there without naming it is caught later: Windows refuses the rename of the
//! folder (`safe::take_away`), and the worktree stays as it was.

use std::path::Path;

use crate::worktrees::safe::inside;

/// A running program: where its file is, and the line it was started with.
#[derive(Debug, Clone, Default)]
pub struct Running {
    pub exe: Option<String>,
    pub line: Option<String>,
}

/// Every program running now, read once per sweep.
pub fn now() -> Vec<Running> {
    sys::all()
}

/// A path as it is compared: one kind of slash, any case.
fn plain(text: &str) -> String {
    text.replace('\\', "/").to_lowercase()
}

/// Whether `text` names the folder `path` (`plain`, both), and not one whose name only starts the same.
fn names(text: &str, path: &str) -> bool {
    text.match_indices(path).any(|(at, _)| {
        let after = text[at + path.len()..].chars().next();
        !after.is_some_and(|c| c.is_alphanumeric() || c == '-' || c == '_' || c == '.')
    })
}

/// Whether a program of `running`, or the app itself (`app_exe`), runs from the folder `folder` or names it.
pub fn runs_in(folder: &Path, running: &[Running], app_exe: Option<&Path>) -> bool {
    if app_exe.is_some_and(|exe| inside(&exe.to_string_lossy(), folder)) {
        return true;
    }
    let named = plain(&folder.to_string_lossy());
    let named = named.trim_end_matches('/');
    running.iter().any(|one| {
        one.exe.as_deref().is_some_and(|exe| inside(exe, folder))
            || one
                .line
                .as_deref()
                .is_some_and(|line| names(&plain(line), named))
    })
}

#[cfg(windows)]
mod sys {
    use super::Running;
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::Threading::{
        OpenProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
        QueryFullProcessImageNameW,
    };

    fn exe(pid: u32) -> Option<String> {
        // SAFETY: the handle is closed before returning; the buffer's length is passed and written back.
        unsafe {
            let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if handle.is_null() {
                return None;
            }
            let mut buffer = vec![0u16; 32_768];
            let mut length = buffer.len() as u32;
            let told = QueryFullProcessImageNameW(
                handle,
                PROCESS_NAME_WIN32,
                buffer.as_mut_ptr(),
                &mut length,
            );
            CloseHandle(handle);
            (told != 0).then(|| String::from_utf16_lossy(&buffer[..length as usize]))
        }
    }

    pub fn all() -> Vec<Running> {
        crate::pty::watch::processes()
            .into_iter()
            .filter(|proc| proc.pid != 0)
            .map(|proc| Running {
                exe: exe(proc.pid),
                line: crate::pty::watch::command_line_of(proc.pid),
            })
            .collect()
    }
}

#[cfg(not(windows))]
mod sys {
    use super::Running;

    pub fn all() -> Vec<Running> {
        let Ok(entries) = std::fs::read_dir("/proc") else {
            return Vec::new();
        };
        entries
            .flatten()
            .filter(|entry| entry.file_name().to_string_lossy().parse::<u32>().is_ok())
            .map(|entry| Running {
                exe: std::fs::read_link(entry.path().join("exe"))
                    .ok()
                    .map(|exe| exe.to_string_lossy().into_owned()),
                line: std::fs::read(entry.path().join("cmdline"))
                    .ok()
                    .map(|line| String::from_utf8_lossy(&line).replace('\0', " ")),
            })
            .collect()
    }
}
