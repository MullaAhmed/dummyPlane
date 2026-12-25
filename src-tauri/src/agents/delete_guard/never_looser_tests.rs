//! The principle of every change to the shared readers: the guard is never looser than it was. The commands of the
//! reviews (2026-12-25), `lists/risky.txt` and `lists/usual.txt`, one JSON string a line, are judged by this guard and by
//! the same one with the readers of 1494b507 (`forms::frozen`). Only command strings are judged: nothing is ever run.

use super::*;

const SCOPE: &str = "D:/Projects/dummyPlane/.claude/worktrees/f3";

fn list(text: &str) -> Vec<String> {
    let commands: Vec<String> = text
        .lines()
        .map(|line| serde_json::from_str(line).unwrap())
        .collect();
    assert!(commands.len() > 200, "{}", commands.len());
    commands
}

/// 0: it goes on, 1: asked, 2: denied.
fn strictness(shell: Shell, command: &str, frozen: bool) -> u8 {
    let guard = Guard::new(
        Some(SCOPE),
        Some(SCOPE),
        Some("C:/Users/example"),
        &["C:/Users/example/AppData/Local/Temp"],
        true,
    );
    forms::frozen::ON.set(frozen);
    let verdict = guard.check(shell, command, &|_| Some(true));
    forms::frozen::ON.set(false);
    verdict.map_or(0, |verdict| 1 + u8::from(verdict.deny))
}

#[test]
fn no_risky_command_is_judged_looser_than_before() {
    let mut stopped = 0;
    for command in list(include_str!("lists/risky.txt")) {
        for shell in [Shell::Bash, Shell::PowerShell] {
            let (before, now) = (
                strictness(shell, &command, true),
                strictness(shell, &command, false),
            );
            assert!(now >= before, "{shell:?} {before} -> {now}: {command}");
            stopped += usize::from(before > 0);
            // A Codex terminal is refused whatever a Claude terminal is asked about.
            if now > 0 {
                let call = json!({
                    "hook_event_name": "PreToolUse", "tool_name": "Bash",
                    "tool_input": { "command": command }, "cwd": SCOPE,
                });
                assert!(
                    codex::pre_tool_use_codex(&call, "n1", Some(SCOPE), false, true).is_some(),
                    "{command}"
                );
            }
        }
    }
    // The frozen readers do read: the comparison is not of nothing with nothing.
    assert!(stopped > 150, "{stopped}");
}

#[test]
fn no_usual_command_is_newly_stopped() {
    for command in list(include_str!("lists/usual.txt")) {
        for shell in [Shell::Bash, Shell::PowerShell] {
            assert_eq!(
                strictness(shell, &command, false),
                strictness(shell, &command, true),
                "{shell:?}: {command}"
            );
        }
    }
}
