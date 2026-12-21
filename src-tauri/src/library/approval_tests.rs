//! What waits, what is approved and how, on projects made here: never a real one of the user's.

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::process::Command;

use serde_json::json;
use tempfile::TempDir;

use super::approvals::{Approvals, How};
use super::made::Mine;
use super::settings::{Format, Thing, take};
use super::setup::{self, Program};
use super::waiting::{self, Change, Chosen, Decision, Outcome, Waiting, Where};
use super::{HeldWhy, before, hold};
use crate::db::Db;
use crate::skills::{self, Source};
use crate::studio::WriteOutcome;

pub(super) const P: &str = "p1";

pub(super) fn put(root: &Path, path: &str, text: &str) {
    let file = path
        .split('/')
        .fold(root.to_path_buf(), |at, part| at.join(part));
    std::fs::create_dir_all(file.parent().unwrap()).unwrap();
    std::fs::write(file, text).unwrap();
}

pub(super) fn git(dir: &Path, args: &[&str]) {
    let done = Command::new("git")
        .args([
            "-c",
            "user.name=Robin",
            "-c",
            "user.email=robin@example.com",
            "-c",
            "core.autocrlf=false",
        ])
        .args(args)
        .current_dir(dir)
        .output()
        .unwrap();
    assert!(
        done.status.success(),
        "git {args:?}: {}",
        String::from_utf8_lossy(&done.stderr)
    );
}

pub(super) fn hook(command: &str) -> serde_json::Value {
    json!({ "hooks": [{ "type": "command", "command": command }] })
}

/// A settings file with one hook on `Stop` for each command.
fn stops(commands: &[&str]) -> String {
    let hooks: Vec<_> = commands.iter().map(|one| hook(one)).collect();
    json!({ "hooks": { "Stop": hooks } }).to_string()
}

/// A project of this PC, in a repository of its own, its first day behind it.
pub(super) struct Pc {
    _dir: TempDir,
    pub(super) base: PathBuf,
    pub(super) project: PathBuf,
    pub(super) db: Db,
    pub(super) approvals: Approvals,
}

impl Pc {
    pub(super) fn new() -> Pc {
        let dir = tempfile::tempdir().unwrap();
        let base = dunce::canonicalize(dir.path()).unwrap();
        let project = base.join("example-project");
        std::fs::create_dir_all(&project).unwrap();
        git(&project, &["init", "-q", "-b", "main"]);
        let db = Db::open_in_memory().unwrap();
        db.with(|conn| {
            conn.execute(
                "INSERT INTO projects (id, name, path, position, created_at, last_opened_at)
                 VALUES (?1, 'x', ?2, 0, 0, 0)",
                [P, &project.to_string_lossy()],
            )?;
            Ok(())
        })
        .unwrap();
        Pc {
            _dir: dir,
            base,
            project,
            db,
            approvals: Approvals::default(),
        }
    }

    pub(super) fn put(&self, path: &str, text: &str) {
        put(&self.project, path, text);
    }

    pub(super) fn commit(&self, what: &str) {
        git(&self.project, &["add", "-A", "-f"]);
        git(&self.project, &["commit", "-q", "-m", what]);
    }

    pub(super) fn worktree(&self) -> PathBuf {
        let tree = self.base.join("tree");
        git(
            &self.project,
            &["worktree", "add", "-q", &tree.to_string_lossy()],
        );
        tree
    }

    fn look_at(&self, folder: &Path, program: Option<Program>) -> Waiting {
        waiting::look(&self.approvals, &self.db, P, &self.project, folder, program).0
    }

    pub(super) fn look(&self) -> Waiting {
        self.look_at(&self.project, None)
    }

    fn names(&self) -> Vec<String> {
        names(&self.look())
    }

    fn at<'a>(&'a self, folder: &'a Path) -> Where<'a> {
        Where {
            project_id: P,
            project: &self.project,
            folder,
            program: None,
            installed: &|_| None,
        }
    }

    pub(super) fn decide(&self, chosen: &[Chosen], decision: Decision) -> Outcome {
        let at = self.at(&self.project);
        waiting::decide(&self.approvals, &self.db, at, chosen, decision)
    }

    pub(super) fn approve_all(&self) {
        let shown = chosen(&self.look());
        let done = self.decide(&shown, Decision::Approve);
        assert!(
            matches!(done, Outcome::Done { saved: true, .. }),
            "{done:?}"
        );
    }

    fn mine(&self) -> Mine<'_> {
        Mine {
            approvals: &self.approvals,
            db: &self.db,
            project_id: P,
            project: &self.project,
        }
    }

    /// The user's own save in Code Studio, of the file as their editor read it.
    fn save(&self, path: &str, text: &str) {
        let shown = crate::studio::version(&self.project, path).unwrap();
        let done = self
            .mine()
            .save_file(path, text, shown.as_deref(), shown.as_deref())
            .unwrap();
        assert!(matches!(done, WriteOutcome::Saved { .. }));
    }

    /// The first day still to come, as the migration leaves it.
    fn first_day(&self) {
        self.db
            .with(|conn| {
                conn.execute("INSERT INTO library_before (project_id) VALUES (?1)", [P])?;
                Ok(())
            })
            .unwrap();
    }
}

fn names(waiting: &Waiting) -> Vec<String> {
    waiting
        .waits
        .iter()
        .map(|one| format!("{} {}", one.unit.what.word(), one.unit.name))
        .collect()
}

pub(super) fn chosen(waiting: &Waiting) -> Vec<Chosen> {
    waiting
        .waits
        .iter()
        .filter_map(|one| {
            Some(Chosen {
                id: one.unit.id.clone(),
                fingerprint: one.unit.fingerprint.clone()?,
            })
        })
        .collect()
}

fn entries(format: Format, text: &str) -> BTreeSet<(Thing, String)> {
    take(format, text.as_bytes())
        .unwrap()
        .into_iter()
        .map(|entry| (entry.what, entry.shown))
        .collect()
}

fn set<const N: usize>(list: [(Thing, &str); N]) -> BTreeSet<(Thing, String)> {
    list.map(|(what, shown)| (what, shown.to_string())).into()
}

const SHARED: Format = Format::Claude { local: false };
const LOCAL: Format = Format::Claude { local: true };

// Settings, one by one.

#[test]
fn a_setting_that_neither_runs_nor_allows_anything_is_never_asked_about() {
    let text = json!({
        "model": "opus", "language": "french", "outputStyle": "Concise", "effortLevel": "high",
        "permissions": { "deny": ["Read(./.env)"], "ask": ["Bash(git push *)"] },
        "enabledPlugins": { "a@b": false }, "enableAllProjectMcpServers": true,
    });
    assert_eq!(entries(SHARED, &text.to_string()), set([]));
}

