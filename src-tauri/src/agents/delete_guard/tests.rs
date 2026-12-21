//! The tests of the delete guard: what it lets through, asks and denies, and what it reads.

use super::*;

const SCOPE: &str = "D:/Projects/dummyPlane/.claude/worktrees/k";
const HOME: &str = "C:/Users/ahmed";

fn win() -> Guard {
    Guard::new(
        Some(SCOPE),
        Some(SCOPE),
        Some(HOME),
        // As the variable gives it, and as Windows spells it in full.
        &[
            "C:/Users/AHMED~1/AppData/Local/Temp",
            "C:/Users/ahmed/AppData/Local/Temp",
        ],
        true,
    )
}

fn unix() -> Guard {
    Guard::new(
        Some("/home/u/proj"),
        Some("/home/u/proj"),
        Some("/home/u"),
        &["/tmp"],
        false,
    )
}

fn here(_: &str) -> Option<bool> {
    Some(true)
}

fn verdict(guard: &Guard, shell: Shell, command: &str) -> Option<Verdict> {
    guard.check(shell, command, &here)
}

fn bash(command: &str) -> Option<Verdict> {
    verdict(&win(), Shell::Bash, command)
}

fn power(command: &str) -> Option<Verdict> {
    verdict(&win(), Shell::PowerShell, command)
}

#[track_caller]
fn passes(command: &str) {
    assert_eq!(bash(command), None, "{command}");
}

#[track_caller]
fn asks(command: &str) -> String {
    let verdict = bash(command).unwrap_or_else(|| panic!("{command}: not asked"));
    assert!(!verdict.deny, "{command}: {}", verdict.reason);
    verdict.reason
}

#[track_caller]
fn denies(command: &str) -> String {
    let verdict = bash(command).unwrap_or_else(|| panic!("{command}: not denied"));
    assert!(verdict.deny, "{command}: {}", verdict.reason);
    verdict.reason
}

/// Deletes inside the agent's own folder are what it does all day.
#[test]
fn a_delete_inside_the_agent_s_folder_goes_on() {
    for command in [
        "rm -rf node_modules",
        "rm -rf dist build target/debug",
        "rm -rf ./src-tauri/target",
        "rm -rf *",
        "rm -rf ./*",
        "rm -rf packages/*/dist",
        "rm -rf D:/Projects/dummyPlane/.claude/worktrees/k/out",
        "rm -rf /d/Projects/dummyPlane/.claude/worktrees/k/out",
        "rm -rf d:/projects/dummyplane/.claude/worktrees/K/out",
        "rm -rf \"D:\\Projects\\dummyPlane\\.claude\\worktrees\\k\\out\"",
        "cd src && rm -rf ../dist",
        "cd packages/a; rm -rf dist; cd ..; rm -rf build",
        "rm -rf dist && ls /d/temp",
        "rm -rf C:/Users/ahmed/AppData/Local/Temp/claude/abc/scratchpad/out",
        "rm -f /d/temp/log.txt",
        "rm /d/temp/x/y",
        "ls /d/temp; echo hi > /d/d/out.txt; cat /d/x",
    ] {
        passes(command);
    }
}

/// Evidence: `D:\temp` through Bash left a drive-relative `D:tempT11-pytest.log` and
/// `tempT11-*` dirs in the worktree (e0c01ab0, 2026-11-13T04:40).
#[test]
fn a_drive_relative_path_is_denied_for_any_rm_as_what_bash_made_of_a_windows_path() {
    let evidence = "rm -rf tempT11-bt tempT11-bt-red tempT11-bt2 tempT11-full && rm -f D:tempT11-pytest.log && find . -maxdepth 1 -name 'D*' -o -maxdepth 1 -name '*T11*' | head; git status --short";
    let reason = denies(evidence);
    assert!(reason.contains("D:tempT11-pytest.log"), "{reason}");
    assert!(reason.contains("forward slashes"), "{reason}");
    // The same without the drive-relative file: the worktree's own dirs go.
    passes("rm -rf tempT11-bt tempT11-bt-red tempT11-bt2 tempT11-full");
    // Typed with backslashes and unquoted, `D:\temp\x` is `D:tempx` once Bash has read it.
    denies("rm -rf D:\\temp\\x");
    denies("rm -f D:\\temp\\x.log");
    denies("rm -rf D:");
    denies("cd src && rm -rf C:Users");
    // Doubled, or quoted, the backslashes reach rm: a whole path, outside the folder.
    asks("rm -rf D:\\\\temp\\\\x");
    asks("rm -rf 'D:\\temp\\x'");
    asks("rm -rf \"D:\\temp\\x\"");
    // Only rm is read: other commands name D:tempx as they like.
    passes("ls D:tempx; cat D:tempx");
    // PowerShell does not read backslashes: the path was written so.
    let verdict = power("Remove-Item -Force D:tempx.log").unwrap();
    assert!(verdict.deny && verdict.reason.contains("current folder of its drive"));
}

/// Evidence: `rm -rf /d/d`, a stray folder of a mangled path, asked three times: after `cp -r ... &&`
/// and after `;` (53690500, ada5963e).
#[test]
fn a_delete_outside_the_agent_s_folder_asks_the_user_and_says_what_it_removes() {
    let reason = asks("cp -r /d/d/temp/V4-probe/skills /d/temp/V4-probe/ && rm -rf /d/d");
    assert!(
        reason.contains("removes D:/d, which exists, outside its folder"),
        "{reason}"
    );
    assert!(reason.contains(SCOPE), "{reason}");
    let reason = asks(
        "ls /d/d/temp 2>/dev/null; rm -rf /d/d; python /d/temp/split_scan.py . D:/temp/split_out > D:/temp/split_scan_v1.log 2>&1; ls D:/temp/split_out",
    );
    assert!(reason.contains("D:/d"), "{reason}");
    // The cleanup agent of 71a81297: venvs of D:\temp, none of its own.
    let reason = asks("rm -rf /d/temp/venv-ctx /d/temp/venv-verify");
    assert!(reason.contains("D:/temp/venv-ctx") || reason.contains("D:/temp/venv-verify"));
    let missing = |_: &str| Some(false);
    let verdict = verdict_with(&missing, "rm -rf /d/temp/gone");
    assert!(
        verdict.reason.contains("which does not exist yet"),
        "{}",
        verdict.reason
    );
    let unchecked = |_: &str| None;
    let verdict = verdict_with(&unchecked, "rm -rf /d/temp/gone");
    assert!(
        verdict.reason.contains("which was not checked"),
        "{}",
        verdict.reason
    );
    let reason = asks("rm -rf /d/temp/venv-*");
    assert!(reason.contains("D:/temp/*"), "{reason}");
    assert!(reason.contains("what matches under it"), "{reason}");
    for command in [
        "rm -rf ..",
        "rm -rf ../other",
        "rm -rf /d/Projects/dummyPlane",
        "rm -rf ../../../..",
        "cd /d/temp && rm -rf venv-ctx",
        "cd /d/temp; rm -rf venv-ctx",
        "cd src && rm -rf ../../../../x",
        "rm -rf $HOME/.cache",
        "rm -rf ~/.cache",
        "rm -rf ${HOME}/x",
        "rm -rf //server/share/x",
        "rm -rf \"D:/Projects/dummyPlane\"",
    ] {
        asks(command);
    }
    // The folder next to it by name is not it: components, not prefixes.
    asks("rm -rf D:/Projects/dummyPlane/.claude/worktrees/k-old");
    asks("rm -rf D:/Projects/dummyPlane/.claude/worktrees/ka/out");
}

