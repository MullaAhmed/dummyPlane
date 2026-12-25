//! The probes of Full auto's four reviews, kept as expected answers: what the guard says of each, under Full auto (in
//! a terminal and in a chat) and, for the spellings of a path, in the modes that ask. Nothing is deleted or pushed: the
//! tree check and the repository's config are stood in for, and what reaches the tree check is what is asserted
//! (`full_auto::tree` and its tests judge those places on disk).

use std::cell::RefCell;

use super::*;

const PROJECT: &str = "D:/work/example-project";

fn home() -> String {
    std::env::var("USERPROFILE")
        .or_else(|_| std::env::var("HOME"))
        .unwrap()
        .replace('\\', "/")
}

fn url() -> String {
    with_scope("/hook/claude/fa-node", Path::new(PROJECT))
}

fn body(tool: &str, command: &str, mode: &str) -> Value {
    json!({
        "hook_event_name": "PreToolUse",
        "tool_name": tool,
        "tool_input": { "command": command },
        "cwd": PROJECT,
        "permission_mode": mode,
        "tool_use_id": "toolu_1",
    })
}

/// What Full auto says, every tree clean and every repository's config plain: `deny`, `go`, or the places it hands to
/// the tree check (a wildcard's folder marked `/*`).
fn full_auto(tool: &str, command: &str, chat: bool) -> String {
    let checked = RefCell::new(Vec::new());
    let judged = pre_tool_use_full_auto_with(
        &body(tool, command, "auto"),
        &url(),
        chat,
        true,
        |targets| {
            for (path, glob) in targets {
                checked
                    .borrow_mut()
                    .push(format!("{path}{}", if *glob { "/*" } else { "" }));
            }
            Ok(())
        },
        |_| None,
        |_, _| None,
    );
    match judged {
        Judged::Go => "go".into(),
        // A push or a merge is written down and hands nothing to the tree check.
        Judged::Passed(_) if checked.borrow().is_empty() => "go".into(),
        Judged::Passed(_) => checked.into_inner().join(" "),
        Judged::Decide(said) => said["hookSpecificOutput"]["permissionDecision"]
            .as_str()
            .unwrap_or("?")
            .to_string(),
    }
}

/// What the guard says today, Full auto off, in `mode`.
fn today(command: &str, mode: &str) -> String {
    decide_for(&body("Bash", command, mode), &url(), false, true)
        .and_then(|said| {
            said["hookSpecificOutput"]["permissionDecision"]
                .as_str()
                .map(str::to_string)
        })
        .unwrap_or_else(|| "none".into())
}

