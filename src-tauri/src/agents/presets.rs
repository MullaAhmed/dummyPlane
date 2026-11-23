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
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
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
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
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

/// The temporary folder of the preset `id` under `root`: its id, made safe for a path.
fn tmp_folder(root: &Path, id: &str) -> PathBuf {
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
    let tmp_root = std::env::temp_dir().join("dummyplane");
    for_claude_on(
        preset,
        extras,
        choice,
        places,
        locate,
        cfg!(windows),
        &tmp_root,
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