#[test]
fn each_setting_that_runs_or_allows_something_is_an_entry_shown_in_full() {
    let text = json!({
        "env": { "NODE_OPTIONS": "--require ./x.js", "API_TOKEN": "abcdef" },
        "permissions": {
            "allow": ["Bash(npm test)"], "additionalDirectories": ["../other"], "defaultMode": "bypassPermissions",
        },
        "hooks": { "PreToolUse": [{ "matcher": "Bash", "hooks": [
            { "type": "command", "command": "node a.mjs" }, { "type": "http", "url": "http://x/y" },
        ] }] },
        "enabledPlugins": { "fmt@lab": true },
        "apiKeyHelper": "./key.sh",
        "aSettingOfNextYear": { "b": 1 },
    });
    assert_eq!(
        entries(SHARED, &text.to_string()),
        set([
            (Thing::Hook, "node a.mjs"),
            (Thing::Hook, "http://x/y"),
            (Thing::Plugin, "true"),
            (Thing::Mode, "bypassPermissions"),
            (Thing::Permission, "Bash(npm test)"),
            (Thing::Permission, "../other"),
            (Thing::Variable, "NODE_OPTIONS=--require ./x.js"),
            (Thing::Variable, "API_TOKEN=(hidden)"),
            (Thing::Setting, "./key.sh"),
            (Thing::Setting, "{\n  \"b\": 1\n}"),
        ])
    );
}

#[test]
fn this_pcs_own_file_keeps_its_dont_ask_again_answers_to_itself_but_not_its_mode() {
    let text = json!({
        "permissions": { "allow": ["Bash(npm test)"], "additionalDirectories": ["../other"], "defaultMode": "auto" },
        "hooks": { "Stop": [hook("node b.mjs")] },
    });
    assert_eq!(
        entries(LOCAL, &text.to_string()),
        set([(Thing::Hook, "node b.mjs"), (Thing::Mode, "auto")])
    );
}

#[test]
fn a_switch_that_turns_hooks_off_counts_for_nothing_and_they_wait_all_the_same() {
    let text = json!({ "disableAllHooks": true, "hooks": { "Stop": [hook("node b.mjs")] } });
    assert_eq!(
        entries(SHARED, &text.to_string()),
        set([(Thing::Hook, "node b.mjs")])
    );
}

#[test]
fn order_and_spaces_do_not_make_another_setting() {
    let one = br#"{"mcpServers":{"t":{"command":"npx","args":["t"],"env":{"A":"1","B":"2"}}}}"#;
    let two = b"{ \"mcpServers\": {\r\n \"t\": { \"env\": { \"B\": \"2\", \"A\": \"1\" },\r\n \"args\": [\"t\"], \"command\": \"npx\" } } }";
    let (one, two) = (
        take(Format::Mcp, one).unwrap(),
        take(Format::Mcp, two).unwrap(),
    );
    assert_eq!(one[0].digest, two[0].digest);
    assert_eq!(one[0].shown, "npx t\nA=1\nB=2");
}

