//! The user's approvals (migration 009). In a table of their own: the generic `set_setting` writes any settings key, so
//! one kept there could be written by whatever calls it. Several versions of an item may be approved at once: a worktree
//! on another commit does not undo what the main folder has.

use std::collections::BTreeMap;

use rusqlite::Connection;
use serde::{Deserialize, Serialize};

use super::Kind;
use super::fingerprint::Part;
use crate::error::AppResult;

/// How a version came to be approved.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum How {
    /// The user read it and approved it.
    Approved,
    /// The user made it on this PC, in this app.
    Made,
    /// It was there before the Library, in a project this PC already had.
    Before,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Row {
    pub version: Version,
    pub how: How,
    pub at: i64,
}

/// One version of an item.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Version {
    pub kind: Kind,
    pub key: String,
    pub fingerprint: String,
    /// What it covered, to say later what changed.
    pub parts: Vec<Part>,
}

/// A value the user filled in: the preset's key, the server, the variable.
pub type ValueName = (String, String, String);

/// What the user approved in one project, and the values they filled in.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Approvals {
    /// The newest last.
    pub rows: Vec<Row>,
    pub values: BTreeMap<ValueName, String>,
}

impl Approvals {
    pub fn of(&self, kind: Kind, key: &str) -> impl DoubleEndedIterator<Item = &Row> {
        self.rows
            .iter()
            .filter(move |row| row.version.kind == kind && row.version.key == key)
    }

    pub fn row(&self, kind: Kind, key: &str, fingerprint: &str) -> Option<&Row> {
        self.of(kind, key)
            .find(|row| row.version.fingerprint == fingerprint)
    }
}

pub fn load(_conn: &Connection, _project_id: &str) -> AppResult<Approvals> {
    todo!()
}

/// Approves each version, all or none. One approved already keeps how it was.
pub fn record(
    _conn: &Connection,
    _project_id: &str,
    _versions: &[Version],
    _how: How,
) -> AppResult<()> {
    todo!()
}

/// Takes back every version of an item.
pub fn revoke(_conn: &Connection, _project_id: &str, _kind: Kind, _key: &str) -> AppResult<()> {
    todo!()
}

/// Keeps a value the user filled in; none forgets it.
pub fn set_value(
    _conn: &Connection,
    _project_id: &str,
    _name: &ValueName,
    _value: Option<&str>,
) -> AppResult<()> {
    todo!()
}
