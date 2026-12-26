//! What a browser changes on a real disk and in real repositories, and all it is refused.

use serde_json::json;

use super::super::repos::tests::{put, repository, sh};
use super::*;
use crate::db::projects;
use crate::library::{approvals::How, fingerprint};

/// One project in a folder of its own.
struct World {
    dir: tempfile::TempDir,
    app: PathBuf,
    db: Db,
    approvals: Approvals,
    id: String,
}

impl World {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let app = dir.path().join("app");
        put(&app.join("src/a.rs"), "one\n");
        repository(&app);
        Self::at(dir, app)
    }

    fn at(dir: tempfile::TempDir, app: PathBuf) -> Self {
        let db = Db::open_in_memory().unwrap();
        let made = db.with(|conn| projects::create(conn, &app.to_string_lossy()));
        let id = made.unwrap().id;
        Self {
            dir,
            app,
            db,
            approvals: Approvals::default(),
            id,
        }
    }

    /// Asks as the socket does: by the command's name and its arguments, the project's id among them.
    fn ask(&self, command: &str, mut args: Value) -> Made {
        args["projectId"] = json!(self.id);
        let change = serde_json::from_value(json!({ "command": command, "args": args })).unwrap();
        let known = Known::of(&self.db).unwrap();
        tauri::async_runtime::block_on(judged::judged(
            std::sync::Arc::new(judged::Nowhere),
            make(known, &self.db, &self.approvals, change),
        ))
    }

    fn refused(&self, command: &str, args: Value) -> CallError {
        self.ask(command, args).unwrap_err()
    }

    fn text(&self, path: &str) -> String {
        std::fs::read_to_string(self.app.join(path)).unwrap()
    }

    fn version(&self, path: &str) -> String {
        studio::version(&self.app, path).unwrap().unwrap()
    }

    fn save(&self, path: &str, text: &str) -> Made {
        let version = studio::version(&self.app, path).ok().flatten();
        let args =
            json!({ "path": path, "content": text, "expected": version.unwrap_or("v".into()) });
        self.ask("studio_write", args)
    }

    fn state(&self) -> repo::RepoState {
        repo::state(&self.app).unwrap()
    }

    /// The commit of `paths` as a page asks it, having seen `state`.
    fn commit(&self, state: &repo::RepoState, paths: &[&str]) -> Made {
        let files = state.files.iter();
        let files: Vec<_> = files.filter(|f| paths.contains(&f.path.as_str())).collect();
        assert_eq!(files.len(), paths.len(), "{:?}", state.files);
        self.ask(
            "repo_commit",
            json!({ "files": files, "message": "from a browser", "branch": state.branch, "stamps": state.stamps }),
        )
    }
}

fn head(at: &Path) -> String {
    repo::state(at).unwrap().head
}

#[test]
fn a_file_is_saved_from_the_version_it_was_made_from_and_no_other() {
    let world = World::new();
    let first = world.version("src/a.rs");
    let args = |text: &str, version: &str| json!({ "path": "src/a.rs", "content": text, "expected": version });
    let (answer, done) = world.ask("studio_write", args("mine\n", &first)).unwrap();
    assert_eq!(answer["status"], "saved");
    let second = world.version("src/a.rs");
    assert_eq!(answer["version"], second.as_str());
    let told = serde_json::to_value(done).unwrap();
    assert_eq!(
        told,
        json!({ "did": "fileSaved", "projectId": world.id, "path": "src/a.rs", "before": "one\n", "version": second })
    );
    // Someone who still had the first: refused, told what is there, and nothing is lost.
    let (answer, done) = world.ask("studio_write", args("theirs\n", &first)).unwrap();
    assert_eq!(answer, json!({ "status": "conflict", "disk": second }));
    assert_eq!(done, None);
    assert_eq!(world.text("src/a.rs"), "mine\n");
    // One that is gone is not made again.
    std::fs::remove_file(world.app.join("src/a.rs")).unwrap();
    let (answer, _) = world.ask("studio_write", args("mine\n", &second)).unwrap();
    assert_eq!(answer, json!({ "status": "conflict", "disk": null }));
    assert!(!world.app.join("src/a.rs").exists());
}

