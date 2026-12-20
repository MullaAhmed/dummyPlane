//! One of the user's own presets, fleet types or plugins, made into the file others read: what must stay here is left
//! out or refused, and said.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::file::{
    self, Content, FleetFile, PhaseFile, PluginFile, PresetFile, RoleFile, ServerFile, VERSION,
};
use super::fingerprint::What;
use super::parts::{self, At};
use super::{HeldWhy, ItemRef, Kind, secrets, shared_id};

/// One of the user's own, as the interface holds it.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Own {
    pub kind: Kind,
    pub key: String,
    /// An `AgentPreset`, a `FleetType`, or a plugin's `{ plugin, marketplace, release, description }`.
    pub content: Value,
    /// For a fleet type: the key each local preset is shared under, by its id.
    #[serde(default)]
    pub presets: BTreeMap<String, String>,
}

/// What is wrong, or worth saying, about one place of an item.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum NoteWhat {
    /// Left out: an environment value.
    Value,
    /// Refused: it looks like a key, a token or a password.
    Secret,
    /// Refused: a file that holds secrets by its name.
    SecretFile,
    /// Refused: a fleet type's scratch folder outside `{tmp}`.
    Folder,
    /// Refused: a role's preset that is not in the Library.
    PresetNotShared,
    /// Refused: the file would not read back; `place` says which field.
    Format,
    /// Refused: an item of the Library that is not there, or cannot be checked; `place` is its path.
    Unread,
    /// Warned: a path of this PC.
    LocalPath,
    /// Needed by whoever uses it, and not in the project.
    Outside,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Note {
    pub what: NoteWhat,
    pub item: ItemRef,
    /// Where: "instructions", "server github, GITHUB_TOKEN", "server github, argument 3". Never the secret itself.
    pub place: String,
}

/// What sharing or exporting items would write, said before it does.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Notes {
    pub left_out: Vec<Note>,
    /// Anything here: nothing is written.
    pub refused: Vec<Note>,
    pub warned: Vec<Note>,
    pub needs: Vec<Note>,
}

impl Notes {
    pub fn extend(&mut self, other: Notes) {
        self.left_out.extend(other.left_out);
        self.refused.extend(other.refused);
        self.warned.extend(other.warned);
        self.needs.extend(other.needs);
    }
}

/// The file one of the user's own would be, and what is said about it. No content when it cannot be made.
pub fn prepare(own: &Own) -> (Option<Content>, Notes) {
    let item = ItemRef::new(own.kind, &own.key);
    let mut notes = Notes::default();
    let refuse = |notes: &mut Notes, what, place: &str| {
        notes.refused.push(Note {
            what,
            item: item.clone(),
            place: place.to_string(),
        });
    };
    if !crate::skills::is_valid_name(&own.key) {
        refuse(&mut notes, NoteWhat::Format, "key");
        return (None, notes);
    }
    let made = match own.kind {
        Kind::Preset => preset_of(&own.content, &item, &mut notes).map(Content::Preset),
        Kind::Fleet => fleet_of(own, &item, &mut notes).map(Content::Fleet),
        Kind::Plugin => plugin_of(&own.content).map(Content::Plugin),
        // A skill is a folder of the project already.
        Kind::Skill => Err("format".to_string()),
    };
    let content = match made {
        Ok(content) => content,
        Err(field) => {
            refuse(&mut notes, NoteWhat::Format, &field);
            return (None, notes);
        }
    };
    notes.extend(review(&item, &content));
    // What is written must read back: the same checks as for a file somebody else wrote. A folder is said once.
    if let Err(held) = file::read(own.kind, content.text().as_bytes()) {
        let what = match held.why {
            HeldWhy::Folder => NoteWhat::Folder,
            _ => NoteWhat::Format,
        };
        refuse(&mut notes, what, &held.subject);
    }
    (Some(content), notes)
}

fn text(value: &Value, key: &str) -> String {
    value
        .get(key)
        .and_then(Value::as_str)
        .unwrap_or_default()
        .trim()
        .to_string()
}

fn optional(value: &Value, key: &str) -> Option<String> {
    Some(text(value, key)).filter(|text| !text.is_empty())
}

fn texts(value: &Value, key: &str) -> Vec<String> {
    value
        .get(key)
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .map(String::from)
        .collect()
}

fn list<'a>(value: &'a Value, key: &str) -> impl Iterator<Item = &'a Value> {
    value
        .get(key)
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
}

