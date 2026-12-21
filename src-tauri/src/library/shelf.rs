//! The Library of one project, looked at from one folder: each shared item, its fingerprint, and what it lacks. Looking
//! changes nothing, and nothing looked at here is used: a shared item reaches no launch before the user can approve it
//! (docs/design/library.md, "How approval works").

use std::cell::RefCell;
use std::collections::BTreeMap;

use serde::Serialize;
use serde_json::Value;

use super::file::Content;
use super::fingerprint::{self, Part, What};
use super::parts::{self, At, Body, Found};
use super::setup::Piece;
use super::share::{self, Need, NeedKind};
use super::waiting::Approval;
use super::{Held, HeldWhy, ItemRef, Kind, shared_id};
use crate::agents::extensions::{ClaudeExtensions, ExtensionItem};

/// Another item of the Library that this one names.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct With {
    pub kind: Kind,
    pub key: String,
    pub name: String,
}

/// A value a preset's author left out of one of its servers.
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
    /// None while it is held.
    pub fingerprint: Option<String>,
    /// What it would run or read: all the fingerprint covers.
    pub parts: Vec<Part>,
    /// Every item of the Library it names, those its own items name included.
    pub with: Vec<With>,
    /// The Library's skills it names that the project does not have.
    pub missing_items: Vec<ItemRef>,
    pub missing_values: Vec<MissingValue>,
    /// What it names that is not in the project, so that each PC must have it.
    pub needs: Vec<Need>,
    /// Why it cannot be checked, and so will not be usable.
    pub held: Option<Held>,
    /// What it holds, as the interface reads one of the user's own; a skill's is its SKILL.md's text. Null while its file
    /// does not read.
    pub content: Value,
    /// The SHA-256 of its file, for a write that must not go over another's; none for a skill.
    pub file_digest: Option<String>,
    /// A plugin's version on this PC; none when it is not installed.
    pub installed: Option<String>,
    /// What an approval of it keeps: all it covers, the items it names included.
    #[serde(skip)]
    pub pieces: Vec<Piece>,
    /// Whether the user approved it as it stands; none while it is held. Said by whoever knows the approvals.
    pub approval: Option<Approval>,
}

impl Item {
    /// Says which of its `needs` this PC has, from what a Claude agent of the project would find installed. Another CLI's
    /// preset keeps them unknown.
    pub fn on_this_pc(&mut self, installed: &ClaudeExtensions) {
        if self.content["agent"] != "claude" {
            return;
        }
        for need in &mut self.needs {
            let list: &[ExtensionItem] = match need.kind {
                NeedKind::Skill => &installed.skills,
                NeedKind::Subagent => &installed.agents,
                NeedKind::Plugin => &installed.plugins,
                NeedKind::McpServer => &installed.mcp,
            };
            need.here = Some(list.iter().any(|one| one.id == need.name));
        }
    }
}

/// One project's Library.
pub struct Shelf<'a> {
    at: At<'a>,
    /// Each item read once for one look at the whole.
    read: RefCell<BTreeMap<ItemRef, Option<Result<Read, Held>>>>,
}

/// An item read from the disk, with every item of the Library it names, theirs included.
#[derive(Clone)]
struct Read {
    found: Found,
    names: Vec<ItemRef>,
    missing: Vec<ItemRef>,
    fingerprint: String,
    pieces: Vec<Piece>,
}