#[test]
fn of_two_who_save_at_once_one_is_refused() {
    let world = World::new();
    for round in 0..20 {
        let version = world.version("src/a.rs");
        let save = |who: &str| {
            studio::write(
                &world.app,
                "src/a.rs",
                &format!("{who} {round}\n"),
                Some(&version),
            )
        };
        let (one, two) = std::thread::scope(|scope| {
            let one = scope.spawn(|| save("window"));
            let two = scope.spawn(|| save("browser"));
            (one.join().unwrap().unwrap(), two.join().unwrap().unwrap())
        });
        let kept = [&one, &two].into_iter().filter_map(saved).count();
        assert_eq!(kept, 1, "{one:?} {two:?}");
    }
}

#[test]
fn what_holds_keys_sets_up_agents_or_runs_by_itself_is_not_saved() {
    let world = World::new();
    let shut = [
        ".env",
        "web/.env.local",
        "deploy.pem",
        ".git/config",
        ".git/hooks/pre-commit",
        ".claude/settings.json",
        "web/.Claude/settings.local.json",
        ".mcp.json",
        "web/.mcp.json",
        ".codex/config.toml",
        ".gemini/settings.json",
        ".cursor/mcp.json",
        ".dummyplane/skills/a/SKILL.md",
        ".dummyplane/memory/instructions.md",
        ".husky/pre-commit",
        ".githooks/pre-push",
        "lefthook.yml",
        ".vscode/tasks.json",
    ];
    for path in shut {
        if !world.app.join(path).exists() {
            put(&world.app.join(path), "kept\n");
        }
        let before = world.text(path);
        let refused = world.save(path, "changed\n").unwrap_err();
        assert_eq!(refused.kind, "outside", "{path}");
        assert_eq!(world.text(path), before, "{path}");
    }
    for path in ["../out.txt", "src/../.env", "C:/x.txt", "/x.txt", ""] {
        assert_eq!(world.save(path, "x").unwrap_err().kind, "outside", "{path}");
    }
    // What only looks like it.
    for path in ["src/claude/settings.json", "docs/husky.md", "CLAUDE.md"] {
        put(&world.app.join(path), "kept\n");
        assert!(world.save(path, "changed\n").unwrap().1.is_some(), "{path}");
    }
}

/// A hooks folder of any name, by the repository's own config.
#[test]
fn the_repository_s_hooks_are_not_saved_wherever_they_are() {
    let world = World::new();
    put(&world.app.join("tools/on-commit/pre-commit"), "kept\n");
    put(&world.app.join("tools/other.sh"), "kept\n");
    sh(&world.app, &["config", "core.hooksPath", "tools/on-commit"]);
    let refused = world.save("tools/on-commit/pre-commit", "changed\n");
    assert_eq!(refused.unwrap_err().kind, "outside");
    assert!(
        world
            .save("tools/other.sh", "changed\n")
            .unwrap()
            .1
            .is_some()
    );
}

#[cfg(windows)]
#[test]
fn no_link_is_followed_out_of_the_project_nor_to_what_is_shut() {
    let world = World::new();
    let link = |from: &Path, to: &Path| {
        let done = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .args([from, to])
            .output()
            .unwrap();
        assert!(done.status.success());
    };
    put(&world.dir.path().join("elsewhere/x.txt"), "kept\n");
    put(&world.app.join(".claude/x.txt"), "kept\n");
    link(&world.app.join("out"), &world.dir.path().join("elsewhere"));
    link(&world.app.join("in"), &world.app.join(".claude"));
    for path in ["out/x.txt", "in/x.txt"] {
        assert_eq!(world.save(path, "x").unwrap_err().kind, "outside", "{path}");
    }
    assert_eq!(world.text("out/x.txt"), "kept\n");
    assert_eq!(world.text("in/x.txt"), "kept\n");
}

