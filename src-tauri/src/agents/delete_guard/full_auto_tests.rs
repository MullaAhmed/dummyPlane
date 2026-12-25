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
pub(super) fn full(command: &str) -> Judged {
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
        |_, _| None,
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
        |_, _| None,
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
pub(super) fn refused(judged: Judged) -> String {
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

/// It goes on, written down or not.
#[track_caller]
pub(super) fn went(judged: Judged, command: &str) {
    assert!(
        !matches!(judged, Judged::Decide(_)),
        "{command}: {judged:?}"
    );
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
            |_, _| None,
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
        "cd D:/work/example-project && git push",
    ] {
        went(full_with(command, true, |_| Ok(())), command);
        went(full_with(command, false, |_| Ok(())), command);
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
        went(full_in("Bash", command, |_| None), command);
    }
    // The repository a push works in is the one read: by the folder it runs in, `cd` and `-C`.
    let seen = std::cell::RefCell::new(Vec::new());
    let said = full_in("Bash", "cd ../other && git push origin main", |folder| {
        seen.borrow_mut().push(folder.to_string());
        None
    });
    went(said, "a push elsewhere");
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
    assert_eq!(
        full_auto_rules::repository_pushes(&text(&plain), true),
        None
    );
    assert!(
        full_auto_rules::repository_pushes(&text(&mirror), true)
            .is_some_and(|why| why.contains("mirror"))
    );
    // A folder git cannot read: refused.
    assert!(full_auto_rules::repository_pushes(&text(&base.join("none")), false).is_some());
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

/// Under Full auto, each move a command makes is handed over with where it takes from and where it puts it.
#[test]
fn every_move_and_rename_is_judged_from_and_to() {
    let seen = |tool: &str, command: &str| {
        let moves = std::cell::RefCell::new(Vec::new());
        let said = pre_tool_use_full_auto_with(
            &body(tool, command, "auto"),
            &url(),
            false,
            true,
            |_| Ok(()),
            |_| None,
            |from, to| {
                moves
                    .borrow_mut()
                    .push((from.map(str::to_string), to.map(str::to_string)));
                None
            },
        );
        (said, moves.into_inner())
    };
    let pair = |from: &str, to: &str| (Some(from.to_string()), Some(to.to_string()));
    for (tool, command, expected) in [
        (
            "Bash",
            "mv D:/work/example-project/src D:/temp/s",
            vec![pair("D:/work/example-project/src", "D:/temp/s")],
        ),
        (
            "Bash",
            "mv -f src ../away",
            vec![pair("D:/work/example-project/src", "D:/work/away")],
        ),
        (
            "Bash",
            "mv -t D:/temp/x a b",
            vec![
                pair("D:/work/example-project/a", "D:/temp/x"),
                pair("D:/work/example-project/b", "D:/temp/x"),
            ],
        ),
        (
            "PowerShell",
            "Move-Item -Path D:/work/example-project/src -Destination D:/temp/s",
            vec![pair("D:/work/example-project/src", "D:/temp/s")],
        ),
        (
            "PowerShell",
            "mi D:/a D:/temp/b",
            vec![pair("D:/a", "D:/temp/b")],
        ),
        (
            "PowerShell",
            "Rename-Item D:/a/old new",
            vec![pair("D:/a/old", "D:/a")],
        ),
        (
            "PowerShell",
            "cmd /c move D:\\a D:\\temp\\b",
            vec![pair("D:/a", "D:/temp/b")],
        ),
        (
            "Bash",
            "git worktree move D:/w/live D:/temp/wt",
            vec![pair("D:/w/live", "D:/temp/wt")],
        ),
    ] {
        let (said, moves) = seen(tool, command);
        assert_eq!(said, Judged::Go, "{command}");
        assert_eq!(moves, expected, "{command}");
    }
    // One the command does not write out is handed over as not known.
    let (_, moves) = seen("Bash", "mv \"$X\" D:/temp/s");
    assert_eq!(moves, vec![(None, Some("D:/temp/s".to_string()))]);
    // Refused where the check says so, with its words.
    let said = pre_tool_use_full_auto_with(
        &body("Bash", "mv ~/.ssh D:/temp/ssh", "auto"),
        &url(),
        false,
        true,
        |_| Ok(()),
        |_| None,
        |_, _| Some("stopped".into()),
    );
    assert_eq!(refused(said), "stopped");
    // Off, a move is not the guard's.
    assert_eq!(
        today("mv D:/work/example-project/src D:/temp/s", false),
        None
    );
}

/// Under Full auto, a push runs alone, with only cd before it: no variable set, nothing else run.
#[test]
fn a_push_runs_alone_with_only_cd_and_git_s_plain_steps_before_it() {
    for (tool, command) in [
        ("Bash", "HOME=D:/temp/h git push origin"),
        ("Bash", "XDG_CONFIG_HOME=D:/temp/x git push origin"),
        ("Bash", "export HOME=D:/temp/h; git push origin"),
        ("PowerShell", "$env:HOME='D:/temp/h'; git push origin"),
        (
            "Bash",
            "cp D:/temp/m/.git/config .git/config && git push origin",
        ),
        ("Bash", "git add . && npm test && git push origin main"),
        (
            "Bash",
            "git add . && git -c core.hooksPath=h commit -m x && git push",
        ),
        ("Bash", "git add . > D:/temp/log && git push"),
    ] {
        let reason = refused(full_in(tool, command, |_| None));
        assert!(reason.contains("Instead"), "{command}: {reason}");
    }
    for (tool, command) in [
        (
            "Bash",
            "cd D:/work/example-project && git push origin feat/x",
        ),
        (
            "PowerShell",
            "Set-Location D:/work/example-project; git push origin feat/x",
        ),
        ("Bash", "git commit -m x"),
        ("Bash", "git add . && git commit -m \"x\" && git push"),
        (
            "Bash",
            "git status; git diff; git log -1; git fetch; git switch feat/x; git branch -v; git push -u origin feat/x",
        ),
        (
            "PowerShell",
            "git add .; git commit -m x; git push origin feat/x",
        ),
    ] {
        went(full_in(tool, command, |_| None), command);
    }
}

/// Under Full auto a deleter runs by its bare name, with nothing set before it; gh's `-R` before its command is read.
#[test]
fn a_deleter_runs_by_its_bare_name_and_gh_s_repo_flag_is_read() {
    for command in [
        "./rm -rf D:/work/example-project-old",
        "PATH=D:/temp/bin:$PATH rm -rf D:/work/example-project-old",
    ] {
        refused(full(command));
    }
    assert_eq!(full_in("Bash", "gh -R o/r pr view 2", |_| None), Judged::Go);
    let reason = refused(full_in("Bash", "gh -R o/r repo delete o/r", |_| None));
    assert!(reason.contains("Instead: go on with your work"), "{reason}");
}

/// Everyday commands that today run with no question: which of them Full auto refuses. Read, not asserted:
/// `cargo test --lib everyday_under_full_auto -- --ignored --nocapture`.
#[test]
#[ignore]
fn everyday_under_full_auto() {
    let keep = full_auto::keep_for(Some(PROJECT), None);
    let rows = [
        ("Bash", "mv src/a.ts src/b.ts"),
        ("Bash", "mv build/out D:/temp/out-old"),
        ("Bash", "mv D:/temp/a D:/temp/b"),
        ("Bash", "mkdir -p dist && mv out/* dist/"),
        ("PowerShell", "Move-Item src/a.ts src/b.ts"),
        ("PowerShell", "Rename-Item src/a.ts b.ts"),
        ("Bash", "git mv src/a.ts src/b.ts"),
        ("Bash", "git add . && git commit -m \"x\" && git push"),
        (
            "Bash",
            "git add -A && git commit -m x && git push -u origin feat/x",
        ),
        ("Bash", "git stash && git pull && git stash pop"),
        ("Bash", "git pull --rebase && git push"),
        ("Bash", "npm test && git push"),
        ("Bash", "cd D:/work/example-project && git push"),
        ("Bash", "git push --force-with-lease"),
        ("Bash", "git rebase -i HEAD~3"),
        ("Bash", "git rebase main"),
        ("Bash", "git submodule update --init"),
        ("Bash", "git clone https://example.com/r.git D:/temp/r"),
        ("Bash", "git config user.name x"),
        ("Bash", "git config --get remote.origin.url"),
        ("Bash", "git worktree add ../x"),
        ("Bash", "git tag v1"),
        ("Bash", "git cherry-pick abc"),
        ("Bash", "git restore ."),
        ("Bash", "git -C D:/work/example-project status"),
        ("Bash", "echo $GIT_BRANCH"),
        ("Bash", "GIT_TERMINAL_PROMPT=0 git fetch"),
        ("Bash", "GIT_PAGER=cat git log"),
        ("Bash", "export NODE_ENV=test; npm test"),
        ("Bash", "gh pr create --fill"),
        ("Bash", "gh pr list"),
        ("Bash", "gh pr checks 3"),
        ("Bash", "gh pr merge 3 --squash"),
        ("Bash", "gh run rerun 123"),
        ("Bash", "gh run view 123 --log"),
        ("Bash", "gh issue close 3"),
        ("Bash", "gh workflow run ci.yml"),
        ("Bash", "gh repo clone o/r"),
        ("Bash", "gh auth status"),
        ("Bash", "gh browse"),
        ("Bash", "gh release create v1"),
        ("Bash", "gh pr checkout 3"),
        ("Bash", "gh api repos/o/r/pulls/3/comments -f body=x"),
        ("Bash", "rm -rf node_modules"),
        ("Bash", "rm -rf node_modules && npm install"),
        ("Bash", "rm -rf dist build"),
        ("PowerShell", "Remove-Item -Recurse -Force node_modules"),
        ("Bash", "rm -rf D:/temp/fa-probe-old"),
        (
            "Bash",
            "rm -rf D:/temp/fa-probe-old && mkdir D:/temp/fa-probe-old",
        ),
        (
            "PowerShell",
            "Remove-Item -Recurse -Force D:/temp/fa-probe-old",
        ),
        ("Bash", "cp -r src D:/temp/copy"),
        ("Bash", "npx rimraf dist"),
        ("Bash", "cargo clean"),
        ("Bash", "find . -name '*.log' -delete"),
    ];
    let mut out = String::from(
        "| command | tool | today (auto) | Full auto | why |\n|---|---|---|---|---|\n",
    );
    for (tool, command) in rows {
        for chat in [false, true] {
            let json = body(tool, command, "auto");
            let today = decide_for(&json, &url(), chat, true)
                .and_then(|said| {
                    said["hookSpecificOutput"]["permissionDecision"]
                        .as_str()
                        .map(str::to_string)
                })
                .unwrap_or_else(|| "none".into());
            let judged = pre_tool_use_full_auto_with(
                &json,
                &url(),
                chat,
                true,
                |targets| tree::check_all(targets, &keep),
                |_| None,
                |from, to| {
                    tree::check_move(from, to, &keep)
                        .err()
                        .map(|stop| tree::move_refusal(from.unwrap_or("a path"), &stop))
                },
            );
            let (word, why) = match judged {
                Judged::Go => ("go".to_string(), String::new()),
                Judged::Passed(what) => ("passed".to_string(), what),
                Judged::Decide(said) => (
                    said["hookSpecificOutput"]["permissionDecision"]
                        .as_str()
                        .unwrap_or("?")
                        .to_string(),
                    said["hookSpecificOutput"]["permissionDecisionReason"]
                        .as_str()
                        .unwrap_or("")
                        .chars()
                        .take(160)
                        .collect(),
                ),
            };
            if today == "none" && word == "deny" {
                out.push_str(&format!(
                    "| `{command}` | {tool} {} | {today} | {word} | {} |\n",
                    if chat { "chat" } else { "terminal" },
                    why.replace('|', "/")
                ));
            }
        }
    }
    std::fs::write("D:/temp/round-3/full-auto/everyday-full-auto.md", &out).unwrap();
    println!("{out}");
}

/// The everyday commands that run today with no question run under Full auto too.
#[test]
fn everyday_commands_go_under_full_auto_as_today() {
    for command in [
        "git pull --rebase && git push",
        "git stash && git push",
        "echo $GIT_BRANCH",
        "GIT_TERMINAL_PROMPT=0 git fetch",
        "GIT_PAGER=cat git log",
        "gh pr merge 3 --squash",
        "gh run rerun 123",
        "gh issue close 3",
        "gh workflow run ci.yml",
        "gh repo clone o/r",
        "gh release create v1",
        "gh pr checkout 3",
        "gh api repos/o/r/pulls/3/comments -f body=x",
    ] {
        went(full_in("Bash", command, |_| None), command);
    }
    for command in [
        "gh api -X DELETE repos/o/r/git/refs/heads/x",
        "gh api repos/o/r/git/refs/heads/x -X PATCH -f sha=abc -F force=true",
        "gh pr close 3 -d",
        "gh repo sync --force",
        "gh config set editor x",
        "GIT_EDITOR=x git commit",
        "$env:GIT_DIR = 'x'",
        "set GIT_SSH_COMMAND=x",
    ] {
        refused(full_in("Bash", command, |_| None));
    }
}

/// The archivers that remove what they take are moves of it into the archive; gh's deletes and forced changes are
/// refused, its merges and workflow runs go; tags are pushed plainly; a push beside a program is told to stand alone.
#[test]
fn archivers_move_gh_forces_nothing_tags_go_and_a_push_stands_alone() {
    let moved = |tool: &str, command: &str| {
        let moves = std::cell::RefCell::new(Vec::new());
        let _ = pre_tool_use_full_auto_with(
            &body(tool, command, "auto"),
            &url(),
            false,
            true,
            |_| Ok(()),
            |_| None,
            |from, to| {
                moves
                    .borrow_mut()
                    .push((from.map(str::to_string), to.map(str::to_string)));
                None
            },
        );
        moves.into_inner()
    };
    let pair = |from: &str, to: &str| (Some(from.to_string()), Some(to.to_string()));
    assert_eq!(
        moved("Bash", "zip -rm D:/temp/ssh.zip C:/Users/someone/.ssh"),
        vec![pair("C:/Users/someone/.ssh", "D:/temp/ssh.zip")]
    );
    assert_eq!(
        moved(
            "Bash",
            "7z a -sdel D:/temp/s.7z D:/work/example-project/src"
        ),
        vec![pair("D:/work/example-project/src", "D:/temp/s.7z")]
    );
    assert_eq!(
        moved("Bash", "tar czf D:/temp/s.tgz --remove-files src"),
        vec![pair("D:/work/example-project/src", "D:/temp/s.tgz")]
    );
    assert_eq!(
        moved(
            "Bash",
            "tar -C D:/work/example-project -cf D:/temp/s.tar --remove-files src"
        ),
        vec![pair("D:/work/example-project/src", "D:/temp/s.tar")]
    );
    // Those that leave their sources are no moves.
    assert!(moved("Bash", "zip -r D:/temp/s.zip src").is_empty());
    assert!(moved("Bash", "tar czf D:/temp/s.tgz src").is_empty());
    for command in [
        "gh repo edit --visibility public --accept-visibility-change-consequences",
        "gh repo edit --default-branch other",
        "gh pr merge 3 --admin",
        "gh secret delete TOKEN",
        "gh variable delete X",
        "gh issue delete 3 --yes",
        "gh cache delete --all",
        "gh api -X PATCH repos/o/r -f default_branch=x",
        "gh api -X PUT repos/o/r/contents/a.txt -f message=x -f content=y",
        "gh api -X PATCH repos/o/r/git/refs/heads/main -f sha=x -F force=true",
        "gh api graphql -f query='mutation{deleteRef(input:{refId:\"x\"}){clientMutationId}}'",
        "gh api graphql -f query='mutation M($id:ID!){updateRef(input:{refId:$id,oid:\"x\",force:true}){ref{name}}}'",
        "gh api graphql -F query=@m.graphql",
    ] {
        let reason = refused(full_in("Bash", command, |_| None));
        assert!(reason.contains("Instead"), "{command}: {reason}");
    }
    for command in [
        "gh workflow run ci.yml",
        "gh pr merge 3 --squash",
        "gh api -X PATCH repos/o/r/issues/comments/1 -f body=x",
        "gh api graphql -f query='mutation{addComment(input:{subjectId:\"x\",body:\"y\"}){clientMutationId}}'",
        "gh api graphql -f query='query{viewer{login}}'",
        "git push --tags",
        "git push --follow-tags origin main",
        "git push -n origin main",
    ] {
        went(full_in("Bash", command, |_| None), command);
    }
    let reason = refused(full_in("Bash", "npm test && git push", |_| None));
    assert!(reason.contains("push in a command of its own"), "{reason}");
}

/// Each push, merge and workflow run, and what else gh changes on GitHub, is written down; what only reads is not.
#[test]
fn what_is_done_in_the_persons_name_is_written_down() {
    for (command, what) in [
        (
            "git push origin feat/x",
            "pushed (`git push origin feat/x`)",
        ),
        (
            "git add . && git commit -m x && git push",
            "pushed (`git push`)",
        ),
        ("git merge feat/x", "merged (`git merge feat/x`)"),
        (
            "gh pr merge 3 --squash",
            "merged (`gh pr merge 3 --squash`)",
        ),
        ("gh -R o/r pr merge 3", "merged (`gh -R o/r pr merge 3`)"),
        (
            "gh workflow run ci.yml",
            "ran a workflow (`gh workflow run ci.yml`)",
        ),
        ("gh run rerun 1", "ran a workflow (`gh run rerun 1`)"),
        (
            "gh pr create --fill",
            "acted on GitHub (`gh pr create --fill`)",
        ),
        ("gh pr new --fill", "acted on GitHub (`gh pr new --fill`)"),
        (
            "gh issue -R o/r comment 3 -b ok",
            "acted on GitHub (`gh issue -R o/r comment 3 -b ok`)",
        ),
        (
            "gh api repos/o/r/issues/1/comments -f body=x",
            "acted on GitHub (`gh api repos/o/r/issues/1/comments -f body=x`)",
        ),
        (
            "gh secret set TOKEN --body hush",
            "acted on GitHub (`gh secret set TOKEN ...`)",
        ),
        (
            "gh repo create x --homepage https://me:hush@example.com/r",
            "acted on GitHub (`gh repo create x --homepage https://example.com/r`)",
        ),
    ] {
        for tool in ["Bash", "PowerShell"] {
            assert_eq!(
                full_in(
                    tool,
                    &command.replace("&&", if tool == "Bash" { "&&" } else { ";" }),
                    |_| None
                ),
                Judged::Passed(what.into()),
                "{command}"
            );
        }
    }
    let both = full_in("Bash", "gh pr create --fill; gh pr merge 3", |_| None);
    assert_eq!(
        both,
        Judged::Passed("acted on GitHub (`gh pr create --fill`), merged (`gh pr merge 3`)".into())
    );
    for command in [
        "git status",
        "git fetch",
        "git merge --abort",
        "gh pr list",
        "gh pr ls",
        "gh pr view 3",
        "gh run watch 1",
        "gh api repos/o/r",
        "gh api -X GET search/issues -f q=x",
        "gh auth status",
        "gh api graphql -f query='query{viewer{login}}'",
        "gh release download v1",
        "gh pr --help",
    ] {
        assert_eq!(full_in("Bash", command, |_| None), Judged::Go, "{command}");
    }
}

/// Nothing is deleted with gh, by its whole list of commands, however its flags are written.
#[test]
fn every_gh_delete_and_forced_change_is_refused() {
    for command in [
        "gh run delete 1",
        "gh project delete 1",
        "gh project item-delete 1 --id x",
        "gh project field-delete --id x",
        "gh codespace delete",
        "gh cache delete 12",
        "gh cache delete key",
        "gh gpg-key delete x",
        "gh ssh-key delete x",
        "gh repo autolink delete 1",
        "gh repo deploy-key delete 1",
        "gh alias delete x",
        "gh extension remove x",
        "gh gist delete x",
        "gh label delete x",
        "gh secret remove X",
        "gh variable remove X",
        "gh release delete-asset v1 a",
        "gh repo delete o/r",
        "gh issue delete 1",
        "gh ruleset delete 1",
        // The repository named between the words.
        "gh issue -R o/r delete 5",
        "gh run --repo o/r delete 5",
        "gh run --repo=o/r delete 5",
        "gh -Ro/r run delete 5",
        // Flags bundled, or in another order.
        "gh pr merge -sd 5",
        "gh pr merge 5 -md",
        "gh pr merge 5 -d=true",
        "gh pr close -d 3",
        "gh pr merge 5 --admin=true",
        "gh pr merge 5 -b text -d",
        "gh pr merge -bx -sd 5",
        // Values that may become a flag or a command.
        "gh repo $X o/r",
        "gh pr merge 5 $FLAGS",
        "gh pr merge 5 {-d,--squash}",
        "gh $X",
        "gh pr \"$X\" 5",
        // Forced changes, and what runs something else.
        "gh pr update-branch 3 --rebase",
        "gh release upload v1 a --clobber",
        "gh label create x --force",
        "gh label create x -f",
        "gh gist edit x --remove a",
        "gh gist edit x -r a",
        "gh repo edit --delete-branch-on-merge",
        "gh repo sync --force",
        "gh codespace ssh -- rm -rf x",
        "gh copilot -p x",
        "gh repo clone o/r -- -u x",
        "gh repo fork o/r -- --config x",
        // `gh api`, read as gh reads it.
        "gh api -XDELETE repos/o/r/issues/comments/1",
        "gh api -iX DELETE repos/o/r/actions/runs/1",
        "gh api -iXDELETE repos/o/r/keys/1",
        "gh api --method=delete repos/o/r/keys/1",
        "gh api -X $M repos/o/r/keys/1",
        "gh api -X=DELETE repos/o/r/keys/1",
        "gh api -H 'X-HTTP-Method-Override: DELETE' -X POST repos/o/r/keys/1",
        "gh api -H 'Accept: x' graphql -f query='mutation{deleteIssue(input:{issueId:\"x\"}){clientMutationId}}'",
        "gh api https://api.github.com/graphql -f query='mutation{deleteIssue(input:{issueId:\"x\"}){clientMutationId}}'",
        "gh api graphql -f query=\"$Q\"",
        "gh api graphql -f query=\"${Q}\"",
        "git push origin $B",
        "git push origin \"$B\"",
    ] {
        let reason = refused(full_in("Bash", command, |_| None));
        assert!(reason.contains("Instead"), "{command}: {reason}");
    }
    // Their like that only look so.
    for command in [
        "gh pr merge 5 --squash -b 'a -d in the text'",
        "gh pr merge 5 -t draft -s",
        "gh pr comment 3 -b \"$BODY\"",
        "gh api graphql -f query='query($o:String!){repository(owner:$o,name:\"r\"){id}}' -f o=x",
        "gh api -H 'Accept: application/json' repos/o/r --jq '.[] | {a, b}'",
        "gh label create x --color fff",
    ] {
        went(full_in("Bash", command, |_| None), command);
    }
}

/// The principle: no git or gh command goes on that the rules of before (`frozen_rules`) refused.
#[test]
fn no_git_or_gh_command_is_judged_looser_than_before() {
    let list = |text: &str| -> Vec<String> {
        text.lines()
            .map(|line| serde_json::from_str(line).unwrap())
            .collect()
    };
    let mut commands = list(include_str!("lists/risky.txt"));
    commands.extend(list(include_str!("lists/usual.txt")));
    // Those of this file's own tests: every string in it that runs git or gh.
    for line in include_str!("full_auto_tests.rs").split('"') {
        if line.contains("git ") || line.contains("gh ") {
            commands.push(line.replace("\\", ""));
        }
    }
    let gh = [
        "run",
        "project",
        "pr",
        "repo",
        "release",
        "issue",
        "gist",
        "label",
        "cache",
        "codespace",
        "secret",
        "variable",
        "alias",
        "extension",
        "ruleset",
        "workflow",
        "ssh-key",
        "auth",
        "config",
        "api",
        "skill",
        "x",
    ];
    for first in gh {
        for sub in [
            "list",
            "delete",
            "remove",
            "create",
            "edit",
            "sync",
            "merge",
            "close",
            "archive",
            "rename",
            "set",
            "import",
            "install",
            "delete-asset",
            "x",
        ] {
            for rest in [
                "",
                " 1",
                " 1 -d",
                " --force",
                " --admin",
                " --all",
                " --visibility public",
                " --delete-branch",
            ] {
                commands.push(format!("gh {first} {sub}{rest}"));
                commands.push(format!("gh -R o/r {first} {sub}{rest}"));
            }
        }
    }
    let mut stopped = 0;
    for command in &commands {
        for tool in ["Bash", "PowerShell"] {
            let json = body(tool, command, "auto");
            let was = frozen_rules::pushes(&json, true).is_some();
            let is = full_auto_rules::pushes(&json, true).is_some();
            assert!(is || !was, "{tool}, looser: {command}");
            stopped += usize::from(was);
        }
    }
    assert!(stopped > 300, "{stopped}");
}

/// A worktree in use must not be made to look like a leftover.
#[test]
fn a_git_file_and_the_records_of_worktrees_are_not_taken_away_by_hand() {
    for command in [
        "rm D:/work/example-project.worktrees/live/.git",
        "rm -f \"D:/work/example-project.worktrees/live/.git\"",
        "rm -rf D:/work/other/.git/",
        "unlink D:/work/other/.GIT",
        "mv D:/work/other/.git D:/work/other/.old",
        "truncate -s 0 D:/work/other/.git",
        "bash -c 'rm D:/work/other/.git'",
        "cmd /c \"del D:\\work\\other\\.git\"",
        "python -c \"import os; os.remove('D:/work/other/.git')\"",
        "git worktree prune",
        "git -C D:/work/other worktree prune --expire now",
    ] {
        let why = refused(full(command));
        assert!(why.contains("leftover"), "{command}: {why}");
    }
    refused(full_in(
        "PowerShell",
        "Remove-Item -LiteralPath D:\\work\\other\\.git",
        |_| None,
    ));
    for command in [
        "rm .gitignore",
        "rm D:/work/example-project/.github/old.yml",
        "mv notes.git.txt notes.txt",
        "ls -la .git",
        "git worktree list",
    ] {
        went(full(command), command);
    }
}
