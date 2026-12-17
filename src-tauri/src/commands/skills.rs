//! The project's skills (`crate::skills`): by project for Settings › Skills, by node for an agent's `skills` and
//! `skill` tools, which only read. Names and folder keys only, never paths.

use std::path::PathBuf;

use tauri::State;

use super::notes::{blocking, project_root};
use crate::db::Db;
use crate::error::{AppError, AppResult};
use crate::notes;
use crate::skills::{self, CopyOutcome, DeleteOutcome, OpenedSkill, SkillList, Source};
use crate::studio::WriteOutcome;

/// The folder of the project a node belongs to, on screen or not.
fn node_root(db: &Db, node_id: &str) -> AppResult<PathBuf> {
    let project = db.with(|conn| notes::project_of_node(conn, node_id))?;
    Ok(PathBuf::from(project.path))
}

fn source_of(key: &str) -> AppResult<Source> {
    Source::from_key(key)
        .ok_or_else(|| AppError::InvalidInput(format!("unknown skill folder: {key}")))
}

/// Every skill of the project, dummyPlane's own first.
#[tauri::command]
pub async fn skills_list(db: State<'_, Db>, project_id: String) -> AppResult<SkillList> {
    let root = project_root(&db, &project_id)?;
    blocking(move || Ok(skills::list(&root))).await
}

#[tauri::command]
pub async fn skills_read(
    db: State<'_, Db>,
    project_id: String,
    source: String,
    name: String,
) -> AppResult<OpenedSkill> {
    let root = project_root(&db, &project_id)?;
    let source = source_of(&source)?;
    blocking(move || skills::read(&root, source, &name)).await
}

/// Writes a skill of dummyPlane's own if its SKILL.md still holds `expected` (null: a new one).
#[tauri::command]
pub async fn skills_write(
    db: State<'_, Db>,
    project_id: String,
    name: String,
    description: String,
    body: String,
    expected: Option<String>,
) -> AppResult<WriteOutcome> {
    let root = project_root(&db, &project_id)?;
    blocking(move || skills::write(&root, &name, &description, &body, expected.as_deref())).await
}

#[tauri::command]
pub async fn skills_delete(
    db: State<'_, Db>,
    project_id: String,
    name: String,
    expected: String,
) -> AppResult<DeleteOutcome> {
    let root = project_root(&db, &project_id)?;
    blocking(move || skills::delete(&root, &name, &expected)).await
}

/// Copies a skill's folder to another folder of the project, on the user's command.
#[tauri::command]
pub async fn skills_copy(
    db: State<'_, Db>,
    project_id: String,
    name: String,
    from: String,
    to: String,
) -> AppResult<CopyOutcome> {
    let root = project_root(&db, &project_id)?;
    let (from, to) = (source_of(&from)?, source_of(&to)?);
    blocking(move || skills::copy(&root, &name, from, to)).await
}

/// The skills an agent's `skills` tool lists: its project's.
#[tauri::command]
pub async fn skills_agent_list(db: State<'_, Db>, node_id: String) -> AppResult<SkillList> {
    let root = node_root(&db, &node_id)?;
    blocking(move || Ok(skills::list(&root))).await
}

/// One skill whole, for an agent's `skill` tool. Without a folder, dummyPlane's own, else the first folder that has it.
#[tauri::command]
pub async fn skills_agent_read(
    db: State<'_, Db>,
    node_id: String,
    name: String,
    source: Option<String>,
) -> AppResult<OpenedSkill> {
    let root = node_root(&db, &node_id)?;
    let source = source.as_deref().map(source_of).transpose()?;
    blocking(move || match source {
        Some(source) => skills::read(&root, source, &name),
        None => Source::ALL
            .into_iter()
            .find_map(|source| skills::read(&root, source, &name).ok())
            .ok_or_else(|| {
                format!("no skill named {name} in this project: call skills for the list")
            }),
    })
    .await
}
