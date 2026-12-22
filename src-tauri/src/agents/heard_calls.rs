//! Which calls of the engine's chats the guard was asked about. The engine shows each step of a chat with Claude's id of
//! the call: a step that ran and was never asked about says the hooks were not heard, and in auto nothing else asks
//! there. The interface stops such a turn. It can only tell after the first such call has run, or while it runs.
//!
//! A call of a tool the session does not have ("Pony Bash", a name the model made up) never ran, and no hook is asked
//! about it: Claude answers it "No such tool available", in its transcript alone (the engine leaves the answer out of
//! the step, t3 0.1.16). The transcripts the chats' hooks named are read for that exact answer before a call is said
//! to be missed.

use std::collections::{HashSet, VecDeque};
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use super::delete_guard;
use super::hooks_server::ASKED_TOOLS;
use crate::sync::lock;

/// The ids kept, the oldest gone first: a turn makes far fewer calls.
const KEPT: usize = 20_000;
/// The transcripts kept, the one heard of last first.
const TRANSCRIPTS: usize = 64;
/// How much of a transcript's end is read: a call just made is near it.
const TAIL: u64 = 4 << 20;

#[derive(Default)]
struct Calls {
    /// When the server began to take calls, in ms since 1970.
    since: u64,
    order: VecDeque<String>,
    ids: HashSet<String>,
    /// The transcripts the chats' hooks named, the newest first.
    transcripts: VecDeque<PathBuf>,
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

/// A chat's hook named its session's transcript: a Claude conversation file, nothing else.
pub fn transcript(path: Option<&str>) {
    let Some(path) = path.filter(|path| path.ends_with(".jsonl") && path.len() < 1024) else {
        return;
    };
    let path = PathBuf::from(path);
    let mut calls = lock(&CALLS);
    calls.transcripts.retain(|one| *one != path);
    calls.transcripts.push_front(path);
    calls.transcripts.truncate(TRANSCRIPTS);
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
    let (since, unasked, transcripts) = {
        let calls = lock(&CALLS);
        let unasked: Vec<&Step> = steps
            .iter()
            .filter(|step| heard_in_chats(&step.tool) && !calls.ids.contains(&step.call))
            .collect();
        (calls.since, unasked, calls.transcripts.clone())
    };
    let calls = unasked
        .into_iter()
        .filter(|step| !transcripts.iter().any(|file| no_such_tool(file, step)))
        .map(|step| step.call.clone())
        .collect();
    Missed { since, calls }
}

/// Claude's whole answer to `step` in transcript `file` is that its tool does not exist: the call never ran.
fn no_such_tool(file: &Path, step: &Step) -> bool {
    let Some(tail) = tail_of(file) else {
        return false;
    };
    let id = format!("\"tool_use_id\":\"{}\"", step.call);
    let answer = format!(
        "\"content\":\"<tool_use_error>Error: No such tool available: {}</tool_use_error>\"",
        step.tool
    );
    tail.lines()
        .filter(|line| line.contains(&id))
        .any(|line| line.contains(&answer) && line.contains("\"is_error\":true"))
}

fn tail_of(file: &Path) -> Option<String> {
    let mut open = File::open(file).ok()?;
    let length = open.metadata().ok()?.len();
    open.seek(SeekFrom::Start(length.saturating_sub(TAIL)))
        .ok()?;
    let mut bytes = Vec::new();
    open.take(TAIL).read_to_end(&mut bytes).ok()?;
    Some(String::from_utf8_lossy(&bytes).into_owned())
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

    fn step(call: &str, tool: &str) -> Step {
        Step {
            call: call.to_string(),
            tool: tool.to_string(),
        }
    }

    #[test]
    fn a_call_that_ran_unasked_is_told_and_no_other() {
        asked("toolu_heard_calls_asked");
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

    /// As Claude 2.1 writes it (seen on t3 0.1.16, a stand-in model calling `pony_Bash`).
    fn answer(call: &str, tool: &str) -> String {
        format!(
            "{{\"type\":\"user\",\"message\":{{\"role\":\"user\",\"content\":[{{\"type\":\"tool_result\",\"content\":\"<tool_use_error>Error: No such tool available: {tool}</tool_use_error>\",\"is_error\":true,\"tool_use_id\":\"{call}\"}}]}}}}\n"
        )
    }

    #[test]
    fn a_call_of_a_tool_the_session_does_not_have_never_ran_and_is_not_missed() {
        let dir = std::env::temp_dir().join(format!("dp-heard-calls-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("session.jsonl");
        let failed = "{\"type\":\"user\",\"message\":{\"content\":[{\"type\":\"tool_result\",\"content\":\"Exit code 1\",\"is_error\":true,\"tool_use_id\":\"toolu_hc_failed\"}]}}\n";
        let lines = [
            answer("toolu_hc_pony", "pony_Bash"),
            answer("toolu_hc_other", "Glob"),
            failed.to_string(),
        ]
        .concat();
        std::fs::write(&file, lines).unwrap();
        transcript(file.to_str());
        let found = missed(&[
            // The exact answer, for that call and that tool: it never ran.
            step("toolu_hc_pony", "pony_Bash"),
            // The answer names another tool than the step's: not a sure sign.
            step("toolu_hc_other", "Bash"),
            // A call that failed is no sign at all.
            step("toolu_hc_failed", "Bash"),
            // Nothing written of it yet.
            step("toolu_hc_unknown", "Bash"),
        ]);
        assert_eq!(
            found.calls,
            ["toolu_hc_other", "toolu_hc_failed", "toolu_hc_unknown"]
        );
        // Only a conversation file is ever read.
        transcript(Some("C:/Windows/win.ini"));
        assert!(
            !lock(&CALLS)
                .transcripts
                .iter()
                .any(|one| one.ends_with("win.ini"))
        );
        let _ = std::fs::remove_file(&file);
        let _ = std::fs::remove_dir(&dir);
    }
}
