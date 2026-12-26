//! What git answers a browser's calls once it is told where to run, against what it answers the window, and the ways a
//! repository could lead it elsewhere.

use super::tests::{at, change, known, put, repository, sh};
use super::*;
use crate::git::judged;
use crate::worktrees::{commands, offer, safe, sweep};

fn slashed(path: &Path) -> String {
    path.to_string_lossy().replace('\\', "/")
}

fn commit(at: &Path) {
    sh(at, &["add", "-A"]);
    sh(at, &["commit", "-q", "-m", "more"]);
}

/// Work left undone: a changed file, a new one, one gone, one renamed.
fn touch(at: &Path) {
    put(&at.join("a.txt"), "one\ntwo\n");
    put(&at.join("new.txt"), "new\n");
}

/// All that the calls of a browser have git say of `dir`, and of the worktree `tree`.
fn answers(dir: PathBuf, tree: PathBuf) -> Vec<(&'static str, String)> {
    let shown = |value: &dyn std::fmt::Debug| format!("{value:?}");
    let base = Some("main");
    let changed = change("a.txt", "modified");
    let space = sweep::space::space(&dir, true).map(|all| (all.worktrees, all.elsewhere));
    vec![
        ("status", shown(&crate::git::status(&dir))),
        ("worktree", shown(&crate::git::worktree(&dir))),
        ("state", shown(&crate::repo::state(&dir))),
        ("history", shown(&crate::repo::history(&dir))),
        ("branches", shown(&crate::repo::branches(&dir))),
        ("changes", shown(&review::changes(&dir, None))),
        ("changes of a base", shown(&review::changes(&dir, base))),
        ("files", shown(&review::files(&dir))),
        ("default base", shown(&review::default_base(&dir))),
        ("diff", shown(&review::file_diff(&dir, &changed, base))),
        (
            "diff of a new file",
            shown(&review::file_diff(
                &dir,
                &change("new.txt", "untracked"),
                None,
            )),
        ),
        ("github", shown(&crate::github::detect_repo(&dir))),
        ("tree", shown(&crate::studio::tree(&dir))),
        ("checks", shown(&crate::tickets::checks(&dir).git)),
        (
            "landing",
            shown(&crate::mission::landing(&dir, &tree, base)),
        ),
        (
            "own worktree",
            shown(&crate::mission::own_worktree(&dir, Some(&slashed(&tree)))),
        ),
        ("space", shown(&space)),
        (
            "rebuildable",
            shown(&offer::rebuildable(
                &dir,
                &tree,
                std::time::Duration::from_secs(20),
            )),
        ),
        ("record", shown(&safe::record(&tree))),
    ]
}

fn judged_answers(repo: &Repo, dir: &Path, tree: &Path) -> Vec<(&'static str, String)> {
    let (dir, tree) = (dir.to_path_buf(), tree.to_path_buf());
    tauri::async_runtime::block_on(
        repo.run(async { judged::blocking(move || answers(dir, tree)).await.unwrap() }),
    )
}

