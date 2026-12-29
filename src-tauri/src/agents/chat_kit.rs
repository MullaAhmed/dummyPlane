//! What a chat of the engine is launched with: a kit, the files a provider instance's launch arguments name
//! (`--settings`, `--append-system-prompt-file`, `--plugin-dir`). Chats with the same choices share a kit.
//!
//! Every kit's settings go through `settings`: the delete guard and the judge of the engine's own tools, their
//! denials, and the refusal of Claude's built-in sub-agents. What a kit adds can only add to that. The guard's address
//! changes at each start of the app, and a hook that cannot be reached lets the call run: so before the engine starts
//! every kit loses its settings file (`stale`) and the engine forgets its instances (`forget_instances`), and a kit is
//! written again when a chat of it is opened (`rewrite`). Claude runs a chat whose settings file is empty or cut short,
//! with no hook and no denial: a file is written whole or not at all (`put`), and one that cannot be written stays
//! only while it holds this run's address (`settle`). A missing file stops the chat. What a chat's agent is told is
//! fixed at its first start: the engine resumes a thread with it.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};

use super::browser_guard;
use super::claude_settings::{self, HookLimits};
use super::delete_guard::{self, guard_matcher, own};
use super::engine_tools;
use super::extensions::{self, ExtensionChoice, Places};
use super::extras::{self, ClaudeExtras, Pick};
use super::full_auto;
use super::guard_addon;
use super::hooks_server::{ASKED_TOOLS, CHAT_HEADER, manager_hook_url};
use super::mode_gate;
use super::model_proxy::ChatWay;
use super::presets::{self, Locate, MissingKind, PresetLaunch};
use crate::library::hold::{ClaudeHold, Hold};
use crate::pty::shell::{NO_PUSH_ENV, Role, usable_add_dir};
use crate::skills::PLUGIN_NAME;

/// What the engine sets in the environment of each chat's Claude: the chat's id.
pub const CHAT_VARIABLE: &str = "T3CODE_THREAD_ID";
const PREFIX: &str = "dp-";
const SPEC_FILE: &str = "kit.json";
const SETTINGS_FILE: &str = "settings.json";
const PROMPT_FILE: &str = "prompt.md";
const PLUGIN_FOLDER: &str = "skills";
const MCP_FILE: &str = "mcp.json";
/// dummyPlane's own server, as settings and MCP files name it.
const OWN_SERVER: &str = "dummyplane";
/// The engine hands claude the content of the settings file on its command line, which Windows holds to 32,767
/// characters: past it the chat does not start (seen at 60,000; 23,900 starts). Refused here in words, with room left
/// for the engine's own arguments.
const SETTINGS_LIMIT: usize = 24_000;
/// What a kit may set besides denials: nothing else of what it brings is kept.
const ADDABLE: [&str; 4] = [
    "skillOverrides",
    "enabledPlugins",
    "disabledMcpjsonServers",
    "outputStyle",
];

/// What a chat's person or spawner chose for it, as a terminal's launch takes it (`ClaudeLaunch`).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Choices {
    /// The chat's folder, which the names chosen are looked up in, and the profile's folder.
    pub cwd: PathBuf,
    pub config_dir: Option<PathBuf>,
    pub extensions: Option<ExtensionChoice>,
    pub extras: Option<Pick>,
    pub preset: Option<PresetLaunch>,
    pub output_style: Option<String>,
    /// What the person said to start without, `kind:name`. Left out when empty, so that the kits named before it
    /// existed keep their names.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub skip: Vec<String>,
}

impl Choices {
    /// Nothing chosen: the chat takes the project's kit. Another account than the default is a choice.
    pub fn is_none(&self) -> bool {
        self.config_dir.is_none()
            && self.extensions.is_none()
            && self.extras.as_ref().is_none_or(Pick::is_empty)
            && self.preset.is_none()
            && self.output_style.is_none()
    }
}

/// What choices add to a kit.
#[derive(Debug, Default, PartialEq)]
pub struct Added {
    /// Denials and switches of its settings file (`settings` keeps nothing else).
    pub settings: Option<Value>,
    /// The only MCP servers of this PC its chats take, besides the engine's (`--strict-mcp-config`).
    pub servers: Option<Map<String, Value>>,
    /// An answer style's rules, told last.
    pub rules: Option<String>,
}

/// One thing a chat was given that is not there to give.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Item {
    /// `skill`, `plugin`, `mcpServer` or `subagent`.
    pub kind: &'static str,
    pub name: String,
}

/// Why a chat's choices cannot be applied: what is missing, or another reason in words.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct Refused {
    pub missing: Vec<Item>,
    pub why: Option<String>,
}

impl Refused {
    fn because(why: impl Into<String>) -> Self {
        Self {
            why: Some(why.into()),
            ..Self::default()
        }
    }
}

/// The names of a spawner's pick that this folder and profile do not have, or may not turn on.
fn not_installed(pick: &Pick, places: &Places) -> Vec<Item> {
    let installed = extras::claude_installed(places);
    [
        ("skill", &pick.skills, &installed.skills),
        ("mcpServer", &pick.mcp_servers, &installed.mcp_servers),
        ("plugin", &pick.plugins, &installed.plugins),
    ]
    .into_iter()
    .flat_map(|(kind, names, listed)| {
        names.iter().flatten().filter_map(move |name| {
            let there = listed
                .iter()
                .any(|item| item.locked.is_none() && item.name == *name);
            (!there && !name.eq_ignore_ascii_case(OWN_SERVER)).then(|| Item {
                kind,
                name: name.clone(),
            })
        })
    })
    .collect()
}

/// `choices` applied as `commands::agents::hooks_for` applies a terminal's: the preset's sets, the person's switches,
/// the spawner's pick, the output style. Refused when something chosen is missing and the person has not said to start
/// without it: a chat does not start with less than it was given unasked.
pub fn applied(choices: &Choices, hold: &ClaudeHold, locate: Locate) -> Result<Added, Refused> {
    let places = Places::of(&choices.cwd, choices.config_dir.as_deref())
        .ok_or_else(|| Refused::because("no Claude config folder"))?;
    // What waits for the user in the project is nobody's to choose.
    let places = Places {
        hold: hold.clone(),
        ..places
    };
    let pick = choices.extras.as_ref().filter(|pick| !pick.is_empty());
    let own = choices.extensions.as_ref();
    let preset = choices
        .preset
        .as_ref()
        .map(|preset| presets::for_claude(preset, pick, own, &places, locate))
        .transpose()
        .map_err(Refused::because)?;
    let mut missing = pick.map_or_else(Vec::new, |pick| not_installed(pick, &places));
    for one in preset.iter().flat_map(|applied| &applied.missing) {
        let kind = match one.kind {
            MissingKind::Skill => "skill",
            MissingKind::Plugin => "plugin",
            MissingKind::McpServer => "mcpServer",
            MissingKind::Subagent => "subagent",
        };
        let item = Item {
            kind,
            name: one.name.clone(),
        };
        if !missing.contains(&item) {
            missing.push(item);
        }
    }
    missing.retain(|item| {
        !choices
            .skip
            .contains(&format!("{}:{}", item.kind, item.name))
    });
    if !missing.is_empty() {
        return Err(Refused { missing, why: None });
    }
    let choice = preset.as_ref().map(|applied| &applied.choice).or(own);
    let mut patch = choice.and_then(|choice| extensions::settings_patch(choice, &places));
    let picked = match (preset.as_ref(), pick) {
        (Some(preset), _) => ClaudeExtras {
            settings: preset.settings.clone(),
            servers: Some(preset.servers.clone()),
            chrome: preset.chrome,
        },
        (None, Some(pick)) => {
            extras::for_claude(pick, choice, &places).map_err(Refused::because)?
        }
        (None, None) => ClaudeExtras::default(),
    };
    if let Some(more) = &picked.settings {
        match patch.as_mut() {
            Some(patch) => extensions::apply(patch, more),
            None => patch = Some(more.clone()),
        }
    }
    let style = extensions::applied_style(Some(&places), choices.output_style.as_deref());
    Ok(Added {
        settings: claude_settings::with_output_style(patch, style.named.as_deref()),
        servers: picked.servers,
        rules: style.rules,
    })
}

/// What a kit's files hold besides the guard.
#[derive(Debug, Default)]
pub struct Composed {
    pub prompt: String,
    pub added: Option<Value>,
    pub servers: Option<Map<String, Value>>,
    /// What its chats go without, as the user has not approved it (`library::hold`).
    pub hold: Hold,
    /// What the user's and the project's files limit their hooks to.
    pub limits: HookLimits,
    /// The version of the Claude its chats start; none when it could not be read.
    pub claude: Option<claude_settings::Version>,
    /// The folder of the app's own add-on written for the kit (`guard_addon`).
    pub addon: Option<PathBuf>,
    /// The mark that add-on leaves; one that is never made, for a Claude too old for any.
    pub mark: Option<PathBuf>,
    /// The project's add-ons whose code that one leaves out, by name.
    pub left_out: Vec<String>,
    /// What the Decider reads without being asked (`claude_settings::read_rules`); none for every other role.
    pub reads: Option<claude_settings::Reads>,
    /// How its chats reach models, while the person's proxy is on (`model_proxy`).
    pub proxy: Option<ChatWay>,
}

/// A chat's folder where something waits for the user: what it goes without is that folder's, so no other chat takes its kit.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct HeldIn {
    pub folder: PathBuf,
    /// None of the project's own files is loaded: launch arguments say so.
    pub alone: bool,
    /// What is off and what goes on (`Hold::digest`). A running Claude keeps the settings it started with, so that a chat where
    /// this changed goes to another kit, with a Claude that has what its report says. None of older records.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub what: String,
}

