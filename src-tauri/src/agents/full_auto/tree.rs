//! Before Full auto lets a recursive delete outside the agent's folder go on: whether what it removes is known to be
//! harmless. Refused unless it is:
//!
//! - the target is resolved by the system, through an opened handle (its final path: the volume and the file it is), not
//!   by how it is spelled, and it is a path on a lettered drive (`X:/...`); anything else (a share, a volume with no
//!   letter, what cannot be opened) cannot be judged and is refused;
//! - that real place is where the path says (no link on the way);
//! - it neither is nor holds a folder that must stay (`Keep`: the agent's own folder, a project's worktrees folder), and
//!   it is not inside one that must stay whole (the home folder, but for the system's Temp folder in it; every project
//!   dummyPlane knows; every git worktree that is still one; a folder another agent is at work in; dummyPlane's own data
//!   for every identity of the app; the system's own folders);
//! - it is in a place named as one where a delete may go (`Open`): in the system's temp folder, in a scratch folder of
//!   the agents of a project dummyPlane knows that no other agent at work uses, or in a leftover worktree folder. Every
//!   other place is refused, whether or not anything says it must stay;
//! - no link in its tree leads out of it, each link resolved by the system as well; one that cannot be resolved counts
//!   as leading out. A tool that follows links (Windows PowerShell's `Remove-Item -Recurse` goes through a junction)
//!   would empty the folder behind it too. Links that stay inside the tree (pnpm's) are fine.
//!
//! Read with a few threads, within one time budget for the whole call that the hook's own timeout leaves room for; a
//! tree too large to be read in time is refused, and the agent told to delete it in parts.

use std::cell::RefCell;
use std::collections::{HashMap, VecDeque};
use std::io::ErrorKind;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Mutex, PoisonError};
use std::time::{Duration, Instant};

use crate::worktrees::scratch_files::{self, AtWork};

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
    /// It is, or holds, a folder that must stay; or it is inside one that must stay whole. `kind` says which.
    Holds { folder: String, kind: Kind },
    /// It is in none of the places where a delete may go (`Open`).
    NotOpen { place: String },
    /// The system could not say where it really is, or it is no path on a lettered drive.
    Unresolved { path: String },
    /// A folder that could not be read.
    Unreadable { path: String },
    /// Not read to its end within the budget.
    Unfinished,
}

/// What a folder that must stay is, for the agent's reason.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Own,
    Home,
    Project,
    Worktrees,
    Worktree,
    Busy,
    Data,
    System,
}

/// The folders a target must neither be nor hold (`keep`), and those it must not be inside either (`inside`), but for
/// the scratch places in the home folder (`except`: the system's Temp folder).
#[derive(Debug, Default, Clone)]
pub struct Keep {
    pub keep: Vec<(String, Kind)>,
    pub inside: Vec<(String, Kind)>,
    pub except: Vec<String>,
    /// The folders where the projects' agents work: inside a project by default, and no part of it for all that. What of
    /// them must stay is named in `keep` and `inside`.
    pub homes: Vec<String>,
    /// The only places outside the agent's own folder where a delete may go, on top of all that must stay.
    pub open: Vec<Open>,
    /// The node of the agent that deletes, and the agents at work now: a scratch folder another one uses stays.
    pub node: Option<String>,
    pub at_work: Vec<AtWork>,
}

