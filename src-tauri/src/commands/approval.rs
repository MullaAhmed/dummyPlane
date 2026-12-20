//! What waits for the user in a project, and what only the user does about it: approve, start without, and save as
//! themselves (docs/design/library.md, "Why an agent cannot approve"). The interface names these commands in `src/library/`
//! alone, which no tool, mission or start of an agent reaches.

use std::path::{Path, PathBuf};

use tauri::{AppHandle, Manager};

use super::notes::{blocking, project_root};
use super::plugins::{Target, on_a_thread};
use crate::agents::extensions::{self, Places};
use crate::agents::plugins::{Action, Cli, Outcome as PluginOutcome};
use crate::db::Db;
use crate::error::{AppError, AppResult};
use crate::library::approvals::Approvals;
use crate::library::folders::{self, FolderWaits};
use crate::library::made::Mine;
use crate::library::origin::{self, Origin};
use crate::library::setup::Program;
use crate::library::waiting::{self, Chosen, Decision, Outcome, Text, Waiting, Where};
use crate::skills::{CopyOutcome, Source};
use crate::studio::WriteOutcome;

/// Both folders of a question: the project's, and the one an agent starts in (none: the project's).
fn folders(
    app: &AppHandle,
    project_id: &str,
    folder: Option<String>,
) -> AppResult<(PathBuf, PathBuf)> {
    let project = project_root(&app.state::<Db>(), project_id)?;
    let folder = folder.map_or_else(|| project.clone(), PathBuf::from);
    if !folder.is_absolute() || !folder.is_dir() {
        return Err(AppError::NotFound("This folder is not there.".into()));
    }
    Ok((project, folder))
}

/// What waits in a folder of the project; with `program`, whether starting it asks.
#[tauri::command]
pub async fn library_waiting(
    app: AppHandle,
    project_id: String,
    folder: Option<String>,
    program: Option<Program>,
) -> AppResult<Waiting> {
    blocking(move || {
        let (project, folder) =
            folders(&app, &project_id, folder).map_err(|err| err.to_string())?;
        let (approvals, db) = (app.state::<Approvals>(), app.state::<Db>());
        let (waiting, _) = waiting::look(&approvals, &db, &project_id, &project, &folder, program);
        Ok(waiting::unshown_counted(waiting, &project, &folder))
    })
    .await
}

/// The folders of the project in which something waits, its own first: its worktrees and where its agents run too.
#[tauri::command]
pub async fn library_waiting_folders(
    app: AppHandle,
    project_id: String,
) -> AppResult<Vec<FolderWaits>> {
    blocking(move || {
        let (approvals, db) = (app.state::<Approvals>(), app.state::<Db>());
        let project = project_root(&db, &project_id).map_err(|err| err.to_string())?;
        let runs = db
            .with(|conn| folders::saved_runs(conn, &project_id))
            .map_err(|err| err.to_string())?;
        Ok(folders::waiting_in(
            &approvals,
            &db,
            &project_id,
            &project,
            &runs,
        ))
    })
    .await
}

/// How many of the project's approvals the user gave by a press.
#[tauri::command]
pub async fn library_approved(app: AppHandle, project_id: String) -> AppResult<usize> {
    blocking(move || {
        let (approvals, db) = (app.state::<Approvals>(), app.state::<Db>());
        approvals
            .given(&db, &project_id)
            .map_err(|err| err.to_string())
    })
    .await
}

/// The user takes back what they approved in the project, as a whole: the next start holds back again.
#[tauri::command]
pub async fn library_take_back(app: AppHandle, project_id: String) -> AppResult<usize> {
    blocking(move || {
        let (approvals, db) = (app.state::<Approvals>(), app.state::<Db>());
        approvals
            .take_back(&db, &project_id)
            .map_err(|err| err.to_string())
    })
    .await
}

/// What approving one thing that waits, or one item of the Library with all it names, would approve: each file or setting
/// of it that is not approved, as it was approved and as it is.
#[tauri::command]
pub async fn library_texts(
    app: AppHandle,
    project_id: String,
    folder: Option<String>,
    id: String,
) -> AppResult<Vec<Text>> {
    blocking(move || {
        let (project, folder) =
            folders(&app, &project_id, folder).map_err(|err| err.to_string())?;
        let (approvals, db) = (app.state::<Approvals>(), app.state::<Db>());
        let places = Places::of(&project, None);
        let version = |id: &str| extensions::installed_version(places.as_ref()?, id);
        let at = Where {
            project_id: &project_id,
            project: &project,
            folder: &folder,
            program: None,
            installed: &version,
        };
        waiting::texts(&approvals, &db, at, &id).map_err(|err| err.to_string())
    })
    .await
}

/// The commit that brought some files, by the paths `library_waiting` gave.
#[tauri::command]
pub async fn library_origin(
    app: AppHandle,
    project_id: String,
    folder: Option<String>,
    paths: Vec<String>,
) -> AppResult<Origin> {
    blocking(move || {
        let (_, folder) = folders(&app, &project_id, folder).map_err(|err| err.to_string())?;
        Ok(origin::of(&folder, &paths))
    })
    .await
}

