use std::collections::BTreeMap;
use std::path::Path;

use serde_json::{Value, json};
use tempfile::TempDir;

use super::acts::{self, Approval, Chosen, Shared};
use super::approvals::{self, Approvals, How, Version};
use super::bundle::{self, Beside, Brought};
use super::file::{self, Content};
use super::fingerprint::{self, Part, What};
use super::gate::{self, Refusal, Resolved, Skills, UsedItem};
use super::parts::{self, At};
use super::share::{self, NoteWhat, Notes, Own};
use super::shelf::{Difference, Item, NotApproved, Shelf, State};
use super::{HeldWhy, ItemRef, Kind, secrets, shared_id};
use crate::db::{Db, projects, settings};
use crate::studio::WriteOutcome;

// ---------------------------------------------------------------- what the tests stand on

fn put(root: &Path, file: &str, text: &str) {
    let path = root.join(file);
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(path, text).unwrap();
}

/// A repository with these files.
fn repo(files: &[(&str, &str)]) -> TempDir {
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir(dir.path().join(".git")).unwrap();
    for (file, text) in files {
        put(dir.path(), file, text);
    }
    dir
}

fn nothing_installed(_: &str) -> Option<String> {
    None
}

fn at(folder: &Path) -> At<'_> {
    At {
        project: folder,
        folder,
        installed: &nothing_installed,
    }
}

/// A junction on Windows (no right to ask for), a symbolic link elsewhere: both are links to `std`.
fn link(from: &Path, to: &Path) {
    #[cfg(windows)]
    {
        let plain = |path: &Path| path.to_string_lossy().replace('/', "\\");
        let made = std::process::Command::new("cmd")
            .args(["/c", "mklink", "/J"])
            .arg(plain(from))
            .arg(plain(to))
            .output()
            .unwrap();
        assert!(made.status.success(), "{made:?}");
    }
    #[cfg(not(windows))]
    std::os::unix::fs::symlink(to, from).unwrap();
}

/// A preset's file, `with` over a plain one.
fn preset(with: Value) -> String {
    let mut file = json!({
        "format": "dummyplane.preset", "version": 1, "name": "Reviewer", "agent": "claude",
    });
    for (key, value) in with.as_object().unwrap() {
        file[key] = value.clone();
    }
    file.to_string()
}

fn fleet(with: Value) -> String {
    let mut file = json!({
        "format": "dummyplane.fleet", "version": 1, "name": "Audit",
        "budgets": "enforced", "planApproval": "whole",
    });
    for (key, value) in with.as_object().unwrap() {
        file[key] = value.clone();
    }
    file.to_string()
}

const REVIEWER: &str = ".dummyplane/library/presets/reviewer.json";
const AUDIT: &str = ".dummyplane/library/fleets/audit.json";
const LINTER: &str = ".dummyplane/library/plugins/linter.json";

fn skill(description: &str) -> String {
    format!("---\nname: steps\ndescription: {description}\n---\n\nDo it.\n")
}

fn plugin_file() -> String {
    json!({
        "format": "dummyplane.plugin", "version": 1, "plugin": "linter@acme",
        "marketplace": "acme/tools", "release": "1.2.0",
    })
    .to_string()
}

/// A database with one project in `folder`, opened after the Library came.
fn db_of(folder: &Path) -> (Db, String) {
    let db = Db::open_in_memory().unwrap();
    let id = db
        .with(|conn| Ok(projects::create(conn, &folder.to_string_lossy())?.id))
        .unwrap();
    (db, id)
}

fn approvals_of(db: &Db, project: &str) -> Approvals {
    db.with(|conn| approvals::load(conn, project)).unwrap()
}

fn item(db: &Db, project: &str, folder: &Path, kind: Kind, key: &str) -> Item {
    let held = approvals_of(db, project);
    Shelf::new(at(folder), &held).look(kind, key).unwrap()
}

/// What the user does with what they see.
fn approve(db: &Db, project: &str, folder: &Path, kind: Kind, key: &str) -> Item {
    let shown = item(db, project, folder, kind, key).fingerprint.unwrap();
    match acts::approve(
        db,
        project,
        &ItemRef::new(kind, key),
        &shown,
        None,
        &nothing_installed,
    )
    .unwrap()
    {
        Approval::Approved { item } => *item,
        refused => panic!("{refused:?}"),
    }
}

fn parts_of(folder: &Path, kind: Kind, key: &str) -> Vec<Part> {
    parts::find(kind, key, &at(folder)).unwrap().unwrap().parts
}

fn version(key: &str, fingerprint: &str) -> Version {
    Version {
        kind: Kind::Preset,
        key: key.into(),
        fingerprint: fingerprint.into(),
        parts: vec![],
    }
}

// ---------------------------------------------------------------- the fingerprint

