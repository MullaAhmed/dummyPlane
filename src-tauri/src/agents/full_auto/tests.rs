use std::path::Path;
use std::time::{Duration, Instant};

use serde_json::json;

use super::tree::{self, Kind, Open, Stop};
use super::*;

fn call(mode: &str, session: &str) -> Value {
    json!({ "hook_event_name": "PreToolUse", "tool_name": "Bash", "permission_mode": mode, "session_id": session })
}

#[test]
fn it_is_off_at_a_start_and_only_set_turns_it_on() {
    let _switch = TestSwitch::take();
    assert!(!is_on());
    assert_eq!(since(), None);
    set(true);
    assert!(is_on());
    assert!(since().is_some());
    set(false);
    assert!(!is_on());
    assert_eq!(since(), None);
}

fn lines(nodes: &[(&str, bool)]) {
    set_lines(
        nodes
            .iter()
            .map(|(node, ok)| (node.to_string(), *ok))
            .collect(),
    );
}

#[test]
fn a_terminal_takes_it_only_where_this_process_launched_it_in_a_mode_that_runs_unasked() {
    let _switch = TestSwitch::take();
    launched_terminal("fa-work", Some("s-work"), true);
    launched_terminal("fa-asks", Some("s-asks"), false);
    lines(&[("fa-work", true), ("fa-asks", true)]);
    // Off: nothing applies.
    assert!(!terminal_applies(
        "fa-work",
        &call("dontAsk", "s-work"),
        true
    ));
    set(true);
    assert!(terminal_applies(
        "fa-work",
        &call("dontAsk", "s-work"),
        true
    ));
    assert!(terminal_applies("fa-work", &call("auto", "s-work"), true));
    // Only with the node's own token: the run's shared one is not enough.
    assert!(!terminal_applies("fa-work", &call("auto", "s-work"), false));
    // The stricter of the two: a mode that asks, whatever the app launched.
    for mode in ["default", "acceptEdits", "plan", "bypassPermissions", ""] {
        assert!(
            !terminal_applies("fa-work", &call(mode, "s-work"), true),
            "{mode}"
        );
    }
    // Launched in a mode that asks: the hook's claim of auto is not enough.
    assert!(!terminal_applies("fa-asks", &call("auto", "s-asks"), true));
    // A node this process did not launch; the same node by another session.
    assert!(!terminal_applies(
        "fa-elsewhere",
        &call("auto", "s-work"),
        true
    ));
    assert!(!terminal_applies("fa-work", &call("auto", "s-other"), true));
    // A parent in its line that asks: none.
    lines(&[("fa-work", false)]);
    assert!(!terminal_applies("fa-work", &call("auto", "s-work"), true));
    lines(&[]);
    assert!(
        !terminal_applies("fa-work", &call("auto", "s-work"), true),
        "a node the app did not name"
    );
    lines(&[("fa-work", true)]);
    // Ended, it is forgotten.
    ended_terminal("fa-work");
    assert!(!terminal_applies(
        "fa-work",
        &call("dontAsk", "s-work"),
        true
    ));
    // A change counts at the next call, both ways.
    launched_terminal("fa-work", Some("s-work"), true);
    set(false);
    assert!(!terminal_applies(
        "fa-work",
        &call("dontAsk", "s-work"),
        true
    ));
    set(true);
    assert!(terminal_applies(
        "fa-work",
        &call("dontAsk", "s-work"),
        true
    ));
}

