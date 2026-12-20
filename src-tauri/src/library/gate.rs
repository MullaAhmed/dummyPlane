//! What a launch asks: whether a shared item may be used in the folder of the launch, as it stands now.

use std::collections::BTreeMap;
use std::path::Path;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::approvals::Approvals;
use super::parts::{At, Installed};
use super::shelf::Item;
use super::{ItemRef, Kind};

/// Why a launch does not go on with a shared item.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Refusal {
    /// The project has it no more.
    Gone,
    Waiting,
    Changed,
    /// Approved in the project's folder, but this folder's copy of what it reads is another.
    FolderDiffers,
    Held,
    NeedsValues,
}

/// An item as a launch takes it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum Resolved {
    Ready {
        fingerprint: String,
        /// With the values the user filled in.
        content: Value,
    },
    Refused {
        why: Refusal,
        item: Option<Box<Item>>,
    },
}

/// What a launch uses of the Library, checked once more where it starts.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Use {
    pub project_id: String,
    pub items: Vec<UsedItem>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct UsedItem {
    #[serde(flatten)]
    pub item: ItemRef,
    /// The one `resolve` answered.
    pub fingerprint: String,
}

pub fn resolve(_kind: Kind, _key: &str, _at: At, _approvals: &Approvals) -> Resolved {
    todo!()
}

/// `Err` says why the launch does not start, in one sentence.
pub fn check(_used: &[UsedItem], _at: At, _approvals: &Approvals) -> Result<(), String> {
    todo!()
}

/// The project's skills a session may have: the approved ones, each with its folder's digest.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Skills {
    allowed: BTreeMap<String, String>,
}

impl Skills {
    pub fn of(_project: &Path, _approvals: &Approvals) -> Skills {
        todo!()
    }

    pub fn allows(&self, name: &str) -> bool {
        self.allowed.contains_key(name)
    }

    /// Whether a session's copy (`skills::session_plugin`) holds approved versions only: a file changed between the check
    /// and the copy is found here.
    pub fn vouches_for(&self, _session_plugin: &Path) -> bool {
        todo!()
    }
}

/// The installed plugins a project's launches turn off: approved here in one version, on this PC in another.
pub fn plugins_off(_approvals: &Approvals, _installed: Installed) -> Vec<String> {
    todo!()
}
