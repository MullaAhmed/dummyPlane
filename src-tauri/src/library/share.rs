//! One of the user's own presets, fleet types or plugins, made into the file others read: what must stay here is left
//! out or refused, and said.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::file::Content;
use super::parts::At;
use super::{ItemRef, Kind};

/// One of the user's own, as the interface holds it.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Own {
    pub kind: Kind,
    pub key: String,
    /// An `AgentPreset`, a `FleetType`, or a plugin's `{ plugin, marketplace, release, description }`.
    pub content: Value,
    /// For a fleet type: the key each local preset is shared under, by its id.
    #[serde(default)]
    pub presets: BTreeMap<String, String>,
}

/// What is wrong, or worth saying, about one place of an item.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum NoteWhat {
    /// Left out: an environment value.
    Value,
    /// Refused: it looks like a key, a token or a password.
    Secret,
    /// Refused: a file that holds secrets by its name.
    SecretFile,
    /// Refused: a fleet type's scratch folder outside `{tmp}`.
    Folder,
    /// Refused: a role's preset that is not in the Library.
    PresetNotShared,
    /// Refused: the file would not read back; `place` says which field.
    Format,
    /// Warned: a path of this PC.
    LocalPath,
    /// Needed by whoever uses it, and not in the project.
    Outside,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Note {
    pub what: NoteWhat,
    pub item: ItemRef,
    /// Where: "instructions", "server github, GITHUB_TOKEN", "server github, argument 3". Never the secret itself.
    pub place: String,
}

/// What sharing or exporting items would write, said before it does.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Notes {
    pub left_out: Vec<Note>,
    /// Anything here: nothing is written.
    pub refused: Vec<Note>,
    pub warned: Vec<Note>,
    pub needs: Vec<Note>,
}

impl Notes {
    pub fn extend(&mut self, other: Notes) {
        self.left_out.extend(other.left_out);
        self.refused.extend(other.refused);
        self.warned.extend(other.warned);
        self.needs.extend(other.needs);
    }
}

/// The file one of the user's own would be, and what is said about it. No content when it cannot be made.
pub fn prepare(_own: &Own) -> (Option<Content>, Notes) {
    todo!()
}

/// What a preset names that is nowhere in the project: whoever uses it must have it.
pub fn outside(_item: &ItemRef, _content: &Content, _at: &At) -> Vec<Note> {
    todo!()
}

/// What an item's file holds that must not travel, and what is worth saying of it.
pub fn review(_item: &ItemRef, _content: &Content) -> Notes {
    todo!()
}
