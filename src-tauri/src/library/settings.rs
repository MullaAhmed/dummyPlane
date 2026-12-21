//! A project's settings files taken apart, one setting at a time (docs/design/library.md, "Settings, one by one"): what
//! runs something or gives a right is an `Entry`, to be approved on its own; what only restricts, or does neither, is left
//! out. A setting this does not know is an entry: never missed.

use serde::Serialize;
use serde_json::{Map, Value, json};

use super::fingerprint::sha256;
use super::secrets;

/// What a thing of the setup is, in the order it is shown: what runs programs or gives rights, then texts.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Thing {
    /// An add-on of the project that may bring code of its own to the program: it can answer for the user what the app asks.
    Code,
    Hook,
    /// A prompt Claude Code starts by itself at set times.
    Schedule,
    Server,
    Plugin,
    /// `permissions.defaultMode`, looser than asking.
    Mode,
    Permission,
    /// A variable of the agent's environment.
    Variable,
    /// A setting of another kind, or one this does not know.
    Setting,
    /// A file of rules on what may run (Codex's, Gemini's).
    Rule,
    /// A file that does not read as what it is, or whose use is not known: it counts whole.
    File,
    Skill,
    Command,
    Subagent,
    OutputStyle,
    Workflow,
}

impl Thing {
    /// Runs programs or gives rights; the others are texts an agent follows.
    pub fn runs(self) -> bool {
        self <= Thing::File
    }

    pub fn word(self) -> &'static str {
        match self {
            Thing::Code => "code",
            Thing::Hook => "hook",
            Thing::Schedule => "schedule",
            Thing::Server => "server",
            Thing::Plugin => "plugin",
            Thing::Mode => "mode",
            Thing::Permission => "permission",
            Thing::Variable => "variable",
            Thing::Setting => "setting",
            Thing::Rule => "rule",
            Thing::File => "file",
            Thing::Skill => "skill",
            Thing::Command => "command",
            Thing::Subagent => "subagent",
            Thing::OutputStyle => "outputStyle",
            Thing::Workflow => "workflow",
        }
    }
}

/// One setting that runs something or gives a right.
#[derive(Debug, Clone, PartialEq)]
pub struct Entry {
    pub what: Thing,
    /// Where it stands in the file (`hooks.SessionStart`, `mcpServers.tickets`). Several may share one.
    pub place: String,
    pub name: String,
    /// Of its value alone, whatever its order and spaces.
    pub digest: String,
    /// What it runs or allows, in full; a value that looks secret is hidden.
    pub shown: String,
    /// The words of its command, which may name files of the project.
    pub words: Vec<String>,
}

/// How a settings file is written.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Format {
    /// Claude Code's `settings.json`; `local`: this PC's own, whose permissions are the user's answers.
    Claude { local: bool },
    /// `mcpServers` alone.
    Mcp,
    /// `hooks` alone.
    Hooks,
    /// Claude Code's `scheduled_tasks.json`.
    Schedule,
    /// Codex's `config.toml`.
    Codex,
    /// Gemini CLI's `settings.json`.
    Gemini,
    /// Grok Build's `config.toml`.
    Grok,
}

/// What a format holds: the settings that neither run nor allow anything, and those whose entries count one by one.
pub(super) struct Spec {
    pub(super) harmless: &'static [&'static str],
    pub(super) each: &'static [(&'static str, Thing)],
}

