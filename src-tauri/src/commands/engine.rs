//! The engine, for the interface: start it, and tell which canvas node each of its chats is.
//! Errors are plain strings that start with a code: `engine-missing: <path>`, `engine-version: <found and needed>`,
//! `engine-owned: <home>` (another dummyPlane has it), `engine-failed: <detail>`.

use std::path::PathBuf;

use tauri::{AppHandle, Manager, State};

use crate::agents::engine::{EngineInfo, EngineState, Launch, Limits, pinned_version};
use crate::commands::agents::AgentState;

/// The environment variable that points at an engine to run instead of the one in the data folder.
const EXE_VARIABLE: &str = "DUMMYPLANE_ENGINE_EXE";

fn launch_of(app: &AppHandle) -> Result<Launch, String> {
    let data_dir = app
        .path()
        .app_data_dir()
        .map_err(|err| format!("engine-failed: no data folder: {err}"))?;
    let mcp_url = app
        .try_state::<AgentState>()
        .and_then(|state| state.mcp_url())
        .ok_or("engine-failed: dummyPlane's tool server is not running")?;
    let app_exe = std::env::current_exe()
        .map_err(|err| format!("engine-failed: the app's own program is unknown: {err}"))?;
    let exe_override = std::env::var_os(EXE_VARIABLE).map(PathBuf::from);
    Ok(Launch {
        engine_dir: data_dir.join("engine").join("t3"),
        data_dir,
        leading_args: Vec::new(),
        version: exe_override.is_none().then(pinned_version),
        limits: Limits::default(),
        exe_override,
        mcp_url,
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
        let launch = launch_of(&app)?;
        app.state::<EngineState>().start(&launch)
    })
    .await
    .map_err(|err| format!("engine-failed: {err}"))?
}

/// From now on, a tool call of the chat `thread_id` acts as `node_id`.
#[tauri::command]
pub fn engine_bind_chat(engine: State<'_, EngineState>, node_id: String, thread_id: String) {
    engine.bind_chat(&node_id, &thread_id);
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
