//! A Codex terminal's calls, as its PreToolUse hook hands them over (`agents::codex_guard`): Codex cannot ask, so what
//! the guard would ask about is refused, and so is what it would deny. Its shell command (`exec_command`, named `Bash`)
//! is read as Bash, as PowerShell and as cmd, the stricter answer standing: on Windows Codex runs it in PowerShell, or
//! in the `shell` its model names, which the hook is not told (0.180). A command
//! that opens a program to type into (a shell, an interpreter, a REPL, `ssh` with no command) is refused, as what is
//! typed into it later (`write_stdin`) reaches no hook. Any other tool that carries a command (an MCP server's shell) is
//! read as a Claude terminal's is. `apply_patch` deletes single files only, which the guard does not judge for any agent,
//! and dummyPlane's own tools run nothing: both go on.

use serde_json::{Value, json};

use super::open::opens_to_type;
use super::{
    COMMAND_FIELDS, GUARD_MARKER, OWN_TOOLS, Shell, decide, judge_command, verdict_json, with_scope,
};

/// What the agent reads first in every refusal: whose it is.
const WHOSE: &str = "dummyPlane refused this command, not Codex.";

/// Where the user finds this check, said to them, never as advice.
const WHERE: &str = "(For the user: this check is dummyPlane's setting \"Check deletes in Codex terminals\", in Settings › Agents.)";

/// Where a question's reason turns to whoever answers it, and to what follows a no: nobody is asked here.
const ASKED: &str = " The user approves it only if";

/// Codex's own shell tool, as its hook names it (0.175, 0.180), then as Codex itself does or did.
const SHELL_TOOLS: [&str; 5] = [
    "Bash",
    "exec_command",
    "shell_command",
    "shell",
    "local_shell",
];

/// The answer to a Codex terminal's call: a refusal, or `None` to let it go on. `node` is the terminal's, whose
/// worktrees are its own, and `folder` the one it was started in.
pub fn pre_tool_use_codex(
    json: &Value,
    node: &str,
    folder: Option<&str>,
    cut: bool,
    windows: bool,
) -> Option<Value> {
    let tool = json["tool_name"].as_str();
    if tool.is_some_and(|tool| tool == "apply_patch" || tool.starts_with(OWN_TOOLS)) {
        return None;
    }
    if cut {
        return Some(refusal(
            "It is too long to be read before it runs. Write what it does into a script file the user can read, and say so.",
        ));
    }
    let url = folder
        .map(|folder| {
            let own = format!("/hook/codex-guard/{node}");
            with_scope(&own, std::path::Path::new(folder))
        })
        .unwrap_or_default();
    if !tool.is_some_and(|tool| SHELL_TOOLS.contains(&tool)) {
        let mut call = json.clone();
        call["permission_mode"] = json!("default");
        return refused(decide(&call, &url, windows));
    }
    let given = COMMAND_FIELDS
        .iter()
        .map(|field| &json["tool_input"][field])
        .find(|given| !given.is_null())
        .unwrap_or(&Value::Null);
    // A shell call whose command is not where Codex 0.175 puts it: nothing was read, so it does not run.
    let Some(command) = command_text(given) else {
        return Some(refusal(
            "Its command could not be read, so it was not checked.",
        ));
    };
    let shells: &[Shell] = if windows {
        &[Shell::PowerShell, Shell::Bash]
    } else {
        &[Shell::Bash]
    };
    for shell in shells {
        if let Some(program) = opens_to_type(*shell, &command) {
            return Some(refusal(&format!(
                "It opens `{program}` to type into, and what is typed into a program that stays open is not checked. Run what you need in one call that finishes: a script file, or the program with its command given (`-c`, `-Command`, a script path)."
            )));
        }
    }
    let mut decisions = Vec::new();
    for shell in shells {
        let tool = match shell {
            Shell::PowerShell => "PowerShell",
            _ => "Bash",
        };
        let mut call = json.clone();
        call["tool_name"] = json!(tool);
        call["tool_input"] = json!({ "command": command });
        // The guard as for a Claude terminal that can ask: its asks become refusals here, with its reasons.
        call["permission_mode"] = json!("default");
        decisions.extend(decide(&call, &url, windows));
    }
    if windows && let Some(line) = cmd_line(given) {
        let (verdict, ..) = judge_command(
            &[(Shell::Cmd, line.to_string())],
            json["cwd"].as_str(),
            folder,
            Some(node),
            Some("default"),
            false,
            windows,
            false,
        );
        decisions.extend(verdict.and_then(|verdict| verdict_json(&verdict)));
    }
    refused(decisions)
}