/// A place where a delete may go: what is in it, never the place itself.
#[derive(Debug, Clone)]
pub enum Open {
    /// A temp folder of the system's.
    Temp(String),
    /// The `.scratch` of a folder where agents work: a folder in it that no other agent at work uses.
    Scratch(String),
    /// A folder where agents work: a folder of it that is no git worktree any more. Those that still are must stay by
    /// `Keep::inside`, and dummyPlane's own (`.kept`, `.trash`, `.scratch`) are none.
    Leftovers(String),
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

/// A folder as the system resolves it where it exists, else as written.
fn resolved_one(folder: &str) -> String {
    real(Path::new(folder)).unwrap_or_else(|| plain(Path::new(folder)))
}

/// The real place of a folder where agents work; none where a link leads to it: an agent could have put it there, and what
/// it leads to would be open by its own path.
fn unlinked(folder: &str) -> Option<String> {
    let real = resolved_one(folder);
    (key(&real) == key(&plain(&lexical(Path::new(folder))))).then_some(real)
}

/// What must stay, as the system resolves each one that exists.
fn resolved(folders: &[(String, Kind)]) -> Vec<(String, Kind)> {
    folders
        .iter()
        .filter(|(folder, _)| !folder.trim().is_empty())
        .map(|(folder, kind)| (resolved_one(folder), *kind))
        .collect()
}

/// `keep`, resolved once for a call.
struct Kept {
    stay: Vec<(String, Kind)>,
    inside: Vec<(String, Kind)>,
    except: Vec<String>,
    homes: Vec<String>,
    open: Vec<Open>,
    node: Option<String>,
    at_work: Vec<AtWork>,
    /// Whether a scratch folder is taken, by its place: a command may name thousands of targets in one.
    taken: RefCell<HashMap<String, bool>>,
}

impl Kept {
    fn of(keep: &Keep) -> Self {
        Kept {
            stay: resolved(&keep.keep),
            inside: resolved(&keep.inside),
            except: keep
                .except
                .iter()
                .filter(|folder| !folder.trim().is_empty())
                .map(|folder| resolved_one(folder))
                .collect(),
            homes: (keep.homes.iter())
                .map(|folder| resolved_one(folder))
                .collect(),
            open: (keep.open.iter())
                .filter_map(|open| match open {
                    // The system's own, by its variables: only how it is spelled may differ.
                    Open::Temp(folder) => Some(Open::Temp(resolved_one(folder))),
                    Open::Scratch(folder) => unlinked(folder).map(Open::Scratch),
                    Open::Leftovers(folder) => unlinked(folder).map(Open::Leftovers),
                })
                .collect(),
            node: keep.node.clone(),
            at_work: keep.at_work.clone(),
            taken: RefCell::default(),
        }
    }

    /// Whether `place` (a real place that nothing says must stay) is in one of the places where a delete may go.
    fn is_open(&self, place: &str) -> bool {
        self.open.iter().any(|open| match open {
            Open::Temp(folder) => below(place, folder).is_some(),
            Open::Scratch(folder) => {
                below(place, folder).is_some_and(|name| !self.is_taken(folder, &name))
            }
            Open::Leftovers(folder) => below(place, folder).is_some_and(|name| {
                // A file there is nobody's leftover worktree.
                !name.starts_with('.')
                    && std::fs::symlink_metadata(format!("{folder}/{name}"))
                        .map_or_else(|err| err.kind() == ErrorKind::NotFound, |at| at.is_dir())
            }),
        })
    }

    /// Whether the folder `name` of the scratch root `root` may be another agent's.
    fn is_taken(&self, root: &str, name: &str) -> bool {
        let at = format!("{}/{}", key(root), key(name));
        if let Some(taken) = self.taken.borrow().get(&at) {
            return *taken;
        }
        let taken =
            scratch_files::taken(Path::new(root), name, self.node.as_deref(), &self.at_work);
        self.taken.borrow_mut().insert(at, taken);
        taken
    }

    /// Whether what is moved to `to` could be deleted from there unasked: the agent's own folder, or an open place.
    fn lands_open(&self, to: &str) -> bool {
        self.stay
            .iter()
            .any(|(folder, kind)| *kind == Kind::Own && within(to, folder))
            || self.open.iter().any(|open| match open {
                Open::Temp(folder) | Open::Scratch(folder) => within(to, folder),
                // Not in a worktree that is still one: nothing of it goes.
                Open::Leftovers(folder) => within(to, folder) && self.stops(to).is_none(),
            })
    }

    /// Whether `place` is in a folder where agents work, that `project` holds.
    fn at_work_in(&self, place: &str, project: &str) -> bool {
        self.homes
            .iter()
            .any(|home| key(home) != key(place) && within(place, home) && within(home, project))
    }

    /// Why `place` (a real place) must not go, if it must not.
    fn stops(&self, place: &str) -> Option<Stop> {
        self.stops_to(place, None)
    }

