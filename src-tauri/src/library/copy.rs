//! "Add to mine": a shared preset or fleet type as the user approved it, to be copied among their own. The very version they
//! were shown, or nothing. It writes nothing: the interface keeps the user's own, and shows them first what they would add.

use serde::Serialize;
use serde_json::Value;

use super::approvals::Known;
use super::shelf::{Item, MissingValue, Shelf};
use super::waiting::{self, Approval};
use super::{ItemRef, Kind};

/// One preset of a copy, as the interface reads one of the user's own, under its shared id.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preset {
    pub key: String,
    pub content: Value,
    /// What its author left out, such as a key: empty in `content`, for the user to fill in.
    pub missing_values: Vec<MissingValue>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Copied {
    /// The preset itself, or each one the fleet type's roles name.
    pub presets: Vec<Preset>,
    pub fleet: Option<Value>,
}

/// The item under the `fingerprint` the user was shown, while it is approved as it stands now; none else.
pub fn of(shelf: &Shelf, known: &Known, item: &ItemRef, fingerprint: &str) -> Option<Copied> {
    let found = shelf.look(item.kind, &item.key)?;
    if found.fingerprint.as_deref() != Some(fingerprint)
        || waiting::approval(&found, known) != Some(Approval::Approved)
    {
        return None;
    }
    let preset = |found: Item| Preset {
        key: found.key,
        content: found.content,
        missing_values: found.missing_values,
    };
    match item.kind {
        Kind::Preset => Some(Copied {
            presets: vec![preset(found)],
            fleet: None,
        }),
        // An approval of it covers the presets it names, and the shelf reads each once.
        Kind::Fleet => Some(Copied {
            presets: (found.with.iter())
                .filter(|with| with.kind == Kind::Preset)
                .map(|with| shelf.look(Kind::Preset, &with.key).map(preset))
                .collect::<Option<_>>()?,
            fleet: Some(found.content),
        }),
        Kind::Plugin | Kind::Skill => None,
    }
}