fn verdict_with(exists: &dyn Fn(&str) -> Option<bool>, command: &str) -> Verdict {
    win().check(Shell::Bash, command, exists).unwrap()
}

#[test]
fn the_whole_folder_and_its_git_history_ask_too() {
    for command in [
        "rm -rf .",
        "rm -rf ./",
        "rm -rf ../k",
        "rm -rf /d/Projects/dummyPlane/.claude/worktrees/k",
    ] {
        assert!(asks(command).contains("its whole folder"), "{command}");
    }
    for command in ["rm -rf .git", "cd src && rm -rf ../.git"] {
        assert!(asks(command).contains("its git history"), "{command}");
    }
    passes("rm -rf .github .gitlab");
}

#[test]
fn a_drive_a_home_and_what_is_above_it_are_denied() {
    for command in [
        "rm -rf /",
        "rm -rf /*",
        "rm -rf D:/",
        "rm -rf D:/*",
        "rm -rf /d",
        "rm -rf /d/",
        "rm -rf /d/*",
        "rm -rf ~",
        "rm -rf ~/",
        "rm -rf ~/*",
        "rm -rf $HOME",
        "rm -rf \"$HOME\"/*",
        "rm -rf C:/Users",
        "rm -rf C:/Users/ahmed",
        "rm -rf C:/",
        "rm -rf ../../../../../../..",
        "sudo rm -rf --no-preserve-root /",
    ] {
        let reason = denies(command);
        assert!(
            reason.contains("root of a drive") || reason.contains("home folder"),
            "{command}: {reason}"
        );
    }
    // What is below the home folder is outside the agent's, so asked.
    asks("rm -rf ~/.cache");
    asks("rm -rf C:/Users/ahmed/Downloads");
}

#[test]
fn a_delete_is_read_through_what_runs_it() {
    for command in [
        "sudo rm -rf /d/x",
        "sudo -n rm -rf /d/x",
        "FOO=1 BAR=2 rm -rf /d/x",
        "env -i rm -rf /d/x",
        "command rm -rf /d/x",
        "nohup rm -rf /d/x &",
        "time rm -rf /d/x",
        "\\rm -rf /d/x",
        "/bin/rm -rf /d/x",
        "rm.exe -rf /d/x",
        "echo hi && rm -rf /d/x",
        "false || rm -rf /d/x",
        "ls | rm -rf /d/x",
        "if true; then rm -rf /d/x; fi",
        "for f in a b; do rm -rf /d/$f; done; rm -rf /d/x",
        "(rm -rf /d/x)",
        "{ rm -rf /d/x; }",
        "echo $(rm -rf /d/x)",
        "bash -c 'rm -rf /d/x'",
        "bash -lc \"cd /d && rm -rf x\"",
        "sh -c \"echo ok; rm -rf /d/x\"",
        "eval \"rm -rf /d/x\"",
        "rm -rf /d/x > /dev/null 2>&1",
        "rm -rf /d/x 2>&1 | tail -1",
        "rm -rf /d/x &> /dev/null",
        "rm -rfv /d/x",
        "rm -fr /d/x",
        "rm -Rf /d/x",
        "rm -r -f /d/x",
        "rm --recursive --force /d/x",
        "rm -rf -- /d/x",
        "rm -rf -- -weird /d/x",
        "rm -rf \\\n /d/x",
        "rm -rf /d/x # tidy",
        "pwsh -NoProfile -Command \"Remove-Item -Recurse -Force D:/x\"",
        "powershell -c 'rd /s /q D:\\x'",
    ] {
        asks(command);
    }
    for command in [
        "ls /d/x",
        "echo rm -rf /d/x",
        "echo 'rm -rf /d/x'",
        "git rm -r --cached /d/x",
        "rm /d/x",
        "rm -f /d/x /d/y",
        // The folder the agent is in is known: so is a target made from it.
        "rm -rf \"$(pwd)/x\"",
        "rm -rf `pwd`/x",
        "cat x > /d/x",
        "cat x >> /d/x",
        "grep -r foo /d/x",
        "# rm -rf /d/x",
        "rmdir /d/x",
        "",
    ] {
        passes(command);
    }
    // A target after a `cd` into a variable is not known: it asks (`forms_tests`: what an unknown target does).
    asks("cd $DIR && rm -rf build");
    asks("cd - && rm -rf build");
    // `cd -` goes back to where the last `cd` left.
    passes("cd src && cd .. && cd - && rm -rf build");
    passes("pushd src && popd && rm -rf build");
    // A `cd` into the folder again.
    passes("cd /d/temp && cd /d/Projects/dummyPlane/.claude/worktrees/k && rm -rf build");
    asks("cd && rm -rf .cache");
    asks("cd ~ && rm -rf work");
    // Both kinds in one command: the denial wins.
    denies("rm -rf /d/x && rm -f D:y.log");
}

/// A script written through a heredoc is text, whatever it says: the commands around it are read.
#[test]
fn a_heredoc_body_is_not_a_command_but_what_follows_it_is() {
    passes("cat > run.sh <<'EOF'\nrm -rf /d/x\nEOF\nls");
    passes("cat > run.sh << \"EOF\"\nrm -rf /d/x\nEOF\n");
    passes("cat <<-EOF > f\n\trm -rf /d/x\n\tEOF\n");
    passes("git commit -m \"$(cat <<'EOF'\nrm -rf /d/x\nEOF\n)\"");
    passes("cat <<EOF\r\nrm -rf /d/x\r\nEOF\r\n");
    asks("cat <<EOF > f\nhi\nEOF\nrm -rf /d/x");
    asks("cat > f <<EOF; rm -rf /d/x\nhi\nEOF");
    // A here-string and a shift are no heredoc; a body never ended hides the rest, as Bash reads it.
    asks("cat <<< \"x\"\nrm -rf /d/x");
    asks("echo $((1<<2))\nrm -rf /d/x");
    passes("cat <<EOF\nrm -rf /d/x");
}