fn count(value: &Value, key: &str) -> Result<Option<u32>, String> {
    match value.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(count) => count
            .as_u64()
            .and_then(|count| u32::try_from(count).ok())
            .map(Some)
            .ok_or_else(|| key.to_string()),
    }
}

fn preset_of(own: &Value, item: &ItemRef, notes: &mut Notes) -> Result<PresetFile, String> {
    let mut servers = Vec::new();
    for server in list(own, "carriedMcpServers") {
        let name = text(server, "name");
        let mut env = BTreeMap::new();
        for (variable, value) in server
            .get("env")
            .and_then(Value::as_object)
            .into_iter()
            .flatten()
        {
            // One still to fill, in a shared preset copied here, is one to fill there too.
            let value = value.as_str().unwrap_or_default();
            let travels = secrets::env_value_travels(value);
            if !travels {
                notes.left_out.push(Note {
                    what: NoteWhat::Value,
                    item: item.clone(),
                    place: format!("server {name}, {variable}"),
                });
            }
            env.insert(variable.clone(), travels.then(|| value.to_string()));
        }
        servers.push(ServerFile {
            command: text(server, "command"),
            args: texts(server, "args"),
            name,
            env,
        });
    }
    Ok(PresetFile {
        format: file::format_of(Kind::Preset).into(),
        version: VERSION,
        name: text(own, "name"),
        description: text(own, "description"),
        agent: text(own, "agent"),
        model: optional(own, "model"),
        effort: optional(own, "effort"),
        permission: optional(own, "permission"),
        skills: texts(own, "skills"),
        plugins: texts(own, "plugins"),
        mcp_servers: texts(own, "mcpServers"),
        subagents: texts(own, "subagents"),
        carried_mcp_servers: servers,
        instructions: own
            .get("instructions")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string(),
    })
}

fn fleet_of(own: &Own, item: &ItemRef, notes: &mut Notes) -> Result<FleetFile, String> {
    let content = &own.content;
    let shared = shared_id(Kind::Preset, "");
    let mut roles = Vec::new();
    for role in list(content, "roles") {
        let name = text(role, "name");
        let preset = optional(role, "presetId").and_then(|id| {
            let key = own
                .presets
                .get(&id)
                .cloned()
                .or_else(|| id.strip_prefix(&shared).map(String::from));
            if key.is_none() {
                notes.refused.push(Note {
                    what: NoteWhat::PresetNotShared,
                    item: item.clone(),
                    place: format!("role {name}"),
                });
            }
            key
        });
        let level = match optional(role, "level") {
            None => None,
            Some(level) => Some(
                file::level_out(&level)
                    .ok_or_else(|| "roles".to_string())?
                    .to_string(),
            ),
        };
        roles.push(RoleFile {
            name,
            description: text(role, "description"),
            preset,
            level,
            max_at_once: count(role, "maxAtOnce")?,
            isolation: text(role, "isolation"),
        });
    }
    let switches = content.get("switches").unwrap_or(&Value::Null);
    Ok(FleetFile {
        format: file::format_of(Kind::Fleet).into(),
        version: VERSION,
        name: text(content, "name"),
        description: text(content, "description"),
        playbook: content
            .get("playbook")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string(),
        roles,
        phases: list(content, "phases")
            .map(|phase| PhaseFile {
                title: text(phase, "title"),
                goal: text(phase, "goal"),
                roles: texts(phase, "roles"),
                gate: text(phase, "gate"),
            })
            .collect(),
        budgets: text(switches, "budgets"),
        plan_approval: text(switches, "planApproval"),
        max_active: count(content, "maxActive")?,
        reports_folder: text(content, "reportsFolder"),
        scratch_folder: text(content, "scratchFolder"),
    })
}

fn plugin_of(own: &Value) -> Result<PluginFile, String> {
    Ok(PluginFile {
        format: file::format_of(Kind::Plugin).into(),
        version: VERSION,
        plugin: text(own, "plugin"),
        marketplace: text(own, "marketplace"),
        release: text(own, "release"),
        description: text(own, "description"),
    })
}

/// What a preset may name that is not in the project.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum NeedKind {
    Skill,
    Subagent,
    Plugin,
    McpServer,
}

impl NeedKind {
    fn word(self) -> &'static str {
        match self {
            NeedKind::Skill => "skill",
            NeedKind::Subagent => "subagent",
            NeedKind::Plugin => "plugin",
            NeedKind::McpServer => "server",
        }
    }
}