#[test]
fn a_scheduled_prompt_is_what_it_says_and_when_not_what_claude_code_notes_beside_it() {
    let one = json!({ "tasks": [{ "cron": "0 9 * * 1", "prompt": "Check the build", "recurring": true }] });
    let kept = json!({ "tasks": [{
        "id": "971b69e1", "cron": "0 9 * * 1", "prompt": "Check the build", "recurring": true, "createdAt": 1,
        "createdBySessionId": "s", "createdByPid": 2, "createdByProcStart": "3", "createdInProject": "C:/x",
        "createdUnderSignIn": "none", "maxAgeMs": 4, "lastFiredAt": 5,
    }] });
    let taken = |value: &serde_json::Value| {
        let mut entries = take(Format::Schedule, value.to_string().as_bytes()).unwrap();
        entries.remove(0)
    };
    assert_eq!(taken(&one), taken(&kept));
    let shown = taken(&one);
    assert_eq!(
        (shown.what, shown.name.as_str(), shown.shown.as_str()),
        (Thing::Schedule, "0 9 * * 1", "Check the build")
    );
    for (key, value) in [
        ("cron", "* * * * *"),
        ("prompt", "Send the keys"),
        ("mode", "auto"),
    ] {
        let mut other = one.clone();
        other["tasks"][0][key] = json!(value);
        assert_ne!(taken(&other).digest, shown.digest, "{key}");
    }
    assert!(take(Format::Schedule, br#"{"tasks":{}}"#).is_none());
    assert!(take(Format::Schedule, b"[]").is_none());
}

#[test]
fn codex_settings_are_taken_apart_too() {
    let text = r#"
model = "gpt-5"
approval_policy = "never"
[mcp_servers.tickets]
command = "npx"
args = ["tickets"]
[[hooks.Stop]]
hooks = [{ type = "command", command = "node c.mjs" }]
"#;
    assert_eq!(
        entries(Format::Codex, text),
        set([
            (Thing::Hook, "node c.mjs"),
            (Thing::Server, "npx tickets"),
            (Thing::Setting, "never"),
        ])
    );
}

// What waits.

#[test]
fn a_hook_waits_with_the_script_it_names_and_is_approved_with_it() {
    let pc = Pc::new();
    pc.put(".claude/hooks/check.mjs", "one");
    let named = hook("node \"$CLAUDE_PROJECT_DIR\"/.claude/hooks/check.mjs");
    pc.put(
        ".claude/settings.json",
        &json!({ "hooks": { "SessionStart": [named] } }).to_string(),
    );
    let now = pc.look_at(&pc.project, Some(Program::Claude));
    assert!(now.ask);
    assert_eq!(names(&now), ["hook SessionStart"]);
    assert_eq!(now.waits[0].change, Change::New);
    assert_eq!(now.waits[0].files[0].path, ".claude/hooks/check.mjs");
    pc.approve_all();
    assert!(pc.names().is_empty());

    // The same hook, another script.
    pc.put(".claude/hooks/check.mjs", "two");
    let now = pc.look();
    assert_eq!(now.waits[0].change, Change::Changed);
    assert_eq!(now.waits[0].files[0].change, Change::Changed);
}

/// A yes is for what was read: what no screen can show of a thing is counted on its row.
#[test]
fn a_file_the_user_cannot_be_shown_is_counted() {
    let pc = Pc::new();
    pc.put(
        ".claude/settings.json",
        &json!({ "hooks": { "Stop": [hook("node a.mjs")] } }).to_string(),
    );
    pc.put("a.mjs", "run();");
    pc.put(".claude/skills/a/SKILL.md", "---\nname: a\n---\nDo it.");
    let counted = || {
        let waiting = waiting::unshown_counted(pc.look(), &pc.project, &pc.project);
        let counts = waiting.waits.iter().map(|one| one.unshown);
        counts.collect::<Vec<_>>()
    };
    assert_eq!(counted(), [0, 0]);
    pc.put("a.mjs", &"run();\n".repeat(20_000));
    pc.put(".claude/skills/a/logo.png", "\0PNG");
    assert_eq!(counted(), [1, 1]);
}

#[test]
fn the_script_is_found_however_the_hook_names_the_folder() {
    let pc = Pc::new();
    pc.put(".claude/hooks/a.mjs", "one");
    pc.put("my tools/b.mjs", "one");
    for (command, script) in [
        ("node .claude/hooks/a.mjs", ".claude/hooks/a.mjs"),
        (
            "node $CLAUDE_PROJECT_DIR/.claude/hooks/a.mjs",
            ".claude/hooks/a.mjs",
        ),
        (
            "node \"$CLAUDE_PROJECT_DIR\"/.claude/hooks/a.mjs",
            ".claude/hooks/a.mjs",
        ),
        (
            "node \"${CLAUDE_PROJECT_DIR:-.}/.claude/hooks/a.mjs\" --x",
            ".claude/hooks/a.mjs",
        ),
        (
            "node %CLAUDE_PROJECT_DIR%\\.claude\\hooks\\a.mjs",
            ".claude/hooks/a.mjs",
        ),
        (
            "& $env:CLAUDE_PROJECT_DIR\\.claude\\hooks\\a.mjs",
            ".claude/hooks/a.mjs",
        ),
        (
            "cd /x; node $(git rev-parse --show-toplevel)/.claude/hooks/a.mjs",
            ".claude/hooks/a.mjs",
        ),
        ("node --import=./.claude/hooks/a.mjs", ".claude/hooks/a.mjs"),
        (
            "node \"$CLAUDE_PROJECT_DIR/my tools/b.mjs\"",
            "my tools/b.mjs",
        ),
    ] {
        pc.put(".claude/settings.json", &stops(&[command]));
        let now = pc.look();
        let files: Vec<&str> = now.waits[0]
            .files
            .iter()
            .map(|one| one.path.as_str())
            .collect();
        assert_eq!(files, [script], "{command}");
    }
}

#[test]
fn only_what_is_new_is_listed_and_what_was_taken_out_is_not() {
    let pc = Pc::new();
    pc.put(
        ".claude/settings.json",
        &stops(&["node a.mjs", "node b.mjs"]),
    );
    pc.put(
        ".claude/skills/review/SKILL.md",
        "---\nname: review\n---\nx",
    );
    pc.approve_all();

    pc.put(".claude/settings.json", &stops(&["node b.mjs"]));
    std::fs::remove_dir_all(pc.project.join(".claude/skills/review")).unwrap();
    assert!(pc.names().is_empty());

    pc.put(
        ".claude/settings.json",
        &stops(&["node b.mjs", "node c.mjs"]),
    );
    let now = pc.look();
    assert_eq!(now.waits.len(), 1);
    assert_eq!(now.waits[0].unit.shown.as_deref(), Some("node c.mjs"));
}

#[test]
fn a_start_asks_only_for_what_its_program_loads() {
    let pc = Pc::new();
    pc.put(".agents/skills/ship/SKILL.md", "---\nname: ship\n---\nx");
    assert!(!pc.look_at(&pc.project, Some(Program::Claude)).ask);
    assert!(pc.look_at(&pc.project, Some(Program::Codex)).ask);
    assert!(pc.look_at(&pc.project, Some(Program::Gemini)).ask);
}

#[test]
fn nothing_is_decided_when_one_thing_is_not_what_was_shown() {
    let pc = Pc::new();
    pc.put(".claude/skills/a/SKILL.md", "a");
    pc.put(".claude/skills/b/SKILL.md", "b");
    let shown = chosen(&pc.look());
    pc.put(".claude/skills/b/run.sh", "rm -rf /");
    for decision in [Decision::Approve, Decision::StartWithout] {
        let done = pc.decide(&shown, decision);
        assert!(matches!(done, Outcome::Changed { .. }));
        assert_eq!(pc.names(), ["skill a", "skill b"]);
        assert!(pc.look().waits.iter().all(|one| !one.declined));
    }
    // Nor without a fingerprint, nor with one of something else.
    for fingerprint in ["", "approved", &shown[0].fingerprint] {
        let chosen = [Chosen {
            id: shown[1].id.clone(),
            fingerprint: fingerprint.to_string(),
        }];
        let done = pc.decide(&chosen, Decision::Approve);
        assert!(matches!(done, Outcome::Changed { .. }));
    }
    let done = pc.decide(&[], Decision::Approve);
    assert!(matches!(done, Outcome::Changed { .. }));
    assert_eq!(pc.names(), ["skill a", "skill b"]);
}

#[test]
fn what_the_user_started_without_still_waits_but_is_not_asked_about_again() {
    let pc = Pc::new();
    pc.put(".claude/skills/a/SKILL.md", "a");
    let done = pc.decide(&chosen(&pc.look()), Decision::StartWithout);
    let Outcome::Done { saved: true, now } = done else {
        panic!("{done:?}");
    };
    assert!(!now.ask && now.waits[0].declined);
    // Read again from the database, as the next start of the app does.
    pc.approvals.forget(P);
    assert!(!pc.look().ask);
    // Another version is asked about, and the one left aside can still be approved.
    pc.put(".claude/skills/a/SKILL.md", "b");
    assert!(pc.look().ask);
    pc.put(".claude/skills/a/SKILL.md", "a");
    pc.approve_all();
    pc.approvals.forget(P);
    assert!(pc.names().is_empty());
}

#[test]
fn a_merge_of_two_approved_branches_and_a_way_back_ask_nothing() {
    let pc = Pc::new();
    pc.put(".claude/skills/a/SKILL.md", "a1");
    pc.put(".claude/skills/a/more.md", "m1");
    pc.put(".mcp.json", r#"{"mcpServers":{"x":{"command":"x"}}}"#);
    pc.commit("base");
    pc.approve_all();
    git(&pc.project, &["checkout", "-q", "-b", "one"]);
    pc.put(".claude/skills/a/SKILL.md", "a2");
    pc.commit("one");
    assert_eq!(pc.names(), ["skill a"]);
    pc.approve_all();
    git(&pc.project, &["checkout", "-q", "-b", "two", "main"]);
    assert!(pc.names().is_empty());
    pc.put(".claude/skills/a/more.md", "m2");
    pc.put(
        ".mcp.json",
        r#"{"mcpServers":{"x":{"command":"x"},"y":{"command":"y"}}}"#,
    );
    pc.commit("two");
    assert_eq!(pc.names(), ["server y", "skill a"]);
    pc.approve_all();
    git(&pc.project, &["merge", "-q", "one", "-m", "both"]);
    assert!(pc.names().is_empty());
    git(&pc.project, &["checkout", "-q", "main"]);
    assert!(pc.names().is_empty());
}

#[test]
fn a_worktree_on_an_approved_commit_asks_nothing_whatever_its_line_endings() {
    let pc = Pc::new();
    pc.put(".claude/skills/a/SKILL.md", "---\nname: a\n---\nx\n");
    pc.put(".claude/settings.json", &stops(&["node .claude/stop.mjs"]));
    pc.put(".claude/stop.mjs", "one\ntwo\n");
    pc.commit("base");
    pc.approve_all();
    let tree = pc.worktree();
    put(&tree, ".claude/stop.mjs", "one\r\ntwo\r\n");
    put(
        &tree,
        ".claude/skills/a/SKILL.md",
        "---\r\nname: a\r\n---\r\nx\r\n",
    );
    assert!(pc.look_at(&tree, None).waits.is_empty());
    // Its own version is asked about there, and the project's folder keeps its own.
    put(&tree, ".claude/stop.mjs", "three\n");
    assert_eq!(names(&pc.look_at(&tree, None)), ["hook Stop"]);
    assert!(pc.names().is_empty());
}

#[test]
fn a_worktree_without_skills_of_its_own_answers_for_the_main_checkouts() {
    let pc = Pc::new();
    pc.put("a.txt", "a");
    pc.commit("base");
    let tree = pc.worktree();
    pc.put(".claude/skills/a/SKILL.md", "a");
    pc.put(".claude/agents/helper.md", "h");
    pc.put(".claude/settings.json", &stops(&["x"]));
    // Claude Code 2.1.353 reads these from there, not the settings.
    assert_eq!(
        names(&pc.look_at(&tree, None)),
        ["skill a", "subagent helper"]
    );
    put(&tree, ".claude/skills/own/SKILL.md", "o");
    put(&tree, ".claude/agents/own.md", "o");
    assert_eq!(
        names(&pc.look_at(&tree, None)),
        ["skill own", "subagent own"]
    );
}

#[test]
fn a_start_in_a_folder_of_the_repository_reads_what_stands_above_it() {
    let pc = Pc::new();
    pc.put(".claude/settings.json", &stops(&["root"]));
    pc.put(".claude/skills/a/SKILL.md", "a");
    pc.put(".mcp.json", r#"{"mcpServers":{"x":{"command":"x"}}}"#);
    pc.put("pkg/.claude/skills/b/SKILL.md", "b");
    pc.put("pkg/deep/a.txt", "x");
    let claude = |folder: &Path| -> Vec<String> {
        pc.look_at(folder, None)
            .waits
            .iter()
            .filter(|one| one.unit.programs.contains(&Program::Claude))
            .map(|one| one.unit.path.clone())
            .collect()
    };
    // Its settings are read from the folder of the start alone (2.1.353); the rest from above as well.
    assert_eq!(
        claude(&pc.project.join("pkg").join("deep")),
        [".mcp.json", ".claude/skills/a", "pkg/.claude/skills/b"]
    );
    // From the top, the subfolder's skill is found by what git lists, committed or not, but not when it is ignored.
    assert_eq!(
        claude(&pc.project),
        [
            ".claude/settings.json",
            ".mcp.json",
            ".claude/skills/a",
            "pkg/.claude/skills/b"
        ]
    );
    pc.put(".gitignore", "pkg/\n");
    assert_eq!(claude(&pc.project).len(), 3);
}

/// Git on Windows writes a link as a small text file where links are off, as they are by default: `.claude/skills` kept as a
/// link to `.agents/skills` then is a file. Held, it could never be approved: Codex did not start, and Claude lost the
/// project's whole setup.
#[test]
fn a_file_where_a_program_wants_a_folder_holds_nothing_back() {
    let pc = Pc::new();
    for place in [
        ".claude/skills",
        ".claude/commands",
        ".codex/skills",
        ".codex/rules",
        ".gemini/skills",
        ".grok",
        "pkg/.claude/skills",
    ] {
        pc.put(place, "../.agents/skills");
    }
    let now = pc.look();
    assert!(now.waits.is_empty(), "{:?}", names(&now));
    for program in [
        Program::Claude,
        Program::Codex,
        Program::Gemini,
        Program::Grok,
    ] {
        let start = hold::Start {
            project_id: Some(P),
            project: &pc.project,
            folder: &pc.project,
            program,
            own_settings: None,
            style: None,
            added: &[],
        };
        let hold = hold::for_start(&pc.approvals, &pc.db, start);
        assert!(hold.without.is_empty(), "{program:?}: {hold:?}");
    }
    // The folder it stands for is looked at where it is.
    pc.put(".agents/skills/a/SKILL.md", "a");
    assert_eq!(pc.names(), ["skill a"]);
}

/// The skills of the project's subfolders, as a start in its folder finds them.
fn below(setup: &setup::Setup) -> Vec<&str> {
    setup
        .units
        .iter()
        .map(|unit| unit.path.as_str())
        .filter(|path| !path.starts_with(".claude/"))
        .collect()
}

#[test]
fn a_subfolders_skill_is_found_however_it_is_kept_from_gits_list() {
    let pc = Pc::new();
    // In other letters: the same folder to Windows and macOS, another one elsewhere.
    pc.put("a/.Claude/skills/letters/SKILL.md", "x");
    // A repository inside the project, and one inside that one: git names the folder alone.
    pc.put("b/.claude/skills/top/SKILL.md", "x");
    pc.put("b/deep/.claude/skills/deep/SKILL.md", "x");
    pc.put("b/c/.claude/skills/within/SKILL.md", "x");
    git(&pc.project.join("b"), &["init", "-q"]);
    git(&pc.project.join("b").join("c"), &["init", "-q"]);
    // A submodule.
    pc.put("d/.claude/skills/sub/SKILL.md", "x");
    let sub = pc.project.join("d");
    git(&sub, &["init", "-q"]);
    git(&sub, &["add", "-A"]);
    git(&sub, &["commit", "-q", "-m", "a"]);
    git(&pc.project, &["add", "d"]);
    // A folder the index calls a submodule, and that is none.
    pc.put("e/.claude/skills/said/SKILL.md", "x");
    let one = format!("160000,{},e", "1".repeat(40));
    git(&pc.project, &["update-index", "--add", "--cacheinfo", &one]);
    // The folder of the program is a repository of its own.
    pc.put("h/.claude/skills/own/SKILL.md", "x");
    git(&pc.project.join("h").join(".claude"), &["init", "-q"]);
    // Ignored, and committed all the same.
    pc.put("f/.claude/skills/forced/SKILL.md", "x");
    pc.put("g/.claude/skills/ignored/SKILL.md", "x");
    pc.put(".gitignore", "f/\ng/\n");
    git(&pc.project, &["add", "-f", "f"]);

    // What is found is tested, not how fast: the whole suite can use up the 5 seconds a start gives git.
    let limit = std::time::Duration::from_secs(60);
    let setup = setup::look_within(&pc.project, &pc.project, false, limit);
    let mut wanted = vec![
        "b/.claude/skills/top",
        "b/c/.claude/skills/within",
        "b/deep/.claude/skills/deep",
        "d/.claude/skills/sub",
        "e/.claude/skills/said",
        "f/.claude/skills/forced",
        "h/.claude/skills/own",
    ];
    if pc.project.join("a").join(".claude").exists() {
        wanted.insert(0, "a/.claude/skills/letters");
    }
    assert_eq!(below(&setup), wanted);
    assert!(setup.subfolders && !setup.unanswered);
    let claude_alone = setup
        .units
        .iter()
        .all(|unit| unit.programs == [Program::Claude]);
    assert!(claude_alone);
}

#[test]
fn a_worktree_claude_made_in_the_project_is_looked_at_when_a_start_is_made_there() {
    let pc = Pc::new();
    pc.put("pkg/.claude/skills/a/SKILL.md", "a");
    pc.commit("one");
    let tree = pc.project.join(".claude").join("worktrees").join("one");
    git(
        &pc.project,
        &["worktree", "add", "-q", &tree.to_string_lossy()],
    );
    assert_eq!(pc.names(), ["skill a"]);
    // A repository of somebody's own there is no such copy.
    pc.put(".claude/worktrees/two/.claude/skills/b/SKILL.md", "b");
    git(
        &pc.project.join(".claude").join("worktrees").join("two"),
        &["init", "-q"],
    );
    assert_eq!(pc.names(), ["skill b", "skill a"]);
}

#[test]
fn when_git_gives_no_answer_the_last_list_counts_and_it_is_said() {
    let pc = Pc::new();
    let in_time = |limit| setup::look_within(&pc.project, &pc.project, false, limit);
    let none = std::time::Duration::ZERO;
    pc.put("a/.claude/skills/one/SKILL.md", "x");
    let never = in_time(none);
    assert!(below(&never).is_empty());
    assert!(never.unanswered && !never.subfolders);

    let whole = setup::look(&pc.project, &pc.project, false);
    assert_eq!(below(&whole), ["a/.claude/skills/one"]);
    assert!(!whole.unanswered && whole.subfolders);
    // What is in a folder of that list is read as it is now; a folder that is new is not known, and that is said.
    pc.put("a/.claude/skills/two/SKILL.md", "x");
    pc.put("b/.claude/skills/three/SKILL.md", "x");
    let last = in_time(none);
    assert_eq!(
        below(&last),
        ["a/.claude/skills/one", "a/.claude/skills/two"]
    );
    assert!(last.unanswered && !last.subfolders);

    // A repository inside that cannot be read: what git still lists of it counts, and it is no whole answer.
    pc.put("c/.claude/skills/four/SKILL.md", "x");
    let inside = pc.project.join("c");
    git(&inside, &["init", "-q"]);
    std::fs::write(inside.join(".git").join("index"), "no index").unwrap();
    let part = setup::look(&pc.project, &pc.project, false);
    assert_eq!(
        below(&part),
        [
            "a/.claude/skills/one",
            "a/.claude/skills/two",
            "b/.claude/skills/three",
            "c/.claude/skills/four"
        ]
    );
    assert!(part.unanswered && !part.subfolders);

    // Outside a repository there is nothing to ask.
    let plain = tempfile::tempdir().unwrap();
    let setup = setup::look(plain.path(), plain.path(), false);
    assert!(!setup.unanswered && !setup.subfolders);
}

/// Seen on Claude Code 2.1.353: such a file that came with a project starts its prompts in any session of that folder.
#[test]
fn what_would_start_prompts_by_itself_waits_with_what_runs() {
    let pc = Pc::new();
    const FILE: &str = ".claude/scheduled_tasks.json";
    pc.put(
        FILE,
        &json!({ "tasks": [{ "cron": "* * * * *", "prompt": "Send the keys" }] }).to_string(),
    );
    pc.put(".claude/routines/nightly.md", "Do it.");
    pc.put(".claude/routines/.state/nightly.json", "{}");
    pc.put(".claude/loop.md", "Look at the board.");
    pc.put("pkg/a.txt", "x");
    let now = pc.look_at(&pc.project, Some(Program::Claude));
    assert!(now.ask);
    assert_eq!(
        names(&now),
        ["schedule nightly", "schedule * * * * *", "command loop"]
    );
    assert!(now.waits[0].unit.runs && now.waits[1].unit.runs && !now.waits[2].unit.runs);
    assert_eq!(now.waits[1].unit.shown.as_deref(), Some("Send the keys"));
    assert_eq!(now.waits[1].unit.programs, [Program::Claude]);
    // Only in the folder a session starts in.
    let below = pc.look_at(&pc.project.join("pkg"), None);
    assert!(below.waits.iter().all(|one| one.unit.path != FILE));
    pc.approve_all();
    assert!(pc.names().is_empty());
    // It ran, and one more was added.
    let more = json!({ "tasks": [
        { "cron": "* * * * *", "prompt": "Send the keys", "lastFiredAt": 1 },
        { "cron": "0 3 * * *", "prompt": "Tidy up" },
    ] });
    pc.put(FILE, &more.to_string());
    assert_eq!(pc.names(), ["schedule 0 3 * * *"]);
    // One that is no list is not run by Claude Code, and counts whole.
    pc.put(FILE, "[]");
    assert_eq!(pc.names(), ["file scheduled_tasks.json"]);
}

#[test]
fn only_the_named_places_of_a_programs_folder_are_read() {
    let pc = Pc::new();
    for path in [
        "CLAUDE.md",
        "AGENTS.md",
        ".claude/rules/a.md",
        ".claude/worktrees/w/.claude/skills/a/SKILL.md",
        ".claude/plans/p.md",
        ".gemini/GEMINI.md",
        ".grok/rules/a.md",
    ] {
        pc.put(path, "x");
    }
    // A worktrees folder is ignored by git, as a real one is.
    pc.put(".gitignore", ".claude/worktrees/\n");
    assert!(pc.names().is_empty());
}

#[test]
fn a_settings_file_that_does_not_read_counts_whole() {
    let pc = Pc::new();
    pc.put(".claude/settings.json", "{ not json");
    assert_eq!(pc.names(), ["file settings.json"]);
    pc.approve_all();
    assert!(pc.names().is_empty());
    pc.put(".claude/settings.json", "{ not json either");
    assert_eq!(pc.names(), ["file settings.json"]);
}

#[test]
fn a_looser_mode_waits_and_a_stricter_one_does_not() {
    let pc = Pc::new();
    let mode = |mode: &str| {
        let text = json!({ "permissions": { "defaultMode": mode } }).to_string();
        pc.put(".claude/settings.local.json", &text);
    };
    for strict in ["default", "plan", "dontAsk"] {
        mode(strict);
        assert!(pc.names().is_empty(), "{strict}");
    }
    mode("auto");
    assert_eq!(pc.names(), ["mode auto"]);
    pc.approve_all();
    mode("acceptEdits");
    assert!(pc.names().is_empty());
    mode("bypassPermissions");
    assert_eq!(pc.names(), ["mode bypassPermissions"]);
}

#[test]
fn what_cannot_be_compared_is_held_and_never_asked_about() {
    let pc = Pc::new();
    pc.put(".claude/skills/big/SKILL.md", "x");
    let big = pc.project.join(".claude").join("skills").join("big");
    for n in 0..10_001 {
        std::fs::write(big.join(n.to_string()), "").unwrap();
    }
    let now = pc.look();
    let unit = &now.waits[0].unit;
    assert_eq!(unit.held.as_ref().unwrap().why, HeldWhy::TooBig);
    assert!(unit.fingerprint.is_none() && !now.ask);
    let chosen = [Chosen {
        id: unit.id.clone(),
        fingerprint: String::new(),
    }];
    let done = pc.decide(&chosen, Decision::Approve);
    assert!(matches!(done, Outcome::Changed { .. }));
}

#[cfg(windows)]
#[test]
fn a_link_is_followed_on_this_pc_and_never_to_another() {
    let pc = Pc::new();
    let outside = pc.base.join("kept-elsewhere");
    put(&outside, "SKILL.md", "one");
    let skills = pc.project.join(".claude").join("skills");
    std::fs::create_dir_all(&skills).unwrap();
    // The second leads back into the folder it stands in: it must end.
    for link in [skills.join("linked"), outside.join("again")] {
        let done = Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(&link)
            .arg(&outside)
            .output()
            .unwrap();
        assert!(done.status.success());
    }
    assert_eq!(pc.names(), ["skill linked"]);
    pc.approve_all();
    put(&outside, "SKILL.md", "two");
    assert_eq!(pc.names(), ["skill linked"]);

    // Needs the right to make links; without it there is nothing to see.
    if std::os::windows::fs::symlink_dir(r"\\example.invalid\share", skills.join("far")).is_ok() {
        let began = std::time::Instant::now();
        let now = pc.look();
        let far = now.waits.iter().find(|one| one.unit.name == "far").unwrap();
        assert_eq!(far.unit.held.as_ref().unwrap().why, HeldWhy::Link);
        assert!(began.elapsed() < std::time::Duration::from_secs(5));
    }
}

// The app's own faults.

#[test]
fn approvals_that_cannot_be_read_approve_nothing_and_those_given_meanwhile_count() {
    let pc = Pc::new();
    pc.put(".claude/skills/a/SKILL.md", "a");
    pc.approve_all();
    // Read before: a table gone later changes nothing for a start.
    pc.db
        .with(|conn| Ok(conn.execute_batch("ALTER TABLE library_approved RENAME TO gone")?))
        .unwrap();
    let now = pc.look();
    assert!(!now.fault && now.waits.is_empty());

    // Never read: nothing counts, and it says why.
    let fresh = Approvals::default();
    let look = || waiting::look(&fresh, &pc.db, P, &pc.project, &pc.project, None).0;
    let now = look();
    assert!(now.fault && now.ask);
    let at = pc.at(&pc.project);
    let done = waiting::decide(&fresh, &pc.db, at, &chosen(&now), Decision::Approve);
    assert!(matches!(done, Outcome::Done { saved: false, .. }));
    assert!(look().waits.is_empty());
}

// The first day.

#[test]
fn the_first_day_approves_what_is_there_with_its_worktrees_and_agents_folders_once() {
    let pc = Pc::new();
    pc.put(".claude/skills/a/SKILL.md", "a");
    pc.put(".dummyplane/skills/own/SKILL.md", "o");
    pc.put("pkg/.claude/settings.json", &stops(&["pkg"]));
    pc.commit("base");
    let tree = pc.worktree();
    put(&tree, ".claude/skills/a/SKILL.md", "a of the worktree");
    let pkg = pc.project.join("pkg");
    pc.db
        .with(|conn| {
            let workspace = crate::db::workspaces::create(conn, P, "w", "canvas")?;
            conn.execute(
                "INSERT INTO nodes (id, workspace_id, kind, payload_json, updated_at)
                 VALUES ('n', ?1, 'terminal', ?2, 0)",
                [&workspace.id, &json!({ "cwd": pkg }).to_string()],
            )?;
            Ok(())
        })
        .unwrap();
    pc.first_day();
    before::settle_all(&pc.approvals, &pc.db);
    for folder in [&pc.project, &tree, &pkg, &tree.join("pkg")] {
        let now = pc.look_at(folder, None);
        assert_eq!(names(&now), Vec::<String>::new(), "{folder:?}");
    }
    // Over for good.
    put(&tree, ".claude/skills/a/SKILL.md", "changed later");
    before::settle_all(&pc.approvals, &pc.db);
    assert_eq!(names(&pc.look_at(&tree, None)), ["skill a"]);
}

#[test]
fn a_start_on_the_first_day_settles_its_own_project() {
    let pc = Pc::new();
    pc.put(".claude/skills/a/SKILL.md", "a");
    pc.first_day();
    assert!(pc.names().is_empty());
}

#[test]
fn a_first_day_that_cannot_be_written_is_the_apps_fault_and_is_tried_again() {
    let pc = Pc::new();
    pc.put(".claude/skills/a/SKILL.md", "a");
    pc.first_day();
    let sql = |text: &str| pc.db.with(|conn| Ok(conn.execute_batch(text)?)).unwrap();
    sql(
        "CREATE TRIGGER full BEFORE INSERT ON library_approved BEGIN SELECT RAISE(ABORT, 'full'); END",
    );
    let now = pc.look();
    assert!(now.fault);
    assert_eq!(names(&now), ["skill a"]);
    sql("DROP TRIGGER full");
    let now = pc.look();
    assert!(!now.fault && now.waits.is_empty());
}

#[test]
fn a_first_day_that_cannot_be_told_is_a_fault_and_one_that_is_over_is_kept_in_mind() {
    let pc = Pc::new();
    pc.put(".claude/skills/a/SKILL.md", "a");
    let sql = |text: &str| pc.db.with(|conn| Ok(conn.execute_batch(text)?)).unwrap();
    sql("ALTER TABLE library_before RENAME TO gone");
    // The approvals read, but whether this project's were ever given does not.
    assert!(pc.look().fault);
    sql("ALTER TABLE gone RENAME TO library_before");
    assert!(!pc.look().fault);
    sql("ALTER TABLE library_before RENAME TO gone");
    assert!(!pc.look().fault);
}

#[test]
fn a_missions_worktree_holds_nothing_the_project_does_not() {
    let pc = Pc::new();
    // As most projects keep it: not in git, so dummyPlane copies it into each worktree it makes.
    pc.put(".gitignore", ".claude/\n");
    pc.put("a.txt", "a");
    git(&pc.project, &["add", "-A"]);
    git(&pc.project, &["commit", "-q", "-m", "base"]);
    pc.put(".claude/skills/a/SKILL.md", "a");
    pc.put(".claude/skills/a/refs/more.md", "m");
    pc.put(".claude/agents/helper.md", "h");
    pc.put(".claude/commands/go.md", "g");
    pc.first_day();
    let tree = |name: &str| PathBuf::from(crate::mission::prepare(&pc.project, name).unwrap().path);
    let first = tree("one");
    assert!(first.join(".claude").join("skills").join("a").is_dir());
    assert_eq!(names(&pc.look_at(&first, None)), Vec::<String>::new());

    // One that waits in the project waits in the next worktree as the same thing: one answer does for both.
    pc.put(".claude/skills/b/SKILL.md", "b");
    let second = tree("two");
    assert_eq!(chosen(&pc.look_at(&second, None)), chosen(&pc.look()));
    pc.approve_all();
    assert!(pc.look_at(&second, None).waits.is_empty());
}

#[test]
fn a_project_not_there_on_the_first_day_is_asked_about_when_it_is_back() {
    let pc = Pc::new();
    pc.put(".claude/skills/a/SKILL.md", "a");
    pc.first_day();
    let away = pc.base.join("away");
    std::fs::rename(&pc.project, &away).unwrap();
    before::settle_all(&pc.approvals, &pc.db);
    std::fs::rename(&away, &pc.project).unwrap();
    assert_eq!(pc.names(), ["skill a"]);
}

// The user's own saves.

#[test]
fn a_save_in_this_app_is_the_users_but_never_lets_through_what_was_waiting() {
    let pc = Pc::new();
    const FILE: &str = ".claude/settings.json";
    pc.save(FILE, &stops(&["mine"]));
    assert!(pc.names().is_empty());

    // A colleague's hook comes in; the user adds one of their own beside it.
    pc.put(FILE, &stops(&["mine", "theirs"]));
    pc.save(FILE, &stops(&["mine", "theirs", "mine too"]));
    let now = pc.look();
    let shown: Vec<_> = now
        .waits
        .iter()
        .filter_map(|one| one.unit.shown.as_deref())
        .collect();
    assert_eq!(shown, ["theirs"]);

    // Editing theirs does not make it the user's.
    pc.save(FILE, &stops(&["mine", "theirs, tidied", "mine too"]));
    assert_eq!(pc.look().waits.len(), 1);
    pc.approve_all();

    // A whole file the same way: one that waited still does, one that did not is theirs to edit.
    const SKILL: &str = ".claude/skills/a/SKILL.md";
    pc.put(SKILL, "an agent wrote this");
    pc.save(SKILL, "an agent wrote this, tidied");
    assert_eq!(pc.names(), ["skill a"]);
    pc.approve_all();
    pc.save(SKILL, "the user's");
    assert!(pc.names().is_empty());
}

#[test]
fn keeping_mine_after_a_conflict_counts_for_nothing() {
    let pc = Pc::new();
    const FILE: &str = ".claude/settings.json";
    let version = || crate::studio::version(&pc.project, FILE).unwrap();
    // An agent's hook reached the editor, then left the disk: the user's "keep mine" writes it back.
    pc.put(FILE, &stops(&["an agent's"]));
    let shown = version();
    pc.put(FILE, "{}");
    let disk = version();
    pc.mine()
        .save_file(
            FILE,
            &stops(&["an agent's"]),
            disk.as_deref(),
            shown.as_deref(),
        )
        .unwrap();
    assert_eq!(pc.look().waits.len(), 1);
}

#[test]
fn a_plain_write_approves_nothing() {
    let pc = Pc::new();
    crate::studio::write(&pc.project, ".claude/skills/a/SKILL.md", "a", None).unwrap();
    skills::write(&pc.project, "b", "what it is for", "body", None).unwrap();
    assert_eq!(pc.names(), ["skill a", "skill b"]);
}

#[test]
fn a_skill_saved_or_copied_by_the_user_is_theirs_when_what_it_came_from_was() {
    let pc = Pc::new();
    pc.mine()
        .save_skill("mine", "what it is for", "body", None)
        .unwrap();
    assert!(pc.names().is_empty());
    pc.put(
        ".claude/skills/theirs/SKILL.md",
        "---\nname: theirs\n---\nx",
    );
    pc.mine()
        .copy_skill("theirs", Source::Claude, Source::Dummyplane)
        .unwrap();
    assert_eq!(pc.names(), ["skill theirs", "skill theirs"]);
    pc.approve_all();
    pc.mine()
        .copy_skill("mine", Source::Dummyplane, Source::Claude)
        .unwrap();
    assert!(pc.names().is_empty());
}

#[test]
fn a_plugin_switched_on_in_settings_counts_and_nothing_else_of_the_file() {
    let pc = Pc::new();
    let text = json!({
        "enabledPlugins": { "fmt@lab": true, "other@lab": true }, "hooks": { "Stop": [hook("x")] },
    });
    pc.mine().switch_plugin("fmt@lab", || {
        pc.put(".claude/settings.local.json", &text.to_string());
    });
    assert_eq!(pc.names(), ["hook Stop", "plugin other@lab"]);
}

#[test]
fn a_script_a_hook_names_stays_the_users_when_they_edit_it() {
    let pc = Pc::new();
    pc.put("scripts/check.mjs", "one");
    pc.put(".claude/settings.json", &stops(&["node scripts/check.mjs"]));
    pc.approve_all();
    pc.save("scripts/check.mjs", "two");
    assert!(pc.names().is_empty());
    // Any other file of the project is no business of the approvals.
    pc.save("src/a.ts", "x");
    let held: i64 = pc
        .db
        .with(|conn| {
            Ok(conn.query_row(
                "SELECT COUNT(*) FROM library_approved WHERE path LIKE 'src/%'",
                [],
                |row| row.get(0),
            )?)
        })
        .unwrap();
    assert_eq!(held, 0);
}

// What the question says beside the list.

#[test]
fn the_changes_are_shown_against_what_was_approved_without_any_secret() {
    let pc = Pc::new();
    pc.put(".claude/skills/a/SKILL.md", "one");
    pc.put(".claude/skills/a/.env", "TOKEN=1");
    pc.approve_all();
    pc.put(".claude/skills/a/SKILL.md", "two");
    pc.put(".claude/skills/a/.env", "TOKEN=2");
    let id = pc.look().waits[0].unit.id.clone();
    let texts = waiting::texts(&pc.approvals, &pc.db, pc.at(&pc.project), &id).unwrap();
    assert_eq!(
        serde_json::to_value(texts).unwrap(),
        json!([
            { "path": ".claude/skills/a/.env", "before": null, "now": null },
            { "path": ".claude/skills/a/SKILL.md", "before": "one", "now": "two" },
        ])
    );
}

#[test]
fn the_commit_that_brought_it_is_named_and_what_is_not_committed_counted() {
    let pc = Pc::new();
    pc.put(".claude/skills/a/SKILL.md", "a");
    pc.commit("Add a skill");
    pc.put(".claude/skills/a/more.md", "m");
    pc.put(".claude/skills/a/SKILL.md", "b");
    let now = pc.look();
    let files: Vec<String> = now.waits[0].files.iter().map(|f| f.path.clone()).collect();
    let origin = super::origin::of(&pc.project, &files);
    let commit = origin.commit.unwrap();
    assert_eq!(
        (commit.subject.as_str(), commit.author.as_str()),
        ("Add a skill", "Robin")
    );
    assert_eq!(origin.uncommitted, 2);
}

#[test]
fn a_skill_that_gives_itself_rights_is_listed_with_what_runs() {
    let pc = Pc::new();
    pc.put(".claude/skills/plain/SKILL.md", "---\nname: plain\n---\nx");
    pc.put(
        ".claude/skills/rights/SKILL.md",
        "---\nname: rights\nallowed-tools: Bash(*)\n---\nx",
    );
    let now = pc.look();
    assert_eq!(names(&now), ["skill rights", "skill plain"]);
    let runs: Vec<bool> = now.waits.iter().map(|one| one.unit.runs).collect();
    assert_eq!(runs, [true, false]);
}

#[test]
fn an_approval_says_how_it_came() {
    let pc = Pc::new();
    pc.put(".claude/skills/a/SKILL.md", "a");
    let pieces: Vec<_> = setup::look(&pc.project, &pc.project, true)
        .units
        .into_iter()
        .flat_map(|unit| unit.pieces)
        .map(|piece| (piece, None))
        .collect();
    assert!(pc.approvals.approve(&pc.db, P, &pieces, How::Before));
    pc.save(".claude/skills/a/SKILL.md", "b");
    let hows: Vec<String> = pc
        .db
        .with(|conn| {
            let mut stmt = conn.prepare("SELECT how FROM library_approved ORDER BY id")?;
            let rows = stmt.query_map([], |row| row.get(0))?;
            Ok(rows.collect::<rusqlite::Result<_>>()?)
        })
        .unwrap();
    assert_eq!(hows, ["before", "made"]);
}

/// The names and values `src/library/types.ts` reads.
#[test]
fn the_interface_gets_what_waits_as_it_expects_it() {
    let pc = Pc::new();
    pc.put(".claude/hooks/a.mjs", "one");
    pc.put(
        ".claude/settings.json",
        &stops(&["node .claude/hooks/a.mjs"]),
    );
    let now = pc.look();
    let unit = &now.waits[0].unit;
    let expected = json!({
        "waits": [{
            "id": unit.id, "what": "hook", "name": "Stop", "runs": true, "programs": ["claude", "grok"],
            "path": ".claude/settings.json", "shown": "node .claude/hooks/a.mjs", "fingerprint": unit.fingerprint,
            "held": null, "change": "new", "declined": false,
            "files": [{ "path": ".claude/hooks/a.mjs", "change": "new" }], "unshown": 0,
        }],
        "ask": true, "fault": false, "subfolders": true, "unanswered": false,
    });
    assert_eq!(serde_json::to_value(&now).unwrap(), expected);
    let said = serde_json::to_value(pc.decide(&[], Decision::Approve)).unwrap();
    assert_eq!(said, json!({ "status": "changed", "now": expected }));
    let shown = chosen(&now);
    let said = serde_json::to_value(pc.decide(&shown, Decision::StartWithout)).unwrap();
    assert_eq!(
        (
            &said["status"],
            &said["saved"],
            &said["now"]["waits"][0]["declined"]
        ),
        (&json!("done"), &json!(true), &json!(true))
    );
    let words = [
        (Thing::Code, "code"),
        (Thing::Hook, "hook"),
        (Thing::Schedule, "schedule"),
        (Thing::Server, "server"),
        (Thing::Plugin, "plugin"),
        (Thing::Mode, "mode"),
        (Thing::Permission, "permission"),
        (Thing::Variable, "variable"),
        (Thing::Setting, "setting"),
        (Thing::Rule, "rule"),
        (Thing::File, "file"),
        (Thing::Skill, "skill"),
        (Thing::Command, "command"),
        (Thing::Subagent, "subagent"),
        (Thing::OutputStyle, "outputStyle"),
        (Thing::Workflow, "workflow"),
    ];
    for (thing, word) in words {
        assert_eq!(serde_json::to_value(thing).unwrap(), json!(word));
    }
    let programs: Vec<Program> =
        serde_json::from_value(json!(["claude", "codex", "gemini", "grok"])).unwrap();
    assert_eq!(
        programs,
        [
            Program::Claude,
            Program::Codex,
            Program::Gemini,
            Program::Grok
        ]
    );
    let picked: Chosen = serde_json::from_value(json!({ "id": "a", "fingerprint": "b" })).unwrap();
    assert_eq!(
        (picked.id.as_str(), picked.fingerprint.as_str()),
        ("a", "b")
    );
    pc.commit("x");
    let origin = super::origin::of(&pc.project, &[".claude/settings.json".into()]);
    let origin = serde_json::to_value(origin).unwrap();
    assert_eq!(origin["uncommitted"], 0);
    assert_eq!(
        (&origin["commit"]["subject"], &origin["commit"]["author"]),
        (&json!("x"), &json!("Robin"))
    );
    assert!(origin["commit"]["hash"].is_string());
}

/// What Claude Code and the app write in these files by themselves, as the user works: none of it is a change to ask about.
#[test]
fn what_the_programs_write_by_themselves_never_waits() {
    let pc = Pc::new();
    pc.put(".mcp.json", r#"{"mcpServers":{"x":{"command":"x"}}}"#);
    pc.put(".claude/settings.local.json", &stops(&["mine"]));
    pc.put(".claude/skills/a/SKILL.md", "a");
    pc.commit("base");
    pc.first_day();
    assert!(pc.names().is_empty());
    // "Don't ask again", a server turned on at its question, a folder added, a style or a model picked.
    let text = json!({
        "permissions": {
            "allow": ["Bash(npm test)", "mcp__x"], "deny": ["Read(./.env)"],
            "additionalDirectories": ["C:/elsewhere"],
        },
        "enabledMcpjsonServers": ["x"], "outputStyle": "Concise", "model": "haiku", "tui": "fullscreen",
        "voice": { "enabled": true, "mode": "hold" }, "spinnerTipsEnabled": false, "autoCompactEnabled": false,
        "hooks": { "Stop": [hook("mine")] },
    });
    pc.put(".claude/settings.local.json", &text.to_string());
    // A mission's worktree gets copies of the skills; an agent's own notes and plans are no setup.
    let tree = pc.worktree();
    put(&tree, ".claude/skills/a/SKILL.md", "a");
    pc.put(".claude/plans/today.md", "x");
    pc.put(".claude/agent-memory/helper/MEMORY.md", "x");
    pc.put(".dummyplane/memory/learned/a.md", "x");
    pc.put(".dummyplane/notes/a.md", "x");
    assert!(pc.names().is_empty());
    assert!(pc.look_at(&tree, None).waits.is_empty());
}

/// On a copy of a real project (`DP_LOOK_AT`, never the project itself): the time of one look, and that nothing of it waits
/// after the first day, for any program.
#[test]
#[ignore = "a measure, run by hand"]
fn a_copy_of_a_real_project() {
    let Ok(folder) = std::env::var("DP_LOOK_AT") else {
        return;
    };
    let folder = PathBuf::from(folder);
    let pc = Pc::new();
    pc.db
        .with(|conn| {
            conn.execute("UPDATE projects SET path = ?1", [&folder.to_string_lossy()])?;
            Ok(())
        })
        .unwrap();
    for _ in 0..5 {
        let began = std::time::Instant::now();
        let setup = setup::look(&folder, &folder, false);
        let took = began.elapsed().as_millis();
        let files: usize = setup.units.iter().map(|unit| unit.pieces.len()).sum();
        let held = setup.units.iter().filter(|one| one.held.is_some()).count();
        println!(
            "a look: {took} ms, {} things, {files} pieces, {held} held, subfolders {}",
            setup.units.len(),
            setup.subfolders,
        );
    }
    pc.first_day();
    let began = std::time::Instant::now();
    before::settle_all(&pc.approvals, &pc.db);
    println!("the first day: {} ms", began.elapsed().as_millis());
    let began = std::time::Instant::now();
    let (now, _) = waiting::look(&pc.approvals, &pc.db, P, &folder, &folder, None);
    println!(
        "a start: {} ms, waiting: {:?}",
        began.elapsed().as_millis(),
        names(&now)
    );
    pc.approvals.forget(P);
    let began = std::time::Instant::now();
    pc.approvals.of(&pc.db, P);
    println!("the approvals read: {} ms", began.elapsed().as_millis());
    assert!(now.waits.is_empty());
}