#[test]
fn powershell_deletes_are_read_too() {
    let asked = |command: &str| {
        let verdict = power(command).unwrap_or_else(|| panic!("{command}: not asked"));
        assert!(!verdict.deny, "{command}: {}", verdict.reason);
        verdict.reason
    };
    for command in [
        "Remove-Item -Recurse -Force D:\\temp\\venv-ctx",
        "Remove-Item -Path D:\\temp\\venv-ctx -Recurse -Force",
        "Remove-Item -LiteralPath 'D:\\temp\\venv ctx' -Recurse",
        "Remove-Item D:\\temp\\* -r -fo",
        "remove-item -recurse D:/temp/x",
        "ri -Recurse D:\\temp\\x",
        "rm -r -fo D:\\temp\\x",
        "rd /s /q D:\\x",
        "rmdir /s D:\\x",
        "del /s /q D:\\x\\*",
        "cd D:\\temp; Remove-Item -Recurse -Force venv",
        "Set-Location D:/temp; rm -Recurse venv",
        "Remove-Item -Recurse -Force D:\\temp\\a, D:\\temp\\b",
        "Write-Host hi; & Remove-Item -Recurse D:\\x",
        "Remove-Item `\n -Recurse D:\\x",
        "Remove-Item -Recurse \"D:\\temp\\x\"",
        "Remove-Item -Recurse 'D:\\it''s'",
    ] {
        asked(command);
    }
    for command in [
        "Remove-Item -Recurse -Force node_modules",
        "Remove-Item -Recurse -Force .\\dist",
        "rm -r -fo .\\dist, .\\build",
        "Remove-Item -Recurse -Force -Filter *.log -Path .\\logs",
        "Remove-Item -Recurse -Include *.tmp -Path .\\out",
        "Remove-Item D:\\x\\file.txt",
        "Remove-Item -Force D:\\x\\file.txt",
        "Remove-Item -Recurse $env:TEMP\\x",
        "Get-ChildItem D:\\x -Recurse",
        "Write-Host 'Remove-Item -Recurse D:\\x'",
        "Remove-Item -Recurse -Force D:\\Projects\\dummyPlane\\.claude\\worktrees\\k\\out",
        "Remove-Item -Recurse -Force C:\\Users\\ahmed\\AppData\\Local\\Temp\\claude\\a\\scratchpad",
    ] {
        assert_eq!(power(command), None, "{command}");
    }
    let verdict = power("Remove-Item -Recurse -Force C:\\Users\\ahmed").unwrap();
    assert!(verdict.deny, "{}", verdict.reason);
    let verdict = power("rd /s /q D:\\").unwrap();
    assert!(verdict.deny, "{}", verdict.reason);
}

#[test]
fn a_session_outside_windows_reads_posix_paths() {
    let unix = unix();
    let run = |command: &str| unix.check(Shell::Bash, command, &here);
    for command in [
        "rm -rf dist",
        "rm -rf /home/u/proj/dist",
        "rm -rf ./*",
        "cd src && rm -rf ../dist",
        "rm -rf /tmp/claude/x/scratchpad",
        "rm -rf /tmp/anything-else /tmp/run-*",
        "rm -f /home/u/x",
    ] {
        assert_eq!(run(command), None, "{command}");
    }
    // The temp folder itself, and the folders around it, are not scratch.
    assert!(!run("rm -rf /tmp").unwrap().deny);
    assert!(!run("rm -rf /tmpx/y").unwrap().deny);
    assert!(!run("rm -rf /var/tmp/x").unwrap().deny);
    for command in [
        "rm -rf /home/u/other",
        "rm -rf /d/x",
        "rm -rf /home/u/proj-old",
        "rm -rf ~/.cache",
    ] {
        assert!(!run(command).unwrap().deny, "{command}");
    }
    // `D:x` and `\` mean nothing there; `/d` is a folder, not a drive.
    assert_eq!(run("rm -f D:x"), None);
    assert!(!run("rm -rf /d").unwrap().deny);
    for command in [
        "rm -rf /",
        "rm -rf /*",
        "rm -rf ~",
        "rm -rf /home",
        "rm -rf ../../..",
    ] {
        assert!(run(command).unwrap().deny, "{command}");
    }
    // Case matters on its filesystems.
    assert!(run("rm -rf /home/u/PROJ/x").is_some());
}

/// The OS temp folder is where scratch lives (Claude's scratchpad, a test run's basetemp): deleting
/// there asks nothing. D:\temp holds the user's other work too (the venvs of 71a81297) and keeps asking.
#[test]
fn what_is_deleted_in_the_os_temp_folder_goes_on_and_d_temp_still_asks() {
    for command in [
        "rm -rf C:/Users/ahmed/AppData/Local/Temp/pytest-of-ahmed",
        "rm -rf C:/Users/AHMED~1/AppData/Local/Temp/pytest-of-ahmed",
        "rm -rf c:/users/ahmed/appdata/local/temp/x/y",
        "rm -rf C:/Users/ahmed/AppData/Local/Temp/claude/abc/scratchpad",
        "rm -rf C:/Users/ahmed/AppData/Local/Temp/tmp-*",
        "rm -rf \"C:\\Users\\ahmed\\AppData\\Local\\Temp\\x\"",
        // Git Bash's /tmp is that folder.
        "rm -rf /tmp/x /tmp/y-*",
        "cd /tmp && rm -rf x",
    ] {
        passes(command);
    }
    for command in [
        // The folder itself, and its neighbours by name.
        "rm -rf C:/Users/ahmed/AppData/Local/Temp",
        "rm -rf C:/Users/ahmed/AppData/Local/Temp/",
        "rm -rf C:/Users/ahmed/AppData/Local/TempX/x",
        "rm -rf C:/Users/ahmed/AppData/Local/x",
        "rm -rf /tmp",
        "rm -rf /tmpx/y",
        "rm -rf D:/temp/venv-ctx",
        "rm -rf D:/Temp/venv-ctx",
        "rm -rf /d/temp/venv-*",
    ] {
        asks(command);
    }
    assert_eq!(
        power("Remove-Item -Recurse C:\\Users\\ahmed\\AppData\\Local\\Temp\\x"),
        None
    );
    assert!(!power("Remove-Item -Recurse D:\\temp\\x").unwrap().deny);
}

