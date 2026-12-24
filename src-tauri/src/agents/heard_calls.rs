//! Which calls of the engine's chats the guard was asked about. The engine shows each step of a chat with Claude's id of
//! the call: a step that ran and was never asked about says the hooks were not heard, and in auto nothing else asks
//! there. The interface stops such a turn. It can only tell after the first such call has run, or while it runs.
//!
//! A call of a tool the session does not have ("Pony Bash", a name the model made up) never ran, and no hook is asked
//! about it: Claude answers it "No such tool available", in its transcript alone (the engine leaves the answer out of
//! the step, t3 0.1.16). Nor did a `TaskStop` of a task that had ended: Claude refuses it before any hook ("Task X is not
//! running (status: completed)", 2.1.358). The transcripts the chats' hooks named are read for those two answers before a
//! call is said to be missed. Any other error is no such sign: a tool that ran can fail too.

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
        .filter(|step| !transcripts.iter().any(|file| never_ran(file, step)))
        .map(|step| step.call.clone())
        .collect();
    Missed { since, calls }
}

/// Claude's whole answer to `step` in transcript `file` is that its tool does not exist, or that the task it was to stop
/// had ended: the call never ran.
fn never_ran(file: &Path, step: &Step) -> bool {
    tail_of(file).is_some_and(|tail| {
        tail.lines()
            .filter(|line| line.contains(&step.call))
            .any(|line| says_no_such_tool(line, step) || says_task_over(line, step))
    })
}

/// Whether one transcript line is that answer. Claude writes it bare, or with its reason after the tool's name ("X. X is
/// still listed for this conversation, but nothing in this session provides it", 2.1.357). The reason's words change
/// between versions; the call, the error mark and the start of the answer do not, and a tool that ran never starts so.
fn says_no_such_tool(line: &str, step: &Step) -> bool {
    refusal(line, step, |said| {
        said.strip_prefix("Error: No such tool available: ")
            .and_then(|named| named.strip_prefix(step.tool.as_str()))
            .is_some_and(|reason| reason.is_empty() || reason.starts_with(". "))
    })
}

/// Whether one transcript line is Claude's refusal to stop a task that had ended: the tool `TaskStop` alone, and nothing
/// in the answer but the task's id and its state, a word each.
fn says_task_over(line: &str, step: &Step) -> bool {
    let word = |text: &str| {
        !text.is_empty()
            && text
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-'))
    };
    step.tool == "TaskStop"
        && refusal(line, step, |said| {
            said.strip_prefix("Task ")
                .and_then(|rest| rest.strip_suffix(')'))
                .and_then(|rest| rest.split_once(" is not running (status: "))
                .is_some_and(|(task, status)| word(task) && word(status))
        })
}