async fn decide(
    app: AppHandle,
    project_id: String,
    folder: Option<String>,
    program: Option<Program>,
    chosen: Vec<Chosen>,
    decision: Decision,
) -> AppResult<Outcome> {
    blocking(move || {
        let (project, folder) =
            folders(&app, &project_id, folder).map_err(|err| err.to_string())?;
        let (approvals, db) = (app.state::<Approvals>(), app.state::<Db>());
        let places = Places::of(&project, None);
        let version = |id: &str| extensions::installed_version(places.as_ref()?, id);
        let at = Where {
            project_id: &project_id,
            project: &project,
            folder: &folder,
            program,
            installed: &version,
        };
        let outcome = waiting::decide(&approvals, &db, at, &chosen, decision);
        let counted = |now| waiting::unshown_counted(now, &project, &folder);
        Ok(match outcome {
            Outcome::Done { saved, now } => Outcome::Done {
                saved,
                now: counted(now),
            },
            Outcome::Changed { now } => Outcome::Changed { now: counted(now) },
        })
    })
    .await
}

/// The user approves what they were shown, each thing by its fingerprint: all of it, or nothing when one has changed.
#[tauri::command]
pub async fn library_approve(
    app: AppHandle,
    project_id: String,
    folder: Option<String>,
    program: Option<Program>,
    chosen: Vec<Chosen>,
) -> AppResult<Outcome> {
    decide(app, project_id, folder, program, chosen, Decision::Approve).await
}

/// The user starts without what they were shown: these versions are not asked about again.
#[tauri::command]
pub async fn library_start_without(
    app: AppHandle,
    project_id: String,
    folder: Option<String>,
    program: Option<Program>,
    chosen: Vec<Chosen>,
) -> AppResult<Outcome> {
    decide(
        app,
        project_id,
        folder,
        program,
        chosen,
        Decision::StartWithout,
    )
    .await
}

/// Does `save` as the user.
async fn as_the_user<T: Send + 'static>(
    app: AppHandle,
    project_id: String,
    save: impl FnOnce(Mine) -> Result<T, String> + Send + 'static,
) -> AppResult<T> {
    blocking(move || {
        let (approvals, db) = (app.state::<Approvals>(), app.state::<Db>());
        let project = project_root(&db, &project_id).map_err(|err| err.to_string())?;
        save(Mine {
            approvals: &approvals,
            db: &db,
            project_id: &project_id,
            project: &project,
        })
    })
    .await
}

/// `studio_write`, by the user's own hand in Code Studio. `shown`: the version the editor was filled from.
#[tauri::command]
pub async fn library_save_file(
    app: AppHandle,
    project_id: String,
    path: String,
    content: String,
    expected: Option<String>,
    shown: Option<String>,
) -> AppResult<WriteOutcome> {
    as_the_user(app, project_id, move |mine| {
        mine.save_file(&path, &content, expected.as_deref(), shown.as_deref())
    })
    .await
}

/// `skills_write`, by the user's own hand in Settings › Skills.
#[tauri::command]
pub async fn library_save_skill(
    app: AppHandle,
    project_id: String,
    name: String,
    description: String,
    body: String,
    expected: Option<String>,
) -> AppResult<WriteOutcome> {
    as_the_user(app, project_id, move |mine| {
        mine.save_skill(&name, &description, &body, expected.as_deref())
    })
    .await
}

/// `skills_copy`, by the user's own hand in Settings › Skills.
#[tauri::command]
pub async fn library_copy_skill(
    app: AppHandle,
    project_id: String,
    name: String,
    from: String,
    to: String,
) -> AppResult<CopyOutcome> {
    as_the_user(app, project_id, move |mine| {
        let folder =
            |key: &str| Source::from_key(key).ok_or_else(|| format!("unknown skill folder: {key}"));
        mine.copy_skill(&name, folder(&from)?, folder(&to)?)
    })
    .await
}

/// `plugins_run`, by the user's own hand in Settings › Plugins, in an open project.
#[tauri::command]
pub async fn library_run_plugin(
    app: AppHandle,
    cli: Cli,
    project_id: String,
    config_dir: Option<String>,
    action: Action,
) -> AppResult<PluginOutcome> {
    let target = Target::new(
        &app.state::<Db>(),
        cli,
        Some(project_id.clone()),
        config_dir,
    )?;
    on_a_thread(move || {
        let (approvals, db) = (app.state::<Approvals>(), app.state::<Db>());
        let project: &Path = &project_root(&db, &project_id)?;
        let plugin = match &action {
            Action::Switch { id, on: true, .. } | Action::Install { id, .. } => id.clone(),
            // Nothing else of the page turns a plugin on.
            _ => return target.change(&action),
        };
        Mine {
            approvals: &approvals,
            db: &db,
            project_id: &project_id,
            project,
        }
        .switch_plugin(&plugin, || target.change(&action))
    })
    .await
}