#[test]
fn git_told_where_to_run_answers_as_git_that_looks_for_itself() {
    let dir = tempfile::tempdir().unwrap();
    let base = real(dir.path()).unwrap();
    // A submodule's repository, to be added to the project's.
    let lib = base.join("lib");
    repository(&lib);
    let app = base.join("app");
    repository(&app);
    sh(
        &app,
        &["remote", "add", "origin", "https://github.com/x/app.git"],
    );
    let add = ["-c", "protocol.file.allow=always", "submodule", "add", "-q"];
    sh(&app, &[&add[..], &[&slashed(&lib), "sub"]].concat());
    commit(&app);
    let sub = app.join("sub");
    for (key, value) in [("user.name", "t"), ("user.email", "t@t")] {
        sh(&sub, &["config", key, value]);
    }
    let tree = app.join(".dummyplane/worktrees/fix");
    sh(
        &app,
        &["worktree", "add", "-q", "-b", "fix", &slashed(&tree)],
    );
    put(&tree.join("c.txt"), "x\n");
    commit(&tree);
    put(&tree.join("Cargo.toml"), "");
    // A project in a larger repository, with a worktree of its own.
    let mono = base.join("mono");
    put(&mono.join("packages/part/b.txt"), "one\n");
    repository(&mono);
    let part = mono.join("packages/part");
    let part_tree = mono.join(".dummyplane/worktrees/part-fix");
    sh(
        &mono,
        &[
            "worktree",
            "add",
            "-q",
            "-b",
            "part-fix",
            &slashed(&part_tree),
        ],
    );
    // One whose main checkout is a bare repository, as some keep theirs.
    let bare = base.join("bare/app.git");
    std::fs::create_dir_all(bare.parent().unwrap()).unwrap();
    sh(
        &base,
        &["clone", "-q", "--bare", &slashed(&lib), &slashed(&bare)],
    );
    let of_bare = base.join("bare/main");
    sh(
        &bare,
        &["worktree", "add", "-q", &slashed(&of_bare), "main"],
    );
    // Its config for each worktree, which git keeps apart from the shared one.
    sh(&app, &["config", "extensions.worktreeConfig", "true"]);
    sh(&tree, &["config", "--worktree", "core.abbrev", "9"]);
    for at in [&app, &sub, &tree, &mono, &part_tree, &of_bare] {
        touch(at);
    }

    let (app_known, mono_known) = (known(&app), known(&mono));
    let (part_known, bare_known) = (known(&part), known(&of_bare));
    let cases = [
        ("an ordinary one", &app_known, &app, &tree),
        (
            "a folder of it",
            &app_known,
            &app.join(".dummyplane"),
            &tree,
        ),
        ("a linked worktree", &app_known, &tree, &tree),
        ("a submodule", &app_known, &sub, &sub),
        ("the larger one", &mono_known, &mono, &part_tree),
        ("a project in a larger one", &part_known, &part, &part),
        ("a worktree of a bare one", &bare_known, &of_bare, &of_bare),
    ];
    // Each on its own thread: they are many calls, and none depends on another.
    std::thread::scope(|scope| {
        for (name, known, dir, tree) in cases {
            scope.spawn(move || {
                let repo = at(known, dir).unwrap_or_else(|err| panic!("{name}: {err}"));
                let alone = answers(dir.to_path_buf(), tree.to_path_buf());
                let told = judged_answers(&repo, dir, tree);
                for ((call, alone), (_, told)) in alone.iter().zip(&told) {
                    assert_eq!(told, alone, "{name}: {call}");
                }
                assert!(told[0].1.contains("changed"), "{name}: {}", told[0].1);
            });
        }
    });
    // What the commands themselves run on another thread is told too.
    let repo = at(&app_known, &app).unwrap();
    let branches = commands::worktrees_branches(repo.dir.clone());
    let branches = tauri::async_runtime::block_on(repo.run(branches)).unwrap();
    assert_eq!(branches.len(), 2);
}

#[test]
fn git_is_told_of_no_repository_that_was_not_judged() {
    let dir = tempfile::tempdir().unwrap();
    let base = real(dir.path()).unwrap();
    let (app, other, plain) = (base.join("app"), base.join("other"), base.join("plain"));
    repository(&app);
    repository(&other);
    std::fs::create_dir_all(plain.join("src")).unwrap();
    let repo = at(&known(&app), &app).unwrap();
    let run = |repo: &Repo, dir: PathBuf| {
        tauri::async_runtime::block_on(repo.run(judged::blocking(move || {
            (crate::git::status(&dir), review::files(&dir).is_ok())
        })))
        .unwrap()
    };
    assert!(run(&repo, app.clone()).1);
    assert_eq!(run(&repo, other), (None, false));
    // A folder in no repository, then one made around it: this call still finds none.
    let repo = at(&known(&plain), &plain).unwrap();
    assert_eq!(run(&repo, plain.clone()), (None, false));
    sh(&base, &["init", "-q"]);
    assert_eq!(run(&repo, plain.join("src")), (None, false));
}

