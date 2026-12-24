//! The links (symbolic links, junctions) of a project's own checkouts, its main one and its worktrees: one that points
//! into a worktree keeps it, as removing it would leave the link pointing at nothing (a `node_modules` another worktree
//! links into). Only the project's own checkouts can be read; a link from anywhere else cannot be seen.

use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use super::safe::{inside, native};

/// How deep a checkout is read for links: deep enough for `node_modules/@scope/pkg`, never pnpm's own store.
const DEPTH: usize = 3;
/// How long one checkout may be read: past it, what that one points to is not known, and the others are still read.
const BUDGET: Duration = Duration::from_secs(4);

/// The links of a project's checkouts, and the checkouts that could not be read whole in time.
#[derive(Debug, Clone, Default)]
pub struct Links {
    pub found: Vec<Link>,
    pub unread: Vec<PathBuf>,
}

/// A link found, and where it points.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Link {
    pub at: PathBuf,
    pub to: PathBuf,
}

/// Where the link at `at` points, made whole: a relative target is read from the link's folder, and Windows' `\\?\`
/// prefix is dropped.
/// Where the link at `at` points, read from the link (never followed), made whole and plain.
pub(crate) fn link_target(at: &Path) -> Option<PathBuf> {
    target(at)
}

fn target(at: &Path) -> Option<PathBuf> {
    let to = std::fs::read_link(at).ok()?;
    let to = if to.is_absolute() {
        to
    } else {
        at.parent()?.join(to)
    };
    let shown = to.to_string_lossy().into_owned();
    let shown = shown.strip_prefix(r"\\?\").unwrap_or(&shown).to_string();
    Some(normalize(Path::new(&shown)))
}

/// `a/b/../c` as `a/c`, without asking the disk.
fn normalize(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for part in path.components() {
        match part {
            std::path::Component::ParentDir => {
                out.pop();
            }
            std::path::Component::CurDir => {}
            other => out.push(other.as_os_str()),
        }
    }
    out
}

/// Every link of the checkouts `folders`, `DEPTH` deep, never into `.git`, a link or pnpm's `.pnpm`; each checkout
/// within its own `BUDGET`, those that could not be read whole named in `unread`.
pub fn links_of(folders: &[PathBuf]) -> Links {
    let mut links = Links::default();
    for folder in folders {
        let until = Instant::now() + BUDGET;
        let mut ahead = vec![(folder.clone(), 0usize)];
        let mut whole = true;
        while let Some((dir, depth)) = ahead.pop() {
            if Instant::now() >= until {
                whole = false;
                break;
            }
            let Ok(entries) = std::fs::read_dir(&dir) else {
                continue;
            };
            for entry in entries.flatten() {
                let Ok(kind) = entry.file_type() else {
                    continue;
                };
                let name = entry.file_name();
                if kind.is_symlink() {
                    if let Some(to) = target(&entry.path()) {
                        links.found.push(Link {
                            at: entry.path(),
                            to,
                        });
                    }
                } else if kind.is_dir() && depth + 1 < DEPTH && name != ".git" && name != ".pnpm" {
                    ahead.push((entry.path(), depth + 1));
                }
            }
        }
        if !whole {
            links.unread.push(folder.clone());
        }
    }
    links
}

/// Whether a link of another checkout points into the worktree at `worktree`: the first one found; or, when a checkout
/// other than it could not be read in time, why that cannot be told (it stays, and is tried again at the next look).
pub fn into<'a>(links: &'a Links, worktree: &Path) -> Result<Option<&'a Link>, String> {
    let found = links.found.iter().find(|link| {
        !inside(&link.at.to_string_lossy(), worktree)
            && inside(&link.to.to_string_lossy(), worktree)
    });
    if found.is_some() {
        return Ok(found);
    }
    match links
        .unread
        .iter()
        .find(|folder| !inside(&folder.to_string_lossy(), worktree))
    {
        Some(folder) => Err(format!(
            "the links of {} could not be read in time: try again",
            folder.display()
        )),
        None => Ok(None),
    }
}

/// The project's checkouts as git lists them (`worktree list`): its main one and every worktree whose folder is there.
pub fn checkouts(listed: &[super::safe::Listed]) -> Vec<PathBuf> {
    listed
        .iter()
        .filter(|l| !l.prunable)
        .map(|l| native(&l.path))
        .filter(|path| path.is_dir())
        .collect()
}
