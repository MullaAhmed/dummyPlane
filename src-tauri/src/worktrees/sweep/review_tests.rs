//! Review probes (2026-12-24): each asserts the SAFE outcome; a failure is a finding of D:/temp/round-3/worktrees/REVIEW.md.
//! A child of `tests`, so its scratch helpers serve. Run: DP_SWEEP_SCRATCH=<scratch> cargo test --lib review_tests

use super::*;

fn rev(at: &Path, what: &str) -> String {
    let out = std::process::Command::new("git")
        .arg("-C")
        .arg(at)
        .args(["rev-parse", what])
        .output()
        .unwrap();
    String::from_utf8_lossy(&out.stdout).trim().to_string()
}

/// Whether any ref (branch, tag, stash, notes, remote) or the branch reflogs still reach `commit`.
fn reachable(root: &Path, commit: &str) -> bool {
    let out = std::process::Command::new("git")
        .arg("-C")
        .arg(root)
        .args(["rev-list", "--all", "--reflog"])
        .output()
        .unwrap();
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .any(|l| l == commit)
}

fn ignore_more(repo: &Repo) {
    commit(
        &repo.root,
        ".gitignore",
        "target/\nnode_modules/\n.env\nnotes/\nout/\nbuild/\ncoverage/\n.cache/\n.venv/\n",
        "ignore more",
    );
}

#[test]
fn probe_build_output_keeps_user_data_in_a_disposable_named_folder() {
    let repo = repo();
    ignore_more(&repo);
    repo.known_since(10);
    let wt = repo.worktree("unmerged-data");
    commit(&wt, "b.txt", "b\n", "unmerged work");
    write(&wt, "out/.env", "SECRET=1\n");
    write(&wt, "build/uploads/photo.jpg", "jpg\n");
    write(&wt, "coverage/my.sqlite", "db\n");
    write(&wt, ".cache/models/model.bin", "weights\n");
    write(&wt, "target/notes-by-hand.txt", "hand\n");
    let swept = repo.run(&read(), Trigger::Timer, &world(&repo, 25 * H));
    let lost: Vec<&str> = [
        "out/.env",
        "build/uploads/photo.jpg",
        "coverage/my.sqlite",
        ".cache/models/model.bin",
        "target/notes-by-hand.txt",
    ]
    .into_iter()
    .filter(|f| !wt.join(f).exists())
    .collect();
    assert!(
        lost.is_empty(),
        "LOST after 25 h on a worktree with unmerged work: {lost:?}\n{:?}",
        swept.gone
    );
}

#[test]
fn probe_whole_worktree_keeps_env_inside_out_folder() {
    let repo = repo();
    ignore_more(&repo);
    repo.known_since(10);
    let wt = repo.worktree("merged-env");
    write(&wt, "out/.env", "SECRET=1\n");
    let swept = repo.run(&read(), Trigger::Timer, &world(&repo, 4 * D));
    let kept_somewhere =
        wt.join("out/.env").exists() || walk_has(&repo.folder().join(".kept"), ".env");
    assert!(
        kept_somewhere,
        "out/.env deleted with the worktree, not kept aside: gone={:?}",
        swept.gone.iter().map(|g| &g.name).collect::<Vec<_>>()
    );
}

fn walk_has(dir: &Path, name: &str) -> bool {
    let Ok(rd) = std::fs::read_dir(dir) else {
        return false;
    };
    rd.flatten().any(|e| {
        e.file_name() == name
            || (e.file_type().is_ok_and(|t| t.is_dir()) && walk_has(&e.path(), name))
    })
}

#[test]
fn probe_commits_only_in_the_worktree_head_reflog_survive() {
    let repo = repo();
    repo.known_since(10);
    let wt = repo.worktree("detached-work");
    git(&wt, &["checkout", "-q", "--detach"]);
    commit(&wt, "lost.txt", "work\n", "made on a detached HEAD");
    let c = rev(&wt, "HEAD");
    git(&wt, &["checkout", "-q", "detached-work"]);
    let swept = repo.run(&read(), Trigger::Timer, &world(&repo, 4 * D));
    let removed = !wt.exists();
    assert!(
        !removed || reachable(&repo.root, &c),
        "worktree removed and commit {c} reachable from nothing (gc will delete it): {:?}",
        swept.gone.iter().map(|g| &g.name).collect::<Vec<_>>()
    );
}

