//! What an item would run or read: its own file or folder, and everything in the repository its names lead to. A name is
//! looked for from the folder of the launch up to the repository's root, and every match counts, whichever one the CLI
//! would take: which copy wins is its business, what it could read is ours.

use std::path::{Path, PathBuf};

use super::file::Content;
use super::fingerprint::Part;
use super::{Held, ItemRef, Kind};

/// The installed version of a plugin (`name@marketplace`), none when it is not installed.
pub type Installed<'a> = &'a dyn Fn(&str) -> Option<String>;

/// Where an item is looked at.
#[derive(Clone, Copy)]
pub struct At<'a> {
    /// The project's folder: the Library is read from it, whatever folder the launch uses.
    pub project: &'a Path,
    /// The folder of the launch: what the names lead to is read from it.
    pub folder: &'a Path,
    pub installed: Installed<'a>,
}

/// An item's own file or folder, and what its names lead to outside the Library.
#[derive(Debug, Clone, PartialEq)]
pub struct Found {
    pub parts: Vec<Part>,
    pub body: Body,
    /// The items of the Library it names, each once. One a fleet type names must be there; a skill of a preset may not.
    pub names: Vec<ItemRef>,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Body {
    File(Content),
    /// A skill's SKILL.md.
    Skill(String),
}

/// The folders a name is looked for in: `folder`, then each one above it up to the repository's root. Only `folder` when
/// it is in no repository.
pub fn roots(_folder: &Path) -> Vec<PathBuf> {
    todo!()
}

/// The keys the project's folder of this kind holds, sorted.
pub fn keys(_kind: Kind, _project: &Path) -> Vec<String> {
    todo!()
}

/// None when the project has no such item.
pub fn find(_kind: Kind, _key: &str, _at: &At) -> Option<Result<Found, Held>> {
    todo!()
}