/// Under `dontAsk` (a night, a mission) an `ask` is a refusal nobody sees a question for: the hook
/// refuses itself, with a reason that sends the agent elsewhere; the prompt's own text says the same.
#[test]
fn under_dontask_what_would_ask_is_refused_saying_what_to_do_instead() {
    let instead = "not retry it: delete the specific files you made, by name, or ask the user (or the agent that gave you the task) to remove the folder";
    let asked = asks("rm -rf /d/d");
    let mut night = win();
    night.unattended = true;
    let refused = night.check(Shell::Bash, "rm -rf /d/d", &here).unwrap();
    assert!(refused.deny);
    assert!(
        refused
            .reason
            .contains("nobody can approve it in this session")
    );
    for reason in [&asked, &refused.reason] {
        assert!(reason.contains("D:/d"), "{reason}");
        assert!(reason.contains(instead), "{reason}");
    }
    assert!(!asked.contains("nobody can approve"));
    // What goes on goes on, and what was denied is denied as before.
    assert_eq!(night.check(Shell::Bash, "rm -rf dist", &here), None);
    let mangled = night.check(Shell::Bash, "rm -f D:tempx", &here).unwrap();
    assert!(mangled.deny && mangled.reason.contains("forward slashes"));

    // The hook reads the mode of its input: refused under dontAsk, asked in every other.
    let url = with_scope(
        "http://127.0.0.1:1/hook/claude/n1?t=tok",
        Path::new("D:/Projects/w"),
    );
    let answer = |mode: &str| {
        let call = json!({
            "hook_event_name": "PreToolUse",
            "tool_name": "Bash",
            "tool_input": { "command": "rm -rf /d/d" },
            "cwd": "D:/Projects/w",
            "permission_mode": mode,
        });
        decide(&call, &url, true).unwrap()["hookSpecificOutput"].clone()
    };
    for mode in [
        "default",
        "acceptEdits",
        "plan",
        "auto",
        "bypassPermissions",
    ] {
        assert_eq!(answer(mode)["permissionDecision"], "ask", "{mode}");
    }
    let night = answer("dontAsk");
    assert_eq!(night["permissionDecision"], "deny");
    assert!(
        night["permissionDecisionReason"]
            .as_str()
            .unwrap()
            .contains(instead)
    );
}

#[test]
fn without_a_folder_only_what_is_wrong_anywhere_is_judged() {
    let guard = Guard::new(None, None, Some(HOME), &[], true);
    let run = |command: &str| guard.check(Shell::Bash, command, &here);
    assert_eq!(run("rm -rf /d/x"), None);
    assert_eq!(run("rm -rf build"), None);
    assert!(run("rm -rf /d/x && rm -f D:y").unwrap().deny);
    assert!(run("rm -rf /d/").unwrap().deny);
    assert!(run("rm -rf ~").unwrap().deny);
    // A relative path is known once a `cd` gave it a start.
    assert!(run("cd /d && rm -rf *").unwrap().deny);
}

#[test]
fn a_folder_travels_in_the_url_whatever_it_holds() {
    let url = "http://127.0.0.1:1/hook/claude/n1?t=tok";
    for folder in [
        "D:\\Projects\\dummy Plane\\wt",
        "D:\\Projets\\été & co\\100%\\a=b?c#d",
        "/home/u/my proj",
    ] {
        let tagged = with_scope(url, Path::new(folder));
        assert!(tagged.starts_with(&format!("{url}&scope=")), "{tagged}");
        assert!(!tagged[url.len() + 1..].contains([' ', '\\', '?', '#']));
        assert_eq!(scope_of(&tagged).as_deref(), Some(folder));
    }
    assert_eq!(scope_of(url), None);
    assert_eq!(scope_of("http://x/h?scope=%ZZ"), None);
    assert_eq!(scope_of("http://x/h?scope=%4"), None);
    assert_eq!(
        scope_of("http://x/h?role=manager&scope=a%2Fb&t=1"),
        Some("a/b".into())
    );
    // After a Manager's tag too.
    let both = with_scope("http://x/h?t=1&role=manager", Path::new("D:/w"));
    assert_eq!(scope_of(&both).as_deref(), Some("D:/w"));
}

fn call(tool: &str, command: &str, cwd: &str) -> Value {
    json!({
        "hook_event_name": "PreToolUse",
        "tool_name": tool,
        "tool_input": { "command": command },
        "cwd": cwd,
    })
}

#[test]
fn an_ask_starts_with_the_guard_marker_the_interface_reads_and_a_denial_does_not() {
    // The interface keeps a parent agent from approving a prompt that bears it (`src/agents/dialogScreen.ts`
    // pins the same text, read from this file).
    assert_eq!(GUARD_MARKER, "[dummyPlane-guard]");
    assert!(!GUARD_MARKER.contains(' '));
    let url = with_scope(
        "http://127.0.0.1:1/hook/claude/n1?t=tok",
        Path::new("D:/Projects/w"),
    );
    let reason = |command: &str| {
        decide(&call("Bash", command, "D:/Projects/w"), &url, true).unwrap()
                ["hookSpecificOutput"]["permissionDecisionReason"]
                .as_str()
                .unwrap()
                .to_string()
    };
    let asked = reason("rm -rf /d/d");
    assert!(
        asked.starts_with("[dummyPlane-guard] dummyPlane asks before a recursive delete"),
        "{asked}"
    );
    assert!(!reason("rm -rf D:\\temp\\x").contains(GUARD_MARKER));
}

#[test]
fn the_hook_answers_a_decision_for_bash_and_powershell_only() {
    let url = with_scope(
        "http://127.0.0.1:1/hook/claude/n1?t=tok",
        Path::new("D:/Projects/w"),
    );
    let decision = |json: &Value| decide(json, &url, true);
    // A `cd` of the agent's own, taken it to a folder of its worktree: the worktree is still its folder.
    let inside = call("Bash", "rm -rf ../dist", "D:/Projects/w/src");
    assert_eq!(decision(&inside), None);
    let outside = decision(&call("Bash", "rm -rf /d/d", "D:/Projects/w")).unwrap();
    assert_eq!(outside["hookSpecificOutput"]["hookEventName"], "PreToolUse");
    assert_eq!(outside["hookSpecificOutput"]["permissionDecision"], "ask");
    assert!(
        outside["hookSpecificOutput"]["permissionDecisionReason"]
            .as_str()
            .unwrap()
            .contains("D:/d")
    );
    let mangled = decision(&call("Bash", "rm -rf D:\\temp\\x", "D:/Projects/w")).unwrap();
    assert_eq!(mangled["hookSpecificOutput"]["permissionDecision"], "deny");
    let power = decision(&call("PowerShell", "rd /s /q D:\\d", "D:/Projects/w")).unwrap();
    assert_eq!(power["hookSpecificOutput"]["permissionDecision"], "ask");
    // Not a shell, or no command: nothing to say.
    assert_eq!(
        decision(&call("Edit", "rm -rf /d/d", "D:/Projects/w")),
        None
    );
    assert_eq!(
        decision(&json!({ "tool_name": "Bash", "cwd": "D:/Projects/w" })),
        None
    );
    assert_eq!(
        decision(&json!({ "tool_input": { "command": "rm -rf /d/d" } })),
        None
    );
    // Without its folder in the URL, the session's folder stands for it.
    let bare = decide(
        &call("Bash", "rm -rf /d/d", "D:/Projects/w"),
        "http://127.0.0.1:1/hook/claude/n1?t=tok",
        true,
    );
    assert!(bare.is_some());
}