    /// `stops`, for a move of `place` to `to` (`Some`: where it goes, `None` inside: not known): what is inside a place
    /// kept whole may move within it, never out of it. `to` as `None` is a delete.
    fn stops_to(&self, place: &str, to: Option<Option<&str>>) -> Option<Stop> {
        let holds = |folder: &String, kind: &Kind| Stop::Holds {
            folder: folder.clone(),
            kind: *kind,
        };
        for (folder, kind) in &self.stay {
            if within(folder, place) {
                return Some(holds(folder, kind));
            }
        }
        for (folder, kind) in &self.inside {
            if within(folder, place) {
                return Some(holds(folder, kind));
            }
            // Inside the home folder, only what is in its scratch place (the system's Temp folder) goes.
            let scratch = *kind == Kind::Home
                && self.except.iter().any(|except| {
                    key(except) != key(place)
                        && within(place, except)
                        && key(except) != key(folder)
                        && within(except, folder)
                });
            let apart = *kind == Kind::Project && self.at_work_in(place, folder);
            let stays = to.is_some_and(|to| to.is_some_and(|to| within(to, folder)));
            if within(place, folder) && !scratch && !apart && !stays {
                return Some(holds(folder, kind));
            }
        }
        None
    }
}

/// The first name of `place` below `root`, as written; none where it is not strictly below it.
fn below(place: &str, root: &str) -> Option<String> {
    let root = root.trim_end_matches('/');
    if key(place) == key(root) || !within(place, root) {
        return None;
    }
    // By characters: a letter's case may change how many bytes it takes.
    let rest: String = place.chars().skip(root.chars().count()).collect();
    let name = rest.trim_start_matches('/').split('/').next()?.to_string();
    (!name.is_empty()).then_some(name)
}

/// Whether a move under Full auto of `from` to `to` (each as the command names it; `None`: it does not say) may go on:
/// a move inside the agent's own folder goes; otherwise what is, holds or is inside a folder that must stay may not
/// leave the place it is in, so that it is not deleted from elsewhere after. Nothing else leaves a place it could not be
/// deleted from either: it moves within the folder it is in, to where it could not be deleted.
pub fn check_move(from: Option<&str>, to: Option<&str>, keep: &Keep) -> Result<(), Stop> {
    let unresolved = |path: Option<&str>| Stop::Unresolved {
        path: path
            .unwrap_or("a path the command does not write out")
            .to_string(),
    };
    let from_text = from.ok_or_else(|| unresolved(None))?;
    let shown = plain(Path::new(from_text));
    if !judged(&shown) {
        return Err(Stop::Unresolved { path: shown });
    }
    let place = real_or_parent(Path::new(from_text)).ok_or_else(|| unresolved(from))?;
    if !judged(&place) {
        return Err(Stop::Unresolved { path: shown });
    }
    let to = to.and_then(|to| real_or_parent(Path::new(to)));
    let kept = Kept::of(keep);
    // Inside its own folder, and staying there: the agent's own business.
    let own = |path: &str| {
        kept.stay.iter().any(|(folder, kind)| {
            *kind == Kind::Own
                && key(folder) != key(path)
                && within(path, folder)
                // An agent of the project has not the others' folder with it.
                && !(kept.homes.iter())
                    .any(|home| within(home, folder) && (within(path, home) || within(home, path)))
        })
    };
    if own(&place) && to.as_deref().is_some_and(own) {
        return Ok(());
    }
    match kept.stops_to(&place, Some(to.as_deref())) {
        Some(stop) => Err(stop),
        // What must stay may be let move within its own folder: it is no open place for that.
        None if own(&place) || (kept.stops(&place).is_none() && kept.is_open(&place)) => Ok(()),
        None => {
            let git = Path::new(&place)
                .file_name()
                .is_some_and(|name| name.eq_ignore_ascii_case(".git"));
            let near = |to: &str| {
                let together = |folder: &str| within(&place, folder) && within(to, folder);
                kept.inside.iter().any(|(folder, _)| together(folder))
                    || place
                        .rsplit_once('/')
                        .is_some_and(|(above, _)| together(above))
            };
            // A repository without its `.git` would look like a leftover.
            match to.as_deref() {
                Some(to) if !git && near(to) && !kept.lands_open(to) => Ok(()),
                _ => Err(Stop::NotOpen { place }),
            }
        }
    }
}

/// What the agent is told when a move is not let through.
pub fn move_refusal(from: &str, stop: &Stop) -> String {
    let start = format!("In dummyPlane, this move was stopped: under Full auto, {from}");
    match stop {
        Stop::Holds { folder, .. } => format!(
            "{start} is, holds or is inside {folder}, which must stay whole, and a move would take it out of there, where it could be deleted unasked. Do not retry it, nor any other way round. Instead: copy what you need (cp -r) and leave the original, move it within the same folder, or ask the user."
        ),
        Stop::NotOpen { place } => format!(
            "{start} is at {place}, where you may not delete, and a move may not take it to another place. Do not retry it, nor any other way round. Instead: copy what you need (cp -r) and leave the original, or tell the user what you wanted moved."
        ),
        _ => format!(
            "{start} cannot be told for sure on a lettered drive. Instead: write both paths out in full, with their drive letter (X:/...)."
        ),
    }
}

/// Checks the targets of one call (each with whether a wildcard ends it), within one budget.
pub fn check_all(targets: &[(String, bool)], keep: &Keep) -> Result<(), (String, Stop)> {
    let deadline = Instant::now() + BUDGET;
    let seen = AtomicUsize::new(0);
    let kept = Kept::of(keep);
    for (path, glob) in targets {
        if Instant::now() >= deadline {
            return Err((path.clone(), Stop::Unfinished));
        }
        check_one(Path::new(path), *glob, &kept, deadline, MOST_ENTRIES, &seen)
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
    check_one(root, glob, &Kept::of(keep), deadline, most, &seen)
}

fn check_one(
    root: &Path,
    glob: bool,
    kept: &Kept,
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
    // A path as written with no drive (Git Bash's `/usr`, `/etc`, `/mingw64`: its own mounts, which the system would
    // read on another drive) is not judged.
    if !judged(&shown) {
        return Err(Stop::Unresolved { path: shown });
    }
    // Where it really is, existing or not: what it would hold, or where it would be, is judged there.
    let Some(place) = real_or_parent(&root) else {
        return Err(Stop::Unresolved { path: shown });
    };
    if !judged(&place) {
        return Err(Stop::Unresolved { path: shown });
    }
    if let Some(stop) = kept.stops(&place) {
        return Err(stop);
    }
    if !kept.is_open(&place) {
        return Err(Stop::NotOpen { place });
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
            "{start} that path goes through a link to {real}: what would be removed is not where the path says. Instead: if the folder really is yours to delete, delete it by its real path; else leave it and list it in your report."
        ),
        Stop::LinkOut { link, to } => format!(
            "{start} {link} inside it is a link to {to}, outside what is deleted: a tool that follows it would empty that folder too. Instead: remove that link first, by its own path and without a trailing slash, then delete the folder."
        ),
        Stop::Holds { folder, kind } => {
            let what = match kind {
                Kind::Own => "your own folder",
                Kind::Home => {
                    "the home folder, where under Full auto nothing goes outside your folder but what is in the system's Temp folder"
                }
                Kind::Project => "a project dummyPlane knows",
                Kind::Worktrees => "a project's worktrees folder",
                Kind::Worktree => {
                    "a git worktree that is still one (its .git is there, or git lists it)"
                }
                Kind::Busy => "a folder another agent is at work in",
                Kind::Data => "dummyPlane's own data",
                Kind::System => "the system's own folders",
            };
            format!(
                "{start} it is, holds or is inside {folder}, {what}, which must stay. Do not retry it, nor any other way round. Instead: leave it and list it in your report, have an agent whose folder it is delete it, use a new folder name for your own work, or ask the user."
            )
        }
        Stop::NotOpen { place } => format!(
            "{start} {place} is not a place where you may delete. Outside your own folder only these go: what is in the system's temp folder, a scratch folder in the agents' folder that no other agent at work uses, and a leftover worktree folder whose git worktree is gone. Do not retry it, nor any other way round. Instead: leave it, and tell the user what you wanted deleted and why."
        ),
        Stop::Unresolved { path } => format!(
            "{start} the system cannot say where {path} really is on a lettered drive. Instead: write the path with its drive letter (X:/...)."
        ),
        Stop::Unreadable { path } => format!(
            "{start} {path} could not be read. Instead: delete what you can read, in parts, and list the rest in your report."
        ),
        Stop::Unfinished => format!(
            "{start} it is too large to be checked in time. Instead: delete it in parts, a few folders at a time."
        ),
    }
}