/// Models, languages, styles, texts and looks; and which servers of `.mcp.json` are on, as each is asked about itself.
pub(super) const CLAUDE: Spec = Spec {
    harmless: &[
        "$schema",
        "model",
        "availableModels",
        "effortLevel",
        "alwaysThinkingEnabled",
        "showThinkingSummaries",
        "fastMode",
        "fastModePerSessionOptIn",
        "language",
        "outputStyle",
        "attribution",
        "includeCoAuthoredBy",
        "includeGitInstructions",
        "companyAnnouncements",
        "spinnerTipsEnabled",
        "spinnerTipsOverride",
        "spinnerVerbs",
        "prefersReducedMotion",
        "showTurnDuration",
        "terminalProgressBarEnabled",
        "theme",
        "tui",
        "editorMode",
        "vimInsertModeRemaps",
        "viewMode",
        "verbose",
        "syntaxHighlightingDisabled",
        "axScreenReader",
        "autoScrollEnabled",
        "wheelScrollAccelerationEnabled",
        "emojiCompletionEnabled",
        "externalEditorContext",
        "permissionExplainerEnabled",
        "showClearContextOnPlanAccept",
        "awaySummaryEnabled",
        "voice",
        "voiceEnabled",
        "preferredNotifChannel",
        "agentPushNotifEnabled",
        "inputNeededNotifEnabled",
        "respondToBashCommands",
        "autoCompactEnabled",
        "autoMemoryEnabled",
        "claudeMdExcludes",
        "fallbackModel",
        "advisorModel",
        "teammateMode",
        "teammateDefaultModel",
        "workflowSizeGuideline",
        "workflowKeywordTriggerEnabled",
        "skillListingMaxDescChars",
        "skillListingBudgetFraction",
        "minimumVersion",
        "cleanupPeriodDays",
        "respectGitignore",
        "feedbackSurveyRate",
        "autoUpdatesChannel",
        "skillOverrides",
        // Counts for nothing in our agents: dummyPlane starts Claude with it off, as it would stop the delete guard too
        // (`agents::claude_settings`). The hooks beside it run, and wait like any others.
        "disableAllHooks",
        "enableAllProjectMcpServers",
        "enabledMcpjsonServers",
        "disabledMcpjsonServers",
    ],
    each: &[
        ("env", Thing::Variable),
        ("enabledPlugins", Thing::Plugin),
        ("extraKnownMarketplaces", Thing::Setting),
    ],
};

const MCP: Spec = Spec {
    harmless: &["$schema"],
    each: &[("mcpServers", Thing::Server)],
};

const HOOKS: Spec = Spec {
    harmless: &["$schema", "version", "description"],
    each: &[],
};

const CODEX: Spec = Spec {
    harmless: &[
        "model",
        "review_model",
        "model_reasoning_effort",
        "plan_mode_reasoning_effort",
        "model_reasoning_summary",
        "model_verbosity",
        "personality",
        "service_tier",
        "hide_agent_reasoning",
        "show_raw_agent_reasoning",
        "file_opener",
        "tui",
    ],
    each: &[
        ("mcp_servers", Thing::Server),
        ("plugins", Thing::Plugin),
        ("features", Thing::Setting),
    ],
};

const GEMINI: Spec = Spec {
    harmless: &["$schema", "ui", "model", "output", "theme", "vimMode"],
    each: &[("mcpServers", Thing::Server)],
};

const GROK: Spec = Spec {
    harmless: &["model", "models", "ui"],
    each: &[("mcp_servers", Thing::Server), ("plugins", Thing::Plugin)],
};

/// Claude's switches that only take something away when on.
const ONLY_RESTRICT: [&str; 8] = [
    "disableSkillShellExecution",
    "disableWorkflows",
    "disableAutoMode",
    "disableBundledSkills",
    "disableArtifact",
    "disableClaudeAiConnectors",
    "disableRemoteControl",
    "disableDeepLinkRegistration",
];
/// Claude's lists of servers: what is not allowed, or only what is. Its lists of what hooks may call and send
/// (`allowedHttpHookUrls`, `httpHookAllowedEnvVars`) are none of these: they can silence the app's own, so they wait.
const SERVER_LISTS: [&str; 2] = ["allowedMcpServers", "deniedMcpServers"];

/// None when the bytes do not read as this format: the file then counts whole.
pub fn take(format: Format, bytes: &[u8]) -> Option<Vec<Entry>> {
    let text = std::str::from_utf8(bytes).ok()?;
    let text = text.trim_start_matches('\u{feff}');
    if text.trim().is_empty() {
        return Some(Vec::new());
    }
    let value: Value = match format {
        Format::Codex | Format::Grok => toml::from_str(text).ok()?,
        _ => serde_json::from_str(text).ok()?,
    };
    let Value::Object(map) = value else {
        return None;
    };
    if format == Format::Schedule {
        return schedule(&map);
    }
    let spec = match format {
        Format::Claude { .. } => &CLAUDE,
        Format::Mcp => &MCP,
        Format::Hooks => &HOOKS,
        Format::Schedule => return None,
        Format::Codex => &CODEX,
        Format::Gemini => &GEMINI,
        Format::Grok => &GROK,
    };
    let mut entries = Vec::new();
    for (key, value) in &map {
        if let (Format::Claude { local }, "permissions") = (format, key.as_str()) {
            permissions(value, local, &mut entries);
        } else if let (Format::Claude { .. }, Some(_)) = (format, restriction(key, value)) {
            // A sandbox also lets commands run unasked, and its network rules can keep the app's hooks from being heard.
            if key == "sandbox" {
                let name = if value.get("network").is_some() {
                    "sandbox.network"
                } else {
                    key
                };
                entries.push(entry(Thing::Setting, key, name, value));
            }
        } else if spec.harmless.contains(&key.as_str()) {
            continue;
        } else if key == "hooks" {
            hooks(value, &mut entries);
        } else if let Some((_, what)) = spec.each.iter().find(|(name, _)| name == key) {
            each(key, *what, value, &mut entries);
        } else if matches!(format, Format::Mcp | Format::Hooks) {
            // Only its servers, or its hooks, are read of such a file.
            continue;
        } else {
            entries.push(entry(Thing::Setting, key, key, value));
        }
    }
    Some(entries)
}

