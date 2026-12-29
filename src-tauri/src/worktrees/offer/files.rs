//! What the files of a worktree hold that a removal would lose, keep aside or let go.

use std::path::Path;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

use crate::worktrees::safe::{
    Same, git, git_raw, inventory_by, litter, same_bytes, same_copy, status_entries, status_of,
};

/// How many ignored files an offer names; past it the offer says the list is cut.
pub(super) const LISTED: usize = 200;

/// How long one offer may take to size the files it keeps aside: the list is never held up.
pub(super) const SIZED_WITHIN: Duration = Duration::from_secs(2);

/// An ignored file or folder that nothing makes again, as the person is shown it before a removal.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Ignored {
    /// Inside the worktree; a folder ends in `/`.
    pub path: String,
    pub bytes: u64,
    /// A folder too large to size whole: it holds `bytes` or more.
    pub at_least: bool,
    /// The same as in the project's folder: it goes with the worktree. The others are kept aside.
    pub copy: bool,
}

pub(crate) struct Found {
    /// Every change and untracked file, ignored ones aside.
    pub lost: Vec<String>,
    /// The ignored files nothing makes again, which a removal keeps aside.
    pub moves: Vec<String>,
    /// The ignored files that are the project folder's own again: they go with the worktree.
    pub copies: Vec<String>,
    /// The ignored files and folders a build makes again: they go with the worktree.
    pub rebuildable: Vec<String>,
}

/// The files git was told to overlook (`update-index --assume-unchanged`, `--skip-worktree`) and that differ all the
/// same: a status does not name them.
fn overlooked(path: &Path) -> Result<Vec<String>, String> {
    let tagged = git_raw(path, &["ls-files", "-v", "-z"])?;
    let mut changed = Vec::new();
    for entry in tagged.split('\0') {
        let Some((tag, file)) = entry.split_once(' ') else {
            continue;
        };
        let told = tag == "S" || tag.chars().all(|c| c.is_ascii_lowercase());
        if told && path.join(file).is_file() {
            let index = git(path, &["rev-parse", &format!(":{file}")])?;
            if git(path, &["hash-object", "--", file])? != index {
                changed.push(file.to_string());
            }
        }
    }
    Ok(changed)
}

/// Reads the worktree at `path`; `root`, the project's folder. Its copies of the project's files are read byte by byte:
/// what a removal goes by.
pub(crate) fn unsaved(root: &Path, path: &Path) -> Result<Found, String> {
    read(root, path, same_bytes)
}

/// The same for what is only shown, its copies told by their size and date (`same_copy`): seconds less for each.
pub(crate) fn shown(root: &Path, path: &Path) -> Result<Found, String> {
    read(root, path, same_copy)
}

fn read(root: &Path, path: &Path, same: Same) -> Result<Found, String> {
    let status = status_of(path)?;
    let entries = status_entries(&status);
    let mut lost: Vec<String> = entries
        .iter()
        .filter(|(xy, _)| *xy != "!!")
        .map(|(_, file)| file.to_string())
        .collect();
    lost.extend(overlooked(path)?);
    let found = inventory_by(&status, root, path, same);
    let mut rebuildable = found.built.clone();
    rebuildable.sort();
    let moves: Vec<String> = found
        .keep
        .into_iter()
        .filter(|entry| !found.unignored.contains(entry))
        .collect();
    let copies = entries
        .iter()
        .filter(|(xy, file)| *xy == "!!" && !file.ends_with('/') && !litter(file))
        .map(|(_, file)| file.to_string())
        .filter(|file| !moves.contains(file))
        .collect();
    Ok(Found {
        lost,
        moves,
        copies,
        rebuildable,
    })
}

/// The size of `path` and whether the walk was cut at `until`. A link is itself, never what it points to.
pub(crate) fn size(path: &Path, until: Instant) -> (u64, bool) {
    let mut bytes = 0;
    let mut ahead = vec![path.to_path_buf()];
    while let Some(next) = ahead.pop() {
        if Instant::now() >= until {
            return (bytes, true);
        }
        let Ok(meta) = std::fs::symlink_metadata(&next) else {
            continue;
        };
        if meta.is_file() {
            bytes += meta.len();
        } else if meta.is_dir() && !meta.file_type().is_symlink() {
            let Ok(entries) = std::fs::read_dir(&next) else {
                continue;
            };
            ahead.extend(entries.flatten().map(|entry| entry.path()));
        }
    }
    (bytes, false)
}

/// The first `LISTED` ignored files of `found` with their sizes, the kept ones first, and how many there are. Sized
/// `within` that time: past it, and all of them within none, they are told by name alone (0 bytes "at least").
pub(super) fn ignored(path: &Path, found: &Found, within: Duration) -> (Vec<Ignored>, usize) {
    let all = found
        .moves
        .iter()
        .map(|file| (file, false))
        .chain(found.copies.iter().map(|file| (file, true)));
    let until = Instant::now() + within;
    let listed = all
        .take(LISTED)
        .map(|(file, copy)| {
            let (bytes, at_least) = size(&path.join(file.trim_end_matches('/')), until);
            Ignored {
                path: file.clone(),
                bytes,
                at_least,
                copy,
            }
        })
        .collect();
    (listed, found.moves.len() + found.copies.len())
}

/// Whether a submodule is checked out in the worktree: what is not committed inside it cannot be told from here
/// (`git::command` never reads a submodule's files), and would go with the folder.
pub(super) fn holds_submodule(path: &Path) -> Result<bool, String> {
    let staged = git_raw(path, &["ls-files", "--stage", "-z"])?;
    Ok(staged
        .split('\0')
        .filter(|entry| entry.starts_with("160000 "))
        .filter_map(|entry| entry.split_once('\t'))
        .any(|(_, folder)| match std::fs::read_dir(path.join(folder)) {
            Ok(mut inside) => inside.next().is_some(),
            Err(err) => err.kind() != std::io::ErrorKind::NotFound,
        }))
}
