//! The memory of the engine's chats, for the chip in a chat's header as a terminal's has it. A chat's processes are its
//! Claude (the engine starts one for each chat, with the chat's session on its command line) and all that Claude
//! started. Whose a session is comes from the chat's own calls (`ChatSessions`): a session no call of a chat came from
//! yet, and the engine's other processes (the engine itself, its browser), are no chat's, and no chip counts them.

use std::collections::HashMap;

use tauri::{AppHandle, Manager};

use super::engine::EngineState;
use crate::commands::agents::AgentState;
use crate::process::{Look, ProcessUse};

/// The sessions the engine runs that a node shows, by node: `(node, session, bytes)`.
fn chat_sessions(app: &AppHandle, look: &Look) -> Vec<(String, String, u64)> {
    let (Some(engine), Some(agents)) = (
        app.try_state::<EngineState>(),
        app.try_state::<AgentState>(),
    ) else {
        return Vec::new();
    };
    let sessions = engine
        .with_tree(|tree| tree.sessions(look))
        .unwrap_or_default();
    sessions
        .into_iter()
        .filter_map(|(session, bytes)| {
            let node = agents
                .chat_of_session(&session)
                .and_then(|chat| engine.node_of_chat(&chat))?;
            Some((node, session, bytes))
        })
        .collect()
}

/// What each chat's processes hold, by node; none while no engine runs.
pub fn memory(app: &AppHandle) -> Vec<(String, u64)> {
    if app
        .try_state::<EngineState>()
        .is_none_or(|engine| engine.with_tree(|_| ()).is_none())
    {
        return Vec::new();
    }
    let mut by_node: HashMap<String, u64> = HashMap::new();
    for (node, _, bytes) in chat_sessions(app, &Look::take()) {
        *by_node.entry(node).or_default() += bytes;
    }
    by_node.into_iter().collect()
}

/// The processes of `node_id`'s chat, the biggest first; None when it is no chat the engine runs a session of.
pub fn processes(app: &AppHandle, node_id: &str) -> Option<Vec<ProcessUse>> {
    let engine = app.try_state::<EngineState>()?;
    let sessions: Vec<String> = chat_sessions(app, &Look::take())
        .into_iter()
        .filter(|(node, _, _)| node == node_id)
        .map(|(_, session, _)| session)
        .collect();
    if sessions.is_empty() {
        return None;
    }
    let mut listed: Vec<ProcessUse> = engine
        .with_tree(|tree| {
            sessions
                .iter()
                .flat_map(|session| tree.session_processes(session))
                .collect()
        })
        .unwrap_or_default();
    listed.sort_by(|a, b| b.bytes.cmp(&a.bytes).then(a.pid.cmp(&b.pid)));
    Some(listed)
}

/// Ends one of `processes` and what it started; None when `node_id` is no chat the engine runs a session of.
pub fn stop(app: &AppHandle, node_id: &str, pid: u32, created: u64) -> Option<bool> {
    let engine = app.try_state::<EngineState>()?;
    let sessions: Vec<String> = chat_sessions(app, &Look::take())
        .into_iter()
        .filter(|(node, _, _)| node == node_id)
        .map(|(_, session, _)| session)
        .collect();
    if sessions.is_empty() {
        return None;
    }
    engine.with_tree(|tree| {
        sessions
            .iter()
            .any(|session| tree.stop_in_session(session, pid, created))
    })
}
