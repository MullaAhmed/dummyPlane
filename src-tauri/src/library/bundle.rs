//! An export: one JSON file that holds items of the Library, byte for byte, with the items they name. It is read back, and
//! every item in it checked, before it is handed over.

use std::collections::BTreeSet;
use std::path::Path;

use serde::{Deserialize, Serialize};

use super::file::{self, VERSION};
use super::fingerprint::{self, MAX_BYTES, MAX_FILES};
use super::share::{Note, NoteWhat, Notes};
use super::{Held, HeldWhy, ItemRef, Kind, secrets};
use crate::{skills, studio};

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
pub fn pack_skill(project: &Path, key: &str) -> Result<(Packed, Notes), Held> {
    let shown = Kind::Skill.path(key);
    let unreadable = || Held::new(HeldWhy::Unreadable, shown.clone());
    let dir = studio::resolve(project, &shown).map_err(|_| unreadable())?;
    let folder = fingerprint::folder(&dir, &shown)?;
    let item = ItemRef::new(Kind::Skill, key);
    let mut notes = Notes::default();
    let mut files = Vec::new();
    for (path, digest) in folder.files {
        let note = |what| Note {
            what,
            item: item.clone(),
            place: path.clone(),
        };
        if studio::is_loose_secret(&path) {
            notes.refused.push(note(NoteWhat::SecretFile));
            continue;
        }
        let bytes =
            fingerprint::read_within(&dir.join(&path), &format!("{shown}/{path}"), MAX_BYTES)?;
        // What was checked is what is packed.
        if fingerprint::content(&bytes) != digest {
            return Err(unreadable());
        }
        let (text, base64) = match String::from_utf8(bytes) {
            Ok(text) => {
                if secrets::in_text(&text) {
                    notes.refused.push(note(NoteWhat::Secret));
                } else if secrets::names_a_local_path(&text) {
                    notes.warned.push(note(NoteWhat::LocalPath));
                }
                (Some(text), None)
            }
            Err(binary) => (None, Some(encode(binary.as_bytes()))),
        };
        files.push(PackedFile { path, text, base64 });
    }
    Ok((
        Packed {
            kind: Kind::Skill,
            key: key.to_string(),
            files,
        },
        notes,
    ))
}

const DIGITS: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

fn encode(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let word = chunk.iter().enumerate().fold(0u32, |word, (at, byte)| {
            word | u32::from(*byte) << (16 - 8 * at)
        });
        for at in 0..4 {
            out.push(if at <= chunk.len() {
                DIGITS[(word >> (18 - 6 * at)) as usize & 63] as char
            } else {
                '='
            });
        }
    }
    out
}

/// None for anything `encode` would not have written: one text for one file.
fn decode(text: &str) -> Option<Vec<u8>> {
    let mut out = Vec::with_capacity(text.len() / 4 * 3);
    let (mut word, mut bits) = (0u32, 0);
    for byte in text.trim_end_matches('=').bytes() {
        let digit = DIGITS.iter().position(|d| *d == byte)? as u32;
        word = word << 6 | digit;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((word >> bits) as u8);
            word &= (1 << bits) - 1;
        }
    }
    (encode(&out) == text).then_some(out)
}