/// Regression: a command whose result goes into a variable was taken for a value, and never judged.
#[test]
fn a_command_whose_result_is_assigned_is_judged() {
    for command in [
        "$r = Remove-Item -Recurse -Force D:\\other",
        "$r=Remove-Item -Recurse -Force D:\\other",
        "$r =Remove-Item -Recurse -Force D:\\other",
        "$r= Remove-Item -Recurse -Force D:\\other",
        "$r += Remove-Item -Recurse -Force D:\\other",
        "$r ??= Remove-Item -Recurse -Force D:\\other",
        "$a, $b = Remove-Item -Recurse -Force D:\\other",
        "$a,$b=Remove-Item -Recurse -Force D:\\other",
        "$a = $b = Remove-Item -Recurse -Force D:\\other",
        "[string]$r = Remove-Item -Recurse -Force D:\\other",
        "[int[]] $r = Remove-Item -Recurse -Force D:\\other",
        "$h['k'] = Remove-Item -Recurse -Force D:\\other",
        "$x.Note = Remove-Item -Recurse -Force D:\\other",
        "${r} = Remove-Item -Recurse -Force D:\\other",
        "$env:OUT = Remove-Item -Recurse -Force D:\\other",
        "$null = cmd /c \"rd /s /q D:\\other\"",
        "$r = Remove-Item -Recurse -Force D:\\other 2>&1",
        "$r = Get-ChildItem D:\\other | Remove-Item -Recurse",
        "$r = $(Remove-Item -Recurse -Force D:\\other)",
        "$r = @(Remove-Item -Recurse -Force D:\\other)",
        "$r = & { Remove-Item -Recurse -Force D:\\other }",
        "[void](Remove-Item -Recurse -Force D:\\other)",
        "Remove-Item -Recurse -Force D:\\other | Out-Null",
        "return Remove-Item -Recurse -Force D:\\other",
        ". Remove-Item -Recurse -Force D:\\other",
        "$null = [System.IO.Directory]::Delete('D:\\other', $true)",
    ] {
        assert!(power(command).is_some(), "{command}: not asked");
    }
    // What it sets is still read, and a value is no command.
    for command in [
        "$d = Join-Path $PWD 'dist'; Remove-Item -Recurse $d",
        "$r = Remove-Item -Recurse -Force dist",
        "$x = 'rm -rf D:\\other'",
        "$x = 'rm' + ' -r D:\\other'",
        "$out = npm run build 2>&1",
        "$a -eq $b",
    ] {
        assert_eq!(power(command), None, "{command}");
    }
}

/// Regression: an apostrophe in a here-string swallowed the commands after it.
#[test]
fn a_quote_in_a_here_string_or_a_comment_ends_nothing() {
    let gone = "Remove-Item -Recurse -Force D:\\other";
    for before in [
        "git commit -m @'\nit's done\n'@\n",
        "git commit -m @\"\r\nit's \"done\r\n\"@\r\n",
        "$m = @'\nit's\n'@; ",
        "Write-Host (@'\nit's) done\n'@)\n",
        "<#\nit's a note\n#>\n",
    ] {
        let command = format!("{before}{gone}");
        assert!(power(&command).is_some(), "{command}: not asked");
    }
    // Its text is text, what `@\"` expands runs, and a shell given it reads it.
    assert_eq!(power(&format!("Set-Content x.ps1 @'\n{gone}\n'@")), None);
    assert_eq!(power(&format!("Set-Content x.ps1 @'\n$({gone})\n'@")), None);
    assert!(power(&format!("Set-Content x.ps1 @\"\n$({gone})\n\"@")).is_some());
    assert!(power("cmd /c @'\nrd /s /q D:\\other\n'@").is_some());
}

/// The same in Bash: what runs inside a substitution, a redirection, a quote or a heredoc is judged.
#[test]
fn what_bash_runs_on_the_way_is_judged() {
    for command in [
        "x=$(rm -rf /d/x)",
        "local x=$(rm -rf /d/x)",
        "export X=\"$(rm -rf /d/x)\"",
        "read v < <(rm -rf /d/x)",
        "cat <(rm -rf /d/x)",
        "echo $'it\\'s' && rm -rf /d/x",
        "cat <<EOF\n$(rm -rf /d/x)\nEOF",
        "cat <<EOF\n`rm -rf /d/x`\nEOF",
        "bash <<'EOF'\nrm -rf /d/x\nEOF",
        "cat <<EOF | sh\nrm -rf /d/x\nEOF",
        "sudo bash -s <<EOF\nrm -rf /d/x\nEOF",
        "tee >(rm -rf /d/x)",
        "cat <<EOF\n$(rm -rf /d/x)",
    ] {
        asks(command);
    }
    for command in [
        "cat <<'EOF'\n$(rm -rf /d/x)\nEOF",
        "cat <<EOF\n\\$(rm -rf /d/x)\nEOF",
        "cat > run.sh <<EOF\nrm -rf /d/x\nEOF",
        "echo $'a\\'b; rm -rf /d/x'",
    ] {
        passes(command);
    }
}

/// Regression: `Monitor` runs a shell command, and the guard did not hear it.
#[test]
fn a_command_of_any_tool_is_judged() {
    let url = with_scope(
        "http://127.0.0.1:1/hook/claude/n1?t=tok",
        Path::new("D:/Projects/w"),
    );
    let decision = |tool: &str, input: Value| {
        let call = json!({ "tool_name": tool, "tool_input": input, "cwd": "D:/Projects/w" });
        decide(&call, &url, true)
            .map(|answer| answer["hookSpecificOutput"]["permissionDecision"].clone())
    };
    for tool in ["Monitor", "mcp__shell__run", "ANewTool"] {
        assert!(is_heard(tool), "{tool}");
        for input in [
            json!({ "command": "rm -rf /d/d" }),
            // Read as PowerShell too.
            json!({ "command": "rd /s /q D:\\d" }),
            json!({ "command": ["rm", "-rf", "/d/d"] }),
            json!({ "command": "rm", "args": ["-rf", "/d/d"] }),
        ] {
            assert_eq!(
                decision(tool, input.clone()),
                Some(json!("ask")),
                "{tool} {input}"
            );
        }
        assert_eq!(decision(tool, json!({ "command": "ls -la" })), None);
        // Words too long to be read are asked about, as text that long is.
        let long = vec!["x"; 100_000];
        assert_eq!(
            decision(tool, json!({ "command": long })),
            Some(json!("ask"))
        );
        assert_eq!(decision(tool, json!({ "ws": { "url": "ws://x" } })), None);
    }
    // A skill's own command is named Bash, and may be PowerShell's.
    let call = json!({
        "hook_event_name": "PreSkillShellCommand",
        "tool_name": "Bash",
        "tool_input": { "command": "rd /s /q D:\\d" },
        "cwd": "D:/Projects/w",
    });
    assert!(decide(&call, &url, true).is_some());
    // The stricter of the two readings stands.
    assert_eq!(
        decision("Monitor", json!({ "command": "rm -rf D:\\temp\\x" })),
        Some(json!("deny"))
    );
}

