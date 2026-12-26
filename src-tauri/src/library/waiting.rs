//! What waits for the user in one folder, and the only two things that change it: approving and starting without. Both take
//! the fingerprint of each thing as the user was shown it, compute it again from the disk, and do nothing at all when one
//! differs (docs/design/library.md, "Why an agent cannot approve").

use std::collections::{BTreeSet, HashMap, HashSet};
use std::path::Path;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::approvals::{Approvals, How, Known, text_before};
use super::parts::{At, Installed};
use super::setup::{self, Piece, Program, Setup, Unit};
use super::shelf::{Item, Shelf};
use super::{Kind, before};
use crate::db::Db;
use crate::error::AppResult;
use crate::skills::Source;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Change {
    /// Nothing was ever approved there.
    New,
    Changed,
}

/// One file of a thing that is not approved.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct FileWaits {
    pub path: String,
    pub change: Change,
}

/// A thing that is not approved as it stands.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Waits {
    #[serde(flatten)]
    pub unit: Unit,
    pub change: Change,
    /// The user started without this very version: not asked about again.
    pub declined: bool,
    /// Its files that are not approved: of a skill, or the script a hook names.
    pub files: Vec<FileWaits>,
    /// Of those, how many no screen can show: too long, no text, or one that may hold a secret. Counted for a screen alone
    /// (`unshown_counted`).
    pub unshown: usize,
}

/// What waits in one folder.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Waiting {
    /// What runs programs or gives rights first.
    pub waits: Vec<Waits>,
    /// Whether the user is asked, when they start the program looked for: something of its setup waits that can be
    /// approved and was not declined.
    pub ask: bool,
    /// The app could not read its own approvals: nothing but what was approved since it started counts.
    pub fault: bool,
    /// Whether the subfolders' skills were looked for, all of them.
    pub subfolders: bool,
    /// They were not, as git did not say which there are (`Setup::unanswered`): there may be some nobody was asked about.
    pub unanswered: bool,
}

/// What waits in `folder`, and the whole look it comes from.
pub fn look(
    approvals: &Approvals,
    db: &Db,
    project_id: &str,
    project: &Path,
    folder: &Path,
    program: Option<Program>,
) -> (Waiting, Setup) {
    let settled = before::settle(approvals, db, project_id);
    let (known, read) = approvals.of(db, project_id);
    let setup = setup::look(project, folder, false);
    (compare(&setup, &known, read && settled, program), setup)
}

fn compare(setup: &Setup, known: &Known, read: bool, program: Option<Program>) -> Waiting {
    let waits: Vec<Waits> = setup
        .units
        .iter()
        .filter(|unit| !stands(unit.held.is_some(), &unit.pieces, known))
        .map(|unit| waits_of(unit, known))
        .collect();
    Waiting {
        ask: waits.iter().any(|one| {
            !one.declined
                && one.unit.held.is_none()
                && program.is_none_or(|program| one.unit.programs.contains(&program))
        }),
        waits,
        fault: !read,
        subfolders: setup.subfolders,
        unanswered: setup.unanswered,
    }
}

fn stands(held: bool, pieces: &[Piece], known: &Known) -> bool {
    !held && pieces.iter().all(|piece| known.approves(piece))
}

fn waits_of(unit: &Unit, known: &Known) -> Waits {
    let left: Vec<&Piece> = unit
        .pieces
        .iter()
        .filter(|piece| !known.approves(piece))
        .collect();
    let change = |known_there: bool| {
        if known_there {
            Change::Changed
        } else {
            Change::New
        }
    };
    // A skill with one new file is a changed skill: any piece it has that was approved says it was there.
    let was_there = unit
        .pieces
        .iter()
        .any(|piece| known.approves(piece) || known.knows_place(piece));
    Waits {
        change: change(was_there),
        declined: unit.held.is_none() && left.iter().all(|piece| known.declines(piece)),
        files: left
            .iter()
            .filter(|piece| piece.entry.is_empty())
            .map(|piece| FileWaits {
                path: piece.path.clone(),
                change: change(known.knows_place(piece)),
            })
            .collect(),
        unshown: 0,
        unit: unit.clone(),
    }
}

