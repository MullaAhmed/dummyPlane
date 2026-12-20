//! The Library of one project, looked at from one folder: each shared item, where it stands, and what approving it means.

use serde::Serialize;
use serde_json::Value;

use super::approvals::{Approvals, Version};
use super::fingerprint::Part;
use super::parts::At;
use super::{Held, Kind};

/// Where an item stands.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum State {
    /// This very version is approved, and so is every item it names: it may be used.
    Approved,
    /// No version of it was ever approved here, or an item it names is not approved.
    Waiting,
    /// Another version was approved: `changes` says what differs.
    Changed,
    /// It cannot be checked: `held` says why.
    Held,
    /// Approved, but for the values its author left out (`missing_values`): it does not start before they are filled.
    NeedsValues,
    /// An approved plugin that is not on this PC.
    NotInstalled,
    /// A plugin the user installed by themself: theirs, nothing to approve.
    Yours,
}

/// What differs from the last approved version.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Difference {
    Added,
    Changed,
    Removed,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Change {
    pub difference: Difference,
    #[serde(flatten)]
    pub part: Part,
}

/// Another item of the Library that this one names: approved with it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct With {
    pub kind: Kind,
    pub key: String,
    pub name: String,
    pub state: State,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct MissingValue {
    pub server: String,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    pub kind: Kind,
    pub key: String,
    /// `shared:<kind>:<key>`.
    pub id: String,
    pub name: String,
    pub description: String,
    /// Its file or folder, from the project's folder.
    pub path: String,
    pub state: State,
    /// None while it is held.
    pub fingerprint: Option<String>,
    pub parts: Vec<Part>,
    /// Every item approved with it, those its own items name included.
    pub with: Vec<With>,
    pub changes: Vec<Change>,
    pub missing_values: Vec<MissingValue>,
    pub held: Option<Held>,
    /// What it holds, as the interface reads one of the user's own; a skill's is its SKILL.md's text. Null while its file
    /// does not read.
    pub content: Value,
    /// The user made this version in this app.
    pub made: bool,
    /// The SHA-256 of its file, for a write that must not go over another's; none for a skill.
    pub file_digest: Option<String>,
    /// A plugin's version on this PC.
    pub installed: Option<String>,
}

/// One project's Library, with what the user approved of it.
pub struct Shelf<'a> {
    at: At<'a>,
    approvals: &'a Approvals,
}

impl<'a> Shelf<'a> {
    pub fn new(at: At<'a>, approvals: &'a Approvals) -> Shelf<'a> {
        Shelf { at, approvals }
    }

    /// Every shared item, by kind then key.
    pub fn list(&self) -> Vec<Item> {
        let _ = (&self.at, &self.approvals);
        todo!()
    }

    pub fn look(&self, _kind: Kind, _key: &str) -> Option<Item> {
        todo!()
    }

    /// What approving an item approves: its version, and that of every item it names. `shown` is the fingerprint the user
    /// was shown: any other is refused.
    pub fn to_approve(
        &self,
        _kind: Kind,
        _key: &str,
        _shown: &str,
    ) -> Result<Vec<Version>, NotApproved> {
        todo!()
    }
}

/// Why nothing was approved.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum NotApproved {
    /// It is not there any more.
    Gone,
    /// It changed since it was shown.
    Changed,
    /// It, or an item it names, cannot be checked.
    Held,
    /// A plugin the user installed by themself.
    Yours,
}