impl<'a> Shelf<'a> {
    pub fn new(at: At<'a>) -> Shelf<'a> {
        Shelf {
            at,
            read: RefCell::default(),
        }
    }

    /// Every shared item, by kind then key.
    pub fn list(&self) -> Vec<Item> {
        Kind::ALL
            .into_iter()
            .flat_map(|kind| {
                parts::keys(kind, self.at.project)
                    .into_iter()
                    .filter_map(move |key| self.look(kind, &key))
            })
            .collect()
    }

    pub fn look(&self, kind: Kind, key: &str) -> Option<Item> {
        let read = self.read(kind, key)?;
        let mut item = Item {
            kind,
            key: key.to_string(),
            id: shared_id(kind, key),
            name: key.to_string(),
            description: String::new(),
            path: kind.path(key),
            fingerprint: None,
            parts: Vec::new(),
            with: Vec::new(),
            missing_items: Vec::new(),
            missing_values: Vec::new(),
            needs: Vec::new(),
            held: None,
            content: Value::Null,
            file_digest: self.file_digest(kind, key),
            installed: None,
            pieces: Vec::new(),
            approval: None,
        };
        let read = match read {
            Ok(read) => read,
            Err(held) => {
                item.held = Some(held);
                return Some(item);
            }
        };
        match &read.found.body {
            Body::File(content) => {
                item.name = content.name().to_string();
                item.description = content.description().to_string();
                item.content = content.as_own(key, &BTreeMap::new());
                item.missing_values = content
                    .values_left_out()
                    .into_iter()
                    .map(|(server, name)| MissingValue { server, name })
                    .collect();
                // One of the Library's own skills is in `missing_items`.
                item.needs = share::outside(content, &self.at)
                    .into_iter()
                    .filter(|need| !need.name.starts_with("dummyplane:"))
                    .collect();
                if let Content::Plugin(plugin) = &**content {
                    item.installed = (self.at.installed)(&plugin.plugin);
                }
            }
            Body::Skill(text) => {
                let (name, description, _) = crate::skills::parse(text);
                item.name = name.unwrap_or_else(|| key.to_string());
                item.description = description.unwrap_or_default();
                item.content = Value::String(text.clone());
            }
        }
        item.with = read
            .names
            .iter()
            .filter_map(|named| {
                let with = self.look(named.kind, &named.key)?;
                Some(With {
                    kind: with.kind,
                    key: with.key,
                    name: with.name,
                })
            })
            .collect();
        item.missing_items = read.missing;
        item.fingerprint = Some(read.fingerprint);
        item.pieces = read.pieces;
        item.parts = read.found.parts;
        Some(item)
    }

    /// The digest of the file itself, read even when what it holds does not read: it can still be replaced.
    fn file_digest(&self, kind: Kind, key: &str) -> Option<String> {
        if kind == Kind::Skill {
            return None;
        }
        let path = crate::studio::resolve(self.at.project, &kind.path(key)).ok()?;
        fingerprint::file(&path, key).ok()
    }

    fn read(&self, kind: Kind, key: &str) -> Option<Result<Read, Held>> {
        let item = ItemRef::new(kind, key);
        if let Some(read) = self.read.borrow().get(&item) {
            return read.clone();
        }
        let read = parts::find(kind, key, &self.at)
            .map(|found| found.and_then(|found| self.with(&item, found)));
        self.read.borrow_mut().insert(item, read.clone());
        read
    }

    /// `found` with the fingerprints of the items it names. The kinds never name each other in a circle: a fleet type
    /// names presets, a preset names skills.
    fn with(&self, item: &ItemRef, mut found: Found) -> Result<Read, Held> {
        let mut names: Vec<ItemRef> = Vec::new();
        let mut missing: Vec<ItemRef> = Vec::new();
        let mut pieces: Vec<Piece> = found
            .parts
            .iter()
            .flat_map(|part| part.pieces.clone())
            .collect();
        for named in &found.names {
            match self.read(named.kind, &named.key) {
                // A preset goes without a skill it names and lacks, as one of the user's own does. A fleet type does not go
                // without a preset: its role would run on everything installed.
                None if named.kind == Kind::Skill => missing.push(named.clone()),
                None => return Err(Held::new(HeldWhy::MissingItem, &named.key)),
                Some(Err(held)) => return Err(held),
                Some(Ok(read)) => {
                    found.parts.push(Part {
                        what: What::Library,
                        name: named.key.clone(),
                        path: Some(named.kind.path(&named.key)),
                        digest: read.fingerprint,
                        files: Vec::new(),
                        pieces: Vec::new(),
                    });
                    pieces.extend(read.pieces);
                    names.push(named.clone());
                    names.extend(read.names);
                    missing.extend(read.missing);
                }
            }
        }
        // Presets before the skills they name.
        names.sort_by(|a, b| b.kind.cmp(&a.kind).then_with(|| a.key.cmp(&b.key)));
        names.dedup();
        missing.sort();
        missing.dedup();
        pieces.sort();
        pieces.dedup();
        Ok(Read {
            fingerprint: fingerprint::of(item.kind, &item.key, &found.parts),
            found,
            names,
            missing,
            pieces,
        })
    }
}
