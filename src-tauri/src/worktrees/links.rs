//! The links (symbolic links, junctions) of a project's own checkouts, its main one and its worktrees: one that points
//! into a worktree keeps it, as removing it would leave the link pointing at nothing (a `node_modules` another worktree
//! links into). Only the project's own checkouts can be read; a link from anywhere else cannot be seen.

use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use super::safe::{inside, native};

/// How deep a checkout is read for links: deep enough for `node_modules/@scope/pkg`, never pnpm's own store.
const DEPTH: usize = 3;
/// How long all the checkouts may be read: past it, what they point to is not known.
const BUDGET: Duration = Duration::from_secs(8);

/// A link found, and where it points.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Link {
    pub at: PathBuf,
    pub to: PathBuf,
}

/// Where the link at `at` points, made whole: a relative target is read from the link's folder, and Windows' `\\?\`
/// prefix is dropped.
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

/// Every link of the checkouts `folders`, `DEPTH` deep, never into `.git`, a link or pnpm's `.pnpm`. An error when they
/// could not all be read in time.
pub fn links_of(folders: &[PathBuf]) -> Result<Vec<Link>, String> {
    let until = Instant::now() + BUDGET;
    let mut found = Vec::new();
    for folder in folders {
        let mut ahead = vec![(folder.clone(), 0usize)];
        while let Some((dir, depth)) = ahead.pop() {
            if Instant::now() >= until {
                return Err(format!(
                    "the links of {} could not all be read in time",
                    folder.display()
                ));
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
                        found.push(Link {
                            at: entry.path(),
                            to,
                        });
                    }
                } else if kind.is_dir() && depth + 1 < DEPTH && name != ".git" && name != ".pnpm" {
                    ahead.push((entry.path(), depth + 1));
                }
            }
        }
    }
    Ok(found)
}

/// The first link of `links` outside the worktree at `worktree` that points into it.
pub fn into<'a>(links: &'a [Link], worktree: &Path) -> Option<&'a Link> {
    links.iter().find(|link| {
        !inside(&link.at.to_string_lossy(), worktree)
            && inside(&link.to.to_string_lossy(), worktree)
    })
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
