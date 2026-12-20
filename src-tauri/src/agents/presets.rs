//! An agent preset at a Claude agent's launch (docs/design/agent-presets.md).
//! The interface reads the terminal's preset from dummyPlane's database and
//! sends what a launch takes of it (`PresetLaunch`); this applies it through the
//! session files dummyPlane already writes, the user's `~/.claude` and the
//! repo's `.claude/` only read:
//! - skills, plugins and MCP servers as a FIXED set, through a sub-agent's
//!   `Pick` (`agents::extras`): anything not named, installed later included, is
//!   off, and an MCP server not named is left out of the session's
//!   `--mcp-config` (`--strict-mcp-config`), not merely denied;
//! - the servers it carries itself, written into that same file;
//! - subagents through the edit panel's `agents_off` (`Agent(name)` denied):
//!   every installed subagent the preset does not name;
//! - its instructions after the role's prompt (`--append-system-prompt-file`).
//!
//! The terminal's own switches (its `ExtensionChoice`) go on top: they win.
//! Whatever the preset names that this folder and profile lack is left out, the
//! launch going on without it, and said (`Missing`).

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};

use super::extensions::{self, ExtensionChoice, ExtensionItem, Places};
use super::extras::{self, Extra, Locked, Pick};

/// dummyPlane's own server: never a preset's to name or carry.
const OWN_SERVER: &str = "dummyplane";
/// Claude Code's Chrome server, switched by `--chrome` / `--no-chrome`: no carried server takes its name.
const CHROME_SERVER: &str = "claude-in-chrome";

/// What a Claude launch takes of an agent preset: the interface's `PresetLaunch`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct PresetLaunch {
    /// The preset's id: names its own temporary folder (`TMP_TOKEN`).
    pub id: String,
    pub skills: Vec<String>,
    pub plugins: Vec<String>,
    pub mcp_servers: Vec<String>,
    pub subagents: Vec<String>,
    pub carried_mcp_servers: Vec<CarriedServer>,
    pub instructions: String,
}

/// A stdio MCP server the preset brings itself, not one installed here.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct CarriedServer {
    pub name: String,
    pub command: String,
    pub args: Vec<String>,
    pub env: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum MissingKind {
    Skill,
    Plugin,
    McpServer,
    Subagent,
}

/// Why a named item was left out: the interface's `PresetMissingReason`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Reason {
    /// Nothing of that name in this folder and profile.
    NotInstalled,
    /// A project's MCP server the user has not approved: only the user lets it run.
    NotApproved,
    /// A plugin's MCP server whose definition needs a setting only Claude fills: the plugin stays on, without it.
    NeedsPluginSetup,
    /// A carried server's command is not on the PATH.
    CommandNotFound,
    /// A carried server named like dummyPlane's own or Claude in Chrome.
    ReservedName,
}

/// One item the preset names that the launch goes without.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Missing {
    pub kind: MissingKind,
    pub name: String,
    pub reason: Reason,
    /// What the reason is about: the command not found, the plugin of a server it cannot fill.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
}

impl Missing {
    fn new(kind: MissingKind, name: &str, reason: Reason) -> Self {
        Missing {
            kind,
            name: name.to_string(),
            reason,
            detail: None,
        }
    }

    fn about(mut self, detail: &str) -> Self {
        self.detail = Some(detail.to_string());
        self
    }
}

/// What a preset adds to a Claude session.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Applied {
    /// `skillOverrides` and `enabledPlugins`, added to its `--settings` file after the choice's own patch.
    pub settings: Option<Value>,
    /// The terminal's choice, the subagents the preset leaves out added to its `agents_off`.
    pub choice: ExtensionChoice,
    /// Its `--mcp-config` file's servers besides dummyPlane's, read alone (`--strict-mcp-config`).
    pub servers: Map<String, Value>,
    /// Claude in Chrome listed here: `--chrome` when the preset names it, else `--no-chrome`.
    pub chrome: Option<bool>,
    pub missing: Vec<Missing>,
}

/// Finds a program on the PATH: `pty::shell::which_locate`, a fake in tests.
pub type Locate<'a> = &'a dyn Fn(&str) -> Option<PathBuf>;

/// How a named item stands among those listed: kept, or left out and why. `None`: it follows its plugin (a plugin's
/// skill or server) or is dummyPlane's own, neither the preset's to give nor missing.
fn standing(name: &str, listed: &[Extra]) -> Option<Result<(), Reason>> {
    match listed.iter().find(|item| item.name == name) {
        None => Some(Err(Reason::NotInstalled)),
        Some(item) => match item.locked {
            None => Some(Ok(())),
            Some(Locked::Plugin | Locked::Own) => None,
            Some(Locked::Approval) => Some(Err(Reason::NotApproved)),
            Some(Locked::Name) => Some(Err(Reason::NotInstalled)),
        },
    }
}

/// The names of a kind kept, and the missing ones added to `missing`.
fn kept(
    names: &[String],
    listed: &[Extra],
    kind: MissingKind,
    missing: &mut Vec<Missing>,
) -> BTreeSet<String> {
    let mut keep = BTreeSet::new();
    for name in names {
        match standing(name, listed) {
            Some(Ok(())) => {
                keep.insert(name.clone());
            }
            Some(Err(reason)) => missing.push(Missing::new(kind, name, reason)),
            None => {}
        }
    }
    keep
}

/// What a carried server's arguments and environment values may say for a folder of dummyPlane's own, outside the
/// repo: `<OS temp>/dummyplane/<preset id>`, created at need. Nothing else is expanded.
pub const TMP_TOKEN: &str = "{tmp}";