#[test]
fn a_chat_takes_it_only_where_the_app_saw_it_and_its_parents_in_auto_and_nothing_holds_it() {
    let _switch = TestSwitch::take();
    set_chats(
        [
            ("fa-thread".to_string(), true),
            ("fa-asks".to_string(), false),
        ]
        .into(),
    );
    lines(&[("fa-node", true), ("fa-child", false)]);
    let auto = json!({ "permission_mode": "auto" });
    assert!(!chat_applies(Some("fa-thread"), "fa-node", false, &auto));
    set(true);
    assert!(chat_applies(Some("fa-thread"), "fa-node", false, &auto));
    assert!(
        !chat_applies(Some("fa-thread"), "fa-child", false, &auto),
        "a parent in its line asks"
    );
    assert!(
        !chat_applies(Some("fa-thread"), "fa-node", true, &auto),
        "held to a stricter mode"
    );
    assert!(!chat_applies(
        Some("fa-thread"),
        "fa-node",
        false,
        &json!({ "permission_mode": "default" })
    ));
    assert!(
        !chat_applies(Some("fa-asks"), "fa-node", false, &auto),
        "the app saw it ask"
    );
    assert!(
        !chat_applies(Some("fa-unknown"), "fa-node", false, &auto),
        "a chat the app never saw"
    );
    assert!(!chat_applies(None, "fa-node", false, &auto));
    // The list replaces the last: a chat it no longer names is no longer in auto.
    set_chats([("fa-asks".to_string(), false)].into());
    assert!(
        !chat_applies(Some("fa-thread"), "fa-node", false, &auto),
        "switched at once"
    );
}

#[test]
fn what_goes_on_is_written_down_and_kept_to_a_limit() {
    let _switch = TestSwitch::take();
    set(true);
    let first = note(
        "fa-n",
        "Bash",
        "a recursive delete outside its folder: D:/old",
    );
    assert_eq!(passed(), vec![first]);
    for at in 0..MOST_PASSED + 5 {
        note("fa-n", "Bash", &format!("{at}"));
    }
    let kept = passed();
    assert_eq!(kept.len(), MOST_PASSED);
    assert_eq!(kept.last().unwrap().what, format!("{}", MOST_PASSED + 4));
    // One agent's flood keeps another's record whole.
    note("fa-other", "Bash", "deleted D:/x");
    for at in 0..MOST_PASSED {
        note("fa-n", "Bash", &format!("{at}"));
    }
    assert!(passed().iter().any(|passed| passed.node == "fa-other"));
    // Nothing that turns a line's direction or hides in it, and nothing cut.
    let long = format!("deleted D:/a{}, outside its folder", "b".repeat(5_000));
    let said = note("fa-x", "Bash\u{202e}", &format!("{long}\u{202e}\u{0007}"));
    assert!(said.what.starts_with(&long));
    assert!(!said.what.contains(['\u{202e}', '\u{0007}']) && !said.tool.contains('\u{202e}'));
    // Turned on again: what was let through before is not this time's.
    set(false);
    set(true);
    assert!(passed().is_empty());
}

#[test]
fn every_question_left_becomes_a_refusal_and_the_agents_own_question_is_told_to_decide() {
    let mut decision = json!({ "hookSpecificOutput": { "hookEventName": "PreToolUse", "permissionDecision": "ask", "permissionDecisionReason": "[dummyPlane-guard] something asks" } });
    refuse_asks(&mut decision);
    let said = &decision["hookSpecificOutput"];
    assert_eq!(said["permissionDecision"], "deny");
    let reason = said["permissionDecisionReason"].as_str().unwrap();
    assert!(reason.starts_with("something asks"), "{reason}");
    assert!(reason.contains("Full auto is on"), "{reason}");
    // A refusal stays as it is.
    let mut deny = full_auto_deny("no");
    refuse_asks(&mut deny);
    assert_eq!(deny, full_auto_deny("no"));
    let question = question(&json!({ "tool_name": "AskUserQuestion", "tool_input": {} })).unwrap();
    assert_eq!(question["hookSpecificOutput"]["permissionDecision"], "deny");
    let words = question["hookSpecificOutput"]["permissionDecisionReason"]
        .as_str()
        .unwrap();
    assert!(
        words.contains("decide yourself") && words.contains("say in your answer what you chose")
    );
    assert!(super::question(&json!({ "tool_name": "Bash" })).is_none());
}

