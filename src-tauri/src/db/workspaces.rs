use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;

use super::now_ms;
use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Workspace {
    pub id: String,
    pub project_id: String,
    pub name: String,
    pub position: i64,
    /// Pantheon of the agents outside any group.
    pub pantheon: Option<String>,
    /// `canvas` (free whiteboard), `code` (the project's single code workspace), `notes` (its single notes tab) or `settings` (its single settings tab).
    pub kind: String,
    /// The folder its terminals start in; `None` is the project's own, so a moved project is followed.
    pub folder: Option<String>,
}

pub const CANVAS: &str = "canvas";
pub const CODE: &str = "code";
pub const NOTES: &str = "notes";
pub const SETTINGS: &str = "settings";

/// Unknown or missing kinds read as a canvas, the historical behaviour.
fn read_kind(kind: Option<String>) -> String {
    match kind.as_deref() {
        Some(CODE) => CODE.to_string(),
        Some(NOTES) => NOTES.to_string(),
        Some(SETTINGS) => SETTINGS.to_string(),
        _ => CANVAS.to_string(),
    }
}

fn from_row(row: &rusqlite::Row) -> rusqlite::Result<Workspace> {
    Ok(Workspace {
        id: row.get(0)?,
        project_id: row.get(1)?,
        name: row.get(2)?,
        position: row.get(3)?,
        pantheon: row.get(4)?,
        kind: read_kind(row.get(5)?),
        folder: row.get(6)?,
    })
}