/// dummyPlane's own folder in the OS temp folder: where a preset's `{tmp}` (`TMP_TOKEN`) and a fleet type's
/// scratch folder (`agents::scratch`) live.
pub(crate) fn tmp_root() -> PathBuf {
    std::env::temp_dir().join("dummyplane")
}

/// The temporary folder of the preset `id` under `root`: its id, made safe for a path.
pub(crate) fn tmp_folder(root: &Path, id: &str) -> PathBuf {
    let safe: String = id
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect();
    root.join(if safe.is_empty() { "preset" } else { &safe })
}

/// A carried server as `--mcp-config` holds it, `{tmp}` replaced by `tmp` (`TMP_TOKEN`). On Windows a command that
/// is a batch file (`npx.cmd`) runs through `cmd /c`, which Claude Code needs to start one (it dies otherwise:
/// "Connection closed"); the preset keeps the plain command.
fn carried_json(server: &CarriedServer, located: &Path, windows: bool, tmp: &Path) -> Value {
    let tmp_text = tmp.to_string_lossy();
    let expand = |text: &str| text.replace(TMP_TOKEN, &tmp_text);
    let uses_tmp = server.args.iter().any(|a| a.contains(TMP_TOKEN))
        || server.env.values().any(|v| v.contains(TMP_TOKEN));
    if uses_tmp && let Err(err) = std::fs::create_dir_all(tmp) {
        log::warn!(
            "temporary folder {} of a preset's server not made: {err}",
            tmp.display()
        );
    }
    let batch = located
        .extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("cmd") || ext.eq_ignore_ascii_case("bat"));
    let args: Vec<String> = server.args.iter().map(|a| expand(a)).collect();
    let (command, args) = if windows && batch {
        let mut wrapped = vec!["/c".to_string(), server.command.trim().to_string()];
        wrapped.extend(args);
        ("cmd".to_string(), wrapped)
    } else {
        (server.command.trim().to_string(), args)
    };
    let mut entry = json!({ "type": "stdio", "command": command, "args": args });
    if !server.env.is_empty() {
        let env: BTreeMap<&String, String> =
            server.env.iter().map(|(k, v)| (k, expand(v))).collect();
        entry["env"] = json!(env);
    }
    entry
}

/// The servers a preset carries, as its session gets them: one whose command is not on the PATH, named like a server
/// no preset can be, or switched off in the terminal's panel is left out (the first two said in `missing`).
fn carried(
    preset: &PresetLaunch,
    choice: Option<&ExtensionChoice>,
    locate: Locate,
    windows: bool,
    tmp_root: &Path,
    missing: &mut Vec<Missing>,
) -> Map<String, Value> {
    let mut servers = Map::new();
    for server in &preset.carried_mcp_servers {
        let name = server.name.trim();
        if name.is_empty() || server.command.trim().is_empty() {
            continue;
        }
        if name.eq_ignore_ascii_case(OWN_SERVER) || name.eq_ignore_ascii_case(CHROME_SERVER) {
            missing.push(Missing::new(
                MissingKind::McpServer,
                name,
                Reason::ReservedName,
            ));
            continue;
        }
        if choice.is_some_and(|c| c.mcp_off.iter().any(|off| off == name)) {
            continue;
        }
        match locate(server.command.trim()) {
            Some(located) => {
                let tmp = tmp_folder(tmp_root, &preset.id);
                servers.insert(
                    name.to_string(),
                    carried_json(server, &located, windows, &tmp),
                );
            }
            None => missing.push(
                Missing::new(MissingKind::McpServer, name, Reason::CommandNotFound)
                    .about(server.command.trim()),
            ),
        }
    }
    servers
}

/// The terminal's choice with every installed subagent the preset does not name turned off; a name the preset gives
/// that is not installed is missing.
fn with_subagents(
    preset: &PresetLaunch,
    choice: Option<&ExtensionChoice>,
    agents: &[ExtensionItem],
    missing: &mut Vec<Missing>,
) -> ExtensionChoice {
    let mut choice = choice.cloned().unwrap_or_default();
    let named: BTreeSet<&str> = preset.subagents.iter().map(String::as_str).collect();
    for agent in agents {
        if !named.contains(agent.id.as_str()) && !choice.agents_off.contains(&agent.id) {
            choice.agents_off.push(agent.id.clone());
        }
    }
    for name in &preset.subagents {
        if !agents.iter().any(|agent| agent.id == *name) {
            missing.push(Missing::new(
                MissingKind::Subagent,
                name,
                Reason::NotInstalled,
            ));
        }
    }
    choice
}

/// A preset over a Claude agent's launch: the preset first, then its terminal's own switches (`choice`), which win.
/// A sub-agent's `extras`, if it has any, win over the preset kind by kind. What this folder lacks is left out
/// and said in `missing`, a plugin's server needing a setting only Claude fills included: the launch goes on.
/// May make the preset's temporary folder (`TMP_TOKEN`), nothing else.
pub fn for_claude(
    preset: &PresetLaunch,
    extras: Option<&Pick>,
    choice: Option<&ExtensionChoice>,
    places: &Places,
    locate: Locate,
) -> Result<Applied, String> {
    for_claude_on(
        preset,
        extras,
        choice,
        places,
        locate,
        cfg!(windows),
        &tmp_root(),
    )
}

