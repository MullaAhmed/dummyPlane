//! Settings › Plugins (docs/design/plugins.md): the plugins of Claude Code and of Codex, what each brings, the
//! catalogue of their marketplaces, and the changes. Every change is the CLI's own command, run on the user's click:
//! dummyPlane writes nothing in a CLI's folder, it only reads there. The commands run through a runner the caller
//! gives (`commands::plugins`), so tests fake the CLIs, and every folder read is one the caller names. Names,
//! descriptions and messages are other people's text: control characters are dropped and long ones cut here.

mod args;
mod brings;
mod catalog;
mod claude;
mod codex;
mod outcome;

use std::io;
use std::path::PathBuf;
use std::sync::{Mutex, PoisonError};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::error::{AppError, AppResult};

/// `name@marketplace`, as the CLIs' commands take it.
pub fn is_id(id: &str) -> bool {
    args::is_plugin_id(id)
}

/// A marketplace others can add too: `owner/repo` or an address without a login in it, never a folder of this PC.
pub fn is_shared_source(source: &str) -> bool {
    !std::path::Path::new(source).is_absolute()
        && args::marketplace_source(source).is_ok_and(|read| read == source)
}

/// A CLI whose plugins the page manages.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Cli {
    Claude,
    Codex,
}

impl Cli {
    fn title(self) -> &'static str {
        match self {
            Cli::Claude => "Claude Code",
            Cli::Codex => "Codex",
        }
    }
}

/// Where the page is looked at from.
#[derive(Debug, Clone)]
pub struct Context {
    pub cli: Cli,
    /// Where the commands run: the project's folder, else the system's temporary one.
    pub cwd: PathBuf,
    /// A project is open: `cwd` is its folder, and its settings and installs count.
    pub in_project: bool,
    /// The CLI's folder: Claude's (`~/.claude` or the profile's) or Codex's (`$CODEX_HOME`, `~/.codex`).
    pub home: PathBuf,
}

/// What a command of the CLI's ended with. Its output is kept when it fails: Claude says why there.
#[derive(Debug, Clone, Default)]
pub struct Ran {
    pub ok: bool,
    pub stdout: String,
    pub stderr: String,
}

/// Runs the CLI with these arguments in the context's folder.
pub type Runner<'a> = dyn Fn(&[String]) -> io::Result<Ran> + Sync + 'a;

// ---------------------------------------------------------------- what the page reads (src/plugins/ipc.ts)

/// Where a plugin is installed or switched: for every project, for this one and only the person, or by the
/// project's shared settings, which the page never writes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Place {
    Everywhere,
    Here,
    Shared,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Group {
    Here,
    Elsewhere,
    BuiltIn,
}

