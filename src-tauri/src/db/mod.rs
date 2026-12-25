mod migrate_v2;
pub mod nodes;
pub mod projects;
pub mod scenes;
pub mod scrollback;
pub mod settings;
pub mod workspaces;

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::{Connection, Transaction};

use crate::error::{AppError, AppResult};
use crate::sync::lock;

/// One schema upgrade. Rust steps do what SQL alone cannot (read JSON payloads,
/// know the user's home folder).
enum Step {
    Sql(&'static str),
    Rust(fn(&Transaction, &str) -> rusqlite::Result<()>),
}

/// Each entry upgrades the schema by one version; `PRAGMA user_version` records how
/// many have run. Never edit a shipped entry: append a new one.
const MIGRATIONS: &[Step] = &[
    Step::Sql(include_str!("migrations/001_initial.sql")),
    Step::Rust(migrate_v2::run),
    Step::Sql(include_str!("migrations/003_file_nodes.sql")),
    Step::Sql(include_str!("migrations/004_workspace_kind.sql")),
    Step::Sql(include_str!("migrations/005_workspace_folder.sql")),
    Step::Sql(include_str!("migrations/006_notes_workspace.sql")),
    Step::Sql(include_str!("migrations/007_output_nodes.sql")),
    Step::Sql(include_str!("migrations/008_settings_workspace.sql")),
    Step::Sql(include_str!("migrations/009_library.sql")),
    Step::Sql(include_str!("migrations/010_browser_nodes.sql")),
    Step::Sql(include_str!("migrations/011_closed_canvas.sql")),
];

/// The single SQLite connection shared by every command.
pub struct Db {
    conn: Mutex<Connection>,
}

impl Db {
    pub fn open(path: &Path) -> AppResult<Self> {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir)?;
        }
        let conn = Connection::open(path)?;
        prepare_upgrade(&conn, path)?;
        Self::init(conn)
    }

    #[cfg(test)]
    pub fn open_in_memory() -> AppResult<Self> {
        Self::init(Connection::open_in_memory()?)
    }

    fn init(mut conn: Connection) -> AppResult<Self> {
        conn.execute_batch("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;")?;
        migrate(&mut conn, &home_dir())?;
        Ok(Self {
            conn: Mutex::new(conn),
        })
    }

    /// Runs `f` with exclusive access to the connection.
    pub fn with<T>(&self, f: impl FnOnce(&mut Connection) -> AppResult<T>) -> AppResult<T> {
        let mut conn = lock(&self.conn);
        f(&mut conn)
    }
}

fn newer_base() -> String {
    "This database comes from a newer version of dummyPlane. Install the latest version."
        .to_string()
}

/// What the window says when the base at `path` comes from a newer dummyPlane, and how to go back to the copy made before
/// that upgrade; `None` for any other failure. It names the user's folder: for the window only, never for the log.
pub fn newer_base_window(path: &Path) -> Option<String> {
    if version_of(path)? <= MIGRATIONS.len() {
        return None;
    }
    let name = |file: &Path| {
        file.file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned()
    };
    let (base, folder) = (name(path), path.parent().unwrap_or(path).display());
    let back = match copy_to_go_back_to(path) {
        Some(copy) => format!(
            "To stay with this version, go back to the copy made before the upgrade. What you made since is not in it.\n\
             1. Move {base} to another folder, with {base}-wal and {base}-shm if they are there. Keep them: they hold what you made since.\n\
             2. Rename {} to {base}.\n\
             3. Start dummyPlane again.",
            name(&copy)
        ),
        None => "There is no copy from before the upgrade beside it.".to_string(),
    };
    Some(format!(
        "Your database comes from a newer version of dummyPlane. This version cannot open it, so it will close. Nothing in it was changed.\n\n\
         Install the latest version: it opens everything as you left it.\n\n\
         {back}\n\n\
         The folder:\n{folder}"
    ))
}

/// The schema version of the base at `path`; `None` when there is none there, or it does not read.
fn version_of(path: &Path) -> Option<usize> {
    if !path.is_file() {
        return None;
    }
    let version: i64 = Connection::open(path)
        .and_then(|conn| conn.query_row("PRAGMA user_version", [], |row| row.get(0)))
        .ok()?;
    usize::try_from(version).ok()
}

/// The copy a newer version made of this version's base before it upgraded it, read to be sure that it is one. An older
/// copy is not offered: it can be from long before.
fn copy_to_go_back_to(path: &Path) -> Option<PathBuf> {
    let copy = backup_path(path, MIGRATIONS.len());
    (version_of(&copy) == Some(MIGRATIONS.len())).then_some(copy)
}

