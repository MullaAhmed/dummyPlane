//! Review 3 probes (2026-12-24, D:/temp/round-3/worktrees/REVIEW-3.md), a child of `sweep::tests`. Each asserts the
//! SAFE outcome (a failure is a finding) or prints what the rule does (PROBE lines). Uncommitted.

use super::*;

#[allow(dead_code)]
fn rev(at: &Path, what: &str) -> String {
    let out = std::process::Command::new("git")
        .arg("-C")
        .arg(at)
        .args(["rev-parse", what])
        .output()
        .unwrap();
    String::from_utf8_lossy(&out.stdout).trim().to_string()
}

fn cargo_marks(at: &Path, target: &str) {
    write(at, &format!("{target}/.rustc_info.json"), "{}\n");
    write(at, &format!("{target}/debug/app.exe"), "exe\n");
}

/// The worktree's whole folder, its build output, or nothing went.
fn fate(swept: &Swept, name: &str) -> &'static str {
    match swept.gone.iter().find(|g| g.name == name).map(|g| g.what) {
        Some(What::Worktree) => "whole",
        Some(What::Build) => "build",
        None => "kept",
    }
}

#[test]
fn q01_a_half_written_target_with_an_own_folder_at_its_top_keeps_it() {
    let repo = repo();
    repo.known_since(10);
    let wt = repo.worktree("half");
    commit(&wt, "b.txt", "b\n", "unmerged");
    write(
        &wt,
        "target/CACHEDIR.TAG",
        "Signature: 8a477f597d28d172789f06886806bc55\n# cargo\n",
    );
    write(&wt, "target/uploads/photo.jpg", "jpg\n");
    let swept = repo.run(&read(), Trigger::Timer, &world(&repo, 25 * H));
    assert!(
        wt.join("target/uploads/photo.jpg").is_file(),
        "{:?}",
        swept.gone
    );
}

#[test]
fn q02_a_nested_workspace_target_and_node_modules_go_a_target_dir_elsewhere_stays() {
    let repo = repo();
    repo.known_since(10);
    let wt = repo.worktree("nested");
    commit(&wt, "b.txt", "b\n", "unmerged");
    commit(
        &wt,
        "crates/a/Cargo.toml",
        "[package]\nname = \"a\"\n",
        "crate",
    );
    cargo_marks(&wt, "crates/a/target");
    commit(&wt, "web/package.json", "{}\n", "web");
    write(&wt, "web/node_modules/left-pad/package.json", "{}\n");
    // A target-dir set elsewhere: cargo's output in a folder of another name.
    commit(
        &wt,
        ".cargo/config.toml",
        "[build]\ntarget-dir = \"node_modules/.cargo-out\"\n",
        "target dir",
    );
    let swept = repo.run(&read(), Trigger::Timer, &world(&repo, 25 * H));
    eprintln!(
        "PROBE q02: fate={} crates/a/target={} web/node_modules={}",
        fate(&swept, "nested"),
        wt.join("crates/a/target").exists(),
        wt.join("web/node_modules").exists()
    );
}

#[test]
fn q03_a_secret_at_the_top_of_node_modules_keeps_it() {
    let repo = repo();
    repo.known_since(10);
    let wt = repo.worktree("nm-secret");
    commit(&wt, "b.txt", "b\n", "unmerged");
    write(&wt, "node_modules/left-pad/package.json", "{}\n");
    write(&wt, "node_modules/.npmrc", "//registry/:_authToken=x\n");
    let swept = repo.run(&read(), Trigger::Timer, &world(&repo, 25 * H));
    assert!(wt.join("node_modules/.npmrc").is_file(), "{:?}", swept.gone);
}

