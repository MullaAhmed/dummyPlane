//! What the engine downloaded onto this PC, and its removal: its programs (`engine_fetch`) and its browser, never the
//! chats. A folder goes only by its place and its name; a link or a junction is neither entered nor removed; one in use
//! stays whole. Standard library alone: the uninstaller runs it as a program of its own (`dummyplane-engine-remove`).

use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::time::Duration;

/// The engine and its browser take a moment to die once the app is closed: tried this many times, this far apart.
const TRIES: u32 = 12;
const BETWEEN: Duration = Duration::from_millis(250);

/// A name `engine_fetch` gives: `<version>-<8 of the checksum>`, with or without `.part`, `.old` or `.download`.
pub fn is_engine_name(name: &str) -> bool {
    let name = [".part", ".old", ".download"]
        .iter()
        .find_map(|end| name.strip_suffix(end))
        .unwrap_or(name);
    name.rsplit_once('-').is_some_and(|(version, sum)| {
        sum.len() == 8
            && sum.bytes().all(|byte| byte.is_ascii_hexdigit())
            && version.starts_with(|first: char| first.is_ascii_digit())
            && version.contains('.')
    })
}

/// A name the engine gives in its browser's folder: a version (`158.0.8127.88`), one being set up (`.install-…`), or a
/// version on its way out (`.old`).
fn is_browser_name(name: &str) -> bool {
    let version = name.strip_suffix(".old").unwrap_or(name);
    name.starts_with(".install-")
        || (version.split('.').count() == 4
            && version
                .split('.')
                .all(|part| !part.is_empty() && part.bytes().all(|byte| byte.is_ascii_digit())))
}

/// Whether these are the app's two folders, as the uninstaller names them: `identity` one of the app's, each folder
/// named by it.
#[allow(dead_code)] // The uninstaller's program alone calls it.
pub fn are_the_apps(identity: &str, local: &Path, data: &Path) -> bool {
    identity.starts_with("dev.dummyplane.")
        && [local, data]
            .iter()
            .all(|folder| folder.is_absolute() && folder.file_name() == Some(identity.as_ref()))
}

/// Removes what was downloaded. `local` is the app's local data folder, `data` its data folder. Answers what is still
/// there because it could not go: nothing when all is gone.
pub fn remove_downloads(local: &Path, data: &Path) -> Vec<PathBuf> {
    let mut left = Vec::new();
    clear(&local.join("engine-programs"), is_engine_name, &mut left);
    // The browser stands beside the chats: only its own folder, and only if every step to it is a real one.
    let mut browsers = data.to_path_buf();
    for step in ["engine", "home", "tools", "chrome-headless-shell"] {
        browsers.push(step);
        if !is_folder(&browsers) {
            return left;
        }
    }
    for platform in entries(&browsers) {
        clear(&platform, is_browser_name, &mut left);
    }
    let _ = fs::remove_dir(&browsers);
    left
}

/// Whether anything of the engine is here for `remove_downloads` to take: a program of its, whole or not, or a browser.
#[allow(dead_code)] // The app's command alone asks.
pub fn has_downloads(local: &Path, data: &Path) -> bool {
    let holds = |folder: &Path, ours: fn(&str) -> bool| {
        is_folder(folder)
            && entries(folder).iter().any(|path| {
                path.file_name()
                    .and_then(|name| name.to_str())
                    .is_some_and(ours)
                    && fs::symlink_metadata(path).is_ok_and(|found| !found.file_type().is_symlink())
            })
    };
    if holds(&local.join("engine-programs"), is_engine_name) {
        return true;
    }
    let mut browsers = data.to_path_buf();
    for step in ["engine", "home", "tools", "chrome-headless-shell"] {
        browsers.push(step);
        if !is_folder(&browsers) {
            return false;
        }
    }
    entries(&browsers)
        .iter()
        .any(|platform| holds(platform, is_browser_name))
}

/// A folder that is really there: not a link, not a junction.
fn is_folder(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|found| found.is_dir())
}

fn entries(folder: &Path) -> Vec<PathBuf> {
    fs::read_dir(folder)
        .map(|found| found.flatten().map(|entry| entry.path()).collect())
        .unwrap_or_default()
}

/// Removes what of `folder` has a name of ours, then the folder itself when nothing is left in it.
fn clear(folder: &Path, ours: fn(&str) -> bool, left: &mut Vec<PathBuf>) {
    if !is_folder(folder) {
        return;
    }
    for path in entries(folder) {
        let named = path
            .file_name()
            .and_then(|name| name.to_str())
            .is_some_and(ours);
        let Ok(found) = fs::symlink_metadata(&path) else {
            continue;
        };
        if named && !found.file_type().is_symlink() && !gone(&path, found.is_dir()) {
            left.push(path);
        }
    }
    let _ = fs::remove_dir(folder);
}

/// Removes one; false when it stays. A folder goes only when nothing under it runs or is held, and is renamed first, so
/// that a removal cut short is never taken for a whole one. `remove_dir_all` removes a link inside and never enters it.
pub fn gone(path: &Path, folder: bool) -> bool {
    if !folder {
        return tried(|| fs::remove_file(path));
    }
    let Some(name) = path.file_name().and_then(|name| name.to_str()) else {
        return false;
    };
    let away = path.with_file_name(format!("{}.old", name.trim_end_matches(".old")));
    if !tried(|| free(path)) {
        return false;
    }
    if path != away {
        // What a removal cut short left under that name.
        if is_folder(&away) {
            let _ = fs::remove_dir_all(&away);
        }
        if !tried(|| fs::rename(path, &away)) {
            return false;
        }
    }
    tried(|| fs::remove_dir_all(&away))
}

/// Refused while a program under `folder` runs, or a file is held against writing: Windows lets such a folder be renamed
/// and everything but the running programs deleted, from under whoever runs them.
#[cfg(windows)]
fn free(folder: &Path) -> io::Result<()> {
    for path in entries(folder) {
        let found = fs::symlink_metadata(&path)?;
        if found.file_type().is_symlink() {
            continue;
        }
        if found.is_dir() {
            free(&path)?;
        // Asked for writing, and nothing written. A file that is only read-only is refused otherwise.
        } else if let Err(err) = fs::OpenOptions::new().write(true).open(&path)
            && matches!(err.raw_os_error(), Some(32 | 33 | 1224))
        {
            return Err(err);
        }
    }
    Ok(())
}

/// Elsewhere a running program's files can go, and it runs on.
#[cfg(not(windows))]
fn free(_: &Path) -> io::Result<()> {
    Ok(())
}

/// Done, or gone already.
fn tried(mut work: impl FnMut() -> io::Result<()>) -> bool {
    for left in (0..TRIES).rev() {
        match work() {
            Ok(()) => return true,
            Err(err) if err.kind() == io::ErrorKind::NotFound => return true,
            Err(_) if left > 0 => std::thread::sleep(BETWEEN),
            Err(_) => {}
        }
    }
    false
}

// Named: the uninstaller's program takes this file by its path, and would look beside it for them.
#[cfg(test)]
#[path = "engine_remove/tests.rs"]
mod tests;
