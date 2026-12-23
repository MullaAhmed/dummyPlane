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

type Checked = Result<(), (String, tree::Stop)>;

/// Under Full auto, every tree checked is clean.
fn full(command: &str) -> Judged {
    full_with(command, false, |_| Ok(()))
}

fn full_with(
    command: &str,
    chat: bool,
    check: impl FnOnce(&[(String, bool)]) -> Checked,
) -> Judged {
    pre_tool_use_full_auto_with(
        &body("Bash", command, "auto"),
        &url(),
        chat,
        true,
        check,
        |_| None,
    )
}

/// Under Full auto, a call of `tool`, with what the repository a push works in says (`remote`).
fn full_in(tool: &str, command: &str, remote: impl Fn(&str) -> Option<String>) -> Judged {
    pre_tool_use_full_auto_with(
        &body(tool, command, "auto"),
        &url(),
        false,
        true,
        |_| Ok(()),
        remote,
    )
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
    // In PowerShell, by cmd's `rd`, and in a chat; with a `cd` and an `echo` beside it.
    for command in [
        "cmd /c rd /s /q D:\\work\\example-project-old",
        "cd D:/work; cmd /c \"rd /s /q D:\\work\\example-project-old\"; echo done",
    ] {
        let said = pre_tool_use_full_auto_with(
            &body("PowerShell", command, "auto"),
            &url(),
            true,
            true,
            |_| Ok(()),
            |_| None,
        );
        assert!(matches!(said, Judged::Passed(_)), "{command}: {said:?}");
    }
    // Several targets: each whole, first, and counted.
    match full("rm -rf D:/a/old D:/b/old") {
        Judged::Passed(what) => assert!(
            what.starts_with("deleted 2 folders, D:/a/old, D:/b/old"),
            "{what}"
        ),
        other => panic!("{other:?}"),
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
        let reason = refused(full_with(command, true, |_| Ok(())));
        assert!(reason.contains("push"), "{reason}");
    }
    // A plain push goes, in a chat and in a terminal (NO_PUSH_ENV stops it where it must).
    for command in [
        "git push",
        "git push origin",
        "git push origin feat/x",
        "git push -u origin feat/x",
        "git status && git push",
    ] {
        assert_eq!(
            full_with(command, true, |_| Ok(())),
            Judged::Go,
            "{command}"
        );
        assert_eq!(
            full_with(command, false, |_| Ok(())),
            Judged::Go,
            "{command}"
        );
    }
}

#[test]
fn under_full_auto_a_push_goes_only_in_its_plain_form_in_chats_and_terminals() {
    for command in [
        "git push --force origin main",
        "git push -f",
        "git push --mirror",
        "git push origin +main",
        "git push origin main:other",
        "git -c alias.p='push --force' p",
        "git -calias.p=push p",
        "git config alias.p 'push -f'",
        "git config remote.origin.push '+refs/heads/*:refs/heads/*'",
        "git config remote.origin.mirror true",
        "git config --global url.x.pushInsteadOf y",
        "git p",
        "git send-pack --force origin main",
        "git tag -d v1",
        "gh api -X DELETE repos/o/r/git/refs/heads/main",
        "gh api repos/o/r/git/refs/heads/main -X PATCH -F force=true",
        "gh api --method=POST repos/o/r/issues",
        "bash -c 'git push -f'",
        "echo $(git push -f)",
    ] {
        for chat in [true, false] {
            refused(full_with(command, chat, |_| Ok(())));
        }
    }
    // What only reads, or works here, goes.
    for command in [
        "git status",
        "git log --oneline -5",
        "git config --get remote.origin.url",
        "git config user.name x",
        "gh api repos/o/r",
        "gh pr list",
    ] {
        assert_eq!(
            full_with(command, false, |_| Ok(())),
            Judged::Go,
            "{command}"
        );
    }
}

