//! A Codex terminal's calls, as its PreToolUse hook hands them over (`agents::codex_guard`): Codex cannot ask, so what
//! the guard would ask about is refused, and so is what it would deny. Its shell command (`exec_command`, named `Bash`)
//! is read as Bash and as PowerShell, the stricter answer standing: on Windows Codex runs it in PowerShell. A command
//! that opens a program to type into (a shell, an interpreter, a REPL, `ssh` with no command) is refused, as what is
//! typed into it later (`write_stdin`) reaches no hook. `apply_patch` deletes single files only, which the guard does not
//! judge for any agent, and MCP tools are not the guard's: both go on.

use serde_json::{Value, json};

use super::shell::{CLOSE, ENTER, LEAVE, OPEN, command_at, command_name, statements};
use super::{GUARD_MARKER, Shell, decide, forms, with_scope};

/// What the agent reads first in every refusal: whose it is.
const WHOSE: &str = "dummyPlane refused this command, not Codex.";

/// Where the user finds this check, said to them, never as advice.
const WHERE: &str = "(For the user: this check is dummyPlane's setting \"Check Codex terminals' commands\", in Settings › Agents.)";

/// Where a question's reason turns to whoever answers it, and to what follows a no: nobody is asked here.
const ASKED: &str = " The user approves it only if";

/// How deep `cmd /c`, `powershell -Command` and `bash -c` are read inside one another.
const DEPTH: u8 = 2;