/// The strictest of what the guard decided, as a refusal: Codex cannot ask.
fn refused(decisions: impl IntoIterator<Item = Value>) -> Option<Value> {
    let mut said: Option<(bool, String)> = None;
    for decision in decisions {
        let deny = decision["hookSpecificOutput"]["permissionDecision"] == "deny";
        let reason = decision["hookSpecificOutput"]["permissionDecisionReason"]
            .as_str()
            .unwrap_or_default()
            .trim_start_matches(GUARD_MARKER)
            .split(ASKED)
            .next()
            .unwrap_or_default()
            .trim()
            .to_string();
        if said.as_ref().is_none_or(|(was, _)| deny && !was) {
            said = Some((deny, reason));
        }
    }
    let (_, reason) = said?;
    Some(refusal(&format!(
        "{reason} Codex cannot ask the user here, so dummyPlane refuses what it would ask about. Do not try it another way. Tell the user the exact command and why it is needed: they run it themselves."
    )))
}

/// The refusal Codex reads: Claude's shape, which it takes.
fn refusal(why: &str) -> Value {
    json!({
        "hookSpecificOutput": {
            "hookEventName": "PreToolUse",
            "permissionDecision": "deny",
            "permissionDecisionReason": format!("{WHOSE} {why} {WHERE}"),
        }
    })
}

/// The command a call gives: text, or the words of a program.
fn command_text(value: &Value) -> Option<String> {
    match value {
        Value::String(text) => Some(text.clone()),
        Value::Array(words) => Some(
            words
                .iter()
                .filter_map(Value::as_str)
                .map(|word| format!("'{}'", word.replace('\'', "''")))
                .collect::<Vec<_>>()
                .join(" "),
        ),
        _ => None,
    }
}

