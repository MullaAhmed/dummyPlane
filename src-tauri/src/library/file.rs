//! The files a shared preset, fleet type or plugin is kept in. Read strictly: a field this version does not know, a
//! value it would not use, or a folder it would not open holds the item, so that nothing in a file goes unshown.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::{Held, Kind};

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
        todo!()
    }

    /// As the interface reads one of the user's own (`AgentPreset`, `FleetType`), under its shared id. A value its author
    /// left out reads `values`' (by server, then variable), else "". A plugin reads as its file.
    pub fn as_own(&self, _key: &str, _values: &BTreeMap<(String, String), String>) -> Value {
        todo!()
    }

    /// The values its author left out, by server, then variable.
    pub fn values_left_out(&self) -> Vec<(String, String)> {
        todo!()
    }
}

/// What the bytes of `<key>.json` hold, every field checked.
pub fn read(_kind: Kind, _bytes: &[u8]) -> Result<Content, Held> {
    todo!()
}