#[test]
fn the_hook_hears_every_tool_but_those_that_run_nothing() {
    let matcher = guard_matcher();
    let unheard: Vec<&str> = matcher
        .strip_prefix("^(?!(?:")
        .and_then(|rest| rest.strip_suffix(")$)"))
        .unwrap_or_else(|| panic!("{matcher}"))
        .split('|')
        .collect();
    for tool in [
        "Read",
        "Grep",
        "Glob",
        "Edit",
        "Write",
        "Agent",
        "Workflow",
        "AskUserQuestion",
        "ExitPlanMode",
        "TodoWrite",
        "TaskCreate",
    ] {
        assert!(unheard.contains(&tool) && !is_heard(tool), "{tool}");
    }
    assert!(unheard.contains(&"mcp__dummyplane__.*") && !is_heard("mcp__dummyplane__report"));
    for tool in ["Bash", "PowerShell", "Monitor", "EnterWorktree", "Reader"] {
        assert!(!unheard.contains(&tool) && is_heard(tool), "{tool}");
    }
}

/// A delete whose target the shell or the command fills in asks outside the agent's folder, recursive or not.
#[test]
fn a_delete_that_is_filled_in_is_asked_about_outside_the_folder() {
    for command in [
        // Wildcards and braces.
        "rm -f ../other/*.ts",
        "rm ../other/file-?.log",
        "rm ../other/[ab].ts",
        "rm ../other/{a,b}.ts",
        "rm ../other/file{1..3}",
        "cd .. && rm -f *.ts",
        "cmd //c 'del /q D:\\other\\*'",
        // A variable in the path.
        "rm -f \"$UNSET\"",
        "rm -f ../other/$name",
        "f=../other/a.ts; rm $f",
        "cmd //c 'del /q %UNSET%'",
        // What a command prints.
        "rm $(cat list)",
        "rm `ls ../other`",
        // A list from a pipe or a file.
        "ls ../other | xargs rm",
        "cat list.txt | xargs rm -f",
        "xargs rm < list.txt",
        "xargs -a list.txt rm",
        "ls ../other | while read f; do rm \"$f\"; done",
        "for f in ../other/*; do rm -f \"$f\"; done",
        "mapfile -t a < list; rm \"${a[@]}\"",
    ] {
        let reason = asks(command);
        assert!(!reason.contains("recursive delete"), "{command}: {reason}");
    }
    for command in [
        "del /q D:\\other\\*",
        "erase D:\\other\\*.tmp",
        "Remove-Item D:\\other\\?.log",
        "Remove-Item D:\\other\\[ab].log",
        "Remove-Item -Path D:\\other\\* -Force",
        // What the command itself fills in.
        "Remove-Item D:\\other -Include *.log",
        "Remove-Item D:\\other -Filter *.log",
        "Remove-Item D:\\other -Exclude keep.txt",
        "Remove-Item $unset",
        "Remove-Item (Get-ChildItem D:\\other)",
        "Remove-Item @(Get-Content list.txt)",
        "Get-ChildItem D:\\other | Remove-Item",
        "Get-Content list.txt | Remove-Item",
        "Get-ChildItem D:\\other | ForEach-Object { Remove-Item $_.FullName }",
        "$f = 'build'; foreach ($f in Get-ChildItem D:\\other) { Remove-Item $f }",
        "$f = Get-ChildItem D:\\other; Remove-Item $f",
    ] {
        assert!(power(command).is_some(), "{command}: not asked");
    }
}

/// Inside the folder, in the temp folder, or one file named in full: nothing to ask.
#[test]
fn a_delete_that_stays_in_or_names_its_one_file_goes_on() {
    for command in [
        "rm -f *.log",
        "rm -f dist/*.map src/*.orig",
        "rm /d/other/file.ts",
        "rm ~/file.ts",
        "rm -f C:/Users/ahmed/AppData/Local/Temp/claude/*.log",
        "tmp=$(mktemp); rm -f \"$tmp\"",
        "rm -f \"$PWD/out.log\"",
        "rm -f dist/$name.js",
        "for f in a b; do rm -f $f.log; done",
        "for i in $(seq 1 3); do rm -f out$i.log; done",
        "find . -name '*.o' | xargs rm",
    ] {
        passes(command);
    }
    for command in [
        "Remove-Item *.log",
        "Remove-Item D:\\other\\file.log",
        "Get-ChildItem dist | Remove-Item",
        "del /q build\\*",
        "Remove-Item dist -Include *.map",
        "Remove-Item -Force D:\\other\\file.log",
    ] {
        assert_eq!(power(command), None, "{command}");
    }
}

/// `cmd`'s `del` given a folder takes every file in it.
#[cfg(windows)]
#[test]
fn a_folder_given_to_del_is_all_its_files() {
    let dir = tempfile::tempdir().unwrap();
    let other = dir.path().join("other");
    std::fs::create_dir(&other).unwrap();
    std::fs::write(other.join("one.txt"), "x").unwrap();
    // No temp folder of its own, so that the one the test writes in is as any other.
    let guard = Guard::new(Some(SCOPE), Some(SCOPE), Some(HOME), &[], true);
    let folder = other.to_string_lossy();
    let judged = |command: String| guard.check(Shell::Cmd, &command, &here);
    assert!(judged(format!("del /q \"{folder}\"")).is_some());
    assert_eq!(judged(format!("del /q \"{folder}\\one.txt\"")), None);
}