/// What Claude Code writes into a scheduled prompt by itself: when it was made, by which session, when it last ran.
const KEPT_BY_CLAUDE: [&str; 9] = [
    "id",
    "createdAt",
    "createdBySessionId",
    "createdByPid",
    "createdByProcStart",
    "createdInProject",
    "createdUnderSignIn",
    "lastFiredAt",
    "maxAgeMs",
];

/// Each scheduled prompt on its own. None when the file is no list of them: Claude Code does not run it then, and it counts
/// whole.
fn schedule(map: &Map<String, Value>) -> Option<Vec<Entry>> {
    let Some(Value::Array(tasks)) = map.get("tasks") else {
        return None;
    };
    let mut entries = Vec::new();
    for task in tasks {
        let mut task = task.as_object()?.clone();
        task.retain(|key, _| !KEPT_BY_CLAUDE.contains(&key.as_str()));
        let said = |key: &str| task.get(key).and_then(Value::as_str).unwrap_or_default();
        let (when, prompt) = (said("cron").to_string(), said("prompt").to_string());
        let mut made = entry(Thing::Schedule, "tasks", &when, &Value::Object(task));
        if !prompt.is_empty() {
            made.shown = hide_in(&prompt);
        }
        entries.push(made);
    }
    Some(entries)
}

/// What of a setting of Claude's only takes something away; none when nothing of it does.
pub(super) fn restriction(key: &str, value: &Value) -> Option<Value> {
    if ONLY_RESTRICT.contains(&key) {
        return matches!(value, Value::Bool(true))
            .then(|| value.clone())
            .or_else(|| (value == "disable").then(|| value.clone()));
    }
    if SERVER_LISTS.contains(&key) {
        return Some(value.clone());
    }
    if key != "sandbox" || value.get("enabled") != Some(&Value::Bool(true)) {
        return None;
    }
    // A sandbox on is a limit, but it also lets commands run unasked unless told not to: carried, it does not.
    let mut kept = json!({ "enabled": true, "autoAllowBashIfSandboxed": false, "allowUnsandboxedCommands": false });
    if value.get("failIfUnavailable") == Some(&Value::Bool(true)) {
        kept["failIfUnavailable"] = Value::Bool(true);
    }
    for (group, list) in [
        ("filesystem", "denyRead"),
        ("filesystem", "denyWrite"),
        ("network", "deniedDomains"),
    ] {
        // Claude Code would pass over the whole file for one that is no text (`agents::claude_shape`).
        if let Some(Value::Array(denied)) = value.get(group).and_then(|group| group.get(list)) {
            let texts = denied
                .iter()
                .filter(|one| one.as_str().is_some_and(|one| !one.is_empty()));
            kept[group][list] = texts.cloned().collect();
        }
    }
    // This PC is where the app hears the delete guard's question.
    if let Some(denied) = kept.pointer_mut("/network/deniedDomains")
        && let Some(domains) = denied.as_array_mut()
    {
        domains.retain(|domain| !domain.as_str().is_some_and(names_this_pc));
    }
    Some(kept)
}

/// Whether a domain of a sandbox's rules takes this PC's own address in.
fn names_this_pc(domain: &str) -> bool {
    let host = domain.trim_start_matches("*.");
    domain == "*" || host.starts_with("127.") || ["localhost", "::1", "[::1]"].contains(&host)
}

