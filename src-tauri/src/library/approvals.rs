//! What the user approved, and what they started without (migration 009). Read once per project and kept in memory: a
//! database locked by another program during the day changes nothing for a start. One that could never be read approves
//! nothing, and says so (docs/design/library.md, "When the app itself fails").

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use rusqlite::{Connection, OptionalExtension, params};

use super::settings::{MODE, modes_as_loose};
use super::setup::Piece;
use crate::db::{Db, now_ms};
use crate::error::AppResult;
use crate::sync::lock;

/// How a content came to be approved.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum How {
    /// The user was shown it and approved it.
    Approved,
    /// The user wrote it, in this app.
    Made,
    /// It was there on the first day, in a project this PC already had.
    Before,
}

impl How {
    fn word(self) -> &'static str {
        match self {
            How::Approved => "approved",
            How::Made => "made",
            How::Before => "before",
        }
    }
}

/// What is known of one project.
#[derive(Debug, Clone, Default)]
pub struct Known {
    approved: HashSet<Piece>,
    declined: HashSet<Piece>,
    /// The places something was approved at, whatever it was.
    places: HashSet<(String, String)>,
}

impl Known {
    pub fn approves(&self, piece: &Piece) -> bool {
        self.approved.contains(piece)
            // A mode no looser than one that was approved takes nothing more.
            || (piece.entry == MODE
                && modes_as_loose(&piece.digest).into_iter().any(|digest| {
                    self.approved.contains(&Piece {
                        digest,
                        ..piece.clone()
                    })
                }))
    }

    pub fn declines(&self, piece: &Piece) -> bool {
        self.declined.contains(piece)
    }

    /// Whether something else was approved at this place before.
    pub fn knows_place(&self, piece: &Piece) -> bool {
        self.places
            .contains(&(piece.path.clone(), piece.entry.clone()))
    }

    /// Whether a file at this path was approved, whatever it held.
    pub fn knows_file(&self, path: &str) -> bool {
        self.places.contains(&(path.to_string(), String::new()))
    }

    fn approve(&mut self, pieces: impl IntoIterator<Item = Piece>) {
        for piece in pieces {
            self.declined.remove(&piece);
            self.places
                .insert((piece.path.clone(), piece.entry.clone()));
            self.approved.insert(piece);
        }
    }
}

#[derive(Default)]
struct Kept {
    known: Arc<Known>,
    read: bool,
    /// When it last could not be read: not tried again at once, as each try may wait for the lock.
    failed: Option<Instant>,
}

/// How long a database that did not answer is left alone.
const LEFT_ALONE: Duration = Duration::from_secs(10);

/// The approvals of every project, as the app keeps them.
#[derive(Default)]
pub struct Approvals {
    projects: Mutex<HashMap<String, Kept>>,
    /// The projects whose first day is over (`before`).
    settled: Mutex<HashSet<String>>,
}

impl Approvals {
    /// What is known of a project, and whether it could be read. Not read: only what was approved since the app started.
    pub fn of(&self, db: &Db, project_id: &str) -> (Arc<Known>, bool) {
        let mut projects = lock(&self.projects);
        let kept = projects.entry(project_id.to_string()).or_default();
        let tired = kept.failed.is_some_and(|at| at.elapsed() < LEFT_ALONE);
        if !kept.read && !tired {
            match db.with(|conn| load(conn, project_id)) {
                Ok(mut known) => {
                    // What was approved while it could not be read.
                    known.approve(kept.known.approved.iter().cloned());
                    let declined = kept.known.declined.iter().cloned();
                    known.declined.extend(declined);
                    *kept = Kept {
                        known: Arc::new(known),
                        read: true,
                        failed: None,
                    };
                }
                Err(error) => {
                    log::error!("the approvals could not be read: {error}");
                    kept.failed = Some(Instant::now());
                }
            }
        }
        (kept.known.clone(), kept.read)
    }

    /// Approves each piece, in memory at once. False when it could not be written: it then counts until the app closes.
    pub fn approve(
        &self,
        db: &Db,
        project_id: &str,
        pieces: &[(Piece, Option<String>)],
        how: How,
    ) -> bool {
        self.of(db, project_id);
        self.change(project_id, |known| {
            known.approve(pieces.iter().map(|(piece, _)| piece.clone()));
        });
        said(db.with(|conn| record(conn, project_id, pieces, how)))
    }

    /// Remembers that the user started without these. False when it could not be written.
    pub fn decline(&self, db: &Db, project_id: &str, pieces: &[Piece]) -> bool {
        self.of(db, project_id);
        self.change(project_id, |known| {
            known.declined.extend(pieces.iter().cloned());
        });
        said(db.with(|conn| decline(conn, project_id, pieces)))
    }

    /// How many approvals given by a press the project has: what `take_back` would take.
    pub fn given(&self, db: &Db, project_id: &str) -> AppResult<usize> {
        db.with(|conn| {
            let count: i64 = conn.query_row(
                "SELECT COUNT(*) FROM library_approved WHERE project_id = ?1 AND how = ?2",
                params![project_id, How::Approved.word()],
                |row| row.get(0),
            )?;
            Ok(usize::try_from(count).unwrap_or_default())
        })
    }

