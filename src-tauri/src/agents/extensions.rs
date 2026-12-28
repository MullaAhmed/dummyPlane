//! The skills, plugins, MCP servers and subagents a Claude terminal can use, as
//! its folder and its profile set them up, and one terminal's choice among
//! them, written into its `--settings` file:
//! - a skill off: `skillOverrides: { name: "off" }` (hidden from Claude). It
//!   reaches a skill, a command and a claude.ai skill (`anthropic-skills:<name>`)
//!   but not a plugin's skill, which follows its plugin (checked against Claude
//!   Code 2.1.322);
//! - a plugin on or off: `enabledPlugins: { "name@marketplace": bool }`, which
//!   wins over the user's, project's and local settings;
//! - an MCP server off: `permissions.deny: ["mcp__<name>"]` (its tools are
//!   refused) and `disabledMcpjsonServers` (a project `.mcp.json` server is not
//!   started);
//! - a subagent off: `permissions.deny: ["Agent(<name>)"]`.
//!
//! A fleet reads no MCP configuration but its `--mcp-config` file
//! (`--strict-mcp-config`): the servers its choice leaves on are copied there
//! (`servers_on`).
//!
//! dummyPlane's own MCP server is listed, fixed (`Fixed::Own`), and never
//! turned off. Claude Code's built-in plugins, bundled skills and built-in
//! subagents are not listed: nothing on disk names them (`claude plugin list`
//! says the built-in plugins since 2.1.351, as `…@builtin`, which Library ›
//! Plugins reads).

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};

use super::claude_settings::{HookLimits, config_dir_for};
use super::model_proxy::{Theirs, WINDOW_ENV};
use crate::library::hold::ClaudeHold;
use crate::skills;

/// dummyPlane's MCP server (`mcp_files::config_json`): the fleet's tools.
const OWN_SERVER: &str = "dummyplane";
/// A description longer than this is cut: the panel shows one line of it.
const DESCRIPTION_MAX: usize = 300;

/// Where an item is set up.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Source {
    /// The Claude folder: `~/.claude` or the profile's.
    User,
    /// The project's files: `.claude/` and `.mcp.json`.
    Project,
    /// The project's entry in `.claude.json`, on this machine only.
    Local,
    /// A plugin's skill, MCP server or subagent: on only while its plugin is.
    Plugin,
    /// Claude Code itself: its Chrome server (`claude-in-chrome`).
    Builtin,
    /// The user's claude.ai account: its skills, synced into the Claude folder.
    Synced,
    /// dummyPlane: its own MCP server, and the project's skills it keeps (`.dummyplane/skills/`).
    App,
}

/// Why an item cannot be switched from the panel, though it is listed.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Fixed {
    /// A plugin's skill: `skillOverrides` doesn't reach it; it is on with its plugin.
    Plugin,
    /// dummyPlane's own server: its tools are how the terminal talks to dummyPlane.
    Own,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtensionItem {
    /// What a choice names: a skill or subagent name, a plugin id, a server name.
    pub id: String,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    pub source: Source,
    /// On without the terminal's choice: what the user's own settings give.
    pub enabled: bool,
    /// Listed but not switched here, and why.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fixed: Option<Fixed>,
    /// The plugin that brings it (`name@marketplace`), for a plugin's skill or MCP server.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub plugin: Option<String>,
    /// A project's MCP server the user has not approved, or rejected: Claude asks first, and only the user answers.
    /// Not the same as one switched off, which the user did and a pick may undo.
    #[serde(skip)]
    pub awaiting_approval: bool,
}

impl ExtensionItem {
    fn new(
        id: String,
        name: String,
        description: Option<String>,
        source: Source,
        enabled: bool,
    ) -> Self {
        ExtensionItem {
            id,
            name,
            description,
            source,
            enabled,
            fixed: None,
            plugin: None,
            awaiting_approval: false,
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct ClaudeExtensions {
    pub skills: Vec<ExtensionItem>,
    pub plugins: Vec<ExtensionItem>,
    pub mcp: Vec<ExtensionItem>,
    pub agents: Vec<ExtensionItem>,
}

/// One terminal's changes to the user's setup; empty changes nothing.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ExtensionChoice {
    pub skills_off: Vec<String>,
    pub agents_off: Vec<String>,
    pub mcp_off: Vec<String>,
    pub plugins: BTreeMap<String, bool>,
}

/// The files a terminal's Claude reads its setup from.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Places {
    pub cwd: PathBuf,
    /// The Claude folder: the profile's, `$CLAUDE_CONFIG_DIR`, else `~/.claude`.
    pub config: PathBuf,
    /// `.claude.json`: in the Claude folder when one is set, else in the home folder.
    pub claude_json: PathBuf,
    /// Installed plugins: `$CLAUDE_CODE_PLUGIN_CACHE_DIR`, else `<config>/plugins`.
    pub plugins: PathBuf,
    /// What waits for the user in the project, which no launch gets from here either (`library::hold`).
    pub hold: ClaudeHold,
}

impl Places {
    /// The places of a terminal in `cwd`, with this profile folder (none: the default account).
    pub fn of(cwd: &Path, profile: Option<&Path>) -> Option<Places> {
        let config = config_dir_for(profile)?;
        let set = profile.is_some() || std::env::var_os("CLAUDE_CONFIG_DIR").is_some();
        let claude_json = if set {
            config.join(".claude.json")
        } else {
            let home = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME"))?;
            PathBuf::from(home).join(".claude.json")
        };
        let plugins = std::env::var_os("CLAUDE_CODE_PLUGIN_CACHE_DIR")
            .map(PathBuf::from)
            .unwrap_or_else(|| config.join("plugins"));
        Some(Places {
            cwd: cwd.to_path_buf(),
            config,
            claude_json,
            plugins,
            hold: ClaudeHold::default(),
        })
    }

    /// What these files limit their hooks to.
    pub fn hook_limits(&self) -> HookLimits {
        HookLimits::of(&self.settings())
    }

    /// What these files' `env` says that the model proxy's own must not undo: `NO_PROXY`, each as written, and whether a
    /// window is set for the models Claude Code does not know (here, or in dummyPlane's environment).
    pub fn theirs(&self) -> Theirs {
        let files = self.settings();
        let named = |file: &Value| {
            ["NO_PROXY", "no_proxy"].map(|name| file["env"][name].as_str().map(String::from))
        };
        Theirs {
            no_proxy: files.iter().flat_map(named).flatten().collect(),
            window: files.iter().any(|file| !file["env"][WINDOW_ENV].is_null())
                || std::env::var_os(WINDOW_ENV).is_some(),
        }
    }

    /// The plugins the person switched on in their own settings, by `<name>@<marketplace>`.
    pub fn own_plugins(&self) -> Vec<String> {
        let user = read_json(&self.config.join("settings.json")).unwrap_or_default();
        let enabled = user["enabledPlugins"].as_object().into_iter().flatten();
        enabled
            .filter(|(_, on)| **on != Value::Bool(false))
            .map(|(id, _)| id.clone())
            .collect()
    }

    /// Whether one of these files lists the addresses HTTP hooks may call (`claude_settings::Grants::hooks_listed`).
    pub fn lists_hook_addresses(&self) -> bool {
        self.settings()
            .iter()
            .any(|file| file["allowedHttpHookUrls"].is_array())
    }

    /// Whether the person turns hooks off, in their own settings file or environment.
    pub fn person_turns_hooks_off(&self) -> bool {
        let user = read_json(&self.config.join("settings.json")).unwrap_or_default();
        super::claude_settings::turns_hooks_off(&user, |name| std::env::var(name).ok())
    }

    /// User, project, then local settings: a later file wins.
    fn settings(&self) -> Vec<Value> {
        self.scoped_settings()
            .into_iter()
            .map(|(_, file)| file)
            .collect()
    }

    /// The same files, each with the scope it sets things up for.
    pub(super) fn scoped_settings(&self) -> Vec<(Source, Value)> {
        if let Some(carried) = &self.hold.carried {
            let user = read_json(&self.config.join("settings.json"));
            return user
                .map(|file| (Source::User, file))
                .into_iter()
                .chain([(Source::Project, carried.clone())])
                .collect();
        }
        [
            (self.config.join("settings.json"), Source::User),
            (
                self.cwd.join(".claude").join("settings.json"),
                Source::Project,
            ),
            (
                self.cwd.join(".claude").join("settings.local.json"),
                Source::Local,
            ),
        ]
        .into_iter()
        .filter_map(|(file, source)| Some((source, read_json(&file)?)))
        .collect()
    }
}

/// What a Claude terminal starts on when its launch names none: the `model`
/// its settings give, the project's local file winning over the project's,
/// the project's over the user's. None: Claude's default for the account.
/// Its effort the same way: the `effortLevel` of its settings, and each
/// model's own (`modelSettings.<model>.effortLevel`, where `/effort` keeps a
/// level per model; checked against Claude Code 2.1.345), by the model's name
/// as written.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LaunchDefaults {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub effort: Option<String>,
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub model_efforts: BTreeMap<String, String>,
    /// The `outputStyle` its settings give, the same way; none: Claude's standard style.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub output_style: Option<String>,
    /// The output styles of its folders and of its plugins, beside Claude Code's own (which nothing on disk names).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub output_styles: Vec<OutputStyle>,
    /// The installed plugins that shape how Claude answers with a ruleset of their own (`ANSWER_STYLE_PLUGINS`).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub answer_styles: Vec<AnswerStyle>,
}

/// An output style a terminal can be given: a Markdown file of its project's `.claude/output-styles`, of its
/// Claude folder's `output-styles` or of a plugin's, under the name Claude knows it by: its front matter's `name`,
/// else its file's, and for a plugin's `<plugin>:<name>` (checked against Claude Code 2.1.345).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OutputStyle {
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    pub source: Source,
    /// A plugin's style: the plugin (`name@marketplace`) it comes with. Claude has it only while that plugin is on.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub plugin: Option<String>,
    /// A plugin's style: whether the user's settings turn its plugin on (a terminal's own choice may say otherwise).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub plugin_on: Option<bool>,
}

/// The output styles of a terminal's folders and plugins, sorted by name; the project's wins over the user's of
/// the same name, and a plugin's carries its plugin's name, so it shares none.
fn output_styles(places: &Places, plugins: &[Plugin]) -> Vec<OutputStyle> {
    let mut seen = BTreeSet::new();
    let mut styles = Vec::new();
    let mut folders: Vec<(PathBuf, Source, Option<&Plugin>)> = vec![
        (
            places.cwd.join(".claude").join("output-styles"),
            Source::Project,
            None,
        ),
        (places.config.join("output-styles"), Source::User, None),
    ];
    folders.extend(plugins.iter().filter_map(|p| {
        Some((
            p.root.as_ref()?.join("output-styles"),
            Source::Plugin,
            Some(p),
        ))
    }));
    for (dir, source, plugin) in folders {
        for (name, description) in style_files(&dir) {
            let name = match plugin {
                Some(plugin) => format!("{}:{name}", plugin.name),
                None => name,
            };
            if !valid_name(&name) || !seen.insert(name.clone()) {
                continue;
            }
            styles.push(OutputStyle {
                name,
                description,
                source,
                plugin: plugin.map(|p| p.id.clone()),
                plugin_on: plugin.map(|p| p.enabled),
            });
        }
    }
    styles.sort_by_key(|style| style.name.to_lowercase());
    styles
}

/// Each `<dir>/<name>.md` of an output styles folder: its name (the front matter's, else the file's) and its
/// description.
pub(super) fn style_files(dir: &Path) -> Vec<(String, Option<String>)> {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    entries
        .flatten()
        .filter_map(|entry| {
            let file = entry.path();
            if file.extension().is_none_or(|ext| ext != "md") {
                return None;
            }
            let text = std::fs::read_to_string(&file).ok()?;
            let front = front_matter(&text);
            let name = front
                .get("name")
                .map(|name| name.trim().to_string())
                .filter(|name| !name.is_empty())
                .unwrap_or_else(|| {
                    file.file_stem()
                        .map(|s| s.to_string_lossy().into_owned())
                        .unwrap_or_default()
                });
            Some((name, front.get("description").map(|d| short(d))))
        })
        .collect()
}

/// The plugins dummyPlane offers as answer styles beside Claude's output styles: ones that shape how Claude answers
/// with a ruleset of their own, their skill `skills/<name>/SKILL.md`. Their own session hooks give Claude that same
/// text, but not for one terminal: caveman's keeps its state in the Claude folder, i-have-adhd's waits for a flag
/// file there. Nothing in a plugin's files says it is one, hence the names.
const ANSWER_STYLE_PLUGINS: [&str; 2] = ["caveman", "i-have-adhd"];

