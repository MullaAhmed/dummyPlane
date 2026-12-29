//! The first five cases are ported from upstream v0.1.16, apps/web/src/worktreeCleanup.test.ts, rewritten against
//! dummyPlane's own code. Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
//! The rest are dummyPlane's own.

use std::path::{Path, PathBuf};
use std::time::Duration;

use super::*;
use crate::git::test_repos::git;
use crate::worktrees::safe;

fn holds(folders: &[&str]) -> Vec<Holder> {
    folders
        .iter()
        .enumerate()
        .map(|(n, folder)| Holder {
            who: format!("chat {}", n + 1),
            folders: vec![(*folder).to_string()],
            branch: None,
            told: Vec::new(),
        })
        .collect()
}

const FEATURE: &str = "/tmp/repo/worktrees/feature-a";

#[test]
fn a_worktree_another_chat_uses_is_held() {
    assert_eq!(
        used_by(Path::new(FEATURE), None, &holds(&[FEATURE])),
        ["chat 1"]
    );
}

#[test]
fn a_chat_working_in_a_checkout_inside_the_worktree_holds_it() {
    let inside = format!("{FEATURE}/nested");
    assert_eq!(
        used_by(Path::new(FEATURE), None, &holds(&[&inside])),
        ["chat 1"]
    );
}

#[test]
fn a_project_whose_folder_is_the_worktree_or_inside_it_holds_it() {
    for root in [format!("{FEATURE}/"), format!("{FEATURE}/packages/app")] {
        assert_eq!(
            used_by(Path::new(FEATURE), None, &holds(&[&root])),
            ["chat 1"]
        );
    }
    let elsewhere = holds(&["/tmp/repo", "/tmp/repo/worktrees/feature-a-2"]);
    assert!(used_by(Path::new(FEATURE), None, &elsewhere).is_empty());
}

#[test]
fn the_same_folder_written_differently_is_the_same_worktree() {
    for (one, other) in [
        (FEATURE, "/tmp/repo/worktrees/feature-a/"),
        (
            r"C:\repo\worktrees\feature-a",
            "c:/repo/worktrees/feature-a/",
        ),
    ] {
        assert_eq!(used_by(Path::new(one), None, &holds(&[other])), ["chat 1"]);
        assert_eq!(used_by(Path::new(other), None, &holds(&[one])), ["chat 1"]);
    }
}

#[test]
fn chats_of_other_worktrees_do_not_hold_it() {
    let other = holds(&["/tmp/repo/worktrees/feature-b"]);
    assert!(used_by(Path::new(FEATURE), Some("feat/a"), &other).is_empty());
}

/// A project on `main`, its worktrees beside it.
struct Repo {
    _dir: tempfile::TempDir,
    root: PathBuf,
}

/// This copy of the app, as these tests name it.
fn this_app() {
    safe::we_are("this app".into());
}

fn repo() -> Repo {
    let dir = crate::mission::real_temp_dir();
    let root = dir.path().join("example-project");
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
        "target/\n.env\nlocal.db\ndata/\n*.log\n",
        "init",
    );
    commit(&root, "a.txt", "a\n", "a");
    Repo { _dir: dir, root }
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

fn read() -> Known {
    Known {
        chats: Some(Vec::new()),
        missions: Vec::new(),
        launching: false,
        open: Vec::new(),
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
        let shown = path.to_string_lossy().into_owned();
        git(
            &self.root,
            &["worktree", "add", "-q", "-b", name, &shown, "main"],
        );
        // As the app leaves the worktrees it makes.
        this_app();
        safe::mark_ours(&safe::record(&path).unwrap());
        path
    }

    fn offers(&self) -> Offers {
        offers(&self.root, None, &read(), &Saved::default()).unwrap()
    }

    fn offer_with(&self, name: &str, known: &Known, saved: &Saved) -> Offer {
        let found = offers(&self.root, None, known, saved).unwrap();
        let offer = found.worktrees.into_iter().find(|o| o.name == name);
        offer.unwrap_or_else(|| panic!("{name} is not listed"))
    }

    fn reasons(&self, name: &str) -> Vec<Reason> {
        self.offer_with(name, &read(), &Saved::default()).reasons
    }

    fn click(&self, chosen: &[Offer]) -> Removal {
        remove(&self.root, None, &read(), &Saved::default(), chosen).unwrap()
    }

    fn has_branch(&self, name: &str) -> bool {
        let out = std::process::Command::new("git")
            .arg("-C")
            .arg(&self.root)
            .args(["rev-parse", "--verify", "--quiet"])
            .arg(format!("refs/heads/{name}"))
            .output()
            .unwrap();
        out.status.success()
    }
}