    /// Takes back every approval the user gave by a press, for the project as a whole: what they wrote in this app and
    /// what was there on the first day stay. The next look holds back again; what runs keeps what it started with. How
    /// many were taken.
    pub fn take_back(&self, db: &Db, project_id: &str) -> AppResult<usize> {
        let taken = db.with(|conn| {
            let taken = conn.execute(
                "DELETE FROM library_approved WHERE project_id = ?1 AND how = ?2",
                params![project_id, How::Approved.word()],
            )?;
            Ok(taken)
        })?;
        // Read again from the database, with nothing kept in memory of what is gone.
        self.forget(project_id);
        Ok(taken)
    }

    fn change(&self, project_id: &str, change: impl FnOnce(&mut Known)) {
        let mut projects = lock(&self.projects);
        let kept = projects.entry(project_id.to_string()).or_default();
        change(Arc::make_mut(&mut kept.known));
    }

    pub fn is_settled(&self, project_id: &str) -> bool {
        lock(&self.settled).contains(project_id)
    }

    pub fn settled(&self, project_id: &str) {
        lock(&self.settled).insert(project_id.to_string());
    }

    /// Takes a project's approvals from the database again: they were written there directly (the first day).
    pub fn forget(&self, project_id: &str) {
        lock(&self.projects).remove(project_id);
    }
}

fn said(written: AppResult<()>) -> bool {
    if let Err(error) = &written {
        log::error!("an approval could not be written: {error}");
    }
    written.is_ok()
}

fn load(conn: &mut Connection, project_id: &str) -> AppResult<Known> {
    let piece = |row: &rusqlite::Row| {
        Ok(Piece {
            path: row.get(0)?,
            entry: row.get(1)?,
            digest: row.get(2)?,
        })
    };
    let mut known = Known::default();
    let mut stmt =
        conn.prepare("SELECT path, entry, digest FROM library_approved WHERE project_id = ?1")?;
    for found in stmt.query_map([project_id], piece)? {
        known.approve([found?]);
    }
    let mut stmt =
        conn.prepare("SELECT path, entry, digest FROM library_declined WHERE project_id = ?1")?;
    for found in stmt.query_map([project_id], piece)? {
        known.declined.insert(found?);
    }
    Ok(known)
}

/// The texts kept of one file: enough to show what changed since an approval, without keeping every version.
const TEXTS_KEPT: i64 = 3;

/// Writes the approvals, all or none.
pub fn record(
    conn: &mut Connection,
    project_id: &str,
    pieces: &[(Piece, Option<String>)],
    how: How,
) -> AppResult<()> {
    let tx = conn.transaction()?;
    write(&tx, project_id, pieces, how)?;
    tx.commit()?;
    Ok(())
}

/// `record`, in a transaction of the caller's.
pub fn write(
    tx: &Connection,
    project_id: &str,
    pieces: &[(Piece, Option<String>)],
    how: How,
) -> AppResult<()> {
    let mut insert = tx.prepare(
        "INSERT INTO library_approved (project_id, path, entry, digest, how, approved_at, text)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT (project_id, path, entry, digest) DO NOTHING",
    )?;
    let mut settle = tx.prepare(
        "DELETE FROM library_declined WHERE project_id = ?1 AND path = ?2 AND entry = ?3 AND digest = ?4",
    )?;
    let mut thin = tx.prepare(
        "UPDATE library_approved SET text = NULL
         WHERE project_id = ?1 AND path = ?2 AND entry = '' AND text IS NOT NULL AND id NOT IN (
           SELECT id FROM library_approved WHERE project_id = ?1 AND path = ?2 AND entry = ''
           ORDER BY id DESC LIMIT ?3)",
    )?;
    let now = now_ms();
    for (piece, text) in pieces {
        let Piece {
            path,
            entry,
            digest,
        } = piece;
        let new = insert.execute(params![
            project_id,
            path,
            entry,
            digest,
            how.word(),
            now,
            text
        ])?;
        settle.execute(params![project_id, path, entry, digest])?;
        if new == 1 && entry.is_empty() {
            thin.execute(params![project_id, path, TEXTS_KEPT])?;
        }
    }
    Ok(())
}

fn decline(conn: &mut Connection, project_id: &str, pieces: &[Piece]) -> AppResult<()> {
    let tx = conn.transaction()?;
    {
        let mut insert = tx.prepare(
            "INSERT INTO library_declined (project_id, path, entry, digest, declined_at)
             VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT DO NOTHING",
        )?;
        let now = now_ms();
        for piece in pieces {
            insert.execute(params![
                project_id,
                piece.path,
                piece.entry,
                piece.digest,
                now
            ])?;
        }
    }
    tx.commit()?;
    Ok(())
}

/// What was last approved at a place and is no longer there (`now`: what is), as it was kept.
pub fn text_before(
    conn: &Connection,
    project_id: &str,
    piece: &Piece,
    now: &HashSet<&str>,
) -> AppResult<Option<String>> {
    let mut stmt = conn.prepare(
        "SELECT digest, text FROM library_approved
         WHERE project_id = ?1 AND path = ?2 AND entry = ?3 ORDER BY id DESC",
    )?;
    let rows = stmt.query_map(params![project_id, piece.path, piece.entry], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, Option<String>>(1)?))
    })?;
    for row in rows {
        let (digest, text) = row?;
        if !now.contains(digest.as_str()) {
            return Ok(text);
        }
    }
    Ok(None)
}

/// Whether the first day's approval of a project is still to come.
pub fn is_before(conn: &Connection, project_id: &str) -> AppResult<bool> {
    Ok(conn
        .query_row(
            "SELECT 1 FROM library_before WHERE project_id = ?1",
            [project_id],
            |_| Ok(()),
        )
        .optional()?
        .is_some())
}
