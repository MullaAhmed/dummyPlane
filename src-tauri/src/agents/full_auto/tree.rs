//! Before Full auto lets a recursive delete outside the agent's folder go on: whether what it removes is known to be
//! harmless. Refused unless it is:
//!
//! - the target is resolved by the system, through an opened handle (its final path: the volume and the file it is), not
//!   by how it is spelled, and it is a path on a lettered drive (`X:/...`); anything else (a share, a volume with no
//!   letter, what cannot be opened) cannot be judged and is refused;
//! - that real place is where the path says (no link on the way);
//! - it neither is nor holds a folder that must stay (`Keep`: the agent's own folder, the home folder, every project
//!   dummyPlane knows and its worktrees, dummyPlane's own data for every identity of the app), and it is not inside
//!   dummyPlane's own data;
//! - no link in its tree leads out of it, each link resolved by the system as well; one that cannot be resolved counts
//!   as leading out. A tool that follows links (Windows PowerShell's `Remove-Item -Recurse` goes through a junction)
//!   would empty the folder behind it too. Links that stay inside the tree (pnpm's) are fine.
//!
//! Read with a few threads, within one time budget for the whole call that the hook's own timeout leaves room for; a
//! tree too large to be read in time is refused, and the agent told to delete it in parts.

use std::collections::VecDeque;
use std::io::ErrorKind;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Mutex, PoisonError};
use std::time::{Duration, Instant};

/// How long the targets of one call are read at most: the hook waits 10 s, the command's own reading takes up to 0.9 s.
pub const BUDGET: Duration = Duration::from_secs(6);
/// The most entries read for one call.
pub const MOST_ENTRIES: usize = 3_000_000;
const THREADS: usize = 4;

/// Why a target is not let through.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Stop {
    /// The path itself goes through a link: `real` is where it leads.
    Through { real: String },
    /// A link inside the tree leads out of it, or where it leads cannot be resolved.
    LinkOut { link: String, to: String },
    /// It is, or holds, a folder that must stay; or it is inside dummyPlane's own data.
    Holds { folder: String },
    /// The system could not say where it really is, or it is no path on a lettered drive.
    Unresolved { path: String },
    /// A folder that could not be read.
    Unreadable { path: String },
    /// Not read to its end within the budget.
    Unfinished,
}

/// The folders a target must neither be nor hold (`keep`), and those it must not be inside (`data`).
#[derive(Debug, Default, Clone)]
pub struct Keep {
    pub keep: Vec<String>,
    pub data: Vec<String>,
}

/// A path as text, with `/`, without Windows' `\\?\` prefix (`\\?\UNC\` becomes `//`). `\\?\Volume{...}` stays as it is
/// spelled: it is no lettered path, and is never taken for one.
pub fn plain(path: &Path) -> String {
    let text = path.to_string_lossy().replace('\\', "/");
    if let Some(rest) = text.strip_prefix("//?/UNC/") {
        return format!("//{rest}");
    }
    let drive = |rest: &str| {
        let bytes = rest.as_bytes();
        bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':'
    };
    let text = match text
        .strip_prefix("//?/")
        .or_else(|| text.strip_prefix("/??/"))
    {
        Some(rest) if drive(rest) => rest.to_string(),
        _ => text,
    };
    let trimmed = text.trim_end_matches('/');
    // A drive's root keeps its slash.
    if trimmed.len() == 2 && drive(trimmed) {
        format!("{trimmed}/")
    } else {
        trimmed.to_string()
    }
}

fn key(text: &str) -> String {
    let text = text.trim_end_matches('/');
    if cfg!(windows) {
        text.to_lowercase()
    } else {
        text.to_string()
    }
}

/// Whether a plain path is one this check can judge: on a lettered drive on Windows, absolute elsewhere.
fn judged(text: &str) -> bool {
    let bytes = text.as_bytes();
    if cfg!(windows) {
        bytes.len() >= 3 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' && bytes[2] == b'/'
    } else {
        text.starts_with('/')
    }
}

/// `path` without `.` and `..`, as written (no disk).
fn lexical(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for part in path.components() {
        match part {
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            other => out.push(other.as_os_str()),
        }
    }
    out
}

/// Whether `path` is `root` or below it.
pub fn within(path: &str, root: &str) -> bool {
    let (path, root) = (key(path), key(root));
    path == root
        || path
            .strip_prefix(&root)
            .is_some_and(|rest| rest.starts_with('/'))
        || (root.ends_with(':') && path.starts_with(&format!("{root}/")))
}

/// Where a path really is, by the system (an opened handle's final path), as plain text; none where it cannot say.
fn real(path: &Path) -> Option<String> {
    std::fs::canonicalize(path).ok().map(|real| plain(&real))
}

