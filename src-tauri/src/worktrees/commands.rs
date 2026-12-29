//! What the interface calls (`src/worktrees/ipc.ts`). The removal and the approval answer a person's click: no tool of
//! an agent reaches them.

use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::{AppHandle, Manager, State};

use super::home;
use super::offer::{self, Known, Named, Offer, Offers, Rebuildable, Removal, Saved};
use super::safe::{git, listed_worktrees, locate, same_folder};
use super::scratch_files::{self, AtWork, Scratch};
use super::setup::{self, ProjectFile, Ran, SetupCommand};
use super::sweep;
use crate::db::{self, Db};
use crate::error::{AppError, AppResult};
use crate::git::judged;

/// Git can take seconds on a large repository: off the async runtime.
async fn blocking<T: Send + 'static>(
    job: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> AppResult<T> {
    judged::blocking(job)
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

/// The project's worktrees by name, to show while `worktrees_offers` judges them.
#[tauri::command]
pub async fn worktrees_names(project: String) -> AppResult<Vec<Named>> {
    blocking(move || offer::names(Path::new(&project))).await
}

#[tauri::command]
pub async fn worktrees_offers(
    db: State<'_, Db>,
    project: String,
    base: Option<String>,
    known: Known,
) -> AppResult<Offers> {
    let saved = saved(&db)?;
    blocking(move || offer::page(Path::new(&project), base.as_deref(), &known, &saved)).await
}

/// The folders the person chose for their agents to work in (`home::Chosen`).
const FOLDER_KEY: &str = "worktrees.folder";

/// Reads them at the app's start. Unreadable: the default holds, and what is stored stays until the next change.
pub fn read_folder(app: &AppHandle) {
    let read = app
        .try_state::<Db>()
        .and_then(|db| db.with(|conn| db::settings::get(conn, FOLDER_KEY)).ok())
        .flatten()
        .and_then(|value| serde_json::from_value(value).ok());
    if let Some(chosen) = read {
        home::set(chosen);
    }
}

/// Where a project's agents work, for Settings › Worktrees.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderView {
    /// The folder in use, whole.
    folder: PathBuf,
    /// What was chosen for this project, and for every project.
    project: Option<String>,
    everywhere: Option<String>,
    /// The folder without any choice, and the one with every project's choice alone.
    default: PathBuf,
    shared: PathBuf,
}

fn folder_view(main: &Path) -> FolderView {
    let chosen = home::chosen();
    let shared = home::Chosen {
        projects: std::collections::BTreeMap::new(),
        ..chosen.clone()
    };
    FolderView {
        folder: chosen.home(main),
        project: chosen.projects.get(&home::key(main)).cloned(),
        default: home::default_of(main),
        shared: shared.home(main),
        everywhere: chosen.everywhere,
    }
}

#[tauri::command]
pub async fn worktrees_folder(project: String) -> AppResult<FolderView> {
    blocking(move || Ok(folder_view(&home::project_of(Path::new(&project))))).await
}

/// The person's choice of folder, for `project` or for every project; none goes back to the default. Refused, with why,
/// before anything changes (`home::refused`). No worktree moves: those made before stay where they are.
#[tauri::command]
pub async fn worktrees_folder_set(
    app: AppHandle,
    project: String,
    everywhere: bool,
    folder: Option<String>,
) -> AppResult<FolderView> {
    blocking(move || {
        let main = home::project_of(Path::new(&project));
        let folder = folder
            .map(|folder| folder.trim().to_string())
            .filter(|folder| !folder.is_empty());
        if let Some(folder) = &folder {
            let person = crate::commands::agents::user_home();
            if let Some(why) = home::refused(folder, Some(&main), &person) {
                return Err(why.to_string());
            }
            std::fs::create_dir_all(folder)
                .map_err(|err| format!("This folder could not be made: {err}"))?;
        }
        // One change at a time: two would each write what the other had not read.
        static CHANGING: std::sync::Mutex<()> = std::sync::Mutex::new(());
        let _one = crate::sync::lock(&CHANGING);
        let chosen = home::chosen().with((!everywhere).then_some(main.as_path()), folder);
        let value = serde_json::to_value(&chosen).map_err(|err| err.to_string())?;
        app.state::<Db>()
            .with(|conn| db::settings::set(conn, FOLDER_KEY, &value))
            .map_err(|err| err.to_string())?;
        home::set(chosen);
        Ok(folder_view(&main))
    })
    .await
}