impl HeldIn {
    /// Where Claude Code may load of a folder added to the chat, the kit is its folder's own, whatever lies there now: what is
    /// turned off of that is written into the kit the chat has (`Hold::ours`).
    pub fn of(hold: &Hold, folder: &Path) -> Option<HeldIn> {
        let ours = hold.ours.as_deref().unwrap_or(hold);
        (!ours.is_free() || hold.from_added).then(|| HeldIn {
            folder: folder.to_path_buf(),
            alone: alone(ours),
            what: ours.digest(),
        })
    }
}

fn alone(hold: &Hold) -> bool {
    hold.claude().is_some_and(|hold| hold.carried.is_some())
}

/// What a kit's chats are, as a terminal's `Role` and its Decider say.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum KitRole {
    /// An agent: the person's, a spawner's or a mission's team member.
    #[default]
    Agent,
    /// A mission's Manager: it runs the board's cards with the team, on the fleet's rails.
    Manager,
    /// A Fleet's own session: it plans, reads the repository and edits nothing.
    Fleet,
    /// The Decider of autonomous mode: it reads, answers through its tools, writes nothing and is asked nothing.
    Decider,
}

impl KitRole {
    /// The terminal role whose instructions and rails it takes.
    pub fn role(self) -> Role {
        match self {
            KitRole::Agent | KitRole::Decider => Role::Agent,
            KitRole::Manager => Role::Manager,
            KitRole::Fleet => Role::Fleet,
        }
    }

    /// It reads the repository and runs nothing in it: every role but an agent's.
    pub fn reads_only(self) -> bool {
        self != KitRole::Agent
    }

    /// It keeps its own setup, as in a terminal: no person's or spawner's choices.
    pub fn own_setup(self) -> bool {
        self != KitRole::Agent
    }

    /// It follows the project's skills: an agent and a Fleet.
    pub fn takes_skills(self) -> bool {
        matches!(self, KitRole::Agent | KitRole::Fleet)
    }
}

/// The choices that make a kit, and name it. The instructions and the memory are not among them: they are rewritten
/// in place. Its record is the shape kits had before roles (`Wire`): a kit's name is on its chats' threads, so the
/// shapes of before keep their names.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(from = "Wire", into = "Wire")]
pub struct KitSpec {
    pub role: KitRole,
    /// The project whose memory and skills its chats read; none outside any project.
    pub project: Option<PathBuf>,
    pub choices: Option<Choices>,
    pub held: Option<HeldIn>,
    /// Folders its chats work in besides their own, given by its settings: the project's scratch folder, a mission's.
    pub add_dirs: Vec<PathBuf>,
    /// A night's rule: nothing reaches the remote (`claude_settings::MISSION_DENIES`, `shell::NO_PUSH_ENV`).
    pub no_push: bool,
    /// A typed fleet's block, told a Fleet's session and its mission's Manager after their role
    /// (`prompts::with_fleet_type`). Words, but each type's own: it names the kit.
    pub fleet_type: Option<String>,
    /// Its chats call models through the person's proxy. It names the kit: a running Claude keeps the address it started
    /// with, so that a chat takes the proxy up, or leaves it, by going to another.
    pub proxied: bool,
}

/// A kit's record. `manager` and the fields before it are the shape of the first kits, in their order; what came after
/// is left out at its default, so that a kit of before is named as it was.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Wire {
    manager: bool,
    project: Option<PathBuf>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    choices: Option<Choices>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    held: Option<HeldIn>,
    /// A role the first kits did not have: a Fleet's or the Decider's.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    role: Option<KitRole>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    add_dirs: Vec<PathBuf>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    no_push: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    fleet_type: Option<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    proxied: bool,
}

impl From<Wire> for KitSpec {
    fn from(wire: Wire) -> Self {
        let role = match (wire.manager, wire.role) {
            (true, _) => KitRole::Manager,
            (false, Some(KitRole::Manager) | None) => KitRole::Agent,
            (false, Some(role)) => role,
        };
        KitSpec {
            role,
            project: wire.project,
            choices: wire.choices,
            held: wire.held,
            add_dirs: wire.add_dirs,
            no_push: wire.no_push,
            fleet_type: wire.fleet_type,
            proxied: wire.proxied,
        }
    }
}

impl From<KitSpec> for Wire {
    fn from(spec: KitSpec) -> Self {
        Wire {
            manager: spec.role == KitRole::Manager,
            project: spec.project,
            choices: spec.choices,
            held: spec.held,
            role: matches!(spec.role, KitRole::Fleet | KitRole::Decider).then_some(spec.role),
            add_dirs: spec.add_dirs,
            no_push: spec.no_push,
            fleet_type: spec.fleet_type,
            proxied: spec.proxied,
        }
    }
}

/// A written kit, for the interface to register: forward slashes, as the engine reads a line of launch arguments.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KitFiles {
    pub instance_id: String,
    pub settings: String,
    pub prompt: String,
    pub plugins: String,
    /// With a choice of MCP servers: the file that holds them, read alone.
    pub mcp: Option<String>,
    /// The chat's folder, when nothing of the project's is loaded there but its `CLAUDE.md` and rules.
    pub alone_in: Option<String>,
    /// What its chats go without, for their reports (`library::hold`).
    pub without: Option<String>,
    /// The app's own add-on (`guard_addon`), loaded before the project's skills.
    pub guard: Option<String>,
    /// One of them may refuse a call.
    pub without_refuses: bool,
    /// The app could not read its own approvals.
    pub without_fault: bool,
    /// git did not say which subfolders have skills (`Hold::unsearched`): said with or without a line.
    pub unsearched: bool,
    /// What may refuse a call, is off, and the user neither approved nor started without: to ask about before a turn.
    pub undecided: Vec<String>,
    /// The Claude folder of another account than the default: the instance's `homePath` (`CLAUDE_CONFIG_DIR`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub home: Option<String>,
}

impl KitSpec {
    pub fn id(&self) -> String {
        // A preset's instructions are words, not a choice: they are rewritten in place.
        let mut named = self.clone();
        if let Some(preset) = named.choices.as_mut().and_then(|c| c.preset.as_mut()) {
            preset.instructions.clear();
        }
        let choices = serde_json::to_vec(&named).unwrap_or_default();
        let hex: String = Sha256::digest(choices)
            .iter()
            .take(8)
            .map(|byte| format!("{byte:02x}"))
            .collect();
        format!("{PREFIX}{hex}")
    }
}

/// What a kit's chats go without: what waits for the user, and the code of a project's add-ons.
fn without_line(composed: &Composed) -> Option<String> {
    let addons = (!composed.left_out.is_empty()).then(|| {
        format!(
            "the code of the project's add-on {}, which could answer in place of the delete question",
            composed.left_out.join(", ")
        )
    });
    let said: Vec<String> = [composed.hold.line(), addons]
        .into_iter()
        .flatten()
        .collect();
    (!said.is_empty()).then(|| said.join("; "))
}

/// What the Decider is refused besides a Fleet's: what a terminal's Decider would be asked, and is refused unasked there
/// (`--permission-mode dontAsk`), and the question it would put to the person, whom it answers for.
const DECIDER_DENIED: [&str; 3] = ["WebFetch", "WebSearch", "AskUserQuestion"];

/// The settings a chat of `role` starts with. `added`: a kit's own, of which only denials and switches are taken.
pub fn settings(guard_url: &str, role: KitRole, added: Option<&Value>) -> Value {
    let url = if role == KitRole::Manager {
        manager_hook_url(guard_url)
    } else {
        guard_url.to_string()
    };
    let heard = |seconds: u8| {
        json!({
            "type": "http",
            "url": url,
            "timeout": seconds,
            "headers": { CHAT_HEADER: format!("${CHAT_VARIABLE}") },
            "allowedEnvVars": [CHAT_VARIABLE],
        })
    };
    // In auto the hook is all that asks, and a call whose hook is late runs: a loaded PC is waited for. A server that is
    // gone still answers at once.
    let hook = heard(10);
    let mut deny = engine_tools::denied();
    deny.extend(own::deny_rules(own::folders()));
    // A Manager, a Fleet and the Decider do not code, nor run commands in the person's folder, as in a terminal.
    if role.reads_only() {
        deny.extend(claude_settings::READ_ONLY_DENIED.map(String::from));
    }
    if role == KitRole::Decider {
        deny.extend(DECIDER_DENIED.map(String::from));
    }
    let mut settings = Map::new();
    if let Some(added) = added {
        for key in ADDABLE {
            if let Some(value) = added.get(key) {
                settings.insert(key.into(), value.clone());
            }
        }
        let rules = added["permissions"]["deny"]
            .as_array()
            .into_iter()
            .flatten();
        for rule in rules.filter_map(Value::as_str) {
            if !deny.iter().any(|denied| denied == rule) {
                deny.push(rule.into());
            }
        }
    }
    // The variables that start a Claude without hooks are emptied over whatever a project or a kit sets them to.
    for mode in claude_settings::HOOKLESS_MODES {
        settings.entry("env").or_insert_with(|| json!({}))[mode] = json!("");
    }
    // A project's own settings, which an agent can write, would otherwise switch every hook off. It also brings back
    // the hooks the user had turned off that way.
    settings.insert("disableAllHooks".into(), json!(false));
    settings.insert(
        "allowedHttpHookUrls".into(),
        claude_settings::hook_addresses(guard_url),
    );
    settings.insert(
        "permissions".into(),
        json!({ "allow": ["mcp__dummyplane"], "deny": deny }),
    );
    // The browser's calls are heard after they ran as well (`browser_guard`). After every call that ran, the hook hands
    // the chat what other agents left for it (`mailbox`): it reads them at its next step, its work not stopped.
    let browser = json!({ "matcher": browser_guard::MATCHER, "hooks": [heard(2)] });
    let after = json!({ "matcher": "*", "hooks": [heard(2)] });
    settings.insert(
        "hooks".into(),
        json!({
            "PreToolUse": [
                { "matcher": ASKED_TOOLS.join("|"), "hooks": [hook] },
                { "matcher": guard_matcher(), "hooks": [hook] },
                { "matcher": mode_gate::MATCHER, "hooks": [hook] },
                { "matcher": engine_tools::MATCHER, "hooks": [hook] },
                { "matcher": browser_guard::NATIVE_MATCHER, "hooks": [hook] },
                { "matcher": full_auto::QUESTION_TOOL, "hooks": [hook] },
            ],
            // Only names the session's transcript, before its first call (`heard_calls`): it asks and answers nothing.
            "UserPromptSubmit": [{ "hooks": [heard(2)] }],
            "PostToolUse": [after],
            "PostToolUseFailure": [browser],
        }),
    );
    let mut settings = Value::Object(settings);
    // A call that cannot be asked about is refused, not run. `hold_to` takes this back for a Claude too old for it.
    for entry in settings["hooks"]["PreToolUse"]
        .as_array_mut()
        .into_iter()
        .flatten()
    {
        // The agent's own question is heard for Full auto alone: a hook that fails leaves it as it was.
        if entry["matcher"] == full_auto::QUESTION_TOOL {
            continue;
        }
        for hook in entry["hooks"].as_array_mut().into_iter().flatten() {
            hook["onFailure"] = json!("block");
        }
    }
    settings
}

