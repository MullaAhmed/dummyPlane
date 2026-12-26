use std::collections::BTreeMap;
use std::path::Path;

use serde_json::{Value, json};
use tempfile::TempDir;

use super::acts::{self, Chosen, Shared};
use super::approvals::Approvals;
use super::bundle;
use super::copy;
use super::file::{self, Content};
use super::fingerprint::{self, Part, What};
use super::parts::{self, At};
use super::share::{self, NeedKind, NoteWhat, Notes, Own};
use super::shelf::{Item, Shelf};
use super::waiting::{self, Approval, Decision, Outcome, Where};
use super::{HeldWhy, ItemRef, Kind, secrets, shared_id};
use crate::agents::extensions::{ClaudeExtensions, ExtensionItem, Source};
use crate::db::Db;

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
pub(super) fn link(from: &Path, to: &Path) {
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

fn parts_of(folder: &Path, kind: Kind, key: &str) -> Vec<Part> {
    parts::find(kind, key, &at(folder)).unwrap().unwrap().parts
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
        pieces: vec![],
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
    assert_ne!(of(std::slice::from_ref(&a)), was);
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
    let twice =
        r#"{"format":"dummyplane.preset","version":1,"name":"A","name":"B","agent":"claude"}"#;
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
    for (scratch, reports) in [
        ("", ""),
        ("{tmp}", "reports/{mission}"),
        ("{tmp}/a/{mission}", "r"),
    ] {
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
    // A link to a folder inside a repository is in it.
    let by = loose.path().join("by");
    link(&by, &app);
    let real = dunce::canonicalize(dir.path()).unwrap();
    assert_eq!(
        parts::roots(&by),
        [
            real.join("packages").join("app"),
            real.join("packages"),
            real
        ]
    );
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
        (
            ".claude/agents/critic.md",
            "---\nname: critic\n---\nBe hard.",
        ),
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
    let now = || {
        Shelf::new(at(dir.path()))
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
    put(
        dir.path(),
        ".claude/skills/mine-at-home/SKILL.md",
        "Now here.",
    );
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
        &dir.path()
            .join(".dummyplane")
            .join("library")
            .join("presets"),
        elsewhere.path(),
    );
    assert!(parts::keys(Kind::Preset, dir.path()).is_empty());
    for key in ["../reviewer", "Reviewer.", "", "a/b"] {
        assert!(parts::find(Kind::Preset, key, &at(dir.path())).is_none());
    }
}

// ---------------------------------------------------------------- what the list says

fn look(folder: &Path, kind: Kind, key: &str) -> Item {
    Shelf::new(at(folder)).look(kind, key).unwrap()
}

/// A fleet type whose role runs the full kit.
fn team() -> TempDir {
    let dir = full_kit();
    put(
        dir.path(),
        AUDIT,
        &fleet(
            json!({ "roles": [{ "name": "Critic", "isolation": "own", "preset": "reviewer" }] }),
        ),
    );
    dir
}

#[test]
fn an_item_says_what_it_is_and_one_byte_makes_another_version() {
    let dir = full_kit();
    let shown = look(dir.path(), Kind::Preset, "reviewer");
    assert_eq!(shown.id, shared_id(Kind::Preset, "reviewer"));
    assert_eq!(
        (shown.name.as_str(), shown.path.as_str()),
        ("Reviewer", REVIEWER)
    );
    assert!(shown.held.is_none() && shown.file_digest.is_some());
    assert_eq!(look(dir.path(), Kind::Preset, "reviewer"), shown);

    let run = ".claude/skills/review-folder/run.sh";
    let was = std::fs::read_to_string(dir.path().join(run)).unwrap();
    put(dir.path(), run, "echo 2");
    let changed = look(dir.path(), Kind::Preset, "reviewer");
    assert_ne!(changed.fingerprint, shown.fingerprint);
    // Its own file did not change: another one it reads did.
    assert_eq!(changed.file_digest, shown.file_digest);
    put(dir.path(), run, &was);
    assert_eq!(look(dir.path(), Kind::Preset, "reviewer"), shown);
}

#[test]
fn approving_an_item_approves_all_it_names_and_nothing_else_until_one_of_them_changes() {
    let dir = team();
    let root = dir.path();
    let db = Db::open_in_memory().unwrap();
    db.with(|conn| {
        conn.execute(
            "INSERT INTO projects (id, name, path, position, created_at, last_opened_at)
             VALUES ('p', 'x', ?1, 0, 0, 0)",
            [&root.to_string_lossy()],
        )?;
        Ok(())
    })
    .unwrap();
    let approvals = Approvals::default();
    let stands = |kind, key| waiting::approval(&look(root, kind, key), &approvals.of(&db, "p").0);
    let approve = |id: &str, fingerprint: &str| {
        let at = Where {
            project_id: "p",
            project: root,
            folder: root,
            program: None,
            installed: &nothing_installed,
        };
        let chosen = [waiting::Chosen {
            id: id.into(),
            fingerprint: fingerprint.into(),
        }];
        let outcome = waiting::decide(&approvals, &db, at, &chosen, Decision::Approve);
        matches!(outcome, Outcome::Done { saved: true, .. })
    };
    let shown = look(root, Kind::Fleet, "audit");
    let print = shown.fingerprint.clone().unwrap();
    assert_eq!(stands(Kind::Fleet, "audit"), Some(Approval::Waiting));
    // Copied among the user's own only in the version they approved.
    let copied = |kind, key: &str, fingerprint: &str| {
        let shelf = Shelf::new(at(root));
        let known = approvals.of(&db, "p").0;
        copy::of(&shelf, &known, &ItemRef::new(kind, key), fingerprint)
    };
    assert_eq!(copied(Kind::Fleet, "audit", &print), None);

    // All it would approve can be read first: its own file, and what each item it names runs or says.
    let texts = |id: &str| {
        let at = Where {
            project_id: "p",
            project: root,
            folder: root,
            program: None,
            installed: &nothing_installed,
        };
        waiting::texts(&approvals, &db, at, id).unwrap()
    };
    let read = texts(&shown.id);
    assert_eq!(read.len(), shown.pieces.len());
    for text in &read {
        assert!(text.now.is_some() && text.before.is_none(), "{text:?}");
    }
    let says = |path: &str, word: &str| {
        let now = read
            .iter()
            .filter(|text| text.path == path)
            .filter_map(|text| text.now.as_deref());
        assert!(now.into_iter().any(|text| text.contains(word)), "{path}");
    };
    says(AUDIT, "Critic");
    says(REVIEWER, "critic");
    says(".claude/skills/review-folder/run.sh", "echo 1");
    says(".mcp.json", "node tools/tickets.mjs");
    says("tools/db.mjs", "d");
    says(".dummyplane/skills/steps/SKILL.md", "Do it.");
    assert!(texts("shared:fleet:none").is_empty());

    // Not under another's fingerprint, nor when something it names changed since it was shown.
    let other = look(root, Kind::Preset, "reviewer").fingerprint.unwrap();
    assert!(!approve(&shown.id, &other));
    put(root, "tools/db.mjs", "changed");
    assert!(!approve(&shown.id, &print));
    assert!(!approve("shared:fleet:none", &print) && !approve("audit", &print));
    put(root, "tools/db.mjs", "d");
    assert_eq!(stands(Kind::Fleet, "audit"), Some(Approval::Waiting));

    assert!(approve(&shown.id, &print));
    for (kind, key) in [
        (Kind::Fleet, "audit"),
        (Kind::Preset, "reviewer"),
        (Kind::Skill, "steps"),
    ] {
        assert_eq!(stands(kind, key), Some(Approval::Approved), "{key}");
    }
    let team = copied(Kind::Fleet, "audit", &print).unwrap();
    assert_eq!(team.fleet, Some(shown.content.clone()));
    let keys: Vec<&str> = team.presets.iter().map(|one| one.key.as_str()).collect();
    assert_eq!(keys, ["reviewer"]);
    let reviewer = look(root, Kind::Preset, "reviewer");
    let of_it = copied(
        Kind::Preset,
        "reviewer",
        reviewer.fingerprint.as_deref().unwrap(),
    );
    assert_eq!(of_it.unwrap().presets[0].content, reviewer.content);
    assert_eq!(copied(Kind::Preset, "reviewer", &print), None);
    let steps = look(root, Kind::Skill, "steps").fingerprint.unwrap();
    assert_eq!(copied(Kind::Skill, "steps", &steps), None);
    // The same files as the project's setup: what the item does not name still waits there.
    let (now, _) = waiting::look(&approvals, &db, "p", root, root, None);
    let left: Vec<&str> = now.waits.iter().map(|one| one.unit.name.as_str()).collect();
    assert_eq!(left, ["other"]);

    put(root, "tools/db.mjs", "changed");
    assert_eq!(stands(Kind::Fleet, "audit"), Some(Approval::Changed));
    assert_eq!(copied(Kind::Fleet, "audit", &print), None);
    let changed = look(root, Kind::Fleet, "audit").fingerprint.unwrap();
    assert_eq!(copied(Kind::Fleet, "audit", &changed), None);
    let now = serde_json::to_value(texts(&shown.id)).unwrap();
    assert_eq!(
        now,
        json!([{ "path": "tools/db.mjs", "before": "d", "now": "changed" }])
    );
    assert_eq!(stands(Kind::Skill, "steps"), Some(Approval::Approved));
    put(root, "tools/db.mjs", "d");
    assert_eq!(stands(Kind::Fleet, "audit"), Some(Approval::Approved));
}

#[test]
fn a_fleet_type_lists_its_presets_and_their_skills_and_changes_with_them() {
    let dir = team();
    let all = [
        (Kind::Fleet, "audit"),
        (Kind::Preset, "reviewer"),
        (Kind::Skill, "steps"),
    ];
    let shown = look(dir.path(), Kind::Fleet, "audit");
    let with: Vec<(Kind, &str)> = shown
        .with
        .iter()
        .map(|with| (with.kind, with.key.as_str()))
        .collect();
    assert_eq!(with, all[1..]);
    let prints = || all.map(|(kind, key)| look(dir.path(), kind, key).fingerprint.unwrap());
    let before = prints();
    // A change three names away.
    put(
        dir.path(),
        ".dummyplane/skills/steps/SKILL.md",
        &skill("Other"),
    );
    for (was, is) in before.iter().zip(prints()) {
        assert_ne!(*was, is);
    }
}

#[test]
fn a_fleet_type_without_its_preset_is_held_not_run_on_everything() {
    let dir = team();
    std::fs::remove_file(dir.path().join(REVIEWER)).unwrap();
    let shown = look(dir.path(), Kind::Fleet, "audit");
    assert_eq!(shown.fingerprint, None);
    let held = shown.held.unwrap();
    assert_eq!(
        (held.why, held.subject.as_str()),
        (HeldWhy::MissingItem, "reviewer")
    );
}

#[test]
fn a_preset_whose_shared_skill_is_not_here_says_which() {
    let dir = team();
    std::fs::remove_dir_all(dir.path().join(".dummyplane/skills/steps")).unwrap();
    let steps = [ItemRef::new(Kind::Skill, "steps")];
    for (kind, key) in [(Kind::Preset, "reviewer"), (Kind::Fleet, "audit")] {
        let shown = look(dir.path(), kind, key);
        assert_eq!(shown.missing_items, steps, "{key}");
        assert!(shown.fingerprint.is_some(), "{key}");
    }
}

#[test]
fn a_file_that_does_not_read_is_listed_held_and_can_still_be_replaced() {
    let dir = repo(&[(REVIEWER, &preset(json!({ "hooks": 1 })))]);
    let shown = look(dir.path(), Kind::Preset, "reviewer");
    assert_eq!(shown.held.unwrap().why, HeldWhy::Format);
    assert_eq!(
        (shown.name.as_str(), shown.content),
        ("reviewer", Value::Null)
    );
    assert!(shown.fingerprint.is_none() && shown.file_digest.is_some());
}

#[test]
fn a_value_its_author_left_out_is_listed_as_missing() {
    let dir = repo(&[(
        REVIEWER,
        &preset(
            json!({ "carriedMcpServers": [{ "name": "db", "command": "npx", "env": { "KEY": null, "MODE": "fast" } }] }),
        ),
    )]);
    let missing = look(dir.path(), Kind::Preset, "reviewer").missing_values;
    let missing: Vec<(&str, &str)> = missing
        .iter()
        .map(|value| (value.server.as_str(), value.name.as_str()))
        .collect();
    assert_eq!(missing, [("db", "KEY")]);
}

#[test]
fn what_a_preset_needs_on_each_pc_is_listed_with_what_this_one_has() {
    let dir = full_kit();
    let mut shown = look(dir.path(), Kind::Preset, "reviewer");
    let said = |item: &Item| -> Vec<(NeedKind, String, Option<bool>)> {
        item.needs
            .iter()
            .map(|need| (need.kind, need.name.clone(), need.here))
            .collect()
    };
    let expected = |skill: Option<bool>, plugin: Option<bool>| {
        vec![
            (NeedKind::Skill, "mine-at-home".to_string(), skill),
            (NeedKind::Plugin, "linter@acme".to_string(), plugin),
        ]
    };
    assert_eq!(said(&shown), expected(None, None));
    let mut installed = ClaudeExtensions::default();
    shown.on_this_pc(&installed);
    assert_eq!(said(&shown), expected(Some(false), Some(false)));
    installed.skills.push(ExtensionItem {
        id: "mine-at-home".into(),
        name: "mine-at-home".into(),
        description: None,
        source: Source::User,
        enabled: true,
        fixed: None,
        plugin: None,
        awaiting_approval: false,
    });
    shown.on_this_pc(&installed);
    assert_eq!(said(&shown), expected(Some(true), Some(false)));
}

#[test]
fn a_plugin_says_the_version_this_pc_has_and_another_is_another_fingerprint() {
    let dir = repo(&[(LINTER, &plugin_file())]);
    let look = |version: Option<&str>| {
        let installed = |id: &str| version.filter(|_| id == "linter@acme").map(String::from);
        let item = Shelf::new(At {
            project: dir.path(),
            folder: dir.path(),
            installed: &installed,
        })
        .look(Kind::Plugin, "linter")
        .unwrap();
        (item.installed, item.fingerprint.unwrap())
    };
    let (absent, its_authors) = look(None);
    assert_eq!(absent, None);
    // The version its author has.
    assert_eq!(
        look(Some("1.2.0")),
        (Some("1.2.0".into()), its_authors.clone())
    );
    assert_ne!(look(Some("1.3.0")).1, its_authors);
}

#[test]
fn the_whole_library_is_listed_by_kind_then_key() {
    let dir = team();
    put(dir.path(), LINTER, &plugin_file());
    put(dir.path(), ".dummyplane/library/presets/notes.txt", "x");
    put(dir.path(), ".dummyplane/library/presets/Bad Name.json", "x");
    let listed: Vec<(Kind, String)> = Shelf::new(at(dir.path()))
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
    assert!(
        Shelf::new(at(&dir.path().join("nowhere")))
            .list()
            .is_empty()
    );
}

/// The names `src/library/types.ts` reads.
#[test]
fn the_interface_gets_these_names() {
    fn names(value: &Value) -> Vec<&str> {
        let mut names: Vec<&str> = value
            .as_object()
            .unwrap()
            .keys()
            .map(String::as_str)
            .collect();
        names.sort_unstable();
        names
    }
    let dir = team();
    let item = serde_json::to_value(look(dir.path(), Kind::Preset, "reviewer")).unwrap();
    assert_eq!(
        names(&item),
        [
            "approval",
            "content",
            "description",
            "fileDigest",
            "fingerprint",
            "held",
            "id",
            "installed",
            "key",
            "kind",
            "missingItems",
            "missingValues",
            "name",
            "needs",
            "parts",
            "path",
            "with"
        ]
    );
    assert_eq!(item["kind"], "preset");
    assert_eq!(
        names(&item["parts"][0]),
        ["digest", "files", "name", "path", "what"]
    );
    assert_eq!(
        item["needs"][1],
        json!({ "kind": "plugin", "name": "linter@acme", "here": null })
    );
    assert_eq!(
        serde_json::to_value(Notes::default()).unwrap(),
        json!({ "leftOut": [], "refused": [], "warned": [], "needs": [] })
    );
    let saved = acts::share(dir.path(), &own_preset(json!({})), None, &nothing_installed).unwrap();
    assert_eq!(serde_json::to_value(saved).unwrap()["status"], "conflict");
}

// ---------------------------------------------------------------- sharing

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
fn sharing_one_of_yours_writes_its_file_and_never_over_one_not_seen() {
    let dir = repo(&[]);
    let share = |own: &Own, expected: Option<&str>| {
        acts::share(dir.path(), own, expected, &nothing_installed).unwrap()
    };
    let Shared::Saved { item: saved, .. } = share(&own_preset(json!({})), None) else {
        panic!()
    };
    let saved = saved.unwrap();
    assert_eq!(*saved, look(dir.path(), Kind::Preset, "reviewer"));
    let changed = own_preset(json!({ "instructions": "Be brief." }));
    for expected in [None, Some("other")] {
        let Shared::Conflict { item: Some(there) } = share(&changed, expected) else {
            panic!("{expected:?}")
        };
        assert_eq!(there, saved);
    }
    let Shared::Saved { item: again, .. } = share(&changed, saved.file_digest.as_deref()) else {
        panic!()
    };
    let again = again.unwrap();
    assert_eq!(again.content["instructions"], "Be brief.");

    let reviewer = ItemRef::new(Kind::Preset, "reviewer");
    assert!(!acts::unshare(dir.path(), &reviewer, "other").unwrap());
    assert!(dir.path().join(REVIEWER).exists());
    assert!(acts::unshare(dir.path(), &reviewer, &again.file_digest.unwrap()).unwrap());
    assert!(!dir.path().join(REVIEWER).exists());
}

#[test]
fn a_key_that_is_a_path_is_neither_written_nor_deleted() {
    let dir = repo(&[("evil.json", "{}")]);
    let mut own = own_preset(json!({}));
    own.key = "../../../evil".into();
    let wrote = acts::share(dir.path(), &own, None, &nothing_installed);
    assert!(matches!(wrote, Err(_) | Ok(Shared::Refused { .. })));
    let digest = fingerprint::file(&dir.path().join("evil.json"), "evil").unwrap();
    let item = ItemRef::new(Kind::Preset, "../../../evil");
    assert!(acts::unshare(dir.path(), &item, &digest).is_err());
    assert_eq!(
        std::fs::read_to_string(dir.path().join("evil.json")).unwrap(),
        "{}"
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
    let own = own_preset(json!({ "instructions": "ghp_Ab3dEf6hIj9kLm2nOp5qRs8tUv1wXy4z" }));
    let answer = acts::share(dir.path(), &own, None, &nothing_installed).unwrap();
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
    let needs: Vec<String> = share::needs_of(
        &ItemRef::new(Kind::Preset, "reviewer"),
        &content,
        &at(dir.path()),
    )
    .into_iter()
    .map(|note| note.place)
    .collect();
    assert_eq!(needs, ["skill mine-at-home", "plugin linter@acme"]);
}

// ---------------------------------------------------------------- export

fn chosen(kind: Kind, key: &str) -> Chosen {
    Chosen {
        shared: vec![ItemRef::new(kind, key)],
        own: vec![],
    }
}

#[test]
fn an_export_carries_what_its_items_name_byte_for_byte() {
    let dir = team();
    let logo = [0u8, 159, 146, 150, 255];
    std::fs::write(dir.path().join(".dummyplane/skills/steps/logo.png"), logo).unwrap();
    let export = acts::export(
        dir.path(),
        &chosen(Kind::Fleet, "audit"),
        &nothing_installed,
    )
    .unwrap();
    assert!(export.notes.refused.is_empty());
    assert_eq!(
        export.items,
        [
            ItemRef::new(Kind::Skill, "steps"),
            ItemRef::new(Kind::Preset, "reviewer"),
            ItemRef::new(Kind::Fleet, "audit"),
        ]
    );
    let bundle = bundle::read(&export.bytes.unwrap()).unwrap();
    let inside = bundle::inside(&bundle);
    assert!(inside.iter().all(|item| item.held.is_none()));
    assert!(inside[0].files.contains(&"logo.png".to_string()));
    let bytes = |item: usize, path: &str| {
        let file = bundle.items[item].files.iter().find(|one| one.path == path);
        file.unwrap().bytes().unwrap()
    };
    assert_eq!(bytes(0, "logo.png"), logo);
    for (item, path, file) in [
        (0, "SKILL.md", ".dummyplane/skills/steps/SKILL.md"),
        (1, "reviewer.json", REVIEWER),
        (2, "audit.json", AUDIT),
    ] {
        assert_eq!(
            bytes(item, path),
            std::fs::read(dir.path().join(file)).unwrap()
        );
    }
}

#[test]
fn an_export_goes_without_nothing_in_silence() {
    let dir = team();
    put(dir.path(), REVIEWER, &preset(json!({ "hooks": 1 })));
    for (kind, key) in [(Kind::Fleet, "audit"), (Kind::Skill, "gone")] {
        let export = acts::export(dir.path(), &chosen(kind, key), &nothing_installed).unwrap();
        assert_eq!(export.bytes, None, "{key}");
        assert_eq!(export.notes.refused[0].what, NoteWhat::Unread, "{key}");
    }
}

#[test]
fn an_export_of_yours_is_cleaned_like_a_shared_one() {
    let dir = repo(&[]);
    let export = |with: Value| {
        let mine = Chosen {
            shared: vec![],
            own: vec![own_preset(with)],
        };
        acts::export(dir.path(), &mine, &nothing_installed).unwrap()
    };
    let cleaned = export(json!({
        "carriedMcpServers": [{ "name": "db", "command": "npx", "args": [], "env": { "KEY": "hunter2" } }],
    }));
    assert_eq!(cleaned.notes.left_out.len(), 1);
    let text = String::from_utf8(cleaned.bytes.unwrap()).unwrap();
    assert!(!text.contains("hunter2"));
    let refused = export(json!({ "description": "ghp_Ab3dEf6hIj9kLm2nOp5qRs8tUv1wXy4z" }));
    assert_eq!((refused.bytes, refused.notes.refused.len()), (None, 1));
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
    let export = acts::export(
        dir.path(),
        &chosen(Kind::Skill, "steps"),
        &nothing_installed,
    )
    .unwrap();
    assert!(export.bytes.is_none());
    let said: Vec<(NoteWhat, &str)> = export
        .notes
        .refused
        .iter()
        .map(|note| (note.what, note.place.as_str()))
        .collect();
    assert_eq!(
        said,
        [(NoteWhat::SecretFile, ".env"), (NoteWhat::Secret, "run.sh")]
    );
}

#[test]
fn an_export_is_saved_whole_as_a_json_file() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("team.json");
    acts::save_export(&file, b"one").unwrap();
    acts::save_export(&file, b"two").unwrap();
    assert_eq!(std::fs::read(&file).unwrap(), b"two");
    for path in [
        dir.path().join("run.cmd"),
        dir.path().join("json"),
        "team.json".into(),
    ] {
        assert!(acts::save_export(&path, b"x").is_err(), "{path:?}");
    }
    // A folder is there: it stays, and nothing is left beside it.
    let folder = dir.path().join("folder.json");
    std::fs::create_dir(&folder).unwrap();
    assert!(acts::save_export(&folder, b"x").is_err());
    assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 2);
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
fn an_item_of_an_export_never_leads_out_of_its_folder() {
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
        let bytes = bundle_of("skill", "steps", file(path));
        let Ok(bundle) = bundle::read(&bytes) else {
            continue;
        };
        assert!(bundle::inside(&bundle)[0].held.is_some(), "{path}");
    }
}

#[test]
fn an_item_of_an_export_that_would_not_read_is_held() {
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
        let Ok(bundle) = bundle::read(&bytes) else {
            continue;
        };
        assert!(bundle::inside(&bundle)[0].held.is_some(), "{files}");
    }
}

