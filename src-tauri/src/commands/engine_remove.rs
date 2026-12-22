//! "Remove the engine": what it downloaded goes, the chats stay, and the next chat downloads it again. Only the
//! interface calls these (`src/engine/removeEngine.ts`): no tool of an agent names them.
//!
//! The command refuses by itself while anything of a chat runs, as the interface does before it asks: work begun after
//! the question is not cut. Only what the app itself downloaded into its data folders goes (`agents::engine_remove`):
//! never an engine pointed at by hand (`DUMMYPLANE_ENGINE_EXE`), and nothing outside them.

use std::path::PathBuf;
use std::time::Duration;

use serde_json::{Value, json};
use tauri::{AppHandle, Manager, State};

use crate::agents::engine::{EngineInfo, EngineState};
use crate::agents::engine_fetch::Depot;
use crate::agents::engine_prefetch;
use crate::agents::engine_remove;

/// An engine that does not say what it runs within this is left as it is.
const LIST_LIMIT: Duration = Duration::from_secs(10);
/// What a run that is over leaves as a status (`isSettled`), and a chat that never ran.
const AT_REST: [&str; 6] = [
    "idle",
    "completed",
    "interrupted",
    "failed",
    "cancelled",
    "rolled_back",
];

/// The running engine's address and token; nothing when none runs. It starts none.
#[tauri::command]
pub fn engine_running(engine: State<'_, EngineState>) -> Option<EngineInfo> {
    engine.running_info()
}

/// The app's local data folder and its data folder: what the engine downloads stands in the two.
fn folders(app: &AppHandle) -> Result<(PathBuf, PathBuf), String> {
    let folder = |found: tauri::Result<PathBuf>| {
        found.map_err(|err| format!("engine-failed: no data folder: {err}"))
    };
    Ok((
        folder(app.path().app_local_data_dir())?,
        folder(app.path().app_data_dir())?,
    ))
}

/// Whether the engine is on this PC, or anything it downloaded: what there is to remove. It starts nothing.
#[tauri::command]
pub fn engine_on_this_pc(app: AppHandle) -> Result<bool, String> {
    let (local, data) = folders(&app)?;
    Ok(engine_remove::has_downloads(&local, &data))
}

/// What of the engine's chats still runs, from its own list (`GET /api/orchestration/shell`), archived ones included:
/// the chats that work or wait for an answer, and the commands left in the background, each with its chat.
fn at_work(shell: &Value) -> Option<(usize, Vec<Value>)> {
    let mut chats = 0;
    let mut commands = Vec::new();
    let threads = shell["threads"].as_array()?;
    let archived = shell["archivedThreads"].as_array();
    for thread in threads.iter().chain(archived.into_iter().flatten()) {
        let status = thread["activityRunStatus"]
            .as_str()
            .or_else(|| thread["status"].as_str())
            .unwrap_or("idle");
        let tasks = thread["pendingBackgroundTasks"].as_array();
        let (helpers, left): (Vec<&Value>, Vec<&Value>) = tasks
            .into_iter()
            .flatten()
            .partition(|task| task["kind"] == "subagent");
        if !thread["pendingRuntimeRequest"].is_null()
            || !AT_REST.contains(&status)
            || !helpers.is_empty()
        {
            chats += 1;
        }
        commands.extend(left.into_iter().map(|task| {
            let command = ["command", "description", "taskId", "kind"]
                .iter()
                .find_map(|key| task[*key].as_str().filter(|text| !text.is_empty()));
            json!({ "chat": thread["title"].as_str().unwrap_or_default(), "command": command.unwrap_or_default() })
        }));
    }
    Some((chats, commands))
}