/// What a plugin can bring, in the order the page says it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum BringsKind {
    Skills,
    Commands,
    Agents,
    Servers,
    Hooks,
    LanguageServers,
    OutputStyles,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct BroughtItem {
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Brings {
    pub kind: BringsKind,
    pub items: Vec<BroughtItem>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Can {
    pub switch_here: bool,
    pub switch_everywhere: bool,
    pub update: bool,
    pub remove: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledPlugin {
    /// `name@marketplace`.
    pub id: String,
    pub name: String,
    pub marketplace: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    pub group: Group,
    /// On in this project, whatever decides it.
    pub on: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub decided_by: Option<Place>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub on_everywhere: Option<bool>,
    /// One per install that counts here.
    pub installs: Vec<Place>,
    pub other_projects: Vec<String>,
    pub brings: Vec<Brings>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub installed_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub updated_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub folder: Option<String>,
    pub data_bytes: u64,
    pub has_options: bool,
    pub can: Can,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Marketplace {
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    /// It can be updated and removed: not one that comes with the CLI.
    pub own: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct PluginsList {
    pub plugins: Vec<InstalledPlugin>,
    pub marketplaces: Vec<Marketplace>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct AvailablePlugin {
    pub id: String,
    pub name: String,
    pub marketplace: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    pub source: String,
    /// The command its marketplace runs to install it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub command: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub installs: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct PluginSearch {
    pub plugins: Vec<AvailablePlugin>,
    pub total: usize,
}

// ---------------------------------------------------------------- changes

/// A change the page asks for.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(tag = "do", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Action {
    Switch {
        id: String,
        on: bool,
        place: Place,
    },
    Install {
        id: String,
        place: Place,
    },
    Update {
        id: String,
        places: Vec<Place>,
    },
    Remove {
        id: String,
        places: Vec<Place>,
        keep_data: bool,
    },
    AddMarketplace {
        source: String,
    },
    UpdateMarketplace {
        name: String,
    },
    RemoveMarketplace {
        name: String,
    },
}

/// Why a change failed, as far as the CLI's words tell.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Reason {
    Offline,
    NotFound,
    Access,
    TooOld,
    Timeout,
    Other,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Done {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub updated: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub unset_options: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub marketplace: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum Outcome {
    Done(Done),
    /// It installs by running this command, which the person must accept in a terminal.
    NeedsTerminal {
        command: String,
    },
    Failed {
        reason: Reason,
        message: String,
    },
}

/// What is installed, and from which marketplaces.
pub fn list(context: &Context, runner: &Runner) -> AppResult<PluginsList> {
    let mut found = match context.cli {
        Cli::Claude => claude::list(context, runner)?,
        Cli::Codex => codex::list(context, runner)?,
    };
    found
        .plugins
        .sort_by_cached_key(|p| (p.name.to_lowercase(), p.id.clone()));
    found
        .marketplaces
        .sort_by_cached_key(|m| m.name.to_lowercase());
    Ok(found)
}

/// The plugins on offer that match `query`, of one marketplace or of all.
pub fn search(
    context: &Context,
    runner: &Runner,
    query: &str,
    marketplace: Option<&str>,
) -> AppResult<PluginSearch> {
    catalog::search(context, runner, query, marketplace)
}

/// One change at a time per CLI: its commands rewrite the same files.
static CLAUDE_CHANGES: Mutex<()> = Mutex::new(());
static CODEX_CHANGES: Mutex<()> = Mutex::new(());

/// Drops the kept catalogue when a change ends, however it ends.
struct Stale<'a>(&'a Context);

impl Drop for Stale<'_> {
    fn drop(&mut self) {
        catalog::forget(self.0);
    }
}

/// Runs one change: a command for each place it names, stopping at the first that does not succeed.
pub fn run(context: &Context, action: &Action, runner: &Runner) -> AppResult<Outcome> {
    let commands = args::change(context.cli, action)?;
    let changes = match context.cli {
        Cli::Claude => &CLAUDE_CHANGES,
        Cli::Codex => &CODEX_CHANGES,
    };
    let _one_at_a_time = changes.lock().unwrap_or_else(PoisonError::into_inner);
    let _stale = Stale(context);
    let mut done = Done::default();
    for command in commands {
        let ran = match runner(&command) {
            Ok(ran) => ran,
            Err(err) if err.kind() == io::ErrorKind::TimedOut => {
                return Ok(Outcome::Failed {
                    reason: Reason::Timeout,
                    message: err.to_string(),
                });
            }
            Err(err) => return Err(err.into()),
        };
        match outcome::read(context.cli, &ran) {
            Outcome::Done(next) => {
                done.updated = done.updated.max(next.updated);
                done.version = next.version.or(done.version);
                done.unset_options = next.unset_options.or(done.unset_options);
                done.marketplace = next.marketplace.or(done.marketplace);
            }
            other => return Ok(other),
        }
    }
    Ok(Outcome::Done(done))
}

// ---------------------------------------------------------------- shared

const NAME_SHOWN: usize = 120;
const DESCRIPTION_SHOWN: usize = 300;

/// Someone else's text as one line without control characters, cut at `max` characters.
fn line(text: &str, max: usize) -> String {
    let line = text
        .split_whitespace()
        .map(|word| word.chars().filter(|c| !c.is_control()).collect::<String>())
        .filter(|word| !word.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    if line.chars().count() <= max {
        return line;
    }
    let cut: String = line.chars().take(max - 1).collect();
    format!("{}…", cut.trim_end())
}

/// A path without Windows' `\\?\` prefix, which nobody types.
fn shown_path(path: &str) -> String {
    match path.strip_prefix(r"\\?\UNC\") {
        Some(share) => format!(r"\\{share}"),
        None => path.strip_prefix(r"\\?\").unwrap_or(path).to_string(),
    }
}

/// An address without the user name or token it may hold before its host.
fn without_userinfo(address: &str) -> String {
    let Some((scheme, rest)) = address.split_once("://") else {
        return address.to_string();
    };
    let end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    match rest[..end].rfind('@') {
        Some(at) => format!("{scheme}://{}", &rest[at + 1..]),
        None => address.to_string(),
    }
}

/// A value's text field, when it holds one.
fn text<'a>(value: &'a Value, key: &str) -> Option<&'a str> {
    value
        .get(key)
        .and_then(Value::as_str)
        .filter(|text| !text.is_empty())
}

/// What a CLI prints of a command or an option it does not have.
fn too_old(stderr: &str) -> bool {
    let stderr = stderr.to_lowercase();
    [
        "unknown command",
        "unknown option",
        "unrecognized subcommand",
        "unexpected argument",
    ]
    .iter()
    .any(|words| stderr.contains(words))
}

fn unavailable(cli: Cli) -> AppError {
    AppError::ToolsUnavailable(format!(
        "This version of {} cannot manage plugins: update it.",
        cli.title()
    ))
}

/// The JSON a listing printed.
fn answer(cli: Cli, ran: Ran) -> AppResult<Value> {
    if !ran.ok {
        if too_old(&ran.stderr) {
            return Err(unavailable(cli));
        }
        let said = if ran.stderr.trim().is_empty() {
            &ran.stdout
        } else {
            &ran.stderr
        };
        return Err(io::Error::other(line(said, DESCRIPTION_SHOWN)).into());
    }
    serde_json::from_str(ran.stdout.trim_start_matches('\u{feff}').trim())
        .map_err(|_| unavailable(cli))
}

fn ask(cli: Cli, runner: &Runner, args: &[String]) -> AppResult<Value> {
    answer(cli, runner(args)?)
}

/// Temporary folders and a fake CLI for the tests: nothing of the person's is read or run.
#[cfg(test)]
mod testing {
    use std::path::Path;

    use serde_json::Value;

    use super::{Cli, Context, Ran};

    pub struct Fixture {
        pub root: tempfile::TempDir,
        pub context: Context,
    }

    pub fn fixture(cli: Cli) -> Fixture {
        let root = tempfile::tempdir().unwrap();
        let cwd = root.path().join("project");
        let home = root.path().join("home");
        std::fs::create_dir_all(&cwd).unwrap();
        std::fs::create_dir_all(&home).unwrap();
        Fixture {
            root,
            context: Context {
                cli,
                cwd,
                in_project: true,
                home,
            },
        }
    }

    pub fn put(path: &Path, text: &str) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }

    pub fn put_json(path: &Path, value: Value) {
        put(path, &value.to_string());
    }

    pub fn printed(value: Value) -> Ran {
        Ran {
            ok: true,
            stdout: value.to_string(),
            stderr: String::new(),
        }
    }

    pub fn refused(stderr: &str) -> Ran {
        Ran {
            ok: false,
            stdout: String::new(),
            stderr: stderr.to_string(),
        }
    }
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicUsize, Ordering};

    use serde_json::json;

    use super::testing::*;
    use super::*;

    fn removal(places: Vec<Place>) -> Action {
        Action::Remove {
            id: "alpha@lab".into(),
            places,
            keep_data: false,
        }
    }

    #[test]
    fn the_page_sends_its_changes_in_camel_case() {
        let action: Action = serde_json::from_value(json!({
            "do": "remove", "id": "a@b", "places": ["here", "shared"], "keepData": true
        }))
        .unwrap();
        assert_eq!(
            action,
            Action::Remove {
                id: "a@b".into(),
                places: vec![Place::Here, Place::Shared],
                keep_data: true
            }
        );
        let action: Action =
            serde_json::from_value(json!({ "do": "addMarketplace", "source": "o/r" })).unwrap();
        assert_eq!(
            action,
            Action::AddMarketplace {
                source: "o/r".into()
            }
        );
    }

    #[test]
    fn a_result_is_tagged_by_its_status_and_leaves_out_what_it_does_not_know() {
        let shape = |outcome: Outcome| serde_json::to_value(outcome).unwrap();
        assert_eq!(
            shape(Outcome::Done(Done::default())),
            json!({ "status": "done" })
        );
        assert_eq!(
            shape(Outcome::Done(Done {
                updated: Some(true),
                version: Some("2".into()),
                unset_options: Some(1),
                marketplace: Some("lab".into()),
            })),
            json!({ "status": "done", "updated": true, "version": "2", "unsetOptions": 1, "marketplace": "lab" })
        );
        assert_eq!(
            shape(Outcome::NeedsTerminal {
                command: "x".into()
            }),
            json!({ "status": "needsTerminal", "command": "x" })
        );
        assert_eq!(
            shape(Outcome::Failed {
                reason: Reason::TooOld,
                message: "m".into()
            }),
            json!({ "status": "failed", "reason": "tooOld", "message": "m" })
        );
    }

    #[test]
    fn the_list_and_the_search_are_shaped_as_the_page_types_them() {
        let plugin = InstalledPlugin {
            id: "a@b".into(),
            name: "a".into(),
            marketplace: "b".into(),
            version: None,
            description: None,
            group: Group::BuiltIn,
            on: true,
            decided_by: Some(Place::Shared),
            on_everywhere: Some(false),
            installs: vec![Place::Here],
            other_projects: vec![],
            brings: vec![Brings {
                kind: BringsKind::LanguageServers,
                items: vec![BroughtItem {
                    name: "x".into(),
                    description: None,
                }],
            }],
            installed_at: None,
            updated_at: Some("t".into()),
            folder: None,
            data_bytes: 0,
            has_options: false,
            can: Can::default(),
        };
        let marketplace = Marketplace {
            name: "b".into(),
            source: None,
            url: None,
            own: false,
        };
        let list = PluginsList {
            plugins: vec![plugin],
            marketplaces: vec![marketplace],
        };
        assert_eq!(
            serde_json::to_value(list).unwrap(),
            json!({
                "plugins": [{
                    "id": "a@b", "name": "a", "marketplace": "b", "group": "builtIn", "on": true,
                    "decidedBy": "shared", "onEverywhere": false, "installs": ["here"], "otherProjects": [],
                    "brings": [{ "kind": "languageServers", "items": [{ "name": "x" }] }],
                    "updatedAt": "t", "dataBytes": 0, "hasOptions": false,
                    "can": { "switchHere": false, "switchEverywhere": false, "update": false, "remove": false }
                }],
                "marketplaces": [{ "name": "b", "own": false }]
            })
        );
        let found = PluginSearch {
            plugins: vec![AvailablePlugin {
                id: "a@b".into(),
                name: "a".into(),
                marketplace: "b".into(),
                description: None,
                version: None,
                source: "b".into(),
                command: None,
                installs: Some(3),
            }],
            total: 9,
        };
        assert_eq!(
            serde_json::to_value(found).unwrap(),
            json!({ "plugins": [{ "id": "a@b", "name": "a", "marketplace": "b", "source": "b", "installs": 3 }], "total": 9 })
        );
    }

    #[test]
    fn a_change_stops_at_the_first_place_that_fails() {
        let f = fixture(Cli::Claude);
        let calls = AtomicUsize::new(0);
        let runner = |_: &[String]| {
            calls.fetch_add(1, Ordering::SeqCst);
            Ok(printed(
                json!({ "outcome": "failed", "message": "no", "failureCode": "not_installed" }),
            ))
        };
        let outcome = run(
            &f.context,
            &removal(vec![Place::Here, Place::Everywhere]),
            &runner,
        )
        .unwrap();
        assert_eq!(calls.load(Ordering::SeqCst), 1);
        assert_eq!(
            outcome,
            Outcome::Failed {
                reason: Reason::NotFound,
                message: "no".into()
            }
        );
    }

    #[test]
    fn an_update_says_the_new_version_whichever_place_had_one() {
        let f = fixture(Cli::Claude);
        let runner = |args: &[String]| {
            Ok(printed(if args.contains(&"user".to_string()) {
                json!({ "outcome": "ok", "updateOutcome": "updated", "newVersion": "1.1.0" })
            } else {
                json!({ "outcome": "ok", "updateOutcome": "up_to_date" })
            }))
        };
        let action = Action::Update {
            id: "alpha@lab".into(),
            places: vec![Place::Everywhere, Place::Here],
        };
        assert_eq!(
            run(&f.context, &action, &runner).unwrap(),
            Outcome::Done(Done {
                updated: Some(true),
                version: Some("1.1.0".into()),
                ..Done::default()
            })
        );
    }

    #[test]
    fn a_change_that_never_answers_is_a_failure_of_its_own_kind() {
        let f = fixture(Cli::Claude);
        let runner = |_: &[String]| -> io::Result<Ran> {
            Err(io::Error::new(io::ErrorKind::TimedOut, "no answer"))
        };
        let outcome = run(&f.context, &removal(vec![Place::Here]), &runner).unwrap();
        assert!(matches!(
            outcome,
            Outcome::Failed {
                reason: Reason::Timeout,
                ..
            }
        ));
    }

    #[test]
    fn two_changes_of_one_cli_never_run_at_once() {
        let f = fixture(Cli::Codex);
        let running = AtomicUsize::new(0);
        let most = AtomicUsize::new(0);
        let runner = |_: &[String]| {
            most.fetch_max(running.fetch_add(1, Ordering::SeqCst) + 1, Ordering::SeqCst);
            std::thread::sleep(std::time::Duration::from_millis(50));
            running.fetch_sub(1, Ordering::SeqCst);
            Ok(printed(json!({})))
        };
        let one = || run(&f.context, &removal(vec![Place::Everywhere]), &runner).unwrap();
        std::thread::scope(|scope| {
            scope.spawn(one);
            scope.spawn(one);
        });
        assert_eq!(most.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn other_peoples_text_is_one_clean_line_cut_short() {
        assert_eq!(line(" a\u{1b}[31m\n\tb\u{7} ", 100), "a[31m b");
        assert_eq!(line("abcdefgh", 5), "abcd…");
        assert_eq!(
            without_userinfo("https://tok@example.com/r"),
            "https://example.com/r"
        );
        assert_eq!(
            without_userinfo("https://example.com/a@b"),
            "https://example.com/a@b"
        );
        assert_eq!(shown_path(r"\\?\C:\x"), r"C:\x");
    }

    #[test]
    fn a_cli_that_does_not_know_the_command_is_too_old() {
        let err = answer(
            Cli::Codex,
            refused("error: unrecognized subcommand 'plugin'"),
        );
        assert_eq!(err.unwrap_err().kind(), "toolsUnavailable");
        let not_json = Ran {
            ok: true,
            stdout: "Installed plugins:".into(),
            stderr: String::new(),
        };
        assert_eq!(
            answer(Cli::Claude, not_json).unwrap_err().kind(),
            "toolsUnavailable"
        );
        let broken = answer(Cli::Claude, refused("config is corrupt"));
        assert_eq!(broken.unwrap_err().kind(), "io");
    }
}