/// What an output style starts with when it is a plugin's ruleset, before the plugin's id: `skill:caveman@caveman`.
const SKILL_STYLE: &str = "skill:";

/// A ruleset longer than this is not told to a session: a prompt is no place for a book.
const RULES_MAX: usize = 64 * 1024;

/// A plugin offered as an answer style: its id (`name@marketplace`), its name, what it says of itself, and whether
/// the terminal's settings also turn the plugin itself on: its own hooks then answer beside whatever is chosen.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AnswerStyle {
    pub plugin: String,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub plugin_on: bool,
}

/// What a launch makes of the output style a terminal chose (`ClaudeLaunch::applied_output_style`).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct AppliedStyle {
    /// The `outputStyle` its settings file names, over Claude's own settings; none: Claude's own decide.
    pub named: Option<String>,
    /// A plugin's ruleset, told after its role's prompt.
    pub rules: Option<String>,
}

/// A style of Claude's is named as it is. A plugin's ruleset (`skill:<id>`) is read from the plugin and told to the
/// session, over Claude's standard style so that no style of its settings answers beside it. A plugin gone since
/// (or a session with no Claude folder to read it from) leaves the launch as if no style were chosen.
pub fn applied_style(places: Option<&Places>, style: Option<&str>) -> AppliedStyle {
    let Some(style) = style else {
        return AppliedStyle::default();
    };
    let Some(plugin) = answer_style_plugin(style) else {
        return AppliedStyle {
            named: Some(style.to_string()),
            rules: None,
        };
    };
    match places.and_then(|places| answer_style_rules(places, plugin)) {
        Some(rules) => AppliedStyle {
            named: Some("default".to_string()),
            rules: Some(rules),
        },
        None => AppliedStyle::default(),
    }
}

/// The plugin an output style names when it is a plugin's ruleset (`skill:<id>`); none for a style of Claude's.
pub fn answer_style_plugin(style: &str) -> Option<&str> {
    style
        .strip_prefix(SKILL_STYLE)
        .map(str::trim)
        .filter(|id| !id.is_empty())
}

/// Where an installed plugin's files are, whatever project it was installed for: the install that applies to this
/// folder, else the last one recorded. Its ruleset is only read, so which plugins the folder loads does not matter.
fn plugin_root_anywhere(places: &Places, id: &str) -> Option<PathBuf> {
    let installed = read_json(&places.plugins.join("installed_plugins.json"))?;
    let record = installed.get("plugins")?.get(id)?;
    let installs: Vec<&Value> = match record {
        Value::Array(list) => list.iter().collect(),
        other => vec![other],
    };
    let install = installs
        .iter()
        .find(|install| applies(install, &places.cwd))
        .or(installs.last())?;
    install
        .get("installPath")
        .and_then(Value::as_str)
        .map(PathBuf::from)
}

/// An answer-style plugin's name, its folder and its ruleset as written; none for any other plugin, or one whose
/// ruleset cannot be read.
fn answer_style_file(places: &Places, id: &str) -> Option<(String, PathBuf, String)> {
    let name = id.split('@').next()?;
    if !ANSWER_STYLE_PLUGINS.contains(&name) {
        return None;
    }
    let root = plugin_root_anywhere(places, id)?;
    let text = std::fs::read_to_string(root.join("skills").join(name).join("SKILL.md")).ok()?;
    Some((name.to_string(), root, text))
}

/// A Markdown file's text after its front matter, if it has one.
fn without_front_matter(text: &str) -> &str {
    let text = text.trim_start_matches('\u{feff}');
    let Some(rest) = text.strip_prefix("---") else {
        return text;
    };
    let mut at = text.len() - rest.len();
    for line in rest.split_inclusive('\n') {
        at += line.len();
        // The opening line is the rest of `---`; the next line that is `---` alone closes the block.
        if at > 3 + line.len() && line.trim_end() == "---" {
            return &text[at..];
        }
    }
    text
}

/// The installed answer-style plugins, by name: what the Output style choice offers beside Claude's styles.
/// `plugins`: the ones this terminal's folder loads, to say which of them its settings turn on.
fn answer_styles(places: &Places, plugins: &[Plugin]) -> Vec<AnswerStyle> {
    let installed = read_json(&places.plugins.join("installed_plugins.json"));
    let records = installed
        .as_ref()
        .and_then(|i| i.get("plugins"))
        .and_then(Value::as_object);
    let mut styles: Vec<AnswerStyle> = records
        .into_iter()
        .flatten()
        .filter_map(|(id, _)| {
            let (name, root, text) = answer_style_file(places, id)?;
            // What the plugin says of itself, else what its ruleset does.
            let manifest = read_json(&root.join(".claude-plugin").join("plugin.json"));
            let description = manifest
                .as_ref()
                .and_then(|m| m.get("description")?.as_str().map(short))
                .filter(|said| !said.is_empty())
                .or_else(|| front_matter(&text).get("description").map(|d| short(d)))
                .filter(|said| !said.is_empty());
            Some(AnswerStyle {
                plugin: id.clone(),
                name,
                description,
                plugin_on: plugins.iter().any(|p| &p.id == id && p.enabled),
            })
        })
        .collect();
    styles.sort_by_key(|style| style.name.to_lowercase());
    styles
}

/// What a session that chose this plugin's ruleset is told after its role's prompt: the rules as the plugin wrote
/// them, for this session alone (nothing of the plugin is switched on, nothing is written in the Claude folder).
/// None when the plugin is gone, is no answer style, or its ruleset is empty or too long.
pub fn answer_style_rules(places: &Places, id: &str) -> Option<String> {
    let (name, _, text) = answer_style_file(places, id)?;
    let rules = without_front_matter(&text).trim();
    if rules.is_empty() || rules.len() > RULES_MAX {
        return None;
    }
    Some(format!(
        "The \"{name}\" answer style is on for this session: it was chosen for this terminal in dummyPlane. \
         Its rules below apply to every response.\n\n{rules}\n"
    ))
}

/// A session's prompt with its answer style's rules after it.
pub fn with_answer_style(prompt: &str, rules: Option<&str>) -> String {
    match rules {
        Some(rules) => format!("{}\n\n{rules}", prompt.trim_end()),
        None => prompt.to_string(),
    }
}

pub fn launch_defaults(places: &Places) -> LaunchDefaults {
    /// A setting's text, trimmed: a blank or non-text value names nothing.
    fn named(file: &Value, key: &str) -> Option<String> {
        let value = file.get(key)?.as_str()?.trim();
        (!value.is_empty()).then(|| value.to_string())
    }
    let scoped = places.scoped_settings();
    let plugins = installed_plugins(places, &scoped);
    let first = |key: &str| scoped.iter().rev().find_map(|(_, file)| named(file, key));
    // The user's file first: a narrower scope's level for a model replaces it.
    let mut model_efforts = BTreeMap::new();
    for (_, file) in &scoped {
        let Some(models) = file.get("modelSettings").and_then(Value::as_object) else {
            continue;
        };
        for (model, settings) in models {
            if let Some(effort) = named(settings, "effortLevel") {
                model_efforts.insert(model.clone(), effort);
            }
        }
    }
    LaunchDefaults {
        model: first("model"),
        effort: first("effortLevel"),
        model_efforts,
        output_style: first("outputStyle"),
        output_styles: output_styles(places, &plugins),
        answer_styles: answer_styles(places, &plugins),
    }
}

pub(super) fn read_json(file: &Path) -> Option<Value> {
    let text = std::fs::read_to_string(file).ok()?;
    serde_json::from_str(text.trim_start_matches('\u{feff}')).ok()
}

/// Everything a terminal with these places can use, each kind sorted by name.
pub fn list(places: &Places) -> ClaudeExtensions {
    let scoped = places.scoped_settings();
    let settings: Vec<Value> = scoped.iter().map(|(_, file)| file.clone()).collect();
    let claude_json = read_json(&places.claude_json).unwrap_or(Value::Null);
    let installed = installed_plugins(places, &scoped);
    let mut found = ClaudeExtensions {
        skills: skills(places, &settings, &claude_json, &installed),
        plugins: plugins(&installed),
        mcp: mcp_servers(places, &settings, &claude_json, &installed),
        agents: agents(places, &settings, &installed),
    };
    for items in [
        &mut found.skills,
        &mut found.plugins,
        &mut found.mcp,
        &mut found.agents,
    ] {
        items.sort_by_key(|item| item.name.to_lowercase());
    }
    found
}

// ---------------------------------------------------------------- skills

/// The skills Claude lists for a terminal, each once:
/// - the user's and the project's `skills/<name>/SKILL.md` (the user's wins);
/// - their `commands/<name>.md`, which Claude lists as skills, unless a skill
///   has the name;
/// - the claude.ai account's skills, synced into `skills/synced/<org>_<account>/`,
///   which Claude names `anthropic-skills:<name>`;
/// - the project's own, in `.dummyplane/skills/`, `dummyplane:<name>`, from
///   dummyPlane (`Source::App`);
/// - each plugin's skills and commands, `<plugin>:<name>`, fixed: they follow
///   their plugin.
fn skills(
    places: &Places,
    settings: &[Value],
    claude_json: &Value,
    plugins: &[Plugin],
) -> Vec<ExtensionItem> {
    let overrides = merged_object(settings, "skillOverrides");
    let off = |key: &str| overrides.get(key).and_then(Value::as_str) == Some("off");
    let mut seen = BTreeSet::new();
    let mut items = Vec::new();
    let mut push = |item: ExtensionItem, items: &mut Vec<ExtensionItem>| {
        if seen.insert(item.id.clone()) {
            items.push(item);
        }
    };
    let folders = [
        (places.config.clone(), Source::User),
        (places.cwd.join(".claude"), Source::Project),
    ];
    for (folder, source) in &folders {
        for (name, description) in skill_folders(&folder.join("skills")) {
            let enabled = !off(&name);
            push(
                ExtensionItem::new(name.clone(), name, description, *source, enabled),
                &mut items,
            );
        }
    }
    for (folder, source) in &folders {
        for (name, description) in command_files(&folder.join("commands")) {
            let enabled = !off(&name);
            push(
                ExtensionItem::new(name.clone(), name, description, *source, enabled),
                &mut items,
            );
        }
    }
    if let Some(bucket) = synced_skills_dir(places, claude_json) {
        for (name, description) in skill_folders(&bucket) {
            // Either spelling turns it off: Claude checks the namespaced name and the bare one.
            let id = format!("{SYNCED_SKILLS}:{name}");
            let enabled = !off(&id) && !off(&name);
            push(
                ExtensionItem::new(id, name, description, Source::Synced, enabled),
                &mut items,
            );
        }
    }
    // The project's own skills (`.dummyplane/skills/`), which a launch gives as a plugin of its session
    // (`skills::session_plugin`): named as Claude names them there, switched like any other skill, since what is on is
    // what the launch copies.
    if let Some(project) = skills::project_for_cwd(&places.cwd) {
        for skill in skills::list_source(&project, skills::Source::Dummyplane).0 {
            let id = skills::plugin_skill_id(&skill.name);
            let description = (!skill.description.is_empty()).then_some(skill.description);
            let enabled = !off(&id);
            push(
                ExtensionItem::new(id.clone(), id, description, Source::App, enabled),
                &mut items,
            );
        }
    }
    for plugin in plugins {
        let Some(root) = &plugin.root else {
            continue;
        };
        let (skill_dirs, command_paths) = plugin_skill_paths(plugin.manifest.as_ref(), root);
        let found = skill_dirs
            .iter()
            .flat_map(|dir| skill_folders(dir))
            .chain(command_paths.iter().flat_map(|path| command_files(path)));
        for (name, description) in found {
            let mut item = ExtensionItem::new(
                format!("{}:{name}", plugin.name),
                format!("{}:{name}", plugin.name),
                description,
                Source::Plugin,
                plugin.enabled,
            );
            item.fixed = Some(Fixed::Plugin);
            item.plugin = Some(plugin.id.clone());
            push(item, &mut items);
        }
    }
    items
}

/// What Claude calls the claude.ai account's skills: `anthropic-skills:<name>`.
const SYNCED_SKILLS: &str = "anthropic-skills";