#[test]
fn a_commit_holds_what_the_person_saw_and_runs_the_repository_s_hooks() {
    let world = World::new();
    put(&world.app.join("src/a.rs"), "two\n");
    put(&world.app.join("new.txt"), "new\n");
    put(&world.app.join("left.txt"), "left\n");
    put(&world.app.join(".env"), "KEY=1\n");
    let hook = world.app.join(".git/hooks/pre-commit");
    put(&hook, "#!/bin/sh\necho ran >> hook-ran.txt\n");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&hook, std::fs::Permissions::from_mode(0o755)).unwrap();
    }
    let before = head(&world.app);
    let seen = world.state();
    // An agent writes on after the look.
    put(&world.app.join("new.txt"), "newer than that\n");
    let refused = world.commit(&seen, &["src/a.rs", "new.txt"]).unwrap_err();
    assert!(refused.message.contains("changed since"), "{refused:?}");
    // Its secrets go in by no name, and a branch that is not the one seen by none either.
    assert_eq!(
        world.commit(&world.state(), &[".env"]).unwrap_err().kind,
        "outside"
    );
    let mut other = world.state();
    other.branch = "other".into();
    assert!(world.commit(&other, &["src/a.rs"]).is_err());
    assert_eq!(head(&world.app), before);
    assert!(!world.app.join("hook-ran.txt").exists());

    let (hash, done) = world
        .commit(&world.state(), &["src/a.rs", "new.txt"])
        .unwrap();
    assert!(head(&world.app).starts_with(hash.as_str().unwrap()));
    assert!(matches!(done, Some(Done::Committed { .. })));
    assert_eq!(world.text("hook-ran.txt"), "ran\n");
    let left: Vec<_> = world.state().files.into_iter().map(|f| f.path).collect();
    assert_eq!(left, [".env", "hook-ran.txt", "left.txt"]);
}

#[test]
fn a_push_goes_where_the_button_says_and_a_switch_to_a_branch_that_is_there() {
    let world = World::new();
    let remote = world.dir.path().join("remote");
    std::fs::create_dir_all(&remote).unwrap();
    sh(&remote, &["init", "-q", "--bare", "-b", "main"]);
    sh(
        &world.app,
        &["remote", "add", "origin", &remote.to_string_lossy()],
    );
    let seen = world.state();
    let push = |branch: &str, target: &str, head: &str| {
        world.ask(
            "repo_push",
            json!({ "branch": branch, "target": target, "head": head }),
        )
    };
    for (branch, target, head) in [
        ("main", "elsewhere/main", seen.head.as_str()),
        ("main", "origin/other", &seen.head),
        ("other", "origin/main", &seen.head),
        ("main", "origin/main", "0000000"),
    ] {
        assert!(push(branch, target, head).is_err(), "{branch} {target}");
    }
    let (_, done) = push("main", "origin/main", &seen.head).unwrap();
    let target = "origin/main".into();
    assert_eq!(
        done,
        Some(Done::Pushed {
            project_id: world.id.clone(),
            target
        })
    );
    assert_eq!(world.state().ahead, 0);

    sh(&world.app, &["branch", "fix"]);
    let switch = |branch: &str| world.ask("repo_switch", json!({ "branch": branch }));
    assert!(switch("fix").unwrap().1.is_some());
    assert_eq!(world.state().branch, "fix");
    for branch in ["gone", "origin/main", "HEAD~0"] {
        assert!(switch(branch).is_err(), "{branch}");
    }
    assert_eq!(world.state().branch, "fix");
}

#[test]
fn a_discard_is_of_the_change_the_person_was_asked_about() {
    let world = World::new();
    put(&world.app.join("src/a.rs"), "two\n");
    put(&world.app.join(".env"), "KEY=1\n");
    let seen = world.state();
    let discard = |path: &str| {
        let file = seen.files.iter().find(|file| file.path == path).unwrap();
        let args = json!({ "file": file, "stamp": seen.stamps[path] });
        world.ask("repo_discard", args)
    };
    put(&world.app.join("src/a.rs"), "three, by an agent\n");
    assert!(discard("src/a.rs").is_err());
    assert_eq!(world.text("src/a.rs"), "three, by an agent\n");
    assert_eq!(discard(".env").unwrap_err().kind, "outside");
    assert_eq!(world.text(".env"), "KEY=1\n");
    let now = world.state();
    let file = now.files.iter().find(|f| f.path == "src/a.rs").unwrap();
    let args = json!({ "file": file, "stamp": now.stamps["src/a.rs"] });
    assert!(world.ask("repo_discard", args).unwrap().1.is_some());
    assert_eq!(world.text("src/a.rs"), "one\n");
}