// ---------------------------------------------------------------- nothing is put in use

/// What is shared is only listed, shared, exported and approved, by the commands of the user's own screens. A launch, an
/// agent's tool or a mission knows of what waits alone, to go without it: none may read an item, nor approve anything.
#[test]
fn nothing_but_its_own_commands_uses_the_library() {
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
    sources(&Path::new(env!("CARGO_MANIFEST_DIR")).join("src"), &mut all);
    let users = all.iter().filter(|(name, text)| {
        !name.starts_with("library/")
            && (text.contains("library::") || text.contains("dummyplane/library"))
    });
    let its_own = ["commands/approval.rs", "commands/library.rs", "lib.rs"];
    let mut starts = Vec::new();
    for (name, text) in users.filter(|(name, _)| !its_own.contains(&name.as_str())) {
        starts.push(name.as_str());
        assert!(!text.contains("dummyplane/library"), "{name}");
        for (at, word) in text.match_indices("library::") {
            let used = &text[at + word.len()..];
            let module = used.split(|c: char| !c.is_alphanumeric()).next();
            let known = ["hold", "carry", "setup", "waiting", "approvals"];
            assert!(
                module.is_some_and(|module| known.contains(&module)),
                "{name}: {module:?}"
            );
        }
        // Of these, what approves, declines or shows the texts for it.
        for act in [
            "waiting::decide",
            "waiting::texts",
            "waiting::{",
            "waiting::Chosen",
            "waiting::Decision",
            ".approve(",
            ".decline(",
        ] {
            assert!(!text.contains(act), "{name}: {act}");
        }
    }
    starts.sort_unstable();
    assert_eq!(
        starts,
        [
            "agents/chat_kit.rs",
            "agents/claude_settings.rs",
            "agents/codex_profile.rs",
            "agents/extensions.rs",
            // A browser's copy of a skill goes only where the person approved it.
            "chat_client/app_bridge/changes.rs",
            "commands/agents.rs",
            "commands/engine.rs",
            "commands/project.rs",
            "commands/skills.rs",
            "memory.rs",
            "pty/shell.rs",
            "skills.rs",
        ]
    );
    let (_, wiring) = all.iter().find(|(name, _)| name == "lib.rs").unwrap();
    for line in wiring.lines().filter(|line| line.contains("library::")) {
        // At its start the app only reads what was approved, and settles the first day.
        let known = [
            "commands::library::",
            "app.manage(library::approvals::Approvals::default());",
            "app.state::<library::approvals::Approvals>(),",
            "library::before::settle_all(&approvals, &db);",
        ];
        assert!(
            known.iter().any(|one| line.trim().starts_with(one)),
            "{line}"
        );
    }
}
