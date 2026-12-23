//! Before Full auto lets a recursive delete outside the agent's folder go on: whether the tree holds a link that leads
//! out of it. A tool that follows links (Windows PowerShell's `Remove-Item -Recurse` goes through a junction) would empty
//! the folder behind it too. Links that stay inside the tree (pnpm's) are fine. A path that itself goes through a link
//! is refused too: what is removed is then not where the path says.
//!
//! Read with a few threads, within a time budget the hook's own timeout leaves room for; a tree too large to be read in
//! time is refused, and the agent told to delete it in parts.

use std::collections::VecDeque;
use std::io::ErrorKind;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Mutex, PoisonError};
use std::time::{Duration, Instant};

/// How long a tree is read at most: the hook waits 10 s, the command's own reading takes up to 0.9 s.
pub const BUDGET: Duration = Duration::from_secs(6);
/// The most entries read in one tree.
pub const MOST_ENTRIES: usize = 3_000_000;
const THREADS: usize = 4;

/// Why a tree is not let through.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Stop {
    /// The path itself goes through a link: `real` is where it leads.
    Through { real: String },
    /// A link inside the tree leads out of it.
    LinkOut { link: String, to: String },
    /// A link, or a folder, that could not be read.
    Unreadable { path: String },
    /// Not read to its end within the budget.
    Unfinished,
}

/// A path as text, with `/`, without Windows' `\\?\` prefix.
pub fn plain(path: &Path) -> String {
    let text = path.to_string_lossy().replace('\\', "/");
    if let Some(rest) = text.strip_prefix("//?/UNC/") {
        return format!("//{rest}");
    }
    let text = text
        .strip_prefix("//?/")
        .or_else(|| text.strip_prefix("/??/"))
        .unwrap_or(&text)
        .to_string();
    text.trim_end_matches('/').to_string()
}

fn key(text: &str) -> String {
    if cfg!(windows) {
        text.to_lowercase()
    } else {
        text.to_string()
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
fn within(path: &str, root: &str) -> bool {
    let (path, root) = (key(path), key(root));
    path == root
        || path
            .strip_prefix(&root)
            .is_some_and(|rest| rest.starts_with('/'))
}

/// Where a link leads, as an absolute plain path.
fn target_of(link: &Path) -> Option<String> {
    let to = std::fs::read_link(link).ok()?;
    let to = PathBuf::from(plain(&to));
    let to = if to.is_absolute() || to.has_root() {
        to
    } else {
        link.parent()?.join(to)
    };
    Some(plain(&lexical(&to)))
}

/// Checks the tree `root` (`glob`: what a wildcard matches under it, so the whole folder before the wildcard).
pub fn check(root: &Path, glob: bool) -> Result<(), Stop> {
    check_within(root, glob, Instant::now() + BUDGET, MOST_ENTRIES)
}

/// `check`, with its deadline and its most entries.
pub fn check_within(root: &Path, glob: bool, deadline: Instant, most: usize) -> Result<(), Stop> {
    let root = if glob {
        before_glob(root)
    } else {
        root.to_path_buf()
    };
    let shown = plain(&root);
    let meta = match std::fs::symlink_metadata(&root) {
        Ok(meta) => meta,
        // Nothing there: nothing to lose.
        Err(err) if matches!(err.kind(), ErrorKind::NotFound | ErrorKind::NotADirectory) => {
            return Ok(());
        }
        Err(_) => return Err(Stop::Unreadable { path: shown }),
    };
    if meta.file_type().is_symlink() {
        let real = target_of(&root).unwrap_or_else(|| "a place dummyPlane could not read".into());
        return Err(Stop::Through { real });
    }
    // A link on the way to it: the real place differs from the one written.
    match std::fs::canonicalize(&root) {
        Ok(real) if key(&plain(&real)) != key(&plain(&lexical(&root))) => {
            return Err(Stop::Through { real: plain(&real) });
        }
        Ok(_) => {}
        Err(_) => return Err(Stop::Unreadable { path: shown }),
    }
    if !meta.is_dir() {
        return Ok(());
    }
    walk(&root, &shown, deadline, most)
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
    seen: AtomicUsize,
    stop: AtomicBool,
    found: Mutex<Option<Stop>>,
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
                let link = entry.path();
                match target_of(&link) {
                    Some(to) if within(&to, self.root) => {}
                    Some(to) => {
                        return self.halt(Stop::LinkOut {
                            link: plain(&link),
                            to,
                        });
                    }
                    None => return self.halt(Stop::Unreadable { path: plain(&link) }),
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

fn walk(root: &Path, shown: &str, deadline: Instant, most: usize) -> Result<(), Stop> {
    let walk = Walk {
        queue: Mutex::new(VecDeque::from([root.to_path_buf()])),
        pending: AtomicUsize::new(1),
        seen: AtomicUsize::new(0),
        stop: AtomicBool::new(false),
        found: Mutex::new(None),
        root: shown,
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

/// What the agent is told when a tree is not let through.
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
        Stop::Unreadable { path } => format!(
            "{start} {path} could not be read. Do not retry it as it is: delete what you can read, in parts."
        ),
        Stop::Unfinished => format!(
            "{start} it is too large to be checked in time. Do not retry it as it is: delete it in parts, a few folders at a time."
        ),
    }
}
