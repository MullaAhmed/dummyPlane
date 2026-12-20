//! The room a removal frees: what a build makes again, sized in its own call so that the list never waits for it.

use std::path::Path;
use std::time::{Duration, Instant};

use serde::Serialize;

use super::files::{LISTED, size, unsaved};
use crate::worktrees::safe::{in_parallel, listed_worktrees, locate, native, same_folder};

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Measured {
    pub path: String,
    pub bytes: u64,
    /// The walk was cut: it holds `bytes` or more.
    pub at_least: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Rebuildable {
    /// The largest first, `LISTED` of them at most.
    pub entries: Vec<Measured>,
    /// How many there are.
    pub count: usize,
    /// Of all of them.
    pub bytes: u64,
    pub at_least: bool,
}

/// What a build makes again in the worktree `worktree` of `project`, with its size, read only. The walk stops after
/// `within` and says what it gives is at least that. Files two folders share (pnpm's store) are counted where found.
pub fn rebuildable(
    project: &Path,
    worktree: &Path,
    within: Duration,
) -> Result<Rebuildable, String> {
    let until = Instant::now() + within;
    let (root, dir) = locate(project)?;
    let ours = worktree
        .parent()
        .is_some_and(|parent| same_folder(&parent.to_string_lossy(), &dir))
        && listed_worktrees(&root)?
            .iter()
            .any(|l| same_folder(&l.path, worktree));
    if !ours {
        return Err(format!(
            "{} is not a worktree of this project.",
            worktree.display()
        ));
    }
    let path = native(&worktree.to_string_lossy());
    let found = unsaved(&root, &path)?.rebuildable;
    let mut entries = in_parallel(&found, |file| {
        let (bytes, at_least) = size(&path.join(file.trim_end_matches('/')), until);
        Measured {
            path: file.clone(),
            bytes,
            at_least,
        }
    });
    let bytes = entries.iter().map(|entry| entry.bytes).sum();
    let at_least = entries.iter().any(|entry| entry.at_least);
    entries.sort_by(|a, b| b.bytes.cmp(&a.bytes).then_with(|| a.path.cmp(&b.path)));
    let count = entries.len();
    entries.truncate(LISTED);
    Ok(Rebuildable {
        entries,
        count,
        bytes,
        at_least,
    })
}
