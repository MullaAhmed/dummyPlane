//! Whether a worktree may be offered for removal, with every reason it may not, and the removal of what was offered,
//! checked again at the click. A removal keeps the branch.

use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::mission::Moved;

/// Someone who uses a folder or a branch: a worktree they stand in is not offered.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Holder {
    /// As the person is told.
    pub who: String,
    pub folders: Vec<String>,
    pub branch: Option<String>,
}

/// A chat as the engine lists it.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Chat {
    pub title: String,
    #[serde(default)]
    pub worktree_path: Option<String>,
    #[serde(default)]
    pub branch: Option<String>,
}

/// What only the interface knows. `chats`: every one, the archived too; none when they could not be read, and unknown
/// is not unused. `missions`: the slugs of the missions a Fleet still holds.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Known {
    pub chats: Option<Vec<Chat>>,
    #[serde(default)]
    pub missions: Vec<String>,
}

/// What the app saved: each node's id and payload, each project's name and folder.
#[derive(Debug, Clone, Default)]
pub struct Saved {
    pub nodes: Vec<(String, String)>,
    pub projects: Vec<(String, String)>,
}

/// Why a worktree is not offered.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Reason {
    InUse { by: Vec<String> },
    Unsaved { files: Vec<String>, count: usize },
    NotInMain { commits: usize },
    MainBranch,
    Detached,
    Locked,
    UnderWay,
    Submodules,
    HoldsWorktree,
    Unreadable { what: String },
    /// No longer what the person was shown.
    Changed,
}

/// A worktree as the person is shown it: no `reasons`, it may be removed.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Offer {
    pub name: String,
    pub path: String,
    pub branch: Option<String>,
    pub head: Option<String>,
    /// False when nothing was ever committed on the branch: it is not "merged".
    pub committed: bool,
    /// Ignored files nothing makes again: a removal keeps them aside.
    pub moves: Vec<String>,
    #[serde(skip_deserializing)]
    pub reasons: Vec<Reason>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Offers {
    /// The branch "main has it" was asked of; none when the repository has none to ask.
    pub main: Option<String>,
    /// Where a removal keeps the ignored files it moves.
    pub kept_folder: String,
    pub worktrees: Vec<Offer>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Removal {
    pub removed: Vec<String>,
    pub kept: Vec<Offer>,
    pub moved: Vec<Moved>,
}

/// Who uses the worktree at `path` on `branch`, by name.
pub fn used_by(_path: &Path, _branch: Option<&str>, _holders: &[Holder]) -> Vec<String> {
    unimplemented!("used_by is not written yet")
}

/// Every worktree of the project's folder of worktrees, read only. `base`: the branch the project merges into, none
/// for its default one.
pub fn offers(
    _project: &Path,
    _base: Option<&str>,
    _known: &Known,
    _saved: &Saved,
) -> Result<Offers, String> {
    Err("offers is not written yet".into())
}

/// The person's click on `chosen`, offers as they saw them: each is judged again now, and removed only when nothing
/// stands against it and it is what they saw.
pub fn remove(
    _project: &Path,
    _base: Option<&str>,
    _known: &Known,
    _saved: &Saved,
    _chosen: &[Offer],
) -> Result<Removal, String> {
    Err("remove is not written yet".into())
}

#[cfg(test)]
mod tests;