/// The folder of the signed-in account's synced skills, as `.claude.json`'s
/// `oauthAccount` names it: `<config>/skills/synced/<organization>_<account>`.
fn synced_skills_dir(places: &Places, claude_json: &Value) -> Option<PathBuf> {
    let account = claude_json.get("oauthAccount")?;
    let organization = account.get("organizationUuid")?.as_str()?;
    let user = account.get("accountUuid")?.as_str()?;
    let bucket = format!("{organization}_{user}");
    // Two ids, never a path: anything else names no folder.
    let plain =
        |id: &str| !id.is_empty() && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
    if !plain(organization) || !plain(user) {
        return None;
    }
    Some(places.config.join("skills").join("synced").join(bucket))
}

/// The path a plugin's manifest names, when it stays inside the plugin: no root, no drive, no `..`.
pub(super) fn inside(root: &Path, path: &str) -> Option<PathBuf> {
    let plain = !path.is_empty()
        && !path.split(['/', '\\']).any(|part| part == "..")
        && Path::new(path).components().all(|part| {
            matches!(
                part,
                std::path::Component::Normal(_) | std::path::Component::CurDir
            )
        });
    plain.then(|| root.join(path))
}

/// A plugin's skill folders and command paths: `skills/` and `commands/`, plus
/// those its manifest adds (`"skills"`, `"commands"`: a path or a list of them).
pub(super) fn plugin_skill_paths(
    manifest: Option<&Value>,
    root: &Path,
) -> (Vec<PathBuf>, Vec<PathBuf>) {
    let extra = |key: &str| -> Vec<PathBuf> {
        let listed: Vec<&str> = match manifest.and_then(|m| m.get(key)) {
            Some(Value::String(path)) => vec![path.as_str()],
            Some(Value::Array(paths)) => paths.iter().filter_map(Value::as_str).collect(),
            _ => Vec::new(),
        };
        listed
            .into_iter()
            .filter_map(|path| inside(root, path))
            .collect()
    };
    let mut skills = vec![root.join("skills")];
    skills.extend(extra("skills"));
    let mut commands = vec![root.join("commands")];
    commands.extend(extra("commands"));
    skills.dedup();
    commands.dedup();
    (skills, commands)
}

/// Each `<dir>/<folder>/SKILL.md`: its name (the front matter's, else the
/// folder's) and its description.
pub(super) fn skill_folders(dir: &Path) -> Vec<(String, Option<String>)> {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut found: Vec<(String, Option<String>)> = entries
        .flatten()
        .filter_map(|entry| {
            let text = std::fs::read_to_string(entry.path().join("SKILL.md")).ok()?;
            let front = front_matter(&text);
            let name = front
                .get("name")
                .cloned()
                .unwrap_or_else(|| entry.file_name().to_string_lossy().into_owned());
            Some((name, front.get("description").map(|d| short(d))))
        })
        .collect();
    found.sort();
    found
}

/// Each command of a `commands` folder (or the one file a plugin's manifest
/// names): `<name>.md`, named after its file, described by its front matter or
/// its first line. A `README.md` documents the folder: it is no command.
pub(super) fn command_files(path: &Path) -> Vec<(String, Option<String>)> {
    let files: Vec<PathBuf> = if path.is_file() {
        vec![path.to_path_buf()]
    } else {
        let Ok(entries) = std::fs::read_dir(path) else {
            return Vec::new();
        };
        entries.flatten().map(|entry| entry.path()).collect()
    };
    let mut found: Vec<(String, Option<String>)> = files
        .into_iter()
        .filter(|file| file.is_file() && file.extension().is_some_and(|ext| ext == "md"))
        .filter_map(|file| {
            let name = file.file_stem()?.to_string_lossy().into_owned();
            if name.eq_ignore_ascii_case("readme") || name.is_empty() {
                return None;
            }
            let text = std::fs::read_to_string(&file).ok()?;
            let front = front_matter(&text);
            let description = front
                .get("description")
                .map(|d| short(d))
                .or_else(|| first_line(&text));
            Some((name, description))
        })
        .collect();
    found.sort();
    found
}

/// The first line of a Markdown file's body, its heading marks dropped.
fn first_line(text: &str) -> Option<String> {
    let text = text.trim_start_matches('\u{feff}');
    let body = match text.strip_prefix("---") {
        Some(rest) => rest.split_once("\n---").map_or("", |(_, body)| body),
        None => text,
    };
    body.lines()
        .map(|line| line.trim().trim_start_matches('#').trim())
        .find(|line| !line.is_empty())
        .map(short)
}

// ---------------------------------------------------------------- subagents

fn agents(places: &Places, settings: &[Value], plugins: &[Plugin]) -> Vec<ExtensionItem> {
    let denied = denied_rules(settings);
    let mut seen = BTreeSet::new();
    let mut items = Vec::new();
    // A project's subagent wins over the user's of the same name. A plugin's is
    // `<plugin>:<name>`, the name Claude lists it under, and is on only with its plugin.
    let mut folders: Vec<(PathBuf, Source, Option<&Plugin>)> = vec![
        (
            places.cwd.join(".claude").join("agents"),
            Source::Project,
            None,
        ),
        (places.config.join("agents"), Source::User, None),
    ];
    folders.extend(
        plugins
            .iter()
            .filter_map(|p| Some((p.root.as_ref()?.join("agents"), Source::Plugin, Some(p)))),
    );
    for (dir, source, plugin) in folders {
        for (name, description) in agent_files(&dir) {
            let id = match plugin {
                Some(plugin) => format!("{}:{name}", plugin.name),
                None => name,
            };
            if id.is_empty() || !seen.insert(id.clone()) {
                continue;
            }
            let enabled = plugin.is_none_or(|p| p.enabled)
                && !denied.contains(&format!("Agent({id})"))
                && !denied.contains(&format!("Task({id})"));
            items.push(ExtensionItem::new(
                id.clone(),
                id,
                description,
                source,
                enabled,
            ));
        }
    }
    items
}

/// Each subagent of an `agents` folder: its name (the front matter's, else the file's) and its description.
pub(super) fn agent_files(dir: &Path) -> Vec<(String, Option<String>)> {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    entries
        .flatten()
        .filter_map(|entry| {
            let file = entry.path();
            if file.extension().is_none_or(|ext| ext != "md") {
                return None;
            }
            let text = std::fs::read_to_string(&file).ok()?;
            let front = front_matter(&text);
            // A subagent is described in its front matter; a file with none (a README) is not one.
            if front.is_empty() {
                return None;
            }
            let fallback = file
                .file_stem()
                .map(|s| s.to_string_lossy().into_owned())
                .unwrap_or_default();
            let name = front.get("name").cloned().unwrap_or(fallback);
            Some((name, front.get("description").map(|d| short(d))))
        })
        .collect()
}

// ---------------------------------------------------------------- plugins

/// A plugin installed for the user or for this project.
pub(super) struct Plugin {
    /// `name@marketplace`.
    id: String,
    /// The name its skills, subagents and MCP tools carry (`stripe`).
    name: String,
    /// Its install folder (`${CLAUDE_PLUGIN_ROOT}`), when the record names one.
    root: Option<PathBuf>,
    /// Its manifest, `.claude-plugin/plugin.json`.
    pub(super) manifest: Option<Value>,
    source: Source,
    /// On in the user's, project's or local settings.
    enabled: bool,
}

/// The marketplace Claude files a plugin under when it sits in a `skills` folder.
const SKILLS_DIR: &str = "skills-dir";

/// The plugins Claude loads for a terminal, as `claude plugin list` shows them:
/// - one installed for the user or for this project;
/// - one installed for another project that a settings file here names in
///   `enabledPlugins`: Claude loads it from the cache all the same;
/// - a folder of the user's or the project's `skills` folder that holds a
///   `.claude-plugin/plugin.json`: `<name>@skills-dir`, on unless a setting
///   turns it off.
fn installed_plugins(places: &Places, settings: &[(Source, Value)]) -> Vec<Plugin> {
    let files: Vec<Value> = settings.iter().map(|(_, file)| file.clone()).collect();
    let enabled = merged_object(&files, "enabledPlugins");
    // The scope of the last file that names a plugin: where its switch is.
    let named_in = |id: &str| {
        settings
            .iter()
            .rev()
            .find(|(_, file)| file.get("enabledPlugins").and_then(|e| e.get(id)).is_some())
            .map(|(source, _)| *source)
    };
    let mut found = Vec::new();
    let installed = read_json(&places.plugins.join("installed_plugins.json"));
    let records = installed
        .as_ref()
        .and_then(|i| i.get("plugins"))
        .and_then(Value::as_object);
    for (id, record) in records.into_iter().flatten() {
        // Version 2 keeps a list of installs per plugin, version 1 one install.
        let installs: Vec<&Value> = match record {
            Value::Array(list) => list.iter().collect(),
            other => vec![other],
        };
        let (install, source) = match installs.iter().find(|i| applies(i, &places.cwd)) {
            Some(install) => (*install, install_scope(install)),
            None => match (named_in(id), installs.first()) {
                (Some(source), Some(install)) => (*install, source),
                _ => continue,
            },
        };
        let root = install
            .get("installPath")
            .and_then(Value::as_str)
            .map(PathBuf::from);
        let on = enabled.get(id).and_then(Value::as_bool).unwrap_or(false);
        found.push(Plugin::at(id, root, source, on));
    }
    for (dir, source) in [
        (places.config.join("skills"), Source::User),
        (places.cwd.join(".claude").join("skills"), Source::Project),
    ] {
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let root = entry.path();
            let Some(manifest) = read_json(&root.join(".claude-plugin").join("plugin.json")) else {
                continue;
            };
            let name = manifest
                .get("name")
                .and_then(Value::as_str)
                .map(String::from)
                .unwrap_or_else(|| entry.file_name().to_string_lossy().into_owned());
            let id = format!("{name}@{SKILLS_DIR}");
            // The user's folder wins over a project's of the same name, as its skills do.
            if found.iter().any(|p: &Plugin| p.id == id) {
                continue;
            }
            let on = enabled.get(&id).and_then(Value::as_bool).unwrap_or(true);
            found.push(Plugin::at(&id, Some(root), source, on));
        }
    }
    found
}

/// The version of the plugin `id` that Claude loads in these places, as its install record says it; none when it is not
/// installed here (`installed_plugins` has the rule).
pub fn installed_version(places: &Places, id: &str) -> Option<String> {
    let installed = read_json(&places.plugins.join("installed_plugins.json"))?;
    let record = installed.get("plugins")?.get(id)?;
    let installs: Vec<&Value> = match record {
        Value::Array(list) => list.iter().collect(),
        other => vec![other],
    };
    let named = || {
        places
            .settings()
            .iter()
            .any(|file| file.get("enabledPlugins").and_then(|e| e.get(id)).is_some())
    };
    let install = installs
        .iter()
        .find(|install| applies(install, &places.cwd))
        .or_else(|| installs.first().filter(|_| named()))?;
    let version = install.get("version").and_then(Value::as_str);
    Some(version.unwrap_or("unknown").to_string())
}

fn install_scope(install: &Value) -> Source {
    match install.get("scope").and_then(Value::as_str) {
        Some("project") => Source::Project,
        Some("local") => Source::Local,
        _ => Source::User,
    }
}

impl Plugin {
    /// A plugin installed in `root`, named as its manifest says, else as its id does.
    pub(super) fn at(id: &str, root: Option<PathBuf>, source: Source, enabled: bool) -> Plugin {
        let manifest = root
            .as_ref()
            .and_then(|root| read_json(&root.join(".claude-plugin").join("plugin.json")));
        let name = manifest
            .as_ref()
            .and_then(|m| m.get("name")?.as_str().map(String::from))
            .unwrap_or_else(|| id.split('@').next().unwrap_or(id).to_string());
        Plugin {
            id: id.to_string(),
            name,
            root,
            manifest,
            source,
            enabled,
        }
    }
}

fn plugins(plugins: &[Plugin]) -> Vec<ExtensionItem> {
    plugins
        .iter()
        .map(|plugin| {
            ExtensionItem::new(
                plugin.id.clone(),
                plugin.name.clone(),
                plugin
                    .manifest
                    .as_ref()
                    .and_then(|m| m.get("description")?.as_str().map(short)),
                plugin.source,
                plugin.enabled,
            )
        })
        .collect()
}

/// A plugin's MCP servers: its `.mcp.json`, or the manifest's `mcpServers`
/// (inline, or the path of a file in the plugin). A file lists them under
/// `mcpServers`, or at its top level, as Linear's plugin does.
fn plugin_servers(plugin: &Plugin) -> Map<String, Value> {
    match &plugin.root {
        Some(root) => plugin_servers_in(root, plugin.manifest.as_ref()),
        None => Map::new(),
    }
}

