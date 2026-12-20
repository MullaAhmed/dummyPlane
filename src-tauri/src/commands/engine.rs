//! The engine, for the interface: start it, and tell which canvas node each of its chats is.
//! Errors are plain strings that start with a code: `engine-missing: <path>`, `engine-absent: <MB to download>` (this PC
//! does not have this version of it yet: `engine_get`), `engine-fetch: <why>`, `engine-version: <found and needed>`,
//! `engine-owned: <home>` (another dummyPlane has it), `engine-failed: <detail>`, and
//! `engine-damaged: copy=<ms since 1970, or none>: <detail>` (the chats' database stops it: `engine_restore_copy` and
//! `engine_begin_anew`, both on the person's click and neither an agent's tool).

use std::path::PathBuf;

use tauri::{AppHandle, Manager, State, ipc::Channel};

use crate::agents::engine::{EngineInfo, EngineState, Launch, Limits, Missed};
use crate::agents::engine_fetch::{Depot, Pinned, Progress};
use crate::commands::agents::AgentState;

/// The environment variable that points at an engine to run instead of the one in the data folder.
const EXE_VARIABLE: &str = "DUMMYPLANE_ENGINE_EXE";
/// Where to get the engine instead of its usual address, to try a download. What comes is checked all the same.
const URL_VARIABLE: &str = "DUMMYPLANE_ENGINE_URL";

fn pinned() -> Pinned {
    let pinned = Pinned::of_app();
    match std::env::var(URL_VARIABLE) {
        Ok(url) if !url.is_empty() => Pinned { url, ..pinned },
        _ => pinned,
    }
}

/// The engines of this PC. In the local data folder: half a gigabyte must not follow the user to another PC.
pub fn depot(app: &AppHandle) -> Result<Depot, String> {
    app.path()
        .app_local_data_dir()
        .map(|dir| Depot::new(dir.join("engine-programs")))
        .map_err(|err| format!("engine-failed: no data folder: {err}"))
}

fn launch_of(app: &AppHandle, pinned: &Pinned) -> Result<Launch, String> {
    let data_dir = app
        .path()
        .app_data_dir()
        .map_err(|err| format!("engine-failed: no data folder: {err}"))?;
    let (mcp_url, guard_url) = app
        .try_state::<AgentState>()
        .and_then(|state| Some((state.mcp_url()?, state.chat_guard_url()?)))
        .ok_or("engine-failed: dummyPlane's tool server is not running")?;
    let app_exe = std::env::current_exe()
        .map_err(|err| format!("engine-failed: the app's own program is unknown: {err}"))?;
    let exe_override = std::env::var_os(EXE_VARIABLE).map(PathBuf::from);
    let engine_dir = match app.state::<Depot>().installed(pinned) {
        Some(folder) => folder,
        None if exe_override.is_some() => PathBuf::new(),
        None => return Err(format!("engine-absent: {}", pinned.size / (1024 * 1024))),
    };
    Ok(Launch {
        engine_dir,
        data_dir,
        leading_args: Vec::new(),
        version: exe_override.is_none().then(|| pinned.version.clone()),
        limits: Limits::default(),
        exe_override,
        mcp_url,
        guard_url,
        bridge_exe: bridge_next_to(&app_exe),
    })
}

/// The bridge program, in the folder of the app's own.
fn bridge_next_to(app_exe: &std::path::Path) -> PathBuf {
    let name = if cfg!(windows) {
        "dummyplane-mcp-bridge.exe"
    } else {
        "dummyplane-mcp-bridge"
    };
    app_exe.with_file_name(name)
}

/// Runs the engine hidden, or answers the facts of the one that runs.
#[tauri::command]
pub async fn engine_start(app: AppHandle) -> Result<EngineInfo, String> {
    // Up to some minutes: not on the thread that serves the window.
    tauri::async_runtime::spawn_blocking(move || {
        let pinned = pinned();
        let launch = launch_of(&app, &pinned)?;
        let info = app.state::<EngineState>().start(&launch)?;
        if launch.exe_override.is_none() {
            // This version runs: the ones before have no use any more. Their removal holds nobody up.
            let app = app.clone();
            std::thread::spawn(move || app.state::<Depot>().keep_only(&pinned));
        }
        Ok(info)
    })
    .await
    .map_err(|err| format!("engine-failed: {err}"))?
}

/// Puts the copy of the chats' database back and starts; what was there is moved aside.
#[tauri::command]
pub async fn engine_restore_copy(app: AppHandle) -> Result<(), String> {
    on_database(app, EngineState::bring_back).await
}

/// Starts with no chats; the database and its copies are moved aside.
#[tauri::command]
pub async fn engine_begin_anew(app: AppHandle) -> Result<(), String> {
    on_database(app, EngineState::begin_anew).await
}

async fn on_database(
    app: AppHandle,
    answer: fn(&EngineState, &Launch) -> Result<EngineInfo, String>,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let launch = launch_of(&app, &pinned())?;
        answer(&app.state::<EngineState>(), &launch).map(drop)
    })
    .await
    .map_err(|err| format!("engine-failed: {err}"))?
}

/// Why no copy of the chats' database was made, once; `None` when there is nothing to tell.
#[tauri::command]
pub fn engine_copy_missed(engine: State<'_, EngineState>) -> Option<Missed> {
    engine.copy_missed()
}

/// Downloads the engine, checks it and puts it in place; nothing when this version is here.
#[tauri::command]
pub async fn engine_get(app: AppHandle, told: Channel<Progress>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<Depot>()
            .get(&pinned(), |progress| {
                // The window closed: the engine still comes, for the next time.
                let _ = told.send(progress);
            })
            .map(drop)
    })
    .await
    .map_err(|err| format!("engine-failed: {err}"))?
}

/// From now on, a tool call of the chat `thread_id` acts as `node_id`, and its commands are judged against `folder`.
#[tauri::command]
pub fn engine_bind_chat(
    engine: State<'_, EngineState>,
    node_id: String,
    thread_id: String,
    folder: String,
) {
    engine.bind_chat(&node_id, &thread_id, &folder);
}

/// The node shows no chat any more.
#[tauri::command]
pub fn engine_unbind_chat(engine: State<'_, EngineState>, node_id: String) {
    engine.unbind_chat(&node_id);
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use super::*;

    #[test]
    fn the_bridge_is_next_to_the_app() {
        let app = Path::new("C:/Program Files/dummyPlane/dummyplane.exe");
        let bridge = bridge_next_to(app);
        assert_eq!(bridge.parent(), app.parent());
        assert!(
            bridge
                .file_name()
                .unwrap()
                .to_string_lossy()
                .starts_with("dummyplane-mcp-bridge")
        );
    }
}