#[test]
fn a_repository_changed_after_it_was_judged_leads_nowhere_else() {
    let dir = tempfile::tempdir().unwrap();
    let base = real(dir.path()).unwrap();
    let (app, out) = (base.join("app"), base.join("out"));
    for (at, text) in [(&app, "mine\n"), (&out, "OUTSIDE\n")] {
        repository(at);
        put(&at.join("n.txt"), text);
        put(&at.join("a.txt"), text);
        commit(at);
        put(&at.join("a.txt"), &format!("{text}{text}"));
    }
    let config = std::fs::read_to_string(app.join(".git/config")).unwrap();
    for swap in ["worktree", "shared folder"] {
        let repo = at(&known(&app), &app).unwrap();
        match swap {
            "worktree" => sh(&app, &["config", "core.worktree", &slashed(&out)]),
            // Git reads the branches' names by this file all the same, but no object but those of the place it is told.
            _ => put(&app.join(".git/commondir"), &slashed(&out.join(".git"))),
        }
        assert_eq!(repo.read("n.txt").unwrap().text.as_deref(), Some("mine\n"));
        let folder = app.clone();
        let said = repo.run(judged::blocking(move || {
            let diff = review::file_diff(&folder, &change("a.txt", "modified"), None);
            (diff, review::root(&folder).unwrap())
        }));
        let (diff, root) = tauri::async_runtime::block_on(said).unwrap();
        match diff {
            Ok(diff) => assert!(diff.contains("mine") && !diff.contains("OUTSIDE"), "{diff}"),
            Err(_) => assert_eq!(swap, "shared folder"),
        }
        assert_eq!(real(&root).as_ref(), Some(&app), "{swap}");
        // Judged again, it is refused.
        assert!(at(&known(&app), &app).is_err(), "{swap}");
        put(&app.join(".git/config"), &config);
        let _ = std::fs::remove_file(app.join(".git/commondir"));
    }
    assert!(at(&known(&app), &app).is_ok());
}

#[test]
fn a_git_folder_git_would_not_take_is_refused() {
    let dir = tempfile::tempdir().unwrap();
    let mono = real(dir.path()).unwrap().join("mono");
    put(&mono.join("private.txt"), "first\n");
    repository(&mono);
    put(&mono.join("private.txt"), "OUTSIDE\n");
    let app = mono.join("packages/app");
    let fake = app.join("x");
    put(&fake.join("private.txt"), "decoy");
    put(&fake.join(".git/HEAD"), "not a head\n");
    for part in ["objects", "refs"] {
        std::fs::create_dir_all(fake.join(".git").join(part)).unwrap();
    }
    let known = known(&app);
    let repo = at(&known, &fake).unwrap();
    assert_eq!(
        repo.read("private.txt").unwrap().text.as_deref(),
        Some("decoy")
    );
    let folder = fake.clone();
    let said = repo.run(judged::blocking(move || {
        let diff = review::file_diff(&folder, &change("private.txt", "modified"), None);
        (diff, review::files(&folder))
    }));
    let (diff, files) = tauri::async_runtime::block_on(said).unwrap();
    assert!(diff.is_err() && files.is_err(), "{diff:?} {files:?}");
    // One that is less than that is refused at once: git would go on to the repository around it.
    std::fs::remove_file(fake.join(".git/HEAD")).unwrap();
    assert!(at(&known, &fake).is_err());
}