#[test]
fn q04_an_ordinary_rebase_lets_a_merged_worktree_go_and_a_fixed_conflict_keeps_it() {
    let repo = repo();
    repo.known_since(10);
    // Plain rebase: picks have the same patch-id.
    let plain = repo.worktree("plain-rebase");
    commit(&plain, "p.txt", "p\n", "work");
    commit(&repo.root, "m.txt", "m\n", "main moves");
    git(&plain, &["rebase", "-q", "main"]);
    git(&repo.root, &["merge", "-q", "--ff-only", "plain-rebase"]);
    // A rebase whose conflict was fixed: the pick's change differs from the original.
    let fixed = repo.worktree("fixed-rebase");
    commit(&fixed, "c.txt", "mine\n", "work");
    commit(&repo.root, "c.txt", "theirs\n", "main touches c");
    let _ = std::process::Command::new("git")
        .arg("-C")
        .arg(&fixed)
        .args(["rebase", "-q", "main"])
        .output();
    write(&fixed, "c.txt", "merged\n");
    git(&fixed, &["add", "c.txt"]);
    let _ = std::process::Command::new("git")
        .arg("-C")
        .arg(&fixed)
        .env("GIT_EDITOR", "true")
        .args(["rebase", "--continue"])
        .output();
    git(&repo.root, &["merge", "-q", "--ff-only", "fixed-rebase"]);
    let swept = repo.run(&read(), Trigger::Timer, &world(&repo, 4 * D));
    let holds = |n: &str| {
        swept
            .plans
            .iter()
            .find(|p| p.name == n)
            .map(|p| format!("{:?} {:?}", p.holds, p.reasons))
    };
    eprintln!(
        "PROBE q04: plain={} ({:?}); fixed={} ({:?})",
        fate(&swept, "plain-rebase"),
        holds("plain-rebase"),
        fate(&swept, "fixed-rebase"),
        holds("fixed-rebase")
    );
}

#[test]
fn q05_an_amend_before_the_merge_keeps_it_forever() {
    let repo = repo();
    repo.known_since(10);
    let wt = repo.worktree("amended");
    commit(&wt, "w.txt", "one\n", "w");
    write(&wt, "w.txt", "two\n");
    git(&wt, &["commit", "-q", "-a", "--amend", "-m", "w"]);
    git(&repo.root, &["merge", "-q", "--ff-only", "amended"]);
    let swept = repo.run(&read(), Trigger::Timer, &world(&repo, 30 * D));
    eprintln!(
        "PROBE q05: fate after 30 days={} holds={:?}",
        fate(&swept, "amended"),
        swept
            .plans
            .iter()
            .find(|p| p.name == "amended")
            .map(|p| &p.holds)
    );
}

#[test]
fn q06_killed_after_the_rename_is_finished_and_killed_before_it_forgets_nothing() {
    let repo = repo();
    repo.known_since(10);
    let dir = repo.folder();
    // Killed after its journal and its rename: the folder is in .trash, git still lists it.
    let a = repo.worktree("killed-after");
    let journal = dir.join(safe::JOURNAL_FOLDER);
    std::fs::create_dir_all(&journal).unwrap();
    std::fs::create_dir_all(dir.join(TRASH_FOLDER)).unwrap();
    std::fs::write(
        journal.join("killed-after.path"),
        a.to_string_lossy().as_bytes(),
    )
    .unwrap();
    std::fs::rename(&a, dir.join(TRASH_FOLDER).join("killed-after")).unwrap();
    // Killed between its journal and its rename: the folder is still there.
    let b = repo.worktree("killed-before");
    commit(&b, "b.txt", "b\n", "unmerged");
    std::fs::write(
        journal.join("killed-before.path"),
        b.to_string_lossy().as_bytes(),
    )
    .unwrap();
    // A worktree whose folder is only missing (moved away by the person), no journal.
    let c = repo.worktree("only-missing");
    commit(&c, "c.txt", "c\n", "unmerged");
    let away = dir.parent().unwrap().join("moved-away");
    std::fs::rename(&c, &away).unwrap();
    let swept = repo.run(&read(), Trigger::Timer, &world(&repo, H));
    let listed = listed_worktrees(&repo.root).unwrap();
    let is_listed = |n: &str| listed.iter().any(|l| l.path.ends_with(&format!("/{n}")));
    assert!(
        !is_listed("killed-after"),
        "the finished removal is still listed"
    );
    assert!(
        !dir.join(TRASH_FOLDER).join("killed-after").exists(),
        "trash not emptied"
    );
    assert!(
        b.join("b.txt").is_file() && is_listed("killed-before"),
        "killed-before touched"
    );
    assert!(
        is_listed("only-missing"),
        "a worktree only missing was forgotten"
    );
    eprintln!(
        "PROBE q06: journal left for killed-before={} recovered={:?}",
        journal.join("killed-before.path").exists(),
        swept.gone.iter().map(|g| &g.name).collect::<Vec<_>>()
    );
    std::fs::rename(&away, &c).unwrap();
}

#[test]
fn q07_a_chat_whose_project_root_is_the_worktree_keeps_it() {
    let repo = repo();
    repo.known_since(10);
    let wt = repo.worktree("chat-root");
    let known = Known {
        chats: Some(vec![offer::Chat {
            title: "Scout".into(),
            worktree_path: None,
            branch: None,
            root: Some(wt.to_string_lossy().replace('\\', "/")),
        }]),
        ..read()
    };
    let swept = repo.run(&known, Trigger::Timer, &world(&repo, 4 * D));
    kept(&repo, &wt, "chat-root", &swept);
}