/// The real place of a path that may not exist: its nearest existing folder's, with the rest of the path after it.
fn real_or_parent(path: &Path) -> Option<String> {
    let mut rest = Vec::new();
    let mut at = path.to_path_buf();
    loop {
        match std::fs::symlink_metadata(&at) {
            Ok(_) => {
                let mut out = real(&at)?;
                for part in rest.iter().rev() {
                    out = format!("{}/{}", out.trim_end_matches('/'), part);
                }
                return Some(out);
            }
            Err(_) => {
                let name = at.file_name()?.to_string_lossy().to_string();
                rest.push(name);
                at = at.parent()?.to_path_buf();
            }
        }
    }
}

/// What must stay, as the system resolves each one that exists.
fn resolved(folders: &[String]) -> Vec<String> {
    folders
        .iter()
        .filter(|folder| !folder.trim().is_empty())
        .map(|folder| real(Path::new(folder)).unwrap_or_else(|| plain(Path::new(folder))))
        .collect()
}

/// Checks the targets of one call (each with whether a wildcard ends it), within one budget.
pub fn check_all(targets: &[(String, bool)], keep: &Keep) -> Result<(), (String, Stop)> {
    let deadline = Instant::now() + BUDGET;
    let seen = AtomicUsize::new(0);
    let (stay, data) = (resolved(&keep.keep), resolved(&keep.data));
    for (path, glob) in targets {
        check_one(
            Path::new(path),
            *glob,
            &stay,
            &data,
            deadline,
            MOST_ENTRIES,
            &seen,
        )
        .map_err(|stop| (path.clone(), stop))?;
    }
    Ok(())
}

/// Checks one tree `root` (`glob`: what a wildcard matches under it, so the whole folder before the wildcard).
#[cfg(test)]
pub fn check(root: &Path, glob: bool, keep: &Keep) -> Result<(), Stop> {
    check_within(root, glob, keep, Instant::now() + BUDGET, MOST_ENTRIES)
}

/// `check`, with its deadline and its most entries.
#[cfg(test)]
pub fn check_within(
    root: &Path,
    glob: bool,
    keep: &Keep,
    deadline: Instant,
    most: usize,
) -> Result<(), Stop> {
    let seen = AtomicUsize::new(0);
    check_one(
        root,
        glob,
        &resolved(&keep.keep),
        &resolved(&keep.data),
        deadline,
        most,
        &seen,
    )
}

fn check_one(
    root: &Path,
    glob: bool,
    stay: &[String],
    data: &[String],
    deadline: Instant,
    most: usize,
    seen: &AtomicUsize,
) -> Result<(), Stop> {
    let root = if glob {
        before_glob(root)
    } else {
        root.to_path_buf()
    };
    let shown = plain(&root);
    // Where it really is, existing or not: what it would hold, or where it would be, is judged there.
    let Some(place) = real_or_parent(&root) else {
        return Err(Stop::Unresolved { path: shown });
    };
    if !judged(&place) {
        return Err(Stop::Unresolved { path: shown });
    }
    for folder in stay {
        if within(folder, &place) {
            return Err(Stop::Holds {
                folder: folder.clone(),
            });
        }
    }
    for folder in data {
        if within(folder, &place) || within(&place, folder) {
            return Err(Stop::Holds {
                folder: folder.clone(),
            });
        }
    }
    let meta = match std::fs::symlink_metadata(&root) {
        Ok(meta) => meta,
        // Nothing there: nothing to lose.
        Err(err) if matches!(err.kind(), ErrorKind::NotFound | ErrorKind::NotADirectory) => {
            return Ok(());
        }
        Err(_) => return Err(Stop::Unreadable { path: shown }),
    };
    if meta.file_type().is_symlink() {
        return Err(Stop::Through { real: place });
    }
    // A link on the way to it: the real place differs from the one written.
    if key(&place) != key(&plain(&lexical(&root))) {
        return Err(Stop::Through { real: place });
    }
    if !meta.is_dir() {
        return Ok(());
    }
    walk(&root, &place, deadline, most, seen)
}

/// The folder a wildcard's matches stand in: the path up to the first part with a wildcard.
fn before_glob(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for part in path.components() {
        let text = part.as_os_str().to_string_lossy();
        if text.contains(['*', '?', '[', '{']) {
            break;
        }
        out.push(part.as_os_str());
    }
    out
}

struct Walk<'a> {
    queue: Mutex<VecDeque<PathBuf>>,
    /// Folders queued or being read.
    pending: AtomicUsize,
    seen: &'a AtomicUsize,
    stop: AtomicBool,
    found: Mutex<Option<Stop>>,
    /// The tree's real place.
    root: &'a str,
    deadline: Instant,
    most: usize,
}