/// `engine-busy: {…}`, as the interface reads it, when anything runs; an error too when the engine cannot say.
async fn refuse_while_at_work(engine: &EngineInfo) -> Result<(), String> {
    let failed =
        |why: &dyn std::fmt::Display| format!("engine-failed: what runs is not known: {why}");
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        let _ = rustls::crypto::ring::default_provider().install_default();
    }
    let answer = reqwest::Client::builder()
        .no_proxy()
        .timeout(LIST_LIMIT)
        .build()
        .map_err(|err| failed(&err))?
        .get(format!("{}/api/orchestration/shell", engine.url))
        .bearer_auth(&engine.token)
        .header("x-t3-orchestration-protocol", "2")
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(|err| failed(&err))?
        .bytes()
        .await
        .map_err(|err| failed(&err))?;
    let shell: Value = serde_json::from_slice(&answer).map_err(|err| failed(&err))?;
    let (chats, commands) = at_work(&shell).ok_or_else(|| failed(&"no list of chats"))?;
    if chats == 0 && commands.is_empty() {
        return Ok(());
    }
    Err(format!(
        "engine-busy: {}",
        json!({ "chats": chats, "commands": commands })
    ))
}

/// Stops the engine, then removes its programs and its browser; refused while anything of a chat runs. Answers the
/// folders that stayed because something uses them.
#[tauri::command]
pub async fn engine_remove_downloads(app: AppHandle) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (local, data) = folders(&app)?;
        // A download under way ends first: nothing writes where this removes.
        let left = app.state::<Depot>().alone(|| {
            let engine = app.state::<EngineState>();
            // Asked last, right before the stop.
            if let Some(running) = engine.running_info() {
                tauri::async_runtime::block_on(refuse_while_at_work(&running))?;
            }
            engine.stop();
            // The person chose: none is fetched ahead again until a chat asks for it.
            engine_prefetch::note_removed(&local);
            Ok::<_, String>(engine_remove::remove_downloads(&local, &data))
        })?;
        Ok(left.iter().map(|path| path.display().to_string()).collect())
    })
    .await
    .map_err(|err| format!("engine-failed: {err}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A row of the real engine's list (2026-12-20): a chat at rest that left a dev server running.
    fn dev_server() -> Value {
        json!({
            "id": "bg", "title": "bg", "status": "completed", "activityRunStatus": null,
            "activeRunId": null, "pendingRuntimeRequest": null,
            "pendingBackgroundTasks": [{ "command": "node server.js", "taskId": "bj90z192j",
                "description": "Start dev server", "kind": "command" }],
        })
    }

    fn chat(title: &str, status: &str) -> Value {
        json!({ "title": title, "status": status, "pendingRuntimeRequest": null })
    }

    #[test]
    fn chats_at_work_are_counted_and_commands_left_behind_are_named() {
        let mut behind = chat("behind", "completed");
        behind["activityRunStatus"] = json!("running");
        let mut asks = chat("asks", "idle");
        asks["pendingRuntimeRequest"] = json!({ "id": "r" });
        let mut helpers = chat("helpers", "completed");
        helpers["pendingBackgroundTasks"] = json!([{ "kind": "subagent", "taskId": "s" }]);
        let shell = json!({
            "threads": [chat("rest", "idle"), chat("over", "completed"), chat("works", "running"),
                behind, asks, helpers],
            "archivedThreads": [dev_server()],
        });
        let (chats, commands) = at_work(&shell).unwrap();
        assert_eq!(chats, 4);
        assert_eq!(
            commands,
            [json!({ "chat": "bg", "command": "node server.js" })]
        );
        assert_eq!(
            at_work(&json!({ "threads": [chat("rest", "idle")] })),
            Some((0, vec![]))
        );
        // No list at all is not an empty one.
        assert_eq!(at_work(&json!({})), None);
    }

    #[test]
    fn an_engine_that_cannot_say_is_left_as_it_is() {
        let nobody = EngineInfo {
            url: "http://127.0.0.1:9".into(),
            token: "t".into(),
            bridge: crate::agents::engine::Bridge {
                command: String::new(),
                args: Vec::new(),
                env: Vec::new(),
            },
            allow_settings_path: String::new(),
            default_prompt_path: String::new(),
            kits: Vec::new(),
        };
        let said = tauri::async_runtime::block_on(refuse_while_at_work(&nobody)).unwrap_err();
        assert!(
            said.starts_with("engine-failed: what runs is not known"),
            "{said}"
        );
    }
}