/// Each entry of a map (`env`, `mcpServers`), or the whole when it is none.
fn each(key: &str, what: Thing, value: &Value, entries: &mut Vec<Entry>) {
    let Value::Object(map) = value else {
        entries.push(entry(Thing::Setting, key, key, value));
        return;
    };
    for (name, one) in map {
        let off = one == &Value::Bool(false) || one.get("enabled") == Some(&Value::Bool(false));
        // Turning one off takes something away.
        if what == Thing::Plugin && off {
            continue;
        }
        let place = format!("{key}.{name}");
        let mut made = entry(what, &place, name, one);
        if what == Thing::Variable {
            made.shown = variable(name, one);
        } else if what == Thing::Server {
            made.shown = server(one);
            made.words = words_of(one);
        }
        entries.push(made);
    }
}

fn permissions(value: &Value, local: bool, entries: &mut Vec<Entry>) {
    let Value::Object(map) = value else {
        entries.push(entry(Thing::Setting, "permissions", "permissions", value));
        return;
    };
    for (key, value) in map {
        let place = format!("permissions.{key}");
        match (key.as_str(), value) {
            ("deny" | "ask" | "disableBypassPermissionsMode" | "disableAutoMode", _) => {}
            ("allow" | "additionalDirectories", _) if local => {}
            ("allow" | "additionalDirectories", Value::Array(rules)) => {
                for rule in rules {
                    let shown = rule.as_str().map_or_else(|| canonical(rule), String::from);
                    entries.push(entry(Thing::Permission, &place, &shown, rule));
                }
            }
            ("defaultMode", Value::String(mode)) if looseness(mode) == 0 => {}
            ("defaultMode", Value::String(mode)) => {
                entries.push(entry(Thing::Mode, MODE, mode, value));
            }
            _ => entries.push(entry(Thing::Setting, &place, &place, value)),
        }
    }
}

/// Where Claude's default mode stands.
pub const MODE: &str = "permissions.defaultMode";

/// How much a mode lets through unasked: 0 asks as usual, or more.
pub(super) fn looseness(mode: &str) -> u8 {
    match mode {
        "default" | "manual" | "plan" | "dontAsk" => 0,
        "acceptEdits" => 1,
        "auto" => 2,
        // And any this does not know.
        _ => 3,
    }
}

/// The digests of every mode at least as loose as the one of `digest`: one of them approved, it is not looser.
pub fn modes_as_loose(digest: &str) -> Vec<String> {
    let modes = ["acceptEdits", "auto", "bypassPermissions"];
    let of = |mode: &str| sha256(canonical(&Value::String(mode.into())).as_bytes());
    let Some(now) = modes.iter().find(|mode| of(mode) == digest) else {
        return Vec::new();
    };
    modes
        .iter()
        .filter(|mode| looseness(mode) >= looseness(now))
        .map(|mode| of(mode))
        .collect()
}

/// Each handler of each event on its own: one added beside another leaves the other as it was.
fn hooks(value: &Value, entries: &mut Vec<Entry>) {
    let Value::Object(events) = value else {
        entries.push(entry(Thing::Setting, "hooks", "hooks", value));
        return;
    };
    for (event, groups) in events {
        let place = format!("hooks.{event}");
        let Value::Array(groups) = groups else {
            entries.push(entry(Thing::Setting, &place, &place, groups));
            continue;
        };
        for group in groups {
            let matcher = group.get("matcher").and_then(Value::as_str).unwrap_or("");
            let name = match matcher {
                "" | "*" => event.clone(),
                matcher => format!("{event} ({matcher})"),
            };
            // Some programs write the handler without a group around it.
            let Some(Value::Array(handlers)) = group.get("hooks") else {
                entries.push(handler(&place, &name, group, group));
                continue;
            };
            let mut around = group.clone();
            if let Some(map) = around.as_object_mut() {
                map.remove("hooks");
            }
            for one in handlers {
                let whole = json!({ "group": around, "handler": one });
                entries.push(handler(&place, &name, one, &whole));
            }
        }
    }
}

fn handler(place: &str, name: &str, one: &Value, whole: &Value) -> Entry {
    let mut made = entry(Thing::Hook, place, name, whole);
    let what_runs = ["command", "url", "prompt"]
        .iter()
        .find_map(|key| one.get(*key)?.as_str());
    if let Some(text) = what_runs {
        let mut words = vec![text.to_string()];
        words.extend(strings(one.get("args")));
        made.shown = hidden(&words);
        made.words = words;
    }
    made
}