/// Adds to `settings` what kit `spec` holds besides its role: a night's no-push rules, in its rules and in git itself, and
/// what the Decider reads unasked.
pub fn with_rules_of(settings: &mut Value, spec: &KitSpec, reads: Option<&claude_settings::Reads>) {
    let mut add = |list: &str, rules: &mut dyn Iterator<Item = String>| {
        let held = settings["permissions"][list].as_array_mut();
        let Some(held) = held else { return };
        for rule in rules {
            if !held.iter().any(|there| there == rule.as_str()) {
                held.push(json!(rule));
            }
        }
    };
    if spec.no_push {
        add(
            "deny",
            &mut claude_settings::MISSION_DENIES
                .iter()
                .map(|rule| (*rule).to_string()),
        );
    }
    if let Some(reads) = reads.filter(|_| spec.role == KitRole::Decider) {
        add("allow", &mut reads.allow.iter().cloned());
        add("deny", &mut reads.deny.iter().cloned());
    }
    if spec.no_push {
        for (name, value) in NO_PUSH_ENV {
            settings["env"][name] = json!(value);
        }
    }
}

/// What of a kit's guard depends on the Claude its chats start (`claude_settings`): one too old to block is not told
/// to, and one that knows the event hears the commands a skill runs as it loads. A version not read blocks, and is
/// told of no event it may not know.
pub fn hold_to(settings: &mut Value, claude: Option<claude_settings::Version>) {
    if claude.is_some_and(|version| version < claude_settings::BLOCKS) {
        for entry in settings["hooks"]["PreToolUse"]
            .as_array_mut()
            .into_iter()
            .flatten()
        {
            for hook in entry["hooks"].as_array_mut().into_iter().flatten() {
                hook.as_object_mut().map(|hook| hook.remove("onFailure"));
            }
        }
    }
    if claude.is_some_and(|version| version >= claude_settings::HEARS_SKILL_COMMANDS) {
        // The guard's own hook: the same address, header and wait.
        let hook = settings["hooks"]["PreToolUse"][1]["hooks"][0].clone();
        settings["hooks"]["PreSkillShellCommand"] = json!([{ "hooks": [hook] }]);
    }
}

/// Has each hook that judges a call say which mark the kit's add-on leaves (`delete_guard::addon_missing`).
fn name_mark(settings: &mut Value, mark: &Path) {
    for event in ["PreToolUse", "PreSkillShellCommand"] {
        for entry in settings["hooks"][event]
            .as_array_mut()
            .into_iter()
            .flatten()
        {
            for hook in entry["hooks"].as_array_mut().into_iter().flatten() {
                if let Some(url) = hook["url"].as_str() {
                    hook["url"] = json!(delete_guard::with_mark(url, mark));
                }
            }
        }
    }
}

/// The engine's own variables: they say which chat a call of the guard comes from. A proxy goes on: the guard is heard with
/// one (tried on 2.1.353), and a chat may reach its model by it alone.
fn misdirects(variable: &str) -> bool {
    variable.to_ascii_uppercase().starts_with("T3CODE_")
}

/// A kit's settings with what its chats go without: what goes on of the project's own laid under them, which takes nothing
/// of theirs away, and what waits turned off.
fn without(settings: Value, hold: &ClaudeHold) -> Value {
    let mut hold = hold.clone();
    if let Some(Value::Object(variables)) = hold.carried.as_mut().and_then(|it| it.get_mut("env")) {
        variables.retain(|name, _| !misdirects(name));
    }
    claude_settings::held(settings, &hold)
}

fn slashes(path: &Path) -> String {
    path.display().to_string().replace('\\', "/")
}

/// Writes `file` whole or not at all: beside it, renamed over it, then read back. Unchanged, it is left alone: a chat
/// of the kit may be reading it.
pub(super) fn put(file: &Path, bytes: &[u8]) -> io::Result<()> {
    let holds = || fs::read(file).is_ok_and(|held| held == bytes);
    if holds() {
        return Ok(());
    }
    let beside = file.with_extension(format!("{}.partial", uuid::Uuid::new_v4()));
    let mut done = fs::write(&beside, bytes);
    if done.is_ok() {
        // Windows refuses a rename over a file another program reads that instant.
        for _ in 0..10 {
            done = fs::rename(&beside, file);
            if done.is_ok() {
                break;
            }
            std::thread::sleep(Duration::from_millis(30));
        }
    }
    if done.is_ok() && !holds() {
        done = Err(io::Error::other("it does not read back as written"));
    }
    if done.is_err() {
        let _ = fs::remove_file(&beside);
    }
    done
}

/// Whether the settings file there is whole and every one of its hooks asks at this run's address.
fn asks_here(file: &Path, guard_url: &str) -> bool {
    let manager = manager_hook_url(guard_url);
    fs::read(file)
        .ok()
        .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok())
        .is_some_and(|held| {
            // At this run's address, with or without what a kit adds to it.
            let here = |url: &str, ours: &str| {
                url.strip_prefix(ours)
                    .is_some_and(|rest| rest.is_empty() || rest.starts_with('&'))
            };
            let hooks = held["hooks"]["PreToolUse"].as_array();
            // Beside the project's own that go on.
            let mut ours = hooks
                .into_iter()
                .flatten()
                .map(|one| &one["hooks"][0])
                .filter(|one| one["headers"].get(CHAT_HEADER).is_some())
                .peekable();
            ours.peek().is_some()
                && ours.all(|one| {
                    let url = one["url"].as_str();
                    url.is_some_and(|url| here(url, guard_url) || here(url, &manager))
                })
        })
}

/// What follows a settings file that was not `written`: the one there stays only if it asks at this run's address,
/// else it goes, so that no chat starts with a guard it cannot reach. An error: none that can be used is left.
fn settle(file: &Path, guard_url: &str, written: io::Result<()>) -> io::Result<()> {
    let Err(err) = written else {
        return Ok(());
    };
    if asks_here(file, guard_url) {
        log::warn!("{} is not written again: {err}", file.display());
        return Ok(());
    }
    match fs::remove_file(file) {
        Err(stuck) if stuck.kind() != io::ErrorKind::NotFound => Err(stuck),
        _ => Err(err),
    }
}

/// A settings file, written so that no chat reads it half made (`put`, `settle`).
pub fn put_settings(file: &Path, settings: &Value, guard_url: &str) -> io::Result<()> {
    // A value Claude does not take would have it pass over the whole file, the guard with it.
    let mut settings = settings.clone();
    for place in claude_settings::keep_what_claude_takes(&mut settings) {
        log::warn!("a kit's settings: {place} left out, or Claude would pass over the file");
    }
    let written = serde_json::to_vec_pretty(&settings)
        .map_err(io::Error::from)
        .and_then(|bytes| put(file, &bytes));
    settle(file, guard_url, written)
}

/// What a chat is told, written as whole as its settings; the one there serves when it cannot be.
pub fn put_prompt(file: &Path, prompt: &str) -> io::Result<()> {
    put(file, prompt.as_bytes()).or_else(|err| if file.is_file() { Ok(()) } else { Err(err) })
}

/// The kit's plugin folder, there whether or not its project has skills: the launch arguments name it, and a change of
/// arguments has the engine close every chat of the instance.
pub fn plugin_folder(kits: &Path, spec: &KitSpec) -> PathBuf {
    kits.join(spec.id()).join(PLUGIN_FOLDER)
}