/// The open workspaces of a project: a closed canvas is in `list_closed`.
pub fn list(conn: &Connection, project_id: &str) -> AppResult<Vec<Workspace>> {
    let mut stmt = conn.prepare(
        "SELECT id, project_id, name, position, pantheon, kind, folder FROM workspaces
         WHERE project_id = ?1 AND closed_at IS NULL ORDER BY position, created_at",
    )?;
    let rows = stmt.query_map([project_id], from_row)?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

/// Creates a workspace of the given kind (`canvas`, `code`, `notes` or `settings`). A project
/// has at most one code, one notes and one settings workspace: asking for another returns the existing one.
pub fn create(conn: &Connection, project_id: &str, name: &str, kind: &str) -> AppResult<Workspace> {
    let name = valid_name(name)?;
    if ![CANVAS, CODE, NOTES, SETTINGS].contains(&kind) {
        return Err(AppError::InvalidInput(format!(
            "unknown workspace kind: {kind}"
        )));
    }
    if kind != CANVAS {
        let existing = conn
            .query_row(
                "SELECT id, project_id, name, position, pantheon, kind, folder FROM workspaces
                 WHERE project_id = ?1 AND kind = ?2",
                params![project_id, kind],
                from_row,
            )
            .optional()?;
        if let Some(existing) = existing {
            return Ok(existing);
        }
    }
    let position: i64 = conn.query_row(
        "SELECT COALESCE(MAX(position) + 1, 0) FROM workspaces WHERE project_id = ?1",
        [project_id],
        |row| row.get(0),
    )?;
    let workspace = Workspace {
        id: uuid::Uuid::new_v4().to_string(),
        project_id: project_id.to_string(),
        name,
        position,
        pantheon: None,
        kind: kind.to_string(),
        folder: None,
    };
    let now = now_ms();
    conn.execute(
        "INSERT INTO workspaces (id, project_id, name, position, pantheon, kind, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, NULL, ?5, ?6, ?6)",
        params![
            workspace.id,
            workspace.project_id,
            workspace.name,
            workspace.position,
            workspace.kind,
            now
        ],
    )?;
    Ok(workspace)
}

pub fn rename(conn: &Connection, id: &str, name: &str) -> AppResult<()> {
    let name = valid_name(name)?;
    let changed = conn.execute(
        "UPDATE workspaces SET name = ?2, updated_at = ?3 WHERE id = ?1",
        params![id, name, now_ms()],
    )?;
    if changed == 0 {
        return Err(not_found(id));
    }
    Ok(())
}

/// Deletes a workspace and, by cascade, its scene, files, nodes and scrollback.
/// The last open canvas of a project cannot be deleted: a project always shows
/// one. A code, notes or settings workspace, and a closed canvas, may always be deleted.
pub fn delete(conn: &Connection, id: &str) -> AppResult<()> {
    let at = standing(conn, id)?;
    if at.canvas && !at.closed && at.open_canvases <= 1 {
        return Err(AppError::InvalidInput(
            "cannot delete the project's last workspace".to_string(),
        ));
    }
    conn.execute("DELETE FROM workspaces WHERE id = ?1", [id])?;
    Ok(())
}

struct Standing {
    canvas: bool,
    closed: bool,
    /// The open canvases of its project, itself included when it is one.
    open_canvases: i64,
}

fn standing(conn: &Connection, id: &str) -> AppResult<Standing> {
    let (project_id, kind, closed): (String, Option<String>, bool) = conn
        .query_row(
            "SELECT project_id, kind, closed_at IS NOT NULL FROM workspaces WHERE id = ?1",
            [id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .optional()?
        .ok_or_else(|| not_found(id))?;
    let open_canvases = conn.query_row(
        // What `read_kind` reads as a canvas: an unknown kind included.
        "SELECT COUNT(*) FROM workspaces
         WHERE project_id = ?1 AND closed_at IS NULL
           AND (kind IS NULL OR kind NOT IN ('code', 'notes', 'settings'))",
        [project_id],
        |row| row.get(0),
    )?;
    Ok(Standing {
        canvas: read_kind(kind) == CANVAS,
        closed,
        open_canvases,
    })
}

/// Closes a canvas: its row says when, and its scene, files, nodes and scrollback stay
/// as they are. The last open canvas of a project cannot be closed.
pub fn close(conn: &Connection, id: &str) -> AppResult<()> {
    let at = standing(conn, id)?;
    if !at.canvas {
        return Err(AppError::InvalidInput(
            "only a canvas can be closed and kept".to_string(),
        ));
    }
    if !at.closed && at.open_canvases <= 1 {
        return Err(AppError::InvalidInput(
            "cannot close the project's last canvas".to_string(),
        ));
    }
    conn.execute(
        "UPDATE workspaces SET closed_at = ?2 WHERE id = ?1 AND closed_at IS NULL",
        params![id, now_ms()],
    )?;
    Ok(())
}

/// Opens a closed canvas again, as it was; one that is open already stays so.
pub fn reopen(conn: &Connection, id: &str) -> AppResult<Workspace> {
    conn.execute("UPDATE workspaces SET closed_at = NULL WHERE id = ?1", [id])?;
    conn.query_row(
        "SELECT id, project_id, name, position, pantheon, kind, folder FROM workspaces WHERE id = ?1",
        [id],
        from_row,
    )
    .optional()?
    .ok_or_else(|| not_found(id))
}

/// A node of a closed canvas, as its row holds it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClosedNode {
    pub id: String,
    pub kind: String,
    pub payload_json: String,
}

/// A closed canvas and what stands on it, its scene left unread.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClosedCanvas {
    pub id: String,
    pub name: String,
    pub closed_at: i64,
    /// Its agents, Fleets, boards and quick notes.
    pub nodes: Vec<ClosedNode>,
}

/// The closed canvases of a project, the last closed first.
pub fn list_closed(conn: &Connection, project_id: &str) -> AppResult<Vec<ClosedCanvas>> {
    let mut stmt = conn.prepare(
        "SELECT id, name, closed_at FROM workspaces
         WHERE project_id = ?1 AND closed_at IS NOT NULL ORDER BY closed_at DESC, position DESC",
    )?;
    let mut closed: Vec<ClosedCanvas> = stmt
        .query_map([project_id], |row| {
            Ok(ClosedCanvas {
                id: row.get(0)?,
                name: row.get(1)?,
                closed_at: row.get(2)?,
                nodes: Vec::new(),
            })
        })?
        .collect::<rusqlite::Result<_>>()?;
    let mut nodes = conn.prepare(
        "SELECT id, kind, payload_json FROM nodes
         WHERE workspace_id = ?1 AND kind IN ('terminal', 'orchestrator', 'kanban', 'note') ORDER BY rowid",
    )?;
    for canvas in &mut closed {
        canvas.nodes = nodes
            .query_map([&canvas.id], |row| {
                Ok(ClosedNode {
                    id: row.get(0)?,
                    kind: row.get(1)?,
                    payload_json: row.get(2)?,
                })
            })?
            .collect::<rusqlite::Result<_>>()?;
    }
    Ok(closed)
}

pub fn set_pantheon(conn: &Connection, id: &str, pantheon: &str) -> AppResult<()> {
    let pantheon = pantheon.trim();
    if pantheon.is_empty() {
        return Err(AppError::InvalidInput("empty pantheon".to_string()));
    }
    let changed = conn.execute(
        "UPDATE workspaces SET pantheon = ?2 WHERE id = ?1",
        params![id, pantheon],
    )?;
    if changed == 0 {
        return Err(not_found(id));
    }
    Ok(())
}

/// Sets the folder the workspace's next terminals start in; `None` goes back to the project's.
/// The folder is not looked up: a disk that is away now may be back later.
pub fn set_folder(conn: &Connection, id: &str, folder: Option<&str>) -> AppResult<()> {
    let folder = match folder.map(str::trim) {
        Some("") => return Err(AppError::InvalidInput("empty folder".to_string())),
        other => other,
    };
    let changed = conn.execute(
        "UPDATE workspaces SET folder = ?2, updated_at = ?3 WHERE id = ?1",
        params![id, folder, now_ms()],
    )?;
    if changed == 0 {
        return Err(not_found(id));
    }
    Ok(())
}

fn valid_name(name: &str) -> AppResult<String> {
    let name = name.trim();
    if name.is_empty() {
        return Err(AppError::InvalidInput(
            "the workspace name is empty".to_string(),
        ));
    }
    Ok(name.to_string())
}

fn not_found(id: &str) -> AppError {
    AppError::NotFound(format!("workspace not found: {id}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::Db;

    fn project(conn: &Connection, path: &str) -> String {
        let id = uuid::Uuid::new_v4().to_string();
        conn.execute(
            "INSERT INTO projects (id, name, path, position, created_at, last_opened_at) VALUES (?1, 'p', ?2, 0, 0, 0)",
            params![id, path],
        )
        .unwrap();
        id
    }

    fn names(conn: &Connection, project_id: &str) -> Vec<String> {
        list(conn, project_id)
            .unwrap()
            .into_iter()
            .map(|w| w.name)
            .collect()
    }

    #[test]
    fn creates_workspaces_in_order_within_their_project() {
        Db::open_in_memory()
            .unwrap()
            .with(|conn| {
                let p = project(conn, "C:/p");
                let q = project(conn, "C:/q");
                let first = create(conn, &p, "  Front  ", CANVAS)?;
                let other = create(conn, &q, "Ailleurs", CANVAS)?;
                let second = create(conn, &p, "API", CANVAS)?;
                assert_eq!((first.position, second.position, other.position), (0, 1, 0));
                assert_eq!(names(conn, &p), vec!["Front", "API"]);
                assert_eq!(first.project_id, p);
                assert_eq!(first.pantheon, None);
                Ok(())
            })
            .unwrap();
    }

    #[test]
    fn rejects_blank_names() {
        Db::open_in_memory()
            .unwrap()
            .with(|conn| {
                let p = project(conn, "C:/p");
                assert_eq!(
                    create(conn, &p, "   ", CANVAS).unwrap_err().kind(),
                    "invalidInput"
                );
                let w = create(conn, &p, "A", CANVAS)?;
                assert_eq!(rename(conn, &w.id, " ").unwrap_err().kind(), "invalidInput");
                Ok(())
            })
            .unwrap();
    }

    #[test]
    fn explains_its_refusals_in_english() {
        {
            Db::open_in_memory()
                .unwrap()
                .with(|conn| {
                    let p = project(conn, "C:/p");
                    assert_eq!(
                        create(conn, &p, "  ", CANVAS).unwrap_err().to_string(),
                        "the workspace name is empty"
                    );
                    let only = create(conn, &p, "A", CANVAS)?;
                    assert_eq!(
                        delete(conn, &only.id).unwrap_err().to_string(),
                        "cannot delete the project's last workspace"
                    );
                    Ok(())
                })
                .unwrap();
        };
    }

    #[test]
    fn renames_and_reports_unknown_ids() {
        Db::open_in_memory()
            .unwrap()
            .with(|conn| {
                let p = project(conn, "C:/p");
                let w = create(conn, &p, "A", CANVAS)?;
                rename(conn, &w.id, "B")?;
                assert_eq!(names(conn, &p), vec!["B"]);
                assert_eq!(rename(conn, "nope", "C").unwrap_err().kind(), "notFound");
                Ok(())
            })
            .unwrap();
    }

    #[test]
    fn deletes_a_workspace_but_never_the_last_of_its_project() {
        Db::open_in_memory()
            .unwrap()
            .with(|conn| {
                let p = project(conn, "C:/p");
                let q = project(conn, "C:/q");
                let a = create(conn, &p, "A", CANVAS)?;
                let b = create(conn, &p, "B", CANVAS)?;
                create(conn, &q, "Q", CANVAS)?;
                delete(conn, &a.id)?;
                assert_eq!(names(conn, &p), vec!["B"]);
                assert_eq!(delete(conn, &b.id).unwrap_err().kind(), "invalidInput");
                assert_eq!(delete(conn, "nope").unwrap_err().kind(), "notFound");
                Ok(())
            })
            .unwrap();
    }

    #[test]
    fn a_closed_canvas_keeps_every_row_and_opens_again_as_it_was() {
        use crate::db::{nodes, scenes, scrollback};
        Db::open_in_memory()
            .unwrap()
            .with(|conn| {
                let p = project(conn, "C:/p");
                let a = create(conn, &p, "A", CANVAS)?;
                let b = create(conn, &p, "B", CANVAS)?;
                nodes::save(
                    conn,
                    "t",
                    &a.id,
                    nodes::NodeKind::Terminal,
                    r#"{"name":"Robin"}"#,
                )?;
                nodes::save(conn, "k", &a.id, nodes::NodeKind::Kanban, "{}")?;
                scenes::save(
                    conn,
                    &a.id,
                    r#"[{"id":"t"}]"#,
                    "{}",
                    &["t".into(), "k".into()],
                )?;
                scrollback::save(conn, "t", b"said before", 5)?;
                let before = serde_json::to_value(scenes::load(conn, &a.id)?).unwrap();
                close(conn, &a.id)?;
                assert_eq!(names(conn, &p), vec!["B"]);
                // It counts in no figure; its nodes still have their project.
                assert!(nodes::agents_of(conn, &p)?.is_empty());
                assert_eq!(nodes::projects_of(conn, &["t".into()])?["t"], p);
                let closed = list_closed(conn, &p)?;
                assert_eq!(closed.len(), 1);
                assert_eq!((closed[0].name.as_str(), closed[0].nodes.len()), ("A", 2));
                // A save that comes late, naming no node, drops none.
                scenes::save(conn, &a.id, "[]", "{}", &[])?;
                // The last open one stays; closing a closed one again changes nothing.
                assert_eq!(close(conn, &b.id).unwrap_err().kind(), "invalidInput");
                assert_eq!(delete(conn, &b.id).unwrap_err().kind(), "invalidInput");
                close(conn, &a.id)?;
                assert_eq!(list_closed(conn, &p)?, closed);
                assert_eq!(reopen(conn, &a.id)?, a);
                assert_eq!(names(conn, &p), vec!["A", "B"]);
                assert!(list_closed(conn, &p)?.is_empty());
                assert_eq!(
                    serde_json::to_value(scenes::load(conn, &a.id)?).unwrap(),
                    before
                );
                assert_eq!(
                    scrollback::load(conn, "t")?.as_deref(),
                    Some(&b"said before"[..])
                );
                Ok(())
            })
            .unwrap();
    }

    #[test]
    fn a_closed_canvas_may_always_be_deleted_and_no_other_tab_is_closed_so() {
        Db::open_in_memory()
            .unwrap()
            .with(|conn| {
                let p = project(conn, "C:/p");
                let a = create(conn, &p, "A", CANVAS)?;
                let b = create(conn, &p, "B", CANVAS)?;
                let code = create(conn, &p, "Code", CODE)?;
                assert_eq!(close(conn, &code.id).unwrap_err().kind(), "invalidInput");
                assert_eq!(close(conn, "nope").unwrap_err().kind(), "notFound");
                assert_eq!(reopen(conn, "nope").unwrap_err().kind(), "notFound");
                close(conn, &a.id)?;
                delete(conn, &a.id)?;
                assert!(list_closed(conn, &p)?.is_empty());
                assert_eq!(names(conn, &p), vec!["B", "Code"]);
                assert_eq!(delete(conn, &b.id).unwrap_err().kind(), "invalidInput");
                Ok(())
            })
            .unwrap();
    }

    #[test]
    fn remembers_the_pantheon_of_ungrouped_agents() {
        Db::open_in_memory()
            .unwrap()
            .with(|conn| {
                let p = project(conn, "C:/p");
                let w = create(conn, &p, "A", CANVAS)?;
                set_pantheon(conn, &w.id, "egyptian")?;
                assert_eq!(list(conn, &p)?[0].pantheon.as_deref(), Some("egyptian"));
                assert_eq!(
                    set_pantheon(conn, &w.id, " ").unwrap_err().kind(),
                    "invalidInput"
                );
                assert_eq!(
                    set_pantheon(conn, "nope", "greek").unwrap_err().kind(),
                    "notFound"
                );
                Ok(())
            })
            .unwrap();
    }

    #[test]
    fn a_workspace_has_the_project_folder_until_it_picks_its_own() {
        Db::open_in_memory()
            .unwrap()
            .with(|conn| {
                let p = project(conn, "C:/p");
                let a = create(conn, &p, "A", CANVAS)?;
                let b = create(conn, &p, "B", CANVAS)?;
                assert_eq!(a.folder, None);
                set_folder(conn, &a.id, Some("  D:/work/api  "))?;
                let listed = list(conn, &p)?;
                assert_eq!(listed[0].folder.as_deref(), Some("D:/work/api"));
                // Another workspace of the project keeps the project's folder.
                assert_eq!(listed[1].folder, None);
                assert_eq!(
                    serde_json::to_value(&listed[0]).unwrap()["folder"],
                    "D:/work/api"
                );
                set_folder(conn, &a.id, None)?;
                assert_eq!(list(conn, &p)?[0].folder, None);
                assert_eq!(b.folder, None);
                Ok(())
            })
            .unwrap();
    }

    #[test]
    fn refuses_a_blank_folder_and_an_unknown_workspace() {
        Db::open_in_memory()
            .unwrap()
            .with(|conn| {
                let p = project(conn, "C:/p");
                let w = create(conn, &p, "A", CANVAS)?;
                let blank = set_folder(conn, &w.id, Some("  ")).unwrap_err();
                assert_eq!(blank.kind(), "invalidInput");
                assert_eq!(blank.to_string(), "empty folder");
                assert_eq!(
                    set_folder(conn, "nope", Some("D:/x")).unwrap_err().kind(),
                    "notFound"
                );
                assert_eq!(
                    set_folder(conn, "nope", None).unwrap_err().kind(),
                    "notFound"
                );
                assert_eq!(list(conn, &p)?[0].folder, None);
                Ok(())
            })
            .unwrap();
    }

    #[test]
    fn workspaces_are_canvases_by_default_and_may_be_code() {
        Db::open_in_memory()
            .unwrap()
            .with(|conn| {
                let p = project(conn, "C:/p");
                let canvas = create(conn, &p, "A", CANVAS)?;
                let code = create(conn, &p, "Code", CODE)?;
                assert_eq!(
                    (canvas.kind.as_str(), code.kind.as_str()),
                    ("canvas", "code")
                );
                let kinds: Vec<String> = list(conn, &p)?.into_iter().map(|w| w.kind).collect();
                assert_eq!(kinds, vec!["canvas", "code"]);
                let json = serde_json::to_value(&code).unwrap();
                assert_eq!(json["kind"], "code");
                Ok(())
            })
            .unwrap();
    }

    #[test]
    fn a_second_code_workspace_returns_the_first() {
        Db::open_in_memory()
            .unwrap()
            .with(|conn| {
                let p = project(conn, "C:/p");
                let q = project(conn, "C:/q");
                let first = create(conn, &p, "Code", CODE)?;
                let again = create(conn, &p, "Other name", CODE)?;
                assert_eq!(again, first);
                assert_eq!(list(conn, &p)?.len(), 1);
                // Another project gets its own.
                assert_ne!(create(conn, &q, "Code", CODE)?.id, first.id);
                Ok(())
            })
            .unwrap();
    }

    #[test]
    fn rejects_unknown_kinds() {
        {
            Db::open_in_memory()
                .unwrap()
                .with(|conn| {
                    let p = project(conn, "C:/p");
                    let err = create(conn, &p, "A", "board").unwrap_err();
                    assert_eq!(err.kind(), "invalidInput");
                    assert_eq!(err.to_string(), "unknown workspace kind: board");
                    assert!(list(conn, &p)?.is_empty());
                    Ok(())
                })
                .unwrap();
        };
    }

    #[test]
    fn a_code_workspace_may_go_but_never_the_last_canvas() {
        Db::open_in_memory()
            .unwrap()
            .with(|conn| {
                let p = project(conn, "C:/p");
                let canvas = create(conn, &p, "A", CANVAS)?;
                let code = create(conn, &p, "Code", CODE)?;
                // The code workspace does not count as a canvas left behind.
                assert_eq!(delete(conn, &canvas.id).unwrap_err().kind(), "invalidInput");
                delete(conn, &code.id)?;
                assert_eq!(names(conn, &p), vec!["A"]);
                // Even alone, a code workspace may be deleted.
                let q = project(conn, "C:/q");
                let lone = create(conn, &q, "Code", CODE)?;
                delete(conn, &lone.id)?;
                assert!(list(conn, &q)?.is_empty());
                Ok(())
            })
            .unwrap();
    }

    #[test]
    fn a_project_has_one_notes_workspace_which_never_counts_as_a_canvas() {
        Db::open_in_memory()
            .unwrap()
            .with(|conn| {
                let p = project(conn, "C:/p");
                let canvas = create(conn, &p, "A", CANVAS)?;
                let notes = create(conn, &p, "Notes", NOTES)?;
                assert_eq!(notes.kind, "notes");
                assert_eq!(create(conn, &p, "Other name", NOTES)?, notes);
                let kinds: Vec<String> = list(conn, &p)?.into_iter().map(|w| w.kind).collect();
                assert_eq!(kinds, vec!["canvas", "notes"]);
                // A notes tab is not a canvas left behind: the last canvas stays.
                assert_eq!(delete(conn, &canvas.id).unwrap_err().kind(), "invalidInput");
                delete(conn, &notes.id)?;
                assert_eq!(names(conn, &p), vec!["A"]);
                Ok(())
            })
            .unwrap();
    }

    #[test]
    fn a_project_has_one_settings_workspace_which_never_counts_as_a_canvas() {
        Db::open_in_memory()
            .unwrap()
            .with(|conn| {
                let p = project(conn, "C:/p");
                let canvas = create(conn, &p, "A", CANVAS)?;
                let settings = create(conn, &p, "Settings", SETTINGS)?;
                assert_eq!(settings.kind, "settings");
                assert_eq!(create(conn, &p, "Other name", SETTINGS)?, settings);
                let kinds: Vec<String> = list(conn, &p)?.into_iter().map(|w| w.kind).collect();
                assert_eq!(kinds, vec!["canvas", "settings"]);
                // A settings tab is not a canvas left behind: the last canvas stays.
                assert_eq!(delete(conn, &canvas.id).unwrap_err().kind(), "invalidInput");
                delete(conn, &settings.id)?;
                assert_eq!(names(conn, &p), vec!["A"]);
                // Even alone, a settings workspace may be deleted.
                let q = project(conn, "C:/q");
                let lone = create(conn, &q, "Settings", SETTINGS)?;
                delete(conn, &lone.id)?;
                assert!(list(conn, &q)?.is_empty());
                Ok(())
            })
            .unwrap();
    }
}