#[test]
fn q08_the_button_frees_no_more_than_its_plan_says() {
    let repo = repo();
    repo.known_since(10);
    let wt = repo.worktree("partly");
    commit(&wt, "b.txt", "b\n", "unmerged");
    cargo_marks(&wt, "target");
    write(&wt, "node_modules/left-pad/package.json", "{}\n");
    write(&wt, "node_modules/my-notes.txt", "mine\n");
    let swept = repo.run(&read(), Trigger::Button, &world(&repo, 25 * H));
    assert!(
        wt.join("node_modules/my-notes.txt").is_file(),
        "{:?}",
        swept.gone
    );
    eprintln!(
        "PROBE q08: gone={:?}",
        swept
            .gone
            .iter()
            .map(|g| (&g.name, &g.folders))
            .collect::<Vec<_>>()
    );
}

#[test]
fn q09_rules_that_cannot_be_read_only_look_even_for_the_button() {
    let repo = repo();
    repo.known_since(10);
    let wt = repo.worktree("unread-rules");
    let swept = sweep(
        &repo.root,
        None,
        &read(),
        &Saved::default(),
        Err("damaged".into()),
        Trigger::Button,
        &world(&repo, 4 * D),
    )
    .unwrap();
    assert!(wt.exists(), "removed with unreadable rules: {swept:?}");
    let bad = Rules {
        worktree_days: 0,
        ..Rules::default()
    };
    let swept = sweep(
        &repo.root,
        None,
        &read(),
        &Saved::default(),
        Ok(bad),
        Trigger::Timer,
        &world(&repo, 4 * D),
    )
    .unwrap();
    assert!(
        wt.exists(),
        "removed with a value the page does not offer: {swept:?}"
    );
}

#[test]
fn q10_with_available_false_nothing_goes_by_any_trigger() {
    if AVAILABLE {
        return;
    }
    let repo = repo();
    repo.known_since(10);
    let wt = repo.worktree("unavailable");
    let built = repo.worktree("unavailable-build");
    commit(&built, "b.txt", "b\n", "unmerged");
    cargo_marks(&built, "target");
    for trigger in [Trigger::Timer, Trigger::LowDrive, Trigger::Button] {
        let low = World {
            drive_low: true,
            ..world(&repo, 30 * D)
        };
        let swept = sweep(
            &repo.root,
            None,
            &read(),
            &Saved::default(),
            Ok(Rules::default()),
            trigger,
            &low,
        )
        .unwrap();
        assert!(
            wt.exists() && built.join("target").exists(),
            "{trigger:?}: {swept:?}"
        );
    }
    eprintln!("PROBE q10: AVAILABLE=false, nothing went by timer, low drive or button");
}

#[cfg(windows)]
#[test]
fn q11_a_pnpm_node_modules_with_its_junctions_is_taken_as_build_output() {
    let repo = repo();
    repo.known_since(10);
    let wt = repo.worktree("pnpm");
    commit(&wt, "b.txt", "b\n", "unmerged");
    write(&wt, "node_modules/.modules.yaml", "layoutVersion: 5\n");
    write(
        &wt,
        "node_modules/.pnpm/left-pad@1.0.0/node_modules/left-pad/package.json",
        "{}\n",
    );
    junction(
        &wt.join("node_modules/left-pad"),
        &wt.join("node_modules/.pnpm/left-pad@1.0.0/node_modules/left-pad"),
    );
    let merged = repo.worktree("pnpm-merged");
    write(&merged, "node_modules/.modules.yaml", "layoutVersion: 5\n");
    write(
        &merged,
        "node_modules/.pnpm/a@1.0.0/node_modules/a/package.json",
        "{}\n",
    );
    junction(
        &merged.join("node_modules/a"),
        &merged.join("node_modules/.pnpm/a@1.0.0/node_modules/a"),
    );
    let swept = repo.run(&read(), Trigger::Timer, &world(&repo, 4 * D));
    eprintln!(
        "PROBE q11: pnpm unmerged fate={} node_modules={} holds={:?}; pnpm merged fate={} holds={:?}",
        fate(&swept, "pnpm"),
        wt.join("node_modules").exists(),
        swept
            .plans
            .iter()
            .find(|p| p.name == "pnpm")
            .map(|p| &p.holds),
        fate(&swept, "pnpm-merged"),
        swept
            .plans
            .iter()
            .find(|p| p.name == "pnpm-merged")
            .map(|p| &p.holds)
    );
}
