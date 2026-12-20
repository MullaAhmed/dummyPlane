//! The files a shared preset, fleet type or plugin is kept in. Read strictly: a field this version does not know, a
//! value it would not use, or a folder it would not open holds the item, so that nothing in a file goes unshown.

use std::collections::BTreeMap;

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use super::{Held, HeldWhy, Kind, shared_id};
use crate::agents::plugins;

/// The version of the three formats this dummyPlane writes, and the newest it reads.
pub const VERSION: u32 = 1;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PresetFile {
    pub format: String,
    pub version: u32,
    pub name: String,
    #[serde(default)]
    pub description: String,
    pub agent: String,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub effort: Option<String>,
    #[serde(default)]
    pub permission: Option<String>,
    #[serde(default)]
    pub skills: Vec<String>,
    #[serde(default)]
    pub plugins: Vec<String>,
    #[serde(default)]
    pub mcp_servers: Vec<String>,
    #[serde(default)]
    pub subagents: Vec<String>,
    #[serde(default)]
    pub carried_mcp_servers: Vec<ServerFile>,
    #[serde(default)]
    pub instructions: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ServerFile {
    pub name: String,
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
    /// A null value is one its author did not share: whoever uses the preset fills it in (`library_values`).
    #[serde(default)]
    pub env: BTreeMap<String, Option<String>>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FleetFile {
    pub format: String,
    pub version: u32,
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub playbook: String,
    #[serde(default)]
    pub roles: Vec<RoleFile>,
    #[serde(default)]
    pub phases: Vec<PhaseFile>,
    /// `enforced` or `targets`.
    pub budgets: String,
    /// `whole` or `phase`.
    pub plan_approval: String,
    #[serde(default)]
    pub max_active: Option<u32>,
    #[serde(default)]
    pub reports_folder: String,
    #[serde(default)]
    pub scratch_folder: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RoleFile {
    pub name: String,
    #[serde(default)]
    pub description: String,
    /// The key of a shared preset.
    #[serde(default)]
    pub preset: Option<String>,
    /// `low`, `medium`, `high` or `extreme`.
    #[serde(default)]
    pub level: Option<String>,
    #[serde(default)]
    pub max_at_once: Option<u32>,
    /// `own` or `shared`.
    pub isolation: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PhaseFile {
    pub title: String,
    #[serde(default)]
    pub goal: String,
    #[serde(default)]
    pub roles: Vec<String>,
    #[serde(default)]
    pub gate: String,
}

/// A plugin is shared by where it comes from, never by its code.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PluginFile {
    pub format: String,
    pub version: u32,
    /// `name@marketplace`.
    pub plugin: String,
    /// Where its marketplace is added from: `owner/repo` or an address, never a folder of one PC.
    pub marketplace: String,
    /// The plugin's version its author has.
    pub release: String,
    #[serde(default)]
    pub description: String,
}

/// What an item's file holds.
#[derive(Debug, Clone, PartialEq)]
pub enum Content {
    Preset(PresetFile),
    Fleet(FleetFile),
    Plugin(PluginFile),
}

impl Content {
    pub fn name(&self) -> &str {
        match self {
            Content::Preset(preset) => &preset.name,
            Content::Fleet(fleet) => &fleet.name,
            Content::Plugin(plugin) => &plugin.plugin,
        }
    }

    pub fn description(&self) -> &str {
        match self {
            Content::Preset(preset) => &preset.description,
            Content::Fleet(fleet) => &fleet.description,
            Content::Plugin(plugin) => &plugin.description,
        }
    }

    /// As the file holds it: two spaces, a final newline.
    pub fn text(&self) -> String {
        let text = match self {
            Content::Preset(preset) => serde_json::to_string_pretty(preset),
            Content::Fleet(fleet) => serde_json::to_string_pretty(fleet),
            Content::Plugin(plugin) => serde_json::to_string_pretty(plugin),
        };
        // Texts, numbers and lists only: nothing of them fails to print.
        format!("{}\n", text.unwrap_or_default())
    }

    /// As the interface reads one of the user's own (`AgentPreset`, `FleetType`), under its shared id. A value its author
    /// left out reads `values`' (by server, then variable), else "". A plugin reads as its file.
    pub fn as_own(&self, key: &str, values: &BTreeMap<(String, String), String>) -> Value {
        match self {
            Content::Preset(preset) => {
                let servers: Vec<Value> = preset
                    .carried_mcp_servers
                    .iter()
                    .map(|server| {
                        let env: BTreeMap<&String, String> = server
                            .env
                            .iter()
                            .map(|(name, value)| {
                                let filled = || {
                                    values
                                        .get(&(server.name.clone(), name.clone()))
                                        .cloned()
                                        .unwrap_or_default()
                                };
                                (name, value.clone().unwrap_or_else(filled))
                            })
                            .collect();
                        json!({ "name": server.name, "command": server.command, "args": server.args, "env": env })
                    })
                    .collect();
                json!({
                    "id": shared_id(Kind::Preset, key),
                    "name": preset.name,
                    "description": preset.description,
                    "agent": preset.agent,
                    "model": preset.model,
                    "effort": preset.effort,
                    "permission": preset.permission,
                    "skills": preset.skills,
                    "plugins": preset.plugins,
                    "mcpServers": preset.mcp_servers,
                    "subagents": preset.subagents,
                    "carriedMcpServers": servers,
                    "instructions": preset.instructions,
                })
            }
            Content::Fleet(fleet) => {
                let roles: Vec<Value> = fleet
                    .roles
                    .iter()
                    .map(|role| {
                        json!({
                            "name": role.name,
                            "description": role.description,
                            "presetId": role.preset.as_deref().map(|key| shared_id(Kind::Preset, key)),
                            "level": role.level.as_deref().and_then(level_in),
                            "maxAtOnce": role.max_at_once,
                            "isolation": role.isolation,
                        })
                    })
                    .collect();
                json!({
                    "id": shared_id(Kind::Fleet, key),
                    "name": fleet.name,
                    "description": fleet.description,
                    "playbook": fleet.playbook,
                    "roles": roles,
                    "phases": fleet.phases,
                    "switches": { "budgets": fleet.budgets, "planApproval": fleet.plan_approval },
                    "maxActive": fleet.max_active,
                    "reportsFolder": fleet.reports_folder,
                    "scratchFolder": fleet.scratch_folder,
                    "templateId": null,
                })
            }
            Content::Plugin(plugin) => json!({
                "plugin": plugin.plugin,
                "marketplace": plugin.marketplace,
                "release": plugin.release,
                "description": plugin.description,
            }),
        }
    }

    /// The values its author left out, by server, then variable.
    pub fn values_left_out(&self) -> Vec<(String, String)> {
        let Content::Preset(preset) = self else {
            return Vec::new();
        };
        preset
            .carried_mcp_servers
            .iter()
            .flat_map(|server| {
                server
                    .env
                    .iter()
                    .filter(|(_, value)| value.is_none())
                    .map(|(name, _)| (server.name.clone(), name.clone()))
            })
            .collect()
    }
}

/// What the bytes of `<key>.json` hold, every field checked.
pub fn read(kind: Kind, bytes: &[u8]) -> Result<Content, Held> {
    /// What every file starts with, read first: a newer file is said to be newer, not broken.
    #[derive(Deserialize)]
    struct Head {
        format: String,
        version: u32,
    }
    let format = |subject: &str| Held::new(HeldWhy::Format, subject);
    let head: Head = serde_json::from_slice(bytes).map_err(|_| format("format"))?;
    if head.format != format_of(kind) {
        return Err(format("format"));
    }
    if head.version > VERSION {
        return Err(Held::new(HeldWhy::Newer, head.version.to_string()));
    }
    if head.version == 0 {
        return Err(format("version"));
    }
    match kind {
        Kind::Preset => {
            let preset: PresetFile = strict(bytes)?;
            check_preset(&preset)?;
            Ok(Content::Preset(preset))
        }
        Kind::Fleet => {
            let fleet: FleetFile = strict(bytes)?;
            check_fleet(&fleet)?;
            Ok(Content::Fleet(fleet))
        }
        Kind::Plugin => {
            let plugin: PluginFile = strict(bytes)?;
            check_plugin(&plugin)?;
            Ok(Content::Plugin(plugin))
        }
        Kind::Skill => Err(format("format")),
    }
}

/// The `format` of a kind's file.
pub fn format_of(kind: Kind) -> &'static str {
    match kind {
        Kind::Preset => "dummyplane.preset",
        Kind::Fleet => "dummyplane.fleet",
        Kind::Plugin => "dummyplane.plugin",
        Kind::Skill => "",
    }
}

/// Read field by field, an unknown or repeated one refused: `subject` is what the reader says of it.
fn strict<T: DeserializeOwned>(bytes: &[u8]) -> Result<T, Held> {
    serde_json::from_slice(bytes).map_err(|err| {
        let said = err.to_string();
        Held::new(
            HeldWhy::Format,
            said.split(" at line").next().unwrap_or(&said),
        )
    })
}

fn wrong(field: &str) -> Held {
    Held::new(HeldWhy::Format, field)
}

/// A character that changes how the text around it reads, or that nobody sees: a name with one is not the name shown.
fn hides(c: char) -> bool {
    c.is_control()
        || matches!(c, '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{2069}' | '\u{feff}')
}

/// A name or a one-line text, as a list shows it.
fn line(text: &str, field: &str) -> Result<(), Held> {
    if text.chars().any(hides) {
        return Err(wrong(field));
    }
    Ok(())
}

fn name(text: &str, field: &str) -> Result<(), Held> {
    if text.trim().is_empty() || text.trim() != text || text.chars().count() > 200 {
        return Err(wrong(field));
    }
    line(text, field)
}

/// Each once, whatever its case.
fn once<'a>(names: impl Iterator<Item = &'a str>, field: &str) -> Result<(), Held> {
    let mut seen = std::collections::BTreeSet::new();
    for one in names {
        if !seen.insert(one.trim().to_lowercase()) {
            return Err(wrong(field));
        }
    }
    Ok(())
}

fn one_of(value: Option<&str>, known: &[&str], field: &str) -> Result<(), Held> {
    match value {
        Some(value) if !known.contains(&value) => Err(wrong(field)),
        _ => Ok(()),
    }
}

fn check_preset(preset: &PresetFile) -> Result<(), Held> {
    name(&preset.name, "name")?;
    line(&preset.description, "description")?;
    one_of(
        Some(&preset.agent),
        &["claude", "codex", "gemini", "grok"],
        "agent",
    )?;
    one_of(
        preset.effort.as_deref(),
        &["low", "medium", "high", "xhigh", "max", "ultra"],
        "effort",
    )?;
    one_of(
        preset.permission.as_deref(),
        &["ask", "edits", "work"],
        "permission",
    )?;
    if let Some(model) = &preset.model {
        name(model, "model")?;
    }
    for (names, field) in [
        (&preset.skills, "skills"),
        (&preset.plugins, "plugins"),
        (&preset.mcp_servers, "mcpServers"),
        (&preset.subagents, "subagents"),
    ] {
        for one in names {
            name(one, field)?;
        }
    }
    let field = "carriedMcpServers";
    for server in &preset.carried_mcp_servers {
        name(&server.name, field)?;
        let reserved = ["dummyplane", "claude-in-chrome"];
        if reserved.contains(&server.name.to_lowercase().as_str())
            || server.command.trim().is_empty()
        {
            return Err(wrong(field));
        }
        line(&server.command, field)?;
        for variable in server.env.keys() {
            name(variable, field)?;
        }
    }
    once(
        preset.carried_mcp_servers.iter().map(|s| s.name.as_str()),
        field,
    )
}

/// The router's word for a level of a file.
fn level_in(level: &str) -> Option<&'static str> {
    LEVELS
        .iter()
        .find(|(word, _)| *word == level)
        .map(|(_, own)| *own)
}