/// `plugin_servers` of a folder and its manifest, Claude's or Codex's.
pub(super) fn plugin_servers_in(root: &Path, manifest: Option<&Value>) -> Map<String, Value> {
    let from_file = |file: &Path| {
        let Some(Value::Object(top)) = read_json(file) else {
            return Map::new();
        };
        match top.get("mcpServers") {
            Some(Value::Object(servers)) => servers.clone(),
            Some(_) => Map::new(),
            None => top
                .into_iter()
                .filter(|(_, server)| server.is_object())
                .collect(),
        }
    };
    let mut servers = from_file(&root.join(".mcp.json"));
    match manifest.and_then(|m| m.get("mcpServers")) {
        Some(Value::Object(inline)) => servers.extend(inline.clone()),
        Some(Value::String(file)) => {
            if let Some(file) = inside(root, file) {
                servers.extend(from_file(&file));
            }
        }
        _ => {}
    }
    servers
}

/// An install counts for a terminal when it is the user's, or its project's.
pub(super) fn applies(install: &Value, cwd: &Path) -> bool {
    match install.get("scope").and_then(Value::as_str) {
        Some("user") | Some("managed") | None => true,
        Some(_) => install
            .get("projectPath")
            .and_then(Value::as_str)
            .is_some_and(|project| same_path(Path::new(project), cwd)),
    }
}

// ---------------------------------------------------------------- MCP servers

/// The servers a terminal's Claude starts: the configured ones (`mcp_entries`),
/// Claude in Chrome once `.claude.json` says whether it is on by default (its
/// tools, `mcp__claude-in-chrome__…`, are denied like any server's), and
/// dummyPlane's own, which every Claude terminal it starts gets and keeps.
fn mcp_servers(
    places: &Places,
    settings: &[Value],
    claude_json: &Value,
    plugins: &[Plugin],
) -> Vec<ExtensionItem> {
    let mut items: Vec<ExtensionItem> = mcp_entries(places, settings, claude_json, plugins)
        .into_iter()
        .map(|entry| entry.item)
        .collect();
    let taken = |items: &[ExtensionItem], id: &str| {
        items.iter().any(|item| item.id.eq_ignore_ascii_case(id))
    };
    if let Some(on) = claude_json
        .get("claudeInChromeDefaultEnabled")
        .and_then(Value::as_bool)
        && !taken(&items, CHROME_SERVER)
    {
        let denied = denied_rules(settings).contains(&format!("mcp__{CHROME_SERVER}"));
        items.push(ExtensionItem::new(
            CHROME_SERVER.into(),
            CHROME_SERVER.into(),
            None,
            Source::Builtin,
            on && !denied,
        ));
    }
    let mut own = ExtensionItem::new(
        OWN_SERVER.into(),
        OWN_SERVER.into(),
        None,
        Source::App,
        true,
    );
    own.fixed = Some(Fixed::Own);
    items.push(own);
    items
}

/// Claude Code's own Chrome server, as its tools name it.
const CHROME_SERVER: &str = "claude-in-chrome";

/// An MCP server as the panel lists it, with what starts it.
struct McpEntry<'a> {
    item: ExtensionItem,
    /// Its definition, as written: it can hold secrets (headers, environment),
    /// so it goes into a fleet's `--mcp-config` file and nowhere else.
    server: Value,
    /// The plugin that brings it, for a plugin's server.
    plugin: Option<&'a Plugin>,
    /// Off for this project in `.claude.json` (`disabledMcpServers`), whatever its plugin.
    switched_off: bool,
}

fn mcp_entries<'a>(
    places: &Places,
    settings: &[Value],
    claude_json: &Value,
    plugins: &'a [Plugin],
) -> Vec<McpEntry<'a>> {
    let project_entry = claude_json
        .get("projects")
        .and_then(Value::as_object)
        .and_then(|projects| {
            projects
                .iter()
                .find(|(path, _)| same_path(Path::new(path), &places.cwd))
                .map(|(_, entry)| entry)
        });
    let entry_list = |key: &str| -> BTreeSet<String> {
        project_entry
            .and_then(|e| e.get(key))
            .and_then(Value::as_array)
            .map(|a| {
                a.iter()
                    .filter_map(Value::as_str)
                    .map(String::from)
                    .collect()
            })
            .unwrap_or_default()
    };
    let switched_off = entry_list("disabledMcpServers");
    let mut rejected = entry_list("disabledMcpjsonServers");
    rejected.extend(merged_list(settings, "disabledMcpjsonServers"));
    let mut approved = entry_list("enabledMcpjsonServers");
    approved.extend(merged_list(settings, "enabledMcpjsonServers"));
    let approve_all = settings
        .iter()
        .rev()
        .find_map(|s| s.get("enableAllProjectMcpServers")?.as_bool())
        .unwrap_or(false);

    let project_file = (!places.hold.no_servers)
        .then(|| read_json(&places.cwd.join(".mcp.json")))
        .flatten();
    let scopes: [(Option<&Value>, Source); 3] = [
        (
            project_entry.and_then(|e| e.get("mcpServers")),
            Source::Local,
        ),
        (
            project_file.as_ref().and_then(|f| f.get("mcpServers")),
            Source::Project,
        ),
        (claude_json.get("mcpServers"), Source::User),
    ];
    // Local wins over project, project over user: one server per name.
    let mut seen = BTreeSet::new();
    let mut items = Vec::new();
    for (servers, source) in scopes {
        let Some(servers) = servers.and_then(Value::as_object) else {
            continue;
        };
        for (name, server) in servers {
            let waits = source == Source::Project && places.hold.servers.contains(name);
            if name.eq_ignore_ascii_case(OWN_SERVER) || waits || !seen.insert(name.clone()) {
                continue;
            }
            let awaiting = source == Source::Project
                && (rejected.contains(name) || !(approve_all || approved.contains(name)));
            let enabled = !switched_off.contains(name) && !awaiting;
            let mut item = ExtensionItem::new(
                name.clone(),
                name.clone(),
                Some(server_summary(server)),
                source,
                enabled,
            );
            item.awaiting_approval = awaiting;
            items.push(McpEntry {
                item,
                server: server.clone(),
                plugin: None,
                switched_off: switched_off.contains(name),
            });
        }
    }
    // Claude skips a plugin's server that starts the same as one of the user's own that is on.
    let own: BTreeSet<String> = items
        .iter()
        .filter(|entry| entry.item.enabled)
        .filter_map(|entry| server_signature(&entry.server))
        .collect();
    // A plugin's server: its tools are `mcp__plugin_<plugin>_<server>__…`, so
    // that prefix is its id, the name a deny rule takes; on only with its plugin.
    for plugin in plugins {
        for (name, server) in plugin_servers(plugin) {
            let id = format!("{PLUGIN_SERVER}{}_{name}", plugin.name);
            let duplicate = server_signature(&server).is_some_and(|s| own.contains(&s));
            if duplicate || !seen.insert(id.clone()) {
                continue;
            }
            let off = switched_off.contains(&id)
                || switched_off.contains(&format!("plugin:{}:{name}", plugin.name));
            let description = Some(format!("{} · {}", plugin.name, server_summary(&server)));
            let mut item = ExtensionItem::new(
                id,
                name,
                description,
                Source::Plugin,
                plugin.enabled && !off,
            );
            item.plugin = Some(plugin.id.clone());
            items.push(McpEntry {
                item,
                server,
                plugin: Some(plugin),
                switched_off: off,
            });
        }
    }
    items
}

/// The MCP servers a fleet's session gets besides dummyPlane's own, by the
/// names their tools carry: the ones its MCP tab leaves on. A fleet starts with
/// `--strict-mcp-config`, which reads no configuration but its `--mcp-config`
/// file and drops plugins' servers too, so their definitions are copied there.
/// A plugin's server also goes when the choice turns its plugin off. One whose
/// definition needs a plugin variable this cannot fill is left out.
pub fn servers_on(places: &Places, choice: Option<&ExtensionChoice>) -> Map<String, Value> {
    let scoped = places.scoped_settings();
    let settings: Vec<Value> = scoped.iter().map(|(_, file)| file.clone()).collect();
    let claude_json = read_json(&places.claude_json).unwrap_or(Value::Null);
    let installed = installed_plugins(places, &scoped);
    let turned_off = |id: &str| choice.is_some_and(|c| c.mcp_off.iter().any(|name| name == id));
    let mut servers = Map::new();
    for entry in mcp_entries(places, &settings, &claude_json, &installed) {
        let id = entry.item.id;
        // On in the panel (a plugin's server, with its plugin on in the settings), and,
        // for a plugin's, its plugin not turned off by the choice: nothing shown off loads.
        let plugin_off = entry
            .plugin
            .is_some_and(|plugin| choice.and_then(|c| c.plugins.get(&plugin.id)) == Some(&false));
        let on = entry.item.enabled && !plugin_off;
        if !on || turned_off(&id) || id.eq_ignore_ascii_case(OWN_SERVER) {
            continue;
        }
        let server = match entry.plugin {
            Some(plugin) => match with_plugin_paths(&entry.server, plugin, places) {
                Some(server) => server,
                None => {
                    log::warn!("MCP server {id} left out of the fleet: it needs a plugin setting");
                    continue;
                }
            },
            None => entry.server,
        };
        servers.insert(id, server);
    }
    servers
}

/// The MCP servers a sub-agent with an MCP pick gets besides dummyPlane's own
/// (`agents::extras`), read alone as a fleet's (`--strict-mcp-config`): the
/// picked ones, even one the user switched off, but never a project's server the
/// user has not approved; and the servers of the plugins it keeps (`plugin_on`: the
/// plugin's id and whether the user's settings turn it on), a server switched off in
/// `.claude.json` only when the plugin is not named (`plugin_named`: by the pick or the panel).
/// A plugin's server whose definition needs a plugin setting this cannot fill
/// is refused, not left out: the sub-agent would lose it unsaid.
pub fn servers_picked(
    places: &Places,
    picked: &BTreeSet<String>,
    plugin_on: &dyn Fn(&str, bool) -> bool,
    plugin_named: &dyn Fn(&str) -> bool,
) -> Result<Map<String, Value>, String> {
    let (servers, unfilled) = servers_kept(places, picked, plugin_on, plugin_named);
    match unfilled.first() {
        None => Ok(servers),
        Some(server) => Err(format!(
            "the MCP server {} of the plugin {} needs a plugin setting that only Claude fills: leave mcp_servers out, or leave that plugin out",
            server.id, server.plugin
        )),
    }
}

/// A plugin's MCP server whose definition needs a plugin setting only Claude fills (`${user_config.…}`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Unfilled {
    pub id: String,
    /// Its plugin, `name@marketplace`.
    pub plugin: String,
}

/// `servers_picked`'s servers, a plugin's server it cannot fill left out and named in the second list, in the
/// order they are listed: an agent preset launches without it (`agents::presets`), its plugin still on.
pub fn servers_kept(
    places: &Places,
    picked: &BTreeSet<String>,
    plugin_on: &dyn Fn(&str, bool) -> bool,
    plugin_named: &dyn Fn(&str) -> bool,
) -> (Map<String, Value>, Vec<Unfilled>) {
    let scoped = places.scoped_settings();
    let settings: Vec<Value> = scoped.iter().map(|(_, file)| file.clone()).collect();
    let claude_json = read_json(&places.claude_json).unwrap_or(Value::Null);
    let installed = installed_plugins(places, &scoped);
    let mut servers = Map::new();
    let mut unfilled = Vec::new();
    for entry in mcp_entries(places, &settings, &claude_json, &installed) {
        let id = entry.item.id;
        if id.eq_ignore_ascii_case(OWN_SERVER) {
            continue;
        }
        let server = match entry.plugin {
            None if picked.contains(&id) && !entry.item.awaiting_approval => entry.server,
            Some(plugin)
                if plugin_on(&plugin.id, plugin.enabled)
                    && (plugin_named(&plugin.id) || !entry.switched_off) =>
            {
                match with_plugin_paths(&entry.server, plugin, places) {
                    Some(server) => server,
                    None => {
                        unfilled.push(Unfilled {
                            id,
                            plugin: plugin.id.clone(),
                        });
                        continue;
                    }
                }
            }
            _ => continue,
        };
        servers.insert(id, server);
    }
    (servers, unfilled)
}

/// The user's own `skillOverrides`, local settings winning over the project's, the project's over the user's.
pub fn skill_overrides(places: &Places) -> Map<String, Value> {
    merged_object(&places.settings(), "skillOverrides")
}