/// The same, saying how many files of each thing the user could not be shown: a yes is for what was read.
pub fn unshown_counted(mut waiting: Waiting, project: &Path, folder: &Path) -> Waiting {
    for one in &mut waiting.waits {
        let waits = |piece: &&Piece| one.files.iter().any(|file| file.path == piece.path);
        one.unshown = (one.unit.pieces.iter())
            .filter(waits)
            .filter(|piece| setup::text_of(project, folder, piece).is_none())
            .count();
    }
    waiting
}

/// Where an item of the Library stands: none while it is held.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Approval {
    Approved,
    Waiting,
    /// Approved in another version.
    Changed,
}

pub fn approval(item: &Item, known: &Known) -> Option<Approval> {
    if item.held.is_some() {
        return None;
    }
    let own = item.pieces.iter().filter(|piece| {
        piece.path == item.path || piece.path.starts_with(&format!("{}/", item.path))
    });
    Some(if stands(false, &item.pieces, known) {
        Approval::Approved
    } else if own.into_iter().any(|piece| known.knows_place(piece)) {
        Approval::Changed
    } else {
        Approval::Waiting
    })
}

/// One thing as the user was shown it: a unit's id, or an item's (`shared:<kind>:<key>`), with its fingerprint.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct Chosen {
    pub id: String,
    pub fingerprint: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum Outcome {
    /// `saved`: false when the app could not write it, so that it counts only until it closes.
    Done { saved: bool, now: Waiting },
    /// Nothing was done: something is not what was shown. `now` is what is there.
    Changed { now: Waiting },
}

/// What the user decides of what they were shown.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Decision {
    Approve,
    /// "Start without them".
    StartWithout,
}

/// Where a decision is taken.
#[derive(Clone, Copy)]
pub struct Where<'a> {
    pub project_id: &'a str,
    pub project: &'a Path,
    pub folder: &'a Path,
    pub program: Option<Program>,
    pub installed: Installed<'a>,
}

/// Approves what was chosen, or remembers that the user started without it: all of it, or nothing when any of it is not
/// what the user was shown.
pub fn decide(
    approvals: &Approvals,
    db: &Db,
    at: Where,
    chosen: &[Chosen],
    decision: Decision,
) -> Outcome {
    let settled = before::settle(approvals, db, at.project_id);
    let keep = decision == Decision::Approve;
    let setup = setup::look(at.project, at.folder, keep);
    let shelf = Shelf::new(At {
        project: at.project,
        folder: at.folder,
        installed: at.installed,
    });
    let answer = |setup: &Setup| {
        let (known, read) = approvals.of(db, at.project_id);
        compare(setup, &known, read && settled, at.program)
    };
    let mut pieces: BTreeSet<Piece> = BTreeSet::new();
    for one in chosen {
        let found = setup
            .units
            .iter()
            .find(|unit| unit.id == one.id)
            .map(|unit| (unit.fingerprint.clone(), unit.pieces.clone()))
            .or_else(|| {
                let item = item_of(&shelf, &one.id)?;
                Some((item.fingerprint, item.pieces))
            });
        match found {
            Some((Some(now), found)) if now == one.fingerprint => pieces.extend(found),
            _ => {
                return Outcome::Changed {
                    now: answer(&setup),
                };
            }
        }
    }
    if chosen.is_empty() {
        return Outcome::Changed {
            now: answer(&setup),
        };
    }
    let (known, _) = approvals.of(db, at.project_id);
    let saved = match decision {
        Decision::Approve => {
            let kept: Vec<(Piece, Option<String>)> = pieces
                .into_iter()
                .map(|piece| {
                    let text = text_now(&setup, &at, &piece);
                    (piece, text)
                })
                .collect();
            approvals.approve(db, at.project_id, &kept, How::Approved)
        }
        Decision::StartWithout => {
            let left: Vec<Piece> = pieces
                .into_iter()
                .filter(|piece| !known.approves(piece))
                .collect();
            approvals.decline(db, at.project_id, &left)
        }
    };
    Outcome::Done {
        saved,
        now: answer(&setup),
    }
}

