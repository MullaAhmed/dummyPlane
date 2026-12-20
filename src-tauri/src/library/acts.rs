//! What the user does with the Library's files: share one of their own, take one out, export. None of it puts anything in
//! use. Bringing an export in waits for approval (docs/design/library.md): a skill written into `.dummyplane/skills`
//! reaches the project's agents at once.

use std::collections::BTreeSet;
use std::path::Path;

use serde::{Deserialize, Serialize};

use super::bundle::{self, Packed};
use super::fingerprint::{self, What};
use super::parts::{self, At, Body, Installed};
use super::share::{self, Note, NoteWhat, Notes, Own};
use super::shelf::{Item, Shelf};
use super::{ItemRef, Kind};
use crate::skills;
use crate::studio::{self, WriteOutcome};

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum Shared {
    Saved {
        item: Option<Box<Item>>,
        notes: Notes,
    },
    /// Nothing was written: the file there is not the one the user saw. `item` is what is there now.
    Conflict { item: Option<Box<Item>> },
    /// Nothing was written: `notes.refused` says why.
    Refused { notes: Notes },
}

/// Writes one of the user's own into the Library. `expected`: the digest of the file it replaces (`Item::file_digest`),
/// none for a new one.
pub fn share(
    project: &Path,
    own: &Own,
    expected: Option<&str>,
    installed: Installed,
) -> Result<Shared, String> {
    let at = At {
        project,
        folder: project,
        installed,
    };
    let (text, notes) = preview(project, own, installed);
    let Some(text) = text.filter(|_| notes.refused.is_empty()) else {
        return Ok(Shared::Refused { notes });
    };
    let look = || Shelf::new(at).look(own.kind, &own.key).map(Box::new);
    let path = own.kind.path(&own.key);
    let there = studio::version(project, &path)?;
    let digest = there
        .as_ref()
        .and_then(|_| fingerprint::file(&project.join(&path), &path).ok());
    if digest.as_deref() != expected || (there.is_some() && digest.is_none()) {
        return Ok(Shared::Conflict { item: look() });
    }
    match studio::write(project, &path, &text, there.as_deref())? {
        WriteOutcome::Saved { .. } => Ok(Shared::Saved {
            item: look(),
            notes,
        }),
        WriteOutcome::Conflict { .. } => Ok(Shared::Conflict { item: look() }),
    }
}

/// The text sharing it would write, and what it says; nothing is written.
pub fn preview(project: &Path, own: &Own, installed: Installed) -> (Option<String>, Notes) {
    let (content, mut notes) = share::prepare(own);
    if let Some(content) = &content {
        let at = At {
            project,
            folder: project,
            installed,
        };
        let item = ItemRef::new(own.kind, &own.key);
        notes.needs.extend(share::needs_of(&item, content, &at));
    }
    (content.map(|content| content.text()), notes)
}

/// Deletes a shared preset, fleet type or plugin's file, if it still is the one the user saw. False: it is not. A skill is
/// deleted by `skills::delete`.
pub fn unshare(project: &Path, item: &ItemRef, expected: &str) -> Result<bool, String> {
    if item.kind == Kind::Skill || !skills::is_valid_name(&item.key) {
        return Err(format!(
            "not a file of the Library: {} {}",
            item.kind.word(),
            item.key
        ));
    }
    let path = item.kind.path(&item.key);
    let file = studio::resolve(project, &path)?;
    if !fingerprint::file(&file, &path).is_ok_and(|digest| digest == expected) {
        return Ok(false);
    }
    std::fs::remove_file(file).map_err(|err| err.to_string())?;
    Ok(true)
}

/// What an export is made of: items of the Library, and the user's own.
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct Chosen {
    pub shared: Vec<ItemRef>,
    pub own: Vec<Own>,
}

/// An export: its bytes, none when something is refused, the items in it, and what is said of them.
#[derive(Debug, Clone, PartialEq)]
pub struct Export {
    pub bytes: Option<Vec<u8>>,
    pub items: Vec<ItemRef>,
    pub notes: Notes,
}