/// The temporary files of the project's agents, a folder each. `at_work`: the agents at work now, of every project.
#[tauri::command]
pub async fn worktrees_scratch(project: String, at_work: Vec<AtWork>) -> AppResult<Vec<Scratch>> {
    blocking(move || Ok(scratch_files::list(Path::new(&project), &at_work))).await
}

/// The person's click on Remove, once asked: `scratch_files::remove`.
#[tauri::command]
pub async fn worktrees_scratch_remove(
    project: String,
    path: String,
    at_work: Vec<AtWork>,
) -> AppResult<()> {
    blocking(move || scratch_files::remove(Path::new(&project), Path::new(&path), &at_work)).await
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

/// The sweep's world as the app sees it now. The clock is compared with the time the app has run: a gap means it
/// jumped, and the run only looks.
fn world_now<'a>(
    home: &'a str,
    data: &'a Path,
    project: &Path,
    exe: Option<&'a Path>,
    running: &'a [sweep::running::Running],
) -> sweep::World<'a> {
    static STARTED: std::sync::LazyLock<(std::time::Instant, std::time::SystemTime)> =
        std::sync::LazyLock::new(|| (std::time::Instant::now(), std::time::SystemTime::now()));
    let (mono, wall) = *STARTED;
    let now = std::time::SystemTime::now();
    let ran = mono.elapsed().as_secs() as i64;
    let walked = now.duration_since(wall).map_or(-1, |d| d.as_secs() as i64);
    // The drive of the project's worktrees, not the app's data folder's.
    let free = crate::mission::warm::free_space(project);
    sweep::World {
        home,
        data,
        app_exe: exe,
        now,
        clock_jumped: (walked - ran).abs() > 600,
        on_battery: on_battery(),
        drive_low: free.is_some_and(|free| free < LOW_DRIVE),
        running,
    }
}

/// Under this much free space the drive is low: the warning shows, and the cleanup runs on battery too.
pub const LOW_DRIVE: u64 = 20 * 1024 * 1024 * 1024;

#[cfg(windows)]
fn on_battery() -> bool {
    use windows_sys::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};
    // SAFETY: the status is written by the call.
    unsafe {
        let mut status: SYSTEM_POWER_STATUS = std::mem::zeroed();
        GetSystemPowerStatus(&mut status) != 0 && status.ACLineStatus == 0
    }
}

#[cfg(not(windows))]
fn on_battery() -> bool {
    false
}

fn data_dir(app: &AppHandle) -> AppResult<PathBuf> {
    app.path()
        .app_data_dir()
        .map_err(|err| AppError::Io(std::io::Error::other(err.to_string())))
}

/// Where the page saves the cleanup's settings in the app's own (`settings` table).
pub const RULES_KEY: &str = "worktrees.cleanup";

/// The cleanup's settings as the app saved them, read here at each run, never handed in by the page. Unreadable, or
/// missing once they were read, is an error: the run only looks. Never saved yet: the defaults.
fn read_rules(db: &Db, data: &Path) -> Result<sweep::Rules, String> {
    let raw: Option<String> = db
        .with(|conn| {
            use rusqlite::OptionalExtension;
            Ok(conn
                .query_row(
                    "SELECT value_json FROM settings WHERE key = ?1",
                    [RULES_KEY],
                    |row| row.get(0),
                )
                .optional()?)
        })
        .map_err(|err| format!("the cleanup's settings cannot be read: {err}"))?;
    let mut state = sweep::record::read_state(data);
    match raw {
        Some(text) => {
            let rules = serde_json::from_str::<sweep::Rules>(&text)
                .map_err(|_| "the cleanup's settings cannot be read".to_string())?;
            if !state.rules_seen {
                state.rules_seen = true;
                sweep::record::write_state(data, &state)?;
            }
            Ok(rules)
        }
        None if state.rules_seen => Err("the cleanup's settings are missing".into()),
        None => Ok(sweep::Rules::default()),
    }
}

/// The cleanup's rules as Rust reads them, for the page to show: an error when they cannot be read or hold a value the
/// page does not offer, and the page then shows no switch position it does not know.
#[tauri::command]
pub async fn worktrees_cleanup_rules(app: AppHandle, db: State<'_, Db>) -> AppResult<sweep::Rules> {
    let data = data_dir(&app)?;
    read_rules(&db, &data)
        .and_then(sweep::Rules::checked)
        .map_err(AppError::InvalidInput)
}

