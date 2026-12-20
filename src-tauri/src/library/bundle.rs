//! An export: one JSON file that holds items of the Library, byte for byte, with the items they name. Read back, each is
//! written where the Library keeps it, and waits for the user's approval like anything else that is there.

use std::path::Path;

use serde::{Deserialize, Serialize};

use super::share::Notes;
use super::{Held, ItemRef, Kind};

pub const FORMAT: &str = "dummyplane.library";
/// An export past this is not written, nor read.
pub const MAX_BUNDLE_BYTES: u64 = 96 * 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Bundle {
    pub format: String,
    pub version: u32,
    pub items: Vec<Packed>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Packed {
    pub kind: Kind,
    pub key: String,
    /// A skill's files from its folder; another kind's one file, `<key>.json`.
    pub files: Vec<PackedFile>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PackedFile {
    pub path: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    /// For a file that is not text.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base64: Option<String>,
}

/// A skill of the project, whole, with what of it must not travel.
pub fn pack_skill(_project: &Path, _key: &str) -> Result<(Packed, Notes), Held> {
    todo!()
}

/// An item kept in one file.
pub fn pack_text(kind: Kind, key: &str, text: String) -> Packed {
    Packed {
        kind,
        key: key.to_string(),
        files: vec![PackedFile {
            path: format!("{key}.json"),
            text: Some(text),
            base64: None,
        }],
    }
}

/// The bytes of an export of these items.
pub fn write(_items: Vec<Packed>) -> Result<Vec<u8>, String> {
    todo!()
}

/// How an item of a file stands against the project's own of that key.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Beside {
    New,
    /// The very same is there already.
    Same,
    /// Another of that key is there: it is not written over.
    Other,
}

/// An item of a file, before it is brought in.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Incoming {
    pub kind: Kind,
    pub key: String,
    pub name: String,
    pub description: String,
    pub files: Vec<String>,
    pub beside: Beside,
    /// Why it cannot be brought in.
    pub held: Option<Held>,
}

/// An export's items; `Err` when the file is no export, in words.
pub fn read(_bytes: &[u8]) -> Result<Bundle, String> {
    todo!()
}

/// Each item of an export beside what the project has.
pub fn incoming(_project: &Path, _bundle: &Bundle) -> Vec<Incoming> {
    todo!()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Brought {
    Added,
    Same,
    /// Another of that key is there: it stays as it is.
    Exists,
    Held,
    /// The file has no such item.
    NotInFile,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct BroughtItem {
    #[serde(flatten)]
    pub item: ItemRef,
    pub outcome: Brought,
}

/// Writes the items the user chose into the project, never over one that is there. It approves nothing.
pub fn bring_in(
    _project: &Path,
    _bundle: &Bundle,
    _chosen: &[ItemRef],
) -> Result<Vec<BroughtItem>, String> {
    todo!()
}