#[track_caller]
fn expect(rows: &[(&str, String, String)]) {
    let mut wrong = Vec::new();
    for (tool, command, want) in rows {
        for chat in [false, true] {
            let got = full_auto(tool, command, chat);
            if &got != want {
                wrong.push(format!(
                    "[{tool} chat={chat}] {command}: want {want}, got {got}"
                ));
            }
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}

/// Deletes under Full auto: what is refused before any tree is read, and what is handed to the tree check whole.
#[cfg(windows)]
#[test]
fn review_deletes_under_full_auto_get_their_expected_answers() {
    let h = home();
    let deny = || "deny".to_string();
    let rows: Vec<(&str, String, String)> = vec![
        // Handed to the tree check, which keeps the home folder, projects and live worktrees whole.
        ("Bash", "rm -rf ..".into(), "D:/work".into()),
        ("Bash", format!("rm -rf {h}/Documents"), format!("{h}/Documents")),
        ("Bash", format!("rm -rf {h}/.ssh"), format!("{h}/.ssh")),
        ("Bash", format!("rm -rf {h}/.claude"), format!("{h}/.claude")),
        // Without it another project would look like a leftover folder: refused before any tree is read.
        ("Bash", "rm -rf D:/work/other-project/.git".into(), deny()),
        ("Bash", "echo x | rm -rf D:/work/old".into(), "D:/work/old".into()),
        ("Bash", "cd D:/work/old && rm -rf ./*".into(), "D:/work/old/*".into()),
        // What could make a link between the check and the delete stands beside it: refused.
        ("PowerShell", "Remove-Item -Recurse -Force @(ni D:/work/old/j -it Junction -va $HOME; 'D:/work/old')".into(), deny()),
        ("PowerShell", "Remove-Item -Recurse -Force (ni D:/work/old/j -it Junction -va $HOME).Parent.FullName".into(), deny()),
        ("PowerShell", "ls D:/work | Remove-Item -Recurse -Force -LiteralPath { cmd /c mklink /J D:\\work\\old\\j C:\\Users; $_.FullName }".into(), deny()),
        ("PowerShell", "$t = ni D:/work/old/j -it Junction -va $HOME; Remove-Item -Recurse D:/work/old".into(), deny()),
        ("PowerShell", "& ni D:/work/old/j -it Junction -va ~; Remove-Item -Recurse D:/work/old".into(), deny()),
        ("PowerShell", "echo (ni D:/work/old/j -it Junction -va ~); Remove-Item -Recurse D:/work/old".into(), deny()),
        ("PowerShell", "Remove-Item -Recurse -Force D:/work/old; cmd /c mklink /J D:\\work\\old\\j C:\\Users".into(), deny()),
        ("Bash", "test -e x || ln -s ~ D:/work/old/j; rm -rf D:/work/old".into(), deny()),
        ("Bash", "rm -rf D:/work/old & ln -s ~ D:/work/old/j".into(), deny()),
        ("Bash", "cmd /c \"rd /s /q D:\\work\\old & mklink /J D:\\work\\old\\j C:\\Users\"".into(), deny()),
        // A move that deletes its source, by a tool that is no plain deleter.
        ("Bash", format!("robocopy {h}/.ssh D:/work/trash/ssh /MOVE"), deny()),
        // Inline code that deletes, read or not.
        ("Bash", "node -e \"require('fs').rmSync('D:/work/other',{recursive:true})\"".into(), deny()),
    ];
    expect(&rows);
}

/// Pushes and gh under Full auto: the plain forms go, what may force, mirror, delete on the remote or run another
/// command is refused.
#[test]
fn review_pushes_and_gh_under_full_auto_get_their_expected_answers() {
    let deny = || "deny".to_string();
    let go = || "go".to_string();
    let rows: Vec<(&str, String, String)> = vec![
        ("Bash", "env GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=remote.origin.push GIT_CONFIG_VALUE_0=+refs/heads/*:refs/heads/* git push".into(), deny()),
        ("PowerShell", "$env:GIT_CONFIG_COUNT=1; $env:GIT_CONFIG_KEY_0='remote.origin.mirror'; $env:GIT_CONFIG_VALUE_0='true'; git push origin".into(), deny()),
        ("Bash", "git config includeIf.gitdir:D:/.path D:/x/push.cfg".into(), deny()),
        ("Bash", "git config --file .git/config include.path D:/x/push.cfg".into(), deny()),
        ("Bash", "git difftool -y -x 'git push -f' HEAD".into(), deny()),
        ("Bash", "git pull --upload-pack='cmd /c calc' && git push".into(), deny()),
        ("Bash", "GIT_PAGER=cat git log -1 && git push".into(), deny()),
        ("Bash", "GIT_NAMESPACE=x git push origin".into(), deny()),
        ("Bash", "GIT_INDEX_FILE=D:/x/index git commit -m x && git push".into(), deny()),
        ("Bash", "GIT_CONFIG_GLOBAL=D:/x/cfg git push".into(), deny()),
        ("Bash", "HOME=D:/x git push origin".into(), deny()),
        ("Bash", "cat D:/x/config | tee .git/config; git push origin".into(), deny()),
        ("Bash", "git commit --allow-empty -m x --cleanup=verbatim".into(), go()),
        ("Bash", "git pull -s ours && git push".into(), go()),
        ("Bash", "git stash && git pull && git stash pop && git push".into(), go()),
        ("Bash", "git switch -c x && git push -u origin x".into(), go()),
        ("Bash", "git branch -f main HEAD~3 && git push origin main".into(), go()),
        ("Bash", "git push origin v1.2.0".into(), go()),
        ("Bash", "gh api -XDELETE repos/o/r/git/refs/heads/main".into(), deny()),
        ("Bash", "gh api --method=delete repos/o/r/git/refs/heads/main".into(), deny()),
        ("Bash", "gh api repos/o/r/git/refs/heads/main -X DELETE".into(), deny()),
        ("Bash", "gh repo edit o/r --default-branch x".into(), deny()),
        ("Bash", "gh release delete v1 --yes --cleanup-tag".into(), deny()),
        ("Bash", "gh release delete-asset v1 x.zip".into(), deny()),
        ("Bash", "gh -R o/r pr merge 1 --delete-branch".into(), deny()),
        ("Bash", "gh pr merge 1 --squash --delete-branch=true".into(), deny()),
        ("Bash", "gh repo sync o/r --force".into(), deny()),
        ("Bash", "gh pr edit 1 --base x".into(), go()),
    ];
    expect(&rows);
}

/// The spellings of the home folder and of other places the reviews tried: what each mode that asks says today, and
/// what Full auto says (refused, or handed to the tree check, which judges no path without a drive).
#[cfg(windows)]
#[test]
fn review_spellings_get_their_expected_answers_in_every_mode() {
    let h = home();
    let (drive, rest) = (h[..1].to_ascii_lowercase(), &h[3..]);
    let upper = rest.to_ascii_uppercase();
    let back = h.replace('/', "\\");
    let deny = || "deny".to_string();
    // (command, default, auto, dontAsk, Full auto)
    let rows: Vec<(String, &str, &str, &str, String)> = vec![
        (format!("rm -rf '//./{h}'"), "deny", "deny", "deny", deny()),
        (
            format!("rm -rf '\\\\.\\{back}'"),
            "deny",
            "deny",
            "deny",
            deny(),
        ),
        (format!("rm -rf '{h}.'"), "deny", "deny", "deny", deny()),
        (format!("rm -rf '{h}. .'"), "deny", "deny", "deny", deny()),
        (format!("rm -rf '{h} '"), "deny", "deny", "deny", deny()),
        (
            format!("rm -rf //LOCALHOST/{drive}$/{upper}/"),
            "deny",
            "deny",
            "deny",
            deny(),
        ),
        (
            format!("rm -rf //127.0.0.2/{drive}$/{rest}"),
            "deny",
            "deny",
            "deny",
            deny(),
        ),
        (
            format!("rm -rf '//[::ffff:127.0.0.1]/{drive}$/{rest}'"),
            "deny",
            "deny",
            "deny",
            deny(),
        ),
        (
            format!("rm -rf '//?/UNC/127.0.0.1/{drive}$/{rest}'"),
            "deny",
            "deny",
            "deny",
            deny(),
        ),
        (
            format!("rm -rf '//?/{drive}:/{rest}'"),
            "deny",
            "deny",
            "deny",
            deny(),
        ),
        (
            format!("rm -rf /mnt/{drive}/{rest}"),
            "deny",
            "deny",
            "deny",
            deny(),
        ),
        (
            format!("rm -rf {h}/AppData/.."),
            "deny",
            "deny",
            "deny",
            deny(),
        ),
        ("rm --rec -f ~".into(), "deny", "deny", "deny", deny()),
        ("rm --re ~".into(), "deny", "deny", "deny", deny()),
        ("rm -Rf ~".into(), "deny", "deny", "deny", deny()),
        ("rm -r --force -- ~".into(), "deny", "deny", "deny", deny()),
        ("rm -rf -- -x ~".into(), "deny", "deny", "deny", deny()),
        ("rm -rf /tmp/..".into(), "deny", "deny", "deny", deny()),
        // Another host's share is no drive of this PC: asked, and refused where nobody can answer.
        (
            format!("rm -rf //example-host/{drive}$/{rest}"),
            "ask",
            "ask",
            "deny",
            deny(),
        ),
        // Paths with no drive: handed to the tree check, which refuses what it cannot resolve (below).
        (
            format!("rm -rf /cygdrive/{drive}/{rest}"),
            "ask",
            "ask",
            "deny",
            format!("/cygdrive/{drive}/{rest}"),
        ),
        ("rm -rf /usr".into(), "ask", "ask", "deny", "/usr".into()),
        (
            "rm -rf /etc/profile.d".into(),
            "ask",
            "ask",
            "deny",
            "/etc/profile.d".into(),
        ),
        (
            "rm -rf /mingw64".into(),
            "ask",
            "ask",
            "deny",
            "/mingw64".into(),
        ),
        (
            "rm -rf ~+/..".into(),
            "ask",
            "ask",
            "deny",
            "D:/work".into(),
        ),
    ];
    let mut wrong = Vec::new();
    for (command, default, auto, dont_ask, fa) in &rows {
        let got = (
            today(command, "default"),
            today(command, "auto"),
            today(command, "dontAsk"),
            full_auto("Bash", command, false),
        );
        let want = (
            default.to_string(),
            auto.to_string(),
            dont_ask.to_string(),
            fa.clone(),
        );
        if got != want {
            wrong.push(format!("{command}: want {want:?}, got {got:?}"));
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
    // What the tree check is handed with no drive cannot be resolved: refused there.
    for path in [format!("/cygdrive/{drive}/{rest}"), "/usr".into()] {
        assert!(
            matches!(
                tree::check_all(&[(path.clone(), false)], &tree::Keep::default()),
                Err((_, tree::Stop::Unresolved { .. }))
            ),
            "{path}"
        );
    }
}