/// Whether one transcript line answers `step` with an error that is wholly a refusal of Claude's own, whose words `says`
/// knows.
fn refusal(line: &str, step: &Step, says: impl Fn(&str) -> bool) -> bool {
    let Ok(line) = serde_json::from_str::<serde_json::Value>(line) else {
        return false;
    };
    let Some(blocks) = line["message"]["content"].as_array() else {
        return false;
    };
    line["type"] == "user"
        && blocks.iter().any(|block| {
            block["type"] == "tool_result"
                && block["tool_use_id"] == step.call.as_str()
                && block["is_error"] == true
                && block["content"]
                    .as_str()
                    .and_then(|said| {
                        said.strip_prefix("<tool_use_error>")?
                            .strip_suffix("</tool_use_error>")
                    })
                    .is_some_and(&says)
        })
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

    /// The line that stopped a turn by mistake, as Claude 2.1.357 wrote it.
    const GONE: &str = r#"{"parentUuid":"d9080a79-b026-47ee-b269-93067ac01a19","isSidechain":false,"type":"user","message":{"role":"user","content":[{"type":"tool_result","content":"<tool_use_error>Error: No such tool available: PowerShell. PowerShell is still listed for this conversation, but nothing in this session provides it right now (its source was removed or disconnected, or this version no longer has it), so it cannot run. Continue without it.</tool_use_error>","is_error":true,"tool_use_id":"toolu_01XLvAHvtQe83cPot7kNTFVu"}]},"toolUseResult":"Error: No such tool available: PowerShell.","toolCallEnded":"target_unavailable","version":"2.1.357"}"#;

    #[test]
    fn a_missing_tool_is_known_whatever_reason_claude_adds() {
        let call = "toolu_01XLvAHvtQe83cPot7kNTFVu";
        assert!(says_no_such_tool(GONE, &step(call, "PowerShell")));
        for reason in [
            "",
            ". Bash is disabled for this session, in subagents as well as here.",
            ". Tool names are case-sensitive: call Bash instead.",
        ] {
            let line = answer("toolu_x", &format!("Bash{reason}"));
            assert!(
                says_no_such_tool(&line, &step("toolu_x", "Bash")),
                "{reason}"
            );
        }
        // Another call, another tool, a longer name, and a call that did not fail are no sign.
        assert!(!says_no_such_tool(GONE, &step("toolu_other", "PowerShell")));
        assert!(!says_no_such_tool(GONE, &step(call, "Bash")));
        assert!(!says_no_such_tool(GONE, &step(call, "Power")));
        let well = GONE.replace("\"is_error\":true", "\"is_error\":false");
        assert!(!says_no_such_tool(&well, &step(call, "PowerShell")));
        // Nor is a command that ran and printed those words, whatever stands beside them.
        let printed = GONE.replace(
            "<tool_use_error>Error",
            "Exit code 1\\n<tool_use_error>Error",
        );
        assert!(!says_no_such_tool(&printed, &step(call, "PowerShell")));
    }

    /// The line that stopped a turn by mistake, as Claude 2.1.358 wrote it: a task that had just ended was told to stop.
    const OVER: &str = r#"{"parentUuid":"3743de46-59e9-492a-827d-883ef71c4357","isSidechain":false,"type":"user","message":{"role":"user","content":[{"type":"tool_result","content":"<tool_use_error>Task bkktnrog8 is not running (status: completed)</tool_use_error>","is_error":true,"tool_use_id":"toolu_01Rg4NtyTmTBd81X2xkvDnKC"}]},"toolUseResult":"Error: Task bkktnrog8 is not running (status: completed)","entrypoint":"t3-code","version":"2.1.358"}"#;

    #[test]
    fn stopping_a_task_that_had_ended_never_ran_and_is_not_missed() {
        let call = "toolu_01Rg4NtyTmTBd81X2xkvDnKC";
        let dir = std::env::temp_dir().join(format!("dp-heard-over-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("session.jsonl");
        // What was written of it, and whether the call then counts as missed.
        let missed_with = |line: &str, id: &str, tool: &str| {
            std::fs::write(&file, format!("{line}\n")).unwrap();
            transcript(file.to_str());
            missed(&[step(id, tool)]).calls == [id]
        };
        assert!(!missed_with(OVER, call, "TaskStop"));
        assert!(!missed_with(
            &OVER.replace("completed", "failed"),
            call,
            "TaskStop"
        ));
        // Another call, another tool, and a call that did not fail are no sign.
        assert!(missed_with(OVER, "toolu_over_other", "TaskStop"));
        assert!(missed_with(OVER, call, "Bash"));
        assert!(missed_with(
            &OVER.replace("\"is_error\":true", "\"is_error\":false"),
            call,
            "TaskStop"
        ));
        // Nor is any other answer: a stop that ran, another refusal, those words among others.
        for said in [
            "Successfully stopped task: bkktnrog8",
            "<tool_use_error>No task found with ID: bkktnrog8</tool_use_error>",
            "<tool_use_error>Task bkktnrog8 is not running (status: completed)</tool_use_error> and more",
            "Exit code 1\\n<tool_use_error>Task bkktnrog8 is not running (status: completed)</tool_use_error>",
            "<tool_use_error>Task bkktnrog8 and b2 is not running (status: completed)</tool_use_error>",
            "<tool_use_error>Task bkktnrog8 is not running (status: completed) (status: killed)</tool_use_error>",
            "<tool_use_error>Task  is not running (status: )</tool_use_error>",
        ] {
            let line = OVER.replace(
                "<tool_use_error>Task bkktnrog8 is not running (status: completed)</tool_use_error>",
                said,
            );
            assert!(missed_with(&line, call, "TaskStop"), "{said}");
        }
        let _ = std::fs::remove_file(&file);
        let _ = std::fs::remove_dir(&dir);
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