fn ensure_plugin(folder: &Path) -> io::Result<()> {
    own_folder(folder)?;
    let meta = folder.join(".claude-plugin");
    own_folder(&meta)?;
    let manifest = meta.join("plugin.json");
    if manifest.is_file() {
        return Ok(());
    }
    let named =
        json!({ "name": PLUGIN_NAME, "description": "This project's skills, kept by dummyPlane." });
    put(&manifest, named.to_string().as_bytes())
}

/// A settings file's length as a command line holds it, its quotes escaped.
fn on_a_command_line(settings: &Value) -> usize {
    let text = settings.to_string();
    text.len() + text.chars().filter(|c| matches!(c, '"' | '\\')).count()
}

/// Why a kit was not written, as the interface reads it: a refusal of its choices keeps its code.
pub fn failed(what: &str, why: impl std::fmt::Display) -> String {
    let why = why.to_string();
    if why.starts_with("engine-choices:") {
        why
    } else {
        format!("engine-failed: {what}: {why}")
    }
}

/// The files under `dir`, from it.
fn files_under(dir: &Path) -> io::Result<Vec<PathBuf>> {
    let mut found = Vec::new();
    let mut folders = vec![PathBuf::new()];
    while let Some(folder) = folders.pop() {
        for entry in fs::read_dir(dir.join(&folder))? {
            let entry = entry?;
            let file = folder.join(entry.file_name());
            if entry.file_type()?.is_dir() {
                folders.push(file);
            } else {
                found.push(file);
            }
        }
    }
    Ok(found)
}

/// The folders in `dir`; none when it is not there.
fn folders_in(dir: &Path) -> Vec<std::ffi::OsString> {
    let Ok(entries) = fs::read_dir(dir) else {
        return Vec::new();
    };
    entries
        .flatten()
        .filter(|entry| entry.path().is_dir())
        .map(|entry| entry.file_name())
        .collect()
}

// An agent can put a link among the kits' folders, leading to a folder of the person's: what the app writes and clears
// there would then be written and cleared in that folder. So a link found on the way is taken away, the link alone.

/// Takes away a link found at `path`, never what it leads to.
fn unlinked(path: &Path) -> io::Result<()> {
    if !fs::symlink_metadata(path).is_ok_and(|found| found.file_type().is_symlink()) {
        return Ok(());
    }
    log::warn!("a link in a chat's kit is taken away: {}", path.display());
    // A junction and a link to a folder go as folders, a link to a file as a file.
    fs::remove_dir(path).or_else(|_| fs::remove_file(path))
}

/// `path` as a folder of the app's own, made when it is not there.
fn own_folder(path: &Path) -> io::Result<()> {
    unlinked(path)?;
    fs::create_dir_all(path)
}

/// Takes away every link anywhere under `folder`.
fn unlinked_under(folder: &Path) -> io::Result<()> {
    for entry in fs::read_dir(folder)? {
        let entry = entry?;
        let kind = entry.file_type()?;
        if kind.is_symlink() {
            unlinked(&entry.path())?;
        } else if kind.is_dir() {
            unlinked_under(&entry.path())?;
        }
    }
    Ok(())
}

/// The folder in a kit where its project's skills are copied aside first.
pub const STAGING: &str = "staging";

/// Kit `spec`'s folder under `kits`, with no link on the way to it or to its staging folder.
pub fn own_kit(kits: &Path, spec: &KitSpec) -> io::Result<PathBuf> {
    own_folder(kits)?;
    let dir = kits.join(spec.id());
    own_folder(&dir)?;
    unlinked(&dir.join(STAGING))?;
    Ok(dir)
}

/// Writes under `to` what `from` holds that differs, each file whole (`put`).
fn put_tree(from: &Path, to: &Path) -> io::Result<()> {
    for file in files_under(from)? {
        let target = to.join(&file);
        if let Some(folder) = target.parent() {
            fs::create_dir_all(folder)?;
        }
        put(&target, &fs::read(from.join(&file))?)?;
    }
    Ok(())
}

/// Makes the kit's plugin folder `live` hold the skills `staged` does (`skills::session_plugin`), so that a chat at work
/// reads no half file and finds no skill half there: only what differs is written, a new skill comes in by one rename,
/// and one that is gone leaves by one.
pub fn sync_plugin(staged: Option<&Path>, live: &Path) -> io::Result<()> {
    ensure_plugin(live)?;
    let skills = live.join("skills");
    own_folder(&skills)?;
    unlinked_under(&skills)?;
    let from = staged.map(|staged| staged.join("skills"));
    let wanted = from.as_deref().map(folders_in).unwrap_or_default();
    for name in &wanted {
        let Some(source) = from.as_ref().map(|from| from.join(name)) else {
            continue;
        };
        let target = skills.join(name);
        if !target.is_dir() {
            let beside = live.join(format!(".new-{}", uuid::Uuid::new_v4()));
            put_tree(&source, &beside)?;
            fs::rename(&beside, &target)?;
            continue;
        }
        put_tree(&source, &target)?;
        let kept = files_under(&source)?;
        for file in files_under(&target)? {
            if !kept.contains(&file) {
                fs::remove_file(target.join(file))?;
            }
        }
    }
    for name in folders_in(&skills) {
        if wanted.contains(&name) {
            continue;
        }
        let gone = live.join(format!(".gone-{}", uuid::Uuid::new_v4()));
        // A chat that reads it this instant keeps it: it goes at the next opening.
        match fs::rename(skills.join(&name), &gone) {
            Ok(()) => fs::remove_dir_all(&gone)?,
            Err(err) => log::warn!("skill {} not removed yet: {err}", name.display()),
        }
    }
    Ok(())
}

/// Writes kit `spec` under `kits`, holding `composed`. The project's skills are copied into `plugin_folder` before
/// this.
pub fn write(
    kits: &Path,
    spec: &KitSpec,
    guard_url: &str,
    composed: &Composed,
) -> io::Result<KitFiles> {
    let id = spec.id();
    let dir = own_kit(kits, spec)?;
    let file = dir.join(SETTINGS_FILE);
    let mut made = settings(guard_url, spec.role, composed.added.as_ref());
    with_rules_of(&mut made, spec, composed.reads.as_ref());
    composed.limits.keep(&mut made, Some(CHAT_VARIABLE));
    hold_to(&mut made, composed.claude);
    if composed.addon.is_some() {
        let ours = format!("{}@inline", guard_addon::NAME);
        made["enabledPlugins"][ours.as_str()] = json!(true);
    }
    if let Some(mark) = &composed.mark {
        name_mark(&mut made, mark);
    }
    if let Some(proxy) = &composed.proxy {
        proxy.write(&mut made, &file)?;
    }
    // A folder the person or the system's temp cleanup removed is made again, as for a terminal. One that cannot be made is
    // left out, never a refusal. Not by `--add-dir`: Claude Code would load the skills agents write there
    // (`claude_settings::Grants::add_dirs`).
    let add_dirs: Vec<String> = (spec.add_dirs.iter())
        .map(|dir| slashes(dir))
        .filter(|dir| usable_add_dir(dir))
        .filter(|dir| {
            fs::create_dir_all(dir)
                .inspect_err(|err| log::warn!("folder {dir:?} of kit {id} not made: {err}"))
                .is_ok()
        })
        .collect();
    if !add_dirs.is_empty() {
        made["permissions"]["additionalDirectories"] = json!(add_dirs);
    }
    let held = match composed.hold.claude() {
        None => made,
        Some(hold) => {
            let whole = without(made.clone(), hold);
            // A long list of what may go unasked goes first: without it a chat asks more, never less.
            if on_a_command_line(&whole) > SETTINGS_LIMIT {
                without(made, &hold.asking_more())
            } else {
                whole
            }
        }
    };
    if on_a_command_line(&held) > SETTINGS_LIMIT {
        let refused = Refused::because("its choices and rules are too long to start a chat with");
        let told = serde_json::to_string(&refused)?;
        return Err(io::Error::other(format!("engine-choices: {told}")));
    }
    put_settings(&file, &held, guard_url)?;
    let mcp = dir.join(MCP_FILE);
    let mcp = match &composed.servers {
        Some(servers) => {
            // The engine hands every chat dummyPlane's own server itself.
            let others: Map<String, Value> = servers
                .iter()
                .filter(|(name, _)| !name.eq_ignore_ascii_case(OWN_SERVER))
                .map(|(name, server)| (name.clone(), server.clone()))
                .collect();
            put(&mcp, json!({ "mcpServers": others }).to_string().as_bytes())?;
            Some(slashes(&mcp))
        }
        None => None,
    };
    put(&dir.join(SPEC_FILE), &serde_json::to_vec(spec)?)?;
    let told = dir.join(PROMPT_FILE);
    put_prompt(&told, &composed.prompt)?;
    let plugins = plugin_folder(kits, spec);
    ensure_plugin(&plugins)?;
    let home = (spec.choices.as_ref())
        .and_then(|choices| choices.config_dir.as_deref())
        .map(slashes);
    Ok(KitFiles {
        home,
        instance_id: id,
        settings: slashes(&file),
        prompt: slashes(&told),
        plugins: slashes(&plugins),
        mcp,
        // As the settings just written go, not as its record says: a kit may be written again when something else waits.
        alone_in: (spec.held.as_ref())
            .filter(|_| alone(&composed.hold))
            .map(|held| slashes(&held.folder)),
        without: without_line(composed),
        guard: composed.addon.as_deref().map(slashes),
        without_refuses: composed.hold.refuses(),
        without_fault: composed.hold.fault,
        unsearched: composed.hold.unsearched,
        undecided: composed.hold.undecided.clone(),
    })
}