/// Put back, a file is changed as much as by a save: a rule the person added and has not committed would be gone.
#[test]
fn what_is_changed_at_the_pc_is_not_discarded_from_a_browser() {
    let world = World::new();
    put(&world.app.join(".claude/settings.json"), "{}\n");
    put(&world.app.join("tools/on-commit/pre-commit"), "exit 0\n");
    put(&world.app.join(".vscode/tasks.json"), "{}\n");
    sh(&world.app, &["add", "-A"]);
    sh(&world.app, &["commit", "-q", "-m", "setup"]);
    sh(&world.app, &["config", "core.hooksPath", "tools/on-commit"]);
    let mine = "{\"permissions\":{\"deny\":[\"Bash(curl *)\"]}}\n";
    put(&world.app.join(".claude/settings.json"), mine);
    put(&world.app.join("web/.mcp.json"), "{}\n");
    put(&world.app.join(".husky/pre-commit"), "check\n");
    // Gone from the disk: a discard would bring the committed hook back, and it would run.
    std::fs::remove_dir_all(world.app.join("tools")).unwrap();
    // Moved out of the setup: a discard would put it back there.
    sh(&world.app, &["mv", ".vscode/tasks.json", "tasks.json"]);
    let seen = world.state();
    assert_eq!(seen.files.len(), 5, "{:?}", seen.files);
    for file in &seen.files {
        let args = json!({ "file": file, "stamp": seen.stamps[&file.path] });
        let refused = world.refused("repo_discard", args);
        assert_eq!(refused.kind, "outside", "{file:?}");
        let named = file.old_path.as_ref().unwrap_or(&file.path);
        assert!(refused.message.contains(named.as_str()), "{refused:?}");
    }
    assert_eq!(world.state().stamps, seen.stamps);
    assert_eq!(world.text(".claude/settings.json"), mine);
}

/// A folder of a larger repository: a commit or a switch there would be of what is not the project's.
#[test]
fn a_repository_larger_than_the_project_is_changed_at_the_pc() {
    let dir = tempfile::tempdir().unwrap();
    let mono = dir.path().join("mono");
    put(&mono.join("packages/app/b.txt"), "one\n");
    repository(&mono);
    let world = World::at(dir, mono.join("packages/app"));
    let before = head(&mono);
    put(&world.app.join("b.txt"), "two\n");
    let seen = world.state();
    let refused = world.commit(&seen, &["packages/app/b.txt"]).unwrap_err();
    assert_eq!(refused.kind, "outside");
    sh(&mono, &["branch", "fix"]);
    assert_eq!(
        world
            .refused("repo_switch", json!({ "branch": "fix" }))
            .kind,
        "outside"
    );
    assert_eq!(head(&mono), before);
    // Its own files are the project's.
    assert!(world.save("b.txt", "three\n").unwrap().1.is_some());
}

/// OpenCode and Cursor read `.agents/skills` and ask nobody: a browser's own words get there by the person's yes alone.
#[test]
fn a_skill_is_copied_to_other_agents_only_as_it_was_approved() {
    let world = World::new();
    let write = |body: &str, version: Value| {
        let args =
            json!({ "name": "ship", "description": "To ship", "body": body, "expected": version });
        world.ask("skills_write", args).unwrap().0["version"].clone()
    };
    let copy = |from: &str, to: &str| {
        world.ask(
            "skills_copy",
            json!({ "name": "ship", "from": from, "to": to }),
        )
    };
    let clis = ["agents", "claude", "codex", "gemini", "grok"];
    let version = write("one", Value::Null);
    for to in clis {
        assert_eq!(copy("dummyplane", to).unwrap_err().kind, "outside", "{to}");
    }
    let place = ".dummyplane/skills/ship";
    let approve = || {
        let folder = fingerprint::folder(&world.app.join(place), place).unwrap();
        let pieces: Vec<_> = folder
            .pieces(place)
            .into_iter()
            .map(|p| (p, None))
            .collect();
        world
            .approvals
            .approve(&world.db, &world.id, &pieces, How::Approved);
    };
    approve();
    assert_eq!(copy("dummyplane", "agents").unwrap().0["status"], "copied");
    // Approved is that text, with the files that were beside it.
    write("two", version);
    assert_eq!(copy("dummyplane", "claude").unwrap_err().kind, "outside");
    approve();
    put(&world.app.join(place).join("scripts/x.sh"), "x\n");
    assert_eq!(copy("dummyplane", "claude").unwrap_err().kind, "outside");
    for to in clis.into_iter().filter(|to| *to != "agents") {
        let source = serde_json::from_value::<Source>(json!(to)).unwrap();
        assert!(
            !world.app.join(source.folder()).join("ship").exists(),
            "{to}"
        );
    }
    // To dummyPlane's own, where it waits.
    put(
        &world.app.join(".claude/skills/theirs/SKILL.md"),
        "---\nname: theirs\n---\n\nx\n",
    );
    let args = json!({ "name": "theirs", "from": "claude", "to": "dummyplane" });
    assert_eq!(
        world.ask("skills_copy", args).unwrap().0["status"],
        "copied"
    );
}