/// The answer to a Codex terminal's call: a refusal, or `None` to let it go on.
pub fn pre_tool_use_codex(
    json: &Value,
    folder: Option<&str>,
    cut: bool,
    windows: bool,
) -> Option<Value> {
    let tool = json["tool_name"].as_str();
    // A body cut short is refused unless it is plainly another tool's.
    if cut && tool.is_none_or(|tool| tool == "Bash") {
        return Some(refusal(
            "It is too long to be read before it runs. Write what it does into a script file the user can read, and say so.",
        ));
    }
    if tool != Some("Bash") {
        return None;
    }
    // A shell call whose command is not where Codex 0.175 puts it: nothing was read, so it does not run.
    let Some(command) = command_text(&json["tool_input"]["command"]) else {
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
        if let Some(program) = opens_to_type(*shell, &command, 0) {
            return Some(refusal(&format!(
                "It opens `{program}` to type into, and what is typed into a program that stays open is not checked. Run what you need in one call that finishes: a script file, or the program with its command given (`-c`, `-Command`, a script path)."
            )));
        }
    }
    let url = folder
        .map(|folder| with_scope("/hook/codex-guard", std::path::Path::new(folder)))
        .unwrap_or_default();
    let mut said: Option<(bool, String)> = None;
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
        let Some(decision) = decide(&call, &url, windows) else {
            continue;
        };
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

/// The program a command opens to type into, if it opens one: a shell with nothing to run, or told to stay
/// (`cmd /k`, `-NoExit`, `-i`), an interpreter with no script and no code, a REPL, a database's shell with no query,
/// an editor that runs commands, `ssh` with no remote command.
pub(super) fn opens_to_type(shell: Shell, command: &str, depth: u8) -> Option<String> {
    for statement in statements(shell, command) {
        let words = &statement.words;
        if words.is_empty() || [ENTER, LEAVE, OPEN, CLOSE].contains(&words[0].as_str()) {
            continue;
        }
        let Some(mut at) = command_at(shell, words) else {
            continue;
        };
        // PowerShell's call operators: `& python`, `. ./x.ps1`.
        while shell == Shell::PowerShell
            && matches!(words.get(at).map(String::as_str), Some("&" | "."))
        {
            at += 1;
        }
        let Some(first) = words.get(at) else { continue };
        let name = command_name(first);
        let args = &words[at + 1..];
        if let Some(program) = stays_open(&name, args) {
            return Some(program);
        }
        // What a shell is given to run is read in its turn.
        if depth < DEPTH {
            let inner = match name.as_str() {
                "cmd" => forms::cmd_c_script(args).map(|script| (Shell::Cmd, script)),
                "powershell" | "pwsh" => {
                    forms::powershell_script(args).map(|script| (Shell::PowerShell, script))
                }
                "bash" | "sh" | "zsh" | "dash" | "ksh" => {
                    forms::shell_c_script(args).map(|script| (Shell::Bash, script))
                }
                _ => None,
            };
            if let Some((inner_shell, script)) = inner
                && let Some(program) = opens_to_type(inner_shell, &script, depth + 1)
            {
                return Some(program);
            }
        }
    }
    None
}

/// Whether `name` with `args` stays open for what is typed into it; the name shown if so.
pub(super) fn stays_open(name: &str, args: &[String]) -> Option<String> {
    let lower: Vec<String> = args.iter().map(|arg| arg.to_ascii_lowercase()).collect();
    let has = |flags: &[&str]| lower.iter().any(|arg| flags.contains(&arg.as_str()));
    // Words that are no option, after the options that take a value (`valued`).
    let plain = |valued: &[&str]| {
        let mut count = 0;
        let mut skip = false;
        for arg in &lower {
            if skip {
                skip = false;
                continue;
            }
            if arg == "--" {
                continue;
            }
            if arg.starts_with('-') && arg.len() > 1 {
                skip = valued.contains(&arg.as_str());
                continue;
            }
            count += 1;
        }
        count
    };
    let open = match name {
        "powershell" | "pwsh" => {
            let runs = lower.iter().any(|arg| {
                let flag = arg.trim_start_matches(['-', '/']);
                arg.starts_with(['-', '/'])
                    && [
                        "command",
                        "c",
                        "file",
                        "f",
                        "encodedcommand",
                        "e",
                        "ec",
                        "enc",
                    ]
                    .iter()
                    .any(|full| {
                        *full == flag || (flag.len() >= 2 && full.starts_with(flag) && *full != "e")
                    })
            });
            let given = plain(&[
                "-executionpolicy",
                "-ep",
                "-configurationname",
                "-workingdirectory",
                "-wd",
                "-windowstyle",
                "-inputformat",
                "-outputformat",
                "-settingsfile",
                "-version",
                "-psconsolefile",
            ]) > 0;
            has(&["-noexit", "/noexit"]) || !(runs || given)
        }
        "cmd" => {
            has(&["/k", "-k", "//k"])
                || !lower
                    .iter()
                    .any(|arg| matches!(arg.as_str(), "/c" | "-c" | "//c" | "/r" | "//r"))
        }
        "bash" | "sh" | "zsh" | "dash" | "ksh" | "fish" => {
            let runs = forms::shell_c_script(args).is_some();
            !runs && (has(&["-i", "-s"]) || plain(&["-o", "+o", "--rcfile", "--init-file"]) == 0)
        }
        "wsl" => {
            let runs = has(&["-e", "--exec", "--"]);
            !runs
                && plain(&[
                    "-d",
                    "--distribution",
                    "-u",
                    "--user",
                    "--cd",
                    "--shell-type",
                ]) == 0
        }
        "python" | "python3" | "py" | "pythonw" => {
            has(&["-i"]) || (!has(&["-c", "-m"]) && plain(&["-w", "-x"]) == 0)
        }
        "node" => {
            has(&["-i", "--interactive"])
                || (!has(&["-e", "--eval", "-p", "--print", "--test", "--run"])
                    && plain(&[
                        "-r",
                        "--require",
                        "--import",
                        "--loader",
                        "--env-file",
                        "--inspect-port",
                        "--max-old-space-size",
                        "--title",
                    ]) == 0)
        }
        "deno" => args.is_empty() || lower.first().is_some_and(|arg| arg == "repl"),
        "bun" => lower.first().is_some_and(|arg| arg == "repl"),
        "ruby" | "perl" => {
            !has(&["-e", "-c", "-v", "--version", "-h", "--help"]) && plain(&["-i", "-r"]) == 0
        }
        "irb" | "pry" | "ipython" | "jshell" | "ghci" => true,
        "lua" => args.is_empty(),
        "sqlite3" => !has(&["-cmd", "-batch"]) && plain(&[]) <= 1,
        "psql" => !has(&["-c", "--command", "-f", "--file", "-l", "--list"]),
        "mysql" | "mariadb" => !has(&["-e", "--execute"]),
        "vi" | "vim" | "nvim" | "emacs" => !has(&["--batch", "-es", "-e"]),
        "telnet" | "ftp" => true,
        "sftp" => !has(&["-b"]),
        "ssh" => {
            // Its options that take a value, as small letters (`-L` and `-l` alike).
            plain(&[
                "-b", "-c", "-d", "-e", "-f", "-i", "-j", "-l", "-m", "-o", "-p", "-q", "-r", "-s",
                "-w",
            ]) <= 1
        }
        _ => false,
    };
    open.then(|| name.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn opens(command: &str) -> Option<String> {
        opens_to_type(Shell::PowerShell, command, 0)
            .or_else(|| opens_to_type(Shell::Bash, command, 0))
    }

    #[test]
    fn a_program_left_open_to_type_into_is_refused() {
        for command in [
            "python",
            "python -i build.py",
            "py",
            "node",
            "node -i",
            "node --interactive",
            "powershell",
            "powershell -NoProfile",
            "powershell.exe -NoLogo -NoProfile",
            "pwsh -NoExit -Command Get-Date",
            "cmd",
            "cmd /k dir",
            "cmd.exe /d",
            "bash",
            "bash -i",
            "bash --login",
            "sh",
            "wsl",
            "wsl -d Ubuntu",
            "ssh example-host",
            "ssh -p 2222 user@example-host",
            "irb",
            "ipython",
            "deno",
            "bun repl",
            "sqlite3 data.db",
            "psql",
            "mysql -u root",
            "vim notes.txt",
            "telnet example-host 23",
            "cmd /c powershell",
            "powershell -Command \"python\"",
            "bash -c 'python'",
            "& python",
            "cd D:/work/example-project; python",
        ] {
            assert!(opens(command).is_some(), "{command}");
        }
    }

    #[test]
    fn ordinary_work_that_finishes_goes_on() {
        for command in [
            "python script.py",
            "python -m pytest -q",
            "python -c \"print(1)\"",
            "python3 tools/gen.py --out dist",
            "py -3 build.py",
            "node build.mjs",
            "node -e \"console.log(1)\"",
            "node --test",
            "node scripts/copy.mjs --dry-run",
            "npm run build",
            "npm test",
            "npx vitest run --reporter=dot",
            "npx vitest --watch",
            "pnpm dev",
            "bun run test",
            "bun test",
            "cargo test -j 6",
            "cargo watch -x test",
            "bash -c \"ls -la\"",
            "bash scripts/build.sh",
            "sh ./configure",
            "powershell -NoProfile -Command \"Get-ChildItem\"",
            "powershell -NoProfile -File build.ps1",
            "pwsh -File x.ps1",
            "pwsh ./x.ps1",
            "powershell -ExecutionPolicy Bypass -File build.ps1",
            "cmd /c dir",
            "cmd /d /c \"npm run build\"",
            "wsl -e ls",
            "wsl ls -la",
            "wsl -d Ubuntu -- make",
            "ssh example-host uptime",
            "ssh -p 2222 user@example-host 'ls /tmp'",
            "sqlite3 data.db \"select 1\"",
            "psql -c \"select 1\"",
            "mysql -e \"select 1\"",
            "ruby -e \"puts 1\"",
            "ruby script.rb",
            "perl -e \"print 1\"",
            "git status",
            "git commit -m x",
            "Get-ChildItem | Select-Object Name",
            "Remove-Item -Recurse -Force build",
            "dotnet test",
            "go test ./...",
        ] {
            assert_eq!(opens(command), None, "{command}");
        }
    }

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
            let said = pre_tool_use_codex(&call(command), folder, false, true)
                .unwrap_or_else(|| panic!("{command}"));
            let text = reason(&said);
            assert!(text.starts_with(WHOSE), "{text}");
            assert!(text.contains("they run it themselves"), "{text}");
            assert!(!text.contains("approves"), "{text}");
            assert!(text.contains("Settings › Agents"), "{text}");
            assert!(!text.contains(GUARD_MARKER), "{text}");
        }
        // What the guard denies is refused too, with its reason.
        let said = pre_tool_use_codex(&call("rm -rf ~"), folder, false, true).unwrap();
        assert!(reason(&said).contains("home"), "{said}");
        // A program left open, and a command too long to read.
        let said = pre_tool_use_codex(&call("powershell -NoProfile"), folder, false, true).unwrap();
        assert!(reason(&said).contains("not checked"), "{said}");
        let mut unread = call("");
        unread["tool_input"] = json!({ "cmd": "rm -rf ~" });
        let said = pre_tool_use_codex(&unread, folder, false, true).unwrap();
        assert!(reason(&said).contains("could not be read"), "{said}");
        let said = pre_tool_use_codex(&call("ls"), folder, true, true).unwrap();
        assert!(reason(&said).contains("too long"), "{said}");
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
                pre_tool_use_codex(&call(command), folder, false, true),
                None,
                "{command}"
            );
        }
        let mut patch = call("");
        patch["tool_name"] = json!("apply_patch");
        patch["tool_input"] = json!({ "command": "*** Begin Patch\n*** Delete File: ../other/a.txt\n*** End Patch\n" });
        assert_eq!(pre_tool_use_codex(&patch, folder, false, true), None);
        let mut mcp = call("");
        mcp["tool_name"] = json!("mcp__dummyplane__report");
        assert_eq!(pre_tool_use_codex(&mcp, folder, false, true), None);
    }
}