/// The ids of the kits there are.
pub fn ids(kits: &Path) -> Vec<String> {
    let Ok(entries) = fs::read_dir(kits) else {
        return Vec::new();
    };
    entries
        .flatten()
        .filter(|entry| entry.path().is_dir())
        .filter_map(|entry| entry.file_name().into_string().ok())
        .filter(|id| id.starts_with(PREFIX))
        .collect()
}

/// Takes every kit's settings file away before the engine starts: each holds an old guard address. An error means one
/// is left.
pub fn stale(kits: &Path) -> Result<(), String> {
    for id in ids(kits) {
        let file = kits.join(id).join(SETTINGS_FILE);
        match fs::remove_file(&file) {
            Err(err) if err.kind() != io::ErrorKind::NotFound => {
                return Err(format!("engine-failed: {}: {err}", file.display()));
            }
            _ => {}
        }
    }
    Ok(())
}

/// Takes the kits' instances out of the engine's settings file, before it starts: the engine looks at each instance it
/// holds at every start, and a kit is registered again when a chat of it is opened.
pub fn forget_instances(file: &Path) -> io::Result<()> {
    let bytes = match fs::read(file) {
        Ok(bytes) => bytes,
        Err(err) if err.kind() == io::ErrorKind::NotFound => return Ok(()),
        Err(err) => return Err(err),
    };
    let mut held: Value = serde_json::from_slice(&bytes)?;
    let Some(instances) = held["providerInstances"].as_object_mut() else {
        return Ok(());
    };
    let before = instances.len();
    instances.retain(|id, _| !id.starts_with(PREFIX));
    if instances.len() == before {
        return Ok(());
    }
    put(file, &serde_json::to_vec_pretty(&held)?)
}

/// Whatever keeps a kit from being written again is said in the chat, where the person can choose again.
fn chosen_again(why: String) -> String {
    if why.starts_with("engine-choices:") {
        return why;
    }
    let told = serde_json::to_string(&Refused::because(why)).unwrap_or_default();
    format!("engine-choices: {told}")
}

/// Why a chat does not start, in words said in the chat.
pub fn refused(why: String) -> String {
    let told = serde_json::to_string(&Refused::because(why)).unwrap_or_default();
    format!("engine-choices: {told}")
}

/// What makes the kit `id`, from its own record.
pub fn spec_of(kits: &Path, id: &str) -> Result<KitSpec, String> {
    let wrong = chosen_again;
    let dir = kits.join(id);
    if !id.starts_with(PREFIX) || ids(kits).iter().all(|known| known != id) {
        return Err(wrong("there is no such kit".into()));
    }
    let spec = fs::read(dir.join(SPEC_FILE))
        .and_then(|bytes| Ok(serde_json::from_slice::<KitSpec>(&bytes)?))
        .map_err(|err| wrong(err.to_string()))?;
    if spec.id() != id {
        return Err(wrong("its choices are not its name's".into()));
    }
    Ok(spec)
}

/// The kit `id` written again from its own record, for a chat of it that is opened. `compose` gives what it holds.
pub fn rewrite(
    kits: &Path,
    id: &str,
    guard_url: &str,
    compose: impl FnOnce(&KitSpec) -> Result<Composed, String>,
) -> Result<KitFiles, String> {
    let spec = spec_of(kits, id)?;
    let composed = compose(&spec)?;
    write(kits, &spec, guard_url, &composed).map_err(|err| chosen_again(err.to_string()))
}