/// A file's word for a level of the router.
pub fn level_out(own: &str) -> Option<&'static str> {
    LEVELS
        .iter()
        .find(|(_, inner)| *inner == own)
        .map(|(word, _)| *word)
}

const LEVELS: [(&str, &str); 4] = [
    ("low", "faible"),
    ("medium", "moyen"),
    ("high", "eleve"),
    ("extreme", "extreme"),
];

fn check_fleet(fleet: &FleetFile) -> Result<(), Held> {
    name(&fleet.name, "name")?;
    if fleet.name.eq_ignore_ascii_case("generic") {
        return Err(wrong("name"));
    }
    line(&fleet.description, "description")?;
    one_of(Some(&fleet.budgets), &["enforced", "targets"], "budgets")?;
    one_of(
        Some(&fleet.plan_approval),
        &["whole", "phase"],
        "planApproval",
    )?;
    if fleet.max_active == Some(0) {
        return Err(wrong("maxActive"));
    }
    for role in &fleet.roles {
        name(&role.name, "roles")?;
        if role.name.chars().count() > 40 || role.max_at_once == Some(0) {
            return Err(wrong("roles"));
        }
        one_of(Some(&role.isolation), &["own", "shared"], "roles")?;
        if role.level.as_deref().is_some_and(|l| level_in(l).is_none()) {
            return Err(wrong("roles"));
        }
        if role
            .preset
            .as_deref()
            .is_some_and(|key| !crate::skills::is_valid_name(key))
        {
            return Err(wrong("roles"));
        }
    }
    once(fleet.roles.iter().map(|role| role.name.as_str()), "roles")?;
    for phase in &fleet.phases {
        name(&phase.title, "phases")?;
        if phase
            .roles
            .iter()
            .any(|named| !fleet.roles.iter().any(|role| role.name == *named))
        {
            return Err(wrong("phases"));
        }
    }
    once(fleet.phases.iter().map(|p| p.title.as_str()), "phases")?;
    if !scratch_is_ours(&fleet.scratch_folder) {
        return Err(Held::new(HeldWhy::Folder, "scratchFolder"));
    }
    if !stays_inside(&fleet.reports_folder) {
        return Err(Held::new(HeldWhy::Folder, "reportsFolder"));
    }
    Ok(())
}

fn climbs(path: &str) -> bool {
    path.split(['/', '\\']).any(|part| part.trim() == "..")
}

/// A scratch folder is granted to the agents (`--add-dir`): a shared one is dummyPlane's own (`{tmp}`), or none.
pub fn scratch_is_ours(path: &str) -> bool {
    path.is_empty()
        || path
            .strip_prefix("{tmp}")
            .is_some_and(|rest| (rest.is_empty() || rest.starts_with(['/', '\\'])) && !climbs(rest))
}

/// A path from the repository's root that stays in it.
fn stays_inside(path: &str) -> bool {
    !path.starts_with(['/', '\\']) && !path.contains(':') && !climbs(path)
}

fn check_plugin(plugin: &PluginFile) -> Result<(), Held> {
    if !plugins::is_id(&plugin.plugin) {
        return Err(wrong("plugin"));
    }
    if !plugins::is_shared_source(&plugin.marketplace) {
        return Err(wrong("marketplace"));
    }
    name(&plugin.release, "release")?;
    line(&plugin.description, "description")
}
