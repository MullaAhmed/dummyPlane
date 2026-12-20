//! The first day (docs/design/library.md): what the projects this PC already had hold is approved once, without a look, so
//! that nothing stops that day. Each project whole or not at all, then never again: one whose folder is not there has had
//! its turn, and is asked about like any other when it is back.

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use rusqlite::OptionalExtension;
use serde_json::Value;

use super::approvals::{self, Approvals, How, is_before};
use super::parts::roots;
use super::setup::{self, Piece};
use crate::db::Db;
use crate::error::AppResult;
use crate::git::{self, Asked};
use crate::process::output_within;
use crate::sync::lock;

/// One project at a time: a start asks for the one it needs while the others are gone through.
static TURN: Mutex<()> = Mutex::new(());

/// Approves what `project_id` holds, if its first day is still to come. A start in it waits for that: without it, all of
/// the project would wait for the user. False when it could not be done: the app's own fault, to be said as one.
pub fn settle(approvals: &Approvals, db: &Db, project_id: &str) -> bool {
    // Asked at every start, so from memory once it is over: the database may be locked by then.
    if approvals.is_settled(project_id) {
        return true;
    }
    match db.with(|conn| is_before(conn, project_id)) {
        Ok(true) => {}
        Ok(false) => {
            approvals.settled(project_id);
            return true;
        }
        Err(error) => {
            log::error!("whether a project's first day is over could not be read: {error}");
            return false;
        }
    }
    let _turn = lock(&TURN);
    if let Err(error) = settle_one(db, project_id) {
        // Its row is still there: tried again at the next start.
        log::error!("what a project held on the first day could not be approved: {error}");
        return false;
    }
    approvals.forget(project_id);
    approvals.settled(project_id);
    true
}

/// Every project whose first day is still to come, the last opened first.
pub fn settle_all(approvals: &Approvals, db: &Db) {
    let projects = db.with(|conn| {
        let mut stmt = conn.prepare(
            "SELECT b.project_id FROM library_before b JOIN projects p ON p.id = b.project_id
             ORDER BY p.last_opened_at DESC",
        )?;
        let rows = stmt.query_map([], |row| row.get::<_, String>(0))?;
        Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
    });
    match projects {
        Ok(projects) => {
            for project in projects {
                settle(approvals, db, &project);
            }
        }
        Err(error) => log::error!("the first day's projects could not be read: {error}"),
    }
}

fn settle_one(db: &Db, project_id: &str) -> AppResult<()> {
    let found = db.with(|conn| {
        let path: Option<String> = conn
            .query_row(
                "SELECT p.path FROM library_before b JOIN projects p ON p.id = b.project_id
                 WHERE b.project_id = ?1",
                [project_id],
                |row| row.get(0),
            )
            .optional()?;
        let Some(path) = path else {
            return Ok(None);
        };
        let mut stmt = conn.prepare(
            "SELECT n.payload_json FROM nodes n JOIN workspaces w ON w.id = n.workspace_id
             WHERE w.project_id = ?1 AND n.kind IN ('terminal', 'orchestrator')",
        )?;
        let payloads = stmt
            .query_map([project_id], |row| row.get::<_, String>(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(Some((PathBuf::from(path), payloads)))
    })?;
    // Had its turn while this one waited for it.
    let Some((project, payloads)) = found else {
        return Ok(());
    };
    // Off the database's lock: the folders may be many.
    let mut pieces: BTreeMap<Piece, Option<String>> = BTreeMap::new();
    for folder in folders_of(&project, &payloads) {
        let mut setup = setup::look(&project, &folder, true);
        for piece in setup.units.into_iter().flat_map(|unit| unit.pieces) {
            let text = setup.texts.remove(&piece);
            let kept = pieces.entry(piece).or_default();
            *kept = kept.take().or(text);
        }
    }
    let pieces: Vec<(Piece, Option<String>)> = pieces.into_iter().collect();
    db.with(|conn| {
        let tx = conn.transaction()?;
        approvals::write(&tx, project_id, &pieces, How::Before)?;
        tx.execute(
            "DELETE FROM library_before WHERE project_id = ?1",
            [project_id],
        )?;
        tx.commit()?;
        Ok(())
    })
}

/// The project's folder, its worktrees, and where its agents start.
fn folders_of(project: &Path, payloads: &[String]) -> BTreeSet<PathBuf> {
    let agents = payloads.iter().filter_map(|payload| {
        let payload: Value = serde_json::from_str(payload).ok()?;
        Some(PathBuf::from(payload.get("cwd")?.as_str()?))
    });
    // A project that is a folder of its repository is that folder in each worktree too.
    let top = roots(project).pop().unwrap_or_default();
    let inside = project
        .strip_prefix(&top)
        .unwrap_or(Path::new(""))
        .to_path_buf();
    let worktrees = worktrees_of(project)
        .into_iter()
        .flat_map(|tree| [tree.join(&inside), tree]);
    std::iter::once(project.to_path_buf())
        .chain(worktrees)
        .chain(agents)
        .filter(|folder| folder.is_absolute() && folder.is_dir())
        .collect()
}

/// The worktrees of the project's repository, as git lists them; none when it cannot.
fn worktrees_of(project: &Path) -> Vec<PathBuf> {
    let listed = git::command(project, Asked::Unasked)
        .ok()
        .and_then(|mut command| {
            command.args(["worktree", "list", "--porcelain", "-z"]);
            output_within(&mut command, Duration::from_secs(20)).ok()
        });
    let Some(output) = listed.filter(|output| output.status.success()) else {
        return Vec::new();
    };
    String::from_utf8_lossy(&output.stdout)
        .split('\0')
        .filter_map(|line| line.strip_prefix("worktree "))
        .map(PathBuf::from)
        .collect()
}