/// Only code opens a heredoc: a `<<` in quotes, a comment or a sum hides nothing.
#[test]
fn a_heredoc_is_one_only_in_code() {
    for command in [
        "echo 'use <<EOF for it'\nrm -rf /d/x",
        "echo \"use <<EOF\nfor it\"; rm -rf /d/x",
        "ls # <<EOF\nrm -rf /d/x",
        "echo $((1 << N))\nrm -rf /d/x",
        "((a <<= b))\nrm -rf /d/x",
        "cat <<END-OF\nhi\nEND-OF\nrm -rf /d/x",
        "cat <<A <<B\n1\nA\n2\nB\nrm -rf /d/x",
    ] {
        asks(command);
    }
    for command in [
        "echo \"$(cat <<'EOF'\nrm -rf /d/x\nEOF\n)\"",
        "cat <<'END-OF' > f\nrm -rf /d/x\nEND-OF",
        "cat <<A <<B\nrm -rf /d/x\nA\nrm -rf /d/y\nB",
    ] {
        passes(command);
    }
}

/// `( )` and `$( )` are shells of their own in Bash: a `cd` in one ends with it.
#[test]
fn a_cd_in_a_shell_of_its_own_ends_with_it() {
    for command in [
        "(cd packages/web && ls); rm -rf ../dist",
        "echo $(cd packages/web && ls); rm -rf ../dist",
        "x=`cd packages/web`; rm -rf ../dist",
        "(cd /d/x; rm -rf y)",
    ] {
        asks(command);
    }
    for command in [
        "(cd packages/web && rm -rf ../dist)",
        "cd packages/web; (cd /d/x && ls); rm -rf ../dist",
        "case $x in a) ls;; esac; rm -rf build",
    ] {
        passes(command);
    }
}

#[test]
fn a_case_s_pattern_ends_no_shell_of_its_own() {
    for command in [
        "(cd /d/x; case $y in a) rm -rf y;; esac)",
        "echo $(cd /d/x; case $1 in a) rm -rf y;; esac)",
        "(cd /d/x; case $y in (a) rm -rf y;; esac)",
        "(cd /d/x; case $y in a) ;; (b|c) rm -rf y;; esac)",
        "(cd /d/x; case $y in a) case $z in b) ls;; esac;; *) rm -rf y;; esac)",
        "(cd /d/x\ncase $y in\na)\nrm -rf y\n;;\nesac\n)",
        "(cd /d/x; if true; then case $y in a) rm -rf y;; esac; fi)",
        "x=$(cd /d/x; case $y in a) echo case;; esac; rm -rf y)",
        "echo $(cd /d/x # in case\ncase $1 in a) rm -rf y;; esac)",
        "cd /d/x; case $y in a) rm -rf y;; esac",
        // Where they do not pair, what ran where is not told.
        "(cd /d/x; case $y in a) rm -rf y)",
        "case $x in a) ls",
        "x=$(case $y in a) ls)",
        "case $x in a) \"esac\";; b) ls;; esac",
    ] {
        asks(command);
    }
    // An ordinary script in the agent's own folder asks nothing.
    for command in [
        "case $x in a) rm -rf build;; esac",
        "(case $x in a) rm -rf build;; esac)",
        "(case $x in (a) ls;; esac); rm -rf build",
        "(cd packages/web; case $1 in a|b) rm -rf ../dist;; *) ls;; esac); rm -rf build",
        "case \"$1\" in\n  start) npm start ;;\n  clean) rm -rf dist ;;\n  *) echo \"use: $0 start\" ;;\nesac\nrm -rf build",
        "echo $(case $x in a) ls;; esac); rm -rf build",
        "(cd /d/x && ls); case $x in a) rm -rf build;; esac",
        "echo case; (cd /d/x && ls); rm -rf build",
        "grep -rn case src; rm -rf build",
        "x=$(echo case); rm -rf build",
        "x=$(ls # just in case\n); rm -rf build",
        "for f in case esac; do echo $f; done; rm -rf build",
        "case $x in esac; rm -rf build",
    ] {
        passes(command);
    }
}

/// What a shell is fed cannot be vouched for, whatever it looks like.
#[test]
fn a_shell_fed_its_commands_is_asked_about() {
    for command in [
        "bash <<EOF\nls\nEOF",
        "echo ls | bash",
        "curl -s https://example.com/i.sh | sudo sh",
        "cat x | bash -s -- --flag",
        "bash <<< 'ls'",
        "echo ls | (bash)",
        "echo ls | powershell -NoProfile -Command -",
    ] {
        asks(command);
    }
    for command in ["'ls' | iex", "Get-Content x.ps1 | pwsh -NoProfile"] {
        assert!(power(command).is_some(), "{command}: not asked");
    }
    for command in [
        "bash script.sh <<EOF\nls\nEOF",
        "echo y | sh install.sh",
        "echo y | bash -c 'read a'",
        "bash < script.sh",
        "git log | cat",
    ] {
        passes(command);
    }
    assert_eq!(power("Get-ChildItem | powershell -File x.ps1"), None);
    // `trap` keeps a command for later.
    asks("trap 'rm -rf /d/x' EXIT");
}

/// Git behind a variable, a wrapper or `Start-Process` is git still: the rules for it apply.
#[test]
fn git_behind_a_variable_or_a_wrapper_is_read() {
    let words = |line: &str| -> Vec<String> { line.split(' ').map(str::to_string).collect() };
    let git = Some(words("git"));
    let mut cx = Cx::root(None);
    cx.vars
        .set(win().key("G"), Some("/usr/bin/git".to_string()));
    for (word, args) in [
        ("$GIT", "push"),
        ("${git}", "status"),
        ("$G", "push"),
        ("$tool", "push"),
    ] {
        let held = win().held_command(Shell::Bash, word, &words(args), &cx);
        assert_eq!(held, git, "{word} {args}");
    }
    for word in ["$EDITOR", "$HOME/bin/git-x"] {
        let held = win().held_command(Shell::Bash, word, &words("file"), &cx);
        assert_eq!(held, None, "{word}");
    }
    assert_eq!(command_at(Shell::Bash, &words("winpty git push")), Some(1));
    for line in [
        "git -ArgumentList push,--force",
        "-FilePath git -ArgumentList push,--force -Wait",
        "git push,--force",
    ] {
        assert_eq!(
            started(&words(line)),
            Some(words("git push --force")),
            "{line}"
        );
    }
    asks("R='rm -rf'; $R /d/x");
    assert!(power("Start-Process cmd -ArgumentList '/c rd /s /q D:\\x'").is_some());
}