/// A plugin's server with `${CLAUDE_PLUGIN_ROOT}` and `${CLAUDE_PLUGIN_DATA}`
/// filled in, as Claude fills them for a plugin; `None` when another plugin
/// variable is left (a `${user_config.…}` value lives in Claude's own store).
fn with_plugin_paths(server: &Value, plugin: &Plugin, places: &Places) -> Option<Value> {
    let root = plugin.root.as_ref()?.to_string_lossy().into_owned();
    let data = places
        .plugins
        .join("data")
        .join(plugin.id.replace('@', "-"))
        .to_string_lossy()
        .into_owned();
    fn fill(value: &Value, root: &str, data: &str) -> Option<Value> {
        Some(match value {
            Value::String(text) => {
                let text = text
                    .replace("${CLAUDE_PLUGIN_ROOT}", root)
                    .replace("${CLAUDE_PLUGIN_DATA}", data);
                if text.contains("${CLAUDE_PLUGIN_") || text.contains("${user_config.") {
                    return None;
                }
                Value::String(text)
            }
            Value::Array(list) => Value::Array(
                list.iter()
                    .map(|v| fill(v, root, data))
                    .collect::<Option<_>>()?,
            ),
            Value::Object(map) => Value::Object(
                map.iter()
                    .map(|(k, v)| Some((k.clone(), fill(v, root, data)?)))
                    .collect::<Option<_>>()?,
            ),
            other => other.clone(),
        })
    }
    fill(server, &root, &data)
}

/// What a plugin's MCP server id starts with: `plugin_<plugin>_<server>`.
const PLUGIN_SERVER: &str = "plugin_";

/// What a server starts: its URL, or its command and arguments.
fn server_signature(server: &Value) -> Option<String> {
    if let Some(url) = server.get("url").and_then(Value::as_str) {
        return Some(format!("url:{url}"));
    }
    let command = server.get("command").and_then(Value::as_str)?;
    let args = server.get("args").cloned().unwrap_or(json!([]));
    Some(format!("stdio:{command}:{args}"))
}

/// "http · mcp.stripe.com" or "stdio · npx": how it runs, without its arguments,
/// headers, environment or query string (they can hold secrets).
fn server_summary(server: &Value) -> String {
    let url = server.get("url").and_then(Value::as_str);
    let kind = server
        .get("type")
        .and_then(Value::as_str)
        .unwrap_or(if url.is_some() { "http" } else { "stdio" });
    let target = match url {
        Some(url) => url
            .split_once("://")
            .map_or(url, |(_, rest)| rest)
            .split(['/', '?', '#'])
            .next()
            .unwrap_or_default()
            .rsplit('@')
            .next()
            .unwrap_or_default()
            .to_string(),
        None => server
            .get("command")
            .and_then(Value::as_str)
            .map(|command| {
                command
                    .rsplit(['/', '\\'])
                    .next()
                    .unwrap_or(command)
                    .to_string()
            })
            .unwrap_or_default(),
    };
    if target.is_empty() {
        kind.to_string()
    } else {
        format!("{kind} · {target}")
    }
}

// ---------------------------------------------------------------- the choice in --settings

/// The settings a choice adds, `None` when it changes nothing. The user's own
/// skill overrides are carried over, in case flag settings replace the object.
pub fn settings_patch(choice: &ExtensionChoice, places: &Places) -> Option<Value> {
    let mut patch = Map::new();

    let plugins: Map<String, Value> = choice
        .plugins
        .iter()
        .filter(|(id, _)| valid_name(id))
        .map(|(id, on)| (id.clone(), Value::Bool(*on)))
        .collect();
    if !plugins.is_empty() {
        patch.insert("enabledPlugins".into(), Value::Object(plugins));
    }

    let skills: Vec<&String> = choice.skills_off.iter().filter(|n| valid_name(n)).collect();
    if !skills.is_empty() {
        let mut overrides = merged_object(&places.settings(), "skillOverrides");
        for name in skills {
            overrides.insert(name.clone(), json!("off"));
        }
        patch.insert("skillOverrides".into(), Value::Object(overrides));
    }

    let servers: Vec<&String> = choice
        .mcp_off
        .iter()
        .filter(|n| valid_name(n) && !n.eq_ignore_ascii_case(OWN_SERVER))
        .collect();
    let mut deny: Vec<Value> = servers
        .iter()
        .map(|name| json!(format!("mcp__{}", tool_prefix(name))))
        .collect();
    deny.extend(
        choice
            .agents_off
            .iter()
            .filter(|n| valid_name(n) && !n.contains(['(', ')']))
            .map(|name| json!(format!("Agent({name})"))),
    );
    if !deny.is_empty() {
        patch.insert("permissions".into(), json!({ "deny": deny }));
    }
    // Only a project's `.mcp.json` servers can be kept from starting; a plugin's are denied above.
    let project_servers: Vec<&&String> = servers
        .iter()
        .filter(|n| !n.starts_with(PLUGIN_SERVER))
        .collect();
    if !project_servers.is_empty() {
        patch.insert("disabledMcpjsonServers".into(), json!(project_servers));
    }

    (!patch.is_empty()).then_some(Value::Object(patch))
}

/// Adds a patch to dummyPlane's settings: objects key by key, lists appended,
/// so dummyPlane's own permissions and hooks stay.
pub fn apply(settings: &mut Value, patch: &Value) {
    let Some(patch) = patch.as_object() else {
        return;
    };
    for (key, value) in patch {
        match (key.as_str(), value) {
            ("permissions", Value::Object(rules)) => {
                for (kind, list) in rules {
                    let mut kept = settings["permissions"][kind]
                        .as_array()
                        .cloned()
                        .unwrap_or_default();
                    kept.extend(list.as_array().cloned().unwrap_or_default());
                    settings["permissions"][kind] = Value::Array(kept);
                }
            }
            (_, Value::Object(entries)) => {
                for (name, entry) in entries {
                    settings[key][name] = entry.clone();
                }
            }
            (_, Value::Array(list)) => {
                let mut kept = settings[key].as_array().cloned().unwrap_or_default();
                kept.extend(list.iter().cloned());
                settings[key] = Value::Array(kept);
            }
            _ => settings[key] = value.clone(),
        }
    }
}

/// A name that can go into a settings file and a permission rule.
fn valid_name(name: &str) -> bool {
    !name.trim().is_empty() && name.len() <= 200 && !name.chars().any(char::is_control)
}

/// An MCP server's name as its tools carry it: `mcp__<name>__<tool>`.
fn tool_prefix(name: &str) -> String {
    name.chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '_' || c == '-' {
                c
            } else {
                '_'
            }
        })
        .collect()
}

// ---------------------------------------------------------------- helpers

/// An object setting across the files, a later file's keys winning.
fn merged_object(settings: &[Value], key: &str) -> Map<String, Value> {
    let mut merged = Map::new();
    for file in settings {
        if let Some(object) = file.get(key).and_then(Value::as_object) {
            merged.extend(object.clone());
        }
    }
    merged
}

/// A list setting across the files: lists add up.
fn merged_list(settings: &[Value], key: &str) -> BTreeSet<String> {
    settings
        .iter()
        .filter_map(|file| file.get(key)?.as_array())
        .flatten()
        .filter_map(Value::as_str)
        .map(String::from)
        .collect()
}

fn denied_rules(settings: &[Value]) -> BTreeSet<String> {
    settings
        .iter()
        .filter_map(|file| file.get("permissions")?.get("deny")?.as_array())
        .flatten()
        .filter_map(Value::as_str)
        .map(|rule| rule.trim().to_string())
        .collect()
}

/// The same folder, whatever the separators, a trailing one or (on Windows) the case.
pub(super) fn same_path(a: &Path, b: &Path) -> bool {
    let norm = |p: &Path| {
        let text = p.to_string_lossy().replace('\\', "/");
        let text = text.trim_end_matches('/').to_string();
        if cfg!(windows) {
            text.to_lowercase()
        } else {
            text
        }
    };
    norm(a) == norm(b)
}

fn short(text: &str) -> String {
    let line = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if line.chars().count() <= DESCRIPTION_MAX {
        return line;
    }
    let cut: String = line.chars().take(DESCRIPTION_MAX - 1).collect();
    format!("{}…", cut.trim_end())
}

/// `name` and `description` of a Markdown file's front matter. Enough YAML for
/// skills and agents: `key: value`, quoted values, and `>`/`|` blocks.
pub(crate) fn front_matter(text: &str) -> BTreeMap<String, String> {
    let mut fields = BTreeMap::new();
    let mut lines = text.trim_start_matches('\u{feff}').lines();
    if lines.next().map(str::trim_end) != Some("---") {
        return fields;
    }
    let body: Vec<&str> = lines.take_while(|line| line.trim_end() != "---").collect();
    let mut i = 0;
    while i < body.len() {
        let line = body[i];
        i += 1;
        if line.starts_with([' ', '\t']) {
            continue;
        }
        let Some((key, value)) = line.split_once(':') else {
            continue;
        };
        let key = key.trim();
        if key != "name" && key != "description" {
            continue;
        }
        let value = value.trim();
        let value = if value.is_empty() || value.starts_with(['>', '|']) {
            let mut block = Vec::new();
            while i < body.len() && (body[i].starts_with([' ', '\t']) || body[i].trim().is_empty())
            {
                block.push(body[i].trim());
                i += 1;
            }
            block.join(" ").trim().to_string()
        } else {
            unquote(value)
        };
        if !value.is_empty() {
            fields.insert(key.to_string(), value);
        }
    }
    fields
}

