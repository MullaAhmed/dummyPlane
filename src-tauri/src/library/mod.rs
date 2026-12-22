//! The project's Library (docs/design/library.md): the plugins, skills, agent presets and fleet types its people share
//! as files of the project.
//!
//! It lists them (`shelf`), says what each would run or read as one fingerprint (`fingerprint`, over what `parts` finds),
//! makes the files (`file`, `share`), exports them (`bundle`) and brings an export in (`bring`). Beside it, what the agents' programs load of the project
//! by themselves (`setup`, its settings one by one in `settings`).
//!
//! What somebody else wrote does nothing until the user approved that very version: `waiting` says what waits and takes the
//! approval, `approvals` keeps it, `before` is the first day and `made` what the user saves in this app. `hold` is what a start
//! goes without meanwhile, and `carry` what goes with it all the same.

pub mod acts;
pub mod approvals;
pub mod before;
pub mod bring;
pub mod bundle;
pub mod carry;
pub mod copy;
pub mod file;
pub mod fingerprint;
pub mod folders;
pub mod hold;
pub mod looks;
pub mod made;
pub mod origin;
pub mod parts;
pub mod secrets;
pub mod settings;
pub mod setup;
pub mod share;
pub mod shelf;
pub mod waiting;

#[cfg(test)]
mod approval_tests;
#[cfg(test)]
mod claude_names;
#[cfg(test)]
mod hold_tests;
#[cfg(test)]
mod start_tests;
#[cfg(test)]
mod take_back_tests;
#[cfg(test)]
mod tests;

use serde::{Deserialize, Serialize};

/// What an item is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Plugin,
    Skill,
    Preset,
    Fleet,
}

impl Kind {
    /// In the order a Library lists them.
    pub const ALL: [Kind; 4] = [Kind::Plugin, Kind::Skill, Kind::Preset, Kind::Fleet];

    pub fn word(self) -> &'static str {
        match self {
            Kind::Plugin => "plugin",
            Kind::Skill => "skill",
            Kind::Preset => "preset",
            Kind::Fleet => "fleet",
        }
    }

    /// The folder of the project that holds this kind, as the user sees it.
    pub fn folder(self) -> &'static str {
        match self {
            Kind::Plugin => ".dummyplane/library/plugins",
            Kind::Skill => ".dummyplane/skills",
            Kind::Preset => ".dummyplane/library/presets",
            Kind::Fleet => ".dummyplane/library/fleets",
        }
    }

    /// The item's path in the project: its file, or a skill's folder.
    pub fn path(self, key: &str) -> String {
        match self {
            Kind::Skill => format!("{}/{key}", self.folder()),
            _ => format!("{}/{key}.json", self.folder()),
        }
    }
}

/// The id a shared item goes by in the interface: never one a local preset or fleet type can have (theirs are UUIDs).
pub fn shared_id(kind: Kind, key: &str) -> String {
    format!("shared:{}:{key}", kind.word())
}

/// One item, as a command names it.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub struct ItemRef {
    pub kind: Kind,
    pub key: String,
}

impl ItemRef {
    pub fn new(kind: Kind, key: &str) -> ItemRef {
        ItemRef {
            kind,
            key: key.to_string(),
        }
    }
}

/// Why an item cannot be checked, and so cannot be approved nor used: never skipped in silence.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum HeldWhy {
    /// A link (a symbolic link, a junction) inside it, or one that leaves the repository.
    Link,
    /// A `.git` inside it: nothing git brings, and nothing the fingerprint could follow.
    NestedGit,
    /// More files or bytes than one check reads.
    TooBig,
    /// A file that cannot be read, or whose name is not text.
    Unreadable,
    /// Its file does not hold what its kind holds; `subject` says what.
    Format,
    /// Its file was written by a newer dummyPlane.
    Newer,
    /// It names an item of the Library that is not there.
    MissingItem,
    /// A fleet type's folder that would open a place of this PC to its agents.
    Folder,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Held {
    pub why: HeldWhy,
    /// What it is about: a path of the project, a field, an item's key.
    pub subject: String,
}

impl Held {
    pub fn new(why: HeldWhy, subject: impl Into<String>) -> Held {
        Held {
            why,
            subject: subject.into(),
        }
    }
}