impl PackedFile {
    pub(super) fn bytes(&self) -> Option<Vec<u8>> {
        match (&self.text, &self.base64) {
            (Some(text), None) => Some(text.clone().into_bytes()),
            (None, Some(base64)) => decode(base64),
            _ => None,
        }
    }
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
pub fn write(items: Vec<Packed>) -> Result<Vec<u8>, String> {
    let bundle = Bundle {
        format: FORMAT.into(),
        version: VERSION,
        items,
    };
    let bytes = serde_json::to_vec_pretty(&bundle).map_err(|err| err.to_string())?;
    if bytes.len() as u64 > MAX_BUNDLE_BYTES {
        return Err(format!(
            "This export is over {} MB. Export fewer items.",
            MAX_BUNDLE_BYTES / 1024 / 1024
        ));
    }
    Ok(bytes)
}

/// An export's items; `Err` when the file is no export, in words.
pub fn read(bytes: &[u8]) -> Result<Bundle, String> {
    #[derive(Deserialize)]
    struct Head {
        format: String,
        version: u32,
    }
    const NO_EXPORT: &str = "This file is not an export of a Library.";
    let head: Head = serde_json::from_slice(bytes).map_err(|_| NO_EXPORT)?;
    if head.format != FORMAT {
        return Err(NO_EXPORT.into());
    }
    if head.version > VERSION {
        return Err(
            "This file comes from a newer dummyPlane. Update dummyPlane to bring it in.".into(),
        );
    }
    let bundle: Bundle = serde_json::from_slice(bytes)
        .map_err(|err| format!("This file is damaged, or was changed by hand: {err}."))?;
    let mut seen = BTreeSet::new();
    for item in &bundle.items {
        if !skills::is_valid_name(&item.key) || !seen.insert((item.kind, item.key.as_str())) {
            return Err(format!(
                "This file holds an item it cannot hold: {} {}.",
                item.kind.word(),
                item.key.chars().take(80).collect::<String>()
            ));
        }
    }
    Ok(bundle)
}

/// An item inside an export.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Inside {
    pub kind: Kind,
    pub key: String,
    pub name: String,
    pub description: String,
    /// Its files, from its folder.
    pub files: Vec<String>,
    /// Why it would not be taken.
    pub held: Option<Held>,
}

/// What an export holds, each item checked. Nothing is written.
pub fn inside(bundle: &Bundle) -> Vec<Inside> {
    bundle
        .items
        .iter()
        .map(|packed| {
            let opened = open(packed);
            let (name, description) = opened
                .as_ref()
                .map(|opened| (opened.name.clone(), opened.description.clone()))
                .unwrap_or_else(|_| (packed.key.clone(), String::new()));
            Inside {
                kind: packed.kind,
                key: packed.key.clone(),
                name,
                description,
                files: packed.files.iter().map(|file| file.path.clone()).collect(),
                held: opened.err(),
            }
        })
        .collect()
}

/// An item of an export, checked: every path stays in its folder, and it reads as its kind.
struct Opened {
    name: String,
    description: String,
}

fn open(packed: &Packed) -> Result<Opened, Held> {
    let wrong = |subject: &str| Held::new(HeldWhy::Format, subject);
    if packed.files.len() > MAX_FILES {
        return Err(Held::new(HeldWhy::TooBig, &packed.key));
    }
    let mut seen = BTreeSet::new();
    let mut files = Vec::new();
    let mut size = 0;
    for file in &packed.files {
        let plain = !file.path.contains('\\')
            && !file.path.chars().any(char::is_control)
            && file
                .path
                .split('/')
                .all(|part| studio::is_plain_name(part) && !part.eq_ignore_ascii_case(".git"));
        // Two names that are one file on Windows: the second would replace the first.
        if !plain || !seen.insert(file.path.to_lowercase()) {
            return Err(wrong(&file.path));
        }
        let bytes = file.bytes().ok_or_else(|| wrong(&file.path))?;
        size += bytes.len() as u64;
        if size > MAX_BYTES {
            return Err(Held::new(HeldWhy::TooBig, &packed.key));
        }
        files.push((file.path.clone(), bytes));
    }
    if packed.kind == Kind::Skill {
        let text = files
            .iter()
            .find(|(path, _)| path == skills::SKILL_FILE)
            .filter(|(_, bytes)| bytes.len() as u64 <= skills::MAX_SKILL_BYTES)
            .and_then(|(_, bytes)| std::str::from_utf8(bytes).ok())
            .ok_or_else(|| wrong(skills::SKILL_FILE))?;
        let (name, description, _) = skills::parse(text);
        return Ok(Opened {
            name: name.unwrap_or_else(|| packed.key.clone()),
            description: description.unwrap_or_default(),
        });
    }
    let content = match files.as_slice() {
        [(path, bytes)] if *path == format!("{}.json", packed.key) => {
            file::read(packed.kind, bytes)?
        }
        _ => return Err(wrong("files")),
    };
    Ok(Opened {
        name: content.name().to_string(),
        description: content.description().to_string(),
    })
}