#[test]
fn probe_per_worktree_ref_survives() {
    let repo = repo();
    repo.known_since(10);
    let wt = repo.worktree("wt-ref");
    git(&wt, &["checkout", "-q", "--detach"]);
    commit(&wt, "keep.txt", "work\n", "kept by refs/worktree only");
    let c = rev(&wt, "HEAD");
    git(&wt, &["update-ref", "refs/worktree/mine", &c]);
    git(&wt, &["checkout", "-q", "wt-ref"]);
    let _ = repo.run(&read(), Trigger::Timer, &world(&repo, 4 * D));
    assert!(
        wt.exists() || reachable(&repo.root, &c),
        "refs/worktree/mine's commit {c} lost with the worktree"
    );
}

#[test]
fn probe_bisect_under_way_keeps_the_worktree() {
    let repo = repo();
    repo.known_since(10);
    let wt = repo.worktree("bisecting");
    git(&wt, &["bisect", "start"]);
    git(&wt, &["bisect", "bad", "HEAD"]);
    let _ = repo.run(&read(), Trigger::Timer, &world(&repo, 4 * D));
    assert!(
        wt.exists(),
        "a worktree in the middle of a bisect was removed"
    );
}

#[test]
fn probe_stash_survives() {
    let repo = repo();
    repo.known_since(10);
    let wt = repo.worktree("stashed");
    write(&wt, "a.txt", "changed\n");
    git(&wt, &["stash", "-q"]);
    let s = rev(&wt, "refs/stash");
    let _ = repo.run(&read(), Trigger::Timer, &world(&repo, 4 * D));
    assert!(reachable(&repo.root, &s), "stash lost");
}

#[test]
fn probe_squash_merged_then_more_commits_is_kept() {
    let repo = repo();
    repo.known_since(10);
    let wt = repo.worktree("squashed");
    commit(&wt, "s.txt", "s\n", "work");
    git(&repo.root, &["merge", "-q", "--squash", "squashed"]);
    git(&repo.root, &["commit", "-q", "-m", "squash"]);
    commit(&wt, "later.txt", "later\n", "after the squash");
    let _ = repo.run(&read(), Trigger::Timer, &world(&repo, 4 * D));
    assert!(
        wt.join("later.txt").exists(),
        "squash-merged worktree with later commits removed"
    );
}

#[cfg(windows)]
#[test]
fn probe_build_output_another_worktree_links_into_is_kept() {
    let repo = repo();
    repo.known_since(10);
    let a = repo.worktree("donor");
    commit(&a, "b.txt", "b\n", "unmerged");
    write(&a, "node_modules/pkg/index.js", "x\n");
    let b = repo.worktree("borrower");
    commit(&b, "c.txt", "c\n", "unmerged");
    junction(&b.join("node_modules"), &a.join("node_modules"));
    // The borrower is used now; the donor rests.
    let now = SystemTime::now() + Duration::from_secs(25 * H);
    clock::saw(&safe::record(&b).unwrap(), now);
    let swept = repo.run(
        &read(),
        Trigger::Timer,
        &World {
            now,
            ..world(&repo, 0)
        },
    );
    assert!(
        b.join("node_modules/pkg/index.js").exists(),
        "a used worktree's node_modules (a junction into a resting one) broke: {:?}",
        swept.gone
    );
}

#[test]
fn probe_a_branch_with_no_commits_of_its_own_is_not_called_merged() {
    let repo = repo();
    repo.known_since(10);
    let wt = repo.worktree("never-committed");
    let swept = repo.run(&read(), Trigger::Timer, &world(&repo, 4 * D));
    // Not a loss (the branch stays); records what the rule does.
    eprintln!(
        "PROBE never-committed: removed={} plan={:?}",
        !wt.exists(),
        swept
            .gone
            .iter()
            .map(|g| (&g.name, &g.base))
            .collect::<Vec<_>>()
    );
}

#[test]
fn probe_base_branch_reset_away_keeps_it() {
    let repo = repo();
    repo.known_since(10);
    git(&repo.root, &["branch", "feature-base", "main"]);
    let path = repo.folder().join("on-feature");
    git(
        &repo.root,
        &[
            "worktree",
            "add",
            "-q",
            "-b",
            "on-feature",
            &path.to_string_lossy(),
            "feature-base",
        ],
    );
    let record = safe::record(&path).unwrap();
    safe::mark_ours(&record);
    clock::mark_base(&record, "feature-base");
    clock::saw(&record, SystemTime::now());
    commit(&path, "f.txt", "f\n", "feature work");
    // The base takes the work, then is force-moved back (a rebase, a reset).
    git(&repo.root, &["branch", "-f", "feature-base", "on-feature"]);
    git(&repo.root, &["branch", "-f", "feature-base", "main"]);
    let _ = repo.run(&read(), Trigger::Timer, &world(&repo, 4 * D));
    assert!(
        path.join("f.txt").exists(),
        "kept? removed although no branch but its own has its work"
    );
}
