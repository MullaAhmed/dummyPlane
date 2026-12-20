//! Bringing an export in: what it holds is shown first, then the items the user chose are written where the project keeps
//! them. Nothing there is ever replaced, and nothing is approved: each waits for the user like any file somebody else wrote
//! (`super::waiting`, `super::hold`).

use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;

use serde::Serialize;

use super::bundle::{self, Bundle, Inside, MAX_BUNDLE_BYTES, Packed};
use super::fingerprint::{self, MAX_BYTES, sha256};
use super::{ItemRef, Kind};
use crate::studio;

/// What the project has under an item's key.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum There {
    Nothing,
    /// The very same item.
    Same,
    /// Another one, or something that cannot be read: it stays as it is, and the export's is not taken.
    Other,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Arriving {
    #[serde(flatten)]
    pub inside: Inside,
    pub there: There,
}

/// An export as the user is shown it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Looked {
    /// Of the file's bytes: hand it back to bring in what was shown, and nothing else.
    pub digest: String,
    pub items: Vec<Arriving>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Failed {
    pub item: ItemRef,
    pub why: String,
}

/// What became of the chosen items.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct Brought {
    pub written: Vec<ItemRef>,
    /// Something is there under its key already: left as it was.
    pub kept: Vec<ItemRef>,
    pub failed: Vec<Failed>,
}

/// The bytes of the export the user picked.
pub fn read_file(path: &Path) -> Result<Vec<u8>, String> {
    if !path.is_absolute() {
        return Err("This file could not be read.".into());
    }
    fingerprint::read_within(path, "the export", MAX_BUNDLE_BYTES)
        .map_err(|_| "This file could not be read, or is too large for an export.".to_string())
}

/// What an export holds, and what the project has of it. Nothing is written.
pub fn look(project: &Path, bytes: &[u8]) -> Result<Looked, String> {
    let bundle = bundle::read(bytes)?;
    let items = bundle::inside(&bundle)
        .into_iter()
        .zip(&bundle.items)
        .map(|(inside, packed)| Arriving {
            inside,
            there: there(project, packed),
        })
        .collect();
    Ok(Looked {
        digest: sha256(bytes),
        items,
    })
}

/// Writes the `chosen` items of the export that was shown (`digest`).
pub fn bring(
    project: &Path,
    bytes: &[u8],
    digest: &str,
    chosen: &[ItemRef],
) -> Result<Brought, String> {
    if sha256(bytes) != digest {
        return Err("This file changed since it was shown. Look at it again.".into());
    }
    let bundle = bundle::read(bytes)?;
    let shown = bundle::inside(&bundle);
    let mut brought = Brought::default();
    for item in chosen.iter().collect::<BTreeSet<_>>() {
        let failed = |why: &str| Failed {
            item: item.clone(),
            why: why.to_string(),
        };
        let Some((packed, inside)) = of(&bundle, &shown, item) else {
            brought.failed.push(failed("The export does not hold it."));
            continue;
        };
        if inside.held.is_some() {
            brought.failed.push(failed("It cannot be checked."));
            continue;
        }
        if there(project, packed) != There::Nothing {
            brought.kept.push(item.clone());
            continue;
        }
        match write(project, packed) {
            Ok(true) => brought.written.push(item.clone()),
            Ok(false) => brought.kept.push(item.clone()),
            Err(why) => brought.failed.push(failed(&why)),
        }
    }
    Ok(brought)
}

fn of<'a>(
    bundle: &'a Bundle,
    shown: &'a [Inside],
    item: &ItemRef,
) -> Option<(&'a Packed, &'a Inside)> {
    (bundle.items.iter().zip(shown))
        .find(|(packed, _)| packed.kind == item.kind && packed.key == item.key)
}

/// The digest of each file an item brings.
fn digests(packed: &Packed) -> Option<BTreeMap<String, String>> {
    (packed.files.iter())
        .map(|file| Some((file.path.clone(), fingerprint::content(&file.bytes()?))))
        .collect()
}