/// The item an id names (`shared_id`).
fn item_of(shelf: &Shelf, id: &str) -> Option<Item> {
    let (kind, key) = id.strip_prefix("shared:")?.split_once(':')?;
    let kind = serde_json::from_value::<Kind>(Value::String(kind.into())).ok()?;
    shelf.look(kind, key)
}

/// One file or setting of a thing, as it was approved and as it is.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Text {
    pub path: String,
    /// What was last approved there; none when it is new, or was not kept.
    pub before: Option<String>,
    /// None when it is too long to show, no text, or may hold a secret.
    pub now: Option<String>,
}

/// What a piece says now, as it is shown and kept.
fn text_now(setup: &Setup, at: &Where, piece: &Piece) -> Option<String> {
    if let Some(text) = setup.texts.get(piece) {
        return Some(text.clone());
    }
    // A plugin is no file of the project: its name, and the version this PC has.
    if let Some(plugin) = piece.entry.strip_prefix("plugin:")
        && piece.path.is_empty()
    {
        let version = (at.installed)(plugin).unwrap_or_default();
        return Some(format!("{plugin} {version}").trim_end().to_string());
    }
    setup::text_of(at.project, at.folder, piece)
}

/// What to show for "Show the changes" of one thing that waits, or of an item of the Library with all it names: each of
/// its pieces that is not approved.
pub fn texts(approvals: &Approvals, db: &Db, at: Where, id: &str) -> AppResult<Vec<Text>> {
    let (known, _) = approvals.of(db, at.project_id);
    let setup = setup::look(at.project, at.folder, true);
    let pieces = match setup.units.iter().find(|unit| unit.id == id) {
        Some(unit) => unit.pieces.clone(),
        None => {
            let shelf = Shelf::new(At {
                project: at.project,
                folder: at.folder,
                installed: at.installed,
            });
            item_of(&shelf, id).map_or_else(Vec::new, |item| item.pieces)
        }
    };
    let mut there: HashMap<(&str, &str), HashSet<&str>> = HashMap::new();
    let all = setup.units.iter().flat_map(|unit| &unit.pieces);
    for piece in all.chain(&pieces) {
        there
            .entry((&piece.path, &piece.entry))
            .or_default()
            .insert(&piece.digest);
    }
    let none = HashSet::new();
    let mut shown = Vec::new();
    for piece in pieces.iter().filter(|piece| !known.approves(piece)) {
        let now = there
            .get(&(piece.path.as_str(), piece.entry.as_str()))
            .unwrap_or(&none);
        shown.push(Text {
            path: piece.path.clone(),
            before: db.with(|conn| text_before(conn, at.project_id, piece, now))?,
            now: text_now(&setup, &at, piece),
        });
    }
    Ok(shown)
}

/// Whether every file of a skill is approved as it stands now. One with a link, or that cannot be read whole, is not.
pub fn is_approved_skill(known: &Known, project: &Path, name: &str, from: Source) -> bool {
    let shown = format!("{}/{name}", from.folder());
    let place = setup::place_of(project, &shown);
    super::fingerprint::folder(&project.join(&shown), &place).is_ok_and(|folder| {
        let pieces = folder.pieces(&place);
        !pieces.is_empty() && pieces.iter().all(|piece| known.approves(piece))
    })
}

/// The person's yes to a skill as it stands, for the tests of what asks for one.
#[cfg(test)]
pub fn approve_skill(approvals: &Approvals, db: &Db, at: (&str, &Path), name: &str, from: Source) {
    let (id, project) = at;
    let shown = format!("{}/{name}", from.folder());
    let folder = super::fingerprint::folder(&project.join(&shown), &shown).unwrap();
    let pieces = folder.pieces(&setup::place_of(project, &shown));
    let pieces: Vec<_> = pieces.into_iter().map(|piece| (piece, None)).collect();
    assert!(approvals.approve(db, id, &pieces, How::Approved));
}
