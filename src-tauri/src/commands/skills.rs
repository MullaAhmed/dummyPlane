//! The project's skills (`crate::skills`): by project for Settings › Skills, by node for an agent's `skills` and
//! `skill` tools, which only read. Names and folder keys only, never paths.

use std::collections::HashSet;
use std::path::{Path, PathBuf};

use tauri::{AppHandle, Manager, State};

use super::notes::{blocking, project_root};
use crate::db::Db;
use crate::error::{AppError, AppResult};
use crate::library::approvals::Approvals;
use crate::library::setup;
use crate::library::waiting;
use crate::notes;
use crate::skills::{
    self, CopyOutcome, DeleteOutcome, OpenedSkill, RestoreOutcome, SkillList, Source,
};
use crate::studio::WriteOutcome;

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
    just_made: Option<bool>,
) -> AppResult<DeleteOutcome> {
    let root = project_root(&db, &project_id)?;
    let delete = if just_made == Some(true) {
        skills::unmake
    } else {
        skills::delete
    };
    blocking(move || delete(&root, &name, &expected)).await
}

/// The Undo of a delete, by the `kept` it answered.
#[tauri::command]
pub async fn skills_restore(
    db: State<'_, Db>,
    project_id: String,
    name: String,
    kept: String,
) -> AppResult<RestoreOutcome> {
    let root = project_root(&db, &project_id)?;
    blocking(move || skills::restore(&root, &name, &kept)).await
}

/// At the start of the app: the skills deleted in past runs go for good.
pub fn clear_deleted(db: &Db) {
    if let Ok(projects) = db.with(|conn| crate::db::projects::list(conn)) {
        for project in projects {
            skills::clear_deleted(std::path::Path::new(&project.path));
        }
    }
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
pub async fn skills_agent_list(app: AppHandle, node_id: String) -> AppResult<SkillList> {
    blocking(move || {
        let (root, waits) = skills_of(&app, &node_id)?;
        let mut list = skills::list(&root);
        list.skills
            .retain(|skill| !waits.contains(&skill_place(&root, skill.source, &skill.name)));
        Ok(list)
    })
    .await
}

/// One skill whole, for an agent's `skill` tool. Without a folder, dummyPlane's own, else the first folder that has it.
#[tauri::command]
pub async fn skills_agent_read(
    app: AppHandle,
    node_id: String,
    name: String,
    source: Option<String>,
) -> AppResult<OpenedSkill> {
    let source = source.as_deref().map(source_of).transpose()?;
    blocking(move || {
        let (root, waits) = skills_of(&app, &node_id)?;
        let stands = |source: &Source| !waits.contains(&skill_place(&root, *source, &name));
        match source {
            Some(source) if stands(&source) => skills::read(&root, source, &name),
            Some(_) => Err(not_approved(&name)),
            None => Source::ALL
                .into_iter()
                .filter(stands)
                .find_map(|source| skills::read(&root, source, &name).ok())
                .ok_or_else(|| {
                    if Source::ALL.iter().all(stands) {
                        format!("no skill named {name} in this project: call skills for the list")
                    } else {
                        not_approved(&name)
                    }
                }),
        }
    })
    .await
}

fn not_approved(name: &str) -> String {
    format!("the skill {name} waits: the user has not approved it as it is now. Go on without it")
}

/// Where a skill of the project stands, as what waits is named.
fn skill_place(root: &Path, source: Source, name: &str) -> String {
    setup::place_of(root, &format!("{}/{name}", source.folder()))
}

/// The folder of the project a node belongs to, and the skills in it that wait for the user: no agent is given those.
fn skills_of(app: &AppHandle, node_id: &str) -> Result<(PathBuf, HashSet<String>), String> {
    let db = app.state::<Db>();
    let project = db
        .with(|conn| notes::project_of_node(conn, node_id))
        .map_err(|err| err.to_string())?;
    let root = PathBuf::from(&project.path);
    let approvals = app.state::<Approvals>();
    let (waiting, _) = waiting::look(&approvals, &db, &project.id, &root, &root, None);
    let waits = waiting.waits.into_iter().map(|one| one.unit.path).collect();
    Ok((root, waits))
}