/// Something whoever uses a preset must have on their PC.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Need {
    pub kind: NeedKind,
    pub name: String,
    /// Whether this PC has it; none when that is not known (another CLI than Claude Code).
    pub here: Option<bool>,
}

/// `outside`, as what is said of `item` before it is shared or exported.
pub fn needs_of(item: &ItemRef, content: &Content, at: &At) -> Vec<Note> {
    outside(content, at)
        .into_iter()
        .map(|need| Note {
            what: NoteWhat::Outside,
            item: item.clone(),
            place: format!("{} {}", need.kind.word(), need.name),
        })
        .collect()
}

/// What a preset names that is nowhere in the project.
pub fn outside(content: &Content, at: &At) -> Vec<Need> {
    let Content::Preset(preset) = content else {
        return Vec::new();
    };
    // What its names lead to in the project; held, it says so itself.
    let found = parts::of_preset(preset, at).unwrap_or_default();
    let here = |whats: &[What], name: &str| {
        found
            .iter()
            .any(|part| whats.contains(&part.what) && part.name == name)
    };
    let mut needs = Vec::new();
    let mut need = |kind: NeedKind, name: &str| {
        needs.push(Need {
            kind,
            name: name.to_string(),
            here: None,
        });
    };
    for name in &preset.skills {
        let own = name.strip_prefix("dummyplane:");
        let there = match own {
            Some(key) => parts::find(Kind::Skill, key, at).is_some(),
            None => here(&[What::Skill, What::Command], name),
        };
        if !there {
            need(NeedKind::Skill, name);
        }
    }
    for name in &preset.subagents {
        if !here(&[What::Subagent], name) {
            need(NeedKind::Subagent, name);
        }
    }
    // An installed plugin is in no repository: only one kept in the project's skills folder comes with it.
    for id in &preset.plugins {
        if !found
            .iter()
            .any(|part| part.what == What::Plugin && part.name == *id && part.path.is_some())
        {
            need(NeedKind::Plugin, id);
        }
    }
    for name in &preset.mcp_servers {
        if !here(&[What::Server], name) {
            need(NeedKind::McpServer, name);
        }
    }
    needs
}

/// What an item's file holds that must not travel, and what is worth saying of it.
pub fn review(item: &ItemRef, content: &Content) -> Notes {
    let mut places: Vec<(String, &str)> = vec![
        ("name".into(), content.name()),
        ("description".into(), content.description()),
    ];
    let mut notes = Notes::default();
    let note = |what, place: String| Note {
        what,
        item: item.clone(),
        place,
    };
    match content {
        Content::Preset(preset) => {
            places.push(("instructions".into(), &preset.instructions));
            for server in &preset.carried_mcp_servers {
                places.push((format!("server {}, command", server.name), &server.command));
                for (variable, value) in &server.env {
                    let place = format!("server {}, {variable}", server.name);
                    // Only a file written by hand has one here: `prepare` leaves them out.
                    match value {
                        Some(value) if !secrets::env_value_travels(value) => {
                            notes.refused.push(note(NoteWhat::Secret, place));
                        }
                        _ => {}
                    }
                }
                let secret = secrets::in_args(&server.args);
                for (at, arg) in server.args.iter().enumerate() {
                    let place = format!("server {}, argument {}", server.name, at + 1);
                    if secret.contains(&(at + 1)) {
                        notes.refused.push(note(NoteWhat::Secret, place));
                    } else if secrets::names_a_local_path(arg) {
                        notes.warned.push(note(NoteWhat::LocalPath, place));
                    }
                }
            }
        }
        Content::Fleet(fleet) => {
            places.push(("playbook".into(), &fleet.playbook));
            for role in &fleet.roles {
                places.push((format!("role {}", role.name), &role.description));
            }
            for phase in &fleet.phases {
                places.push((format!("phase {}", phase.title), &phase.goal));
                places.push((format!("phase {}, question", phase.title), &phase.gate));
            }
        }
        Content::Plugin(_) => {}
    }
    let mut refused = Vec::new();
    for (place, text) in places {
        if secrets::in_text(text) {
            refused.push(note(NoteWhat::Secret, place));
        } else if secrets::names_a_local_path(text) {
            notes.warned.push(note(NoteWhat::LocalPath, place));
        }
    }
    refused.append(&mut notes.refused);
    notes.refused = refused;
    notes
}
