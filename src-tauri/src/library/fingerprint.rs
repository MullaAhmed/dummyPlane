//! What an item would run or read, as a SHA-256: over each part's name, its path in the repository and its bytes. Never
//! a time nor an absolute path, so the same files in another worktree read the same.

use std::path::Path;

use serde::{Deserialize, Serialize};

use super::{Held, Kind};

/// What one check reads of a folder at most.
pub const MAX_FILES: usize = 2000;
pub const MAX_BYTES: u64 = 64 * 1024 * 1024;

/// What a part is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum What {
    /// The item's own file, or a skill's folder.
    Item,
    /// Another item of the Library it names, by that item's fingerprint.
    Library,
    Skill,
    Command,
    Subagent,
    /// A plugin: one kept in the project's skills folder by its files, an installed one by its version.
    Plugin,
    /// An entry of the project's `.mcp.json`.
    Server,
    /// A file of the repository that a server's command names.
    Program,
    /// A CLI's configuration file of the project, whole.
    Config,
}

/// One thing the fingerprint covers.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Part {
    pub what: What,
    /// The name the item gives it.
    pub name: String,
    /// Where it is, from the repository's root, with forward slashes; none for what is no file here.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    pub digest: String,
    /// A folder's files, from that folder.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub files: Vec<String>,
}

/// A folder's files with the SHA-256 of each, sorted by path.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Folder {
    pub files: Vec<(String, String)>,
}

impl Folder {
    /// One digest for all of it: each path and each file's bytes.
    pub fn digest(&self) -> String {
        todo!()
    }

    /// The same without one file of it.
    pub fn digest_without(&self, _file: &str) -> String {
        todo!()
    }
}

pub fn sha256(_bytes: &[u8]) -> String {
    todo!()
}

/// Every file of `dir`, `shown` being how a refusal names it. Held on a link, a `.git`, an unreadable file, or past the
/// limits.
pub fn folder(_dir: &Path, _shown: &str) -> Result<Folder, Held> {
    todo!()
}

/// `folder` within other limits.
pub fn folder_within(
    _dir: &Path,
    _shown: &str,
    _max_files: usize,
    _max_bytes: u64,
) -> Result<Folder, Held> {
    todo!()
}

/// An item's fingerprint: the same whatever the order of `parts`.
pub fn of(_kind: Kind, _key: &str, _parts: &[Part]) -> String {
    todo!()
}