fn full_auto_deny(reason: &str) -> Value {
    deny(reason)
}

#[test]
fn answer_of_never_leaves_a_question_and_writes_down_what_goes_on() {
    let _switch = TestSwitch::take();
    set(true);
    let ask = json!({ "hookSpecificOutput": { "permissionDecision": "ask", "permissionDecisionReason": "x" } });
    let said = answer_of(Judged::Decide(ask), "fa-n", "Bash").unwrap();
    assert_eq!(said["hookSpecificOutput"]["permissionDecision"], "deny");
    assert_eq!(answer_of(Judged::Go, "fa-n", "Bash"), None);
    assert_eq!(
        answer_of(Judged::Passed("did it".into()), "fa-n", "Bash"),
        None
    );
    assert_eq!(passed().last().unwrap().what, "did it");
}

// ---- the tree ----

/// A new folder of its own for each test, in this crate's own build folder.
pub(super) fn scratch(name: &str) -> PathBuf {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("target")
        .join("full-auto-tests")
        .join(format!("{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

/// A link to a folder: a junction on Windows, which needs no right of its own; a symlink elsewhere.
pub(super) fn link_dir(link: &Path, to: &Path) {
    #[cfg(windows)]
    {
        let made = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(link.to_string_lossy().replace('/', "\\"))
            .arg(to.to_string_lossy().replace('/', "\\"))
            .output()
            .unwrap();
        assert!(made.status.success(), "{made:?}");
    }
    #[cfg(not(windows))]
    std::os::unix::fs::symlink(to, link).unwrap();
}

/// Removes a junction without going into it, then the scratch folder.
pub(super) fn clean(dir: &Path) {
    let _ = std::fs::remove_dir_all(dir);
}

use std::path::PathBuf;

/// Nothing that must stay, and the folder of these tests as a temp folder.
static NONE: LazyLock<tree::Keep> = LazyLock::new(|| tree::Keep {
    open: vec![temp_at(
        &Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("target")
            .join("full-auto-tests"),
    )],
    ..tree::Keep::default()
});

fn temp_at(folder: &Path) -> Open {
    Open::Temp(folder.to_string_lossy().to_string())
}

#[test]
fn a_tree_with_no_link_out_goes_and_one_with_a_link_out_of_it_is_refused() {
    let base = scratch("tree");
    let tree = base.join("old");
    let elsewhere = base.join("elsewhere");
    std::fs::create_dir_all(tree.join("node_modules/.pnpm/pkg")).unwrap();
    std::fs::create_dir_all(&elsewhere).unwrap();
    std::fs::write(elsewhere.join("keep.txt"), "mine").unwrap();
    // A link that stays inside the tree, as pnpm makes them: fine.
    link_dir(
        &tree.join("node_modules/pkg"),
        &tree.join("node_modules/.pnpm/pkg"),
    );
    assert_eq!(tree::check(&tree, false, &NONE), Ok(()));
    // A link that leads out of it, to any other folder: refused, saying which.
    link_dir(&tree.join("node_modules/away"), &elsewhere);
    match tree::check(&tree, false, &NONE) {
        Err(Stop::LinkOut { link, to }) => {
            assert!(link.ends_with("node_modules/away"), "{link}");
            assert!(tree::plain(&elsewhere).eq_ignore_ascii_case(&to), "{to}");
        }
        other => panic!("{other:?}"),
    }
    let reason = tree::refusal(
        "D:/old",
        &Stop::LinkOut {
            link: "a".into(),
            to: "b".into(),
        },
    );
    assert!(reason.contains("remove that link first"), "{reason}");
    // The wildcard's folder is checked whole.
    assert!(matches!(
        tree::check(&tree.join("node_modules/*"), true, &NONE),
        Err(Stop::LinkOut { .. })
    ));
    // Removing the tree does not go through the link: what was behind it stays.
    let _ = std::fs::remove_dir_all(&tree);
    assert!(elsewhere.join("keep.txt").exists());
    clean(&base);
}

#[test]
fn a_path_that_goes_through_a_link_is_refused_and_one_that_is_not_there_goes() {
    let base = scratch("through");
    let real = base.join("real");
    std::fs::create_dir_all(real.join("inner")).unwrap();
    let link = base.join("link");
    link_dir(&link, &real);
    assert!(matches!(
        tree::check(&link, false, &NONE),
        Err(Stop::Through { .. })
    ));
    assert!(matches!(
        tree::check(&link.join("inner"), false, &NONE),
        Err(Stop::Through { .. })
    ));
    assert_eq!(tree::check(&base.join("not-there"), false, &NONE), Ok(()));
    let file = base.join("file.txt");
    std::fs::write(&file, "x").unwrap();
    assert_eq!(tree::check(&file, false, &NONE), Ok(()));
    clean(&base);
}

#[test]
fn a_tree_too_large_to_read_in_time_is_refused_with_the_way_forward() {
    let base = scratch("large");
    for at in 0..40 {
        std::fs::create_dir_all(base.join(format!("d{at}/e"))).unwrap();
        for file in 0..20 {
            std::fs::write(base.join(format!("d{at}/f{file}")), "").unwrap();
        }
    }
    // Past its deadline, or its most entries, before the end: unfinished.
    let past = Instant::now() - Duration::from_secs(1);
    assert_eq!(
        tree::check_within(&base, false, &NONE, past, usize::MAX),
        Err(Stop::Unfinished)
    );
    assert_eq!(
        tree::check_within(
            &base,
            false,
            &NONE,
            Instant::now() + Duration::from_secs(30),
            300
        ),
        Err(Stop::Unfinished)
    );
    assert_eq!(
        tree::check_within(
            &base,
            false,
            &NONE,
            Instant::now() + Duration::from_secs(30),
            usize::MAX
        ),
        Ok(())
    );
    let reason = tree::refusal("D:/big", &Stop::Unfinished);
    assert!(reason.contains("delete it in parts"), "{reason}");
    clean(&base);
}

/// Only the app's own command turns it on: no other file calls `set`, and the switch reads no file, setting, variable or
/// database (what an agent can write is never read as on).
#[test]
fn only_the_command_turns_it_on_and_nothing_an_agent_writes_is_read() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    let mut callers = Vec::new();
    let mut stack = vec![root.clone()];
    while let Some(dir) = stack.pop() {
        for entry in std::fs::read_dir(&dir).unwrap().flatten() {
            let path = entry.path();
            if path.is_dir() {
                stack.push(path);
            } else if path.extension().is_some_and(|ext| ext == "rs") {
                let text = std::fs::read_to_string(&path).unwrap();
                // A file's tests may turn it on: they hold the switch's lock, in a process of their own.
                let text = text.split("mod tests {").next().unwrap_or_default();
                let name = path
                    .strip_prefix(&root)
                    .unwrap()
                    .to_string_lossy()
                    .replace('\\', "/");
                if name.starts_with("agents/full_auto") {
                    continue;
                }
                if text.contains("full_auto::set(") {
                    callers.push(name);
                }
            }
        }
    }
    assert_eq!(callers, ["commands/full_auto.rs"]);
    for source in [include_str!("../full_auto.rs")] {
        for read in [
            "std::env::var",
            "env::var(",
            "std::fs::read",
            "fs::read_to_string",
            "db::",
            "settings::",
            "get_setting",
        ] {
            assert!(!source.contains(read), "{read}");
        }
    }
    // A variable that names it changes nothing.
    let _switch = TestSwitch::take();
    // SAFETY: tests of this module hold the switch's lock; no other reads these names.
    unsafe {
        std::env::set_var("DUMMYPLANE_FULL_AUTO", "1");
        std::env::set_var("FULL_AUTO", "on");
    }
    assert!(!is_on());
    unsafe {
        std::env::remove_var("DUMMYPLANE_FULL_AUTO");
        std::env::remove_var("FULL_AUTO");
    }
}

/// How long a real tree takes to check: `DP_TREE=<folder> cargo test --lib tree_of_a_real_folder -- --ignored --nocapture`.
#[test]
#[ignore]
fn tree_of_a_real_folder() {
    let Ok(folder) = std::env::var("DP_TREE") else {
        return;
    };
    let started = Instant::now();
    let said = tree::check(Path::new(&folder), false, &keep_for(None, None));
    println!("{folder}: {said:?} in {:?}", started.elapsed());
}

/// A link inside the tree whose target is spelled as a volume (`\\?\Volume{...}`) is resolved by the system, and seen
/// to lead out of it.
#[cfg(windows)]
#[test]
fn a_link_spelled_by_its_volume_is_resolved_and_seen_to_lead_out() {
    let base = scratch("volume");
    let tree = base.join("tree");
    let victim = base.join("victim");
    std::fs::create_dir_all(tree.join("sub")).unwrap();
    std::fs::create_dir_all(&victim).unwrap();
    // The volume of this folder's drive, as Windows names it.
    let drive = &victim.to_string_lossy()[..3];
    let out = std::process::Command::new("mountvol")
        .arg(drive)
        .arg("/L")
        .output()
        .unwrap();
    let volume = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if !volume.starts_with("\\\\?\\Volume{") {
        clean(&base);
        return;
    }
    let rest = victim.to_string_lossy()[3..].to_string();
    link_dir(&tree.join("sub/j"), Path::new(&format!("{volume}{rest}")));
    assert!(
        matches!(tree::check(&tree, false, &NONE), Err(Stop::LinkOut { .. })),
        "{:?}",
        tree::check(&tree, false, &NONE)
    );
    clean(&base);
}

/// What holds the agent's own folder, a project or the home folder, or is inside dummyPlane's data, is refused.
#[test]
fn a_target_that_holds_what_must_stay_is_refused() {
    let base = scratch("holds");
    let own = base.join("work/example-project");
    let data = base.join("Roaming/dev.dummyplane.engine-ui");
    std::fs::create_dir_all(own.join("src")).unwrap();
    std::fs::create_dir_all(data.join("hooks")).unwrap();
    std::fs::create_dir_all(base.join("work/other-old")).unwrap();
    let keep = tree::Keep {
        keep: vec![(own.to_string_lossy().to_string(), Kind::Own)],
        inside: vec![(data.to_string_lossy().to_string(), Kind::Data)],
        open: vec![temp_at(&base)],
        ..tree::Keep::default()
    };
    for target in [
        base.join("work"),
        own.clone(),
        base.clone(),
        base.join("Roaming"),
        data.clone(),
        data.join("hooks"),
    ] {
        assert!(
            matches!(tree::check(&target, false, &keep), Err(Stop::Holds { .. })),
            "{}",
            target.display()
        );
    }
    // A parent that does not exist yet holds nothing; a sibling goes.
    assert_eq!(
        tree::check(&base.join("work/other-old"), false, &keep),
        Ok(())
    );
    assert!(matches!(
        tree::check(&base.join("work/*"), true, &keep),
        Err(Stop::Holds { .. })
    ));
    // Trailing dots and spaces are what Windows strips: the folder itself.
    #[cfg(windows)]
    assert!(matches!(
        tree::check(
            Path::new(&format!("{}.", own.to_string_lossy())),
            false,
            &keep
        ),
        Err(Stop::Holds { .. })
    ));
    clean(&base);
}

/// Every identity of the app, and the projects this run knows, are kept.
#[test]
fn keep_names_every_identity_and_the_known_projects() {
    let _switch = TestSwitch::take();
    set_projects(vec!["D:/work/example-project".into()]);
    set_app_dirs(vec!["C:/data/dev.dummyplane.test".into()]);
    let keep = keep_for(Some("D:/work/agent"), None);
    let has = |list: &[(String, Kind)], folder: &str, kind: Kind| {
        let plain = |path: &str| path.replace('\\', "/");
        list.iter()
            .any(|(at, of)| plain(at) == plain(folder) && *of == kind)
    };
    assert!(has(&keep.keep, "D:/work/agent", Kind::Own));
    assert!(has(&keep.inside, "D:/work/example-project", Kind::Project));
    for folder in [
        "D:/work/example-project.worktrees",
        "D:/work/example-project/.dummyplane/worktrees",
        "D:/work/example-project/.dummyplane/worktrees/.scratch",
    ] {
        assert!(has(&keep.keep, folder, Kind::Worktrees), "{folder}");
    }
    assert!(has(&keep.inside, "C:/data/dev.dummyplane.test", Kind::Data));
    // The whole home folder, but for the system's Temp folder.
    if let Ok(home) = std::env::var("USERPROFILE") {
        assert!(has(&keep.inside, &home, Kind::Home));
    }
    if let Ok(temp) = std::env::var("TEMP") {
        assert!(keep.except.contains(&temp));
        assert!(has(&keep.keep, &temp, Kind::System));
    }
    if let Ok(roaming) = std::env::var("APPDATA") {
        for entry in std::fs::read_dir(&roaming).into_iter().flatten().flatten() {
            if entry
                .file_name()
                .to_string_lossy()
                .to_lowercase()
                .starts_with("dev.dummyplane")
            {
                assert!(has(
                    &keep.inside,
                    &entry.path().to_string_lossy(),
                    Kind::Data
                ));
            }
        }
    }
}

/// The questions the user is tired of: a finished worktree no agent works in, and a test folder in the temp work folder,
/// go; the worktrees folder itself, a project, and a worktree an agent is at work in do not.
#[test]
fn a_finished_worktree_goes_and_a_project_its_worktrees_folder_and_a_busy_worktree_do_not() {
    let _switch = TestSwitch::take();
    let base = scratch("worktrees");
    let project = base.join("example-project");
    let worktrees = base.join("example-project.worktrees");
    let done = worktrees.join("done");
    let busy = worktrees.join("busy");
    // A worktree that is still one, no agent at work in it (the person's own checkout, or one whose agent reported).
    let live = worktrees.join("live");
    // One git lists elsewhere.
    let listed = base.join("elsewhere/listed");
    for folder in [
        project.join("src"),
        project.join(".git/worktrees/listed"),
        done.join("src"),
        busy.join("src"),
        live.join("src"),
        listed.join("src"),
        base.join("agent"),
    ] {
        std::fs::create_dir_all(folder).unwrap();
    }
    std::fs::write(live.join(".git"), "gitdir: elsewhere").unwrap();
    std::fs::write(
        project.join(".git/worktrees/listed/gitdir"),
        format!("{}\n", listed.join(".git").to_string_lossy()),
    )
    .unwrap();
    let text = |path: &Path| path.to_string_lossy().to_string();
    set_projects(vec![text(&project)]);
    set_busy(vec![text(&busy)]);
    let keep = keep_for(Some(&text(&base.join("agent"))), None);
    // A finished worktree whose git worktree is gone: only its folder is left.
    assert_eq!(tree::check(&done, false, &keep), Ok(()));
    assert_eq!(tree::check(&done.join("src"), false, &keep), Ok(()));
    for refused in [
        &worktrees,
        &project,
        &busy,
        &project.join(".git"),
        &project.join("src"),
        &busy.join("src"),
        &live,
        &live.join("src"),
        &listed,
        &listed.join("src"),
    ] {
        assert!(
            matches!(tree::check(refused, false, &keep), Err(Stop::Holds { .. })),
            "{}",
            refused.display()
        );
    }
    clean(&base);
}

/// A folder nothing names as a place for temporary files stays, whatever it is called, and one nobody knows; what is
/// in the system's temp folder goes.
#[cfg(windows)]
#[test]
fn a_test_folder_in_a_work_folder_named_temp_stays_and_one_in_the_systems_goes() {
    let _switch = TestSwitch::take();
    let base = scratch("own-temp");
    let folder = base.join("temp/run-1");
    std::fs::create_dir_all(folder.join("out/deep")).unwrap();
    let keep = keep_for(Some("D:/work/example-project"), None);
    for target in [
        folder.clone(),
        folder.join("out"),
        base.join("temp/not-there"),
    ] {
        let stop = tree::check(&target, false, &keep).unwrap_err();
        assert!(matches!(stop, Stop::NotOpen { .. }), "{stop:?}");
        let reason = tree::refusal("it", &stop);
        assert!(reason.contains("tell the user"), "{reason}");
        assert!(reason.contains("system's temp folder"), "{reason}");
    }
    clean(&base);
    let temp = tempfile::tempdir().unwrap();
    let real = std::fs::canonicalize(temp.path()).unwrap();
    let real = PathBuf::from(tree::plain(&real));
    std::fs::create_dir_all(real.join("out")).unwrap();
    assert_eq!(tree::check(&real, false, &keep), Ok(()));
    assert_eq!(tree::check(&real.join("out"), false, &keep), Ok(()));
    // The system's own folders are not: neither what is in them nor what holds them.
    if let Ok(windows) = std::env::var("SystemRoot") {
        for target in [windows.clone(), format!("{windows}/Temp")] {
            assert!(
                matches!(
                    tree::check(Path::new(&target), false, &keep),
                    Err(Stop::Holds { .. })
                ),
                "{target}"
            );
        }
    }
}

/// Inside the home folder nothing goes but what is in the system's Temp folder, which itself stays.
#[test]
fn inside_the_home_folder_only_what_is_in_its_temp_folder_goes() {
    let base = scratch("home");
    let home = base.join("Users/someone");
    let temp = home.join("AppData/Local/Temp");
    for folder in [
        home.join(".ssh"),
        home.join(".claude/projects"),
        home.join("Documents/old"),
        temp.join("build-1/out"),
        base.join("scratch/old"),
    ] {
        std::fs::create_dir_all(folder).unwrap();
    }
    let text = |path: &Path| path.to_string_lossy().to_string();
    let keep = tree::Keep {
        keep: vec![(text(&temp), Kind::System)],
        inside: vec![(text(&home), Kind::Home)],
        except: vec![text(&temp)],
        open: vec![temp_at(&temp)],
        ..tree::Keep::default()
    };
    for refused in [
        home.clone(),
        home.join(".ssh"),
        home.join(".claude"),
        home.join(".claude/projects"),
        home.join("Documents/old"),
        home.join("AppData"),
        temp.clone(),
    ] {
        assert!(
            matches!(tree::check(&refused, false, &keep), Err(Stop::Holds { .. })),
            "{}",
            refused.display()
        );
    }
    match tree::check(&home.join(".ssh"), false, &keep) {
        Err(
            stop @ Stop::Holds {
                kind: Kind::Home, ..
            },
        ) => {
            let reason = tree::refusal("~/.ssh", &stop);
            assert!(reason.contains("the home folder"), "{reason}");
            assert!(reason.contains("Temp folder"), "{reason}");
        }
        other => panic!("{other:?}"),
    }
    assert_eq!(tree::check(&temp.join("build-1"), false, &keep), Ok(()));
    assert_eq!(tree::check(&temp.join("build-1/out"), false, &keep), Ok(()));
    assert!(matches!(
        tree::check(&base.join("scratch/old"), false, &keep),
        Err(Stop::NotOpen { .. })
    ));
    clean(&base);
}

/// Git Bash's own mounts (`/usr`, `/etc`, `/mingw64`) name no drive: the system would read them on another, so they are
/// not judged.
#[cfg(windows)]
#[test]
fn a_path_with_no_drive_is_not_judged() {
    for path in ["/usr", "/etc/profile.d", "/mingw64", "/"] {
        assert!(
            matches!(
                tree::check(Path::new(path), false, &NONE),
                Err(Stop::Unresolved { .. })
            ),
            "{path}"
        );
    }
}

/// What is inside a place kept whole may move within it, never out of it; a move inside the agent's own folder goes.
#[test]
fn a_move_out_of_a_kept_place_is_refused_and_one_within_goes() {
    let base = scratch("moves");
    let home = base.join("Users/someone");
    let project = base.join("example-project");
    let scratch_place = base.join("scratch");
    for folder in [
        home.join(".ssh"),
        project.join("src"),
        base.join("example-project.worktrees/agent/src"),
        scratch_place.join("old"),
    ] {
        std::fs::create_dir_all(folder).unwrap();
    }
    let text = |path: &Path| path.to_string_lossy().replace('\\', "/");
    let agent = text(&base.join("example-project.worktrees/agent"));
    let keep = tree::Keep {
        keep: vec![(agent.clone(), Kind::Own)],
        inside: vec![(text(&home), Kind::Home), (text(&project), Kind::Project)],
        open: vec![temp_at(&scratch_place)],
        ..tree::Keep::default()
    };
    let to_scratch = text(&scratch_place.join("x"));
    for from in [
        text(&home.join(".ssh")),
        text(&project.join("src")),
        text(&project),
        text(&home),
    ] {
        let said = tree::check_move(Some(&from), Some(&to_scratch), &keep);
        assert!(matches!(said, Err(Stop::Holds { .. })), "{from}: {said:?}");
        let reason = tree::move_refusal(&from, &said.unwrap_err());
        assert!(reason.contains("Instead"), "{reason}");
    }
    // Within the same kept place, a rename: it goes.
    assert_eq!(
        tree::check_move(
            Some(&text(&project.join("src"))),
            Some(&text(&project.join("lib"))),
            &keep
        ),
        Ok(())
    );
    // Inside the agent's own folder, and a scratch place: they go.
    assert_eq!(
        tree::check_move(
            Some(&format!("{agent}/src")),
            Some(&format!("{agent}/lib")),
            &keep
        ),
        Ok(())
    );
    assert_eq!(
        tree::check_move(
            Some(&text(&scratch_place.join("old"))),
            Some(&to_scratch),
            &keep
        ),
        Ok(())
    );
    // Not written out: refused.
    assert!(matches!(
        tree::check_move(None, Some(&to_scratch), &keep),
        Err(Stop::Unresolved { .. })
    ));
    clean(&base);
}

/// A worktree git lists by a relative path, or whose entry git still has after its `.git` is gone, is still one.
#[test]
fn a_worktree_listed_by_a_relative_path_or_by_its_entry_is_still_one() {
    let base = scratch("relwt");
    let project = base.join("example-project");
    let rel = base.join("elsewhere/rel");
    let entry = base.join("example-project.worktrees/entry");
    for folder in [
        project.join(".git/worktrees/rel"),
        project.join(".git/worktrees/entry1"),
        rel.join("src"),
        entry.join("src"),
        base.join("example-project.worktrees/gone"),
    ] {
        std::fs::create_dir_all(folder).unwrap();
    }
    std::fs::write(rel.join(".git"), "gitdir: x").unwrap();
    std::fs::write(
        project.join(".git/worktrees/rel/gitdir"),
        "../../../../elsewhere/rel/.git\n",
    )
    .unwrap();
    let found = super::keep::worktrees_of(&project);
    let has = |path: &Path| {
        let want = std::fs::canonicalize(path).unwrap();
        found
            .iter()
            .any(|one| std::fs::canonicalize(one).is_ok_and(|one| one == want))
    };
    assert!(has(&rel), "{found:?}");
    assert!(has(&entry), "{found:?}");
    assert!(
        !has(&base.join("example-project.worktrees/gone")),
        "{found:?}"
    );
    clean(&base);
}
