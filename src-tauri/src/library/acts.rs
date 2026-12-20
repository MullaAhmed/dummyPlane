//! What the user does with the Library, each act whole: approve, take back, share, write a skill, export, bring in. Every
//! function here that approves something is reached from one command each, and from no tool of an agent
//! (`src/library/reach.test.ts`).

use std::path::{Path, PathBuf};

use serde::Serialize;

use super::approvals::Approvals;
use super::bundle::{Bundle, BroughtItem};
use super::parts::Installed;
use super::share::{Notes, Own};
use super::shelf::{Item, NotApproved};
use super::{ItemRef, Kind};
use crate::db::Db;
use crate::error::AppResult;
use crate::studio::WriteOutcome;

/// A project's folder and what the user approved there, what it had before the Library settled first.
pub fn open(_db: &Db, _project_id: &str) -> AppResult<(PathBuf, Approvals)> {
    todo!()
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum Approval {
    Approved {
        item: Box<Item>,
    },
    /// Nothing was approved; `item` is how it stands now.
    Refused {
        why: NotApproved,
        item: Option<Box<Item>>,
    },
}

/// Approves the version of an item the user was shown, and every item it names. `folder`: the launch folder whose copy
/// they were shown, the project's own without one.
pub fn approve(
    _db: &Db,
    _project_id: &str,
    _item: &ItemRef,
    _shown: &str,
    _folder: Option<&Path>,
    _installed: Installed,
) -> AppResult<Approval> {
    todo!()
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum Shared {
    /// Written, and approved here when every item it names is.
    Saved { item: Box<Item>, notes: Notes },
    /// Nothing was written: the file is not the one the user saw.
    Conflict { item: Option<Box<Item>> },
    /// Nothing was written: `notes.refused` says why.
    Refused { notes: Notes },
}

/// Writes one of the user's own into the Library. `expected`: the digest of the file it replaces (`Item::file_digest`),
/// none for a new one.
pub fn share(
    _db: &Db,
    _project_id: &str,
    _own: &Own,
    _expected: Option<&str>,
    _installed: Installed,
) -> AppResult<Shared> {
    todo!()
}

/// What sharing it would write and say; nothing is written.
pub fn preview(_project: &Path, _own: &Own, _installed: Installed) -> (Option<String>, Notes) {
    todo!()
}

/// Deletes a shared preset, fleet type or plugin's file, if it still is the one the user saw. False: it is not.
pub fn unshare(_db: &Db, _project_id: &str, _item: &ItemRef, _expected: &str) -> AppResult<bool> {
    todo!()
}

/// Writes a skill of dummyPlane's own (`skills::write`) as the user made it in this app: approved at once, unless its
/// folder holds something they never approved.
pub fn write_skill(
    _db: &Db,
    _project_id: &str,
    _name: &str,
    _description: &str,
    _body: &str,
    _expected: Option<&str>,
) -> AppResult<WriteOutcome> {
    todo!()
}

/// What an export is made of: items of the Library, and the user's own.
#[derive(Debug, Clone, Default, PartialEq, serde::Deserialize)]
#[serde(default)]
pub struct Chosen {
    pub shared: Vec<ItemRef>,
    pub own: Vec<Own>,
}

/// An export of `chosen` and of every item of the Library they name; no bytes when something is refused.
pub fn export(
    _project: &Path,
    _chosen: &Chosen,
    _installed: Installed,
) -> AppResult<(Option<Vec<u8>>, Vec<ItemRef>, Notes)> {
    todo!()
}

/// Brings in the chosen items of an export, if it still is the file the user saw (`seen`, its digest).
pub fn bring_in(
    _project: &Path,
    _bytes: &[u8],
    _seen: &str,
    _chosen: &[ItemRef],
) -> AppResult<Vec<BroughtItem>> {
    todo!()
}

/// An export read, with its digest.
pub fn open_export(_bytes: &[u8]) -> AppResult<(String, Bundle)> {
    todo!()
}

/// Whether `kind` is kept in a file that `unshare` deletes.
pub fn is_file(kind: Kind) -> bool {
    kind != Kind::Skill
}