/// A base from a newer dummyPlane is left untouched; an older one is copied
/// before its first missing migration. A copy
/// already there is the one made before a first, failed attempt: it is kept.
/// The copy is written aside and renamed once checked, so a copy cut short
/// (full disk, crash) is never taken for the backup.
fn prepare_upgrade(conn: &Connection, path: &Path) -> AppResult<()> {
    let applied: i64 = conn.query_row("PRAGMA user_version", [], |row| row.get(0))?;
    let applied = applied as usize;
    if applied > MIGRATIONS.len() {
        return Err(AppError::InvalidInput(newer_base()));
    }
    if applied == 0 || applied == MIGRATIONS.len() {
        return Ok(());
    }
    let backup = backup_path(path, applied);
    if backup.exists() {
        return Ok(());
    }
    copy_checked(conn, &backup, applied).map_err(|err| {
        AppError::InvalidInput(format!(
            "Could not copy the database before upgrading it: {err}"
        ))
    })?;
    // The file name only: the log is meant to be sent, without the user's folders.
    log::info!(
        "base v{applied} copied to {}",
        backup.file_name().unwrap_or_default().to_string_lossy()
    );
    Ok(())
}

fn copy_checked(conn: &Connection, backup: &Path, version: usize) -> AppResult<()> {
    let partial = backup.with_extension("db.tmp");
    if partial.exists() {
        std::fs::remove_file(&partial)?;
    }
    conn.execute("VACUUM INTO ?1", [partial.to_string_lossy()])?;
    let copied: i64 =
        Connection::open(&partial)?.query_row("PRAGMA user_version", [], |row| row.get(0))?;
    if copied as usize != version {
        return Err(AppError::InvalidInput(format!(
            "the copy is at version {copied}, not {version}"
        )));
    }
    std::fs::rename(&partial, backup)?;
    Ok(())
}

/// `dummyplane.v<N>-backup.db` next to the base: its copy before it left version `N`.
pub fn backup_path(db: &Path, version: usize) -> PathBuf {
    let stem = db.file_stem().map_or("dummyplane".into(), |stem| {
        stem.to_string_lossy().into_owned()
    });
    db.with_file_name(format!("{stem}.v{version}-backup.db"))
}

/// The user's home folder: the project of workspaces that had no terminal (migration 002).
pub fn home_dir() -> String {
    std::env::var("USERPROFILE")
        .or_else(|_| std::env::var("HOME"))
        .unwrap_or_else(|_| ".".into())
}

fn migrate(conn: &mut Connection, home: &str) -> rusqlite::Result<()> {
    migrate_up_to(conn, MIGRATIONS.len(), home)
}

/// Applies the migrations not yet run, up to version `target`. Foreign keys are
/// off during a step: rebuilding a table drops it while others still reference it,
/// so the copied rows are checked before the step commits.
fn migrate_up_to(conn: &mut Connection, target: usize, home: &str) -> rusqlite::Result<()> {
    let applied: i64 = conn.query_row("PRAGMA user_version", [], |row| row.get(0))?;
    for index in (applied as usize)..target.min(MIGRATIONS.len()) {
        conn.execute_batch("PRAGMA foreign_keys = OFF")?;
        let result = apply(conn, index, home);
        conn.execute_batch("PRAGMA foreign_keys = ON")?;
        result?;
    }
    Ok(())
}

fn apply(conn: &mut Connection, index: usize, home: &str) -> rusqlite::Result<()> {
    let tx = conn.transaction()?;
    match &MIGRATIONS[index] {
        Step::Sql(sql) => tx.execute_batch(sql)?,
        Step::Rust(run) => run(&tx, home)?,
    }
    let orphans: i64 =
        tx.query_row("SELECT COUNT(*) FROM pragma_foreign_key_check", [], |row| {
            row.get(0)
        })?;
    if orphans > 0 {
        return Err(rusqlite::Error::SqliteFailure(
            rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_CONSTRAINT),
            Some(format!(
                "migration {} : {orphans} ligne(s) orpheline(s)",
                index + 1
            )),
        ));
    }
    tx.pragma_update(None, "user_version", index as i64 + 1)?;
    tx.commit()
}

/// Unix time in milliseconds, the unit of every `*_at` column.
pub fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64)
}

