//! What a removal of a worktree keeps, by hand (`offer::remove`) and by a mission's clean-up (`mission::clean_leftovers`),
//! on scratch repositories only (`scratch`): only a folder a tool is proven to have made goes; anything else ignored is
//! put aside; commits nothing else holds keep the worktree, or are kept under a ref of ours; a link of another checkout
//! into it keeps it.

use std::path::{Path, PathBuf};

use super::offer::{Known, Offer, Reason, Saved, offers, remove};
use super::safe;
use super::scratch::scratch;
use crate::git::test_repos::git;

const CARGO_TAG: &str = "Signature: 8a477f597d28d172789f06886806bc55\n# This file is a cache directory tag created by cargo.\n";

struct Repo {
    root: PathBuf,
    outside: PathBuf,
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

fn out(at: &Path, args: &[&str]) -> String {
    let done = std::process::Command::new("git")
        .arg("-C")
        .arg(at)
        .args(args)
        .output()
        .unwrap();
    String::from_utf8_lossy(&done.stdout).trim().to_string()
}

fn repo() -> Repo {
    safe::we_are("this app".into());
    let dir = scratch();
    let root = dir.join("example-project");
    std::fs::create_dir(&root).unwrap();
    git(&root, &["init", "-q", "-b", "main"]);
    for (key, value) in [
        ("user.name", "t"),
        ("user.email", "t@t"),
        ("commit.gpgsign", "false"),
        ("core.autocrlf", "false"),
    ] {
        git(&root, &["config", key, value]);
    }
    commit(
        &root,
        ".gitignore",
        "build/\ndist/\ntarget/\nnode_modules/\n__pycache__/\n.venv/\n.env\n",
        "init",
    );
    commit(&root, "a.txt", "a\n", "a");
    let outside = dir.join("outside");
    write(&outside, "precious.txt", "keep me\n");
    Repo { root, outside }
}

fn read() -> Known {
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

    fn worktree_on(&self, name: &str, branch: &str) -> PathBuf {
        let path = self.folder().join(name);
        git(
            &self.root,
            &[
                "worktree",
                "add",
                "-q",
                "-b",
                branch,
                &path.to_string_lossy(),
                "main",
            ],
        );
        safe::mark_ours(&safe::record(&path).unwrap());
        path
    }

    fn worktree(&self, name: &str) -> PathBuf {
        self.worktree_on(name, name)
    }

    fn offer(&self, name: &str) -> Offer {
        offers(&self.root, None, &read(), &Saved::default())
            .unwrap()
            .worktrees
            .into_iter()
            .find(|o| o.name == name)
            .unwrap()
    }

    /// The person's click on `name`, as it is offered now.
    fn click(&self, name: &str) -> super::offer::Removal {
        remove(
            &self.root,
            None,
            &read(),
            &Saved::default(),
            &[self.offer(name)],
        )
        .unwrap()
    }

    fn kept(&self, name: &str) -> PathBuf {
        self.folder().join(safe::KEPT_FOLDER).join(name)
    }
}

// ---- Files in folders no tool is proven to have made. ----

#[test]
fn own_files_in_a_folder_named_build_are_put_aside_not_deleted() {
    let repo = repo();
    let path = repo.worktree("photos");
    write(&path, "build/photo.jpg", "a photo\n");
    write(&path, "build/notes/plan.md", "mine\n");
    let done = repo.click("photos");
    assert_eq!(done.removed, ["photos"], "{done:#?}");
    assert_eq!(
        std::fs::read_to_string(repo.kept("photos").join("build/photo.jpg")).unwrap(),
        "a photo\n"
    );
    assert!(repo.kept("photos").join("build/notes/plan.md").is_file());
}

#[test]
fn a_dist_folder_nothing_proves_is_put_aside_whole() {
    let repo = repo();
    let path = repo.worktree("dist");
    write(&path, "dist/app.js", "built? who knows\n");
    write(&path, "dist/data.db", "a database\n");
    let done = repo.click("dist");
    assert_eq!(done.removed, ["dist"], "{done:#?}");
    assert!(repo.kept("dist").join("dist/data.db").is_file());
    assert!(repo.kept("dist").join("dist/app.js").is_file());
}

#[test]
fn an_env_file_is_put_aside_even_when_the_project_has_the_same() {
    let repo = repo();
    write(&repo.root, ".env", "SECRET=1\n");
    let path = repo.worktree("env-copy");
    write(&path, ".env", "SECRET=1\n");
    let done = repo.click("env-copy");
    assert_eq!(done.removed, ["env-copy"], "{done:#?}");
    assert!(repo.kept("env-copy").join(".env").is_file());
}

// ---- Folders a tool is proven to have made. ----

fn cargo_project(repo: &Repo) {
    commit(
        &repo.root,
        "Cargo.toml",
        "[package]\nname = \"x\"\n",
        "cargo",
    );
}

#[test]
fn a_cargo_target_goes_but_what_is_foreign_in_it_and_secrets_are_put_aside() {
    let repo = repo();
    cargo_project(&repo);
    let path = repo.worktree("cargo");
    write(&path, "target/CACHEDIR.TAG", CARGO_TAG);
    write(&path, "target/debug/app.exe", "binary\n");
    write(&path, "target/debug/deps/libx.rlib", "lib\n");
    write(&path, "target/notes.md", "mine\n");
    write(&path, "target/.env", "SECRET=1\n");
    // Deep in cargo's own profile folders every file is cargo's: only the top of target is read.
    write(&path, "target/debug/.env", "SECRET=2\n");
    let offer = repo.offer("cargo");
    assert_eq!(offer.rebuildable, ["target/"], "{offer:#?}");
    let done = repo.click("cargo");
    assert_eq!(done.removed, ["cargo"], "{done:#?}");
    assert!(repo.kept("cargo").join("target/notes.md").is_file());
    assert!(repo.kept("cargo").join("target/.env").is_file());
    assert!(!repo.kept("cargo").join("target/debug").exists());
    assert!(!repo.kept("cargo").join("target/debug/app.exe").exists());
}

#[test]
fn a_target_without_cargo_beside_it_or_without_its_marks_is_put_aside() {
    let repo = repo();
    let path = repo.worktree("no-cargo");
    write(&path, "target/CACHEDIR.TAG", CARGO_TAG);
    write(&path, "target/game.sav", "my save\n");
    assert!(repo.offer("no-cargo").rebuildable.is_empty());
    repo.click("no-cargo");
    assert!(repo.kept("no-cargo").join("target/game.sav").is_file());
    let other = self::repo();
    cargo_project(&other);
    let path = other.worktree("no-marks");
    write(&path, "target/game.sav", "my save\n");
    assert!(other.offer("no-marks").rebuildable.is_empty());
    other.click("no-marks");
    assert!(other.kept("no-marks").join("target/game.sav").is_file());
}

#[test]
fn node_modules_goes_only_with_a_package_json_and_a_lockfile() {
    let repo = repo();
    commit(&repo.root, "package.json", "{}\n", "package");
    let bare = repo.worktree("no-lock");
    write(&bare, "node_modules/x/index.js", "x\n");
    assert!(repo.offer("no-lock").rebuildable.is_empty());
    repo.click("no-lock");
    assert!(
        repo.kept("no-lock")
            .join("node_modules/x/index.js")
            .is_file()
    );
    commit(&repo.root, "pnpm-lock.yaml", "lockfileVersion: 9\n", "lock");
    let locked = repo.worktree("locked");
    write(&locked, "node_modules/x/package.json", "{}\n");
    write(&locked, "node_modules/x/index.js", "x\n");
    assert_eq!(repo.offer("locked").rebuildable, ["node_modules/"]);
    repo.click("locked");
    assert!(!repo.kept("locked").exists());
}

#[test]
fn a_pycache_of_only_pyc_files_and_a_venv_with_its_config_go() {
    let repo = repo();
    let path = repo.worktree("py");
    write(&path, "src/__pycache__/a.cpython-312.pyc", "pyc\n");
    write(&path, "tools/__pycache__/b.pyc", "pyc\n");
    write(&path, "tools/__pycache__/notes.txt", "mine\n");
    write(&path, ".venv/pyvenv.cfg", "home = x\n");
    write(&path, ".venv/Lib/site.py", "x\n");
    let offer = repo.offer("py");
    assert_eq!(
        offer.rebuildable,
        [".venv/", "src/__pycache__/"],
        "{offer:#?}"
    );
    repo.click("py");
    assert!(
        repo.kept("py")
            .join("tools/__pycache__/notes.txt")
            .is_file()
    );
    assert!(!repo.kept("py").join("src/__pycache__").exists());
}

// ---- Links of other checkouts. ----

#[cfg(windows)]
fn junction(link: &Path, target: &Path) {
    use std::os::windows::process::CommandExt;
    let native = |p: &Path| p.to_string_lossy().replace('/', "\\");
    let done = std::process::Command::new("cmd")
        .creation_flags(0x0800_0000)
        .args(["/c", "mklink", "/J"])
        .arg(native(link))
        .arg(native(target))
        .output()
        .unwrap();
    assert!(
        done.status.success(),
        "{}",
        String::from_utf8_lossy(&done.stderr)
    );
}

#[cfg(windows)]
#[test]
fn a_link_of_another_checkout_into_a_worktree_keeps_it() {
    let repo = repo();
    commit(&repo.root, "package.json", "{}\n", "package");
    commit(&repo.root, "pnpm-lock.yaml", "lockfileVersion: 9\n", "lock");
    let path = repo.worktree("linked");
    write(&path, "node_modules/x/index.js", "x\n");
    std::fs::create_dir_all(repo.root.join("node_modules")).unwrap();
    junction(
        &repo.root.join("node_modules/x"),
        &path.join("node_modules/x"),
    );
    let offer = repo.offer("linked");
    assert!(
        offer
            .reasons
            .iter()
            .any(|r| matches!(r, Reason::LinkedFrom { .. })),
        "{offer:#?}"
    );
    // And a mission's clean-up keeps it too.
    let mission = repo.worktree_on("old-agent", "dummyplane/old-agent");
    std::fs::create_dir_all(repo.root.join("vendor")).unwrap();
    junction(&repo.root.join("vendor/old"), &mission);
    let done = crate::mission::clean_leftovers(
        &repo.root,
        &[],
        &[],
        &crate::mission::LeftoversChosen {
            worktrees: vec!["old-agent".into()],
            ..Default::default()
        },
    )
    .unwrap();
    assert!(mission.join("a.txt").is_file(), "{done:#?}");
    assert_eq!(
        std::fs::read_to_string(repo.outside.join("precious.txt")).unwrap(),
        "keep me\n"
    );
}

// ---- Commits. ----

#[test]
fn a_commit_only_a_worktree_ref_holds_keeps_it() {
    let repo = repo();
    let path = repo.worktree("held");
    commit(&path, "b.txt", "b\n", "saved aside");
    git(&path, &["update-ref", "refs/worktree/saved", "HEAD"]);
    git(&path, &["reset", "-q", "--hard", "HEAD~1"]);
    let offer = repo.offer("held");
    assert!(
        offer.reasons.contains(&Reason::LostCommits { commits: 1 }),
        "{offer:#?}"
    );
}

#[test]
fn a_commit_a_reset_left_in_the_reflog_is_kept_under_a_ref_of_ours() {
    let repo = repo();
    let path = repo.worktree("reset");
    commit(&path, "b.txt", "b\n", "work");
    let lost = out(&path, &["rev-parse", "HEAD"]);
    git(&path, &["reset", "-q", "--hard", "HEAD~1"]);
    assert_eq!(repo.offer("reset").kept_commits, 1);
    let done = repo.click("reset");
    assert_eq!(done.removed, ["reset"], "{done:#?}");
    let refs = &done.kept_refs[0].1;
    assert_eq!(out(&repo.root, &["rev-parse", &refs[0]]), lost);
}

#[test]
fn commits_a_rebase_superseded_are_not_kept_but_an_amended_one_is() {
    let repo = repo();
    let path = repo.worktree("rebased");
    commit(&path, "b.txt", "b\n", "mine");
    commit(&repo.root, "c.txt", "c\n", "theirs");
    git(&path, &["rebase", "-q", "main"]);
    git(&repo.root, &["merge", "-q", "--ff-only", "rebased"]);
    let offer = repo.offer("rebased");
    assert!(offer.reasons.is_empty(), "{offer:#?}");
    assert_eq!(offer.kept_commits, 0, "{offer:#?}");
    let amended = repo.worktree("amended");
    commit(&amended, "d.txt", "first\n", "draft");
    write(&amended, "d.txt", "second\n");
    git(&amended, &["commit", "-q", "-a", "--amend", "-m", "draft"]);
    git(&repo.root, &["merge", "-q", "--ff-only", "amended"]);
    assert_eq!(repo.offer("amended").kept_commits, 1);
}

#[test]
fn a_bisect_under_way_keeps_a_worktree() {
    let repo = repo();
    let path = repo.worktree("bisecting");
    commit(&path, "b.txt", "b\n", "b");
    git(&repo.root, &["merge", "-q", "--ff-only", "bisecting"]);
    git(&path, &["bisect", "start"]);
    assert!(repo.offer("bisecting").reasons.contains(&Reason::UnderWay));
}

#[test]
fn a_missions_cleanup_puts_aside_own_files_and_keeps_loose_commits() {
    let repo = repo();
    let path = repo.worktree_on("past-agent", "dummyplane/past-agent");
    write(&path, "build/photo.jpg", "a photo\n");
    commit(&path, "b.txt", "b\n", "work");
    git(&path, &["reset", "-q", "--hard", "HEAD~1"]);
    let done = crate::mission::clean_leftovers(
        &repo.root,
        &[],
        &[],
        &crate::mission::LeftoversChosen {
            worktrees: vec!["past-agent".into()],
            ..Default::default()
        },
    )
    .unwrap();
    assert!(
        done.removed.contains(&"past-agent".to_string()),
        "{done:#?}"
    );
    assert!(
        repo.kept("past-agent").join("build/photo.jpg").is_file(),
        "{done:#?}"
    );
    assert!(
        done.saved
            .iter()
            .any(|s| s.contains("refs/dummyplane/kept/past-agent")
                && s.contains("git branch rescued-past-agent-")),
        "{done:#?}"
    );
}

#[test]
fn a_proven_node_modules_venv_or_next_goes_but_foreign_entries_at_their_top_and_secrets_are_put_aside()
 {
    let repo = repo();
    commit(
        &repo.root,
        ".gitignore",
        "node_modules/\n.venv/\n.next/\n",
        "ignore",
    );
    commit(&repo.root, "package.json", "{}\n", "package");
    commit(&repo.root, "pnpm-lock.yaml", "lockfileVersion: 9\n", "lock");
    let path = repo.worktree("tools");
    write(&path, "node_modules/.pnpm/x/index.js", "x\n");
    write(&path, "node_modules/@scope/y/index.js", "y\n");
    write(&path, "node_modules/z/package.json", "{}\n");
    write(&path, "node_modules/my-data/rows.csv", "rows\n");
    write(&path, "node_modules/.env", "TOKEN=1\n");
    write(&path, ".venv/pyvenv.cfg", "home = C:/Python\n");
    write(&path, ".venv/Lib/site.py", "py\n");
    write(&path, ".venv/notebooks/a.ipynb", "{}\n");
    write(&path, ".next/BUILD_ID", "b\n");
    write(&path, ".next/cache/webpack/x.pack", "pack\n");
    write(&path, ".next/uploads/photo.jpg", "jpg\n");
    let offer = repo.offer("tools");
    assert_eq!(
        offer.rebuildable,
        [".next/", ".venv/", "node_modules/"],
        "{offer:#?}"
    );
    let done = repo.click("tools");
    assert_eq!(done.removed, ["tools"], "{done:#?}");
    let kept = repo.kept("tools");
    for own in [
        "node_modules/my-data/rows.csv",
        "node_modules/.env",
        ".venv/notebooks/a.ipynb",
        ".next/uploads/photo.jpg",
    ] {
        assert!(kept.join(own).is_file(), "{own}: {done:#?}");
    }
    for made in [
        "node_modules/.pnpm",
        "node_modules/z",
        ".venv/Lib",
        ".next/cache",
    ] {
        assert!(!kept.join(made).exists(), "{made}");
    }
}

#[test]
fn a_next_folder_is_proven_by_its_own_marks_not_by_a_config_beside_it() {
    let repo = repo();
    commit(&repo.root, ".gitignore", ".next/\n", "ignore");
    commit(
        &repo.root,
        "next.config.mjs",
        "export default {};\n",
        "next",
    );
    let path = repo.worktree("next");
    write(&path, ".next/cache/app.sqlite", "db\n");
    assert!(repo.offer("next").rebuildable.is_empty());
    repo.click("next");
    assert!(repo.kept("next").join(".next/cache/app.sqlite").is_file());
}

#[test]
fn a_checkout_whose_links_could_not_be_read_in_time_keeps_the_others_with_a_plain_reason() {
    let dir = scratch();
    let (main, slow, one) = (dir.join("main"), dir.join("slow"), dir.join("one"));
    let links = super::links::Links {
        found: Vec::new(),
        unread: vec![slow.clone()],
    };
    let why = super::links::into(&links, &one).unwrap_err();
    assert!(
        why.contains("could not be read in time: try again"),
        "{why}"
    );
    assert!(why.contains("slow"), "{why}");
    // Its own links unread say nothing of the slow one itself, nor of a checkout read whole.
    assert!(super::links::into(&links, &slow).unwrap().is_none());
    let read = super::links::Links::default();
    assert!(super::links::into(&read, &main).unwrap().is_none());
}
