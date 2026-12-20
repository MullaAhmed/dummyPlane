//! "Remove the engine": what it downloaded goes, the chats stay, and the next chat downloads it again. Only the
//! interface calls these (`src/engine/removeEngine.ts`): no tool of an agent names them.

use std::path::PathBuf;

use tauri::{AppHandle, Manager, State};

use crate::agents::engine::{EngineInfo, EngineState};
use crate::agents::engine_fetch::Depot;
use crate::agents::engine_remove;

/// The running engine's address and token; nothing when none runs. It starts none.
#[tauri::command]
pub fn engine_running(engine: State<'_, EngineState>) -> Option<EngineInfo> {
    engine.running()
}

/// Stops the engine, then removes its programs and its browser. The interface refuses first while a chat works. Answers
/// the folders that stayed because something uses them.
#[tauri::command]
pub async fn engine_remove_downloads(app: AppHandle) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let folder = |found: tauri::Result<PathBuf>| {
            found.map_err(|err| format!("engine-failed: no data folder: {err}"))
        };
        let local = folder(app.path().app_local_data_dir())?;
        let data = folder(app.path().app_data_dir())?;
        // A download under way ends first: nothing writes where this removes.
        let left = app.state::<Depot>().alone(|| {
            app.state::<EngineState>().stop();
            engine_remove::remove_downloads(&local, &data)
        });
        Ok(left.iter().map(|path| path.display().to_string()).collect())
    })
    .await
    .map_err(|err| format!("engine-failed: {err}"))?
}