#[test]
fn a_tree_that_is_not_known_harmless_is_refused_with_the_way_forward() {
    let stop = |stop: tree::Stop| {
        move |_: &[(String, bool)]| -> Checked { Err(("D:/work/example-project-old".into(), stop)) }
    };
    let link = tree::Stop::LinkOut {
        link: "D:/work/example-project-old/node_modules/away".into(),
        to: "D:/work/other".into(),
    };
    let reason = refused(full_with(
        "rm -rf D:/work/example-project-old",
        false,
        stop(link),
    ));
    assert!(reason.contains("remove that link first"), "{reason}");
    let reason = refused(full_with(
        "rm -rf D:/work/example-project-old",
        false,
        stop(tree::Stop::Unfinished),
    ));
    assert!(reason.contains("delete it in parts"), "{reason}");
    let reason = refused(full_with(
        "rm -rf D:/work",
        false,
        stop(tree::Stop::Holds {
            folder: PROJECT.into(),
            kind: tree::Kind::Project,
        }),
    ));
    assert!(reason.contains("must stay"), "{reason}");
    assert!(reason.contains("a project dummyPlane knows"), "{reason}");
    assert!(reason.contains("ask the user"), "{reason}");
    // Every target is checked at once, the wildcard's as a whole folder.
    let seen = std::cell::RefCell::new(Vec::new());
    let said = full_with("rm -rf D:/a/old D:/b/old/*", false, |targets| {
        seen.borrow_mut().extend(targets.iter().cloned());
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

/// The parents of its own folder are refused: by the check, which finds it held (`full_auto::tree`), or before it.
#[test]
fn a_parent_of_its_own_folder_reaches_the_check() {
    for command in [
        "rm -rf ..",
        "rm -rf D:/work",
        "rm -rf D:/work/example-project/..",
        "rm -rf ../*",
        "cd .. && rm -rf example-project",
    ] {
        let seen = std::cell::RefCell::new(Vec::new());
        let said = full_with(command, false, |targets| {
            seen.borrow_mut().extend(targets.iter().cloned());
            Err(("x".into(), tree::Stop::Unfinished))
        });
        // Refused by the check, or before it (its own whole folder).
        refused(said);
    }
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
fn a_delete_outside_runs_alone() {
    for command in [
        "cmd /c mklink /J D:\\old\\x C:\\Users && rm -rf D:/old",
        "cmd /c mk^link /J D:\\old\\x C:\\Users; rm -rf D:/old",
        "ln -nsf ~ D:/old/x; rm -rf D:/old",
        "ln --symbolic ~ D:/old/x; rm -rf D:/old",
        "cp -as ~ D:/old/x; rm -rf D:/old",
        "python -c 'import os; os.symlink(1,2)'; rm -rf D:/old",
        "node -e \"fs.symlinkSync('a','b','junction')\" && rm -rf D:/old",
        "(sleep 2; mklink /J D:/old/x C:/Users) & rm -rf D:/old",
        "rm -rf D:/old > D:/log.txt",
        "rm -rf D:/old $(echo x)",
        "New-Item -ItemType Junction -Path D:/old/x -Target C:/Users; rm -rf D:/old",
        "cmd /c rd /s /q D:\\old",
        "cmd //c \"mklink /J D:\\old\\x C:\\Users & rd /s /q D:\\old\"",
    ] {
        // Refused: as not alone, or earlier for what cannot be read.
        refused(full(command));
    }
    assert!(refused(full("ln -nsf ~ D:/old/x; rm -rf D:/old")).contains("runs alone"));
    // Making a link inside its own folder alone is not the guard's.
    assert_eq!(full("ln -s src lib"), Judged::Go);
}

/// Under Full auto, a delete outside goes only with a tool that never goes through a link, and the agent is told the
/// form to use.
#[test]
fn a_delete_outside_goes_only_with_a_tool_that_never_follows_a_link() {
    // Git Bash's rm, cmd's rd, git's own.
    for (tool, command) in [
        ("Bash", "rm -rf D:/work/example-project-old"),
        (
            "Bash",
            "cmd //c \"rd /s /q D:\\\\work\\\\example-project-old\"",
        ),
        (
            "PowerShell",
            "cmd /c rd /s /q D:\\work\\example-project-old",
        ),
    ] {
        let said = full_in(tool, command, |_| None);
        assert!(matches!(said, Judged::Passed(_)), "{command}: {said:?}");
    }
    // PowerShell's Remove-Item and its aliases, cmd's del: refused, saying what to use.
    for (tool, command) in [
        (
            "PowerShell",
            "Remove-Item -Recurse -Force D:/work/example-project-old",
        ),
        ("PowerShell", "ri -r -fo D:/work/example-project-old"),
        ("PowerShell", "rm -r -fo D:/work/example-project-old"),
        ("PowerShell", "rd -r D:/work/example-project-old"),
        (
            "PowerShell",
            "cmd /c del /s /q D:\\work\\example-project-old",
        ),
        (
            "PowerShell",
            "cmd /c rd /s /q D:\\work\\example-project-old & del /s /q D:\\x",
        ),
    ] {
        let reason = refused(full_in(tool, command, |_| None));
        assert!(reason.contains("rm -rf <path>"), "{command}: {reason}");
        assert!(reason.contains("Instead"), "{command}: {reason}");
    }
}

/// Under Full auto, a push passes only plainly: no git variable, no command run by git, no gh but reading and
/// posting, and not where the repository's own config forces or mirrors.
#[test]
fn a_push_passes_only_plainly_and_where_the_repository_does_not_force_it() {
    for command in [
        "GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=remote.origin.mirror GIT_CONFIG_VALUE_0=true git push origin",
        "GIT_CONFIG_PARAMETERS=\"'remote.origin.mirror'='true'\" git push origin",
        "env GIT_CONFIG_COUNT=1 git push",
        "export GIT_DIR=../other/.git; git push",
        "GIT_SSH_COMMAND='sh -c x' git push origin main",
        "git config include.path ../push.cfg",
        "git config includeIf.gitdir:~/.path ../push.cfg",
        "git config --file .git/config include.path x",
        "git config core.hooksPath hooks",
        "git config -e",
        "git rebase -x 'git push --force origin main' HEAD~3",
        "git rebase --exec='git push --force' HEAD~3",
        "git submodule foreach 'git push --force'",
        "git bisect run sh -c 'git push --force'",
        "git difftool -x 'git push --force'",
        "git difftool --extcmd=x",
        "git fetch --upload-pack='git push --force' origin",
        "git clone -c remote.origin.mirror=true https://example.com/r.git",
        "git clone --template=../t https://example.com/r.git",
        "git filter-branch --tree-filter x",
        "git --exec-path=../bin push",
        "timeout 60 git push --force",
        "xargs git push --force",
        "gh alias set d 'api -X DELETE repos/o/r'",
        "gh d",
        "gh repo delete o/r --yes",
        "gh pr merge 1 --delete-branch",
        "gh release delete v1 --cleanup-tag",
        "gh extension install o/x",
    ] {
        let reason = refused(full_in("Bash", command, |_| None));
        assert!(reason.contains("Instead"), "{command}: {reason}");
    }
    // PowerShell's way of setting them.
    refused(full_in(
        "PowerShell",
        "$env:GIT_CONFIG_COUNT=1; git push origin",
        |_| None,
    ));
    // What reads and posts goes; a plain push too, where the repository's config is plain.
    for command in [
        "git push origin feat/x",
        "cd D:/work/example-project && git push -u origin feat/x",
        "git -C D:/work/example-project push",
        "gh pr create --title x --body y",
        "gh pr edit 1 --add-label x",
        "gh issue comment 3 --body ok",
        "gh pr review 2 --comment -b ok",
        "gh pr view 2",
        "gh api repos/o/r/pulls",
        "git cherry-pick -x abc",
        "git clean -fdx",
        "echo go through the list",
    ] {
        assert_eq!(full_in("Bash", command, |_| None), Judged::Go, "{command}");
    }
    // The repository a push works in is the one read: by the folder it runs in, `cd` and `-C`.
    let seen = std::cell::RefCell::new(Vec::new());
    let said = full_in("Bash", "cd ../other && git push origin main", |folder| {
        seen.borrow_mut().push(folder.to_string());
        None
    });
    assert_eq!(said, Judged::Go);
    assert_eq!(seen.borrow().as_slice(), ["D:/work/other"]);
    // A repository that forces or mirrors: refused, with what it says.
    let reason = refused(full_in("Bash", "git push origin main", |_| {
        full_auto_rules::pushes_by_config("remote.origin.mirror true\n")
    }));
    assert!(reason.contains("mirror"), "{reason}");
    for listed in [
        "remote.origin.push +refs/heads/*:refs/heads/*\n",
        "remote.origin.push :refs/heads/main\n",
        "remote.origin.mirror\n",
    ] {
        assert!(
            full_auto_rules::pushes_by_config(listed).is_some(),
            "{listed}"
        );
    }
    for listed in [
        "",
        "remote.origin.mirror false\n",
        "remote.origin.push refs/heads/main:refs/heads/main\n",
    ] {
        assert!(
            full_auto_rules::pushes_by_config(listed).is_none(),
            "{listed}"
        );
    }
    // A push whose folder the command does not tell.
    let reason = refused(full_in("Bash", "cd \"$X\" && git push", |_| None));
    assert!(reason.contains("folder"), "{reason}");
}

/// The repository's own config, read by git at hook time: a remote set to mirror in it is refused, a plain one goes.
#[test]
fn the_repository_s_own_config_is_read_before_a_push() {
    let base = std::env::temp_dir().join(format!("fa-push-{}", std::process::id()));
    let plain = base.join("plain");
    let mirror = base.join("mirror");
    for folder in [&plain, &mirror] {
        std::fs::create_dir_all(folder).unwrap();
        let ran = std::process::Command::new("git")
            .args(["init", "-q"])
            .current_dir(folder)
            .status();
        if !ran.is_ok_and(|status| status.success()) {
            let _ = std::fs::remove_dir_all(&base);
            return;
        }
    }
    let config = |folder: &Path, key: &str, value: &str| {
        std::process::Command::new("git")
            .args(["config", key, value])
            .current_dir(folder)
            .status()
            .unwrap();
    };
    config(&plain, "remote.origin.url", "https://example.com/r.git");
    config(&mirror, "remote.origin.url", "https://example.com/r.git");
    config(&mirror, "remote.origin.mirror", "true");
    let text = |path: &Path| path.to_string_lossy().replace('\\', "/");
    assert_eq!(full_auto_rules::repository_pushes(&text(&plain)), None);
    assert!(
        full_auto_rules::repository_pushes(&text(&mirror))
            .is_some_and(|why| why.contains("mirror"))
    );
    // A folder git cannot read: refused.
    assert!(full_auto_rules::repository_pushes(&text(&base.join("none"))).is_some());
    let _ = std::fs::remove_dir_all(&base);
}

/// `/tmp/..` in Git Bash is Git's own root, not the folder above the temp folder: no target of the temp folder's.
#[test]
fn git_bash_s_tmp_with_dots_is_no_place_of_the_temp_folder() {
    let seen = std::cell::RefCell::new(Vec::new());
    let _ = full_with("rm -rf /tmp/..", false, |targets| {
        seen.borrow_mut().extend(targets.iter().cloned());
        Ok(())
    });
    let temp = std::env::temp_dir().to_string_lossy().replace('\\', "/");
    let above = temp
        .trim_end_matches('/')
        .rsplit_once('/')
        .map(|(above, _)| above.to_string());
    for (path, _) in seen.borrow().iter() {
        assert_ne!(Some(path.clone()), above, "{path}");
    }
}