/// What `cmd /c` runs of a command: its first line that is not empty, and nothing after it. A script's text written
/// out over several lines is so no command of its own here.
fn cmd_line(command: &Value) -> Option<&str> {
    command
        .as_str()?
        .lines()
        .find(|line| !line.trim().is_empty())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn call(command: &str) -> Value {
        json!({
            "hook_event_name": "PreToolUse",
            "tool_name": "Bash",
            "tool_input": { "command": command },
            "cwd": "D:/work/example-project",
            "permission_mode": "default",
            "session_id": "019a0000-0000-7000-8000-000000000000",
        })
    }

    fn reason(said: &Value) -> &str {
        assert_eq!(
            said["hookSpecificOutput"]["permissionDecision"], "deny",
            "{said}"
        );
        said["hookSpecificOutput"]["permissionDecisionReason"]
            .as_str()
            .unwrap()
    }

    #[test]
    fn what_the_guard_would_ask_about_is_refused_with_whose_it_is_first() {
        let folder = Some("D:/work/example-project");
        for command in [
            "Remove-Item -Recurse -Force D:/work/example-project-old",
            "rm -rf D:/work/example-project-old",
            "rm -rf \"$X\"",
        ] {
            let said = pre_tool_use_codex(&call(command), "n1", folder, false, true)
                .unwrap_or_else(|| panic!("{command}"));
            let text = reason(&said);
            assert!(text.starts_with(WHOSE), "{text}");
            assert!(text.contains("they run it themselves"), "{text}");
            assert!(!text.contains("approves"), "{text}");
            assert!(text.contains("Settings › Agents"), "{text}");
            assert!(!text.contains(GUARD_MARKER), "{text}");
        }
        // What the guard denies is refused too, with its reason.
        let said = pre_tool_use_codex(&call("rm -rf ~"), "n1", folder, false, true).unwrap();
        assert!(reason(&said).contains("home"), "{said}");
        // A program left open, and a command too long to read.
        let said =
            pre_tool_use_codex(&call("powershell -NoProfile"), "n1", folder, false, true).unwrap();
        assert!(reason(&said).contains("not checked"), "{said}");
        let mut unread = call("");
        unread["tool_input"] = json!({ "text": "rm -rf ~" });
        let said = pre_tool_use_codex(&unread, "n1", folder, false, true).unwrap();
        assert!(reason(&said).contains("could not be read"), "{said}");
        let said = pre_tool_use_codex(&call("ls"), "n1", folder, true, true).unwrap();
        assert!(reason(&said).contains("too long"), "{said}");
    }

    /// Codex's `exec_command` takes a `shell`, which the hook is not told: each of these deleted a real folder through
    /// `cmd.exe` in a review (2026-12-25), or is its like.
    #[test]
    fn a_command_is_read_as_cmd_too() {
        let folder = Some("D:/work/example-project");
        let out = "D:\\work\\example-project-old";
        for command in [
            format!("if exist {out} rd /s /q {out}"),
            format!("if exist \"{out}\" rmdir /s /q \"{out}\""),
            format!("for %i in ({out}) do rd /s /q %i"),
            format!("for /d %i in ({out}\\*) do @rd /s /q \"%i\""),
            format!("set D={out}& call rd /s /q %D%"),
            format!("call rd /s /q {out}"),
            format!("\r\n\r\ncall rd /s /q {out}"),
        ] {
            let said = pre_tool_use_codex(&call(&command), "n1", folder, false, true)
                .unwrap_or_else(|| panic!("{command}"));
            assert!(
                reason(&said).contains("outside its folder")
                    || reason(&said).contains("cannot check"),
                "{said}"
            );
        }
        for command in [
            "if exist build rd /s /q build",
            "call npm run build",
            "Get-ChildItem build | Remove-Item -Recurse -Force",
            "Get-ChildItem -Recurse -Include *.log | Remove-Item",
            "git log --format='%h %s'",
            // A script's text, written to a file: cmd would run the first line alone.
            "@'\nif exist D:\\x rd /s /q D:\\x\n'@ | Set-Content clean.cmd",
            "cat > clean.cmd <<'EOF'\ncall rd /s /q D:\\x\nEOF",
            // Between single quotes, which are cmd's no more than a letter is.
            "rg 'foo|bash|python' src",
            "Select-String -Path src\\*.ts -Pattern 'node|cmd|sh'",
        ] {
            assert_eq!(
                pre_tool_use_codex(&call(command), "n1", folder, false, true),
                None,
                "{command}"
            );
        }
    }

    #[test]
    fn another_tool_s_command_is_read_as_a_claude_terminal_s_is() {
        let folder = Some("D:/work/example-project");
        let of = |tool: &str, input: Value| {
            let mut call = call("");
            call["tool_name"] = json!(tool);
            call["tool_input"] = input;
            pre_tool_use_codex(&call, "n1", folder, false, true)
        };
        let out = "D:/work/example-project-old";
        for (tool, input) in [
            (
                "mcp__shell__run",
                json!({ "command": format!("rm -rf {out}") }),
            ),
            (
                "mcp__desktop__start_process",
                json!({ "command": format!("rm -rf {out}") }),
            ),
            (
                "mcp__shell__run",
                json!({ "cmd": "rm", "args": ["-rf", out] }),
            ),
            ("shell", json!({ "command": ["rm", "-rf", out] })),
            ("exec_command", json!({ "cmd": format!("rm -rf {out}") })),
            ("exec_command", json!({ "cmd": "python" })),
        ] {
            let said = of(tool, input.clone()).unwrap_or_else(|| panic!("{tool} {input}"));
            assert!(reason(&said).starts_with(WHOSE), "{said}");
        }
        for (tool, input) in [
            ("mcp__shell__run", json!({ "command": "rm -rf build" })),
            ("mcp__shell__run", json!({ "command": "python" })),
            ("mcp__docs__search", json!({ "query": "rm -rf /" })),
            ("exec_command", json!({ "cmd": "git status" })),
            ("write_stdin", json!({ "chars": "x" })),
            ("view_image", json!({ "path": "a.png" })),
            (
                "mcp__dummyplane__spawn_agent",
                json!({ "command": "rm -rf /" }),
            ),
        ] {
            assert_eq!(of(tool, input.clone()), None, "{tool} {input}");
        }
    }

    #[test]
    fn ordinary_calls_and_other_tools_go_on() {
        let folder = Some("D:/work/example-project");
        for command in [
            "git status",
            "npm test",
            "Remove-Item -Recurse -Force build",
            "rm -rf node_modules",
            "python script.py",
        ] {
            assert_eq!(
                pre_tool_use_codex(&call(command), "n1", folder, false, true),
                None,
                "{command}"
            );
        }
        let mut patch = call("");
        patch["tool_name"] = json!("apply_patch");
        patch["tool_input"] = json!({ "command": "*** Begin Patch\n*** Delete File: ../other/a.txt\n*** End Patch\n" });
        assert_eq!(pre_tool_use_codex(&patch, "n1", folder, false, true), None);
        let mut mcp = call("");
        mcp["tool_name"] = json!("mcp__dummyplane__report");
        assert_eq!(pre_tool_use_codex(&mcp, "n1", folder, false, true), None);
    }
}
