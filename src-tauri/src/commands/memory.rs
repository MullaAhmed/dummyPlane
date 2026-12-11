use std::path::PathBuf;

use serde::Serialize;
use tauri::State;

use crate::commands::notes::{blocking, project_root};
use crate::db::Db;
use crate::error::AppResult;
use crate::memory::{self, Fact, FactList};
use crate::notes::{self, RemoveOutcome};
use crate::studio::{OpenedFile, WriteOutcome};

/// The user's instructions for the project; null when there are none yet.
#[tauri::command]
pub async fn memory_instructions(
    db: State<'_, Db>,
    project_id: String,
) -> AppResult<Option<OpenedFile>> {
    let root = project_root(&db, &project_id)?;
    blocking(move || memory::instructions(&root)).await
}

/// The instructions' version on the disk; null when there is no file.
#[tauri::command]
pub async fn memory_instructions_version(
    db: State<'_, Db>,
    project_id: String,
) -> AppResult<Option<String>> {
    let root = project_root(&db, &project_id)?;
    blocking(move || memory::instructions_version(&root)).await
}

/// Saves the instructions if the disk still holds `expected` (null: no file yet).
#[tauri::command]
pub async fn memory_write_instructions(
    db: State<'_, Db>,
    project_id: String,
    text: String,
    expected: Option<String>,
) -> AppResult<WriteOutcome> {
    let root = project_root(&db, &project_id)?;
    blocking(move || memory::write_instructions(&root, &text, expected.as_deref())).await
}

/// Every fact agents saved in the project, newest first.
#[tauri::command]
pub async fn memory_learned(db: State<'_, Db>, project_id: String) -> AppResult<FactList> {
    let root = project_root(&db, &project_id)?;
    blocking(move || memory::learned(&root)).await
}

/// Saves a fact if the disk still holds `expected` (null: no such fact yet).
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn memory_write_fact(
    db: State<'_, Db>,
    project_id: String,
    name: String,
    by: String,
    at: String,
    about: String,
    text: String,
    expected: Option<String>,
) -> AppResult<WriteOutcome> {
    let root = project_root(&db, &project_id)?;
    blocking(move || memory::write_fact(&root, &name, &by, &at, &about, &text, expected.as_deref()))
        .await
}

/// Deletes a fact if the disk still holds `expected`; answers its file, to write it back.
#[tauri::command]
pub async fn memory_remove_fact(
    db: State<'_, Db>,
    project_id: String,
    name: String,
    expected: Option<String>,
) -> AppResult<RemoveOutcome> {
    let root = project_root(&db, &project_id)?;
    blocking(move || memory::remove_fact(&root, &name, expected.as_deref())).await
}

/// The memory of the project an agent's node belongs to.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentMemory {
    /// Kept by the interface for an Undo that may come after the caller's node is gone.
    pub project_id: String,
    /// "" when there are none.
    pub instructions: String,
    pub facts: Vec<Fact>,
    pub skipped: u32,
}

/// What an agent's tool shows: the caller's own project, never another.
#[tauri::command]
pub async fn memory_agent(db: State<'_, Db>, node_id: String) -> AppResult<AgentMemory> {
    let project = db.with(|conn| notes::project_of_node(conn, &node_id))?;
    let root = PathBuf::from(project.path);
    let (instructions, list) = blocking(move || {
        // Instructions that cannot be read (not text, too big) are left out, as a launch leaves them out:
        // the facts still answer, and an agent can still save one.
        let instructions = memory::instructions(&root).unwrap_or_else(|err| {
            log::warn!("memory instructions left out of the tool's answer: {err}");
            None
        });
        Ok((instructions, memory::learned(&root)?))
    })
    .await?;
    Ok(AgentMemory {
        project_id: project.id,
        instructions: instructions.map(|file| file.text).unwrap_or_default(),
        facts: list.facts,
        skipped: list.skipped,
    })
}
