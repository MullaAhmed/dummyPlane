use std::path::Path;
use std::time::{Duration, Instant};

use serde_json::json;

use super::tree::{self, Stop};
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

#[test]
fn a_terminal_takes_it_only_where_this_process_launched_it_in_a_mode_that_runs_unasked() {
    let _switch = TestSwitch::take();
    launched_terminal("fa-work", Some("s-work"), true);
    launched_terminal("fa-asks", Some("s-asks"), false);
    // Off: nothing applies.
    assert!(!terminal_applies("fa-work", &call("dontAsk", "s-work")));
    set(true);
    assert!(terminal_applies("fa-work", &call("dontAsk", "s-work")));
    assert!(terminal_applies("fa-work", &call("auto", "s-work")));
    // The stricter of the two: a mode that asks, whatever the app launched.
    for mode in ["default", "acceptEdits", "plan", "bypassPermissions", ""] {
        assert!(
            !terminal_applies("fa-work", &call(mode, "s-work")),
            "{mode}"
        );
    }
    // Launched in a mode that asks: the hook's claim of auto is not enough.
    assert!(!terminal_applies("fa-asks", &call("auto", "s-asks")));
    // A node this process did not launch (another copy of the app's, or one never started here).
    assert!(!terminal_applies("fa-elsewhere", &call("auto", "s-work")));
    // The same node by another session: another copy of the app that launched it again on the same data.
    assert!(!terminal_applies("fa-work", &call("auto", "s-other")));
    assert!(!terminal_applies(
        "fa-work",
        &json!({ "permission_mode": "auto" })
    ));
    // Ended, it is forgotten.
    ended_terminal("fa-work");
    assert!(!terminal_applies("fa-work", &call("dontAsk", "s-work")));
    // A change counts at the next call, both ways.
    launched_terminal("fa-work", Some("s-work"), true);
    set(false);
    assert!(!terminal_applies("fa-work", &call("dontAsk", "s-work")));
    set(true);
    assert!(terminal_applies("fa-work", &call("dontAsk", "s-work")));
}

#[test]
fn a_chat_takes_it_only_where_the_app_saw_it_in_auto_and_nothing_holds_it() {
    let _switch = TestSwitch::take();
    chat_mode("fa-thread", true);
    chat_mode("fa-asks", false);
    let auto = json!({ "permission_mode": "auto" });
    assert!(!chat_applies(Some("fa-thread"), false, &auto));
    set(true);
    assert!(chat_applies(Some("fa-thread"), false, &auto));
    assert!(
        !chat_applies(Some("fa-thread"), true, &auto),
        "held to a stricter mode"
    );
    assert!(!chat_applies(
        Some("fa-thread"),
        false,
        &json!({ "permission_mode": "default" })
    ));
    assert!(
        !chat_applies(Some("fa-asks"), false, &auto),
        "the app saw it ask"
    );
    assert!(
        !chat_applies(Some("fa-unknown"), false, &auto),
        "a chat the app never saw"
    );
    assert!(!chat_applies(None, false, &auto));
    chat_mode("fa-thread", false);
    assert!(
        !chat_applies(Some("fa-thread"), false, &auto),
        "switched to asks at once"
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
fn scratch(name: &str) -> PathBuf {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("target")
        .join("full-auto-tests")
        .join(format!("{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

/// A link to a folder: a junction on Windows, which needs no right of its own; a symlink elsewhere.
fn link_dir(link: &Path, to: &Path) {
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
fn clean(dir: &Path) {
    let _ = std::fs::remove_dir_all(dir);
}

use std::path::PathBuf;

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
    assert_eq!(tree::check(&tree, false), Ok(()));
    // A link that leads out of it, to any other folder: refused, saying which.
    link_dir(&tree.join("node_modules/away"), &elsewhere);
    match tree::check(&tree, false) {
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
        tree::check(&tree.join("node_modules/*"), true),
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
        tree::check(&link, false),
        Err(Stop::Through { .. })
    ));
    assert!(matches!(
        tree::check(&link.join("inner"), false),
        Err(Stop::Through { .. })
    ));
    assert_eq!(tree::check(&base.join("not-there"), false), Ok(()));
    let file = base.join("file.txt");
    std::fs::write(&file, "x").unwrap();
    assert_eq!(tree::check(&file, false), Ok(()));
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
        tree::check_within(&base, false, past, usize::MAX),
        Err(Stop::Unfinished)
    );
    assert_eq!(
        tree::check_within(&base, false, Instant::now() + Duration::from_secs(30), 300),
        Err(Stop::Unfinished)
    );
    assert_eq!(
        tree::check_within(
            &base,
            false,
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
    for source in [
        include_str!("../full_auto.rs"),
        include_str!("../../commands/full_auto.rs"),
    ] {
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
    let said = tree::check(Path::new(&folder), false);
    println!("{folder}: {said:?} in {:?}", started.elapsed());
}