/// Test-only: a workspace in a shared test project, for tests that do not care which.
#[cfg(test)]
pub fn test_workspace(conn: &Connection, name: &str) -> AppResult<workspaces::Workspace> {
    use rusqlite::OptionalExtension;
    const PATH: &str = "C:/dummyplane-tests";
    let existing: Option<String> = conn
        .query_row("SELECT id FROM projects WHERE path = ?1", [PATH], |row| {
            row.get(0)
        })
        .optional()?;
    let project_id = match existing {
        Some(id) => id,
        None => {
            let id = uuid::Uuid::new_v4().to_string();
            conn.execute(
                "INSERT INTO projects (id, name, path, position, created_at, last_opened_at)
                 VALUES (?1, 'tests', ?2, 0, 0, 0)",
                rusqlite::params![id, PATH],
            )?;
            id
        }
    };
    workspaces::create(conn, &project_id, name, "canvas")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn migrations_run_once_and_record_the_version() {
        let db = Db::open_in_memory().unwrap();
        db.with(|conn| {
            migrate(conn, "C:/Users/me")?;
            let version: i64 = conn.query_row("PRAGMA user_version", [], |row| row.get(0))?;
            assert_eq!(version, MIGRATIONS.len() as i64);
            Ok(())
        })
        .unwrap();
    }

    #[test]
    fn migration_3_keeps_the_nodes_and_their_scrollback_and_accepts_file_nodes() {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
        migrate_up_to(&mut conn, 2, "C:/home").unwrap();
        let (_, workspace) = raw_workspace(&conn);
        conn.execute(
            "INSERT INTO nodes VALUES ('t1', ?1, 'terminal', '{}', 10), ('n2', ?1, 'note', '{}', 11)",
            [&workspace],
        )
        .unwrap();
        conn.execute_batch("INSERT INTO terminal_scrollback VALUES ('t1', x'41', 12);")
            .unwrap();
        assert!(
            conn.execute(
                "INSERT INTO nodes VALUES ('f0', ?1, 'file', '{}', 13)",
                [&workspace]
            )
            .is_err()
        );

        migrate_up_to(&mut conn, 3, "C:/home").unwrap();

        let count = |sql: &str| -> i64 { conn.query_row(sql, [], |row| row.get(0)).unwrap() };
        assert_eq!(count("SELECT COUNT(*) FROM nodes"), 2);
        assert_eq!(
            count("SELECT COUNT(*) FROM terminal_scrollback WHERE node_id = 't1'"),
            1
        );
        assert_eq!(
            count(
                "SELECT COUNT(*) FROM sqlite_master WHERE type = 'index' AND name = 'nodes_workspace'"
            ),
            1
        );
        conn.execute(
            "INSERT INTO nodes VALUES ('f1', ?1, 'file', '{\"path\":\"README.md\"}', 14)",
            [&workspace],
        )
        .unwrap();
        // The cascades still reach the rebuilt table.
        conn.execute("DELETE FROM nodes WHERE id = 't1'", [])
            .unwrap();
        assert_eq!(count("SELECT COUNT(*) FROM terminal_scrollback"), 0);
    }

    /// A project and a workspace written with plain SQL, valid at any schema from v2 on.
    fn raw_workspace(conn: &Connection) -> (String, String) {
        conn.execute_batch(
            "INSERT INTO projects (id, name, path, position, created_at, last_opened_at)
               VALUES ('p1', 'p', 'C:/p', 0, 0, 0);
             INSERT INTO workspaces (id, project_id, name, position, pantheon, created_at, updated_at)
               VALUES ('w1', 'p1', 'W', 0, NULL, 0, 0);",
        )
        .unwrap();
        ("p1".to_string(), "w1".to_string())
    }

    #[test]
    fn migration_4_makes_existing_workspaces_canvases_and_allows_one_code_workspace() {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
        migrate_up_to(&mut conn, 3, "C:/home").unwrap();
        let (project, _) = raw_workspace(&conn);

        migrate_up_to(&mut conn, 4, "C:/home").unwrap();

        // Plain SQL: `workspaces::list` reads the last schema, this one is v4.
        let kinds: Vec<String> = conn
            .prepare("SELECT kind FROM workspaces WHERE project_id = ?1")
            .unwrap()
            .query_map([&project], |row| row.get(0))
            .unwrap()
            .collect::<rusqlite::Result<_>>()
            .unwrap();
        assert_eq!(kinds, vec!["canvas"]);
        let insert_code = |id: &str| {
            conn.execute(
                "INSERT INTO workspaces (id, project_id, name, position, created_at, updated_at, kind)
                 VALUES (?1, ?2, 'Code', 1, 0, 0, 'code')",
                [id, project.as_str()],
            )
        };
        insert_code("c1").unwrap();
        assert!(insert_code("c2").is_err());
        assert!(conn
            .execute(
                "INSERT INTO workspaces (id, project_id, name, position, created_at, updated_at, kind)
                 VALUES ('x', ?1, 'X', 2, 0, 0, 'other')",
                [&project],
            )
            .is_err());
        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();
        assert_eq!(version, 4);
    }

    #[test]
    fn migration_5_gives_existing_workspaces_the_project_folder() {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
        migrate_up_to(&mut conn, 4, "C:/home").unwrap();
        let (project, _) = raw_workspace(&conn);
        conn.execute_batch(&format!(
            "INSERT INTO workspaces (id, project_id, name, position, created_at, updated_at, kind)
               VALUES ('code', '{project}', 'Code', 1, 0, 0, 'code');"
        ))
        .unwrap();

        migrate_up_to(&mut conn, 5, "C:/home").unwrap();
        // `workspaces::list` reads the last schema.
        conn.execute_batch("ALTER TABLE workspaces ADD COLUMN closed_at INTEGER")
            .unwrap();

        // A null folder is the project's own: nothing moves for a workspace that existed.
        let listed = workspaces::list(&conn, &project).unwrap();
        assert_eq!(listed.len(), 2);
        assert!(listed.iter().all(|w| w.folder.is_none()));
        assert_eq!(listed[1].kind, "code");
        workspaces::set_folder(&conn, "w1", Some("D:/work/api")).unwrap();
        assert_eq!(
            workspaces::list(&conn, &project).unwrap()[0]
                .folder
                .as_deref(),
            Some("D:/work/api")
        );
        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();
        assert_eq!(version, 5);
    }

    #[test]
    fn migration_6_keeps_every_workspace_and_what_it_holds_and_allows_one_notes_workspace() {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
        migrate_up_to(&mut conn, 5, "C:/home").unwrap();
        let (project, workspace) = raw_workspace(&conn);
        conn.execute_batch(&format!(
            "UPDATE workspaces SET folder = 'D:/api', pantheon = 'egypt' WHERE id = '{workspace}';
             INSERT INTO workspaces (id, project_id, name, position, created_at, updated_at, kind)
               VALUES ('code', '{project}', 'Code', 1, 0, 0, 'code');
             INSERT INTO nodes VALUES ('t1', '{workspace}', 'terminal', '{{}}', 10);
             INSERT INTO terminal_scrollback VALUES ('t1', x'41', 12);"
        ))
        .unwrap();
        let notes = |conn: &Connection, id: &str| {
            conn.execute(
                "INSERT INTO workspaces (id, project_id, name, position, created_at, updated_at, kind)
                 VALUES (?1, ?2, 'Notes', 2, 0, 0, 'notes')",
                [id, project.as_str()],
            )
        };
        assert!(notes(&conn, "n0").is_err());

        migrate_up_to(&mut conn, 6, "C:/home").unwrap();
        // `workspaces::list` reads the last schema.
        conn.execute_batch("ALTER TABLE workspaces ADD COLUMN closed_at INTEGER")
            .unwrap();

        let listed = workspaces::list(&conn, &project).unwrap();
        assert_eq!(listed.len(), 2);
        assert_eq!(
            (listed[0].folder.as_deref(), listed[0].pantheon.as_deref()),
            (Some("D:/api"), Some("egypt"))
        );
        assert_eq!(listed[1].kind, "code");
        notes(&conn, "n1").unwrap();
        assert!(notes(&conn, "n2").is_err());
        let count = |sql: &str| -> i64 { conn.query_row(sql, [], |row| row.get(0)).unwrap() };
        assert_eq!(
            count("SELECT COUNT(*) FROM nodes WHERE workspace_id = 'w1'"),
            1
        );
        assert_eq!(count("SELECT COUNT(*) FROM pragma_foreign_key_check"), 0);
        // The cascades still reach the rebuilt table.
        conn.execute("DELETE FROM workspaces WHERE id = 'w1'", [])
            .unwrap();
        assert_eq!(count("SELECT COUNT(*) FROM nodes"), 0);
        assert_eq!(count("SELECT COUNT(*) FROM terminal_scrollback"), 0);
        conn.execute("DELETE FROM projects WHERE id = 'p1'", [])
            .unwrap();
        assert_eq!(count("SELECT COUNT(*) FROM workspaces"), 0);
        assert_eq!(count("PRAGMA user_version"), 6);
    }

    #[test]
    fn migration_7_keeps_every_node_and_its_scrollback_and_accepts_outputs() {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
        migrate_up_to(&mut conn, 6, "C:/home").unwrap();
        let (_, workspace) = raw_workspace(&conn);
        conn.execute_batch(&format!(
            "INSERT INTO nodes VALUES ('t1', '{workspace}', 'terminal', '{{}}', 10),
                                      ('f1', '{workspace}', 'file', '{{\"path\":\"a.md\"}}', 11);
             INSERT INTO terminal_scrollback VALUES ('t1', x'41', 12);"
        ))
        .unwrap();
        let output =
            format!("INSERT INTO nodes VALUES ('o1', '{workspace}', 'output', '{{}}', 13)");
        assert!(conn.execute_batch(&output).is_err());

        migrate_up_to(&mut conn, 7, "C:/home").unwrap();

        let count = |sql: &str| -> i64 { conn.query_row(sql, [], |row| row.get(0)).unwrap() };
        assert_eq!(count("PRAGMA user_version"), 7);
        assert_eq!(count("SELECT COUNT(*) FROM nodes"), 2);
        assert_eq!(count("SELECT COUNT(*) FROM terminal_scrollback"), 1);
        conn.execute_batch(&output).unwrap();
        assert_eq!(count("SELECT COUNT(*) FROM nodes WHERE kind = 'output'"), 1);
        assert!(
            conn.execute_batch(&format!(
                "INSERT INTO nodes VALUES ('x1', '{workspace}', 'nonsense', '{{}}', 14)"
            ))
            .is_err()
        );
        assert_eq!(count("SELECT COUNT(*) FROM pragma_foreign_key_check"), 0);
        // The cascades still reach the rebuilt table: the scrollback goes with its node.
        conn.execute("DELETE FROM nodes WHERE id = 't1'", [])
            .unwrap();
        assert_eq!(count("SELECT COUNT(*) FROM terminal_scrollback"), 0);
        conn.execute("DELETE FROM workspaces", []).unwrap();
        assert_eq!(count("SELECT COUNT(*) FROM nodes"), 0);
    }

    #[test]
    fn migration_8_keeps_every_workspace_and_what_it_holds_and_allows_one_settings_workspace() {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
        migrate_up_to(&mut conn, 7, "C:/home").unwrap();
        let (project, workspace) = raw_workspace(&conn);
        conn.execute_batch(&format!(
            "UPDATE workspaces SET folder = 'D:/api', pantheon = 'egypt' WHERE id = '{workspace}';
             INSERT INTO workspaces (id, project_id, name, position, created_at, updated_at, kind)
               VALUES ('code', '{project}', 'Code', 1, 0, 0, 'code'),
                      ('notes', '{project}', 'Notes', 2, 0, 0, 'notes');
             INSERT INTO nodes VALUES ('t1', '{workspace}', 'terminal', '{{}}', 10);
             INSERT INTO terminal_scrollback VALUES ('t1', x'41', 12);"
        ))
        .unwrap();
        let settings = |conn: &Connection, id: &str| {
            conn.execute(
                "INSERT INTO workspaces (id, project_id, name, position, created_at, updated_at, kind)
                 VALUES (?1, ?2, 'Settings', 3, 0, 0, 'settings')",
                [id, project.as_str()],
            )
        };
        assert!(settings(&conn, "s0").is_err());

        migrate_up_to(&mut conn, 8, "C:/home").unwrap();
        // `workspaces::list` reads the last schema.
        conn.execute_batch("ALTER TABLE workspaces ADD COLUMN closed_at INTEGER")
            .unwrap();

        let listed = workspaces::list(&conn, &project).unwrap();
        assert_eq!(listed.len(), 3);
        assert_eq!(
            (listed[0].folder.as_deref(), listed[0].pantheon.as_deref()),
            (Some("D:/api"), Some("egypt"))
        );
        assert_eq!(listed[1].kind, "code");
        assert_eq!(listed[2].kind, "notes");
        settings(&conn, "s1").unwrap();
        assert!(settings(&conn, "s2").is_err());
        assert_eq!(
            workspaces::list(&conn, &project).unwrap()[3].kind,
            "settings"
        );
        let count = |sql: &str| -> i64 { conn.query_row(sql, [], |row| row.get(0)).unwrap() };
        assert_eq!(
            count("SELECT COUNT(*) FROM nodes WHERE workspace_id = 'w1'"),
            1
        );
        assert_eq!(
            count("SELECT COUNT(*) FROM terminal_scrollback WHERE node_id = 't1'"),
            1
        );
        assert_eq!(count("SELECT COUNT(*) FROM pragma_foreign_key_check"), 0);
        // The cascades still reach the rebuilt table.
        conn.execute("DELETE FROM workspaces WHERE id = 'w1'", [])
            .unwrap();
        assert_eq!(count("SELECT COUNT(*) FROM nodes"), 0);
        assert_eq!(count("SELECT COUNT(*) FROM terminal_scrollback"), 0);
        conn.execute("DELETE FROM projects WHERE id = 'p1'", [])
            .unwrap();
        assert_eq!(count("SELECT COUNT(*) FROM workspaces"), 0);
        assert_eq!(count("PRAGMA user_version"), 8);
    }

    #[test]
    fn migration_10_keeps_every_node_of_every_kind_and_a_browser_card_is_there_after_a_start() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("dummyplane.db");
        base_at_version(&path, 9);
        let browser =
            "INSERT INTO nodes VALUES ('b1', 'w1', 'browser', '{\"threadId\":\"t\"}', 20)";
        let all =
            "SELECT group_concat(id || kind || payload_json || updated_at || workspace_id, '|')
                     FROM (SELECT * FROM nodes ORDER BY id)";
        let before: String = {
            let conn = Connection::open(&path).unwrap();
            raw_workspace(&conn);
            for (at, kind) in [
                "terminal",
                "orchestrator",
                "note",
                "kanban",
                "git",
                "file",
                "output",
            ]
            .iter()
            .enumerate()
            {
                conn.execute(
                    "INSERT INTO nodes VALUES (?1, 'w1', ?2, ?3, ?4)",
                    rusqlite::params![
                        format!("n{at}"),
                        kind,
                        format!("{{\"k\":\"é{at}\"}}"),
                        at as i64
                    ],
                )
                .unwrap();
            }
            conn.execute_batch("INSERT INTO terminal_scrollback VALUES ('n0', x'4142', 12);")
                .unwrap();
            assert!(conn.execute_batch(browser).is_err());
            conn.query_row(all, [], |row| row.get(0)).unwrap()
        };

        let db = Db::open(&path).unwrap();
        assert!(backup_path(&path, 9).is_file());
        db.with(|conn| {
            let count = |sql: &str| conn.query_row(sql, [], |row| row.get::<_, i64>(0));
            let after: String = conn.query_row(all, [], |row| row.get(0))?;
            assert_eq!(after, before);
            assert_eq!(
                count("SELECT COUNT(*) FROM terminal_scrollback WHERE data = x'4142'")?,
                1
            );
            assert_eq!(
                count(
                    "SELECT COUNT(*) FROM sqlite_master WHERE type = 'index' AND name = 'nodes_workspace'"
                )?,
                1
            );
            nodes::save(
                conn,
                "b1",
                "w1",
                nodes::NodeKind::Browser,
                r#"{"threadId":"t"}"#,
            )?;
            Ok(())
        })
        .unwrap();
        drop(db);

        // The next start finds the card, and one copy only: there is nothing more to upgrade.
        let db = Db::open(&path).unwrap();
        assert_eq!(backups_in(dir.path()), 1);
        db.with(|conn| {
            let found = scenes::load(conn, "w1")?.nodes;
            assert_eq!(found.len(), 8);
            let card = found.iter().find(|node| node.id == "b1").unwrap();
            assert_eq!(
                (card.kind.as_str(), card.payload_json.as_str()),
                ("browser", r#"{"threadId":"t"}"#)
            );
            // The cascades still reach the rebuilt table.
            let count = |sql: &str| conn.query_row(sql, [], |row| row.get::<_, i64>(0));
            conn.execute("DELETE FROM nodes WHERE id = 'n0'", [])?;
            assert_eq!(count("SELECT COUNT(*) FROM terminal_scrollback")?, 0);
            conn.execute("DELETE FROM projects", [])?;
            assert_eq!(count("SELECT COUNT(*) FROM nodes")?, 0);
            Ok(())
        })
        .unwrap();
    }

    fn base_at_version(path: &Path, version: usize) {
        let mut conn = Connection::open(path).unwrap();
        migrate_up_to(&mut conn, version, "C:/home").unwrap();
    }

    fn backups_in(dir: &Path) -> usize {
        std::fs::read_dir(dir)
            .unwrap()
            .filter(|entry| {
                let name = entry.as_ref().unwrap().file_name();
                name.to_string_lossy().contains("backup")
            })
            .count()
    }

    #[test]
    fn copies_an_existing_base_before_upgrading_it() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("dummyplane.db");
        base_at_version(&path, 1);
        Db::open(&path).unwrap();
        let backup = backup_path(&path, 1);
        assert_eq!(backup, dir.path().join("dummyplane.v1-backup.db"));
        let copy = Connection::open(&backup).unwrap();
        let version: i64 = copy
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();
        assert_eq!(version, 1);
    }

    #[test]
    fn keeps_the_copy_made_before_a_first_attempt() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("dummyplane.db");
        base_at_version(&path, 1);
        std::fs::write(backup_path(&path, 1), b"first copy").unwrap();
        Db::open(&path).unwrap();
        assert_eq!(std::fs::read(backup_path(&path, 1)).unwrap(), b"first copy");
    }

    #[test]
    fn a_copy_cut_short_is_never_taken_for_the_backup() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("dummyplane.db");
        base_at_version(&path, 1);
        // What a VACUUM INTO stopped by a full disk or a crash leaves behind.
        let partial = backup_path(&path, 1).with_extension("db.tmp");
        std::fs::write(&partial, b"truncated").unwrap();
        Db::open(&path).unwrap();
        let copy = Connection::open(backup_path(&path, 1)).unwrap();
        let version: i64 = copy
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();
        assert_eq!(version, 1);
        assert!(!partial.exists());
    }

    #[test]
    fn no_copy_for_a_new_or_current_base() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("dummyplane.db");
        drop(Db::open(&path).unwrap());
        drop(Db::open(&path).unwrap());
        assert_eq!(backups_in(dir.path()), 0);
    }

    /// 1.0.0-beta.1 stopped at v2: every table's rows reach the last schema, and a copy stays behind.
    #[test]
    fn a_base_of_the_first_beta_climbs_to_the_last_schema_without_loss() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("dummyplane.db");
        base_at_version(&path, 2);
        {
            let conn = Connection::open(&path).unwrap();
            let (_, workspace) = raw_workspace(&conn);
            conn.execute_batch(&format!(
                "INSERT INTO nodes (id, workspace_id, kind, payload_json, updated_at) VALUES
                   ('t1', '{workspace}', 'terminal', '{{\"cwd\":\"C:/p\"}}', 1),
                   ('o1', '{workspace}', 'orchestrator', '{{\"name\":\"Chef\"}}', 2),
                   ('n1', '{workspace}', 'note', '{{}}', 3);
                 INSERT INTO terminal_scrollback VALUES ('t1', x'4142', 4);
                 INSERT INTO scenes VALUES ('{workspace}', '[1]', '{{}}', 5);
                 INSERT INTO scene_files VALUES ('{workspace}', 'f1', 'image/png', 'data:,', 6);
                 INSERT INTO settings VALUES ('theme', '\"dark\"');"
            ))
            .unwrap();
        }
        let db = Db::open(&path).unwrap();
        let copy = Connection::open(backup_path(&path, 2)).unwrap();
        let copied: i64 = copy
            .query_row("SELECT count(*) FROM nodes", [], |r| r.get(0))
            .unwrap();
        assert_eq!(copied, 3);
        db.with(|conn| {
            let count = |sql: &str| conn.query_row(sql, [], |r| r.get::<_, i64>(0));
            assert_eq!(count("PRAGMA user_version")?, MIGRATIONS.len() as i64);
            assert_eq!(count("SELECT count(*) FROM nodes")?, 3);
            assert_eq!(
                count("SELECT count(*) FROM terminal_scrollback WHERE data = x'4142'")?,
                1
            );
            assert_eq!(
                count("SELECT count(*) FROM scenes WHERE elements_json = '[1]'")?,
                1
            );
            assert_eq!(count("SELECT count(*) FROM scene_files")?, 1);
            assert_eq!(count("SELECT count(*) FROM settings")?, 1);
            assert_eq!(
                count("SELECT count(*) FROM workspaces WHERE kind = 'canvas'")?,
                1
            );
            assert_eq!(count("SELECT count(*) FROM pragma_foreign_key_check")?, 0);
            Ok(())
        })
        .unwrap();
    }

    /// What the night added lives in payloads and settings: a v4 base only gains the workspace folder and the notes kind.
    #[test]
    fn a_base_of_the_published_version_gains_only_the_workspace_folder_and_the_notes_kind() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("dummyplane.db");
        base_at_version(&path, 4);
        {
            let conn = Connection::open(&path).unwrap();
            let (project, workspace) = raw_workspace(&conn);
            conn.execute_batch(&format!(
                "INSERT INTO workspaces (id, project_id, name, position, created_at, updated_at, kind)
                   VALUES ('code', '{project}', 'Code', 1, 0, 0, 'code');
                 INSERT INTO nodes (id, workspace_id, kind, payload_json, updated_at)
                   VALUES ('k1', '{workspace}', 'kanban', '{{\"columns\":[]}}', 0),
                          ('f1', '{workspace}', 'file', '{{\"path\":\"a.md\"}}', 0);"
            ))
            .unwrap();
        }
        let db = Db::open(&path).unwrap();
        // One step to take, so one copy of the v4 base is left behind.
        assert_eq!(backups_in(dir.path()), 1);
        db.with(|conn| {
            let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
            assert_eq!(version, MIGRATIONS.len() as i64);
            let folders: i64 = conn.query_row(
                "SELECT count(*) FROM workspaces WHERE folder IS NULL",
                [],
                |r| r.get(0),
            )?;
            assert_eq!(folders, 2);
            let payload: String =
                conn.query_row("SELECT payload_json FROM nodes WHERE id = 'k1'", [], |r| {
                    r.get(0)
                })?;
            assert_eq!(payload, r#"{"columns":[]}"#);
            let kind: String =
                conn.query_row("SELECT kind FROM workspaces WHERE id = 'code'", [], |r| {
                    r.get(0)
                })?;
            assert_eq!(kind, "code");
            let files: i64 =
                conn.query_row("SELECT count(*) FROM nodes WHERE kind = 'file'", [], |r| {
                    r.get(0)
                })?;
            assert_eq!(files, 1);
            Ok(())
        })
        .unwrap();
    }

    #[test]
    fn refuses_a_base_from_a_newer_version() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("dummyplane.db");
        Connection::open(&path)
            .unwrap()
            .pragma_update(None, "user_version", MIGRATIONS.len() as i64 + 1)
            .unwrap();
        let err = Db::open(&path).err().unwrap().to_string();
        assert!(err.contains("newer version of dummyPlane"), "{err}");
    }

    #[test]
    fn the_window_of_a_newer_base_names_the_copy_to_go_back_to_and_what_to_do_with_it() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("dummyplane.db");
        let ours = MIGRATIONS.len();
        base_at_version(&path, ours);
        // Today's base opens: nothing to say. Nor of a file that is no base.
        assert_eq!(newer_base_window(&path), None);
        let other = dir.path().join("other.db");
        std::fs::write(&other, b"not a base").unwrap();
        assert_eq!(newer_base_window(&other), None);

        let set = |file: &Path, version: usize| {
            Connection::open(file)
                .unwrap()
                .pragma_update(None, "user_version", version as i64)
                .unwrap()
        };
        set(&path, ours + 2);
        let alone = newer_base_window(&path).unwrap();
        assert!(alone.contains("no copy from before"), "{alone}");
        assert!(!alone.contains("Rename"), "{alone}");

        // The one of this version, not an older one, nor one only a newer version opens.
        for version in [ours - 1, ours, ours + 1] {
            set(&backup_path(&path, version), version);
        }
        let message = newer_base_window(&path).unwrap();
        assert!(
            message.contains(&format!(
                "Rename dummyplane.v{ours}-backup.db to dummyplane.db."
            )),
            "{message}"
        );
        assert!(message.contains("dummyplane.db-wal"), "{message}");
        assert!(
            message.ends_with(&dir.path().display().to_string()),
            "{message}"
        );
        let (latest, back) = (message.find("Install the latest"), message.find("go back"));
        assert!(latest.is_some() && latest < back, "{message}");

        // A copy that does not read is not one to go back to, and an older one is not offered in its place.
        std::fs::write(backup_path(&path, ours), b"cut short").unwrap();
        assert_eq!(newer_base_window(&path).unwrap(), alone);
        // What the log takes of it names no folder.
        let logged = Db::open(&path).err().unwrap().to_string();
        assert!(
            !logged.contains(&dir.path().display().to_string()),
            "{logged}"
        );
    }

    /// The steps the window gives, done as written: the app starts, with what the copy holds.
    #[test]
    fn going_back_as_the_window_says_opens_the_copy() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("dummyplane.db");
        let ours = MIGRATIONS.len();
        base_at_version(&path, ours);
        raw_workspace(&Connection::open(&path).unwrap());
        // As the newer version does before it upgrades, then after it.
        copy_checked(
            &Connection::open(&path).unwrap(),
            &backup_path(&path, ours),
            ours,
        )
        .unwrap();
        let conn = Connection::open(&path).unwrap();
        conn.execute("DELETE FROM projects", []).unwrap();
        conn.pragma_update(None, "user_version", ours as i64 + 1)
            .unwrap();
        drop(conn);
        assert!(Db::open(&path).is_err());

        let aside = dir.path().join("aside");
        std::fs::create_dir(&aside).unwrap();
        for file in ["dummyplane.db", "dummyplane.db-wal", "dummyplane.db-shm"] {
            let file = dir.path().join(file);
            if file.exists() {
                std::fs::rename(&file, aside.join(file.file_name().unwrap())).unwrap();
            }
        }
        std::fs::rename(backup_path(&path, ours), &path).unwrap();
        let projects: i64 = Db::open(&path)
            .unwrap()
            .with(|conn| Ok(conn.query_row("SELECT COUNT(*) FROM projects", [], |r| r.get(0))?))
            .unwrap();
        assert_eq!(projects, 1);
    }

    #[test]
    fn the_base_survives_a_panic_inside_with() {
        let db = std::sync::Arc::new(Db::open_in_memory().unwrap());
        let inner = db.clone();
        let _ = std::thread::spawn(move || {
            let _ = inner.with(|_| -> AppResult<()> { panic!("inside with") });
        })
        .join();
        let version: i64 = db
            .with(|conn| Ok(conn.query_row("PRAGMA user_version", [], |r| r.get(0))?))
            .unwrap();
        assert_eq!(version, MIGRATIONS.len() as i64);
    }

    #[test]
    fn foreign_keys_are_back_on_after_migrating() {
        Db::open_in_memory()
            .unwrap()
            .with(|conn| {
                let on: i64 = conn.query_row("PRAGMA foreign_keys", [], |row| row.get(0))?;
                assert_eq!(on, 1);
                Ok(())
            })
            .unwrap();
    }

    #[test]
    fn reopening_a_database_file_keeps_its_data() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("nested").join("dummyplane.db");
        let created = Db::open(&path)
            .unwrap()
            .with(|conn| test_workspace(conn, "Persisté"))
            .unwrap();
        let names: Vec<String> = Db::open(&path)
            .unwrap()
            .with(|conn| workspaces::list(conn, &created.project_id))
            .unwrap()
            .into_iter()
            .map(|w| w.name)
            .collect();
        assert_eq!(names, vec!["Persisté".to_string()]);
    }
}