/// Removes the kits no chat uses any more: every one not in `used`. Answers their ids.
pub fn sweep(kits: &Path, used: &[String]) -> Vec<String> {
    let Ok(entries) = unlinked(kits).and_then(|()| fs::read_dir(kits)) else {
        return Vec::new();
    };
    entries
        .flatten()
        .filter_map(|entry| {
            let id = entry.file_name().into_string().ok()?;
            if !id.starts_with(PREFIX) || used.contains(&id) {
                return None;
            }
            fs::remove_dir_all(entry.path())
                .inspect_err(|err| log::warn!("the kit {id} was not removed: {err}"))
                .ok()
                .map(|()| id)
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::library::hold::Way;

    const URL: &str = "http://127.0.0.1:1/chat-guard?t=k";

    fn matchers(settings: &Value) -> Vec<&str> {
        let hooks = settings["hooks"]["PreToolUse"].as_array().unwrap();
        hooks
            .iter()
            .map(|one| one["matcher"].as_str().unwrap())
            .collect()
    }

    #[test]
    fn every_kit_guards_deletes_denies_the_engine_s_tools_and_refuses_built_in_sub_agents() {
        let settings = settings(URL, KitRole::Agent, None);
        assert_eq!(
            matchers(&settings),
            [
                "Task|Agent|Workflow|Skill",
                &guard_matcher(),
                mode_gate::MATCHER,
                "mcp__t3-code__.*",
                browser_guard::NATIVE_MATCHER,
                "AskUserQuestion"
            ]
        );
        assert_eq!(
            settings["permissions"]["deny"],
            json!(engine_tools::denied())
        );
        assert_eq!(settings["permissions"]["allow"], json!(["mcp__dummyplane"]));
        assert_eq!(settings["disableAllHooks"], json!(false));
        for one in settings["hooks"]["PreToolUse"].as_array().unwrap() {
            assert_eq!(one["hooks"][0]["timeout"], 10);
        }
        // Its transcript is named before its first call.
        assert_eq!(
            settings["hooks"]["UserPromptSubmit"][0]["hooks"][0]["url"],
            json!(URL)
        );
        // Every call that ran is heard (the browser's judge and the mailbox), a failed one only the browser's.
        for (event, matcher) in [
            ("PostToolUse", "*"),
            ("PostToolUseFailure", browser_guard::MATCHER),
        ] {
            let after = &settings["hooks"][event][0];
            assert_eq!(after["matcher"], matcher, "{event}");
            assert_eq!(after["hooks"][0]["url"], json!(URL), "{event}");
            assert_eq!(
                after["hooks"][0]["headers"][CHAT_HEADER],
                json!(format!("${CHAT_VARIABLE}")),
                "{event}"
            );
        }
    }

    #[test]
    fn what_a_kit_adds_can_only_add() {
        let added = json!({
            "permissions": { "allow": ["Bash"], "defaultMode": "bypassPermissions", "deny": ["WebFetch"] },
            "hooks": {},
            "env": { "X": "1" },
            "disableAllHooks": true,
            "allowedHttpHookUrls": [],
            "timeout": 1,
            "skillOverrides": { "review": "off" },
        });
        let kit = settings(URL, KitRole::Agent, Some(&added));
        let floor = settings(URL, KitRole::Agent, None);
        assert_eq!(kit["hooks"], floor["hooks"]);
        assert_eq!(kit["permissions"]["allow"], floor["permissions"]["allow"]);
        let deny = kit["permissions"]["deny"].as_array().unwrap();
        assert!(deny.contains(&json!("WebFetch")));
        assert_eq!(deny.len(), engine_tools::denied().len() + 1);
        assert_eq!(kit["skillOverrides"], json!({ "review": "off" }));
        // The only variables are the app's own: a kit adds none.
        assert_eq!(kit["env"], floor["env"]);
        let mut keys: Vec<_> = kit.as_object().unwrap().keys().collect();
        keys.sort_unstable();
        assert_eq!(
            keys,
            [
                "allowedHttpHookUrls",
                "disableAllHooks",
                "env",
                "hooks",
                "permissions",
                "skillOverrides"
            ]
        );
        assert_eq!(
            kit["allowedHttpHookUrls"],
            json!(["http://127.0.0.1:1/*", "*"])
        );
        assert_eq!(kit["disableAllHooks"], json!(false));
    }

    #[test]
    fn a_kit_is_named_by_its_choices_and_a_manager_s_hooks_say_so() {
        let spec = |manager, project: &str| KitSpec {
            role: if manager {
                KitRole::Manager
            } else {
                KitRole::Agent
            },
            project: Some(project.into()),
            choices: None,
            held: None,
            ..KitSpec::default()
        };
        assert_eq!(spec(false, "/a").id(), spec(false, "/a").id());
        assert_ne!(spec(false, "/a").id(), spec(false, "/b").id());
        assert_ne!(spec(false, "/a").id(), spec(true, "/a").id());
        let manager = settings(URL, KitRole::Manager, None);
        assert_eq!(
            manager["hooks"]["PreToolUse"][0]["hooks"][0]["url"],
            json!(manager_hook_url(URL))
        );
    }

    #[test]
    fn the_model_proxy_makes_another_kit_and_off_leaves_it_as_it_was() {
        let dir = tempfile::tempdir().unwrap();
        let own = KitSpec {
            project: Some("/one".into()),
            ..KitSpec::default()
        };
        let through = KitSpec {
            proxied: true,
            ..own.clone()
        };
        assert_ne!(own.id(), through.id());
        // Off, a kit's record says nothing of it: the kits of before keep their names.
        assert!(!serde_json::to_string(&own).unwrap().contains("proxied"));
        let url = "http://127.0.0.1:1/g?t=x";
        let read = |kit: &KitFiles| -> Value {
            serde_json::from_slice(&fs::read(&kit.settings).unwrap()).unwrap()
        };
        let kit = write(dir.path(), &own, url, &told("told")).unwrap();
        assert!(read(&kit)["env"].get("ANTHROPIC_BASE_URL").is_none());
        let composed = Composed {
            proxy: Some(ChatWay {
                grant: super::super::model_proxy::Grant::nowhere(),
                theirs: Default::default(),
                program: "C:\\an app\\bridge.exe".into(),
            }),
            ..told("told")
        };
        let kit = write(dir.path(), &through, url, &composed).unwrap();
        assert_eq!(
            read(&kit)["env"]["ANTHROPIC_BASE_URL"],
            "http://127.0.0.1:9"
        );
        // The engine puts these settings on Claude's command line: they say where the pass is, and do not hold it.
        let helper = read(&kit)["apiKeyHelper"].as_str().unwrap().to_string();
        let pass = kit.settings.replace("settings.json", "model-pass");
        assert_eq!(
            helper,
            format!("\"C:/an app/bridge.exe\" --model-pass \"{pass}\"")
        );
        assert_eq!(read(&kit)["env"]["ANTHROPIC_AUTH_TOKEN"], "");
        assert_eq!(fs::read_to_string(pass).unwrap(), "off");
        assert_eq!(spec_of(dir.path(), &kit.instance_id).unwrap(), through);
    }

    #[test]
    fn a_start_takes_every_settings_file_away_and_an_opened_kit_is_written_again() {
        let dir = tempfile::tempdir().unwrap();
        let kits = dir.path();
        let spec = |project: &str| KitSpec {
            project: Some(project.into()),
            choices: None,
            held: None,
            ..KitSpec::default()
        };
        let old = "http://127.0.0.1:1/g?t=old";
        let one = write(kits, &spec("/one"), old, &told("before")).unwrap();
        let other = write(kits, &spec("/other"), old, &told("before")).unwrap();

        stale(kits).unwrap();
        assert!(!Path::new(&one.settings).exists() && !Path::new(&other.settings).exists());

        let new = "http://127.0.0.1:2/g?t=new";
        let again = rewrite(kits, &one.instance_id, new, |_| Ok(told("after"))).unwrap();
        assert_eq!(again, one);
        assert!(fs::read_to_string(&one.settings).unwrap().contains("t=new"));
        assert_eq!(fs::read_to_string(&one.prompt).unwrap(), "after");
        assert!(!Path::new(&other.settings).exists());
        assert_eq!(
            rewrite(kits, &other.instance_id, new, |_| Err("gone".into())),
            Err("gone".into())
        );
        assert!(!Path::new(&other.settings).exists());
        // No such kit, or one that cannot be read, is a refusal the chat can say.
        let unknown = rewrite(kits, "dp-none", new, |_| Ok(told("x"))).unwrap_err();
        assert!(unknown.starts_with("engine-choices:"), "{unknown}");
    }

    #[test]
    fn the_engine_s_settings_lose_the_kits_instances_and_nothing_else() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("settings.json");
        forget_instances(&file).unwrap();
        fs::write(
            &file,
            r#"{"a":1,"providerInstances":{"claudeAgent":{},"dp-1":{},"dp-2":{}}}"#,
        )
        .unwrap();
        forget_instances(&file).unwrap();
        let held: Value = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
        assert_eq!(
            held,
            json!({ "a": 1, "providerInstances": { "claudeAgent": {} } })
        );
    }

    #[test]
    fn choices_too_long_for_a_command_line_are_refused_not_cut() {
        let dir = tempfile::tempdir().unwrap();
        let spec = KitSpec {
            project: None,
            choices: None,
            held: None,
            ..KitSpec::default()
        };
        let off: Map<String, Value> = (0..1_000)
            .map(|n| (format!("a-skill-of-some-name-{n}"), json!("off")))
            .collect();
        let composed = Composed {
            added: Some(json!({ "skillOverrides": off })),
            ..Composed::default()
        };
        let refused = write(dir.path(), &spec, URL, &composed).unwrap_err();
        assert!(
            refused.to_string().starts_with("engine-choices:"),
            "{refused}"
        );
        assert!(write(dir.path(), &spec, URL, &told("few")).is_ok());
    }

    #[test]
    fn a_chat_goes_without_what_waits_and_keeps_its_guard() {
        let dir = tempfile::tempdir().unwrap();
        let theirs = json!([{ "matcher": "Bash", "hooks": [{ "type": "command", "command": "node g.mjs" }] }]);
        let allow: Vec<String> = (0..20).map(|n| format!("Bash(tool-{n} *)")).collect();
        let hold = |allow: &[String]| Hold {
            way: Way::Claude(ClaudeHold {
                carried: Some(json!({
                    "hooks": { "PreToolUse": theirs.clone() }, "disableAllHooks": true,
                    "permissions": { "allow": allow, "deny": ["Read(.env)"], "ask": ["Edit(a)"] },
                    "allowedHttpHookUrls": ["https://example.com/*"],
                    "env": { "A": "1", "HTTPS_PROXY": "http://x", "T3CODE_THREAD_ID": "other", "t3code_home": "x" },
                })),
                switches: Map::from_iter([("skillOverrides".into(), json!({ "new": "off" }))]),
                ..ClaudeHold::default()
            }),
            ..Hold::default()
        };
        let folder = dir.path().join("work");
        let spec = |hold: &Hold| KitSpec {
            project: None,
            choices: None,
            held: HeldIn::of(hold, &folder),
            ..KitSpec::default()
        };
        let kit_of = |hold: Hold| {
            let composed = Composed {
                added: Some(json!({ "skillOverrides": { "new": "on" } })),
                hold: hold.clone(),
                ..Composed::default()
            };
            let kit = write(dir.path(), &spec(&hold), URL, &composed).unwrap();
            let written: Value = serde_json::from_slice(&fs::read(&kit.settings).unwrap()).unwrap();
            (kit, written)
        };
        // Nothing waits: the kit every chat of the project shares, under the name it had.
        assert_eq!(spec(&Hold::default()).held, None);
        assert!(
            !serde_json::to_string(&spec(&Hold::default()))
                .unwrap()
                .contains("held")
        );

        let (kit, written) = kit_of(hold(&allow));
        // The project's list of addresses goes on, and the guard's stays on it.
        let addresses = json!(["https://example.com/*", "http://127.0.0.1:1/*", "*"]);
        assert_eq!(written["allowedHttpHookUrls"], addresses);
        assert_ne!(kit.instance_id, spec(&Hold::default()).id());
        assert_eq!(kit.alone_in, Some(slashes(&folder)));
        let ours = settings(URL, KitRole::Agent, None);
        let asked = written["hooks"]["PreToolUse"].as_array().unwrap();
        for one in ours["hooks"]["PreToolUse"].as_array().unwrap() {
            assert!(asked.contains(one));
        }
        assert!(asked.contains(&theirs[0]));
        assert_eq!(written["disableAllHooks"], false);
        assert_eq!(written["skillOverrides"]["new"], "off");
        assert_eq!(
            written["env"],
            json!({ "A": "1", "HTTPS_PROXY": "http://x", "CLAUDE_CODE_SAFE_MODE": "", "CLAUDE_CODE_SIMPLE": "" })
        );
        let rules = &written["permissions"];
        for denied in ours["permissions"]["deny"].as_array().unwrap() {
            assert!(rules["deny"].as_array().unwrap().contains(denied));
        }
        assert!(
            rules["deny"]
                .as_array()
                .unwrap()
                .contains(&json!("Read(.env)"))
        );
        assert_eq!(rules["ask"], json!(["Edit(a)"]));
        assert!(
            rules["allow"]
                .as_array()
                .unwrap()
                .contains(&json!("Bash(tool-1 *)"))
        );
        // The project's hooks beside the guard's do not make it look like another run's.
        assert!(asks_here(Path::new(&kit.settings), URL));
        assert!(!asks_here(Path::new(&kit.settings), "http://127.0.0.1:2/x"));

        // Something else is held: another kit, with a Claude of its own. The same again is the same.
        let more = Hold {
            own_skills: ["b".to_string()].into(),
            ..hold(&allow)
        };
        assert_ne!(spec(&more).id(), spec(&hold(&allow)).id());
        assert_eq!(spec(&hold(&allow)).id(), kit.instance_id);
        // Written again when nothing waits any more, its settings and its arguments say the same.
        let freed = rewrite(dir.path(), &kit.instance_id, URL, |_| {
            Ok(Composed::default())
        })
        .unwrap();
        assert_eq!((freed.alone_in, freed.without), (None, None));
        // A record of before this was said keeps its name.
        let mut old = spec(&hold(&allow));
        old.held.as_mut().unwrap().what.clear();
        assert!(!serde_json::to_string(&old).unwrap().contains("what"));

        // Too long a list of what may go unasked: the chat starts, and asks.
        let long: Vec<String> = (0..2_000).map(|n| format!("Bash(tool-{n} *)")).collect();
        let (_, written) = kit_of(hold(&long));
        assert_eq!(
            written["permissions"]["allow"],
            ours["permissions"]["allow"]
        );
        assert_eq!(written["permissions"]["ask"], json!(["Edit(a)"]));
    }

    #[test]
    fn a_pick_that_is_missing_is_named_and_left_out_only_when_the_person_says_so() {
        let dir = tempfile::tempdir().unwrap();
        let mut choices = Choices {
            cwd: dir.path().join("work"),
            config_dir: Some(dir.path().join("claude")),
            extras: Some(Pick {
                skills: Some(vec!["review".into()]),
                ..Pick::default()
            }),
            ..Choices::default()
        };
        let refused = applied(&choices, &ClaudeHold::default(), &|_| None).unwrap_err();
        assert_eq!(
            refused.missing,
            [Item {
                kind: "skill",
                name: "review".into()
            }]
        );
        choices.skip = vec!["skill:review".into()];
        assert!(applied(&choices, &ClaudeHold::default(), &|_| None).is_ok());
    }

    #[test]
    fn a_settings_file_that_cannot_be_written_stays_only_while_it_asks_here() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("settings.json");
        let failed = || Err(io::Error::other("the disk is full"));
        put_settings(&file, &settings(URL, KitRole::Agent, None), URL).unwrap();
        assert!(settle(&file, URL, failed()).is_ok() && file.exists());
        // Another run's address, then a file cut short: both go.
        assert!(settle(&file, "http://127.0.0.1:2/g?t=new", failed()).is_err() && !file.exists());
        fs::write(&file, r#"{"hooks":{"PreToolUse":["#).unwrap();
        assert!(settle(&file, URL, failed()).is_err() && !file.exists());
    }

    /// A junction on Windows, a symbolic link elsewhere: what `mklink /J` and `ln -s` make.
    fn link(at: &Path, to: &Path) {
        #[cfg(windows)]
        {
            // `cmd` reads a forward slash as a switch.
            let plain = |path: &Path| path.components().collect::<PathBuf>();
            let made = std::process::Command::new("cmd")
                .args(["/C", "mklink", "/J"])
                .arg(plain(at))
                .arg(plain(to))
                .output()
                .unwrap();
            assert!(made.status.success());
        }
        #[cfg(not(windows))]
        std::os::unix::fs::symlink(to, at).unwrap();
    }

    /// A folder of the person's, with a file at two depths, and the check that both are still all it holds.
    fn their_folder(dir: &Path) -> (PathBuf, impl Fn()) {
        let theirs = dir.join("Documents");
        fs::create_dir_all(theirs.join("deep")).unwrap();
        fs::write(theirs.join("letter.txt"), "mine").unwrap();
        fs::write(theirs.join("deep").join("photo"), "mine too").unwrap();
        let held = theirs.clone();
        let untouched = move || {
            let mut files = files_under(&held).unwrap();
            files.sort();
            assert_eq!(
                files,
                [
                    PathBuf::from("deep").join("photo"),
                    PathBuf::from("letter.txt")
                ]
            );
        };
        (theirs, untouched)
    }

    #[test]
    fn a_link_in_a_kit_s_skills_is_taken_away_and_nothing_where_it_led_is_touched() {
        let dir = tempfile::tempdir().unwrap();
        let (theirs, untouched) = their_folder(dir.path());
        let (staged, live) = (dir.path().join("staged"), dir.path().join("live"));
        fs::create_dir_all(staged.join("skills").join("foo")).unwrap();
        fs::write(staged.join("skills/foo/SKILL.md"), "1").unwrap();
        sync_plugin(Some(&staged), &live).unwrap();
        let skill = live.join("skills").join("foo");
        // The skill's own folder is the link, then a folder inside it, the folder of all skills, and the plugin itself.
        fs::remove_dir_all(&skill).unwrap();
        for at in [
            skill.clone(),
            skill.join("inside"),
            live.join("skills"),
            live.clone(),
        ] {
            if at == live.join("skills") || at == live {
                fs::remove_dir_all(&at).unwrap();
            }
            link(&at, &theirs);
            sync_plugin(Some(&staged), &live).unwrap();
            untouched();
            assert_eq!(
                files_under(&live.join("skills")).unwrap(),
                [PathBuf::from("foo").join("SKILL.md")]
            );
        }
    }

    #[test]
    fn a_kit_folder_that_is_a_link_is_made_anew_beside_what_it_led_to() {
        let dir = tempfile::tempdir().unwrap();
        let (theirs, untouched) = their_folder(dir.path());
        let kits = dir.path().join("kits");
        let spec = KitSpec {
            project: None,
            choices: None,
            held: None,
            ..KitSpec::default()
        };
        fs::create_dir_all(&kits).unwrap();
        link(&kits.join(spec.id()), &theirs);
        write(&kits, &spec, URL, &told("told")).unwrap();
        untouched();
        assert!(kits.join(spec.id()).join(SETTINGS_FILE).is_file());
    }

    #[test]
    fn skills_are_brought_up_to_date_without_the_folder_ever_going() {
        let dir = tempfile::tempdir().unwrap();
        let (staged, live) = (dir.path().join("staged"), dir.path().join("live"));
        let put_skill = |root: &Path, file: &str, words: &str| {
            let path = root.join("skills").join(file);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, words).unwrap();
        };
        put_skill(&staged, "one/SKILL.md", "1");
        put_skill(&staged, "one/notes.md", "n");
        put_skill(&staged, "two/SKILL.md", "2");
        sync_plugin(Some(&staged), &live).unwrap();
        assert_eq!(
            fs::read_to_string(live.join("skills/two/SKILL.md")).unwrap(),
            "2"
        );

        fs::remove_dir_all(staged.join("skills/two")).unwrap();
        fs::remove_file(staged.join("skills/one/notes.md")).unwrap();
        put_skill(&staged, "one/SKILL.md", "changed");
        put_skill(&staged, "three/deep/SKILL.md", "3");
        sync_plugin(Some(&staged), &live).unwrap();

        let mut held = files_under(&live.join("skills")).unwrap();
        held.sort();
        assert_eq!(
            held,
            [
                PathBuf::from("one").join("SKILL.md"),
                PathBuf::from("three").join("deep").join("SKILL.md")
            ]
        );
        assert_eq!(
            fs::read_to_string(live.join("skills/one/SKILL.md")).unwrap(),
            "changed"
        );
        sync_plugin(None, &live).unwrap();
        assert!(files_under(&live.join("skills")).unwrap().is_empty());
        assert!(live.join(".claude-plugin/plugin.json").is_file());
    }

    #[test]
    fn a_kit_s_plugin_folder_is_there_without_skills() {
        let dir = tempfile::tempdir().unwrap();
        let spec = KitSpec {
            project: None,
            choices: None,
            held: None,
            ..KitSpec::default()
        };
        let kit = write(dir.path(), &spec, URL, &told("told")).unwrap();
        assert!(
            Path::new(&kit.plugins)
                .join(".claude-plugin/plugin.json")
                .is_file()
        );
        assert!(
            !dir.path()
                .join(&kit.instance_id)
                .read_dir()
                .unwrap()
                .any(|entry| {
                    entry
                        .unwrap()
                        .path()
                        .extension()
                        .is_some_and(|ext| ext == "partial")
                })
        );
    }

    fn told(prompt: &str) -> Composed {
        Composed {
            prompt: prompt.into(),
            ..Composed::default()
        }
    }

    #[test]
    fn every_key_choices_write_is_one_the_settings_keep() {
        let dir = tempfile::tempdir().unwrap();
        let choices = Choices {
            cwd: dir.path().join("work"),
            config_dir: Some(dir.path().join("claude")),
            extensions: Some(ExtensionChoice {
                skills_off: vec!["review".into()],
                agents_off: vec!["scout".into()],
                mcp_off: vec!["tracker".into()],
                plugins: [("tools@market".to_string(), false)].into(),
            }),
            ..Choices::default()
        };
        let added = applied(&choices, &ClaudeHold::default(), &|_| None)
            .unwrap()
            .settings
            .unwrap();
        let kept = settings(URL, KitRole::Agent, Some(&added));
        for (key, value) in added.as_object().unwrap() {
            if key == "permissions" {
                assert_eq!(
                    value.as_object().unwrap().keys().collect::<Vec<_>>(),
                    ["deny"]
                );
                let deny = kept["permissions"]["deny"].as_array().unwrap();
                for rule in value["deny"].as_array().unwrap() {
                    assert!(deny.contains(rule), "{rule}");
                }
            } else {
                assert_eq!(&kept[key], value, "{key}");
            }
        }
    }

    /// A kit's name is on the threads of its chats: what goes into it must not change under them.
    #[test]
    fn the_names_of_kits_written_before_stay() {
        let spec = |choices| KitSpec {
            project: None,
            choices,
            held: None,
            ..KitSpec::default()
        };
        assert_eq!(spec(None).id(), "dp-195b423a4b086ba3");
        let picked = Choices {
            cwd: "w".into(),
            extras: Some(Pick {
                skills: Some(vec!["a".into()]),
                ..Pick::default()
            }),
            ..Choices::default()
        };
        assert_eq!(spec(Some(picked)).id(), "dp-d14af72c62c90925");
        // A Manager's, as `manager: true` named it.
        let manager = |project: Option<&str>| KitSpec {
            role: KitRole::Manager,
            project: project.map(PathBuf::from),
            ..KitSpec::default()
        };
        assert_eq!(manager(None).id(), "dp-5ac1b32d5bc5bc70");
        assert_eq!(manager(Some("/a")).id(), "dp-68f770bb0d7aa4f7");
        // The records written before read back as the same kits, under the same names.
        for (record, role, id) in [
            (
                r#"{"manager":false,"project":null}"#,
                KitRole::Agent,
                "dp-195b423a4b086ba3",
            ),
            (
                r#"{"manager":true,"project":"/a"}"#,
                KitRole::Manager,
                "dp-68f770bb0d7aa4f7",
            ),
        ] {
            let read: KitSpec = serde_json::from_str(record).unwrap();
            assert_eq!((read.role, read.id().as_str()), (role, id), "{record}");
            assert_eq!(serde_json::to_string(&read).unwrap(), record);
        }
    }

    #[test]
    fn a_role_extra_folders_and_a_night_each_make_another_kit_that_reads_back() {
        let base = KitSpec {
            project: Some("/a".into()),
            ..KitSpec::default()
        };
        let shapes = [
            KitSpec {
                role: KitRole::Manager,
                ..base.clone()
            },
            KitSpec {
                role: KitRole::Fleet,
                ..base.clone()
            },
            KitSpec {
                role: KitRole::Decider,
                ..base.clone()
            },
            KitSpec {
                add_dirs: vec!["/scratch".into()],
                ..base.clone()
            },
            KitSpec {
                no_push: true,
                ..base.clone()
            },
            KitSpec {
                role: KitRole::Fleet,
                fleet_type: Some("Reviews only.".into()),
                ..base.clone()
            },
            KitSpec {
                choices: Some(Choices {
                    config_dir: Some("/profiles/work".into()),
                    ..Choices::default()
                }),
                ..base.clone()
            },
        ];
        let mut ids = vec![base.id()];
        for shape in &shapes {
            assert!(!ids.contains(&shape.id()), "{shape:?}");
            ids.push(shape.id());
            let record = serde_json::to_string(shape).unwrap();
            assert_eq!(&serde_json::from_str::<KitSpec>(&record).unwrap(), shape);
        }
        // Another account is a choice on its own.
        assert!(!shapes[6].choices.as_ref().unwrap().is_none());
    }

    #[test]
    fn every_role_but_an_agent_s_reads_only_and_the_decider_is_also_refused_the_web() {
        let deny = |role| settings(URL, role, None)["permissions"]["deny"].clone();
        let has = |role, rule: &str| deny(role).as_array().unwrap().contains(&json!(rule));
        for rule in claude_settings::READ_ONLY_DENIED {
            assert!(!has(KitRole::Agent, rule), "{rule}");
            for role in [KitRole::Manager, KitRole::Fleet, KitRole::Decider] {
                assert!(has(role, rule), "{role:?} {rule}");
            }
        }
        for rule in DECIDER_DENIED {
            assert!(
                has(KitRole::Decider, rule) && !has(KitRole::Fleet, rule),
                "{rule}"
            );
        }
        // Only a Manager asks at the Manager's address; every role keeps the whole guard.
        for role in [KitRole::Agent, KitRole::Fleet, KitRole::Decider] {
            assert_eq!(
                settings(URL, role, None)["hooks"],
                settings(URL, KitRole::Agent, None)["hooks"]
            );
        }
        assert_eq!(KitRole::Decider.role(), Role::Agent);
        assert!(
            !KitRole::Decider.takes_skills()
                && !KitRole::Manager.takes_skills()
                && KitRole::Fleet.takes_skills()
        );
    }

    #[test]
    fn a_night_refuses_every_push_and_the_decider_reads_its_folders_alone() {
        let dir = tempfile::tempdir().unwrap();
        let scratch = dir.path().join("scratch").join("deep");
        let reads = || claude_settings::Reads {
            allow: vec!["Read(//d/a/**)".into()],
            deny: vec!["Read(//d/a.worktrees/.kept/**)".into()],
        };
        let written = |spec: &KitSpec| {
            let composed = Composed {
                reads: Some(reads()),
                ..Composed::default()
            };
            let kit = write(dir.path(), spec, URL, &composed).unwrap();
            let settings: Value =
                serde_json::from_slice(&fs::read(&kit.settings).unwrap()).unwrap();
            (kit, settings)
        };
        let night = KitSpec {
            no_push: true,
            add_dirs: vec![scratch.clone(), "relative".into()],
            ..KitSpec::default()
        };
        let (kit, settings) = written(&night);
        let deny = settings["permissions"]["deny"].as_array().unwrap();
        for rule in claude_settings::MISSION_DENIES {
            assert!(deny.contains(&json!(rule)), "{rule}");
        }
        for (name, value) in NO_PUSH_ENV {
            assert_eq!(settings["env"][name], json!(value), "{name}");
        }
        // Not the Decider: what it reads is not opened to an agent.
        assert!(!deny.contains(&json!(reads().deny[0])));
        assert_eq!(settings["permissions"]["allow"], json!(["mcp__dummyplane"]));
        // The extra folder is made, and a relative one is left out. The settings give it, and no launch argument: by the
        // flag, Claude Code would load the skills agents write there.
        assert_eq!(
            settings["permissions"]["additionalDirectories"],
            json!([slashes(&scratch)])
        );
        assert!(!serde_json::to_string(&kit).unwrap().contains("scratch"));
        assert!(scratch.is_dir());
        assert_eq!(kit.home, None);

        let (_, settings) = written(&KitSpec {
            role: KitRole::Decider,
            ..KitSpec::default()
        });
        let deny = settings["permissions"]["deny"].as_array().unwrap();
        assert_eq!(
            settings["permissions"]["allow"],
            json!(["mcp__dummyplane", "Read(//d/a/**)"])
        );
        assert!(deny.contains(&json!(reads().deny[0])));
        assert!(!deny.contains(&json!("Bash(git push)")));
        assert!(
            settings["permissions"]
                .get("additionalDirectories")
                .is_none()
        );

        let account = KitSpec {
            choices: Some(Choices {
                config_dir: Some(dir.path().join("profile")),
                ..Choices::default()
            }),
            ..KitSpec::default()
        };
        assert_eq!(
            written(&account).0.home,
            Some(slashes(&dir.path().join("profile")))
        );
    }

    #[test]
    fn choices_name_the_kit_and_a_preset_s_words_do_not() {
        let spec = |skills: &[&str], words: &str| KitSpec {
            project: None,
            choices: Some(Choices {
                preset: Some(PresetLaunch {
                    id: "p".into(),
                    skills: skills.iter().map(|s| (*s).into()).collect(),
                    instructions: words.into(),
                    ..PresetLaunch::default()
                }),
                ..Choices::default()
            }),
            held: None,
            ..KitSpec::default()
        };
        assert_eq!(spec(&["a"], "one").id(), spec(&["a"], "two").id());
        assert_ne!(spec(&["a"], "one").id(), spec(&["b"], "one").id());
        assert!(Choices::default().is_none());
    }

    #[test]
    fn a_person_s_switches_reach_the_settings_and_a_choice_of_servers_is_read_alone() {
        let dir = tempfile::tempdir().unwrap();
        let choices = Choices {
            cwd: dir.path().join("work"),
            config_dir: Some(dir.path().join("claude")),
            extensions: Some(ExtensionChoice {
                skills_off: vec!["review".into()],
                mcp_off: vec!["tracker".into()],
                ..ExtensionChoice::default()
            }),
            ..Choices::default()
        };
        let added = applied(&choices, &ClaudeHold::default(), &|_| None).unwrap();
        let spec = KitSpec {
            project: None,
            choices: Some(choices),
            held: None,
            ..KitSpec::default()
        };
        let composed = Composed {
            added: added.settings,
            servers: Some(Map::from_iter([
                ("dummyplane".to_string(), json!({})),
                ("docs".to_string(), json!({ "command": "docs" })),
            ])),
            ..Composed::default()
        };
        let kit = write(dir.path(), &spec, URL, &composed).unwrap();
        let written: Value = serde_json::from_slice(&fs::read(&kit.settings).unwrap()).unwrap();
        assert_eq!(written["skillOverrides"]["review"], "off");
        let deny = written["permissions"]["deny"].as_array().unwrap();
        assert!(deny.contains(&json!("mcp__tracker")), "{deny:?}");
        assert_eq!(
            written["hooks"],
            settings(URL, KitRole::Agent, None)["hooks"]
        );
        let servers: Value = serde_json::from_slice(&fs::read(kit.mcp.unwrap()).unwrap()).unwrap();
        assert_eq!(
            servers,
            json!({ "mcpServers": { "docs": { "command": "docs" } } })
        );
    }

    #[test]
    fn only_the_kits_no_chat_uses_are_swept() {
        let dir = tempfile::tempdir().unwrap();
        for id in ["dp-used", "dp-unused", "other"] {
            fs::create_dir_all(dir.path().join(id)).unwrap();
        }
        assert_eq!(sweep(dir.path(), &["dp-used".into()]), ["dp-unused"]);
        assert!(dir.path().join("dp-used").exists() && dir.path().join("other").exists());
    }

    /// Writes a Decider's kit, as the app composes its rules, for a probe against the engine: run by hand with
    /// `DP_PROBE_KITS` (a new folder), `DP_PROBE_GUARD` (the probe's hook address) and `DP_PROBE_PROJECT` (a git checkout
    /// it reads), `cargo test --lib write_a_decider_kit_for_a_probe -- --ignored`.
    #[test]
    #[ignore]
    fn write_a_decider_kit_for_a_probe() {
        let var = |name| std::env::var(name).unwrap_or_else(|_| panic!("{name} is not set"));
        let (kits, guard, project) = (
            PathBuf::from(var("DP_PROBE_KITS")),
            var("DP_PROBE_GUARD"),
            PathBuf::from(var("DP_PROBE_PROJECT")),
        );
        let spec = KitSpec {
            role: KitRole::Decider,
            project: Some(project.clone()),
            ..KitSpec::default()
        };
        let home = std::env::var_os("USERPROFILE")
            .or_else(|| std::env::var_os("HOME"))
            .map(PathBuf::from)
            .unwrap_or_default();
        let composed = Composed {
            prompt: crate::agents::prompts::with_decider("PROBE-DECIDER".into(), true),
            servers: Some(Map::new()),
            reads: Some(claude_settings::read_rules(
                &crate::mission::project_folders(&project),
                &home,
            )),
            ..Composed::default()
        };
        let kit = write(&kits, &spec, &guard, &composed).unwrap();
        println!("{}", serde_json::to_string(&kit).unwrap());
    }
}
