//! The Claude Code conversations saved on this PC, for carrying one into a chat of the engine (`agents::claude_sessions`).
//! On the default account's folder only: chats run on that one.

use std::collections::HashSet;
use std::path::PathBuf;

use tauri::State;

use crate::agents::claude_sessions::{self, ClaudeSession, SessionTurns};
use crate::agents::claude_settings::claude_config_dir;
use crate::pty::{PtyManager, watch};

/// How many sessions a list gives at most.
const MOST: usize = 200;

/// Makes session `session_id`'s transcript recent again, as Claude's own `--resume` does, before the engine imports
/// the sessions of the last 30 days. False when no transcript of it is found.
#[tauri::command]
pub fn claude_session_touch(session_id: String) -> Result<bool, String> {
    let Some(config) = claude_config_dir() else {
        return Ok(false);
    };
    let Some(path) = claude_sessions::transcript_of(&config, &session_id) else {
        return Ok(false);
    };
    claude_sessions::touch(&path).map_err(|error| {
        format!("Claude's transcript of {session_id} could not be touched: {error}")
    })?;
    Ok(true)
}

/// Whether a running `claude` holds session `session_id`: then no chat may take it, never two processes on one session.
/// Off the main thread: it reads every process of the PC, and a switch of views asks it again and again while it waits.
#[tauri::command]
pub async fn claude_session_live(session_id: String) -> bool {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(config) = claude_config_dir() else {
            return false;
        };
        let alive: HashSet<u32> = watch::processes()
            .iter()
            .map(|process| process.pid)
            .collect();
        claude_sessions::held_by_live_cli(&config, &session_id, &alive)
    })
    .await
    // A check that could not run says held: never two processes.
    .unwrap_or(true)
}

/// The conversation the Claude in terminal `node_id` runs now (`watch::claude_session_under`); none when no terminal
/// runs or its Claude says none.
#[tauri::command]
pub async fn claude_terminal_session(
    pty: State<'_, PtyManager>,
    node_id: String,
) -> Result<Option<String>, String> {
    let Some((_, root)) = pty.roots_of(&[node_id]).pop() else {
        return Ok(None);
    };
    tauri::async_runtime::spawn_blocking(move || {
        watch::claude_session_under(&watch::processes(), root, &watch::SystemProbe)
    })
    .await
    .map_err(|err| format!("the terminal's conversation was not read: {err}"))
}

/// Session `session_id` of the default account: its folder, its first message, whether an engine started it.
#[tauri::command]
pub fn claude_session_info(session_id: String) -> Option<ClaudeSession> {
    claude_sessions::session_of(&claude_config_dir()?, &session_id)
}

/// What session `session_id` of the default account says from `since` (ISO) on: its terminal view's turns, for the marker
/// row of its chat. None when no transcript of it is found. Off the main thread: a long chat's transcript is tens of MB,
/// and the window froze while it was read.
#[tauri::command]
pub async fn claude_session_turns(session_id: String, since: String) -> Option<SessionTurns> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = claude_sessions::transcript_of(&claude_config_dir()?, &session_id)?;
        Some(claude_sessions::turns_since(&path, &since))
    })
    .await
    .ok()
    .flatten()
}

/// The sessions saved on the default account: those started in `cwd` when given, those holding all `words` when given,
/// newest first, `limit` at most (MOST).
#[tauri::command]
pub async fn claude_sessions_list(
    cwd: Option<String>,
    words: Option<String>,
    limit: Option<usize>,
    engines: Option<bool>,
) -> Vec<ClaudeSession> {
    sessions_kept(cwd, words, limit, engines, None::<fn(&str) -> bool>).await
}

/// `claude_sessions_list`, of the sessions whose folder passes `keep` alone when given (`agents::claude_sessions`).
pub async fn sessions_kept(
    cwd: Option<String>,
    words: Option<String>,
    limit: Option<usize>,
    engines: Option<bool>,
    keep: Option<impl Fn(&str) -> bool + Send + 'static>,
) -> Vec<ClaudeSession> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(config) = claude_config_dir() else {
            return Vec::new();
        };
        let cwd = cwd.filter(|cwd| !cwd.trim().is_empty()).map(PathBuf::from);
        claude_sessions::sessions(
            &config,
            cwd.as_deref(),
            words.as_deref().unwrap_or(""),
            limit.unwrap_or(MOST).min(MOST),
            engines.unwrap_or(false),
            keep.as_ref().map(|keep| keep as &dyn Fn(&str) -> bool),
        )
    })
    .await
    .unwrap_or_default()
}