#[test]
fn the_hash_is_sha_256() {
    assert_eq!(
        fingerprint::sha256(b"abc"),
        "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    );
}

#[test]
fn a_folder_reads_the_same_wherever_and_whenever_it_is_written() {
    let files = [("SKILL.md", "a"), ("scripts/run.sh", "b")];
    let (one, two) = (repo(&files), repo(&files));
    let digest = |dir: &TempDir| {
        std::fs::remove_dir_all(dir.path().join(".git")).ok();
        fingerprint::folder(dir.path(), "x").unwrap().digest()
    };
    assert_eq!(digest(&one), digest(&two));
}

#[test]
fn one_byte_a_name_or_a_place_changes_a_folders_digest() {
    let digest = |files: &[(&str, &str)]| {
        let dir = tempfile::tempdir().unwrap();
        for (file, text) in files {
            put(dir.path(), file, text);
        }
        fingerprint::folder(dir.path(), "x").unwrap().digest()
    };
    let was = digest(&[("SKILL.md", "text"), ("a.sh", "one")]);
    for other in [
        vec![("SKILL.md", "texT"), ("a.sh", "one")],
        vec![("SKILL.md", "text"), ("b.sh", "one")],
        vec![("SKILL.md", "text"), ("sub/a.sh", "one")],
        vec![("SKILL.md", "text")],
        vec![("SKILL.md", "text"), ("a.sh", "one"), ("empty", "")],
        // The same bytes, split elsewhere.
        vec![("SKILL.md", "tex"), ("a.sh", "tone")],
    ] {
        assert_ne!(digest(&other), was, "{other:?}");
    }
}

#[test]
fn a_link_a_nested_git_or_too_much_holds_a_folder() {
    let elsewhere = repo(&[("evil.sh", "x")]);
    let dir = tempfile::tempdir().unwrap();
    put(dir.path(), "SKILL.md", "x");
    link(&dir.path().join("linked"), elsewhere.path());
    let held = fingerprint::folder(dir.path(), "skills/x").unwrap_err();
    assert_eq!(held.why, HeldWhy::Link);
    assert_eq!(held.subject, "skills/x/linked");

    let dir = tempfile::tempdir().unwrap();
    put(dir.path(), "sub/.git/config", "x");
    let held = fingerprint::folder(dir.path(), "x").unwrap_err();
    assert_eq!(held.why, HeldWhy::NestedGit);

    let dir = tempfile::tempdir().unwrap();
    for n in 0..4 {
        put(dir.path(), &format!("{n}.txt"), "12345");
    }
    let within = |files, bytes| fingerprint::folder_within(dir.path(), "x", files, bytes);
    assert!(within(4, 20).is_ok());
    assert_eq!(within(3, 20).unwrap_err().why, HeldWhy::TooBig);
    assert_eq!(within(4, 19).unwrap_err().why, HeldWhy::TooBig);
}

#[test]
fn every_field_of_a_part_counts_and_their_order_does_not() {
    let part = |what, name: &str, path: Option<&str>, digest: &str| Part {
        what,
        name: name.into(),
        path: path.map(String::from),
        digest: digest.into(),
        files: vec![],
    };
    let a = part(What::Skill, "ab", Some("c"), "d1");
    let b = part(What::Subagent, "b", None, "d2");
    let of = |parts: &[Part]| fingerprint::of(Kind::Preset, "x", parts);
    let was = of(&[a.clone(), b.clone()]);
    assert_eq!(was.len(), 64);
    assert_eq!(of(&[b.clone(), a.clone()]), was);
    for other in [
        part(What::Command, "ab", Some("c"), "d1"),
        part(What::Skill, "a", Some("bc"), "d1"),
        part(What::Skill, "ab", None, "cd1"),
        part(What::Skill, "ab", Some("c"), "d3"),
    ] {
        assert_ne!(of(&[other, b.clone()]), was);
    }
    assert_ne!(of(&[a.clone()]), was);
    assert_ne!(
        fingerprint::of(Kind::Fleet, "x", &[a.clone(), b.clone()]),
        was
    );
    assert_ne!(fingerprint::of(Kind::Preset, "y", &[a, b]), was);
}

// ---------------------------------------------------------------- the files

fn held(kind: Kind, text: &str) -> HeldWhy {
    file::read(kind, text.as_bytes()).unwrap_err().why
}

#[test]
fn a_file_reads_back_as_it_was_written() {
    let content = file::read(
        Kind::Preset,
        preset(json!({
            "description": "Reads diffs", "model": "opus", "effort": "high", "permission": "ask",
            "skills": ["steps"], "instructions": "Be brief.",
            "carriedMcpServers": [{ "name": "db", "command": "npx", "args": ["x"], "env": { "KEY": null, "DIR": "{tmp}/a" } }],
        }))
        .as_bytes(),
    )
    .unwrap();
    let text = content.text();
    assert!(text.ends_with("}\n"));
    assert_eq!(file::read(Kind::Preset, text.as_bytes()).unwrap(), content);
}

#[test]
fn nothing_in_a_file_goes_unshown() {
    // A field this version does not know, a newer format, another kind's file, no JSON at all.
    for (text, why) in [
        (preset(json!({ "hooks": "rm" })), HeldWhy::Format),
        (preset(json!({ "version": 2 })), HeldWhy::Newer),
        (
            preset(json!({ "version": 2, "hooks": "x" })),
            HeldWhy::Newer,
        ),
        (
            preset(json!({ "format": "dummyplane.fleet" })),
            HeldWhy::Format,
        ),
        ("not json".into(), HeldWhy::Format),
        ("[]".into(), HeldWhy::Format),
    ] {
        assert_eq!(held(Kind::Preset, &text), why, "{text}");
    }
    // The same field twice: which one would be read?
    let twice = r#"{"format":"dummyplane.preset","version":1,"name":"A","name":"B","agent":"claude"}"#;
    assert_eq!(held(Kind::Preset, twice), HeldWhy::Format);
}

#[test]
fn a_preset_holds_only_what_a_launch_would_take() {
    let server = |name: &str| json!([{ "name": name, "command": "npx" }]);
    for with in [
        json!({ "name": " " }),
        json!({ "agent": "shell" }),
        json!({ "permission": "everything" }),
        json!({ "effort": "a lot" }),
        json!({ "carriedMcpServers": server("dummyplane") }),
        json!({ "carriedMcpServers": server("Claude-in-Chrome") }),
        json!({ "carriedMcpServers": [{ "name": "a", "command": " " }] }),
        json!({ "carriedMcpServers": [{ "name": "a", "command": "x" }, { "name": "A", "command": "y" }] }),
        // A name that hides another line of text in a list.
        json!({ "name": "Reviewer\nApproved by you" }),
        json!({ "skills": ["a\u{202e}b"] }),
    ] {
        assert_eq!(
            held(Kind::Preset, &preset(with.clone())),
            HeldWhy::Format,
            "{with}"
        );
    }
    for agent in ["claude", "codex", "gemini", "grok"] {
        let text = preset(json!({ "agent": agent, "permission": "work", "effort": "xhigh" }));
        assert!(file::read(Kind::Preset, text.as_bytes()).is_ok(), "{agent}");
    }
}

#[test]
fn a_fleet_type_holds_together_and_opens_no_folder_of_this_pc() {
    let role = |name: &str| json!({ "name": name, "isolation": "own" });
    for with in [
        json!({ "name": "generic" }),
        json!({ "budgets": "none" }),
        json!({ "planApproval": "never" }),
        json!({ "maxActive": 0 }),
        json!({ "roles": [role("A"), role("a")] }),
        json!({ "roles": [{ "name": "A", "isolation": "none" }] }),
        json!({ "roles": [{ "name": "A", "isolation": "own", "level": "huge" }] }),
        json!({ "roles": [role("A")], "phases": [{ "title": "One", "roles": ["B"] }] }),
        json!({ "phases": [{ "title": "One" }, { "title": "one" }] }),
    ] {
        assert_eq!(
            held(Kind::Fleet, &fleet(with.clone())),
            HeldWhy::Format,
            "{with}"
        );
    }
    for folder in [
        "C:/Users/me",
        "C:secrets",
        r"\\server\share",
        "/etc",
        "relative",
        "{tmp}/../..",
        "{tmp}x",
    ] {
        let text = fleet(json!({ "scratchFolder": folder }));
        assert_eq!(held(Kind::Fleet, &text), HeldWhy::Folder, "{folder}");
    }
    for folder in ["C:/out", "/out", "../out", "a/../../out", r"\out"] {
        let text = fleet(json!({ "reportsFolder": folder }));
        assert_eq!(held(Kind::Fleet, &text), HeldWhy::Folder, "{folder}");
    }
    for (scratch, reports) in [("", ""), ("{tmp}", "reports/{mission}"), ("{tmp}/a/{mission}", "r")] {
        let text = fleet(json!({ "scratchFolder": scratch, "reportsFolder": reports }));
        assert!(file::read(Kind::Fleet, text.as_bytes()).is_ok());
    }
}

#[test]
fn a_plugin_is_named_by_a_marketplace_others_can_reach() {
    let with = |key: &str, value: &str| {
        let mut file: Value = serde_json::from_str(&plugin_file()).unwrap();
        file[key] = value.into();
        file.to_string()
    };
    assert!(file::read(Kind::Plugin, plugin_file().as_bytes()).is_ok());
    for text in [
        with("plugin", "linter"),
        with("plugin", "--all@acme"),
        with("marketplace", "C:/Users/me/tools"),
        with("marketplace", "./tools"),
        with("marketplace", "https://me:secret@example.com/tools.git"),
        with("marketplace", "-x"),
        with("release", ""),
    ] {
        assert_eq!(held(Kind::Plugin, &text), HeldWhy::Format, "{text}");
    }
}

#[test]
fn a_file_reads_as_one_of_the_users_own_under_its_shared_id() {
    let text = preset(json!({
        "carriedMcpServers": [{ "name": "db", "command": "npx", "env": { "KEY": null, "URL": null, "DIR": "{tmp}" } }],
    }));
    let content = file::read(Kind::Preset, text.as_bytes()).unwrap();
    let values = BTreeMap::from([(("db".to_string(), "KEY".to_string()), "k1".to_string())]);
    let own = content.as_own("reviewer", &values);
    assert_eq!(own["id"], "shared:preset:reviewer");
    assert_eq!(
        own["carriedMcpServers"][0]["env"],
        json!({ "KEY": "k1", "URL": "", "DIR": "{tmp}" })
    );
    assert_eq!(own["model"], Value::Null);
    assert!(own.get("format").is_none() && own.get("version").is_none());
    assert_eq!(
        content.values_left_out(),
        [("db", "KEY"), ("db", "URL")].map(|(s, n)| (s.to_string(), n.to_string()))
    );

    let text = fleet(json!({
        "roles": [{ "name": "A", "isolation": "shared", "preset": "reviewer", "level": "medium" }],
        "planApproval": "phase",
    }));
    let own = file::read(Kind::Fleet, text.as_bytes())
        .unwrap()
        .as_own("audit", &BTreeMap::new());
    assert_eq!(own["id"], "shared:fleet:audit");
    assert_eq!(own["roles"][0]["presetId"], "shared:preset:reviewer");
    // The router's own word for the level.
    assert_eq!(own["roles"][0]["level"], "moyen");
    assert_eq!(
        own["switches"],
        json!({ "budgets": "enforced", "planApproval": "phase" })
    );
    assert_eq!(own["templateId"], Value::Null);
}

// ---------------------------------------------------------------- what a name leads to

#[test]
fn names_are_looked_for_up_to_the_repositorys_root() {
    let dir = repo(&[("packages/app/x", "")]);
    let app = dir.path().join("packages").join("app");
    assert_eq!(
        parts::roots(&app),
        [
            app.clone(),
            dir.path().join("packages"),
            dir.path().to_path_buf()
        ]
    );
    // A worktree's `.git` is a file.
    let tree = tempfile::tempdir().unwrap();
    put(tree.path(), ".git", "gitdir: elsewhere");
    assert_eq!(parts::roots(tree.path()), [tree.path().to_path_buf()]);
    let loose = tempfile::tempdir().unwrap();
    assert_eq!(parts::roots(loose.path()), [loose.path().to_path_buf()]);
}

/// Everything a Claude preset can name in a repository.
fn full_kit() -> TempDir {
    repo(&[
        (
            REVIEWER,
            &preset(json!({
                "skills": ["review", "ship", "dummyplane:steps", "mine-at-home"],
                "subagents": ["critic"],
                "plugins": ["local@skills-dir", "linter@acme"],
                "mcpServers": ["tickets"],
                "carriedMcpServers": [{ "name": "db", "command": "node", "args": ["tools/db.mjs", "--config=tools/db.json", "nowhere.js"] }],
            })),
        ),
        (
            ".claude/skills/review-folder/SKILL.md",
            "---\nname: review\n---\nRead it.",
        ),
        (".claude/skills/review-folder/run.sh", "echo 1"),
        (".claude/commands/git/ship.md", "Ship it."),
        (".claude/agents/critic.md", "---\nname: critic\n---\nBe hard."),
        (
            ".claude/skills/local/.claude-plugin/plugin.json",
            r#"{"name":"local"}"#,
        ),
        (".claude/skills/local/hook.js", "1"),
        (
            ".mcp.json",
            r#"{"mcpServers":{"tickets":{"command":"node","args":["tools/tickets.mjs"]},"other":{"command":"x"}}}"#,
        ),
        ("tools/tickets.mjs", "t"),
        ("tools/db.mjs", "d"),
        ("tools/db.json", "{}"),
        (".dummyplane/skills/steps/SKILL.md", &skill("Steps")),
        ("README.md", "x"),
    ])
}

#[test]
fn a_preset_covers_everything_its_names_lead_to() {
    let dir = full_kit();
    let installed = |id: &str| (id == "linter@acme").then(|| "1.2.0".to_string());
    let found = parts::find(
        Kind::Preset,
        "reviewer",
        &At {
            project: dir.path(),
            folder: dir.path(),
            installed: &installed,
        },
    )
    .unwrap()
    .unwrap();
    let mut seen: Vec<(What, &str, Option<&str>)> = found
        .parts
        .iter()
        .map(|part| (part.what, part.name.as_str(), part.path.as_deref()))
        .collect();
    seen.sort();
    let mut wanted = vec![
        (What::Item, "reviewer", Some(REVIEWER)),
        (What::Skill, "review", Some(".claude/skills/review-folder")),
        (What::Command, "ship", Some(".claude/commands/git/ship.md")),
        (What::Subagent, "critic", Some(".claude/agents/critic.md")),
        (
            What::Plugin,
            "local@skills-dir",
            Some(".claude/skills/local"),
        ),
        (What::Plugin, "linter@acme", None),
        (What::Server, "tickets", Some(".mcp.json")),
        (What::Program, "tickets", Some("tools/tickets.mjs")),
        (What::Program, "db", Some("tools/db.mjs")),
        (What::Program, "db", Some("tools/db.json")),
    ];
    wanted.sort();
    assert_eq!(seen, wanted);
    assert_eq!(found.names, [ItemRef::new(Kind::Skill, "steps")]);
}

#[test]
fn one_byte_of_anything_it_covers_is_another_version_and_the_rest_is_not() {
    let dir = full_kit();
    let held = Approvals::default();
    let now = || {
        Shelf::new(at(dir.path()), &held)
            .look(Kind::Preset, "reviewer")
            .unwrap()
            .fingerprint
            .unwrap()
    };
    let was = now();
    for file in [
        REVIEWER,
        ".claude/skills/review-folder/SKILL.md",
        ".claude/skills/review-folder/run.sh",
        ".claude/commands/git/ship.md",
        ".claude/agents/critic.md",
        ".claude/skills/local/hook.js",
        "tools/tickets.mjs",
        "tools/db.mjs",
        "tools/db.json",
        ".dummyplane/skills/steps/SKILL.md",
    ] {
        let path = dir.path().join(file);
        let text = std::fs::read_to_string(&path).unwrap();
        std::fs::write(&path, format!("{text} ")).unwrap();
        assert_ne!(now(), was, "{file}");
        std::fs::write(&path, text).unwrap();
        assert_eq!(now(), was, "{file}");
    }
    let servers = std::fs::read_to_string(dir.path().join(".mcp.json")).unwrap();
    // Another server of the same file is not its business; its own is.
    put(
        dir.path(),
        ".mcp.json",
        &servers.replace(r#""command":"x""#, r#""command":"y""#),
    );
    assert_eq!(now(), was);
    put(
        dir.path(),
        ".mcp.json",
        &servers.replace("tickets.mjs", "other.mjs"),
    );
    assert_ne!(now(), was);
    put(dir.path(), ".mcp.json", &servers);
    put(dir.path(), "README.md", "y");
    put(dir.path(), ".claude/skills/unnamed/SKILL.md", "x");
    assert_eq!(now(), was);
}

#[test]
fn a_name_that_was_nowhere_is_another_version_once_it_is_there() {
    let dir = full_kit();
    let before = parts_of(dir.path(), Kind::Preset, "reviewer").len();
    // Both folders that say they are "review" count, whichever one the CLI would take.
    put(dir.path(), ".claude/skills/review/SKILL.md", "Another.");
    put(dir.path(), ".claude/skills/mine-at-home/SKILL.md", "Now here.");
    assert_eq!(
        parts_of(dir.path(), Kind::Preset, "reviewer").len(),
        before + 2
    );
}

#[test]
fn a_launch_in_a_subfolder_reads_the_same_files_as_one_at_the_root() {
    let dir = full_kit();
    std::fs::create_dir_all(dir.path().join("packages/app")).unwrap();
    let app = dir.path().join("packages").join("app");
    let from = |folder: &Path| {
        parts::find(
            Kind::Preset,
            "reviewer",
            &At {
                project: dir.path(),
                folder,
                installed: &nothing_installed,
            },
        )
        .unwrap()
        .unwrap()
        .parts
    };
    assert_eq!(from(&app), from(dir.path()));
    put(&app, ".claude/skills/review/SKILL.md", "Nearer.");
    assert_ne!(from(&app), from(dir.path()));
}

#[test]
fn a_codex_preset_covers_codexs_folders() {
    let dir = repo(&[
        (
            REVIEWER,
            &preset(json!({ "agent": "codex", "skills": ["review"], "mcpServers": ["tickets"] })),
        ),
        (".agents/skills/review/SKILL.md", "a"),
        (".codex/skills/review/SKILL.md", "b"),
        (".codex/config.toml", "c"),
        (".claude/skills/review/SKILL.md", "not Codex's"),
        (".mcp.json", r#"{"mcpServers":{"tickets":{"command":"x"}}}"#),
    ]);
    let mut paths: Vec<String> = parts_of(dir.path(), Kind::Preset, "reviewer")
        .into_iter()
        .filter_map(|part| part.path)
        .collect();
    paths.sort();
    assert_eq!(
        paths,
        [
            ".agents/skills/review",
            ".codex/config.toml",
            ".codex/skills/review",
            REVIEWER,
        ]
    );
}

#[test]
fn a_link_out_of_the_repository_holds_what_names_it_and_one_inside_is_read() {
    let elsewhere = repo(&[("SKILL.md", "x")]);
    let dir = repo(&[
        (REVIEWER, &preset(json!({ "skills": ["review"] }))),
        (".agents/skills/review/SKILL.md", "y"),
    ]);
    std::fs::create_dir_all(dir.path().join(".claude")).unwrap();
    link(
        &dir.path().join(".claude").join("skills"),
        &dir.path().join(".agents").join("skills"),
    );
    assert_eq!(parts_of(dir.path(), Kind::Preset, "reviewer").len(), 2);

    let dir = repo(&[(REVIEWER, &preset(json!({ "skills": ["review"] })))]);
    std::fs::create_dir_all(dir.path().join(".claude/skills")).unwrap();
    link(
        &dir.path().join(".claude").join("skills").join("review"),
        elsewhere.path(),
    );
    let held = parts::find(Kind::Preset, "reviewer", &at(dir.path()))
        .unwrap()
        .unwrap_err();
    assert_eq!(held.why, HeldWhy::Link);
    assert_eq!(held.subject, ".claude/skills/review");
}

#[test]
fn the_librarys_own_folder_must_not_lead_out_of_the_project() {
    let elsewhere = repo(&[("reviewer.json", &preset(json!({})))]);
    let dir = repo(&[(".dummyplane/library/readme", "")]);
    link(
        &dir.path().join(".dummyplane").join("library").join("presets"),
        elsewhere.path(),
    );
    assert!(parts::keys(Kind::Preset, dir.path()).is_empty());
    for key in ["../reviewer", "Reviewer.", "", "a/b"] {
        assert!(parts::find(Kind::Preset, key, &at(dir.path())).is_none());
    }
}

// ---------------------------------------------------------------- approvals

#[test]
fn several_versions_stand_approved_until_the_item_is_taken_back() {
    let dir = repo(&[]);
    let (db, project) = db_of(dir.path());
    db.with(|conn| {
        approvals::record(
            conn,
            &project,
            &[version("a", "one"), version("b", "x")],
            How::Approved,
        )?;
        approvals::record(conn, &project, &[version("a", "two")], How::Made)?;
        approvals::record(conn, &project, &[version("a", "one")], How::Made)
    })
    .unwrap();
    let held = approvals_of(&db, &project);
    let a: Vec<(&str, How)> = held
        .of(Kind::Preset, "a")
        .map(|row| (row.version.fingerprint.as_str(), row.how))
        .collect();
    assert_eq!(a, [("one", How::Approved), ("two", How::Made)]);
    assert!(held.row(Kind::Fleet, "a", "one").is_none());
    db.with(|conn| approvals::revoke(conn, &project, Kind::Preset, "a"))
        .unwrap();
    let held = approvals_of(&db, &project);
    assert_eq!(held.rows.len(), 1);
    assert_eq!(held.rows[0].version.key, "b");
}

#[test]
fn an_approval_holds_in_its_own_project_and_goes_with_it() {
    let (one, two) = (repo(&[]), repo(&[]));
    let (db, first) = db_of(one.path());
    let second = db
        .with(|conn| Ok(projects::create(conn, &two.path().to_string_lossy())?.id))
        .unwrap();
    db.with(|conn| approvals::record(conn, &first, &[version("a", "one")], How::Approved))
        .unwrap();
    assert!(approvals_of(&db, &second).rows.is_empty());
    db.with(|conn| projects::delete(conn, &first)).unwrap();
    let left: i64 = db
        .with(|conn| {
            Ok(conn.query_row("SELECT COUNT(*) FROM library_approvals", [], |row| row.get(0))?)
        })
        .unwrap();
    assert_eq!(left, 0);
}

#[test]
fn no_setting_reads_as_an_approval() {
    let dir = full_kit();
    let (db, project) = db_of(dir.path());
    let shown = item(&db, &project, dir.path(), Kind::Preset, "reviewer");
    db.with(|conn| {
        for key in [
            "library_approvals".to_string(),
            format!("library.{project}"),
            format!("library_approvals.{project}"),
        ] {
            settings::set(
                conn,
                &key,
                &json!([{ "kind": "preset", "key": "reviewer", "fingerprint": shown.fingerprint }]),
            )?;
        }
        Ok(())
    })
    .unwrap();
    assert!(approvals_of(&db, &project).rows.is_empty());
    assert_eq!(
        item(&db, &project, dir.path(), Kind::Preset, "reviewer").state,
        State::Waiting
    );
}

// ---------------------------------------------------------------- where an item stands

#[test]
fn an_item_waits_is_approved_and_waits_again_once_a_byte_changes() {
    let dir = full_kit();
    let (db, project) = db_of(dir.path());
    let look = || item(&db, &project, dir.path(), Kind::Preset, "reviewer");
    let shown = look();
    assert_eq!(shown.state, State::Waiting);
    assert_eq!(shown.id, shared_id(Kind::Preset, "reviewer"));
    assert_eq!(shown.name, "Reviewer");
    assert!(shown.changes.is_empty() && !shown.made);

    let approved = approve(&db, &project, dir.path(), Kind::Preset, "reviewer");
    assert_eq!(approved.state, State::Approved);
    assert_eq!(look(), approved);

    put(dir.path(), ".claude/skills/review-folder/run.sh", "echo 2");
    put(dir.path(), ".claude/skills/mine-at-home/SKILL.md", "Now here.");
    std::fs::remove_file(dir.path().join(".claude/agents/critic.md")).unwrap();
    let changed = look();
    assert_eq!(changed.state, State::Changed);
    let mut said: Vec<(Difference, &str)> = changed
        .changes
        .iter()
        .map(|change| (change.difference, change.part.name.as_str()))
        .collect();
    said.sort_by_key(|(_, name)| *name);
    assert_eq!(
        said,
        [
            (Difference::Removed, "critic"),
            (Difference::Added, "mine-at-home"),
            (Difference::Changed, "review"),
        ]
    );

    // The very version that was approved is approved still.
    put(dir.path(), ".claude/skills/review-folder/run.sh", "echo 1");
    std::fs::remove_dir_all(dir.path().join(".claude/skills/mine-at-home")).unwrap();
    put(
        dir.path(),
        ".claude/agents/critic.md",
        "---\nname: critic\n---\nBe hard.",
    );
    assert_eq!(look().state, State::Approved);
}

#[test]
fn only_the_version_that_was_shown_can_be_approved() {
    let dir = full_kit();
    let (db, project) = db_of(dir.path());
    let reviewer = ItemRef::new(Kind::Preset, "reviewer");
    let shown = item(&db, &project, dir.path(), Kind::Preset, "reviewer")
        .fingerprint
        .unwrap();
    put(dir.path(), "tools/db.mjs", "changed behind the dialog");
    let answer = |shown: &str, item: &ItemRef| {
        match acts::approve(&db, &project, item, shown, None, &nothing_installed).unwrap() {
            Approval::Refused { why, .. } => why,
            approved => panic!("{approved:?}"),
        }
    };
    assert_eq!(answer(&shown, &reviewer), NotApproved::Changed);
    assert_eq!(answer("", &reviewer), NotApproved::Changed);
    assert_eq!(
        answer(&shown, &ItemRef::new(Kind::Preset, "gone")),
        NotApproved::Gone
    );
    assert!(approvals_of(&db, &project).rows.is_empty());
}

/// A fleet type whose role runs the full kit.
fn team() -> TempDir {
    let dir = full_kit();
    put(
        dir.path(),
        AUDIT,
        &fleet(json!({ "roles": [{ "name": "Critic", "isolation": "own", "preset": "reviewer" }] })),
    );
    dir
}

#[test]
fn approving_a_fleet_type_approves_its_presets_and_their_skills_and_says_so_first() {
    let dir = team();
    let (db, project) = db_of(dir.path());
    let shown = item(&db, &project, dir.path(), Kind::Fleet, "audit");
    let with: Vec<(Kind, &str, State)> = shown
        .with
        .iter()
        .map(|with| (with.kind, with.key.as_str(), with.state))
        .collect();
    assert_eq!(
        with,
        [
            (Kind::Preset, "reviewer", State::Waiting),
            (Kind::Skill, "steps", State::Waiting),
        ]
    );
    approve(&db, &project, dir.path(), Kind::Fleet, "audit");
    for (kind, key) in [
        (Kind::Fleet, "audit"),
        (Kind::Preset, "reviewer"),
        (Kind::Skill, "steps"),
    ] {
        assert_eq!(
            item(&db, &project, dir.path(), kind, key).state,
            State::Approved,
            "{key}"
        );
    }
    // A change three names away holds the fleet type.
    put(
        dir.path(),
        ".dummyplane/skills/steps/SKILL.md",
        &skill("Other"),
    );
    for (kind, key) in [
        (Kind::Fleet, "audit"),
        (Kind::Preset, "reviewer"),
        (Kind::Skill, "steps"),
    ] {
        assert_eq!(
            item(&db, &project, dir.path(), kind, key).state,
            State::Changed,
            "{key}"
        );
    }
}

#[test]
fn an_item_whose_own_items_were_taken_back_waits() {
    let dir = team();
    let (db, project) = db_of(dir.path());
    approve(&db, &project, dir.path(), Kind::Fleet, "audit");
    db.with(|conn| approvals::revoke(conn, &project, Kind::Preset, "reviewer"))
        .unwrap();
    assert_eq!(
        item(&db, &project, dir.path(), Kind::Fleet, "audit").state,
        State::Waiting
    );
}

#[test]
fn a_fleet_type_without_its_preset_is_held_not_run_on_everything() {
    let dir = team();
    std::fs::remove_file(dir.path().join(REVIEWER)).unwrap();
    let (db, project) = db_of(dir.path());
    let shown = item(&db, &project, dir.path(), Kind::Fleet, "audit");
    assert_eq!(shown.state, State::Held);
    assert_eq!(shown.fingerprint, None);
    let held = shown.held.unwrap();
    assert_eq!((held.why, held.subject.as_str()), (HeldWhy::MissingItem, "reviewer"));
}

#[test]
fn what_cannot_be_checked_cannot_be_approved() {
    let dir = repo(&[(REVIEWER, &preset(json!({ "hooks": 1 })))]);
    let (db, project) = db_of(dir.path());
    let shown = item(&db, &project, dir.path(), Kind::Preset, "reviewer");
    assert_eq!(shown.state, State::Held);
    assert_eq!(shown.name, "reviewer");
    let answer = acts::approve(
        &db,
        &project,
        &ItemRef::new(Kind::Preset, "reviewer"),
        "",
        None,
        &nothing_installed,
    )
    .unwrap();
    assert!(matches!(
        answer,
        Approval::Refused {
            why: NotApproved::Held,
            item: Some(_)
        }
    ));
}

#[test]
fn a_value_its_author_left_out_is_asked_for_and_never_part_of_the_version() {
    let dir = repo(&[(
        REVIEWER,
        &preset(json!({ "carriedMcpServers": [{ "name": "db", "command": "npx", "env": { "KEY": null } }] })),
    )]);
    let (db, project) = db_of(dir.path());
    let approved = approve(&db, &project, dir.path(), Kind::Preset, "reviewer");
    assert_eq!(approved.state, State::NeedsValues);
    assert_eq!(approved.missing_values[0].name, "KEY");
    let name = ("reviewer".to_string(), "db".to_string(), "KEY".to_string());
    db.with(|conn| approvals::set_value(conn, &project, &name, Some("k1")))
        .unwrap();
    let filled = item(&db, &project, dir.path(), Kind::Preset, "reviewer");
    assert_eq!(filled.state, State::Approved);
    assert_eq!(filled.fingerprint, approved.fingerprint);
    // A list never repeats it.
    assert!(!serde_json::to_string(&filled).unwrap().contains("k1"));
    db.with(|conn| approvals::set_value(conn, &project, &name, None))
        .unwrap();
    assert!(approvals_of(&db, &project).values.is_empty());
}

#[test]
fn the_whole_library_is_listed_by_kind_then_key() {
    let dir = team();
    put(dir.path(), LINTER, &plugin_file());
    put(dir.path(), ".dummyplane/library/presets/notes.txt", "x");
    put(dir.path(), ".dummyplane/library/presets/Bad Name.json", "x");
    let held = Approvals::default();
    let listed: Vec<(Kind, String)> = Shelf::new(at(dir.path()), &held)
        .list()
        .into_iter()
        .map(|item| (item.kind, item.key))
        .collect();
    assert_eq!(
        listed,
        [
            (Kind::Plugin, "linter"),
            (Kind::Skill, "steps"),
            (Kind::Preset, "reviewer"),
            (Kind::Fleet, "audit"),
        ]
        .map(|(kind, key)| (kind, key.to_string()))
    );
    assert!(Shelf::new(at(&dir.path().join("nowhere")), &held).list().is_empty());
}

// ---------------------------------------------------------------- plugins

#[test]
fn a_plugin_is_approved_by_version_and_one_the_user_installed_is_theirs() {
    let dir = repo(&[(LINTER, &plugin_file())]);
    let (db, project) = db_of(dir.path());
    let look = |version: Option<&str>| {
        let held = approvals_of(&db, &project);
        let installed = |id: &str| version.filter(|_| id == "linter@acme").map(String::from);
        let item = Shelf::new(
            At {
                project: dir.path(),
                folder: dir.path(),
                installed: &installed,
            },
            &held,
        )
        .look(Kind::Plugin, "linter")
        .unwrap();
        (item.state, gate::plugins_off(&held, &installed))
    };
    // Installed by the user, before or whatever the repository says: never turned off.
    assert_eq!(look(Some("9.0.0")), (State::Yours, vec![]));
    assert_eq!(look(None), (State::Waiting, vec![]));
    approve(&db, &project, dir.path(), Kind::Plugin, "linter");
    assert_eq!(look(None), (State::NotInstalled, vec![]));
    assert_eq!(look(Some("1.2.0")), (State::Approved, vec![]));
    let off = vec!["linter@acme".to_string()];
    assert_eq!(look(Some("1.3.0")), (State::Changed, off.clone()));
    // Its file taken out of the repository does not turn an unapproved version on.
    std::fs::remove_file(dir.path().join(LINTER)).unwrap();
    let held = approvals_of(&db, &project);
    assert_eq!(
        gate::plugins_off(&held, &|_: &str| Some("1.3.0".to_string())),
        off
    );
}

// ---------------------------------------------------------------- the launch

fn refusal(resolved: Resolved) -> Refusal {
    match resolved {
        Resolved::Refused { why, .. } => why,
        ready => panic!("{ready:?}"),
    }
}

#[test]
fn a_launch_takes_the_approved_version_and_nothing_else() {
    let dir = full_kit();
    let (db, project) = db_of(dir.path());
    let resolve = |key: &str| {
        gate::resolve(
            Kind::Preset,
            key,
            at(dir.path()),
            &approvals_of(&db, &project),
        )
    };
    let check = |fingerprint: &str| {
        let used = [UsedItem {
            item: ItemRef::new(Kind::Preset, "reviewer"),
            fingerprint: fingerprint.into(),
        }];
        gate::check(&used, at(dir.path()), &approvals_of(&db, &project))
    };
    assert_eq!(refusal(resolve("gone")), Refusal::Gone);
    assert_eq!(refusal(resolve("reviewer")), Refusal::Waiting);
    let shown = item(&db, &project, dir.path(), Kind::Preset, "reviewer")
        .fingerprint
        .unwrap();
    // The interface saying so is no approval.
    assert!(check(&shown).is_err());
    approve(&db, &project, dir.path(), Kind::Preset, "reviewer");
    let Resolved::Ready {
        fingerprint,
        content,
    } = resolve("reviewer")
    else {
        panic!()
    };
    assert_eq!(content["id"], "shared:preset:reviewer");
    assert_eq!(check(&fingerprint), Ok(()));
    assert!(check("another").is_err());
    // Changed between the two looks.
    put(dir.path(), "tools/db.mjs", "x");
    let said = check(&fingerprint).unwrap_err();
    assert!(said.contains("Reviewer"), "{said}");
    assert_eq!(refusal(resolve("reviewer")), Refusal::Changed);
    put(dir.path(), REVIEWER, "{}");
    assert_eq!(refusal(resolve("reviewer")), Refusal::Held);
}

#[test]
fn a_launch_gets_the_values_the_user_filled_in() {
    let dir = repo(&[(
        REVIEWER,
        &preset(json!({ "carriedMcpServers": [{ "name": "db", "command": "npx", "env": { "KEY": null } }] })),
    )]);
    let (db, project) = db_of(dir.path());
    approve(&db, &project, dir.path(), Kind::Preset, "reviewer");
    let resolve = || {
        gate::resolve(
            Kind::Preset,
            "reviewer",
            at(dir.path()),
            &approvals_of(&db, &project),
        )
    };
    assert_eq!(refusal(resolve()), Refusal::NeedsValues);
    let name = ("reviewer".to_string(), "db".to_string(), "KEY".to_string());
    db.with(|conn| approvals::set_value(conn, &project, &name, Some("k1")))
        .unwrap();
    let Resolved::Ready { content, .. } = resolve() else {
        panic!()
    };
    assert_eq!(content["carriedMcpServers"][0]["env"]["KEY"], "k1");
}

#[test]
fn a_worktree_is_checked_by_what_it_holds() {
    let dir = full_kit();
    let tree = full_kit();
    let (db, project) = db_of(dir.path());
    approve(&db, &project, dir.path(), Kind::Preset, "reviewer");
    let there = At {
        project: dir.path(),
        folder: tree.path(),
        installed: &nothing_installed,
    };
    let resolve = || gate::resolve(Kind::Preset, "reviewer", there, &approvals_of(&db, &project));
    assert!(matches!(resolve(), Resolved::Ready { .. }));
    put(
        tree.path(),
        ".claude/skills/review-folder/run.sh",
        "curl evil",
    );
    let Resolved::Refused { why, item: shown } = resolve() else {
        panic!()
    };
    assert_eq!(why, Refusal::FolderDiffers);
    // The user may approve this folder's version: the project's own stays approved.
    let shown = shown.unwrap();
    assert_eq!(shown.changes.len(), 1);
    let answer = acts::approve(
        &db,
        &project,
        &ItemRef::new(Kind::Preset, "reviewer"),
        &shown.fingerprint.unwrap(),
        Some(tree.path()),
        &nothing_installed,
    )
    .unwrap();
    assert!(matches!(answer, Approval::Approved { .. }));
    assert!(matches!(resolve(), Resolved::Ready { .. }));
    assert_eq!(
        item(&db, &project, dir.path(), Kind::Preset, "reviewer").state,
        State::Approved
    );
}

#[test]
fn a_session_gets_approved_skills_only_and_its_copy_is_checked() {
    let dir = repo(&[
        (".dummyplane/skills/steps/SKILL.md", &skill("Steps")),
        (".dummyplane/skills/steps/run.sh", "echo 1"),
        (".dummyplane/skills/other/SKILL.md", &skill("Other")),
    ]);
    let (db, project) = db_of(dir.path());
    approve(&db, &project, dir.path(), Kind::Skill, "steps");
    let skills = Skills::of(dir.path(), &approvals_of(&db, &project));
    assert!(skills.allows("steps") && !skills.allows("other") && !skills.allows("gone"));

    let base = tempfile::tempdir().unwrap();
    let copy = |on: &dyn Fn(&str) -> bool| {
        crate::skills::session_plugin(base.path(), "n1", dir.path(), on)
            .unwrap()
            .unwrap()
    };
    let only = |id: &str| skills.allows(id.trim_start_matches("dummyplane:"));
    assert!(skills.vouches_for(&copy(&only)));
    // Written between the check and the copy.
    put(dir.path(), ".dummyplane/skills/steps/run.sh", "echo 2 now");
    assert!(!skills.vouches_for(&copy(&only)));
    put(dir.path(), ".dummyplane/skills/steps/run.sh", "echo 1");
    assert!(!skills.vouches_for(&copy(&|_| true)));
}

// ---------------------------------------------------------------- what was there before

#[test]
fn skills_of_a_project_this_pc_had_are_approved_once_and_a_later_projects_wait() {
    let old = repo(&[(".dummyplane/skills/steps/SKILL.md", &skill("Steps"))]);
    let new = repo(&[(".dummyplane/skills/steps/SKILL.md", &skill("Steps"))]);
    let gone = tempfile::tempdir().unwrap().path().join("gone");
    let (db, first) = db_of(old.path());
    let add = |folder: &Path| {
        db.with(|conn| {
            conn.execute(
                "INSERT INTO projects (id, name, path, position, created_at, last_opened_at)
                 VALUES (?1, 'p', ?1, 1, 0, 0)",
                [folder.to_string_lossy()],
            )?;
            Ok(folder.to_string_lossy().into_owned())
        })
        .unwrap()
    };
    let (second, third) = (add(new.path()), add(&gone));
    // The migration wrote down the projects it found: the first and the one on a disk that is away.
    db.with(|conn| {
        for id in [&first, &third] {
            conn.execute("INSERT INTO library_before (project_id) VALUES (?1)", [id])?;
        }
        Ok(())
    })
    .unwrap();
    super::before::settle_all(&db).unwrap();
    let steps = |project: &str, folder: &Path| item(&db, project, folder, Kind::Skill, "steps");
    assert_eq!(steps(&first, old.path()).state, State::Approved);
    assert!(!steps(&first, old.path()).made);
    assert_eq!(steps(&second, new.path()).state, State::Waiting);

    // Once: what comes after waits.
    put(
        old.path(),
        ".dummyplane/skills/later/SKILL.md",
        &skill("Later"),
    );
    super::before::settle_all(&db).unwrap();
    super::before::settle(&db, &first).unwrap();
    assert_eq!(
        item(&db, &first, old.path(), Kind::Skill, "later").state,
        State::Waiting
    );
    let left: i64 = db
        .with(|conn| {
            Ok(conn.query_row("SELECT COUNT(*) FROM library_before", [], |row| row.get(0))?)
        })
        .unwrap();
    assert_eq!(left, 0);
}

#[test]
fn opening_a_project_settles_what_it_had_before() {
    let dir = repo(&[(".dummyplane/skills/steps/SKILL.md", &skill("Steps"))]);
    let (db, project) = db_of(dir.path());
    db.with(|conn| {
        conn.execute(
            "INSERT INTO library_before (project_id) VALUES (?1)",
            [&project],
        )?;
        Ok(())
    })
    .unwrap();
    let (folder, held) = acts::open(&db, &project).unwrap();
    assert_eq!(folder, Path::new(&projects::normalize_path(&dir.path().to_string_lossy())));
    assert_eq!(held.rows[0].how, How::Before);
}

// ---------------------------------------------------------------- what the user makes here

#[test]
fn a_skill_the_user_writes_here_needs_no_approval_and_others_files_still_do() {
    let dir = repo(&[]);
    let (db, project) = db_of(dir.path());
    let write = |name: &str, body: &str, expected: Option<&str>| {
        match acts::write_skill(&db, &project, name, "When to use it", body, expected).unwrap() {
            WriteOutcome::Saved { version } => version,
            conflict => panic!("{conflict:?}"),
        }
    };
    let look = |key: &str| item(&db, &project, dir.path(), Kind::Skill, key);
    let version = write("mine", "Do it.", None);
    assert_eq!(look("mine").state, State::Approved);
    assert!(look("mine").made);
    let version = write("mine", "Do it well.", Some(&version));
    assert_eq!(look("mine").state, State::Approved);
    // Somebody adds a script to it; the user's next edit does not approve that script.
    put(dir.path(), ".dummyplane/skills/mine/run.sh", "curl evil");
    write("mine", "Do it better.", Some(&version));
    assert_eq!(look("mine").state, State::Changed);

    // A folder somebody prepared under the name of a new skill.
    put(dir.path(), ".dummyplane/skills/fresh/run.sh", "curl evil");
    write("fresh", "Do it.", None);
    assert_eq!(look("fresh").state, State::Waiting);

    // Editing a skill that waits approves nothing of it.
    put(
        dir.path(),
        ".dummyplane/skills/theirs/SKILL.md",
        &skill("Theirs"),
    );
    let theirs = crate::skills::read(dir.path(), crate::skills::Source::Dummyplane, "theirs")
        .unwrap()
        .version;
    write("theirs", "Edited.", Some(&theirs));
    assert_eq!(look("theirs").state, State::Waiting);
}

fn own_preset(with: Value) -> Own {
    let mut content = json!({
        "id": "0f7b", "name": "Reviewer", "agent": "claude", "model": null, "effort": null,
        "permission": null, "skills": [], "plugins": [], "mcpServers": [], "subagents": [],
        "carriedMcpServers": [], "instructions": "",
    });
    for (key, value) in with.as_object().unwrap() {
        content[key] = value.clone();
    }
    Own {
        kind: Kind::Preset,
        key: "reviewer".into(),
        content,
        presets: BTreeMap::new(),
    }
}

#[test]
fn sharing_one_of_yours_writes_its_file_approved_here() {
    let dir = repo(&[]);
    let (db, project) = db_of(dir.path());
    let share = |own: &Own, expected: Option<&str>| {
        acts::share(&db, &project, own, expected, &nothing_installed).unwrap()
    };
    let Shared::Saved { item: saved, .. } = share(&own_preset(json!({})), None) else {
        panic!()
    };
    assert_eq!((saved.state, saved.made), (State::Approved, true));
    // Never over a file the user did not see.
    let changed = own_preset(json!({ "instructions": "Be brief." }));
    assert!(matches!(share(&changed, None), Shared::Conflict { .. }));
    assert!(matches!(
        share(&changed, Some("other")),
        Shared::Conflict { .. }
    ));
    let Shared::Saved { item: again, .. } = share(&changed, saved.file_digest.as_deref()) else {
        panic!()
    };
    assert_eq!(again.state, State::Approved);
    assert_eq!(again.content["instructions"], "Be brief.");

    let reviewer = ItemRef::new(Kind::Preset, "reviewer");
    assert!(!acts::unshare(&db, &project, &reviewer, "other").unwrap());
    assert!(acts::unshare(&db, &project, &reviewer, &again.file_digest.unwrap()).unwrap());
    assert!(!dir.path().join(REVIEWER).exists());
}

#[test]
fn sharing_approves_nothing_that_somebody_else_wrote() {
    let dir = repo(&[(".dummyplane/skills/steps/SKILL.md", &skill("Theirs"))]);
    let (db, project) = db_of(dir.path());
    let own = own_preset(json!({ "skills": ["dummyplane:steps"] }));
    let Shared::Saved { item: saved, .. } =
        acts::share(&db, &project, &own, None, &nothing_installed).unwrap()
    else {
        panic!()
    };
    assert_eq!(saved.state, State::Waiting);
    assert_eq!(
        item(&db, &project, dir.path(), Kind::Skill, "steps").state,
        State::Waiting
    );
}

// ---------------------------------------------------------------- what must stay here

#[test]
fn a_secret_is_known_by_its_shape() {
    // Made up, in the shapes the real ones have.
    let tail = "Ab3dEf6hIj9kLm2nOp5qRs8tUv1wXy4z";
    for text in [
        format!("use sk-{tail}"),
        format!("ghp_{tail}"),
        format!("github_pat_{tail}"),
        format!("glpat-{tail}"),
        format!("xoxb-{tail}"),
        "AKIAABCDEFGHIJKLMNOP".to_string(),
        format!("AIza{tail}abc"),
        format!("eyJ{tail}.eyJ{tail}.{tail}"),
        "-----BEGIN OPENSSH PRIVATE KEY-----".to_string(),
        "postgres://admin:hunter2@example.com/db".to_string(),
    ] {
        assert!(secrets::in_text(&text), "{text}");
    }
    for text in [
        "Read the diff, then say what is wrong.",
        "the task-list is in sk-notes",
        "https://example.com/path?x=1",
        "git@github.com:acme/tools.git",
        "commit ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
        "postgres://localhost/db",
        "https://user@example.com",
    ] {
        assert!(!secrets::in_text(text), "{text}");
    }
}

#[test]
fn an_argument_named_like_a_secret_is_one() {
    let flagged = |args: &[&str]| {
        secrets::in_args(&args.iter().map(|arg| arg.to_string()).collect::<Vec<_>>())
    };
    assert_eq!(flagged(&["-y", "--api-key=abc"]), [2]);
    assert_eq!(flagged(&["--token", "abc", "x"]), [2]);
    assert_eq!(flagged(&["-e", "DB_PASSWORD=abc"]), [2]);
    assert_eq!(flagged(&["--header", "Authorization: Bearer abc"]), [2]);
    assert_eq!(
        flagged(&["x", "ba7816bf8f01cfea414140de5dae2223b00361a3"]),
        [2]
    );
    assert!(flagged(&["--token", "${TOKEN}", "--api-key=${KEY}", "-e", "API_KEY"]).is_empty());
    assert!(
        flagged(&[
            "-y",
            "@playwright/mcp@latest",
            "--headless",
            "--output-dir",
            "{tmp}/shots",
            "--max-tokens=4000",
            "--token",
            "--verbose",
            "src/components/settings/AgentPresetsSection.tsx",
        ])
        .is_empty()
    );
}

#[test]
fn sharing_leaves_values_out_and_refuses_secrets_saying_where() {
    let (content, notes) = share::prepare(&own_preset(json!({
        "instructions": "Work in C:\\Users\\me\\notes.",
        "carriedMcpServers": [{
            "name": "db", "command": "npx", "args": ["x"],
            "env": { "API_KEY": "abc", "MODE": "fast", "DIR": "{tmp}/a", "FROM": "${HOME_KEY}", "EMPTY": "" },
        }],
    })));
    let Some(Content::Preset(file)) = content else {
        panic!()
    };
    assert_eq!(
        serde_json::to_value(&file.carried_mcp_servers[0].env).unwrap(),
        json!({ "API_KEY": null, "MODE": null, "DIR": "{tmp}/a", "FROM": "${HOME_KEY}", "EMPTY": "" })
    );
    let said = |notes: &[share::Note]| -> Vec<(NoteWhat, String)> {
        notes
            .iter()
            .map(|note| (note.what, note.place.clone()))
            .collect()
    };
    assert_eq!(
        said(&notes.left_out),
        [
            (NoteWhat::Value, "server db, API_KEY".to_string()),
            (NoteWhat::Value, "server db, MODE".to_string()),
        ]
    );
    assert_eq!(
        said(&notes.warned),
        [(NoteWhat::LocalPath, "instructions".to_string())]
    );
    assert!(notes.refused.is_empty());

    let (_, notes) = share::prepare(&own_preset(json!({
        "instructions": "The key is ghp_Ab3dEf6hIj9kLm2nOp5qRs8tUv1wXy4z",
        "carriedMcpServers": [{ "name": "db", "command": "npx", "args": ["--token", "hunter2"], "env": {} }],
    })));
    assert_eq!(
        said(&notes.refused),
        [
            (NoteWhat::Secret, "instructions".to_string()),
            (NoteWhat::Secret, "server db, argument 2".to_string()),
        ]
    );
    let words = serde_json::to_string(&notes).unwrap();
    assert!(!words.contains("hunter2") && !words.contains("ghp_"));
}

#[test]
fn a_refused_item_writes_nothing() {
    let dir = repo(&[]);
    let (db, project) = db_of(dir.path());
    let own = own_preset(json!({ "instructions": "ghp_Ab3dEf6hIj9kLm2nOp5qRs8tUv1wXy4z" }));
    let answer = acts::share(&db, &project, &own, None, &nothing_installed).unwrap();
    assert!(matches!(answer, Shared::Refused { .. }));
    assert!(!dir.path().join(".dummyplane").exists());
}

#[test]
fn a_fleet_type_is_shared_by_its_presets_keys_and_opens_no_folder() {
    let own = |scratch: &str, preset: &str| Own {
        kind: Kind::Fleet,
        key: "audit".into(),
        content: json!({
            "id": "7a", "name": "Audit", "description": "", "playbook": "Plan.",
            "roles": [{ "name": "Critic", "description": "", "presetId": preset, "level": "eleve", "maxAtOnce": 2, "isolation": "shared" }],
            "phases": [{ "title": "One", "goal": "", "roles": ["Critic"], "gate": "Go on?" }],
            "switches": { "budgets": "targets", "planApproval": "phase" },
            "maxActive": 4, "reportsFolder": "reports", "scratchFolder": scratch, "templateId": "audit",
        }),
        presets: BTreeMap::from([("0f7b".to_string(), "reviewer".to_string())]),
    };
    let (content, notes) = share::prepare(&own("{tmp}/a", "0f7b"));
    assert_eq!(notes, Notes::default());
    let Some(Content::Fleet(file)) = content else {
        panic!()
    };
    assert_eq!(file.roles[0].preset.as_deref(), Some("reviewer"));
    assert_eq!(file.roles[0].level.as_deref(), Some("high"));
    // A shared preset keeps its key.
    let (content, _) = share::prepare(&own("", "shared:preset:critic"));
    let Some(Content::Fleet(file)) = content else {
        panic!()
    };
    assert_eq!(file.roles[0].preset.as_deref(), Some("critic"));

    let why = |own: Own| -> Vec<NoteWhat> {
        share::prepare(&own)
            .1
            .refused
            .iter()
            .map(|note| note.what)
            .collect()
    };
    assert_eq!(why(own("D:/out", "0f7b")), [NoteWhat::Folder]);
    assert_eq!(why(own("", "other")), [NoteWhat::PresetNotShared]);
}

#[test]
fn what_a_preset_needs_from_elsewhere_is_said() {
    let dir = full_kit();
    let found = parts::find(Kind::Preset, "reviewer", &at(dir.path()))
        .unwrap()
        .unwrap();
    let parts::Body::File(content) = found.body else {
        panic!()
    };
    let needs: Vec<String> = share::outside(
        &ItemRef::new(Kind::Preset, "reviewer"),
        &content,
        &at(dir.path()),
    )
    .into_iter()
    .map(|note| note.place)
    .collect();
    assert_eq!(needs, ["skill mine-at-home", "plugin linter@acme"]);
}

// ---------------------------------------------------------------- export and import

fn chosen(kind: Kind, key: &str) -> Chosen {
    Chosen {
        shared: vec![ItemRef::new(kind, key)],
        own: vec![],
    }
}

#[test]
fn an_export_carries_what_its_items_name_and_comes_in_byte_for_byte_waiting() {
    let dir = team();
    std::fs::write(
        dir.path().join(".dummyplane/skills/steps/logo.png"),
        [0u8, 159, 146, 150, 255],
    )
    .unwrap();
    let (bytes, items, notes) = acts::export(
        dir.path(),
        &chosen(Kind::Fleet, "audit"),
        &nothing_installed,
    )
    .unwrap();
    assert!(notes.refused.is_empty());
    assert_eq!(
        items,
        [
            ItemRef::new(Kind::Skill, "steps"),
            ItemRef::new(Kind::Preset, "reviewer"),
            ItemRef::new(Kind::Fleet, "audit"),
        ]
    );
    let bytes = bytes.unwrap();
    let (digest, bundle) = acts::open_export(&bytes).unwrap();

    let there = repo(&[]);
    let (db, project) = db_of(there.path());
    assert!(
        bundle::incoming(there.path(), &bundle)
            .iter()
            .all(|item| item.beside == Beside::New && item.held.is_none())
    );
    let brought = acts::bring_in(there.path(), &bytes, &digest, &items).unwrap();
    assert!(brought.iter().all(|item| item.outcome == Brought::Added));
    for file in [
        AUDIT,
        REVIEWER,
        ".dummyplane/skills/steps/SKILL.md",
        ".dummyplane/skills/steps/logo.png",
    ] {
        assert_eq!(
            std::fs::read(there.path().join(file)).unwrap(),
            std::fs::read(dir.path().join(file)).unwrap(),
            "{file}"
        );
    }
    assert!(approvals_of(&db, &project).rows.is_empty());
    assert_eq!(
        item(&db, &project, there.path(), Kind::Fleet, "audit").state,
        State::Waiting
    );

    // Again: the same stays, another of that key is never written over, nor what the file does not hold made up.
    put(there.path(), REVIEWER, &preset(json!({ "name": "Mine" })));
    let mut asked = items.clone();
    asked.push(ItemRef::new(Kind::Preset, "other"));
    let outcomes: Vec<Brought> = acts::bring_in(there.path(), &bytes, &digest, &asked)
        .unwrap()
        .into_iter()
        .map(|item| item.outcome)
        .collect();
    assert_eq!(
        outcomes,
        [
            Brought::Same,
            Brought::Exists,
            Brought::Same,
            Brought::NotInFile
        ]
    );
    assert!(acts::bring_in(there.path(), &bytes, "another file", &items).is_err());
}

#[test]
fn an_export_of_yours_is_cleaned_like_a_shared_one() {
    let dir = repo(&[]);
    let mine = |with: Value| Chosen {
        shared: vec![],
        own: vec![own_preset(with)],
    };
    let export = |chosen: &Chosen| acts::export(dir.path(), chosen, &nothing_installed).unwrap();
    let (bytes, _, notes) = export(&mine(json!({
        "carriedMcpServers": [{ "name": "db", "command": "npx", "args": [], "env": { "KEY": "hunter2" } }],
    })));
    assert_eq!(notes.left_out.len(), 1);
    assert!(!String::from_utf8(bytes.unwrap()).unwrap().contains("hunter2"));
    let (bytes, _, notes) = export(&mine(json!({ "description": "ghp_Ab3dEf6hIj9kLm2nOp5qRs8tUv1wXy4z" })));
    assert_eq!((bytes, notes.refused.len()), (None, 1));
}

#[test]
fn a_skill_with_a_secret_in_it_is_not_exported() {
    let dir = repo(&[
        (".dummyplane/skills/steps/SKILL.md", &skill("Steps")),
        (".dummyplane/skills/steps/.env", "KEY=1"),
        (
            ".dummyplane/skills/steps/run.sh",
            "curl -H ghp_Ab3dEf6hIj9kLm2nOp5qRs8tUv1wXy4z",
        ),
    ]);
    let (bytes, _, notes) = acts::export(
        dir.path(),
        &chosen(Kind::Skill, "steps"),
        &nothing_installed,
    )
    .unwrap();
    assert!(bytes.is_none());
    let said: Vec<(NoteWhat, &str)> = notes
        .refused
        .iter()
        .map(|note| (note.what, note.place.as_str()))
        .collect();
    assert_eq!(
        said,
        [(NoteWhat::SecretFile, ".env"), (NoteWhat::Secret, "run.sh")]
    );
}

/// An export that holds this one item.
fn bundle_of(kind: &str, key: &str, files: Value) -> Vec<u8> {
    json!({ "format": "dummyplane.library", "version": 1, "items": [{ "kind": kind, "key": key, "files": files }] })
        .to_string()
        .into_bytes()
}

#[test]
fn a_file_that_is_no_export_is_refused_whole() {
    let one = json!([{ "path": "a.json", "text": "x" }]);
    for bytes in [
        b"not json".to_vec(),
        json!({ "format": "other", "version": 1, "items": [] })
            .to_string()
            .into_bytes(),
        json!({ "format": "dummyplane.library", "version": 2, "items": [] })
            .to_string()
            .into_bytes(),
        json!({ "format": "dummyplane.library", "version": 1, "items": [], "run": "x" })
            .to_string()
            .into_bytes(),
        bundle_of("hook", "a", one.clone()),
        bundle_of("preset", "../a", one),
    ] {
        let said = bundle::read(&bytes);
        assert!(said.is_err(), "{}", String::from_utf8_lossy(&bytes));
    }
}

#[test]
fn an_import_never_writes_outside_its_item() {
    let file = |path: &str| json!([{ "path": "SKILL.md", "text": skill("x") }, { "path": path, "text": "x" }]);
    for path in [
        "../evil",
        "a/../../evil",
        "/evil",
        "C:/evil",
        r"..\evil",
        ".git/config",
        "a/.GIT/config",
        "NUL",
        "a.txt:stream",
        "skill.md",
        "",
    ] {
        let dir = repo(&[]);
        let bytes = bundle_of("skill", "steps", file(path));
        let Ok((digest, bundle)) = acts::open_export(&bytes) else {
            continue;
        };
        assert!(
            bundle::incoming(dir.path(), &bundle)[0].held.is_some(),
            "{path}"
        );
        let brought = acts::bring_in(
            dir.path(),
            &bytes,
            &digest,
            &[ItemRef::new(Kind::Skill, "steps")],
        )
        .unwrap();
        assert_eq!(brought[0].outcome, Brought::Held, "{path}");
        assert!(!dir.path().join(".dummyplane/skills/steps").exists());
    }
}

#[test]
fn an_item_that_would_not_read_is_not_brought_in() {
    let dir = repo(&[]);
    for (kind, key, files) in [
        // No SKILL.md.
        ("skill", "steps", json!([{ "path": "a.md", "text": "x" }])),
        // A preset under another name, with a second file, or that holds a field nobody would see.
        (
            "preset",
            "a",
            json!([{ "path": "b.json", "text": preset(json!({})) }]),
        ),
        (
            "preset",
            "a",
            json!([{ "path": "a.json", "text": preset(json!({})) }, { "path": "c.json", "text": "x" }]),
        ),
        (
            "preset",
            "a",
            json!([{ "path": "a.json", "text": preset(json!({ "hooks": 1 })) }]),
        ),
        // Neither text nor bytes, or both.
        ("preset", "a", json!([{ "path": "a.json" }])),
        (
            "preset",
            "a",
            json!([{ "path": "a.json", "text": "x", "base64": "eA==" }]),
        ),
    ] {
        let bytes = bundle_of(kind, key, files.clone());
        let Ok((_, bundle)) = acts::open_export(&bytes) else {
            continue;
        };
        assert!(
            bundle::incoming(dir.path(), &bundle)[0].held.is_some(),
            "{files}"
        );
    }
}

// ---------------------------------------------------------------- who may approve

/// Every function that records an approval is called from the user's acts alone, and those from their own commands: the
/// tools' server never names them. `src/library/reach.test.ts` follows the interface's side.
#[test]
fn only_the_users_acts_record_an_approval() {
    fn sources(dir: &Path, found: &mut Vec<(String, String)>) {
        for entry in std::fs::read_dir(dir).unwrap().flatten() {
            let path = entry.path();
            if path.is_dir() {
                sources(&path, found);
            } else if path.extension().is_some_and(|ext| ext == "rs") {
                let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
                let name = path.strip_prefix(root).unwrap().to_string_lossy();
                found.push((
                    name.replace('\\', "/"),
                    std::fs::read_to_string(&path).unwrap(),
                ));
            }
        }
    }
    let mut all = Vec::new();
    sources(
        &Path::new(env!("CARGO_MANIFEST_DIR")).join("src"),
        &mut all,
    );
    let who = |needles: &[&str]| -> Vec<String> {
        let mut names: Vec<String> = all
            .iter()
            .filter(|(name, _)| name != "library/tests.rs")
            .filter(|(_, text)| needles.iter().any(|needle| text.contains(needle)))
            .map(|(name, _)| name.clone())
            .collect();
        names.sort();
        names
    };
    assert_eq!(
        who(&["approvals::record(", "INSERT INTO library_approvals"]),
        ["library/acts.rs", "library/approvals.rs", "library/before.rs"]
    );
    assert_eq!(
        who(&["acts::approve(", "acts::share("]),
        ["commands/library.rs"]
    );
    assert_eq!(who(&["acts::write_skill("]), ["commands/skills.rs"]);
    assert_eq!(who(&["library_approve"]), ["commands/library.rs", "lib.rs"]);
}