fn node(id: &str, name: &str, cwd: &Path) -> (String, String) {
    let cwd = cwd.to_string_lossy().replace('\\', "\\\\");
    (id.into(), format!(r#"{{"name":"{name}","cwd":"{cwd}"}}"#))
}

#[test]
fn work_main_has_by_merge_squash_or_cherry_pick_may_be_removed() {
    let repo = repo();
    let merged = repo.worktree("merged");
    commit(&merged, "merged.txt", "m\n", "merged");
    git(
        &repo.root,
        &["merge", "-q", "--no-ff", "-m", "land", "merged"],
    );
    let squashed = repo.worktree("squashed");
    commit(&squashed, "s1.txt", "1\n", "one");
    commit(&squashed, "s2.txt", "2\n", "two");
    git(&repo.root, &["merge", "-q", "--squash", "squashed"]);
    git(&repo.root, &["commit", "-q", "-m", "squash"]);
    let picked = repo.worktree("picked");
    commit(&picked, "p.txt", "p\n", "picked");
    commit(&repo.root, "other.txt", "o\n", "main goes on");
    git(&repo.root, &["cherry-pick", "picked"]);
    for name in ["merged", "squashed", "picked"] {
        let offer = repo.offer_with(name, &read(), &Saved::default());
        assert_eq!(offer.reasons, [], "{name}");
        assert!(offer.committed, "{name}");
    }
    assert_eq!(repo.offers().main.as_deref(), Some("main"));
}

#[test]
fn work_main_does_not_have_all_of_is_never_offered() {
    let repo = repo();
    let ahead = repo.worktree("ahead");
    commit(&ahead, "ahead.txt", "x\n", "ahead");
    let partly = repo.worktree("partly");
    commit(&partly, "p1.txt", "1\n", "first of two");
    commit(&partly, "p2.txt", "2\n", "second of two");
    git(&repo.root, &["cherry-pick", "partly~1"]);
    let reverted = repo.worktree("reverted");
    commit(&reverted, "r.txt", "r\n", "reverted");
    // Main has moved on: the picked commit is another one, not the branch's own.
    commit(&repo.root, "other.txt", "o\n", "main goes on");
    git(&repo.root, &["cherry-pick", "reverted"]);
    git(&repo.root, &["revert", "--no-edit", "HEAD"]);
    for name in ["ahead", "partly", "reverted"] {
        let reasons = repo.reasons(name);
        assert!(
            matches!(reasons[..], [Reason::NotInMain { .. }]),
            "{name}: {reasons:?}"
        );
    }
    assert_eq!(repo.reasons("ahead"), [Reason::NotInMain { commits: 1 }]);
}

#[test]
fn a_branch_with_no_commit_is_not_merged_and_its_maker_holds_it_from_the_main_checkout() {
    let repo = repo();
    this_app();
    let made = crate::mission::make(&repo.root, "node-1", "fresh", None, None, false).unwrap();
    let offer = repo.offer_with("fresh", &read(), &Saved::default());
    assert!(!offer.committed);
    assert_eq!(offer.reasons, [], "its maker is gone: {}", made.path);
    // The agent that made it works there from the main checkout: its folder says nothing of it.
    let saved = Saved {
        nodes: vec![node("node-1", "Loki", &repo.root)],
        projects: vec![],
    };
    let by = vec!["Loki".to_string()];
    assert_eq!(
        repo.offer_with("fresh", &read(), &saved).reasons,
        [Reason::InUse { by }]
    );
    let known = Known {
        chats: Some(vec![Chat {
            title: "Fix login".into(),
            worktree_path: None,
            branch: Some("fresh".into()),
            root: None,
        }]),
        ..read()
    };
    let by = vec!["Fix login".to_string()];
    assert_eq!(
        repo.offer_with("fresh", &known, &Saved::default()).reasons,
        [Reason::InUse { by }]
    );
}

/// A worktree as git alone makes it: no mark of any app.
fn by_hand(repo: &Repo, name: &str) -> PathBuf {
    let path = repo.folder().join(name);
    let shown = path.to_string_lossy().into_owned();
    git(
        &repo.root,
        &["worktree", "add", "-q", "-b", name, &shown, "main"],
    );
    path
}

#[test]
fn a_worktree_this_app_cannot_tell_it_made_is_never_offered() {
    let repo = repo();
    this_app();
    by_hand(&repo, "hand");
    // Another copy's agent made it: its mark names a card this app has not, and another data folder.
    let theirs = safe::record(&by_hand(&repo, "theirs")).unwrap();
    std::fs::write(theirs.join(crate::mission::MADE_BY), "their-node").unwrap();
    std::fs::write(theirs.join("dummyplane-made-in"), "another app").unwrap();
    for (name, marked) in [("hand", false), ("theirs", true)] {
        let offer = repo.offer_with(name, &read(), &Saved::default());
        assert_eq!(offer.reasons, [Reason::Stranger { marked }], "{name}");
        assert_eq!(repo.click(&[offer]).removed, Vec::<String>::new(), "{name}");
    }
}

#[test]
fn a_worktree_whose_maker_this_app_had_is_offered_once_that_card_is_gone() {
    let repo = repo();
    this_app();
    // Made before worktrees were marked as an app's: only its maker's card says it is ours.
    let old = safe::record(&by_hand(&repo, "old")).unwrap();
    std::fs::write(old.join(crate::mission::MADE_BY), "node-9").unwrap();
    let saved = Saved {
        nodes: vec![node("node-9", "Loki", &repo.root)],
        projects: vec![],
    };
    let by = vec!["Loki".to_string()];
    assert_eq!(
        repo.offer_with("old", &read(), &saved).reasons,
        [Reason::InUse { by }]
    );
    assert_eq!(repo.reasons("old"), []);
}

#[test]
fn unsaved_and_untracked_files_keep_a_worktree_and_compiled_ones_do_not() {
    let repo = repo();
    // Cargo's own: a Cargo.toml beside its target, cargo's mark in it.
    commit(&repo.root, "Cargo.toml", "[package]\n", "cargo");
    write(&repo.worktree("changed"), "a.txt", "changed\n");
    write(&repo.worktree("new-file"), "new.txt", "new\n");
    write(&repo.worktree("secret"), ".env.local", "KEY=1\n");
    let built = repo.worktree("built");
    write(&built, "target/debug/app.bin", "compiled");
    write(&built, "target/.rustc_info.json", "");
    write(&built, "local.db", "rows nothing can remake");
    for (name, file) in [
        ("changed", "a.txt"),
        ("new-file", "new.txt"),
        ("secret", ".env.local"),
    ] {
        let files = vec![file.to_string()];
        assert_eq!(
            repo.reasons(name),
            [Reason::Unsaved { files, count: 1 }],
            "{name}"
        );
    }
    let offer = repo.offer_with("built", &read(), &Saved::default());
    assert_eq!(offer.reasons, []);
    assert_eq!(named(&offer), [("local.db", 23, false)]);
}

fn named(offer: &Offer) -> Vec<(&str, u64, bool)> {
    let files = offer.ignored.iter();
    files.map(|f| (f.path.as_str(), f.bytes, f.copy)).collect()
}

#[test]
fn ignored_files_are_listed_with_their_sizes_copies_marked_and_a_long_list_said_cut() {
    let repo = repo();
    write(&repo.root, ".env", "A=1");
    let at = repo.worktree("local");
    write(&at, ".env", "A=1");
    write(&at, "local.db", "rows");
    write(&at, "data/one", "12345");
    write(&at, "data/deep/two", "123");
    let offer = repo.offer_with("local", &read(), &Saved::default());
    assert_eq!(offer.reasons, []);
    assert_eq!(
        named(&offer),
        // An .env is put aside even when the project holds the same: a secret is never deleted.
        [
            (".env", 3, false),
            ("data/", 8, false),
            ("local.db", 4, false)
        ]
    );
    assert_eq!((offer.ignored_count, offer.ignored_cut), (3, false));
    for n in 0..210 {
        write(&at, &format!("{n}.log"), "x");
    }
    let offer = repo.offer_with("local", &read(), &Saved::default());
    assert_eq!(
        (offer.ignored.len(), offer.ignored_count, offer.ignored_cut),
        (200, 213, true)
    );
    // Every one is kept aside, those the list left out too, the .env with them.
    let done = repo.click(&[offer]);
    assert_eq!(done.removed, ["local"]);
    assert_eq!(done.moved[0].count, 213);
    let kept = repo.folder().join(".kept/local");
    assert!(kept.join("209.log").exists() && kept.join("data/deep/two").exists());
    assert!(kept.join(".env").exists());
    assert_eq!(
        std::fs::read_to_string(repo.root.join(".env")).unwrap(),
        "A=1"
    );
}

#[test]
fn what_a_build_makes_again_is_named_apart_and_sized_in_its_own_call() {
    let repo = repo();
    commit(&repo.root, "Cargo.toml", "[package]\n", "cargo");
    let at = repo.worktree("built");
    write(&at, "target/debug/app", "compiled");
    write(&at, "target/.rustc_info.json", "");
    // A package.json and a lockfile beside node_modules prove it: they are the person's, kept aside.
    write(&at, "data/package.json", "");
    write(&at, "data/package-lock.json", "");
    write(&at, "data/node_modules/pkg/package.json", "");
    write(&at, "data/node_modules/pkg/index.js", "js;");
    write(&at, "data/rows", "rows");
    write(&at, "local.db", "rows");
    let offer = repo.offer_with("built", &read(), &Saved::default());
    assert_eq!(offer.rebuildable, ["data/node_modules/", "target/"]);
    assert_eq!(offer.rebuildable_count, 2);
    // The files that matter stay in their own list: a folder with a build's folder in it is named file by file.
    assert_eq!(
        named(&offer),
        [
            ("data/package-lock.json", 0, false),
            ("data/package.json", 0, false),
            ("data/rows", 4, false),
            ("local.db", 4, false)
        ]
    );
    let sized = rebuildable(&repo.root, &at, Duration::from_secs(60)).unwrap();
    let entries: Vec<_> = sized
        .entries
        .iter()
        .map(|e| (e.path.as_str(), e.bytes, e.at_least))
        .collect();
    assert_eq!(
        entries,
        [("target/", 8, false), ("data/node_modules/", 3, false)]
    );
    assert_eq!((sized.count, sized.bytes, sized.at_least), (2, 11, false));
    // Out of time before it could look: every one is still named, and what it says is a floor.
    let cut = rebuildable(&repo.root, &at, Duration::ZERO).unwrap();
    assert_eq!((cut.count, cut.bytes, cut.at_least), (2, 0, true));
    assert!(rebuildable(&repo.root, &repo.root, Duration::ZERO).is_err());
}

#[test]
fn a_change_git_is_told_to_overlook_still_counts() {
    let repo = repo();
    let at = repo.worktree("overlooked");
    git(&at, &["update-index", "--assume-unchanged", "a.txt"]);
    write(&at, "a.txt", "mine\n");
    let files = vec!["a.txt".to_string()];
    assert_eq!(
        repo.reasons("overlooked"),
        [Reason::Unsaved { files, count: 1 }]
    );
}

#[test]
fn a_worktree_with_a_submodule_checked_out_is_not_offered() {
    let repo = repo();
    let lib = repo.root.parent().unwrap().join("lib");
    std::fs::create_dir(&lib).unwrap();
    git(&lib, &["init", "-q", "-b", "main"]);
    for (key, value) in [
        ("user.name", "t"),
        ("user.email", "t@t"),
        ("commit.gpgsign", "false"),
    ] {
        git(&lib, &["config", key, value]);
    }
    commit(&lib, "l.txt", "l\n", "lib");
    let url = lib.to_string_lossy().into_owned();
    let allow = "protocol.file.allow=always";
    git(
        &repo.root,
        &["-c", allow, "submodule", "add", "-q", &url, "vendor/lib"],
    );
    git(&repo.root, &["commit", "-q", "-m", "a submodule"]);
    let at = repo.worktree("with-sub");
    git(&at, &["-c", allow, "submodule", "update", "--init", "-q"]);
    assert_eq!(repo.reasons("with-sub"), [Reason::Submodules]);
}

#[test]
fn what_cannot_be_read_is_not_offered() {
    let repo = repo();
    repo.worktree("fresh");
    let unread = Known::default();
    let engine_chat = Saved {
        nodes: vec![(
            "n".into(),
            r#"{"name":"Chat","cwd":"/elsewhere","engine":{"threadId":"t"}}"#.into(),
        )],
        projects: vec![],
    };
    let reasons = repo.offer_with("fresh", &unread, &engine_chat).reasons;
    assert!(
        matches!(reasons[..], [Reason::Unreadable { .. }]),
        "{reasons:?}"
    );
    // With no chat saved anywhere there is no list to read.
    assert_eq!(
        repo.offer_with("fresh", &unread, &Saved::default()).reasons,
        []
    );
    let none = offers(&repo.root, Some("nowhere"), &read(), &Saved::default()).unwrap();
    let reasons = &none.worktrees[0].reasons;
    assert!(
        matches!(reasons[..], [Reason::Unreadable { .. }]),
        "{reasons:?}"
    );
}

#[test]
fn every_reason_is_told_at_once() {
    let repo = repo();
    let at = repo.worktree("busy");
    commit(&at, "b.txt", "b\n", "ahead");
    write(&at, "new.txt", "new\n");
    git(&repo.root, &["worktree", "lock", &at.to_string_lossy()]);
    let saved = Saved {
        nodes: vec![],
        projects: vec![("example-app".into(), at.to_string_lossy().into_owned())],
    };
    let reasons = repo.offer_with("busy", &read(), &saved).reasons;
    assert_eq!(reasons.len(), 4, "{reasons:?}");
    assert!(reasons.contains(&Reason::Locked));
    assert!(reasons.contains(&Reason::NotInMain { commits: 1 }));
}

#[test]
fn saved_nodes_and_live_missions_hold_their_folders() {
    let repo = repo();
    let at = repo.worktree("review");
    repo.worktree("auth");
    repo.worktree("auth-loki");
    let saved = Saved {
        nodes: vec![node("n2", "Thor", &at.join("sub"))],
        projects: vec![],
    };
    let by = vec!["Thor".to_string()];
    assert_eq!(
        repo.offer_with("review", &read(), &saved).reasons,
        [Reason::InUse { by }]
    );
    let known = Known {
        missions: vec!["auth".into()],
        ..read()
    };
    for name in ["auth", "auth-loki"] {
        let reasons = repo.offer_with(name, &known, &Saved::default()).reasons;
        assert!(
            matches!(reasons[..], [Reason::InUse { .. }]),
            "{name}: {reasons:?}"
        );
    }
}

#[test]
fn an_agent_sent_to_a_worktree_holds_it_though_its_folder_is_the_project() {
    let repo = repo();
    let at = repo.worktree("sent");
    repo.worktree("sent-2");
    let told = |id: &str, extra: &str, text: String| {
        let text = text.replace('\\', "\\\\");
        (
            id.to_string(),
            format!(r#"{{"name":"{id}",{extra}"task":"{text}"}}"#),
        )
    };
    let shown = at.to_string_lossy();
    let saved = Saved {
        nodes: vec![
            told(
                "Rowan",
                r#""cwd":"/elsewhere","#,
                format!("Work in {shown}, by absolute path"),
            ),
            // A note that speaks of it sends nobody there.
            told("note", "", format!("The worktree {shown} is done.")),
        ],
        projects: vec![],
    };
    let by = vec!["Rowan".to_string()];
    assert_eq!(
        repo.offer_with("sent", &read(), &saved).reasons,
        [Reason::InUse { by }]
    );
    assert_eq!(repo.offer_with("sent-2", &read(), &saved).reasons, []);
}

#[test]
fn a_terminal_not_saved_yet_holds_its_folder_and_what_it_made() {
    let repo = repo();
    let at = repo.worktree("open");
    crate::mission::make(&repo.root, "new-node", "made", None, None, false).unwrap();
    let open = |node: &str, folder: &Path| Open {
        node: node.into(),
        who: "Thor".into(),
        folder: folder.to_string_lossy().into_owned(),
    };
    let known = Known {
        open: vec![open("a", &at), open("new-node", &repo.root)],
        ..read()
    };
    for name in ["open", "made"] {
        let by = vec!["Thor".to_string()];
        assert_eq!(
            repo.offer_with(name, &known, &Saved::default()).reasons,
            [Reason::InUse { by }]
        );
    }
}

/// The two shapes that cross to the interface and back.
#[test]
fn an_offer_comes_back_from_the_interface_as_it_went_and_what_it_knows_is_read() {
    let repo = repo();
    let at = repo.worktree("back");
    write(&at, "local.db", "rows");
    let offer = repo.offers().worktrees.remove(0);
    let sent = serde_json::to_string(&offer).unwrap();
    assert!(
        sent.contains(r#""ignoredCount":1"#) && sent.contains(r#""atLeast":false"#),
        "{sent}"
    );
    assert_eq!(serde_json::from_str::<Offer>(&sent).unwrap(), offer);
    let known: Known = serde_json::from_str(
        r#"{"chats":[{"title":"Fix","worktreePath":null,"branch":"fix"}],"missions":["auth"],"launching":false,
            "open":[{"node":"n","who":"Thor","folder":"C:\\code"}]}"#,
    )
    .unwrap();
    assert_eq!(known.chats.unwrap()[0].branch.as_deref(), Some("fix"));
    assert_eq!(
        (known.missions, known.open[0].folder.as_str()),
        (vec!["auth".to_string()], r"C:\code")
    );
    let unread: Known = serde_json::from_str(r#"{"chats":null}"#).unwrap();
    assert!(unread.chats.is_none() && unread.open.is_empty());
}

#[test]
fn a_click_removes_what_was_shown_keeps_the_branch_and_keeps_aside_what_nothing_makes_again() {
    let repo = repo();
    let at = repo.worktree("done");
    write(&at, "local.db", "rows");
    write(&at, "target/app.bin", "compiled");
    let shown = repo.offers();
    let done = repo.click(&shown.worktrees);
    assert_eq!(done.removed, ["done"]);
    assert!(done.kept.is_empty(), "{:?}", done.kept);
    assert!(!at.exists());
    assert!(repo.has_branch("done"));
    // Beside the worktree itself, which stood in the folder used before.
    let kept = repo.folder().join(".kept/done/local.db");
    assert_eq!(std::fs::read_to_string(kept).unwrap(), "rows");
    assert!(repo.offers().worktrees.is_empty());
}

#[test]
fn a_click_checks_again_and_leaves_what_changed_since_it_was_shown() {
    let repo = repo();
    let edited = repo.worktree("edited");
    let committed = repo.worktree("committed");
    let grown = repo.worktree("grown");
    let used = repo.worktree("used");
    let shown = repo.offers().worktrees;
    assert!(shown.iter().all(|o| o.reasons.is_empty()));
    write(&edited, "new.txt", "new\n");
    commit(&committed, "c.txt", "c\n", "after the question");
    write(&grown, "local.db", "rows");
    let by_now = Known {
        chats: Some(vec![Chat {
            title: "New chat".into(),
            worktree_path: Some(used.to_string_lossy().into_owned()),
            branch: None,
            root: None,
        }]),
        ..read()
    };
    let done = remove(&repo.root, None, &by_now, &Saved::default(), &shown).unwrap();
    assert!(done.removed.is_empty(), "{:?}", done.removed);
    assert_eq!(done.kept.len(), 4);
    assert!(
        [edited, committed, grown, used]
            .iter()
            .all(|at| at.exists())
    );
    let why = |name: &str| {
        done.kept
            .iter()
            .find(|o| o.name == name)
            .unwrap()
            .reasons
            .clone()
    };
    assert_eq!(why("grown"), [Reason::Changed]);
    assert!(why("committed").contains(&Reason::Changed));
}

/// Windows refuses to move a folder while a program holds a file in it.
#[cfg(windows)]
#[test]
fn a_removal_the_system_refuses_leaves_the_worktree_as_it_was() {
    let repo = repo();
    let at = repo.worktree("held");
    write(&at, "local.db", "rows");
    let shown = repo.offers().worktrees;
    let open = std::fs::File::open(at.join("a.txt")).unwrap();
    let done = repo.click(&shown);
    drop(open);
    assert!(done.removed.is_empty(), "{:?}", done.removed);
    assert!(done.moved.is_empty(), "{:?}", done.moved);
    assert!(
        matches!(done.kept[0].reasons[..], [Reason::Unreadable { .. }]),
        "{:?}",
        done.kept
    );
    assert_eq!(
        std::fs::read_to_string(at.join("local.db")).unwrap(),
        "rows"
    );
    assert_eq!(repo.offers().worktrees.len(), 1);
}

#[test]
fn a_click_on_a_folder_that_is_no_worktree_of_the_project_removes_nothing() {
    let repo = repo();
    let offer = Offer {
        name: "example-project".into(),
        path: repo.root.to_string_lossy().into_owned(),
        branch: Some("main".into()),
        ..Offer::default()
    };
    let done = repo.click(&[offer]);
    assert!(done.removed.is_empty());
    assert_eq!(done.kept.len(), 1);
    assert!(repo.root.join("a.txt").exists());
}

/// The page's list, as `Repo::offers` gives the cleanup's.
fn page_of(repo: &Repo) -> Vec<Offer> {
    let read = page(&repo.root, None, &read(), &Saved::default());
    read.unwrap().worktrees
}

/// Gives `file` in `at` the date of the one in `from`, as a copy has it.
fn dated_as(at: &Path, from: &Path, file: &str) {
    let date = std::fs::metadata(from.join(file))
        .unwrap()
        .modified()
        .unwrap();
    let copy = std::fs::File::options()
        .write(true)
        .open(at.join(file))
        .unwrap();
    copy.set_modified(date).unwrap();
}

#[test]
fn the_list_tells_a_copy_by_its_size_and_date_and_a_removal_by_its_bytes() {
    let repo = repo();
    let at = repo.worktree("copies");
    for (file, text) in [
        ("data/same.txt", "one"),
        ("data/rewritten.txt", "one"),
        ("data/swapped.txt", "one"),
    ] {
        write(&repo.root, file, text);
        write(&at, file, text);
        dated_as(&at, &repo.root, file);
    }
    // The same bytes under another date is a copy still: its bytes are read.
    write(&at, "data/same.txt", "one");
    // Written since, as long: another date, so its bytes are read.
    write(&at, "data/rewritten.txt", "two");
    let later = std::time::SystemTime::now() + Duration::from_secs(60);
    let file = std::fs::File::options()
        .write(true)
        .open(at.join("data/rewritten.txt"))
        .unwrap();
    file.set_modified(later).unwrap();
    // As long and of the same date, with other bytes: only a removal, which reads them, can tell.
    write(&at, "data/swapped.txt", "two");
    dated_as(&at, &repo.root, "data/swapped.txt");

    let listed = page_of(&repo);
    let kept: Vec<_> = named(&listed[0]).into_iter().filter(|f| !f.2).collect();
    assert_eq!(kept, [("data/rewritten.txt", 3, false)]);

    let done = repo.click(&listed);
    assert_eq!(done.removed, ["copies"], "{done:#?}");
    let aside = PathBuf::from(&done.moved[0].folder).join("data");
    for name in ["rewritten.txt", "swapped.txt"] {
        let text = std::fs::read_to_string(aside.join(name));
        assert_eq!(text.unwrap(), "two", "{name}");
    }
    assert!(!aside.join("same.txt").exists());
}

#[test]
fn the_page_says_what_the_cleanup_does_but_for_what_a_removal_keeps_of_one_that_stays() {
    let repo = repo();
    write(&repo.worktree("changed"), "a.txt", "changed\n");
    write(&repo.worktree("files"), "local.db", "rows");
    commit(&repo.worktree("ahead"), "b.txt", "b\n", "work");
    // Each with a commit only its reflog holds; one of them stays for another reason.
    for name in ["reset", "reset-and-changed"] {
        let at = repo.worktree(name);
        commit(&at, "c.txt", name, "work");
        git(&at, &["reset", "-q", "--hard", "HEAD~1"]);
    }
    let changed = repo.folder().join("reset-and-changed");
    write(&changed, "a.txt", "changed\n");
    write(&changed, "local.db", "rows");

    let (page, full) = (page_of(&repo), repo.offers().worktrees);
    assert_eq!(full.len(), 5);
    for (shown, whole) in page.iter().zip(&full) {
        let mut expected = whole.clone();
        if !whole.reasons.is_empty() {
            expected.kept_commits = 0;
            // By name alone: their sizes are not read.
            for file in &mut expected.ignored {
                (file.bytes, file.at_least) = (0, true);
            }
        }
        assert_eq!(*shown, expected, "{}", whole.name);
    }
    let of = |all: &[Offer], name: &str| {
        let found = all.iter().find(|offer| offer.name == name);
        found.unwrap().kept_commits
    };
    assert_eq!(of(&page, "reset"), 1);
    assert_eq!(of(&full, "reset-and-changed"), 1);
    assert_eq!(of(&page, "reset-and-changed"), 0);
    // Named at once, the same ones in the same order.
    let named: Vec<_> = names(&repo.root).unwrap();
    let whole = full.iter().map(|offer| Named {
        name: offer.name.clone(),
        path: offer.path.clone(),
        branch: offer.branch.clone(),
    });
    assert_eq!(named, whole.collect::<Vec<_>>());
}

/// How long each part of the page's list takes on a real project, read only:
/// `WORKTREES_OF=D:/work/example-project cargo test --lib how_long_the_list_takes -- --ignored --nocapture`.
#[test]
#[ignore = "reads a real project"]
fn how_long_the_list_takes() {
    let project = PathBuf::from(std::env::var("WORKTREES_OF").expect("WORKTREES_OF"));
    let timed = |what: &str, work: &mut dyn FnMut() -> String| {
        let started = std::time::Instant::now();
        let said = work();
        eprintln!("{:>7} ms  {what}  {said}", started.elapsed().as_millis());
    };
    let (root, _) = locate(&project).unwrap();
    let listed = listed_worktrees(&root).unwrap();
    let main = main_branch(&root, None).unwrap();
    for _ in 0..2 {
        timed("the names", &mut || {
            format!("{} worktrees", names(&project).unwrap().len())
        });
        timed("the page's list", &mut || {
            let read = page(&project, None, &Known::default(), &Saved::default()).unwrap();
            format!("{} worktrees", read.worktrees.len())
        });
        timed("the cleanup's list", &mut || {
            let read = offers(&project, None, &Known::default(), &Saved::default()).unwrap();
            format!("{} worktrees", read.worktrees.len())
        });
    }
    for folder in crate::worktrees::links::checkouts(&listed) {
        timed(&format!("links of {}", folder.display()), &mut || {
            let links = crate::worktrees::links::links_of(std::slice::from_ref(&folder));
            format!(
                "{} links, whole: {}",
                links.found.len(),
                links.unread.is_empty()
            )
        });
    }
    // Not the project's own folder: the page lists its worktrees alone.
    for one in listed.iter().filter(|one| !same_folder(&one.path, &root)) {
        let path = native(&one.path);
        eprintln!("{}", path.display());
        timed("status", &mut || {
            let status = safe::status_of(&path).unwrap_or_default();
            format!("{} entries", safe::status_entries(&status).len())
        });
        let head = safe::git(&path, &["rev-parse", "HEAD"]).unwrap_or_default();
        timed("main has it", &mut || {
            format!("{:?}", main_has(&root, &main, &head))
        });
        timed("unsaved", &mut || {
            format!("{:?}", unsaved(&root, &path).map(|found| found.lost.len()))
        });
        timed("unsaved, as shown", &mut || {
            format!("{:?}", shown(&root, &path).map(|found| found.lost.len()))
        });
        timed("submodules", &mut || {
            format!("{:?}", holds_submodule(&path))
        });
        timed("held commits", &mut || {
            format!(
                "{:?}",
                crate::worktrees::commits::held(&path).map(|c| c.len())
            )
        });
        timed("ignored, sized", &mut || {
            let found = shown(&root, &path).unwrap();
            let started = std::time::Instant::now();
            let count = files::ignored(&path, &found, files::SIZED_WITHIN).1;
            format!("{count} files, {} ms of it", started.elapsed().as_millis())
        });
        timed("under way, its log, its record", &mut || {
            let branch = one.branch.as_deref().unwrap_or_default();
            format!(
                "{} {} {}",
                operation_under_way(&path),
                committed(&root, branch),
                safe::record(&path).is_some()
            )
        });
        timed("lost commits", &mut || {
            let lost = crate::worktrees::commits::lost(&path);
            format!(
                "{:?}",
                lost.map(|lost| (lost.held, lost.superseded, lost.loose_count))
            )
        });
    }
}