/// Writes an export where the user said, whole or not at all.
pub fn save_export(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let json = path
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("json"));
    let (Some(folder), true) = (path.parent().filter(|_| path.is_absolute()), json) else {
        return Err("An export is saved as a .json file.".into());
    };
    let partial = folder.join(format!(".{}.partial", uuid::Uuid::new_v4()));
    let saved = std::fs::write(&partial, bytes).and_then(|()| std::fs::rename(&partial, path));
    if saved.is_err() {
        let _ = std::fs::remove_file(&partial);
    }
    saved.map_err(|err| err.to_string())
}

/// An export of `chosen` and of every item of the Library they name.
pub fn export(project: &Path, chosen: &Chosen, installed: Installed) -> Result<Export, String> {
    let at = At {
        project,
        folder: project,
        installed,
    };
    let mut notes = Notes::default();
    let mut packed: Vec<Packed> = Vec::new();
    let mut left: Vec<ItemRef> = chosen.shared.clone();
    let mut seen: BTreeSet<ItemRef> = BTreeSet::new();
    let unread = |item: &ItemRef| Note {
        what: NoteWhat::Unread,
        item: item.clone(),
        place: item.kind.path(&item.key),
    };
    for own in &chosen.own {
        let item = ItemRef::new(own.kind, &own.key);
        let (content, said) = share::prepare(own);
        notes.extend(said);
        let Some(content) = content else { continue };
        notes.needs.extend(share::needs_of(&item, &content, &at));
        left.extend(parts::named_by(&content));
        // The user's own stands for a shared one of its key.
        if seen.insert(item) {
            packed.push(bundle::pack_text(own.kind, &own.key, content.text()));
        }
    }
    while let Some(item) = left.pop() {
        if !seen.insert(item.clone()) {
            continue;
        }
        if item.kind == Kind::Skill {
            if parts::find(Kind::Skill, &item.key, &at).is_none() && !chosen.shared.contains(&item)
            {
                // A skill a preset names and the project lacks: said among what it needs.
                continue;
            }
            match bundle::pack_skill(project, &item.key) {
                Ok((skill, said)) => {
                    notes.extend(said);
                    packed.push(skill);
                }
                Err(_) => notes.refused.push(unread(&item)),
            }
            continue;
        }
        let Some(Ok(found)) = parts::find(item.kind, &item.key, &at) else {
            notes.refused.push(unread(&item));
            continue;
        };
        let Body::File(content) = &found.body else {
            continue;
        };
        notes.extend(share::review(&item, content));
        notes.needs.extend(share::needs_of(&item, content, &at));
        left.extend(found.names.iter().cloned());
        // Its own bytes, as they are on the disk and as they were just read.
        let path = item.kind.path(&item.key);
        let text = fingerprint::read_within(&project.join(&path), &path, fingerprint::MAX_BYTES)
            .ok()
            .filter(|bytes| {
                let digest = fingerprint::content(bytes);
                found
                    .parts
                    .iter()
                    .any(|part| part.what == What::Item && part.digest == digest)
            })
            .and_then(|bytes| String::from_utf8(bytes).ok());
        match text {
            Some(text) => packed.push(bundle::pack_text(item.kind, &item.key, text)),
            None => notes.refused.push(unread(&item)),
        }
    }
    packed.sort_by(|a, b| (a.kind, &a.key).cmp(&(b.kind, &b.key)));
    let items: Vec<ItemRef> = packed
        .iter()
        .map(|one| ItemRef::new(one.kind, &one.key))
        .collect();
    let bytes = if notes.refused.is_empty() && !items.is_empty() {
        let bytes = bundle::write(packed)?;
        // Read back as whoever gets it will: an export that would be refused there is not handed over.
        for inside in bundle::inside(&bundle::read(&bytes)?) {
            if let Some(held) = inside.held {
                return Err(format!(
                    "{} {} cannot be exported: {}.",
                    inside.kind.word(),
                    inside.key,
                    held.subject
                ));
            }
        }
        Some(bytes)
    } else {
        None
    };
    Ok(Export {
        bytes,
        items,
        notes,
    })
}
