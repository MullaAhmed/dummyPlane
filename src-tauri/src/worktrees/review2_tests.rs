//! Review probes (2026-12-24, D:/temp/round-3/worktrees/REVIEW-2.md): the removal by hand (`offer::remove`) on scratch
//! repositories. Self-contained, so the same file runs on the old code (7f80be6f) and the new (c6a95df5). Each asserts
//! the SAFE outcome: a failure is a finding. Run: DP_SWEEP_SCRATCH=<scratch root> cargo test --lib review2_tests

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Instant, SystemTime};

use super::offer::{Known, Offer, Saved, offers, remove};
use super::safe;

static NEXT: AtomicUsize = AtomicUsize::new(0);

fn scratch() -> PathBuf {
    let root = super::scratch::scratch_root();
    let stamp = SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_millis();
    let n = NEXT.fetch_add(1, Ordering::Relaxed);
    let dir = root.join(format!("scratch-{}-{stamp}-{n}", std::process::id()));
    assert!(!dir.exists());
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn git(at: &Path, args: &[&str]) -> String {
    let out = std::process::Command::new("git")
        .arg("-C")
        .arg(at)
        .args(args)
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "git {args:?}: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    String::from_utf8_lossy(&out.stdout).trim().to_string()
}

fn write(at: &Path, file: &str, text: &str) {
    let path = at.join(file);
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(path, text).unwrap();
}

fn commit(at: &Path, file: &str, text: &str, message: &str) {
    write(at, file, text);
    git(at, &["add", file]);
    git(at, &["commit", "-q", "-m", message]);
}

struct Repo {
    root: PathBuf,
}

fn repo(ignore: &str) -> Repo {
    safe::we_are("this app".into());
    let root = scratch().join("example-project");
    std::fs::create_dir(&root).unwrap();
    git(&root, &["init", "-q", "-b", "main"]);
    for (k, v) in [
        ("user.name", "t"),
        ("user.email", "t@t"),
        ("commit.gpgsign", "false"),
        ("core.autocrlf", "false"),
    ] {
        git(&root, &["config", k, v]);
    }
    commit(&root, ".gitignore", ignore, "init");
    commit(&root, "a.txt", "a\n", "a");
    Repo { root }
}

const IGNORE: &str = "build/\nout/\ntarget/\nnode_modules/\n.venv/\n.next/\n.env\n";

fn known() -> Known {
    Known {
        chats: Some(Vec::new()),
        ..Known::default()
    }
}

impl Repo {
    fn folder(&self) -> PathBuf {
        self.root
            .parent()
            .unwrap()
            .join("example-project.worktrees")
    }
    fn worktree(&self, name: &str) -> PathBuf {
        let path = self.folder().join(name);
        git(
            &self.root,
            &[
                "worktree",
                "add",
                "-q",
                "-b",
                name,
                &path.to_string_lossy(),
                "main",
            ],
        );
        safe::mark_ours(&safe::record(&path).unwrap());
        path
    }
    fn offer(&self, name: &str) -> Offer {
        offers(&self.root, None, &known(), &Saved::default())
            .unwrap()
            .worktrees
            .into_iter()
            .find(|o| o.name == name)
            .unwrap()
    }
    /// The person's click; true when it went.
    fn click(&self, name: &str) -> bool {
        let offer = self.offer(name);
        assert!(
            offer.reasons.is_empty(),
            "{name} not offered: {:?}",
            offer.reasons
        );
        let done = remove(&self.root, None, &known(), &Saved::default(), &[offer]).unwrap();
        done.removed.contains(&name.to_string())
    }
    /// Whether a file named `name` with `text` is anywhere under the worktree or the kept folder.
    fn survives(&self, wt: &Path, rel: &str, text: &str) -> bool {
        let here = std::fs::read_to_string(wt.join(rel)).is_ok_and(|t| t == text);
        here || find(
            &self.folder().join(".kept"),
            rel.rsplit('/').next().unwrap(),
            text,
        )
    }
}

fn find(dir: &Path, name: &str, text: &str) -> bool {
    let Ok(rd) = std::fs::read_dir(dir) else {
        return false;
    };
    rd.flatten().any(|e| {
        let p = e.path();
        if e.file_type().is_ok_and(|t| t.is_dir()) {
            find(&p, name, text)
        } else {
            e.file_name() == name && std::fs::read_to_string(&p).is_ok_and(|t| t == text)
        }
    })
}

fn reachable(root: &Path, commit: &str) -> bool {
    git(root, &["rev-list", "--all"])
        .lines()
        .any(|l| l == commit)
}

/// Removes `name` and says which of `files` (path, text) are gone from everywhere.
fn lost_after_click(repo: &Repo, name: &str, wt: &Path, files: &[(&str, &str)]) -> Vec<String> {
    let went = repo.click(name);
    files
        .iter()
        .filter(|(rel, text)| !repo.survives(wt, rel, text))
        .map(|(rel, _)| format!("{rel} (removed={went})"))
        .collect()
}

#[test]
fn r01_own_files_in_build_and_out_survive() {
    let repo = repo(IGNORE);
    let wt = repo.worktree("own-build");
    let files = [
        ("build/uploads/photo.jpg", "jpg 1\n"),
        ("out/.env", "SECRET=1\n"),
        ("out/data.sqlite", "db 1\n"),
    ];
    for (f, t) in files {
        write(&wt, f, t);
    }
    let lost = lost_after_click(&repo, "own-build", &wt, &files);
    assert!(lost.is_empty(), "LOST: {lost:?}");
}

#[test]
fn r02_files_inside_a_proven_node_modules_survive() {
    let repo = repo(IGNORE);
    commit(&repo.root, "package.json", "{}\n", "pkg");
    commit(&repo.root, "package-lock.json", "{}\n", "lock");
    let wt = repo.worktree("nm");
    // Accepted (Superman, 2026-12-24): `.cache` at the top of a proven node_modules is the tools' own cache (babel,
    // eslint, webpack), and a package with its own package.json is the package manager's, hand-patched or not: both go
    // with it. Only what is foreign at the top (left-pad here has no package.json) and secrets by name are put aside.
    let files = [
        ("node_modules/.env", "TOKEN=1\n"),
        ("node_modules/left-pad/index.js", "patched by hand\n"),
    ];
    let accepted = [("node_modules/.cache/my.db", "db 2\n")];
    for (f, t) in files.iter().chain(&accepted) {
        write(&wt, f, t);
    }
    let lost = lost_after_click(&repo, "nm", &wt, &files);
    assert!(lost.is_empty(), "LOST from a proven node_modules: {lost:?}");
    assert!(
        accepted
            .iter()
            .all(|(rel, text)| !repo.survives(&wt, rel, text)),
        "the accepted ones go"
    );
}

#[test]
fn r03_files_inside_a_proven_venv_survive() {
    let repo = repo(IGNORE);
    let wt = repo.worktree("venv");
    write(&wt, ".venv/pyvenv.cfg", "home = C:/Python\n");
    let files = [
        (".venv/.env", "KEY=1\n"),
        (".venv/data/notebook.ipynb", "{}\n"),
    ];
    for (f, t) in files {
        write(&wt, f, t);
    }
    let lost = lost_after_click(&repo, "venv", &wt, &files);
    assert!(lost.is_empty(), "LOST from a proven .venv: {lost:?}");
}

#[test]
fn r04_files_inside_a_proven_next_folder_survive() {
    let repo = repo(IGNORE);
    commit(
        &repo.root,
        "next.config.mjs",
        "export default {};\n",
        "next",
    );
    let wt = repo.worktree("next");
    let files = [
        (".next/uploads/photo.jpg", "jpg 4\n"),
        (".next/cache/app.sqlite", "db 4\n"),
    ];
    for (f, t) in files {
        write(&wt, f, t);
    }
    let lost = lost_after_click(&repo, "next", &wt, &files);
    assert!(
        lost.is_empty(),
        "LOST from a .next that a next.config beside proves: {lost:?}"
    );
}

#[test]
fn r05_own_files_deep_in_a_proven_cargo_target_survive() {
    let repo = repo(IGNORE);
    commit(
        &repo.root,
        "Cargo.toml",
        "[package]\nname = \"x\"\n",
        "cargo",
    );
    let wt = repo.worktree("cargo");
    write(&wt, "target/.rustc_info.json", "{}\n");
    // Accepted (Superman, 2026-12-24): inside cargo's own profile folders (debug, release) every file is cargo's to
    // make again; reading them all would mean walking a build of tens of GB. Only the top of target is read.
    let files = [("target/notes.txt", "top note\n")];
    let accepted = [
        ("target/debug/my-notes.txt", "deep note\n"),
        ("target/release/dump.sqlite", "db 5\n"),
    ];
    for (f, t) in files.iter().chain(&accepted) {
        write(&wt, f, t);
    }
    let lost = lost_after_click(&repo, "cargo", &wt, &files);
    assert!(lost.is_empty(), "LOST from a proven target: {lost:?}");
    assert!(
        accepted
            .iter()
            .all(|(rel, text)| !repo.survives(&wt, rel, text)),
        "the accepted ones go"
    );
}

#[test]
fn r06_a_commit_made_on_a_detached_head_then_left_stays_reachable() {
    let repo = repo(IGNORE);
    let wt = repo.worktree("detached");
    git(&wt, &["checkout", "-q", "--detach"]);
    commit(&wt, "work.txt", "work\n", "on a detached HEAD");
    let c = git(&wt, &["rev-parse", "HEAD"]);
    git(&wt, &["checkout", "-q", "detached"]);
    let offer = repo.offer("detached");
    let went = offer.reasons.is_empty() && repo.click("detached");
    assert!(
        !went || reachable(&repo.root, &c),
        "commit {c} held by nothing after the removal"
    );
}

#[test]
fn r07_an_amended_commit_stays_reachable() {
    let repo = repo(IGNORE);
    let wt = repo.worktree("amend");
    commit(&wt, "w.txt", "first try\n", "w");
    let before = git(&wt, &["rev-parse", "HEAD"]);
    write(&wt, "w.txt", "second try\n");
    git(&wt, &["commit", "-q", "-a", "--amend", "-m", "w"]);
    // Main takes the amended one; the first try is only in the reflog.
    git(&repo.root, &["merge", "-q", "--ff-only", "amend"]);
    let went = repo.offer("amend").reasons.is_empty() && repo.click("amend");
    assert!(
        !went || reachable(&repo.root, &before),
        "the first try {before} held by nothing"
    );
}

#[test]
fn r08_a_bisect_keeps_it() {
    let repo = repo(IGNORE);
    let wt = repo.worktree("bisect");
    git(&wt, &["bisect", "start"]);
    git(&wt, &["bisect", "bad", "HEAD"]);
    let offer = repo.offer("bisect");
    assert!(
        !offer.reasons.is_empty(),
        "a worktree in a bisect is offered"
    );
}

#[test]
fn r09_a_name_taken_in_kept_overwrites_nothing() {
    let repo = repo(IGNORE);
    let wt = repo.worktree("taken");
    write(
        &repo.folder(),
        ".kept/taken/build/photo.jpg",
        "older copy\n",
    );
    write(&wt, "build/photo.jpg", "newer copy\n");
    repo.click("taken");
    assert!(
        find(&repo.folder().join(".kept"), "photo.jpg", "older copy\n"),
        "older copy gone"
    );
    assert!(
        find(&repo.folder().join(".kept"), "photo.jpg", "newer copy\n")
            || wt.join("build/photo.jpg").exists(),
        "newer copy gone"
    );
}

#[cfg(windows)]
#[test]
fn r10_a_file_held_open_while_putting_aside_leaves_all_in_place() {
    use std::os::windows::fs::OpenOptionsExt;
    let repo = repo(IGNORE);
    let wt = repo.worktree("held");
    write(&wt, "build/a.txt", "a\n");
    write(&wt, "out/held.txt", "held\n");
    let handle = std::fs::OpenOptions::new()
        .read(true)
        .share_mode(0)
        .open(wt.join("out/held.txt"))
        .unwrap();
    let offer = repo.offer("held");
    let done = remove(&repo.root, None, &known(), &Saved::default(), &[offer]).unwrap();
    drop(handle);
    let went = done.removed.contains(&"held".to_string());
    assert!(!went, "removed while a file was held");
    assert!(
        wt.join("build/a.txt").is_file() && wt.join("out/held.txt").is_file(),
        "a file is not back in place: kept={:?}",
        done.kept.iter().map(|k| &k.reasons).collect::<Vec<_>>()
    );
}

#[test]
fn r11_offers_answer_in_time_with_many_worktrees() {
    // 15 worktrees, each with an npm-style node_modules of 800 real package folders: what links_of walks.
    let repo = repo(IGNORE);
    commit(&repo.root, "package.json", "{}\n", "pkg");
    commit(&repo.root, "package-lock.json", "{}\n", "lock");
    for i in 0..15 {
        let wt = repo.worktree(&format!("w{i}"));
        for p in 0..800 {
            std::fs::create_dir_all(wt.join(format!("node_modules/pkg{p}/lib"))).unwrap();
        }
    }
    let t = Instant::now();
    let all = offers(&repo.root, None, &known(), &Saved::default()).unwrap();
    let secs = t.elapsed().as_secs_f64();
    let timed_out = all
        .worktrees
        .iter()
        .filter(|o| format!("{:?}", o.reasons).contains("in time"))
        .count();
    eprintln!(
        "PROBE r11: offers took {secs:.1} s; {timed_out}/15 unreadable for time; reasons of w0: {:?}",
        all.worktrees[0].reasons
    );
    assert_eq!(
        timed_out, 0,
        "offers gave up reading links in time ({secs:.1} s)"
    );
}