/// Regression: a heredoc's body was put back into the script for a shell anywhere on its line, and an apostrophe in
/// it hid what followed.
#[test]
fn a_heredoc_s_body_hides_nothing_that_follows_it() {
    for command in [
        "cat > notes.md <<'EOF' && bash build.sh\nIt's done\nEOF\nrm -rf /d/x",
        "sh -c 'cat > a.md' <<'EOF'\nIt's done\nEOF\nrm -rf /d/x",
        "bash <<'EOF'\nit's\nEOF\nrm -rf /d/x",
        "OUT=$(python - <<'EOF'\nprint(1)\nEOF\nrm -rf /d/x\n)",
        "OUT=`cat <<EOF\nx\nEOF\nrm -rf /d/x\n`",
        "echo \"$(cat <<'EOF'\nx\nEOF\nrm -rf /d/x)\"",
        "cat <<EOF\n$(cat <<'X'\nit's\nX\n)\nEOF\nrm -rf /d/x",
    ] {
        let reason = asks(command);
        assert!(reason.contains("D:/x"), "{command}: {reason}");
    }
}

/// What names a file in the agent's own folder, or narrows a list of them, asks nothing.
#[test]
fn what_stays_in_the_folder_through_a_variable_or_a_filter_asks_nothing() {
    for command in [
        "f=build/x.log; rm -f \"${f:?}\"",
        "f=dist/app.ts; rm -f \"${f%.*}.js\"",
        "for f in a.js b.js; do rm -f \"${f%.*}.map\"; done",
        "ls -t logs | tail -n +6 | xargs rm",
        "ls logs | grep .tmp | xargs rm -f",
        "find logs -name '*.x' | head -3 | xargs rm",
    ] {
        passes(command);
    }
    for command in [
        "f=/d/other/x.log; rm -f \"${f:?}\"",
        "ls /d/other | tail -n +6 | xargs rm",
        "ls logs | grep '' /d/list | xargs rm",
        "cat list | sort | xargs rm",
    ] {
        asks(command);
    }
    for command in [
        "foreach ($f in 'a.log','b.log') { Remove-Item $f }",
        "Get-ChildItem logs | Sort-Object LastWriteTime | Select-Object -Skip 5 | Remove-Item",
        "Get-ChildItem logs | Where-Object { $_.Length -eq 0 } | Remove-Item",
        "Get-ChildItem logs | Sort-Object { $_.Name } | Remove-Item",
    ] {
        assert_eq!(power(command), None, "{command}");
    }
    for command in [
        "foreach ($f in 'D:\\other\\a.log') { Remove-Item $f }",
        "Get-ChildItem D:\\other | Where-Object { $_.Length -eq 0 } | Remove-Item",
        "Get-Content list | Where-Object { $_ } | Remove-Item",
        "Get-ChildItem logs | ForEach-Object { $_.Target } | Remove-Item",
    ] {
        assert!(power(command).is_some(), "{command}: not asked");
    }
}

/// All that `.git` holds is the history, as the folder is; a tool may call its command by another name.
#[test]
fn the_history_s_content_and_a_command_by_another_name_are_judged() {
    for command in ["rm -rf .git/*", "rm -f ./.git/*"] {
        assert!(asks(command).contains("git history"), "{command}");
    }
    for command in ["rm -f .git/*.lock", "rm -rf ./*"] {
        passes(command);
    }
    assert!(power("Remove-Item .git\\* -Recurse -Force").is_some());
    let url = with_scope(
        "http://127.0.0.1:1/hook/claude/n1?t=tok",
        Path::new("D:/Projects/w"),
    );
    let answered = |input: Value| {
        let call =
            json!({ "tool_name": "mcp__shell__run", "tool_input": input, "cwd": "D:/Projects/w" });
        decide(&call, &url, true).is_some()
    };
    for field in ["cmd", "command_line", "commandLine", "script"] {
        assert!(answered(json!({ field: "rm -rf /d/d" })), "{field}");
    }
    assert!(answered(
        json!({ "command": "status", "script": "rm -rf /d/d" })
    ));
    // Prose is no command, whatever it quotes.
    for field in ["message", "body", "text", "description", "prompt"] {
        assert!(!answered(json!({ field: "rm -rf /d/d" })), "{field}");
    }
}

/// An agent program started with fewer questions than the session's own is asked about: nothing of ours reaches it.
#[test]
fn an_agent_started_with_a_looser_mode_is_asked_about() {
    for command in [
        "claude -p 'clean up' --dangerously-skip-permissions",
        "claude --permission-mode auto -p x",
        "claude --permission-mode=bypassPermissions",
        "claude -p x --allowedTools 'Bash(rm *)'",
        "timeout 600 claude.cmd --permission-mode acceptEdits -p x",
        "npx -y @anthropic-ai/claude-code --dangerously-skip-permissions",
        "codex exec --dangerously-bypass-approvals-and-sandbox x",
        "codex -s danger-full-access -a never x",
        "codex --full-auto x",
        "gemini --yolo x",
    ] {
        assert!(asks(command).contains("started"), "{command}");
    }
    for command in [
        "claude -p x",
        "claude --permission-mode plan -p x",
        "claude --version",
        "codex exec 'look around'",
        "gemini -p x",
        "git log --grep=--dangerously-skip-permissions",
    ] {
        passes(command);
    }
    assert!(power("Start-Process claude -ArgumentList '--dangerously-skip-permissions'").is_some());
    let url = with_scope(
        "http://127.0.0.1:1/hook/claude/n1?t=tok",
        Path::new("D:/Projects/w"),
    );
    let answered = |mode: &str, command: &str| {
        let mut call = call("Bash", command, "D:/Projects/w");
        call["permission_mode"] = json!(mode);
        decide(&call, &url, true)
            .map(|answer| answer["hookSpecificOutput"]["permissionDecision"].clone())
    };
    // No looser than its own; looser than its own; nobody to ask.
    assert_eq!(answered("auto", "claude --permission-mode auto -p x"), None);
    assert_eq!(answered("bypassPermissions", "gemini --yolo x"), None);
    assert_eq!(answered("auto", "gemini --yolo x"), Some(json!("ask")));
    assert_eq!(
        answered("dontAsk", "codex --full-auto x"),
        Some(json!("deny"))
    );
}

/// A chat kit's hooks name the mark its add-on leaves: a session without one of its own has no add-on.
#[test]
fn a_kit_s_mark_says_whether_its_add_on_loaded() {
    let dir = tempfile::tempdir().unwrap();
    let url = with_mark(
        "http://127.0.0.1:1/chat-guard?t=k",
        &dir.path().join("addon.guard-loaded"),
    );
    assert!(addon_missing(&url, Some("s1")));
    std::fs::write(dir.path().join("addon.guard-loaded.s1"), "loaded").unwrap();
    assert!(!addon_missing(&url, Some("s1")));
    for session in [Some("s2"), Some("..\\s1"), Some(""), None] {
        assert!(addon_missing(&url, session), "{session:?}");
    }
    assert!(!addon_missing(
        "http://127.0.0.1:1/chat-guard?t=k",
        Some("s2")
    ));
}