impl Walk<'_> {
    fn halt(&self, why: Stop) {
        let mut found = self.found.lock().unwrap_or_else(PoisonError::into_inner);
        found.get_or_insert(why);
        self.stop.store(true, Ordering::SeqCst);
    }

    fn next(&self) -> Option<PathBuf> {
        loop {
            if self.stop.load(Ordering::SeqCst) {
                return None;
            }
            if let Some(dir) = self
                .queue
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .pop_front()
            {
                return Some(dir);
            }
            if self.pending.load(Ordering::SeqCst) == 0 {
                return None;
            }
            std::thread::sleep(Duration::from_micros(200));
        }
    }

    fn read(&self, dir: &Path) {
        let entries = match std::fs::read_dir(dir) {
            Ok(entries) => entries,
            // Gone since it was listed: nothing left to lose there.
            Err(err) if err.kind() == ErrorKind::NotFound => return,
            Err(_) => return self.halt(Stop::Unreadable { path: plain(dir) }),
        };
        let mut found = Vec::new();
        for entry in entries {
            let Ok(entry) = entry else {
                return self.halt(Stop::Unreadable { path: plain(dir) });
            };
            let seen = self.seen.fetch_add(1, Ordering::Relaxed) + 1;
            if seen.is_multiple_of(256) && (Instant::now() >= self.deadline || seen >= self.most) {
                return self.halt(Stop::Unfinished);
            }
            let Ok(kind) = entry.file_type() else {
                return self.halt(Stop::Unreadable {
                    path: plain(&entry.path()),
                });
            };
            if kind.is_symlink() {
                // Where it leads, by the system: never by how its target is spelled.
                let link = entry.path();
                match real(&link) {
                    Some(to) if judged(&to) && within(&to, self.root) => {}
                    Some(to) => {
                        return self.halt(Stop::LinkOut {
                            link: plain(&link),
                            to,
                        });
                    }
                    None => {
                        return self.halt(Stop::LinkOut {
                            link: plain(&link),
                            to: "a place the system cannot resolve".into(),
                        });
                    }
                }
            } else if kind.is_dir() {
                found.push(entry.path());
            }
        }
        if !found.is_empty() {
            self.pending.fetch_add(found.len(), Ordering::SeqCst);
            self.queue
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .extend(found);
        }
    }
}

fn walk(
    root: &Path,
    real_root: &str,
    deadline: Instant,
    most: usize,
    seen: &AtomicUsize,
) -> Result<(), Stop> {
    let walk = Walk {
        queue: Mutex::new(VecDeque::from([root.to_path_buf()])),
        pending: AtomicUsize::new(1),
        seen,
        stop: AtomicBool::new(false),
        found: Mutex::new(None),
        root: real_root,
        deadline,
        most,
    };
    std::thread::scope(|scope| {
        for _ in 0..THREADS {
            scope.spawn(|| {
                while let Some(dir) = walk.next() {
                    walk.read(&dir);
                    walk.pending.fetch_sub(1, Ordering::SeqCst);
                }
            });
        }
    });
    match walk
        .found
        .into_inner()
        .unwrap_or_else(PoisonError::into_inner)
    {
        Some(stop) => Err(stop),
        None => Ok(()),
    }
}

/// What the agent is told when a target is not let through.
pub fn refusal(target: &str, stop: &Stop) -> String {
    let start = format!(
        "In dummyPlane, this recursive delete was stopped: Full auto lets a delete outside your folder through only once it has checked {target}, and"
    );
    match stop {
        Stop::Through { real } => format!(
            "{start} that path goes through a link to {real}: what would be removed is not where the path says. Do not retry it: if the folder really is yours to delete, delete it by its real path."
        ),
        Stop::LinkOut { link, to } => format!(
            "{start} {link} inside it is a link to {to}, outside what is deleted: a tool that follows it would empty that folder too. Do not retry it as it is: remove that link first, by its own path and without a trailing slash, then delete the folder."
        ),
        Stop::Holds { folder } => format!(
            "{start} it is, holds or is inside {folder}, which must stay (your own folder, the home folder, a project dummyPlane knows or its worktrees, or dummyPlane's own data). Do not retry it: delete only the folder you mean, below those."
        ),
        Stop::Unresolved { path } => format!(
            "{start} the system cannot say where {path} really is on a lettered drive. Do not retry it as it is: write the path with its drive letter (X:/...)."
        ),
        Stop::Unreadable { path } => format!(
            "{start} {path} could not be read. Do not retry it as it is: delete what you can read, in parts."
        ),
        Stop::Unfinished => format!(
            "{start} it is too large to be checked in time. Do not retry it as it is: delete it in parts, a few folders at a time."
        ),
    }
}