fn for_claude_on(
    preset: &PresetLaunch,
    extras: Option<&Pick>,
    choice: Option<&ExtensionChoice>,
    places: &Places,
    locate: Locate,
    windows: bool,
    tmp_root: &Path,
) -> Result<Applied, String> {
    let installed = extras::claude_installed(places);
    let mut missing = Vec::new();
    // The preset's kinds where the sub-agent's pick names none. Its MCP servers are applied here, not by the pick:
    // a plugin's server this cannot fill is left out rather than refuse the launch.
    let mut pick = extras.cloned().unwrap_or_default();
    let from_preset = (
        pick.skills.is_none(),
        pick.plugins.is_none(),
        pick.mcp_servers.is_none(),
    );
    if from_preset.0 {
        pick.skills = Some(preset.skills.clone());
    }
    if from_preset.1 {
        pick.plugins = Some(preset.plugins.clone());
    }
    let mcp_names = pick
        .mcp_servers
        .take()
        .unwrap_or_else(|| preset.mcp_servers.clone());
    // What a sub-agent's own pick names and lacks is its spawner's to know, not the preset's: only the preset's is said.
    let mut not_said = Vec::new();
    kept(
        pick.skills.as_deref().unwrap_or_default(),
        &installed.skills,
        MissingKind::Skill,
        if from_preset.0 {
            &mut missing
        } else {
            &mut not_said
        },
    );
    let plugins_kept = kept(
        pick.plugins.as_deref().unwrap_or_default(),
        &installed.plugins,
        MissingKind::Plugin,
        if from_preset.1 {
            &mut missing
        } else {
            &mut not_said
        },
    );
    let servers_kept = kept(
        &mcp_names,
        &installed.mcp_servers,
        MissingKind::McpServer,
        if from_preset.2 {
            &mut missing
        } else {
            &mut not_said
        },
    );
    let picked = extras::for_claude(&pick, choice, places)?;
    let chrome = installed
        .mcp_servers
        .iter()
        .any(|s| s.name == CHROME_SERVER)
        .then(|| servers_kept.contains(CHROME_SERVER));
    let mut configured = servers_kept;
    configured.remove(CHROME_SERVER);
    // On for the session: the panel's switch, else the preset (or the pick).
    let plugin_on = |id: &str, _default: bool| {
        choice
            .and_then(|c| c.plugins.get(id).copied())
            .unwrap_or_else(|| plugins_kept.contains(id))
    };
    let plugin_named = |id: &str| {
        choice.and_then(|c| c.plugins.get(id).copied()) == Some(true) || plugins_kept.contains(id)
    };
    let (mut servers, unfilled) =
        extensions::servers_kept(places, &configured, &plugin_on, &plugin_named);
    for server in unfilled {
        missing.push(
            Missing::new(MissingKind::McpServer, &server.id, Reason::NeedsPluginSetup)
                .about(&server.plugin),
        );
    }
    // A carried server takes the place of an installed one of its name, and is not missing for want of one.
    for (name, server) in carried(preset, choice, locate, windows, tmp_root, &mut missing) {
        missing.retain(|m| !(m.kind == MissingKind::McpServer && m.name == name));
        servers.insert(name, server);
    }

    let agents = extensions::list(places).agents;
    let choice = with_subagents(preset, choice, &agents, &mut missing);
    Ok(Applied {
        settings: picked.settings,
        choice,
        servers,
        chrome,
        missing,
    })
}

