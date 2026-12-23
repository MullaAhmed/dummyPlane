//! The delete guard where Full auto applies (`pre_tool_use_full_auto`), beside what it says where it does not.

use super::*;

const PROJECT: &str = "D:/work/example-project";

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

/// Under Full auto, every tree checked is clean.
fn full(command: &str) -> Judged {
    full_with(command, false, |_, _| Ok(()))
}

fn full_with(
    command: &str,
    chat: bool,
    check: impl Fn(&Path, bool) -> Result<(), tree::Stop>,
) -> Judged {
    pre_tool_use_full_auto_with(&body("Bash", command, "auto"), &url(), chat, true, check)
}

/// Today's answer, for the same call.
fn today(command: &str, chat: bool) -> Option<String> {
    let json = body("Bash", command, "auto");
    decide_for(&json, &url(), chat, true).and_then(|said| {
        said["hookSpecificOutput"]["permissionDecision"]
            .as_str()
            .map(str::to_string)
    })
}

#[track_caller]
fn refused(judged: Judged) -> String {
    match judged {
        Judged::Decide(said) => {
            assert_eq!(
                said["hookSpecificOutput"]["permissionDecision"], "deny",
                "{said}"
            );
            said["hookSpecificOutput"]["permissionDecisionReason"]
                .as_str()
                .unwrap()
                .to_string()
        }
        other => panic!("not refused: {other:?}"),
    }
}

fn home() -> String {
    std::env::var("USERPROFILE")
        .or_else(|_| std::env::var("HOME"))
        .unwrap()
        .replace('\\', "/")
}

#[test]
fn a_recursive_delete_outside_the_folder_goes_on_and_is_written_down_where_today_it_asks() {
    let command = "rm -rf D:/work/example-project-old";
    assert_eq!(today(command, false).as_deref(), Some("ask"));
    match full(command) {
        Judged::Passed(what) => {
            assert!(what.contains("D:/work/example-project-old"), "{what}");
            assert!(what.contains(command), "{what}");
        }
        other => panic!("{other:?}"),
    }
    // PowerShell's and cmd's forms too, and a chat's.
    for command in [
        "Remove-Item -Recurse -Force D:/work/example-project-old",
        "cmd /c rd /s /q D:\\work\\example-project-old",
    ] {
        let said = pre_tool_use_full_auto_with(
            &body("PowerShell", command, "auto"),
            &url(),
            true,
            true,
            |_, _| Ok(()),
        );
        assert!(matches!(said, Judged::Passed(_)), "{command}: {said:?}");
    }
    // What goes on today goes on the same, unwritten.
    assert_eq!(full("rm -rf dist"), Judged::Go);
    assert_eq!(full("echo hello"), Judged::Go);
}

#[test]
fn the_root_of_a_drive_the_home_folder_and_a_drive_relative_path_stay_refused_with_the_reason() {
    for command in ["rm -rf D:/", "rm -rf /d/", "rm -rf C:\\\\"] {
        let reason = refused(full(command));
        assert!(
            reason.contains("the root of a drive"),
            "{command}: {reason}"
        );
    }
    let home = home();
    for command in [
        format!("rm -rf {home}"),
        "rm -rf ~".to_string(),
        "rm -rf \"$HOME\"".to_string(),
        format!("rm -rf {home}/.."),
    ] {
        let reason = refused(full(&command));
        assert!(reason.contains("home folder"), "{command}: {reason}");
    }
    // `D:\temp\x` unquoted reaches rm as `D:tempx`.
    let reason = refused(full("rm -rf D:\\temp\\x"));
    assert!(reason.contains("forward slashes"), "{reason}");
}

#[test]
fn what_cannot_be_checked_is_refused_where_today_it_asks() {
    for command in [
        // A target known only when it runs.
        "rm -rf $TARGET",
        "rm -rf \"$(cat list.txt)\"",
        "rm -rf ./$x",
        // A shell fed its commands.
        "bash <<'EOF'\nrm -rf D:/x\nEOF",
        // An agent started with fewer questions.
        "claude --dangerously-skip-permissions -p hi",
        // Its own whole folder, and its history.
        "rm -rf D:/work/example-project",
        "rm -rf D:/work/example-project/.git",
    ] {
        assert_eq!(today(command, false).as_deref(), Some("ask"), "{command}");
        refused(full(command));
    }
    // Too long to be read.
    let long = format!("rm -rf D:/x {}", "a ".repeat(WORK_LIMIT));
    refused(full(&long));
}

#[test]
fn a_chats_force_push_and_remote_delete_stay_refused() {
    for command in [
        "git push --force origin main",
        "git push origin --delete old",
        "git push origin :old",
    ] {
        assert_eq!(today(command, true).as_deref(), Some("ask"), "{command}");
        let reason = refused(full_with(command, true, |_, _| Ok(())));
        assert!(reason.contains("push"), "{reason}");
    }
    // An ordinary push is not the guard's (NO_PUSH_ENV stops it where it must).
    assert_eq!(
        full_with("git push origin feat/x", true, |_, _| Ok(())),
        Judged::Go
    );
}

#[test]
fn a_tree_with_a_link_out_of_it_is_refused_with_the_way_forward() {
    let link_out = |_: &Path, _: bool| {
        Err(tree::Stop::LinkOut {
            link: "D:/work/example-project-old/node_modules/away".into(),
            to: "D:/work/other".into(),
        })
    };
    let reason = refused(full_with(
        "rm -rf D:/work/example-project-old",
        false,
        link_out,
    ));
    assert!(reason.contains("remove that link first"), "{reason}");
    let reason = refused(full_with(
        "rm -rf D:/work/example-project-old",
        false,
        |_, _| Err(tree::Stop::Unfinished),
    ));
    assert!(reason.contains("delete it in parts"), "{reason}");
    // Every target is checked, the wildcard's as a whole folder.
    let seen = std::cell::RefCell::new(Vec::new());
    let said = full_with("rm -rf D:/a/old D:/b/old/*", false, |path, glob| {
        seen.borrow_mut()
            .push((path.to_string_lossy().to_string(), glob));
        Ok(())
    });
    assert!(matches!(said, Judged::Passed(_)), "{said:?}");
    let seen = seen.into_inner();
    assert!(seen.contains(&("D:/a/old".to_string(), false)), "{seen:?}");
    assert!(
        seen.iter()
            .any(|(path, glob)| *glob && path.starts_with("D:/b/old")),
        "{seen:?}"
    );
}

#[test]
fn off_nothing_changes() {
    // The answers outside Full auto are the guard's own, whatever this module adds.
    let json = body("Bash", "rm -rf D:/work/example-project-old", "auto");
    let said = pre_tool_use(&json, &url()).unwrap();
    assert_eq!(said["hookSpecificOutput"]["permissionDecision"], "ask");
    let json = body("Bash", "rm -rf D:/work/example-project-old", "dontAsk");
    let said = pre_tool_use(&json, &url()).unwrap();
    assert_eq!(said["hookSpecificOutput"]["permissionDecision"], "deny");
}

#[test]
fn a_command_that_makes_a_link_and_deletes_outside_is_refused() {
    for command in [
        "cmd /c mklink /J D:\\old\\x C:\\Users && rm -rf D:/old",
        "ln -s ~ D:/old/x; rm -rf D:/old",
        "New-Item -ItemType Junction -Path D:/old/x -Target C:/Users; rm -rf D:/old",
    ] {
        let reason = refused(full(command));
        assert!(reason.contains("separate commands"), "{command}: {reason}");
    }
    // Making a link inside its own folder alone is not the guard's.
    assert_eq!(full("ln -s src lib"), Judged::Go);
}