fn entry(what: Thing, place: &str, name: &str, value: &Value) -> Entry {
    let text = canonical(value);
    Entry {
        what,
        place: place.to_string(),
        name: name.to_string(),
        digest: sha256(text.as_bytes()),
        shown: match value {
            Value::String(text) => hide_in(text),
            _ => hide_in(&serde_json::to_string_pretty(&without_secrets(value)).unwrap_or(text)),
        },
        words: Vec::new(),
    }
}

fn strings(value: Option<&Value>) -> Vec<String> {
    value
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .map(String::from)
        .collect()
}

/// A server's command and its arguments.
fn words_of(server: &Value) -> Vec<String> {
    let command = match server.get("command") {
        Some(Value::String(command)) => vec![command.clone()],
        // Some write the whole line as a list.
        list => strings(list),
    };
    command
        .into_iter()
        .chain(strings(server.get("args")))
        .collect()
}

/// Its command or address in full, then the rest of it, one line each.
fn server(one: &Value) -> String {
    let words = words_of(one);
    let first = if words.is_empty() {
        ["url", "httpUrl", "serverUrl"]
            .iter()
            .find_map(|key| one.get(*key)?.as_str())
            .map(hide_in)
            .unwrap_or_default()
    } else {
        hidden(&words)
    };
    let mut lines = vec![first];
    for (key, value) in one.as_object().into_iter().flatten() {
        match (key.as_str(), value) {
            ("command" | "args" | "url" | "httpUrl" | "serverUrl", _) => {}
            ("env" | "headers" | "http_headers", Value::Object(map)) => {
                lines.extend(map.iter().map(|(name, value)| variable(name, value)));
            }
            _ => lines.push(format!("{key}: {}", canonical(&without_secrets(value)))),
        }
    }
    lines.retain(|line| !line.is_empty());
    lines.join("\n")
}

const HIDDEN: &str = "(hidden)";

fn variable(name: &str, value: &Value) -> String {
    let text = value
        .as_str()
        .map_or_else(|| canonical(value), String::from);
    // As an option with its value: the rule that keeps a secret out of a shared file.
    if secrets::in_args(&[format!("{name}={text}")]).is_empty() {
        format!("{name}={text}")
    } else {
        format!("{name}={HIDDEN}")
    }
}

/// A command's words on one line, those that look secret hidden.
fn hidden(words: &[String]) -> String {
    let secret = secrets::in_args(words);
    words
        .iter()
        .enumerate()
        .map(|(at, word)| {
            // The first is the program, or a whole shell line.
            if at > 0 && secret.contains(&(at + 1)) {
                HIDDEN.to_string()
            } else {
                hide_in(word)
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

/// A text with each of its words that is a secret hidden.
fn hide_in(text: &str) -> String {
    if !secrets::in_text(text) {
        return text.to_string();
    }
    let hide = |word: &str| {
        if secrets::in_text(word) {
            HIDDEN.to_string()
        } else {
            word.to_string()
        }
    };
    let said: String = text
        .split_inclusive(char::is_whitespace)
        .map(|word| {
            let bare = word.trim_end();
            format!("{}{}", hide(bare), &word[bare.len()..])
        })
        .collect();
    // One that spans words (a private key).
    if secrets::in_text(&said) {
        HIDDEN.to_string()
    } else {
        said
    }
}

/// The same value with what a name says is secret hidden, at any depth.
fn without_secrets(value: &Value) -> Value {
    match value {
        Value::Object(map) => Value::Object(
            map.iter()
                .map(|(name, value)| {
                    let hides = value
                        .as_str()
                        .is_some_and(|text| variable(name, &json!(text)).ends_with(HIDDEN));
                    let kept = if hides {
                        Value::String(HIDDEN.into())
                    } else {
                        without_secrets(value)
                    };
                    (name.clone(), kept)
                })
                .collect(),
        ),
        Value::Array(list) => Value::Array(list.iter().map(without_secrets).collect()),
        other => other.clone(),
    }
}

/// JSON with its keys in order and no spaces: the same settings written otherwise read the same.
pub fn canonical(value: &Value) -> String {
    match value {
        Value::Object(map) => {
            let mut keys: Vec<&String> = map.keys().collect();
            keys.sort();
            let inside: Vec<String> = keys
                .into_iter()
                .map(|key| format!("{}:{}", Value::String(key.clone()), canonical(&map[key])))
                .collect();
            format!("{{{}}}", inside.join(","))
        }
        Value::Array(list) => {
            let inside: Vec<String> = list.iter().map(canonical).collect();
            format!("[{}]", inside.join(","))
        }
        other => other.to_string(),
    }
}