/// One change of the rules (`sweep::change_rules`): made on the rules as they stand on disk, written whole once
/// checked, refused when they cannot be read. Answers the rules as saved.
#[tauri::command]
pub async fn worktrees_cleanup_change(
    app: AppHandle,
    db: State<'_, Db>,
    change: sweep::RuleChange,
) -> AppResult<sweep::Rules> {
    let data = data_dir(&app)?;
    let rules =
        sweep::change_rules(read_rules(&db, &data), change).map_err(AppError::InvalidInput)?;
    let value =
        serde_json::to_value(rules).map_err(|err| AppError::InvalidInput(err.to_string()))?;
    db.with(|conn| db::settings::set(conn, RULES_KEY, &value))?;
    Ok(rules)
}

/// Whether the cleanup can run in this build (`sweep::AVAILABLE`): the page asks before it starts its timer.
#[tauri::command]
pub fn worktrees_cleanup_available() -> bool {
    sweep::AVAILABLE
}

/// One run of the cleanup on `project`, for the timer, the drive running low or the person's button.
#[tauri::command]
pub async fn worktrees_sweep(
    app: AppHandle,
    db: State<'_, Db>,
    project: String,
    base: Option<String>,
    known: Known,
    trigger: sweep::Trigger,
) -> AppResult<sweep::Swept> {
    let saved = saved(&db)?;
    let data = data_dir(&app)?;
    let rules = read_rules(&db, &data);
    blocking(move || {
        let home = data.to_string_lossy().into_owned();
        let exe = std::env::current_exe().ok();
        let running = sweep::running::now();
        let world = world_now(&home, &data, Path::new(&project), exe.as_deref(), &running);
        // One run per project at a time.
        static RUNNING: std::sync::Mutex<()> = std::sync::Mutex::new(());
        let _one = crate::sync::lock(&RUNNING);
        sweep::sweep(
            Path::new(&project),
            base.as_deref(),
            &known,
            &saved,
            rules,
            trigger,
            &world,
        )
    })
    .await
}

/// What the cleanup will do with each worktree and when, read only (but for the time it starts for those it never saw).
#[tauri::command]
pub async fn worktrees_plans(
    app: AppHandle,
    db: State<'_, Db>,
    project: String,
    base: Option<String>,
    known: Known,
) -> AppResult<Vec<sweep::Plan>> {
    let saved = saved(&db)?;
    let data = data_dir(&app)?;
    // For what is shown only: a run reads them again, and only looks when they cannot be read.
    let rules = read_rules(&db, &data)
        .and_then(sweep::Rules::checked)
        .unwrap_or_default();
    blocking(move || {
        let home = data.to_string_lossy().into_owned();
        let exe = std::env::current_exe().ok();
        let running = sweep::running::now();
        let world = world_now(&home, &data, Path::new(&project), exe.as_deref(), &running);
        sweep::plans(
            Path::new(&project),
            base.as_deref(),
            &known,
            &saved,
            &rules,
            &world,
        )
        .map(|(_, _, plans)| plans)
    })
    .await
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpaceView {
    #[serde(flatten)]
    space: sweep::space::Space,
    low_drive: u64,
    /// Whether the cleanup can run in this build.
    available: bool,
    /// The last 30 days' removals, the newest first.
    gone: Vec<sweep::Gone>,
    first_seen: Option<u64>,
    last_run: Option<u64>,
    last_words: Option<String>,
}

/// The room the worktrees take, the drive's, what went lately and the last run. `fresh`: walk the sizes again.
#[tauri::command]
pub async fn worktrees_space(app: AppHandle, project: String, fresh: bool) -> AppResult<SpaceView> {
    let data = data_dir(&app)?;
    blocking(move || {
        let space = sweep::space::space(Path::new(&project), fresh)?;
        let (root, _) = locate(Path::new(&project))?;
        let now = sweep::clock::secs(std::time::SystemTime::now());
        let state = sweep::record::read_state(&data);
        let project = state.projects.get(&sweep::record::key(&root));
        Ok(SpaceView {
            space,
            low_drive: LOW_DRIVE,
            available: sweep::AVAILABLE,
            gone: sweep::record::gone_since(&data, &root, now.saturating_sub(30 * 86_400)),
            first_seen: project.map(|p| p.first_seen),
            last_run: project.map(|p| p.last_run),
            last_words: project.map(|p| p.last_words.clone()),
        })
    })
    .await
}

/// "Bring back": the removed worktree `name` again on its branch, which was kept.
#[tauri::command]
pub async fn worktrees_bring_back(
    project: String,
    name: String,
    branch: String,
) -> AppResult<String> {
    blocking(move || sweep::bring_back(Path::new(&project), &name, &branch)).await
}