/// The role's prompt, the preset's instructions after it.
pub fn prompt(base: &str, preset: Option<&PresetLaunch>) -> String {
    match preset.map(|p| p.instructions.trim()) {
        Some(instructions) if !instructions.is_empty() => format!("{base}\n\n{instructions}\n"),
        _ => base.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agents::mcp_files;

    fn put(path: &Path, text: &str) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }

    fn put_json(path: &Path, value: Value) {
        put(path, &value.to_string());
    }

    fn skill(dir: &Path, name: &str) {
        put(
            &dir.join("skills").join(name).join("SKILL.md"),
            &format!("---\nname: {name}\ndescription: The {name} skill\n---\n"),
        );
    }

    fn agent(dir: &Path, name: &str) {
        put(
            &dir.join("agents").join(format!("{name}.md")),
            &format!("---\nname: {name}\ndescription: The {name} subagent\n---\n"),
        );
    }

    /// A Claude setup: skills deploy and review (review off in the user's settings), the plugin stripe@market (its
    /// skill charge and its http server `api`, MCP id `plugin_stripe_api`) on and linear@market off, the user's
    /// server github, a project server repo-db not approved, Claude in Chrome on, and the user's subagents reviewer
    /// and planner.
    fn claude_places() -> (tempfile::TempDir, Places) {
        let root = tempfile::tempdir().unwrap();
        let home = root.path().join("home");
        let config = home.join(".claude");
        let cwd = root.path().join("project");
        skill(&config, "deploy");
        skill(&config, "review");
        agent(&config, "reviewer");
        agent(&config, "planner");
        let stripe = root.path().join("cache").join("stripe");
        put_json(
            &stripe.join(".claude-plugin").join("plugin.json"),
            json!({ "name": "stripe", "description": "Payments" }),
        );
        skill(&stripe, "charge");
        put_json(
            &stripe.join(".mcp.json"),
            json!({ "mcpServers": { "api": { "type": "http", "url": "https://mcp.stripe.com" } } }),
        );
        let linear = root.path().join("cache").join("linear");
        put_json(
            &linear.join(".claude-plugin").join("plugin.json"),
            json!({ "name": "linear" }),
        );
        put_json(
            &config.join("plugins").join("installed_plugins.json"),
            json!({ "version": 2, "plugins": {
                "stripe@market": [{ "scope": "user", "installPath": stripe.to_string_lossy() }],
                "linear@market": [{ "scope": "user", "installPath": linear.to_string_lossy() }],
            } }),
        );
        put_json(
            &config.join("settings.json"),
            json!({
                "skillOverrides": { "review": "off" },
                "enabledPlugins": { "stripe@market": true, "linear@market": false },
            }),
        );
        put_json(
            &cwd.join(".mcp.json"),
            json!({ "mcpServers": { "repo-db": { "command": "db-mcp" } } }),
        );
        let claude_json = home.join(".claude.json");
        put_json(
            &claude_json,
            json!({
                "claudeInChromeDefaultEnabled": true,
                "mcpServers": { "github": { "type": "http", "url": "https://api.github.com/mcp" } },
            }),
        );
        let places = Places {
            cwd,
            config: config.clone(),
            claude_json,
            plugins: config.join("plugins"),
            hold: Default::default(),
        };
        (root, places)
    }

    /// The plugin notion@market, whose server `api` asks for a setting only Claude holds (`${user_config.key}`).
    fn add_plugin_needing_setup(root: &Path, places: &Places) {
        let notion = root.join("cache").join("notion");
        put_json(
            &notion.join(".claude-plugin").join("plugin.json"),
            json!({ "name": "notion" }),
        );
        put_json(
            &notion.join(".mcp.json"),
            json!({ "mcpServers": { "api": {
                "type": "http",
                "url": "https://mcp.notion.com",
                "headers": { "Authorization": "Bearer ${user_config.key}" },
            } } }),
        );
        let file = places.plugins.join("installed_plugins.json");
        let mut installed: Value =
            serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap();
        installed["plugins"]["notion@market"] =
            json!([{ "scope": "user", "installPath": notion.to_string_lossy() }]);
        put_json(&file, installed);
    }

    fn strings(names: &[&str]) -> Vec<String> {
        names.iter().map(|name| name.to_string()).collect()
    }

    fn launch(
        skills: &[&str],
        plugins: &[&str],
        servers: &[&str],
        subagents: &[&str],
    ) -> PresetLaunch {
        PresetLaunch {
            id: "p-1".into(),
            skills: strings(skills),
            plugins: strings(plugins),
            mcp_servers: strings(servers),
            subagents: strings(subagents),
            ..Default::default()
        }
    }

    /// The server a preset carries along: Playwright's, writing into the preset's temporary folder.
    fn playwright() -> CarriedServer {
        CarriedServer {
            name: "playwright".into(),
            command: "npx".into(),
            args: strings(&[
                "@playwright/mcp@latest",
                "--headless",
                "--output-dir",
                TMP_TOKEN,
            ]),
            env: [("OUT".to_string(), format!("{TMP_TOKEN}/x"))].into(),
        }
    }

    fn nothing_on_path(_: &str) -> Option<PathBuf> {
        None
    }

    fn npx_on_windows(command: &str) -> Option<PathBuf> {
        (command == "npx").then(|| PathBuf::from("C:/node/npx.cmd"))
    }

    fn npx_on_unix(command: &str) -> Option<PathBuf> {
        (command == "npx").then(|| PathBuf::from("/usr/bin/npx"))
    }

    /// The preset applied on Windows with `npx` on the PATH, nothing of the terminal's own and no sub-agent pick.
    fn apply(preset: &PresetLaunch, places: &Places) -> Applied {
        let tmp = tempfile::tempdir().unwrap();
        for_claude_on(
            preset,
            None,
            None,
            places,
            &npx_on_windows,
            true,
            tmp.path(),
        )
        .unwrap()
    }

    fn server_names(servers: &Map<String, Value>) -> BTreeSet<&str> {
        servers.keys().map(String::as_str).collect()
    }

    fn sorted(names: &[String]) -> Vec<&str> {
        let mut names: Vec<&str> = names.iter().map(String::as_str).collect();
        names.sort();
        names
    }

    #[test]
    fn an_item_installed_after_the_preset_was_saved_stays_off() {
        let (_root, places) = claude_places();
        let preset = launch(&["deploy"], &["stripe@market"], &["github"], &["reviewer"]);
        // Installed after the preset was saved: a skill, a user MCP server, a subagent.
        skill(&places.config, "lint");
        agent(&places.config, "tester");
        put_json(
            &places.claude_json,
            json!({
                "claudeInChromeDefaultEnabled": true,
                "mcpServers": {
                    "github": { "type": "http", "url": "https://api.github.com/mcp" },
                    "jira": { "type": "http", "url": "https://jira.example.com/mcp" },
                },
            }),
        );

        let applied = apply(&preset, &places);

        let settings = applied.settings.as_ref().unwrap();
        assert_eq!(
            settings["skillOverrides"],
            json!({ "deploy": "on", "lint": "off", "review": "off" })
        );
        assert_eq!(
            settings["enabledPlugins"],
            json!({ "linear@market": false, "stripe@market": true })
        );
        // github is named; stripe's server comes with its plugin, which the preset keeps; jira is not named.
        assert_eq!(
            server_names(&applied.servers),
            BTreeSet::from(["github", "plugin_stripe_api"])
        );
        assert!(!applied.servers.contains_key("jira"));
        assert_eq!(sorted(&applied.choice.agents_off), ["planner", "tester"]);
        assert!(applied.missing.is_empty(), "{:?}", applied.missing);
    }

    #[test]
    fn the_terminal_s_own_switch_wins_over_the_preset() {
        let (_root, places) = claude_places();
        let tmp = tempfile::tempdir().unwrap();
        let preset = PresetLaunch {
            carried_mcp_servers: vec![playwright()],
            ..launch(&["deploy"], &["stripe@market"], &["github"], &["reviewer"])
        };
        let choice = ExtensionChoice {
            skills_off: strings(&["deploy"]),
            agents_off: strings(&["reviewer"]),
            mcp_off: strings(&["playwright"]),
            plugins: [("linear@market".to_string(), true)].into(),
        };

        let applied = for_claude_on(
            &preset,
            None,
            Some(&choice),
            &places,
            &npx_on_windows,
            true,
            tmp.path(),
        )
        .unwrap();

        let settings = applied.settings.as_ref().unwrap();
        // The preset keeps deploy and the terminal turned it off.
        assert_eq!(settings["skillOverrides"]["deploy"], json!("off"));
        // The preset leaves linear out and the terminal turned it on.
        assert_eq!(settings["enabledPlugins"]["linear@market"], json!(true));
        assert_eq!(settings["enabledPlugins"]["stripe@market"], json!(true));
        // The preset names reviewer, the terminal turned it off: it stays off, once; planner is the preset's to leave out.
        assert_eq!(sorted(&applied.choice.agents_off), ["planner", "reviewer"]);
        // The carried server the terminal switched off is not written, nor said missing, nor its folder made.
        assert!(!applied.servers.contains_key("playwright"));
        assert!(applied.servers.contains_key("github"));
        assert!(applied.missing.is_empty(), "{:?}", applied.missing);
        assert!(!tmp.path().join("p-1").exists());
    }

    #[test]
    fn an_mcp_server_not_in_the_preset_is_absent_from_the_mcp_config_not_denied() {
        let (_root, places) = claude_places();
        let preset = launch(&["deploy"], &[], &["github"], &[]);

        let applied = apply(&preset, &places);

        let config = mcp_files::config_json("http://127.0.0.1:1/mcp", "tok", &applied.servers);
        let listed: BTreeSet<&str> = config["mcpServers"]
            .as_object()
            .unwrap()
            .keys()
            .map(String::as_str)
            .collect();
        // Not repo-db (not approved), not stripe's server (its plugin is left out), not Claude in Chrome.
        assert_eq!(listed, BTreeSet::from(["dummyplane", "github"]));
        assert_eq!(applied.chrome, Some(false));
        // Nothing left to deny: only the subagents the preset leaves out are.
        assert!(applied.choice.mcp_off.is_empty());
        let patch = extensions::settings_patch(&applied.choice, &places).unwrap();
        let deny: Vec<&str> = patch["permissions"]["deny"]
            .as_array()
            .unwrap()
            .iter()
            .map(|rule| rule.as_str().unwrap())
            .collect();
        assert_eq!(deny, ["Agent(planner)", "Agent(reviewer)"]);
        assert!(deny.iter().all(|rule| !rule.starts_with("mcp__")));
        assert!(patch.get("disabledMcpjsonServers").is_none());
    }

    #[test]
    fn everything_the_preset_names_that_is_not_here_is_missing_with_its_reason() {
        let (_root, places) = claude_places();
        let preset = PresetLaunch {
            carried_mcp_servers: vec![
                CarriedServer {
                    name: "pw".into(),
                    command: "no-such-cmd".into(),
                    ..Default::default()
                },
                CarriedServer {
                    name: "dummyplane".into(),
                    command: "npx".into(),
                    ..Default::default()
                },
            ],
            ..launch(
                &["deploy", "gone"],
                &["nope@market"],
                &["repo-db", "vanished"],
                &["ghost"],
            )
        };
        let tmp = tempfile::tempdir().unwrap();

        let applied = for_claude_on(
            &preset,
            None,
            None,
            &places,
            &nothing_on_path,
            true,
            tmp.path(),
        )
        .unwrap();

        // Skills, plugins, MCP servers named, then the carried servers in order, then subagents.
        assert_eq!(
            applied.missing,
            vec![
                Missing::new(MissingKind::Skill, "gone", Reason::NotInstalled),
                Missing::new(MissingKind::Plugin, "nope@market", Reason::NotInstalled),
                Missing::new(MissingKind::McpServer, "repo-db", Reason::NotApproved),
                Missing::new(MissingKind::McpServer, "vanished", Reason::NotInstalled),
                Missing::new(MissingKind::McpServer, "pw", Reason::CommandNotFound)
                    .about("no-such-cmd"),
                Missing::new(MissingKind::McpServer, "dummyplane", Reason::ReservedName),
                Missing::new(MissingKind::Subagent, "ghost", Reason::NotInstalled),
            ]
        );
        assert_eq!(applied.missing.len(), 7);
        // The launch goes on without them: only deploy is kept of what it names.
        assert!(applied.servers.is_empty());
        assert_eq!(
            applied.settings.as_ref().unwrap()["skillOverrides"]["deploy"],
            json!("on")
        );
    }

    #[test]
    fn a_missing_item_reaches_the_interface_in_camel_case() {
        let missing = Missing::new(MissingKind::McpServer, "pw", Reason::CommandNotFound)
            .about("no-such-cmd");
        assert_eq!(
            serde_json::to_value(&missing).unwrap(),
            json!({
                "kind": "mcpServer",
                "name": "pw",
                "reason": "commandNotFound",
                "detail": "no-such-cmd",
            })
        );
        // Without a detail, there is no key.
        let plain = Missing::new(MissingKind::Subagent, "ghost", Reason::NotInstalled);
        assert_eq!(
            serde_json::to_value(&plain).unwrap(),
            json!({ "kind": "subagent", "name": "ghost", "reason": "notInstalled" })
        );
    }

    #[test]
    fn names_that_follow_their_plugin_or_are_dummyplane_s_own_are_not_missing() {
        let (_root, places) = claude_places();
        // A plugin's skill and server are its plugin's to give, and dummyPlane's server is always there.
        let preset = launch(
            &["stripe:charge"],
            &[],
            &["plugin_stripe_api", "dummyplane"],
            &[],
        );

        let applied = apply(&preset, &places);

        assert!(applied.missing.is_empty(), "{:?}", applied.missing);
        // The plugin is not named, so its server is not written.
        assert!(applied.servers.is_empty());
    }

    #[test]
    fn a_carried_server_lands_in_the_mcp_config_run_through_cmd_on_windows() {
        let (_root, places) = claude_places();
        let tmp_root = tempfile::tempdir().unwrap();
        let preset = PresetLaunch {
            carried_mcp_servers: vec![playwright()],
            ..launch(&["deploy"], &[], &[], &[])
        };

        let applied = for_claude_on(
            &preset,
            None,
            None,
            &places,
            &npx_on_windows,
            true,
            tmp_root.path(),
        )
        .unwrap();

        let tmp = tmp_root.path().join("p-1");
        let tmp_text = tmp.to_string_lossy().into_owned();
        let expected = json!({
            "type": "stdio",
            "command": "cmd",
            "args": [
                "/c", "npx", "@playwright/mcp@latest", "--headless", "--output-dir", tmp_text.as_str(),
            ],
            "env": { "OUT": format!("{tmp_text}/x") },
        });
        assert_eq!(applied.servers["playwright"], expected);
        assert!(tmp.is_dir(), "its temporary folder is made");
        assert!(applied.missing.is_empty(), "{:?}", applied.missing);
        let config = mcp_files::config_json("http://127.0.0.1:1/mcp", "tok", &applied.servers);
        assert_eq!(config["mcpServers"]["playwright"], expected);
        assert_eq!(
            config["mcpServers"]["dummyplane"]["url"],
            "http://127.0.0.1:1/mcp"
        );
    }

    #[test]
    fn a_carried_server_runs_as_it_is_off_windows_and_when_it_is_no_batch_file() {
        let (_root, places) = claude_places();
        let tmp_root = tempfile::tempdir().unwrap();
        let preset = PresetLaunch {
            carried_mcp_servers: vec![playwright()],
            ..launch(&["deploy"], &[], &[], &[])
        };
        let tmp_text = tmp_root.path().join("p-1").to_string_lossy().into_owned();
        let expected = json!({
            "type": "stdio",
            "command": "npx",
            "args": ["@playwright/mcp@latest", "--headless", "--output-dir", tmp_text.as_str()],
            "env": { "OUT": format!("{tmp_text}/x") },
        });

        let unix = for_claude_on(
            &preset,
            None,
            None,
            &places,
            &npx_on_unix,
            false,
            tmp_root.path(),
        )
        .unwrap();
        assert_eq!(unix.servers["playwright"], expected);

        // On Windows too, a program that is no batch file (npx.exe) is started as it is.
        fn npx_exe(command: &str) -> Option<PathBuf> {
            (command == "npx").then(|| PathBuf::from("C:/node/npx.exe"))
        }
        let exe = for_claude_on(
            &preset,
            None,
            None,
            &places,
            &npx_exe,
            true,
            tmp_root.path(),
        )
        .unwrap();
        assert_eq!(exe.servers["playwright"], expected);
    }

    #[test]
    fn a_carried_server_that_never_names_the_temporary_folder_does_not_make_it() {
        let (_root, places) = claude_places();
        let tmp_root = tempfile::tempdir().unwrap();
        let preset = PresetLaunch {
            carried_mcp_servers: vec![CarriedServer {
                name: "fetch".into(),
                command: "npx".into(),
                args: strings(&["mcp-fetch"]),
                ..Default::default()
            }],
            ..launch(&[], &[], &[], &[])
        };

        let applied = for_claude_on(
            &preset,
            None,
            None,
            &places,
            &npx_on_unix,
            false,
            tmp_root.path(),
        )
        .unwrap();

        assert_eq!(
            applied.servers["fetch"],
            json!({ "type": "stdio", "command": "npx", "args": ["mcp-fetch"] })
        );
        assert!(!tmp_root.path().join("p-1").exists());
    }

    #[test]
    fn a_preset_id_is_made_safe_for_its_temporary_folder() {
        let root = Path::new("root");
        assert_eq!(tmp_folder(root, "p-1_a"), root.join("p-1_a"));
        assert_eq!(tmp_folder(root, "a/b c"), root.join("a_b_c"));
        assert_eq!(tmp_folder(root, "../x"), root.join("___x"));
        assert_eq!(tmp_folder(root, ""), root.join("preset"));
    }

    #[test]
    fn a_carried_server_replaces_an_installed_one_of_its_name() {
        let (_root, places) = claude_places();
        let tmp = tempfile::tempdir().unwrap();
        let preset = PresetLaunch {
            carried_mcp_servers: vec![CarriedServer {
                name: "github".into(),
                command: "npx".into(),
                args: strings(&["github-mcp"]),
                ..Default::default()
            }],
            ..launch(&[], &[], &["github"], &[])
        };

        let applied = for_claude_on(
            &preset,
            None,
            None,
            &places,
            &npx_on_unix,
            false,
            tmp.path(),
        )
        .unwrap();

        // The preset's own definition, not the user's http one, and nothing is missing.
        assert_eq!(
            applied.servers["github"],
            json!({ "type": "stdio", "command": "npx", "args": ["github-mcp"] })
        );
        assert!(applied.missing.is_empty(), "{:?}", applied.missing);
    }

    #[test]
    fn a_carried_server_is_not_missing_for_want_of_an_installed_one_of_its_name() {
        let (_root, places) = claude_places();
        let tmp = tempfile::tempdir().unwrap();
        // The preset lists `playwright` among its servers, which this profile does not have, and carries it too.
        let preset = PresetLaunch {
            carried_mcp_servers: vec![playwright()],
            ..launch(&[], &[], &["playwright"], &[])
        };

        let applied = for_claude_on(
            &preset,
            None,
            None,
            &places,
            &npx_on_windows,
            true,
            tmp.path(),
        )
        .unwrap();

        assert!(applied.servers.contains_key("playwright"));
        assert!(applied.missing.is_empty(), "{:?}", applied.missing);
    }

    #[test]
    fn a_carried_server_whose_command_is_not_on_the_path_is_reported_missing() {
        let (_root, places) = claude_places();
        let tmp = tempfile::tempdir().unwrap();
        let preset = PresetLaunch {
            carried_mcp_servers: vec![playwright()],
            ..launch(&["deploy"], &[], &["github"], &[])
        };

        let applied = for_claude_on(
            &preset,
            None,
            None,
            &places,
            &nothing_on_path,
            true,
            tmp.path(),
        )
        .unwrap();

        assert!(!applied.servers.contains_key("playwright"));
        assert_eq!(
            applied.missing,
            vec![
                Missing::new(
                    MissingKind::McpServer,
                    "playwright",
                    Reason::CommandNotFound
                )
                .about("npx")
            ]
        );
        // Nothing was started, so no folder is made for it.
        assert!(!tmp.path().join("p-1").exists());
    }

    /// The server of the Frontend reviewer template, read from the file the interface's template imports: what
    /// these tests check is what the template ships.
    fn frontend_reviewer_servers() -> Vec<CarriedServer> {
        let servers: Vec<CarriedServer> = serde_json::from_str(include_str!(
            "../../../src/agentPresets/templates/frontendReviewer.servers.json"
        ))
        .expect("the template's servers file is a list of carried servers");
        assert_eq!(servers.len(), 1);
        assert_eq!(servers[0].name, "playwright");
        servers
    }

    #[test]
    fn the_frontend_reviewer_s_playwright_server_is_missing_where_npx_is_not_installed() {
        let (_root, places) = claude_places();
        let tmp = tempfile::tempdir().unwrap();
        let preset = PresetLaunch {
            carried_mcp_servers: frontend_reviewer_servers(),
            ..launch(&["impeccable", "design-taste-frontend"], &[], &[], &[])
        };

        for windows in [true, false] {
            let applied = for_claude_on(
                &preset,
                None,
                None,
                &places,
                &nothing_on_path,
                windows,
                tmp.path(),
            )
            .unwrap();

            assert!(!applied.servers.contains_key("playwright"));
            let playwright: Vec<&Missing> = applied
                .missing
                .iter()
                .filter(|m| m.kind == MissingKind::McpServer)
                .collect();
            assert_eq!(
                playwright,
                vec![
                    &Missing::new(
                        MissingKind::McpServer,
                        "playwright",
                        Reason::CommandNotFound
                    )
                    .about("npx")
                ]
            );
        }
        // Nothing was started, so no folder is made for it.
        assert!(!tmp.path().join("p-1").exists());
    }

    #[test]
    fn the_frontend_reviewer_s_playwright_server_runs_headless_with_its_shots_outside_the_repo() {
        let (_root, places) = claude_places();
        let tmp_root = tempfile::tempdir().unwrap();
        let preset = PresetLaunch {
            carried_mcp_servers: frontend_reviewer_servers(),
            ..launch(&[], &[], &[], &[])
        };
        let folder = tmp_root.path().join("p-1");
        let folder_text = folder.to_string_lossy().into_owned();
        let flags = [
            "@playwright/mcp@latest",
            "--headless",
            "--isolated",
            "--output-dir",
        ];

        // Windows: npx is a batch file, so it runs through cmd /c.
        let windows = for_claude_on(
            &preset,
            None,
            None,
            &places,
            &npx_on_windows,
            true,
            tmp_root.path(),
        )
        .unwrap();
        let mut args = vec!["/c", "npx"];
        args.extend(flags);
        args.push(folder_text.as_str());
        assert_eq!(
            windows.servers["playwright"],
            json!({ "type": "stdio", "command": "cmd", "args": args })
        );
        assert!(
            folder.is_dir(),
            "its screenshots folder is made, outside the repo"
        );
        assert!(windows.missing.is_empty(), "{:?}", windows.missing);

        // Elsewhere: npx as it is.
        let unix = for_claude_on(
            &preset,
            None,
            None,
            &places,
            &npx_on_unix,
            false,
            tmp_root.path(),
        )
        .unwrap();
        let mut args = vec![];
        args.extend(flags);
        args.push(folder_text.as_str());
        assert_eq!(
            unix.servers["playwright"],
            json!({ "type": "stdio", "command": "npx", "args": args })
        );
        assert!(
            !windows.servers["playwright"]
                .to_string()
                .contains(TMP_TOKEN)
                && !unix.servers["playwright"].to_string().contains(TMP_TOKEN),
            "the token is replaced everywhere"
        );
    }

    #[test]
    fn a_plugin_server_needing_a_setting_only_claude_fills_is_left_out_not_refused() {
        let (root, places) = claude_places();
        add_plugin_needing_setup(root.path(), &places);
        let preset = launch(&["deploy"], &["notion@market"], &["github"], &[]);

        let applied = apply(&preset, &places);

        // The launch goes on, the plugin on, its server not written and said.
        assert_eq!(
            applied.settings.as_ref().unwrap()["enabledPlugins"]["notion@market"],
            json!(true)
        );
        assert_eq!(server_names(&applied.servers), BTreeSet::from(["github"]));
        assert_eq!(
            applied.missing,
            vec![
                Missing::new(
                    MissingKind::McpServer,
                    "plugin_notion_api",
                    Reason::NeedsPluginSetup
                )
                .about("notion@market")
            ]
        );

        // A sub-agent's pick of the same plugin is refused instead (`extensions::servers_picked`).
        let on = |id: &str, _: bool| id == "notion@market";
        let named = |id: &str| id == "notion@market";
        let err = extensions::servers_picked(&places, &BTreeSet::new(), &on, &named).unwrap_err();
        assert!(
            err.contains("plugin_notion_api") && err.contains("notion@market"),
            "{err}"
        );
    }

    #[test]
    fn claude_in_chrome_is_switched_by_its_flag_and_never_written_to_the_mcp_config() {
        let (_root, places) = claude_places();

        let named = apply(
            &launch(&["deploy"], &[], &["claude-in-chrome"], &[]),
            &places,
        );
        assert_eq!(named.chrome, Some(true));
        assert!(named.servers.is_empty());
        assert!(named.missing.is_empty(), "{:?}", named.missing);

        let left_out = apply(&launch(&["deploy"], &[], &["github"], &[]), &places);
        assert_eq!(left_out.chrome, Some(false));
    }

    #[test]
    fn a_sub_agent_s_own_pick_wins_over_the_preset_kind_by_kind_and_reports_nothing_of_it() {
        let (_root, places) = claude_places();
        let tmp = tempfile::tempdir().unwrap();
        let preset = launch(&["deploy", "gone"], &["stripe@market"], &["vanished"], &[]);
        let pick = Pick {
            skills: Some(strings(&["review", "ghost"])),
            mcp_servers: Some(strings(&["github", "phantom"])),
            ..Pick::default()
        };

        let applied = for_claude_on(
            &preset,
            Some(&pick),
            None,
            &places,
            &npx_on_windows,
            true,
            tmp.path(),
        )
        .unwrap();

        let settings = applied.settings.as_ref().unwrap();
        // The pick's skills: review on, deploy (the preset's) off. Plugins follow the preset, which the pick leaves out.
        assert_eq!(
            settings["skillOverrides"],
            json!({ "deploy": "off", "review": "on" })
        );
        assert_eq!(
            settings["enabledPlugins"],
            json!({ "linear@market": false, "stripe@market": true })
        );
        // The pick's servers, and stripe's with its plugin; the preset's `vanished` is not looked for.
        assert_eq!(
            server_names(&applied.servers),
            BTreeSet::from(["github", "plugin_stripe_api"])
        );
        // What the pick names and lacks (ghost, phantom) is its spawner's to know; the preset's skill `gone` and
        // server `vanished` were replaced by the pick's kinds: nothing here is the preset's to report.
        assert!(applied.missing.is_empty(), "{:?}", applied.missing);
    }

    #[test]
    fn a_preset_kind_the_pick_leaves_out_is_still_reported_missing() {
        let (_root, places) = claude_places();
        let tmp = tempfile::tempdir().unwrap();
        let preset = launch(&["deploy", "gone"], &["nope@market"], &[], &[]);
        let pick = Pick {
            skills: Some(strings(&["review"])),
            ..Pick::default()
        };

        let applied = for_claude_on(
            &preset,
            Some(&pick),
            None,
            &places,
            &npx_on_windows,
            true,
            tmp.path(),
        )
        .unwrap();

        // The skills are the pick's, so `gone` is not said; the plugins are the preset's, so `nope@market` is.
        assert_eq!(
            applied.missing,
            vec![Missing::new(
                MissingKind::Plugin,
                "nope@market",
                Reason::NotInstalled
            )]
        );
    }

    #[test]
    fn instructions_follow_the_role_s_prompt_after_a_blank_line() {
        let preset = PresetLaunch {
            instructions: "  Be terse.\nAnswer in French.  \n".into(),
            ..Default::default()
        };
        assert_eq!(
            prompt("You are an agent.", Some(&preset)),
            "You are an agent.\n\nBe terse.\nAnswer in French.\n"
        );
    }

    #[test]
    fn blank_instructions_or_no_preset_leave_the_role_s_prompt_as_it_is() {
        let blank = PresetLaunch {
            instructions: " \n\t ".into(),
            ..Default::default()
        };
        assert_eq!(
            prompt("You are an agent.", Some(&blank)),
            "You are an agent."
        );
        assert_eq!(
            prompt("You are an agent.", Some(&PresetLaunch::default())),
            "You are an agent."
        );
        assert_eq!(prompt("You are an agent.", None), "You are an agent.");
    }
}