#[test]
fn a_config_that_hides_where_the_files_are_is_read_as_git_reads_it() {
    let dir = tempfile::tempdir().unwrap();
    let base = real(dir.path()).unwrap();
    let (app, out) = (base.join("app"), base.join("out"));
    repository(&app);
    put(&out.join("a.txt"), "OUTSIDE\n");
    let known = known(&app);
    let path = app.join(".git/config");
    let plain = std::fs::read_to_string(&path).unwrap();
    let to = slashed(&out);
    for text in [
        format!("{plain}[core]\n# note \\\n\tworktree = {to}\n"),
        format!("{plain}[core]\n; note \\\n\tworktree = {to}\n"),
        format!("{plain}[core]\n\tx = 1 # \\\n\tworktree = {to}\n"),
        format!("{plain}[user][core] worktree = {to}\n"),
        format!("\u{feff}[core] worktree = {to}\n{plain}"),
        format!("{plain}[core]\n# a = b \\\n\texcludesFile = //dp-none.invalid/x\n"),
        // None that git itself refuses, nor one it has more ways to read than are read here.
        format!("{plain}[core]\n\u{b}worktree = {to}\n"),
        format!("{plain}[include]\n\tpath = ~someone/x\n"),
        format!("{plain}[core]\n\tbare = true\n"),
    ] {
        std::fs::write(&path, &text).unwrap();
        assert!(at(&known, &app).is_err(), "{text}");
    }
    std::fs::write(&path, &plain).unwrap();
    assert!(at(&known, &app).is_ok());
}

/// A folder that names another repository's git folder would show what was committed there.
#[test]
fn another_repository_s_git_folder_is_not_taken_for_this_one_s() {
    let dir = tempfile::tempdir().unwrap();
    let base = real(dir.path()).unwrap();
    let (app, out) = (base.join("app"), base.join("out"));
    repository(&app);
    repository(&out);
    let tree = base.join("tree");
    sh(
        &out,
        &["worktree", "add", "-q", "-b", "fix", &slashed(&tree)],
    );
    let known_app = known(&app);
    let inner = app.join("vendor/x");
    for named in [out.join(".git"), out.join(".git/worktrees/tree")] {
        put(
            &inner.join(".git"),
            &format!("gitdir: {}\n", slashed(&named)),
        );
        assert!(at(&known_app, &inner).is_err(), "{named:?}");
    }
    // The worktree itself, opened as a project: its repository names it in turn.
    assert!(at(&known(&tree), &tree).is_ok());
}

#[test]
fn objects_borrowed_from_another_machine_are_not_looked_at() {
    let dir = tempfile::tempdir().unwrap();
    let base = real(dir.path()).unwrap();
    let app = base.join("app");
    repository(&app);
    let known = known(&app);
    let names = |objects: &Path, text: &str| put(&objects.join("info/alternates"), text);
    let objects = app.join(".git/objects");
    let far = "//dp-none.invalid/objects";
    for text in [
        format!("{far}\n"),
        "\"\\057\\057dp-none.invalid/objects\"\n".to_string(),
        format!("# note\n\"{}\"\n", slashed(&objects)),
    ] {
        names(&objects, &text);
        assert!(at(&known, &app).is_err(), "{text}");
    }
    // One of this PC's, which borrows in turn, as deep as git goes and no deeper.
    let chain: Vec<PathBuf> = (0..6).map(|n| base.join(format!("store{n}"))).collect();
    for (n, store) in chain.iter().enumerate() {
        let next = chain.get(n + 1).filter(|_| n < 4);
        names(store, &next.map(|next| slashed(next)).unwrap_or_default());
    }
    names(&objects, &slashed(&chain[0]));
    assert!(at(&known, &app).is_ok());
    names(&chain[4], &slashed(&chain[5]));
    assert!(at(&known, &app).is_err());
    names(&chain[4], far);
    assert!(at(&known, &app).is_err());
    // Two that name each other.
    names(&chain[1], &slashed(&chain[0]));
    assert!(at(&known, &app).is_ok());
    // Another worktree said to be there: git would look for it.
    put(
        &app.join(".git/worktrees/w/gitdir"),
        "//dp-none.invalid/w/.git\n",
    );
    assert!(at(&known, &app).is_err());
}