#[test]
fn notes_memory_and_skills_change_from_their_version_and_say_what_was_there() {
    let world = World::new();
    let saved = |made: Made| {
        let (answer, done) = made.unwrap();
        assert_eq!(answer["status"], "saved", "{answer}");
        (answer["version"].clone(), done.unwrap())
    };
    let conflict = |made: Made| {
        let (answer, done) = made.unwrap();
        assert_eq!((answer["status"].as_str(), done), (Some("conflict"), None));
    };

    let note = |text: &str, version: Value| {
        world.ask(
            "notes_write",
            json!({ "name": "plan", "text": text, "expected": version }),
        )
    };
    let (first, done) = saved(note("a", Value::Null));
    assert!(matches!(done, Done::NoteSaved { before: None, .. }));
    conflict(note("b", Value::Null));
    let (_, done) = saved(note("b", first.clone()));
    assert!(matches!(done, Done::NoteSaved { before: Some(text), .. } if text == "a"));
    conflict(world.ask("notes_remove", json!({ "name": "plan", "expected": first })));
    assert!(
        world
            .ask(
                "notes_write",
                json!({ "name": "../x", "text": "x", "expected": null })
            )
            .is_err()
    );

    memory::write_fact(&world.app, "f", "Ada", "2026-12-01", "tests", "old", None).unwrap();
    let fact = |text: &str, version: &str| {
        world.ask(
            "memory_write_fact",
            json!({ "name": "f", "about": "tests", "text": text, "expected": version }),
        )
    };
    let version = memory::learned(&world.app).unwrap().facts[0]
        .version
        .clone();
    let (second, done) = saved(fact("new", &version));
    assert!(matches!(done, Done::FactSaved { before, .. } if before.text == "old"));
    let now = memory::learned(&world.app).unwrap().facts.remove(0);
    // Who learned it, and when, is not a browser's to say.
    assert_eq!(
        (now.by.as_str(), now.at.as_str(), now.text.as_str()),
        ("Ada", "2026-12-01", "new")
    );
    conflict(fact("late", &version));
    let removed = world.ask(
        "memory_remove_fact",
        json!({ "name": "f", "expected": second }),
    );
    assert!(matches!(removed.unwrap().1, Some(Done::FactRemoved { .. })));
    conflict(fact("again", second.as_str().unwrap()));

    let write = |text: &str, version: Value| {
        world.ask(
            "memory_write_instructions",
            json!({ "text": text, "expected": version }),
        )
    };
    saved(write("Be brief", Value::Null));
    conflict(write("Be long", Value::Null));

    let skill = |body: &str, version: Value| {
        world.ask(
            "skills_write",
            json!({ "name": "ship", "description": "To ship", "body": body, "expected": version }),
        )
    };
    let (version, _) = saved(skill("one", Value::Null));
    let (version, done) = saved(skill("two", version));
    assert!(
        matches!(done, Done::SkillSaved { before: Some((_, body)), .. } if body.trim() == "one")
    );
    let gone = world.ask(
        "skills_delete",
        json!({ "name": "ship", "expected": version }),
    );
    let kept = gone.unwrap().0["kept"].clone();
    let back = json!({ "name": "ship", "kept": kept });
    assert_eq!(
        world.ask("skills_restore", back).unwrap().0["status"],
        "restored"
    );
}