fn there(project: &Path, packed: &Packed) -> There {
    let shown = packed.kind.path(&packed.key);
    let Ok(path) = studio::resolve(project, &shown) else {
        return There::Other;
    };
    if path.symlink_metadata().is_err() {
        return There::Nothing;
    }
    let held: Option<BTreeMap<String, String>> = if packed.kind == Kind::Skill {
        fingerprint::folder(&path, &shown)
            .ok()
            .map(|folder| folder.files.into_iter().collect())
    } else {
        fingerprint::read_within(&path, &shown, MAX_BYTES)
            .ok()
            .map(|bytes| {
                BTreeMap::from([(format!("{}.json", packed.key), fingerprint::content(&bytes))])
            })
    };
    if held.is_some() && held == digests(packed) {
        There::Same
    } else {
        There::Other
    }
}

/// Writes an item whole or not at all: beside its place first, then under its name. False: something came there meanwhile.
fn write(project: &Path, packed: &Packed) -> Result<bool, String> {
    let said = |err: std::io::Error| err.to_string();
    let shown = packed.kind.path(&packed.key);
    let place = studio::resolve(project, &shown)?;
    let aside_shown = format!(".dummyplane/library/arriving-{}", uuid::Uuid::new_v4());
    let aside = studio::resolve(project, &aside_shown)?;
    std::fs::create_dir_all(&aside).map_err(said)?;
    let moved = (|| {
        for file in &packed.files {
            let bytes = file.bytes().ok_or("it cannot be read")?;
            let to = studio::resolve(project, &format!("{aside_shown}/{}", file.path))?;
            if let Some(folder) = to.parent() {
                std::fs::create_dir_all(folder).map_err(said)?;
            }
            std::fs::write(&to, bytes).map_err(said)?;
        }
        if let Some(folder) = place.parent() {
            std::fs::create_dir_all(folder).map_err(said)?;
        }
        // Checked again once its folder exists, and that nothing took its name.
        if studio::resolve(project, &shown)? != place || place.symlink_metadata().is_ok() {
            return Ok(false);
        }
        let from = match packed.kind {
            Kind::Skill => aside.clone(),
            _ => aside.join(format!("{}.json", packed.key)),
        };
        std::fs::rename(from, &place).map_err(said)?;
        Ok(true)
    })();
    // A skill's folder is the one that moved; what is left is this call's own.
    if aside.symlink_metadata().is_ok()
        && let Err(err) = std::fs::remove_dir_all(&aside)
    {
        log::warn!("{aside_shown} could not be removed: {err}");
    }
    moved
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::super::acts::{self, Chosen};
    use super::super::approval_tests::{Pc, put};
    use super::super::bundle::PackedFile;
    use super::*;

    const SKILL: &str = "---\nname: steps\ndescription: d\n---\nDo it.\n";
    const LOGO: [u8; 4] = [0, 159, 146, 255];

    fn preset() -> String {
        json!({ "format": "dummyplane.preset", "version": 1, "name": "Reviewer", "agent": "claude", "skills": ["dummyplane:steps"] })
            .to_string()
    }

    /// An export of a project with a preset and the skill it names.
    fn export() -> Vec<u8> {
        let from = tempfile::tempdir().unwrap();
        put(from.path(), ".dummyplane/skills/steps/SKILL.md", SKILL);
        put(from.path(), ".dummyplane/skills/steps/more/a.txt", "a");
        let logo = from.path().join(".dummyplane/skills/steps/logo.png");
        std::fs::write(logo, LOGO).unwrap();
        put(
            from.path(),
            ".dummyplane/library/presets/reviewer.json",
            &preset(),
        );
        let chosen = Chosen {
            shared: vec![ItemRef::new(Kind::Preset, "reviewer")],
            own: Vec::new(),
        };
        let export = acts::export(from.path(), &chosen, &|_| None).unwrap();
        export.bytes.unwrap_or_else(|| panic!("{:?}", export.notes))
    }

    fn both() -> [ItemRef; 2] {
        [
            ItemRef::new(Kind::Skill, "steps"),
            ItemRef::new(Kind::Preset, "reviewer"),
        ]
    }

    #[test]
    fn what_comes_in_is_the_very_same_and_waits() {
        let bytes = export();
        let pc = Pc::new();
        let looked = look(&pc.project, &bytes).unwrap();
        assert_eq!(looked.items.len(), 2);
        assert!(looked.items.iter().all(|one| one.there == There::Nothing));
        assert!(!pc.project.join(".dummyplane").exists());

        let brought = bring(&pc.project, &bytes, &looked.digest, &both()).unwrap();
        assert_eq!(brought.written, both());
        assert!(brought.kept.is_empty() && brought.failed.is_empty());
        let at = |path: &str| pc.project.join(".dummyplane").join(path);
        assert_eq!(std::fs::read(at("skills/steps/logo.png")).unwrap(), LOGO);
        assert_eq!(
            std::fs::read_to_string(at("skills/steps/more/a.txt")).unwrap(),
            "a"
        );
        assert_eq!(
            std::fs::read_to_string(at("library/presets/reviewer.json")).unwrap(),
            preset()
        );
        // Nothing of the way in is left beside them.
        let left: Vec<_> = std::fs::read_dir(at("library"))
            .unwrap()
            .flatten()
            .collect();
        assert_eq!(left.len(), 1, "{left:?}");
        // No agent gets the skill before the user approves it.
        let waits = pc.look().waits;
        assert!(
            waits.iter().any(|one| one.unit.name == "steps"),
            "{waits:?}"
        );

        // Again: it is all there.
        let looked = look(&pc.project, &bytes).unwrap();
        assert!(looked.items.iter().all(|one| one.there == There::Same));
        let again = bring(&pc.project, &bytes, &looked.digest, &both()).unwrap();
        assert_eq!((again.written.len(), again.kept.len()), (0, 2));
    }

    #[test]
    fn nothing_there_is_replaced_and_only_what_was_shown_and_chosen_comes() {
        let bytes = export();
        let pc = Pc::new();
        pc.put(
            ".dummyplane/skills/steps/SKILL.md",
            "---\nname: mine\n---\n",
        );
        let looked = look(&pc.project, &bytes).unwrap();
        let there: Vec<_> = looked.items.iter().map(|one| one.there).collect();
        assert!(there.contains(&There::Other) && there.contains(&There::Nothing));
        let brought = bring(&pc.project, &bytes, &looked.digest, &both()[..1]).unwrap();
        assert_eq!(brought.kept, both()[..1]);
        let mine = pc.project.join(".dummyplane/skills/steps/SKILL.md");
        assert!(std::fs::read_to_string(mine).unwrap().contains("mine"));
        assert!(!pc.project.join(".dummyplane/library/presets").exists());

        // Another file than the one shown, and an item it does not hold.
        assert!(bring(&pc.project, &bytes, "0", &both()).is_err());
        let other = [ItemRef::new(Kind::Fleet, "audit")];
        let brought = bring(&pc.project, &bytes, &looked.digest, &other).unwrap();
        assert_eq!(brought.failed.len(), 1);
    }

    #[test]
    fn an_item_that_would_leave_its_folder_is_not_written() {
        let file = |path: &str, text: &str| PackedFile {
            path: path.into(),
            text: Some(text.into()),
            base64: None,
        };
        let bytes = bundle::write(vec![Packed {
            kind: Kind::Skill,
            key: "steps".into(),
            files: vec![file("SKILL.md", SKILL), file("../../../out.txt", "x")],
        }])
        .unwrap();
        let pc = Pc::new();
        let looked = look(&pc.project, &bytes).unwrap();
        assert!(looked.items[0].inside.held.is_some());
        let brought = bring(&pc.project, &bytes, &looked.digest, &both()[..1]).unwrap();
        assert_eq!((brought.written.len(), brought.failed.len()), (0, 1));
        assert!(!pc.project.join(".dummyplane").exists() && !pc.base.join("out.txt").exists());
    }
}
