//! Which calls of the engine's chats the guard was asked about. The engine shows each step of a chat with Claude's id of
//! the call: a step that ran and was never asked about says the hooks were not heard, and in auto nothing else asks
//! there. The interface stops such a turn. It can only tell after the first such call has run, or while it runs.

use std::collections::{HashSet, VecDeque};
use std::sync::{LazyLock, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use super::delete_guard;
use super::hooks_server::ASKED_TOOLS;
use crate::sync::lock;

/// The ids kept, the oldest gone first: a turn makes far fewer calls.
const KEPT: usize = 20_000;

#[derive(Default)]
struct Calls {
    /// When the server began to take calls, in ms since 1970.
    since: u64,
    order: VecDeque<String>,
    ids: HashSet<String>,
}

static CALLS: LazyLock<Mutex<Calls>> = LazyLock::new(Mutex::default);

/// The server takes calls from now on, at first and each time it opens again: what ran before is not known.
pub fn listening() {
    let now = SystemTime::now().duration_since(UNIX_EPOCH);
    lock(&CALLS).since = now.map_or(0, |now| u64::try_from(now.as_millis()).unwrap_or(0));
}

/// The guard was asked about the call `id`.
pub fn asked(id: &str) {
    if id.is_empty() || id.len() > 128 {
        return;
    }
    let mut calls = lock(&CALLS);
    if calls.ids.insert(id.to_string()) {
        calls.order.push_back(id.to_string());
        if calls.order.len() > KEPT
            && let Some(old) = calls.order.pop_front()
        {
            calls.ids.remove(&old);
        }
    }
}

/// A step a chat ran: Claude's id of the call, and its tool.
#[derive(Debug, Deserialize)]
pub struct Step {
    pub call: String,
    pub tool: String,
}

#[derive(Debug, Serialize)]
pub struct Missed {
    /// A step that began before this was not to be heard by this server.
    pub since: u64,
    pub calls: Vec<String>,
}

/// The steps the guard should have been asked about and was not.
pub fn missed(steps: &[Step]) -> Missed {
    let calls = lock(&CALLS);
    let unasked = steps
        .iter()
        .filter(|step| heard_in_chats(&step.tool) && !calls.ids.contains(&step.call));
    Missed {
        since: calls.since,
        calls: unasked.map(|step| step.call.clone()).collect(),
    }
}

/// Whether a chat's kit hears `tool` before it runs: what all of `chat_kit`'s matchers name.
fn heard_in_chats(tool: &str) -> bool {
    delete_guard::is_heard(tool)
        || ASKED_TOOLS.contains(&tool)
        || matches!(
            tool,
            "Edit" | "Write" | "NotebookEdit" | "WebFetch" | "WebSearch"
        )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_call_that_ran_unasked_is_told_and_no_other() {
        asked("toolu_heard_calls_asked");
        let step = |call: &str, tool: &str| Step {
            call: call.to_string(),
            tool: tool.to_string(),
        };
        let found = missed(&[
            step("toolu_heard_calls_asked", "Bash"),
            step("toolu_heard_calls_missed", "Bash"),
            step("toolu_heard_calls_read", "Read"),
            step("toolu_heard_calls_own", "mcp__dummyplane__report"),
            step("toolu_heard_calls_edit", "Edit"),
            step("toolu_heard_calls_agent", "Agent"),
        ]);
        assert_eq!(
            found.calls,
            [
                "toolu_heard_calls_missed",
                "toolu_heard_calls_edit",
                "toolu_heard_calls_agent"
            ]
        );
    }
}
