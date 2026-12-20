//! What the interface calls (`src/worktrees/ipc.ts`). The removal and the approval answer a person's click: no tool of
//! an agent reaches them.

use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::{AppHandle, Manager, State};

use super::offer::{self, Known, Offer, Offers, Rebuildable, Removal, Saved};
use super::safe::{git, listed_worktrees, locate, same_folder};
use super::setup::{self, ProjectFile, Ran, SetupCommand};
use crate::db::{self, Db};
use crate::error::{AppError, AppResult};

/// Git can take seconds on a large repository: off the async runtime.
async fn blocking<T: Send + 'static>(
    job: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> AppResult<T> {
    tauri::async_runtime::spawn_blocking(job)
        .await
        .map_err(|err| AppError::Io(std::io::Error::other(err.to_string())))?
        .map_err(|err| {
            log::warn!("worktrees: {err}");
            AppError::InvalidInput(err)
        })
}

/// Every node and project the app has saved, of every workspace: read at each question and again at the click.
fn saved(db: &Db) -> AppResult<Saved> {
    db.with(|conn| {
        let mut statement = conn.prepare("SELECT id, payload_json FROM nodes")?;
        let nodes = statement
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
            .collect::<rusqlite::Result<_>>()?;
        let projects = db::projects::list(conn)?
            .into_iter()
            .map(|project| (project.name, project.path))
            .collect();
        Ok(Saved { nodes, projects })
    })
}

/// The app's file of approved setup commands, outside every repository.
fn approvals(app: &AppHandle) -> AppResult<PathBuf> {
    let data = app
        .path()
        .app_data_dir()
        .map_err(|err| AppError::Io(std::io::Error::other(err.to_string())))?;
    Ok(data.join("worktree-approvals.json"))
}

#[tauri::command]
pub async fn worktrees_offers(
    db: State<'_, Db>,
    project: String,
    base: Option<String>,
    known: Known,
) -> AppResult<Offers> {
    let saved = saved(&db)?;
    blocking(move || offer::offers(Path::new(&project), base.as_deref(), &known, &saved)).await
}

/// How long sizing what a build makes again may take.
const SIZING: std::time::Duration = std::time::Duration::from_secs(20);

/// What goes with a worktree and can be made again, with the room it frees: read after the offers, one worktree at a time.
#[tauri::command]
pub async fn worktrees_rebuildable(project: String, worktree: String) -> AppResult<Rebuildable> {
    blocking(move || offer::rebuildable(Path::new(&project), Path::new(&worktree), SIZING)).await
}

#[tauri::command]
pub async fn worktrees_remove(
    db: State<'_, Db>,
    project: String,
    base: Option<String>,
    known: Known,
    chosen: Vec<Offer>,
) -> AppResult<Removal> {
    let saved = saved(&db)?;
    blocking(move || {
        offer::remove(
            Path::new(&project),
            base.as_deref(),
            &known,
            &saved,
            &chosen,
        )
    })
    .await
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BranchRef {
    name: String,
    is_default: bool,
}

/// The project's local branches, the one it merges into marked.
#[tauri::command]
pub async fn worktrees_branches(project: String) -> AppResult<Vec<BranchRef>> {
    blocking(move || {
        let (root, _) = locate(Path::new(&project))?;
        let default = offer::main_branch(&root, None).ok();
        let names = git(
            &root,
            &["for-each-ref", "--format=%(refname:short)", "refs/heads"],
        )?;
        Ok(names
            .lines()
            .map(|name| BranchRef {
                name: name.to_string(),
                is_default: default.as_deref() == Some(name),
            })
            .collect())
    })
    .await
}

#[tauri::command]
pub async fn worktrees_project_file(project: String) -> AppResult<ProjectFile> {
    blocking(move || setup::project_file(Path::new(&project))).await
}

#[tauri::command]
pub async fn worktrees_setup_commands(
    app: AppHandle,
    project: String,
) -> AppResult<Vec<SetupCommand>> {
    let store = approvals(&app)?;
    blocking(move || setup::setup_commands(Path::new(&project), &store)).await
}

#[tauri::command]
pub async fn worktrees_approve_setup(
    app: AppHandle,
    project: String,
    commands: Vec<String>,
) -> AppResult<()> {
    let store = approvals(&app)?;
    blocking(move || setup::approve_setup(Path::new(&project), &store, &commands)).await
}

#[tauri::command]
pub async fn worktrees_run_setup(
    app: AppHandle,
    project: String,
    worktree: String,
) -> AppResult<Vec<Ran>> {
    let store = approvals(&app)?;
    blocking(move || {
        let (project, worktree) = (Path::new(&project), Path::new(&worktree));
        // Only ever in a worktree of this project, never in its own checkout or elsewhere on the disk.
        let (root, _) = locate(project)?;
        let listed = listed_worktrees(&root)?;
        let ours = listed
            .iter()
            .any(|l| same_folder(&l.path, worktree) && !same_folder(&l.path, &root));
        if !ours {
            return Err(format!(
                "{} is not a worktree of this project.",
                worktree.display()
            ));
        }
        setup::run_setup(project, worktree, &store)
    })
    .await
}