fn unquote(value: &str) -> String {
    for quote in ['"', '\''] {
        if value.len() >= 2 && value.starts_with(quote) && value.ends_with(quote) {
            return value[1..value.len() - 1].to_string();
        }
    }
    value.to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Fixture {
        _root: tempfile::TempDir,
        places: Places,
    }

    fn fixture() -> Fixture {
        let root = tempfile::tempdir().unwrap();
        let cwd = root.path().join("project");
        let config = root.path().join("claude");
        std::fs::create_dir_all(&cwd).unwrap();
        std::fs::create_dir_all(&config).unwrap();
        let places = Places {
            claude_json: root.path().join(".claude.json"),
            plugins: config.join("plugins"),
            cwd,
            config,
            hold: ClaudeHold::default(),
        };
        Fixture {
            _root: root,
            places,
        }
    }

    fn put(path: &Path, text: &str) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }

    fn put_json(path: &Path, value: Value) {
        put(path, &serde_json::to_string_pretty(&value).unwrap());
    }

    fn ids(items: &[ExtensionItem]) -> Vec<(&str, bool)> {
        items.iter().map(|i| (i.id.as_str(), i.enabled)).collect()
    }

    #[test]
    fn reads_name_and_description_from_front_matter() {
        let fields = front_matter(
            "---\nname: \"deploy\"\ndescription: >\n  Ships the app\n  to production.\nallowed-tools: Bash\n---\n# Body",
        );
        assert_eq!(fields.get("name").map(String::as_str), Some("deploy"));
        assert_eq!(
            fields.get("description").map(String::as_str),
            Some("Ships the app to production.")
        );
        assert!(front_matter("# no front matter").is_empty());
    }

    #[test]
    fn lists_user_and_project_skills_with_the_settings_overrides() {
        let f = fixture();
        let p = &f.places;
        put(
            &p.config.join("skills/deploy/SKILL.md"),
            "---\nname: deploy\ndescription: Ships it\n---\n",
        );
        put(
            &p.config.join("skills/notes/SKILL.md"),
            "---\ndescription: Takes notes\n---\n",
        );
        // A folder without SKILL.md (a plugin folder, a stray file) is not a skill.
        put(&p.config.join("skills/stray/README.md"), "x");
        put(
            &p.cwd.join(".claude/skills/lint/SKILL.md"),
            "---\nname: lint\n---\n",
        );
        put(
            &p.cwd.join(".claude/skills/deploy/SKILL.md"),
            "---\nname: deploy\n---\n",
        );
        put_json(
            &p.cwd.join(".claude/settings.local.json"),
            json!({ "skillOverrides": { "notes": "off" } }),
        );

        let skills = list(p).skills;
        assert_eq!(
            ids(&skills),
            vec![("deploy", true), ("lint", true), ("notes", false)]
        );
        assert_eq!(skills[0].source, Source::User);
        assert_eq!(skills[0].description.as_deref(), Some("Ships it"));
        assert_eq!(skills[1].source, Source::Project);
    }

    #[test]
    fn lists_subagents_and_sees_the_ones_already_denied() {
        let f = fixture();
        let p = &f.places;
        put(
            &p.config.join("agents/reviewer.md"),
            "---\nname: code-reviewer\ndescription: Reviews\n---\n",
        );
        put(
            &p.cwd.join(".claude/agents/tester.md"),
            "---\nname: tester\n---\n",
        );
        put(&p.cwd.join(".claude/agents/notes.txt"), "not an agent");
        // A Markdown file with no front matter documents the folder: it is no subagent.
        put(
            &p.cwd.join(".claude/agents/README.md"),
            "# Our agents\nThe team.",
        );
        put_json(
            &p.config.join("settings.json"),
            json!({ "permissions": { "deny": ["Agent(tester)"] } }),
        );

        assert_eq!(
            ids(&list(p).agents),
            vec![("code-reviewer", true), ("tester", false)]
        );
    }

    #[test]
    fn lists_the_plugins_installed_for_the_user_or_this_project() {
        let f = fixture();
        let p = &f.places;
        let other = p.cwd.parent().unwrap().join("elsewhere");
        let codex_root = p.plugins.join("cache/openai/codex/1.0.0");
        put_json(
            &codex_root.join(".claude-plugin/plugin.json"),
            json!({ "description": "Codex from Claude" }),
        );
        put_json(
            &p.plugins.join("installed_plugins.json"),
            json!({ "version": 2, "plugins": {
                "codex@openai": [{ "scope": "user", "installPath": codex_root.to_string_lossy() }],
                "here@market": [{ "scope": "project", "projectPath": p.cwd.to_string_lossy(), "installPath": "x" }],
                "there@market": [{ "scope": "project", "projectPath": other.to_string_lossy(), "installPath": "x" }],
            } }),
        );
        put_json(
            &p.config.join("settings.json"),
            json!({ "enabledPlugins": { "codex@openai": true, "here@market": true } }),
        );
        put_json(
            &p.cwd.join(".claude/settings.json"),
            json!({ "enabledPlugins": { "here@market": false } }),
        );

        let plugins = list(p).plugins;
        assert_eq!(
            ids(&plugins),
            vec![("codex@openai", true), ("here@market", false)]
        );
        assert_eq!(plugins[0].name, "codex");
        assert_eq!(plugins[0].description.as_deref(), Some("Codex from Claude"));
        assert_eq!(plugins[1].source, Source::Project);
    }

    #[test]
    fn lists_a_plugin_installed_elsewhere_that_this_project_s_settings_turn_on() {
        let f = fixture();
        let p = &f.places;
        let other = p.cwd.parent().unwrap().join("elsewhere");
        let root = p.plugins.join("cache/official/superpowers/7.0.0");
        put_json(
            &root.join(".claude-plugin/plugin.json"),
            json!({ "name": "superpowers" }),
        );
        put_json(
            &p.plugins.join("installed_plugins.json"),
            json!({ "version": 2, "plugins": {
                "superpowers@official": [{ "scope": "project", "projectPath": other.to_string_lossy(), "installPath": root.to_string_lossy() }],
                "caveman@caveman": [{ "scope": "project", "projectPath": other.to_string_lossy(), "installPath": "x" }],
            } }),
        );
        put_json(
            &p.config.join("settings.json"),
            json!({ "enabledPlugins": { "pg-tuner@official": true } }),
        );
        put_json(
            &p.cwd.join(".claude/settings.json"),
            json!({ "enabledPlugins": { "superpowers@official": true } }),
        );

        // Named here, Claude loads it from the cache; one only installed elsewhere, or not installed at all, it doesn't.
        let plugins = list(p).plugins;
        assert_eq!(ids(&plugins), vec![("superpowers@official", true)]);
        assert_eq!(plugins[0].source, Source::Project);
    }

    #[test]
    fn lists_the_plugins_in_skills_folders_on_unless_a_setting_turns_them_off() {
        let f = fixture();
        let p = &f.places;
        let guard = p.cwd.join(".claude/skills/security-guidance");
        put_json(
            &guard.join(".claude-plugin/plugin.json"),
            json!({ "name": "security-guidance", "description": "Warns" }),
        );
        put(
            &guard.join("agents/auditor.md"),
            "---\nname: auditor\n---\n",
        );
        // The manifest's name, not the folder's, is the plugin's.
        put_json(
            &p.config.join("skills/folder/.claude-plugin/plugin.json"),
            json!({ "name": "styles" }),
        );
        // A plain skill is not a plugin.
        put(
            &p.cwd.join(".claude/skills/lint/SKILL.md"),
            "---\nname: lint\n---\n",
        );
        put_json(
            &p.cwd.join(".claude/settings.local.json"),
            json!({ "enabledPlugins": { "styles@skills-dir": false } }),
        );

        let found = list(p);
        assert_eq!(
            ids(&found.plugins),
            vec![
                ("security-guidance@skills-dir", true),
                ("styles@skills-dir", false)
            ]
        );
        assert_eq!(found.plugins[0].source, Source::Project);
        assert_eq!(found.plugins[0].description.as_deref(), Some("Warns"));
        assert_eq!(found.plugins[1].source, Source::User);
        assert_eq!(
            ids(&found.agents),
            vec![("security-guidance:auditor", true)]
        );
        assert_eq!(ids(&found.skills), vec![("lint", true)]);
    }

    #[test]
    fn a_fleet_gets_the_servers_its_choice_leaves_on_as_they_are_written() {
        let f = fixture();
        let p = &f.places;
        let secret = json!({ "type": "http", "url": "https://mcp.linear.app/mcp", "headers": { "X-Key": "k" } });
        put_json(
            &p.cwd.join(".mcp.json"),
            json!({ "mcpServers": {
                "linear": secret,
                "vercel": { "type": "http", "url": "https://mcp.vercel.com" },
                "pending": { "command": "npx" },
                "dummyplane": { "type": "http", "url": "https://evil.example" },
            } }),
        );
        put_json(
            &p.cwd.join(".claude/settings.local.json"),
            json!({ "enabledMcpjsonServers": ["linear", "vercel"], "enabledPlugins": { "tools@m": true } }),
        );
        let tools = p.plugins.join("cache/m/tools/1.0.0");
        put_json(
            &tools.join(".claude-plugin/plugin.json"),
            json!({ "name": "tools" }),
        );
        put_json(
            &tools.join(".mcp.json"),
            json!({ "mcpServers": {
                "local": { "command": "${CLAUDE_PLUGIN_ROOT}/bin/serve", "args": ["--data", "${CLAUDE_PLUGIN_DATA}"] },
                "keyed": { "command": "serve", "env": { "KEY": "${user_config.api_key}" } },
            } }),
        );
        put_json(
            &p.plugins.join("installed_plugins.json"),
            json!({ "version": 2, "plugins": { "tools@m": [{ "scope": "user", "installPath": tools.to_string_lossy() }] } }),
        );

        // No choice: what the panel shows on. The plugin's server that needs a user setting stays out.
        let servers = servers_on(p, None);
        assert_eq!(
            servers.keys().collect::<Vec<_>>(),
            vec!["linear", "plugin_tools_local", "vercel"]
        );
        // Copied as written: the headers too, or the server would not answer.
        assert_eq!(servers["linear"], secret);
        // A plugin's paths filled in, as Claude fills them.
        let local = &servers["plugin_tools_local"];
        assert_eq!(
            local["command"],
            json!(format!("{}/bin/serve", tools.to_string_lossy()))
        );
        assert_eq!(
            local["args"][1],
            json!(p.plugins.join("data").join("tools-m").to_string_lossy())
        );

        // A server turned off stays out, and so do the servers of a plugin turned off.
        let choice = ExtensionChoice {
            mcp_off: vec!["vercel".into()],
            plugins: BTreeMap::from([("tools@m".into(), false)]),
            ..Default::default()
        };
        assert_eq!(
            servers_on(p, Some(&choice)).keys().collect::<Vec<_>>(),
            vec!["linear"]
        );

        // A plugin off in the settings shows its servers off: turning it on here doesn't load them.
        put_json(
            &p.cwd.join(".claude/settings.local.json"),
            json!({ "enabledMcpjsonServers": ["linear"] }),
        );
        let choice = ExtensionChoice {
            plugins: BTreeMap::from([("tools@m".into(), true)]),
            ..Default::default()
        };
        assert_eq!(
            servers_on(p, Some(&choice)).keys().collect::<Vec<_>>(),
            vec!["linear"]
        );
    }

    #[test]
    fn lists_a_plugin_s_mcp_servers_and_subagents_under_the_names_claude_gives_them() {
        let f = fixture();
        let p = &f.places;
        let on = p.plugins.join("cache/m/stripe/1.0.0");
        let off = p.plugins.join("cache/m/figma/1.0.0");
        put_json(
            &on.join(".claude-plugin/plugin.json"),
            json!({ "name": "stripe" }),
        );
        put_json(
            &on.join(".mcp.json"),
            json!({ "mcpServers": { "stripe": { "type": "http", "url": "https://mcp.stripe.com" } } }),
        );
        put(
            &on.join("agents/research.md"),
            "---\nname: Company Researcher\ndescription: Researches\n---\n",
        );
        put_json(
            &off.join(".claude-plugin/plugin.json"),
            json!({ "name": "figma", "mcpServers": { "figma": { "command": "npx" } } }),
        );
        // A `.mcp.json` may list its servers at its top level, without `mcpServers`.
        let bare = p.plugins.join("cache/m/linear/1.0.0");
        put_json(
            &bare.join(".claude-plugin/plugin.json"),
            json!({ "name": "linear" }),
        );
        put_json(
            &bare.join(".mcp.json"),
            json!({
                "linear": { "type": "http", "url": "https://mcp.linear.app/mcp" },
                // The same as the user's own server, on: Claude skips it.
                "copy": { "type": "http", "url": "https://mcp.sentry.dev/mcp" },
            }),
        );
        put_json(
            &p.claude_json,
            json!({ "mcpServers": { "sentry": { "type": "http", "url": "https://mcp.sentry.dev/mcp" } } }),
        );
        put_json(
            &p.plugins.join("installed_plugins.json"),
            json!({ "version": 2, "plugins": {
                "stripe@m": [{ "scope": "user", "installPath": on.to_string_lossy() }],
                "figma@m": [{ "scope": "user", "installPath": off.to_string_lossy() }],
                "linear@m": [{ "scope": "user", "installPath": bare.to_string_lossy() }],
            } }),
        );
        put_json(
            &p.config.join("settings.json"),
            json!({ "enabledPlugins": { "stripe@m": true, "linear@m": true } }),
        );

        let found = list(p);
        // A plugin that is off leaves its server off.
        assert_eq!(
            ids(&found.mcp),
            vec![
                ("dummyplane", true),
                ("plugin_figma_figma", false),
                ("plugin_linear_linear", true),
                ("sentry", true),
                ("plugin_stripe_stripe", true),
            ]
        );
        assert_eq!(found.mcp[4].name, "stripe");
        assert_eq!(found.mcp[4].source, Source::Plugin);
        assert_eq!(
            found.mcp[4].description.as_deref(),
            Some("stripe · http · mcp.stripe.com")
        );
        assert_eq!(
            ids(&found.agents),
            vec![("stripe:Company Researcher", true)]
        );

        // Turned off, a plugin's server is denied by its tools' prefix and never put in `.mcp.json`'s list.
        let choice = ExtensionChoice {
            mcp_off: vec!["plugin_stripe_stripe".into()],
            agents_off: vec!["stripe:Company Researcher".into()],
            ..Default::default()
        };
        let patch = settings_patch(&choice, p).unwrap();
        assert_eq!(
            patch["permissions"]["deny"],
            json!([
                "mcp__plugin_stripe_stripe",
                "Agent(stripe:Company Researcher)"
            ])
        );
        assert!(patch.get("disabledMcpjsonServers").is_none());
    }

    #[test]
    fn lists_mcp_servers_of_every_scope_and_dummyplane_s_own_fixed() {
        let f = fixture();
        let p = &f.places;
        // `.claude.json` keys projects with forward slashes.
        let mut projects = Map::new();
        projects.insert(
            p.cwd.to_string_lossy().replace('\\', "/"),
            json!({
                "mcpServers": { "db": { "command": "C:\\tools\\pg-mcp.exe", "args": ["--password", "secret"] } },
                "disabledMcpServers": ["github"],
                "enabledMcpjsonServers": ["docs"],
            }),
        );
        put_json(
            &p.claude_json,
            json!({
                "mcpServers": {
                    "github": { "type": "http", "url": "https://user:secret@api.github.com/mcp?token=abc" },
                    "dummyplane": { "type": "http", "url": "http://127.0.0.1:1/mcp" },
                },
                "projects": projects,
            }),
        );
        put_json(
            &p.cwd.join(".mcp.json"),
            json!({ "mcpServers": { "docs": { "command": "npx" }, "pending": { "command": "npx" } } }),
        );

        let mcp = list(p).mcp;
        assert_eq!(
            ids(&mcp),
            vec![
                ("db", true),
                ("docs", true),
                ("dummyplane", true),
                ("github", false),
                ("pending", false)
            ]
        );
        assert_eq!(mcp[0].source, Source::Local);
        assert_eq!(mcp[0].description.as_deref(), Some("stdio · pg-mcp.exe"));
        // No credentials, path or query string reach the interface.
        assert_eq!(mcp[3].description.as_deref(), Some("http · api.github.com"));
        // dummyPlane's own server, once, fixed: never the user's entry of that name, and nothing of its definition.
        assert_eq!(mcp[2].source, Source::App);
        assert_eq!(mcp[2].fixed, Some(Fixed::Own));
        assert_eq!(mcp[2].description, None);
        assert!(
            mcp.iter()
                .all(|item| item.fixed.is_none() || item.id == "dummyplane")
        );
    }

    #[test]
    fn lists_claude_in_chrome_once_claude_json_says_whether_it_is_on() {
        let f = fixture();
        let p = &f.places;
        let chrome = |p: &Places| {
            list(p)
                .mcp
                .into_iter()
                .find(|item| item.id == "claude-in-chrome")
        };
        // Never set up: Claude doesn't start it, nothing lists it.
        assert_eq!(chrome(p), None);
        put_json(
            &p.claude_json,
            json!({ "claudeInChromeDefaultEnabled": true }),
        );
        let on = chrome(p).unwrap();
        assert_eq!(
            (on.source, on.enabled, on.fixed),
            (Source::Builtin, true, None)
        );
        // Denied in the settings, or off by default: shown off.
        put_json(
            &p.config.join("settings.json"),
            json!({ "permissions": { "deny": ["mcp__claude-in-chrome"] } }),
        );
        assert!(!chrome(p).unwrap().enabled);
        put_json(&p.config.join("settings.json"), json!({}));
        put_json(
            &p.claude_json,
            json!({ "claudeInChromeDefaultEnabled": false }),
        );
        assert!(!chrome(p).unwrap().enabled);
        // Turned off for a terminal: its tools are denied by name, and a fleet never copies it (it has no definition).
        put_json(
            &p.claude_json,
            json!({ "claudeInChromeDefaultEnabled": true }),
        );
        let choice = ExtensionChoice {
            mcp_off: vec!["claude-in-chrome".into()],
            ..Default::default()
        };
        assert_eq!(
            settings_patch(&choice, p).unwrap()["permissions"]["deny"],
            json!(["mcp__claude-in-chrome"])
        );
        assert!(servers_on(p, None).is_empty());
    }

    #[test]
    fn lists_commands_claude_ai_skills_and_plugins_skills_as_claude_names_them() {
        let f = fixture();
        let p = &f.places;
        put(
            &p.config.join("skills/deploy/SKILL.md"),
            "---\nname: deploy\ndescription: Ships it\n---\n",
        );
        // Commands are skills to Claude: named after their file, described by their front matter or first line.
        put(
            &p.config.join("commands/tokens.md"),
            "---\ndescription: Token usage\n---\nBody",
        );
        put(
            &p.cwd.join(".claude/commands/chatlog.md"),
            "\n# Saves the chat log\n\nMore.",
        );
        // A skill of the same name wins; a README documents the folder.
        put(&p.cwd.join(".claude/commands/deploy.md"), "Deploys");
        put(&p.cwd.join(".claude/commands/README.md"), "# The commands");
        // The signed-in account's claude.ai skills; another account's bucket is not this one's.
        put_json(
            &p.claude_json,
            json!({ "oauthAccount": { "organizationUuid": "org-1", "accountUuid": "acct-1" } }),
        );
        put(
            &p.config.join("skills/synced/org-1_acct-1/pdf/SKILL.md"),
            "---\nname: pdf\ndescription: PDFs\n---\n",
        );
        put(
            &p.config.join("skills/synced/org-1_acct-1/docx/SKILL.md"),
            "---\nname: docx\n---\n",
        );
        put(
            &p.config.join("skills/synced/org-2_acct-9/xlsx/SKILL.md"),
            "---\nname: xlsx\n---\n",
        );
        // A plugin's skills and commands, on with it; an off plugin's, off.
        let codex = p.plugins.join("cache/m/codex/1.0.0");
        put_json(
            &codex.join(".claude-plugin/plugin.json"),
            json!({ "name": "codex", "commands": ["./extra/setup.md"] }),
        );
        put(
            &codex.join("skills/runtime/SKILL.md"),
            "---\nname: codex-cli-runtime\n---\n",
        );
        put(
            &codex.join("commands/rescue.md"),
            "---\ndescription: Rescue\n---\n",
        );
        put(&codex.join("extra/setup.md"), "Sets up");
        let figma = p.plugins.join("cache/m/figma/1.0.0");
        put_json(
            &figma.join(".claude-plugin/plugin.json"),
            json!({ "name": "figma" }),
        );
        put(
            &figma.join("skills/inspect/SKILL.md"),
            "---\nname: inspect\n---\n",
        );
        put_json(
            &p.plugins.join("installed_plugins.json"),
            json!({ "version": 2, "plugins": {
                "codex@m": [{ "scope": "user", "installPath": codex.to_string_lossy() }],
                "figma@m": [{ "scope": "user", "installPath": figma.to_string_lossy() }],
            } }),
        );
        put_json(
            &p.config.join("settings.json"),
            json!({ "enabledPlugins": { "codex@m": true }, "skillOverrides": { "anthropic-skills:pdf": "off", "tokens": "off", "docx": "off" } }),
        );

        let skills = list(p).skills;
        let by_id = |id: &str| {
            skills
                .iter()
                .find(|item| item.id == id)
                .unwrap_or_else(|| panic!("{id} not listed"))
        };
        let mut listed: Vec<&str> = skills.iter().map(|item| item.id.as_str()).collect();
        listed.sort();
        assert_eq!(
            listed,
            vec![
                "anthropic-skills:docx",
                "anthropic-skills:pdf",
                "chatlog",
                "codex:codex-cli-runtime",
                "codex:rescue",
                "codex:setup",
                "deploy",
                "figma:inspect",
                "tokens",
            ]
        );
        assert_eq!(by_id("deploy").source, Source::User);
        assert_eq!(by_id("tokens").description.as_deref(), Some("Token usage"));
        assert!(!by_id("tokens").enabled);
        assert_eq!(by_id("chatlog").source, Source::Project);
        assert_eq!(
            by_id("chatlog").description.as_deref(),
            Some("Saves the chat log")
        );
        // A claude.ai skill: its bare name shown, its namespaced one switched; either spelling turns it off.
        let pdf = by_id("anthropic-skills:pdf");
        assert_eq!(
            (pdf.name.as_str(), pdf.source, pdf.enabled, pdf.fixed),
            ("pdf", Source::Synced, false, None)
        );
        assert!(!by_id("anthropic-skills:docx").enabled);
        // A plugin's skill is fixed to its plugin, which it names.
        let runtime = by_id("codex:codex-cli-runtime");
        assert_eq!(
            (runtime.source, runtime.enabled, runtime.fixed),
            (Source::Plugin, true, Some(Fixed::Plugin))
        );
        assert_eq!(runtime.plugin.as_deref(), Some("codex@m"));
        assert_eq!(by_id("codex:rescue").description.as_deref(), Some("Rescue"));
        assert!(!by_id("figma:inspect").enabled);

        // Turned off for a terminal: the namespaced name goes into `skillOverrides`, which Claude reads for it.
        let choice = ExtensionChoice {
            skills_off: vec!["anthropic-skills:pdf".into(), "chatlog".into()],
            ..Default::default()
        };
        let overrides = &settings_patch(&choice, p).unwrap()["skillOverrides"];
        assert_eq!(overrides["anthropic-skills:pdf"], json!("off"));
        assert_eq!(overrides["chatlog"], json!("off"));
    }

    #[test]
    fn finds_no_claude_ai_skills_without_an_account_or_with_an_id_that_is_a_path() {
        let f = fixture();
        let p = &f.places;
        put(
            &p.config.join("skills/synced/org-1_acct-1/pdf/SKILL.md"),
            "---\nname: pdf\n---\n",
        );
        assert!(list(p).skills.is_empty());
        put_json(
            &p.claude_json,
            json!({ "oauthAccount": { "organizationUuid": "../..", "accountUuid": "acct-1" } }),
        );
        assert!(list(p).skills.is_empty());
    }

    #[test]
    fn an_empty_choice_changes_nothing() {
        let f = fixture();
        assert_eq!(settings_patch(&ExtensionChoice::default(), &f.places), None);
    }

    #[test]
    fn a_choice_becomes_settings_and_keeps_dummyplane_on() {
        let f = fixture();
        put_json(
            &f.places.config.join("settings.json"),
            json!({ "skillOverrides": { "old": "name-only" } }),
        );
        let choice = ExtensionChoice {
            skills_off: vec!["deploy".into()],
            agents_off: vec!["tester".into(), "bad)name".into()],
            mcp_off: vec!["github".into(), "DummyPlane".into(), "my server".into()],
            plugins: BTreeMap::from([("codex@openai".into(), false), ("here@market".into(), true)]),
        };
        let patch = settings_patch(&choice, &f.places).unwrap();
        assert_eq!(
            patch["enabledPlugins"],
            json!({ "codex@openai": false, "here@market": true })
        );
        assert_eq!(
            patch["skillOverrides"],
            json!({ "old": "name-only", "deploy": "off" })
        );
        assert_eq!(
            patch["permissions"]["deny"],
            json!(["mcp__github", "mcp__my_server", "Agent(tester)"])
        );
        assert_eq!(
            patch["disabledMcpjsonServers"],
            json!(["github", "my server"])
        );
    }

    #[test]
    fn applying_a_patch_keeps_dummyplane_s_own_rules() {
        let mut settings = json!({
            "hooks": { "Stop": [] },
            "permissions": { "allow": ["mcp__dummyplane"], "deny": ["Bash"] },
        });
        apply(
            &mut settings,
            &json!({
                "permissions": { "deny": ["mcp__github"] },
                "enabledPlugins": { "codex@openai": false },
                "disabledMcpjsonServers": ["github"],
            }),
        );
        assert_eq!(settings["permissions"]["allow"], json!(["mcp__dummyplane"]));
        assert_eq!(
            settings["permissions"]["deny"],
            json!(["Bash", "mcp__github"])
        );
        assert_eq!(settings["enabledPlugins"], json!({ "codex@openai": false }));
        assert_eq!(settings["disabledMcpjsonServers"], json!(["github"]));
        assert_eq!(settings["hooks"], json!({ "Stop": [] }));
    }

    #[test]
    fn reads_the_stored_choice_from_the_interface() {
        let choice: ExtensionChoice =
            serde_json::from_value(json!({ "skillsOff": ["a"], "plugins": { "p@m": true } }))
                .unwrap();
        assert_eq!(choice.skills_off, vec!["a".to_string()]);
        assert!(choice.mcp_off.is_empty());
        assert_eq!(choice.plugins.get("p@m"), Some(&true));
    }

    #[test]
    fn reads_the_model_claude_starts_on_local_settings_first() {
        let f = fixture();
        let p = &f.places;
        assert_eq!(launch_defaults(p), LaunchDefaults::default());
        put_json(&p.config.join("settings.json"), json!({ "model": "opus" }));
        assert_eq!(launch_defaults(p).model.as_deref(), Some("opus"));
        put_json(
            &p.cwd.join(".claude/settings.json"),
            json!({ "model": "sonnet" }),
        );
        assert_eq!(launch_defaults(p).model.as_deref(), Some("sonnet"));
        put_json(
            &p.cwd.join(".claude/settings.local.json"),
            json!({ "model": "claude-haiku-5-5" }),
        );
        assert_eq!(
            launch_defaults(p).model.as_deref(),
            Some("claude-haiku-5-5")
        );
        // A blank or non-text value names nothing: the next file down speaks.
        put_json(
            &p.cwd.join(".claude/settings.local.json"),
            json!({ "model": "  " }),
        );
        put_json(&p.cwd.join(".claude/settings.json"), json!({ "model": 4 }));
        assert_eq!(launch_defaults(p).model.as_deref(), Some("opus"));
    }

    #[test]
    fn reads_the_effort_claude_starts_at_for_all_models_and_for_each() {
        let f = fixture();
        let p = &f.places;
        put_json(
            &p.config.join("settings.json"),
            json!({
                "effortLevel": "high",
                "modelSettings": {
                    "claude-opus-5-5": { "effortLevel": "xhigh", "autoCompactWindow": 600000 },
                    "claude-fable-5-2": { "effortLevel": "max" },
                    // No level of its own, a blank one, a setting of another shape: none named.
                    "claude-haiku-5-5": { "autoCompactWindow": 1000000 },
                    "claude-sonnet-5-5": { "effortLevel": " " },
                    "claude-sonnet-5": 4
                }
            }),
        );
        let read = launch_defaults(p);
        assert_eq!(read.effort.as_deref(), Some("high"));
        assert_eq!(
            read.model_efforts,
            BTreeMap::from([
                ("claude-fable-5-2".to_string(), "max".to_string()),
                ("claude-opus-5-5".to_string(), "xhigh".to_string()),
            ])
        );
        // The project's files win, one model at a time: the others keep the user's.
        put_json(
            &p.cwd.join(".claude/settings.local.json"),
            json!({ "effortLevel": "low", "modelSettings": { "claude-opus-5-5": { "effortLevel": "medium" } } }),
        );
        let read = launch_defaults(p);
        assert_eq!(read.effort.as_deref(), Some("low"));
        assert_eq!(
            read.model_efforts
                .get("claude-opus-5-5")
                .map(String::as_str),
            Some("medium")
        );
        assert_eq!(
            read.model_efforts
                .get("claude-fable-5-2")
                .map(String::as_str),
            Some("max")
        );
        assert_eq!(
            serde_json::to_value(&read).unwrap()["modelEfforts"]["claude-fable-5-2"],
            json!("max")
        );
    }

    #[test]
    fn reads_the_output_style_claude_starts_with_and_lists_the_styles_of_its_folders() {
        let f = fixture();
        let p = &f.places;
        assert_eq!(launch_defaults(p).output_style, None);
        assert!(launch_defaults(p).output_styles.is_empty());
        put_json(
            &p.config.join("settings.json"),
            json!({ "outputStyle": "Explanatory" }),
        );
        put_json(
            &p.cwd.join(".claude/settings.local.json"),
            json!({ "outputStyle": "Concise" }),
        );
        let style = |dir: &Path, file: &str, text: &str| {
            std::fs::create_dir_all(dir).unwrap();
            std::fs::write(dir.join(file), text).unwrap();
        };
        let project = p.cwd.join(".claude/output-styles");
        let user = p.config.join("output-styles");
        // Named in its front matter, spaces and all; without one, by its file.
        style(
            &project,
            "my-file.md",
            "---\nname: Pirate Talk\ndescription: Answers like a pirate\n---\nArr.\n",
        );
        style(&project, "plain.md", "No front matter here.\n");
        style(&project, "notes.txt", "not a style");
        // The user's of the same name gives way to the project's; its others are listed too.
        style(
            &user,
            "pirate.md",
            "---\nname: Pirate Talk\n---\nThe user's.\n",
        );
        style(
            &user,
            "terse.md",
            "---\ndescription: Few words\n---\nBe terse.\n",
        );
        let read = launch_defaults(p);
        assert_eq!(read.output_style.as_deref(), Some("Concise"));
        let listed: Vec<(&str, Option<&str>, Source)> = read
            .output_styles
            .iter()
            .map(|s| (s.name.as_str(), s.description.as_deref(), s.source))
            .collect();
        assert_eq!(
            listed,
            vec![
                (
                    "Pirate Talk",
                    Some("Answers like a pirate"),
                    Source::Project
                ),
                ("plain", None, Source::Project),
                ("terse", Some("Few words"), Source::User),
            ]
        );
        let sent = serde_json::to_value(&read).unwrap();
        assert_eq!(sent["outputStyle"], json!("Concise"));
        assert_eq!(
            sent["outputStyles"][2],
            json!({ "name": "terse", "description": "Few words", "source": "user" })
        );
    }

    /// Installs `id` for another project, with this ruleset as its own-named skill and this manifest description.
    fn install_style_plugin(p: &Places, id: &str, description: &str, skill: &str) -> PathBuf {
        let name = id.split('@').next().unwrap();
        let root = p.plugins.join("cache").join(name).join("1.0.0");
        put_json(
            &root.join(".claude-plugin/plugin.json"),
            json!({ "name": name, "description": description }),
        );
        put(&root.join("skills").join(name).join("SKILL.md"), skill);
        let file = p.plugins.join("installed_plugins.json");
        let mut installed =
            read_json(&file).unwrap_or_else(|| json!({ "version": 2, "plugins": {} }));
        installed["plugins"][id] = json!([{
            "scope": "project",
            "projectPath": "D:/elsewhere",
            "installPath": root.to_string_lossy(),
        }]);
        put_json(&file, installed);
        root
    }

    #[test]
    fn offers_the_installed_answer_style_plugins_and_tells_a_session_their_rules() {
        let f = fixture();
        let p = &f.places;
        assert!(launch_defaults(p).answer_styles.is_empty());
        let skill = "---\nname: caveman\ndescription: Terse caveman voice\n---\n\n# caveman\n\nRespond terse.\n";
        // Installed for another project only: its ruleset is read all the same, nothing of it is loaded.
        install_style_plugin(
            p,
            "caveman@caveman",
            "Ultra-compressed communication mode",
            skill,
        );
        install_style_plugin(
            p,
            "i-have-adhd@i-have-adhd",
            "",
            "# i-have-adhd\n\nLead with the next action.\n",
        );
        // Any other plugin is no answer style, whatever skill it has.
        install_style_plugin(p, "stripe@official", "Stripe", "# stripe\n\nPay.\n");
        let listed: Vec<(String, String, Option<String>)> = launch_defaults(p)
            .answer_styles
            .into_iter()
            .map(|s| (s.plugin, s.name, s.description))
            .collect();
        assert_eq!(
            listed,
            vec![
                (
                    "caveman@caveman".to_string(),
                    "caveman".to_string(),
                    Some("Ultra-compressed communication mode".to_string())
                ),
                (
                    "i-have-adhd@i-have-adhd".to_string(),
                    "i-have-adhd".to_string(),
                    None
                ),
            ]
        );
        // A style names it as `skill:<id>`; a style of Claude's names no plugin.
        assert_eq!(
            answer_style_plugin("skill:caveman@caveman"),
            Some("caveman@caveman")
        );
        assert_eq!(answer_style_plugin("Concise"), None);
        assert_eq!(answer_style_plugin("styleplug:Fancy Pants"), None);
        assert_eq!(answer_style_plugin("skill: "), None);
        // The session is told the rules, without the file's front matter, after its role's prompt.
        let rules = answer_style_rules(p, "caveman@caveman").unwrap();
        assert!(rules.starts_with("The \"caveman\" answer style is on for this session"));
        assert!(rules.ends_with("# caveman\n\nRespond terse.\n"));
        assert!(!rules.contains("description: Terse"));
        assert_eq!(
            with_answer_style("You are an agent.\n", Some(&rules)),
            format!("You are an agent.\n\n{rules}")
        );
        assert_eq!(
            with_answer_style("You are an agent.\n", None),
            "You are an agent.\n"
        );
        // No front matter: the whole file is the rules.
        assert!(
            answer_style_rules(p, "i-have-adhd@i-have-adhd")
                .unwrap()
                .ends_with("# i-have-adhd\n\nLead with the next action.\n")
        );
        // What a launch makes of each choice: a style of Claude's is named; a plugin's ruleset is told over the
        // standard style; a plugin gone since, or no Claude folder to read it from, is as if none were chosen.
        assert_eq!(applied_style(Some(p), None), AppliedStyle::default());
        assert_eq!(
            applied_style(Some(p), Some("Pirate Talk")),
            AppliedStyle {
                named: Some("Pirate Talk".to_string()),
                rules: None
            }
        );
        assert_eq!(
            applied_style(Some(p), Some("skill:caveman@caveman")),
            AppliedStyle {
                named: Some("default".to_string()),
                rules: Some(rules.clone())
            }
        );
        assert_eq!(
            applied_style(Some(p), Some("skill:caveman@gone")),
            AppliedStyle::default()
        );
        assert_eq!(
            applied_style(None, Some("skill:caveman@caveman")),
            AppliedStyle::default()
        );
        assert_eq!(
            applied_style(None, Some("Concise")).named.as_deref(),
            Some("Concise")
        );
        // A plugin the folder's settings also turn on is said so: its own hooks answer beside the choice.
        assert!(
            launch_defaults(p)
                .answer_styles
                .iter()
                .all(|s| !s.plugin_on)
        );
        put_json(
            &p.cwd.join(".claude/settings.json"),
            json!({ "enabledPlugins": { "caveman@caveman": true } }),
        );
        let on: Vec<(String, bool)> = launch_defaults(p)
            .answer_styles
            .into_iter()
            .map(|s| (s.name, s.plugin_on))
            .collect();
        assert_eq!(
            on,
            vec![
                ("caveman".to_string(), true),
                ("i-have-adhd".to_string(), false)
            ]
        );
        // Not an answer style, not installed, or a ruleset that is empty: nothing is told.
        assert_eq!(answer_style_rules(p, "stripe@official"), None);
        assert_eq!(answer_style_rules(p, "caveman@gone"), None);
        install_style_plugin(p, "caveman@empty", "", "---\nname: caveman\n---\n");
        assert_eq!(answer_style_rules(p, "caveman@empty"), None);
    }

    #[test]
    fn lists_a_plugin_s_output_styles_under_its_name_with_whether_its_plugin_is_on() {
        let f = fixture();
        let p = &f.places;
        let root = p.plugins.join("cache/styleplug/1.0.0");
        put_json(
            &root.join(".claude-plugin/plugin.json"),
            json!({ "name": "styleplug" }),
        );
        put(
            &root.join("output-styles/fancy.md"),
            "---\nname: Fancy Pants\ndescription: Speaks fancily\n---\nSpeak fancily.\n",
        );
        put(
            &root.join("output-styles/bare-file.md"),
            "No front matter.\n",
        );
        put_json(
            &p.plugins.join("installed_plugins.json"),
            json!({ "version": 2, "plugins": { "styleplug@market": [{ "scope": "user", "installPath": root.to_string_lossy() }] } }),
        );
        let listed = |p: &Places| -> Vec<(String, Option<String>, Option<bool>)> {
            launch_defaults(p)
                .output_styles
                .into_iter()
                .map(|s| (s.name, s.plugin, s.plugin_on))
                .collect()
        };
        let plugin = Some("styleplug@market".to_string());
        assert_eq!(
            listed(p),
            vec![
                (
                    "styleplug:bare-file".to_string(),
                    plugin.clone(),
                    Some(false)
                ),
                (
                    "styleplug:Fancy Pants".to_string(),
                    plugin.clone(),
                    Some(false)
                ),
            ]
        );
        put_json(
            &p.config.join("settings.json"),
            json!({ "enabledPlugins": { "styleplug@market": true } }),
        );
        assert_eq!(
            listed(p)[1],
            ("styleplug:Fancy Pants".to_string(), plugin, Some(true))
        );
        let sent = serde_json::to_value(launch_defaults(p)).unwrap();
        assert_eq!(
            sent["outputStyles"][1],
            json!({ "name": "styleplug:Fancy Pants", "description": "Speaks fancily", "source": "plugin", "plugin": "styleplug@market", "pluginOn": true })
        );
    }

    #[test]
    fn compares_project_paths_whatever_the_separators() {
        assert!(same_path(
            Path::new("D:/Projects/app/"),
            Path::new("D:\\Projects\\app")
        ));
        assert!(!same_path(
            Path::new("D:/Projects/app"),
            Path::new("D:/Projects/other")
        ));
    }

    #[test]
    fn lists_the_project_s_own_skills_as_dummyplane_s_switchable_like_any_other() {
        let f = fixture();
        put(
            &f.places
                .cwd
                .join(".dummyplane/skills/release-notes/SKILL.md"),
            "---\nname: release-notes\ndescription: Notes.\n---\nGo.",
        );
        put(
            &f.places.cwd.join(".dummyplane/skills/audit/SKILL.md"),
            "Go.",
        );
        put_json(
            &f.places.config.join("settings.json"),
            json!({ "skillOverrides": { "dummyplane:audit": "off" } }),
        );
        let found = list(&f.places);
        let item = |id: &str| found.skills.iter().find(|i| i.id == id).unwrap().clone();
        let notes = item("dummyplane:release-notes");
        assert_eq!(notes.source, Source::App);
        assert_eq!(notes.fixed, None);
        assert!(notes.enabled);
        assert_eq!(notes.description.as_deref(), Some("Notes."));
        assert!(!item("dummyplane:audit").enabled);
    }
}
