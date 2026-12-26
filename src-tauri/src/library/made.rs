//! What the user saves in this app counts as theirs (docs/design/library.md, "What you save in this app"): only what the
//! save changed, only over the version their editor showed, and never what was waiting in the file already.

use std::path::Path;

use super::approvals::{Approvals, How, Known};
use super::settings::Thing;
use super::setup::{Piece, pieces_of, place_of};
use crate::db::Db;
use crate::skills::{self, CopyOutcome, SKILL_FILE, Source};
use crate::studio::{self, WriteOutcome};

type Made = Vec<(Piece, Option<String>)>;

/// Whether every file of a skill is approved as it stands now. One with a link, or that cannot be read whole, is not.
pub fn is_approved_skill(known: &Known, project: &Path, name: &str, from: Source) -> bool {
    let shown = format!("{}/{name}", from.folder());
    let place = place_of(project, &shown);
    super::fingerprint::folder(&project.join(&shown), &place).is_ok_and(|folder| {
        let pieces = folder.pieces(&place);
        !pieces.is_empty() && pieces.iter().all(|piece| known.approves(piece))
    })
}

/// Who saves, and where.
#[derive(Clone, Copy)]
pub struct Mine<'a> {
    pub approvals: &'a Approvals,
    pub db: &'a Db,
    pub project_id: &'a str,
    pub project: &'a Path,
}

impl Mine<'_> {
    /// `studio::write`, counted as the user's. `shown`: the version their editor was filled from; another one on the disk
    /// means they wrote over something they were not shown, and nothing counts.
    pub fn save_file(
        &self,
        path: &str,
        text: &str,
        expected: Option<&str>,
        shown: Option<&str>,
    ) -> Result<WriteOutcome, String> {
        let before = self.bytes_at(path, expected);
        let outcome = studio::write(self.project, path, text, expected)?;
        if matches!(outcome, WriteOutcome::Saved { .. }) && expected == shown {
            self.count(path, before, text.as_bytes());
        }
        Ok(outcome)
    }

    /// `skills::write`, counted as the user's.
    pub fn save_skill(
        &self,
        name: &str,
        description: &str,
        body: &str,
        expected: Option<&str>,
    ) -> Result<WriteOutcome, String> {
        let path = format!("{}/{name}/{SKILL_FILE}", Source::Dummyplane.folder());
        let before = self.bytes_at(&path, expected);
        let outcome = skills::write(self.project, name, description, body, expected)?;
        // Read again for what was written around the body, and only if it is still that.
        if let WriteOutcome::Saved { version } = &outcome
            && let Ok(now) = studio::read(self.project, &path)
            && now.version == *version
        {
            self.count(&path, before, now.text.as_bytes());
        }
        Ok(outcome)
    }

    /// `skills::copy`: each file counts if the one it was copied from was approved, as it is now.
    pub fn copy_skill(&self, name: &str, from: Source, to: Source) -> Result<CopyOutcome, String> {
        let outcome = skills::copy(self.project, name, from, to)?;
        if !matches!(outcome, CopyOutcome::Copied { .. }) {
            return Ok(outcome);
        }
        let (known, _) = self.approvals.of(self.db, self.project_id);
        let (from, to) = (
            format!("{}/{name}", from.folder()),
            format!("{}/{name}", to.folder()),
        );
        let place = place_of(self.project, &to);
        let source = place_of(self.project, &from);
        let copied = to
            .split('/')
            .fold(self.project.to_path_buf(), |path, part| path.join(part));
        let made: Made = super::fingerprint::folder(&copied, &place)
            .map(|folder| folder.pieces(&place))
            .unwrap_or_default()
            .into_iter()
            .filter(|piece| {
                known.approves(&Piece {
                    path: format!("{source}{}", &piece.path[place.len()..]),
                    ..piece.clone()
                })
            })
            .map(|piece| (piece, None))
            .collect();
        self.keep(made);
        Ok(outcome)
    }

    /// Runs `change`, the switch of one plugin, and counts that switch alone in the project's settings files.
    pub fn switch_plugin<T>(&self, plugin: &str, change: impl FnOnce() -> T) -> T {
        const FILES: [&str; 2] = [".claude/settings.local.json", ".claude/settings.json"];
        let read = || {
            FILES.map(|file| {
                let bytes = self.bytes_at(file, None).unwrap_or_default();
                (place_of(self.project, file), bytes)
            })
        };
        let before = read();
        let done = change();
        let switch = format!("enabledPlugins.{plugin}");
        let mut made = Made::new();
        for ((path, before), (_, after)) in before.iter().zip(read().iter()) {
            let was = pieces_of(path, before).unwrap_or_default();
            for (_, piece, shown) in pieces_of(path, after).unwrap_or_default() {
                if piece.entry == switch && !was.iter().any(|(_, was, _)| *was == piece) {
                    made.push((piece, Some(shown)));
                }
            }
        }
        self.keep(made);
        done
    }

    /// The file's bytes, when the disk holds `expected`; whatever it holds when none is expected.
    fn bytes_at(&self, path: &str, expected: Option<&str>) -> Option<Vec<u8>> {
        let opened = studio::read(self.project, path).ok()?;
        (expected.is_none() || expected == Some(opened.version.as_str()))
            .then(|| opened.text.into_bytes())
    }

    fn count(&self, path: &str, before: Option<Vec<u8>>, after: &[u8]) {
        let (known, _) = self.approvals.of(self.db, self.project_id);
        let place = place_of(self.project, path);
        self.keep(changed(&known, &place, before.as_deref(), after));
    }

    fn keep(&self, made: Made) {
        if !made.is_empty() {
            self.approvals
                .approve(self.db, self.project_id, &made, How::Made);
        }
    }
}

/// What a save of the file at `place` made: nothing of a file no program loads, nor any command of the setup names.
fn changed(known: &Known, place: &str, before: Option<&[u8]>, after: &[u8]) -> Made {
    let pieces = |bytes: &[u8]| -> Option<Vec<(Thing, Piece, String)>> {
        pieces_of(place, bytes).or_else(|| {
            // A script a hook names, once approved, is the setup's as well.
            known.knows_file(place).then(|| {
                let piece = Piece {
                    path: place.to_string(),
                    entry: String::new(),
                    digest: super::fingerprint::content(bytes),
                };
                vec![(Thing::File, piece, String::new())]
            })
        })
    };
    let Some(now) = pieces(after) else {
        return Made::new();
    };
    let was = before.and_then(pieces).unwrap_or_default();
    // A script in a folder of the setup may be named by a hook: it counts as the file it is, too.
    now.iter()
        .filter(|(_, piece, _)| !was.iter().any(|(_, was, _)| was == piece))
        .filter(|(_, piece, _)| {
            // What waited at this place and is gone may be what was edited into this: then it still waits.
            !was.iter().any(|(_, was, _)| {
                was.entry == piece.entry
                    && !known.approves(was)
                    && !now.iter().any(|(_, still, _)| still == was)
            })
        })
        .filter(|(_, piece, _)| {
            // A file that read as settings before and no longer does, or the other way round: not compared, so it waits.
            before.is_none()
                || was.is_empty()
                || was[0].1.entry.is_empty() == piece.entry.is_empty()
        })
        .map(|(_, piece, shown)| {
            let text = if piece.entry.is_empty() {
                super::setup::text_to_keep(place, after)
            } else {
                Some(shown.clone())
            };
            (piece.clone(), text)
        })
        .collect()
}
