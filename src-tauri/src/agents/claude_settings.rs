//! The settings file given to Claude with `--settings`: http hooks that report its state, and one that asks dummyPlane
//! before Claude starts a built-in sub-agent (the hook server decides), for an
//! agent, a fleet and a Manager alike.

use std::collections::HashMap;
use std::io;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, SystemTime};

use serde::Serialize;
use serde_json::{Value, json};

use super::claude_shape;
use super::delete_guard::{guard_matcher, own};
use super::full_auto;
use super::guard_addon;
use super::hooks_server::{ASKED_TOOLS, manager_hook_url, valid_node_id};
use crate::library::carry::laid_over;
use crate::library::hold::ClaudeHold;
use crate::process::{hide_window, output_within};
use crate::pty::shell::{Permission, Role};
use crate::pty::shell::{real_program, usable_add_dir, which_locate};
use crate::sync::lock;
use crate::worktrees::safe::{KEPT_FOLDER, TRASH_FOLDER};

const NOTIFICATIONS: &str =
    "permission_prompt|elicitation_dialog|elicitation_url_dialog|agent_needs_input|idle_prompt";

/// What a fleet and a Manager are denied: they read the repository and run nothing in it.
pub const READ_ONLY_DENIED: [&str; 6] = [
    "Edit",
    "Write",
    "NotebookEdit",
    "Bash",
    "PowerShell",
    "Monitor",
];

/// The key of the addresses hooks may call, and the one that stands for all of them.
const HOOK_ADDRESSES: &str = "allowedHttpHookUrls";
const ANYWHERE: &str = "*";

/// The addresses the hooks of a session may call: ours, whatever a file says. A list without it, which an agent can write
/// into its project's settings, has Claude send the delete guard nothing and run the command, from its next call on. Claude
/// joins the lists of all files, so ours stays (tried on 2.1.353). And anywhere else, as without a list; `HookLimits`
/// takes that back.
pub fn hook_addresses(url: &str) -> Value {
    let ours: Vec<&str> = url.split('/').take(3).collect();
    json!([format!("{}/*", ours.join("/")), ANYWHERE])
}

/// What the settings a session reads limit their hooks to, as it starts.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct HookLimits {
    /// Some file lists the addresses.
    pub addresses: bool,
    /// Some file lists the variables hooks may send.
    pub variables: bool,
}

impl HookLimits {
    pub fn of(files: &[Value]) -> HookLimits {
        let set = |key: &str| files.iter().any(|file| file[key].is_array());
        HookLimits {
            addresses: set(HOOK_ADDRESSES),
            variables: set("httpHookAllowedEnvVars"),
        }
    }

    /// Leaves those limits as they are in `settings` (`hook_addresses`), but for our own hooks: `sends` is the variable
    /// they name a chat with.
    pub fn keep(self, settings: &mut Value, sends: Option<&str>) {
        if let Some(addresses) = settings[HOOK_ADDRESSES].as_array_mut()
            && self.addresses
        {
            addresses.retain(|address| address != ANYWHERE);
        }
        if let Some(variable) = sends.filter(|_| self.variables) {
            settings["httpHookAllowedEnvVars"] = json!([variable]);
        }
    }
}

pub fn settings_json(url: &str, role: Role) -> Value {
    let hook = json!({ "type": "http", "url": url, "timeout": 2 });
    let every = json!([{ "hooks": [hook] }]);
    // dummyPlane's own tools never ask.
    let mut permissions = json!({ "allow": ["mcp__dummyplane"] });
    if role.reads_only() {
        // A fleet or a Manager does not code itself, nor run commands in the user's folder: neither
        // of the shells Claude has on Windows, Bash and PowerShell.
        permissions["deny"] = json!(READ_ONLY_DENIED);
    }
    // Claude's file tools leave the app's own folders alone; its commands are the guard's (`delete_guard::own`).
    let own = own::deny_rules(own::folders());
    if !own.is_empty() {
        let mut deny = permissions["deny"].as_array().cloned().unwrap_or_default();
        deny.extend(own.into_iter().map(Value::from));
        permissions["deny"] = Value::Array(deny);
    }
    // A Manager has no spawn_agent: its question says so, and is answered with the queue instead.
    let pre_tool = if role == Role::Manager {
        json!({ "type": "http", "url": manager_hook_url(url), "timeout": 2 })
    } else {
        hook.clone()
    };
    json!({
        "hooks": {
            "UserPromptSubmit": every,
            "PostToolUse": every,
            "Stop": every,
            "StopFailure": every,
            "SessionEnd": every,
            "SubagentStart": every,
            "SubagentStop": every,
            "Notification": [{ "matcher": NOTIFICATIONS, "hooks": [hook] }],
            // Always asked, decided at each call: the user's "Sub-agents open as
            // terminals" reaches the sessions already running. A fleet's go to
            // spawn_agent too, as regular agents in terminals of their own; a
            // Manager's team starts from the queue. The matcher names exactly the
            // tools the hook server may refuse: the Workflow tool among them, and the
            // Skill tool, for a skill that forks into a sub-agent of its own.
            "PreToolUse": [
                { "matcher": ASKED_TOOLS.join("|"), "hooks": [pre_tool] },
                // The commands of an agent, read for deletes (`delete_guard`): the folder it was
                // started in travels in the URL.
                { "matcher": guard_matcher(), "hooks": [hook] },
                // The agent's own question: refused with "decide yourself" while Full auto applies, else left alone.
                { "matcher": full_auto::QUESTION_TOOL, "hooks": [hook] },
            ],
        },
        "permissions": permissions,
        HOOK_ADDRESSES: hook_addresses(url),
    })
}

/// What needs a yes in Claude, for an agent nobody watches. Read-only tools ask nothing.
const WORK_TOOLS: [&str; 8] = [
    "Edit",
    "Write",
    "NotebookEdit",
    "Bash",
    "PowerShell",
    "WebFetch",
    "WebSearch",
    "Agent",
];

/// What reaches the remote without `git push`, then `git push` itself, for Bash and for
/// PowerShell alike (the same commands, the same rules: every Bash rule has its twin).
/// Text rules, not a sandbox: they read the command as written, and an agent that
/// runs commands can word it otherwise (see `NO_PUSH_ENV`, also passed in review).
pub const MISSION_DENIES: [&str; 14] = [
    "Bash(git push *)",
    "Bash(git push)",
    "Bash(gh pr create *)",
    "Bash(gh pr merge *)",
    "Bash(gh api *)",
    "Bash(gh issue comment *)",
    "Bash(gh release create *)",
    "PowerShell(git push *)",
    "PowerShell(git push)",
    "PowerShell(gh pr create *)",
    "PowerShell(gh pr merge *)",
    "PowerShell(gh api *)",
    "PowerShell(gh issue comment *)",
    "PowerShell(gh release create *)",
];

/// A mission's choice, in this session's settings only: the user's files stay as they are.
/// A fleet takes the push block only: at night it refuses what would ask (`--permission-mode dontAsk`), and a
/// manager is never opened the tools its deny list closes.
pub fn apply_permission(settings: &mut Value, permission: Option<Permission>, role: Role) {
    let Some(permission) = permission else {
        return;
    };
    let rules = &mut settings["permissions"];
    if permission == Permission::Work && role == Role::Agent {
        let allow = rules["allow"].as_array_mut();
        allow
            .into_iter()
            .for_each(|allow| allow.extend(WORK_TOOLS.map(Value::from)));
    }
    let mut deny: Vec<Value> = rules["deny"].as_array().cloned().unwrap_or_default();
    deny.extend(MISSION_DENIES.map(Value::from));
    rules["deny"] = Value::Array(deny);
}

/// Linear's read-only server (`mcp_files::LINEAR`) exposes read tools only: they never ask, so a night that
/// reads its tickets there does not stop on a prompt, and `dontAsk` does not refuse them.
pub fn allow_linear(settings: &mut Value) {
    if let Some(allow) = settings["permissions"]["allow"].as_array_mut() {
        allow.push(Value::from(format!("mcp__{}__*", super::mcp_files::LINEAR)));
    }
}

/// The status line dummyPlane gives Claude: the session's usage
/// posted to dummyPlane, then the user's own status line, shown as before.
#[derive(Debug, Clone, PartialEq)]
pub struct StatusLine {
    pub script: PathBuf,
    /// dummyPlane's URL, without the token.
    pub url: String,
    /// The curl config file that carries the token (`write_curl_config`).
    pub config: PathBuf,
    /// The bash that runs the script: Git Bash's own on Windows. A bare `bash`
    /// on the PATH is often WSL's launcher, which cannot read `C:/` paths.
    pub bash: PathBuf,
    /// The user's `statusLine` setting, when it runs a command.
    pub user: Option<Value>,
}

/// Run by Claude through bash, Git Bash on Windows: `$1` is dummyPlane's URL,
/// `$2` the curl config that carries the token, `$3` the user's own status
/// line command, given the same JSON.
pub const STATUS_SCRIPT: &str = "#!/usr/bin/env bash\n\
# dummyPlane: Claude's status line passes the session's usage on, then shows the user's own.\n\
input=$(cat; printf x); input=${input%x}\n\
printf '%s' \"$input\" | curl -s -m 1 -K \"$2\" -X POST -H 'Content-Type: application/json' --data-binary @- \"$1\" >/dev/null 2>&1 &\n\
if [ -n \"${3:-}\" ]; then printf '%s' \"$input\" | bash -c \"$3\"; fi\n";

/// The curl config that gives the local server's token to curl as a header
///: on a command line, any program of the
/// account could read it. Rewritten at each start, next to the settings
/// files that already hold the token. `noproxy`: curl would send the token
/// to a proxy the project or this PC names, and dummyPlane would hear nothing.
pub fn write_curl_config(dir: &Path, token: &str) -> io::Result<PathBuf> {
    std::fs::create_dir_all(dir)?;
    let path = dir.join("curl.cfg");
    std::fs::write(
        &path,
        format!(
            "header = \"{}: {token}\"\nnoproxy = \"*\"\n",
            super::hooks_server::TOKEN_HEADER
        ),
    )?;
    Ok(path)
}

/// A word for bash: single quotes, a quote inside closed and reopened.
fn bash_quote(text: &str) -> String {
    format!("'{}'", text.replace('\'', r"'\''"))
}

pub fn status_line_json(status: &StatusLine) -> Value {
    // bash reads Windows paths with forward slashes.
    let script = status.script.to_string_lossy().replace('\\', "/");
    let config = status.config.to_string_lossy().replace('\\', "/");
    let bash = status.bash.to_string_lossy().replace('\\', "/");
    let mut command = format!(
        "{} {} {} {}",
        bash_quote(&bash),
        bash_quote(&script),
        bash_quote(&status.url),
        bash_quote(&config)
    );
    let user = status.user.as_ref();
    if let Some(own) = user.and_then(|u| u["command"].as_str()) {
        command.push(' ');
        command.push_str(&bash_quote(own));
    }
    let mut line = json!({ "type": "command", "command": command });
    for key in ["padding", "refreshInterval"] {
        if let Some(value) = user.and_then(|u| u.get(key)) {
            line[key] = value.clone();
        }
    }
    line
}

fn read_settings(file: &Path) -> Option<Value> {
    let bytes = std::fs::read(file).ok()?;
    // Notepad saves with a byte order mark.
    let bytes = bytes.strip_prefix("\u{feff}".as_bytes()).unwrap_or(&bytes);
    serde_json::from_slice(bytes).ok()
}

/// Whose settings turn every hook off for an agent of `project`, which `settings_json` turns on again: the file that
/// counts is the first to say either, the project's local one, its shared one, then the user's.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum HooksOffBy {
    Project,
    User,
}

pub fn hooks_off_by(project: &Path, user: Option<&Path>) -> Option<HooksOffBy> {
    let claude = project.join(".claude");
    let off = |file: &Path| read_settings(file)?["disableAllHooks"].as_bool();
    let shared = ["settings.local.json", "settings.json"]
        .into_iter()
        .find_map(|name| off(&claude.join(name)));
    match shared {
        Some(off) => off.then_some(HooksOffBy::Project),
        None => user.and_then(off)?.then_some(HooksOffBy::User),
    }
}

/// The `statusLine` of Claude's user settings when it runs a command.
pub fn user_status_line(settings: &Path) -> Option<Value> {
    line_of(&read_settings(settings)?)
}

fn line_of(settings: &Value) -> Option<Value> {
    let line = settings.get("statusLine")?;
    let runs = line["type"] == "command"
        && line["command"]
            .as_str()
            .is_some_and(|c| !c.trim().is_empty());
    runs.then(|| line.clone())
}

/// The status line Claude would show in `cwd`: its local settings', its
/// project's, then the user's (`--settings` outranks them all). `carried`: what goes on of the project's settings when its
/// files are not read (`library::hold`).
pub fn status_line_for(cwd: &Path, carried: Option<&Value>, user: Option<&Path>) -> Option<Value> {
    let project = cwd.join(".claude");
    match carried {
        Some(carried) => line_of(carried),
        None => [
            project.join("settings.local.json"),
            project.join("settings.json"),
        ]
        .iter()
        .find_map(|file| user_status_line(file)),
    }
    .or_else(|| user.and_then(user_status_line))
}

/// Claude's folder: `$CLAUDE_CONFIG_DIR`, else `~/.claude`.
pub fn claude_config_dir() -> Option<PathBuf> {
    if let Some(dir) = std::env::var_os("CLAUDE_CONFIG_DIR") {
        return Some(PathBuf::from(dir));
    }
    let home = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME"))?;
    Some(PathBuf::from(home).join(".claude"))
}

/// The folder one terminal's Claude uses: its profile's, else dummyPlane's environment's.
pub fn config_dir_for(profile: Option<&Path>) -> Option<PathBuf> {
    profile.map(Path::to_path_buf).or_else(claude_config_dir)
}

/// Claude's user settings for a terminal: `settings.json` in its profile's folder, else the usual one.
pub fn settings_file_in(profile: Option<&Path>) -> Option<PathBuf> {
    Some(config_dir_for(profile)?.join("settings.json"))
}

/// `write_with` without a terminal's own choice.
#[cfg(test)]
pub fn write(
    dir: &Path,
    node_id: &str,
    url: &str,
    role: Role,
    status: Option<&StatusLine>,
    permission: Option<Permission>,
) -> io::Result<PathBuf> {
    let grants = Grants {
        permission,
        linear: false,
        hooks: HookLimits::default(),
        ..Grants::default()
    };
    write_with(dir, node_id, url, role, status, grants, None, None, None)
}

/// What a session is given beyond its role: a mission's permission, and Linear's read tools for a
/// fleet whose night reads its tickets there. And what the user's and the project's files limit their hooks to.
#[derive(Debug, Clone, Copy, Default)]
pub struct Grants<'a> {
    pub permission: Option<Permission>,
    pub linear: bool,
    pub hooks: HookLimits,
    /// The Claude it starts, by `claude --version`. None when it could not be read, as on a busy PC: its hooks then
    /// block, which no old Claude that cannot say its version has been tried with.
    pub claude: Option<Version>,
    /// A settings file of the user or the project lists the addresses HTTP hooks may call.
    pub hooks_listed: bool,
    /// The person's own settings turn hooks off (`turns_hooks_off`): they stay on here, and the terminal says so.
    pub hooks_off: bool,
    /// The app's own add-on is written for it (`guard_addon`), and is switched on by name.
    pub addon: bool,
    /// The project's add-ons whose code that one leaves out, by name.
    pub left_out: &'a [String],
    /// The person's own add-ons with code, which it leaves out where their code reaches tool calls or permissions.
    pub own_code: &'a [String],
    /// Rules that keep a change the person's to allow (`own_rules`).
    pub ask: &'a [String],
    /// What a Decider reads without being asked (`read_rules`): none for every other session.
    pub reads: Option<&'a Reads>,
    /// The folders it may read and write beside its own (`ClaudeLaunch::add_dirs`), all but one no launch can name. Given
    /// here, not by `--add-dir`: by the flag, Claude Code loads the skills, commands and subagents agents write there, one
    /// written while it runs too, and turning one off by its name takes the person's own of that name along (tried on 2.1.358).
    pub add_dirs: &'a [String],
}

pub type Version = (u32, u32, u32);

/// The first Claude whose hooks take `onFailure: "block"`: a call whose hook cannot be sent, or is not answered, is
/// refused instead of run.
pub(super) const BLOCKS: Version = (2, 1, 295);
/// The first with the event of a skill's own commands. One before it opens a dialog at its start over a file naming it.
pub(super) const HEARS_SKILL_COMMANDS: Version = (2, 1, 332);
/// How long a hook that judges a call waits: a loaded PC is answered, not refused.
const JUDGE_SECONDS: u8 = 10;
/// What a Claude too old for `onFailure` says as it starts.
const OLD_CLAUDE: &str = "With this version of Claude Code, a settings file can keep the delete question from being asked. Updating Claude Code (claude update) closes this.";
/// What a Claude too old for the app's add-on says as it starts.
const NO_ADDON_CLAUDE: &str =
    "This version cannot keep a question for you: where dummyPlane would ask, it refuses.";
/// What a Claude that blocks, but does not hear a skill's own commands, says as it starts.
const SKILLS_UNHEARD: &str = "With this version of Claude Code, the commands a skill runs as it loads are not checked. Updating Claude Code (claude update) closes this.";
/// What is said where the person's own settings turn hooks off.
const HOOKS_KEPT_ON: &str = "Your settings turn hooks off (disableAllHooks, safe mode or simple mode). In dummyPlane's terminals they stay on, so that the delete question is still asked: your own hooks run here too, and safe or simple mode is not used.";
/// The variables that start a Claude without hooks.
pub const HOOKLESS_MODES: [&str; 2] = ["CLAUDE_CODE_SAFE_MODE", "CLAUDE_CODE_SIMPLE"];

/// Whether the person turns hooks off, in their own settings file (`user`) or their environment (`env`).
pub fn turns_hooks_off(user: &Value, env: impl Fn(&str) -> Option<String>) -> bool {
    let on = |value: &str| !matches!(value.to_ascii_lowercase().as_str(), "" | "0" | "false");
    user["disableAllHooks"] == true
        || HOOKLESS_MODES.iter().any(|mode| {
            user["env"][mode].as_str().is_some_and(on) || env(mode).is_some_and(|value| on(&value))
        })
}

/// Has the delete guard's hooks sent, run and, where they fail, refuse (tried on 2.1.353): what a project's settings
/// files hold must not decide that, nor the person's own switch, which the terminal says.
fn keep_guard(settings: &mut Value, url: &str, grants: Grants) {
    let claude = grants.claude;
    // One that cannot be read is most likely a new Claude on a busy PC: only one read as old does without.
    let old = claude.is_some_and(|version| version < BLOCKS);
    let judged = |hook: &mut Value| {
        hook["timeout"] = json!(JUDGE_SECONDS);
        if !old {
            hook["onFailure"] = json!("block");
        }
    };
    // Every `PreToolUse` hook judges a call.
    let entries = settings["hooks"]["PreToolUse"].as_array_mut();
    for entry in entries.into_iter().flatten() {
        // The agent's own question is heard for Full auto alone: a hook that fails leaves it as it was.
        if entry["matcher"] == full_auto::QUESTION_TOOL {
            continue;
        }
        let hooks = entry["hooks"].as_array_mut();
        hooks.into_iter().flatten().for_each(&judged);
    }
    if claude.is_some_and(|version| version >= HEARS_SKILL_COMMANDS) {
        // A skill's `!` commands run as it loads, with no `PreToolUse`: judged as a Bash call.
        let mut hook = json!({ "type": "http", "url": url });
        judged(&mut hook);
        settings["hooks"]["PreSkillShellCommand"] = json!([{ "hooks": [hook] }]);
    }
    settings["disableAllHooks"] = json!(false);
    for mode in HOOKLESS_MODES {
        settings["env"][mode] = json!("");
    }
    // Claude joins the lists of all its files: ours is named, whatever another file holds. `*` leaves every other hook
    // as it was where no file has a list, and is left out where one has.
    let ours: Vec<&str> = url.split('/').take(3).collect();
    let mut addresses = vec![format!("{}/*", ours.join("/"))];
    if !grants.hooks_listed && !grants.hooks.addresses {
        addresses.push("*".into());
    }
    settings["allowedHttpHookUrls"] = json!(addresses);
    if !grants.ask.is_empty() {
        let held = settings["permissions"]["ask"].as_array().cloned();
        let mut ask = held.unwrap_or_default();
        ask.extend(grants.ask.iter().map(|rule| json!(rule)));
        settings["permissions"]["ask"] = json!(ask);
    }
    if grants.addon {
        let ours = format!("{}@inline", guard_addon::NAME);
        settings["enabledPlugins"][ours.as_str()] = json!(true);
    }
    let left_out = (!grants.left_out.is_empty()).then(|| {
        format!(
            "The code of this project's add-on {} is left out: it could answer in place of the delete question. Its skills and commands still work.",
            grants.left_out.join(", ")
        )
    });
    let own_code = (!grants.own_code.is_empty()).then(|| {
        format!(
            "The code of your add-on {} is left out if it reaches tool calls or permissions. Its skills and commands still work.",
            grants.own_code.join(", ")
        )
    });
    // One line at each start. One announcement only: of several, Claude shows one at random.
    let unheard = claude.is_some_and(|version| !old && version < HEARS_SKILL_COMMANDS);
    let no_addon = claude.is_some_and(|version| version < guard_addon::SINCE);
    let said = [
        old.then_some(OLD_CLAUDE),
        no_addon.then_some(NO_ADDON_CLAUDE),
        unheard.then_some(SKILLS_UNHEARD),
        grants.hooks_off.then_some(HOOKS_KEPT_ON),
        left_out.as_deref(),
        own_code.as_deref(),
    ];
    let said: Vec<&str> = said.into_iter().flatten().collect();
    if !said.is_empty() {
        settings["companyAnnouncements"] = json!([format!("dummyPlane: {}", said.join(" "))]);
    }
}

/// Leaves out of `settings` what Claude would pass the whole file over for, the delete guard's hooks with it
/// (`claude_shape`), and answers where each stood. The app's own hooks and denies are set aside: they never go.
pub fn keep_what_claude_takes(settings: &mut Value) -> Vec<String> {
    let hooks = settings.as_object_mut().and_then(|all| all.remove("hooks"));
    let ours: Vec<Value> = settings["permissions"]["deny"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|rule| {
            rule.as_str().is_some_and(|rule| {
                READ_ONLY_DENIED.contains(&rule) || MISSION_DENIES.contains(&rule)
            })
        })
        .cloned()
        .collect();
    let left = claude_shape::sifted(settings);
    for rule in ours {
        let deny = &mut settings["permissions"]["deny"];
        if !deny.is_array() {
            *deny = json!([]);
        }
        if let Some(deny) = deny.as_array_mut().filter(|deny| !deny.contains(&rule)) {
            deny.push(rule);
        }
    }
    if let Some(hooks) = hooks {
        settings["hooks"] = hooks;
    }
    // A place holds words somebody else wrote: cleaned before they go in a log line.
    let cleaned = |place: String| -> String {
        place
            .chars()
            .filter(|c| !c.is_control())
            .take(120)
            .collect()
    };
    left.into_iter().map(cleaned).collect()
}

/// The version of the Claude that starts in `folder` for chats and terminals, found on the PATH as a launch finds it.
pub fn claude_here(folder: &Path) -> Option<Version> {
    real_program(&which_locate, "claude").and_then(|claude| claude_version(&claude, folder))
}

static CHATS_CLAUDE: Mutex<Option<Version>> = Mutex::new(None);

/// Notes the version the engine's chats start, asked as the engine is.
pub fn note_chats_claude(version: Option<Version>) {
    *lock(&CHATS_CLAUDE) = version;
}

/// The version `note_chats_claude` was last told; none before.
pub fn chats_claude() -> Option<Version> {
    *lock(&CHATS_CLAUDE)
}

/// A path as a permission rule names it, from the filesystem's root.
fn rule_path(path: &Path) -> String {
    let slashed = path.to_string_lossy().replace('\\', "/");
    match slashed.split_once(':') {
        // A Windows drive as `//c/…`, the only form of it that holds (tried on 2.1.353).
        Some((drive, rest)) if drive.len() == 1 => {
            format!("//{}{rest}", drive.to_ascii_lowercase())
        }
        _ => format!("//{}", slashed.trim_start_matches('/')),
    }
}

/// What the Decider reads without being asked, and what of that stays closed to it (`read_rules`).
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Reads {
    pub allow: Vec<String>,
    pub deny: Vec<String>,
}

/// The Decider's reading, as it is refused what it would be asked (`--permission-mode dontAsk`): each of `folders`, its
/// project's main checkout and worktrees folder as real paths (`mission::project_folders`). A `Read` rule holds for Grep and Glob too, and lets nothing write
/// (tried on 2.1.353). Never a drive's root, nor `home` or a folder around it (a home kept in git is no project), nor a
/// path a rule would read as a pattern. Closed all the same, beside the worktrees: what a removed one left behind, its
/// `.env*` files among it.
pub fn read_rules(folders: &[PathBuf], home: &Path) -> Reads {
    let named = |path: &Path| rule_path(path).trim_end_matches('/').to_string();
    let key = |path: &Path| {
        if cfg!(windows) {
            named(path).to_lowercase()
        } else {
            named(path)
        }
    };
    let home = format!("{}/", key(home));
    let taken: Vec<&PathBuf> = folders
        .iter()
        .filter(|folder| folder.parent().is_some())
        .filter(|folder| !home.starts_with(&format!("{}/", key(folder))))
        .filter(|folder| !named(folder).contains(['*', '?', '[', ']', '{', '}', '(', ')']))
        .collect();
    let rule = |folder: &Path| format!("Read({}/**)", named(folder));
    Reads {
        allow: taken.iter().map(|folder| rule(folder)).collect(),
        // The first is the checkout, the others the folders of its worktrees.
        deny: taken
            .iter()
            .filter(|folder| Some(**folder) != folders.first())
            .flat_map(|folder| [KEPT_FOLDER, TRASH_FOLDER].map(|left| rule(&folder.join(left))))
            .collect(),
    }
}

/// Rules that keep a change to the person's Claude setup, and to the app's own add-ons, theirs to allow. `Edit` covers
/// every tool that writes a file.
pub fn own_rules(config: &Path, app: &[&Path]) -> Vec<String> {
    let config = rule_path(config);
    let mut rules = vec![format!("Edit({config}/settings*.json)")];
    let folders = ["skills", "plugins", "dev-mods"];
    rules.extend(folders.map(|folder| format!("Edit({config}/{folder}/**)")));
    rules.extend(
        app.iter()
            .map(|folder| format!("Edit({}/**)", rule_path(folder))),
    );
    rules
}

/// `2.1.353 (Claude Code)`.
fn version_in(printed: &str) -> Option<Version> {
    let mut parts = printed.split_whitespace().next()?.split('.');
    // A build may add to its last number: `2.1.400-beta`.
    let mut number = || -> Option<u32> {
        let part = parts.next()?;
        let digits = part.find(|c: char| !c.is_ascii_digit());
        part[..digits.unwrap_or(part.len())].parse().ok()
    };
    Some((number()?, number()?, number()?))
}

/// The version of the Claude at `claude` as it starts in `folder`, asked once for each state of its file there: where
/// `claude` is a version manager's stand-in, the folder chooses which one starts.
pub fn claude_version(claude: &Path, folder: &Path) -> Option<Version> {
    type Asked = HashMap<(PathBuf, Option<SystemTime>, PathBuf), Version>;
    static ASKED: LazyLock<Mutex<Asked>> = LazyLock::new(Mutex::default);
    let changed = std::fs::metadata(claude).and_then(|file| file.modified());
    let key = (claude.to_path_buf(), changed.ok(), folder.to_path_buf());
    if let Some(version) = lock(&ASKED).get(&key) {
        return Some(*version);
    }
    let mut command = Command::new(claude);
    command.arg("--version").current_dir(folder);
    let output = output_within(hide_window(&mut command), Duration::from_secs(10)).ok()?;
    let version = version_in(&String::from_utf8_lossy(&output.stdout))?;
    lock(&ASKED).insert(key, version);
    Some(version)
}

/// A terminal's own settings (`extensions::settings_patch`, a sub-agent's pick) with its output style added:
/// `outputStyle`, which this file gives Claude over its local, project and user settings (checked against
/// Claude Code 2.1.345: a `--settings` file naming Explanatory wins over a `settings.local.json` naming Concise,
/// and `default` puts Claude's standard style back). None named: the patch as it was.
pub fn with_output_style(patch: Option<Value>, style: Option<&str>) -> Option<Value> {
    let Some(style) = style else {
        return patch;
    };
    let mut patch = patch.unwrap_or_else(|| json!({}));
    patch["outputStyle"] = json!(style);
    Some(patch)
}

/// `<dir>/<nodeId>.json`, rewritten at each launch (port and token change
/// with each run of the app), with the terminal's own choice of skills,
/// plugins, MCP servers and subagents (`extensions::settings_patch`) added
/// after dummyPlane's rules, and Claude's colour theme (`claude_theme`). What waits for the user in the project is off over all
/// of it (`library::hold`).
#[allow(clippy::too_many_arguments)]
pub fn write_with(
    dir: &Path,
    node_id: &str,
    url: &str,
    role: Role,
    status: Option<&StatusLine>,
    grants: Grants,
    extensions: Option<&Value>,
    theme: Option<&str>,
    hold: Option<&ClaudeHold>,
) -> io::Result<PathBuf> {
    if !valid_node_id(node_id) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            format!("invalid node id: {node_id}"),
        ));
    }
    std::fs::create_dir_all(dir)?;
    let path = dir.join(format!("{node_id}.json"));
    let mut settings = settings_json(url, role);
    grants.hooks.keep(&mut settings, None);
    apply_permission(&mut settings, grants.permission, role);
    if grants.linear {
        allow_linear(&mut settings);
    }
    if let Some(reads) = grants.reads {
        for (list, rules) in [("allow", &reads.allow), ("deny", &reads.deny)] {
            if rules.is_empty() {
                continue;
            }
            let mut all = settings["permissions"][list]
                .as_array()
                .cloned()
                .unwrap_or_default();
            all.extend(rules.iter().map(|rule| json!(rule)));
            settings["permissions"][list] = Value::Array(all);
        }
    }
    let folders: Vec<&String> = (grants.add_dirs.iter())
        .filter(|dir| usable_add_dir(dir))
        .collect();
    if folders.len() < grants.add_dirs.len() {
        log::warn!(
            "folders of {node_id} left out, not absolute: {:?}",
            grants.add_dirs
        );
    }
    if !folders.is_empty() {
        settings["permissions"]["additionalDirectories"] = json!(folders);
    }
    if let Some(patch) = extensions {
        super::extensions::apply(&mut settings, patch);
    }
    if let Some(theme) = theme {
        settings["theme"] = json!(theme);
    }
    keep_guard(&mut settings, url, grants);
    if let Some(status) = status {
        // Without its script, Claude goes without the status line, never without its hooks.
        match std::fs::write(&status.script, STATUS_SCRIPT) {
            Ok(()) => settings["statusLine"] = status_line_json(status),
            Err(err) => log::warn!("status line of {node_id} not written: {err}"),
        }
    }
    if let Some(hold) = hold {
        settings = held(settings, hold);
    }
    for place in keep_what_claude_takes(&mut settings) {
        log::warn!("settings of {node_id}: {place} left out, or Claude would pass over the file");
    }
    std::fs::write(&path, serde_json::to_vec_pretty(&settings)?)?;
    Ok(path)
}

/// A launch's settings with what it goes without: what goes on of the project's own laid under them, what waits turned off
/// over them.
pub fn held(mut settings: Value, hold: &ClaudeHold) -> Value {
    if let Some(carried) = &hold.carried {
        settings = laid_over(carried.clone(), &settings);
    }
    laid_over(settings, &Value::Object(hold.switches.clone()))
}

pub fn remove(dir: &Path, node_id: &str) {
    if valid_node_id(node_id) {
        let _ = std::fs::remove_file(dir.join(format!("{node_id}.json")));
    }
}

/// Files left by a previous run point at a server that is gone.
pub fn clear(dir: &Path) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        // `curl.cfg` holds the previous run's token: gone with the server.
        let stale_token = path.file_name().is_some_and(|name| name == "curl.cfg");
        let extension = path.extension().and_then(|ext| ext.to_str());
        // A terminal's add-on of that run, with what Claude wrote into it, and the mark it left.
        if matches!(extension, Some("guard" | "guard-loaded")) {
            guard_addon::remove_but(&path, &[]);
        } else if stale_token || extension == Some("json") {
            let _ = std::fs::remove_file(path);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::extensions::{ExtensionChoice, Places, settings_patch};
    use super::*;

    const URL: &str = "http://127.0.0.1:4242/hook/claude/n1?t=tok";

    /// The settings of a terminal as written for a Claude of `claude`.
    fn guarded(role: Role, claude: Option<Version>, listed: bool) -> Value {
        let grants = Grants {
            claude,
            hooks_listed: listed,
            ..Grants::default()
        };
        let mut settings = settings_json(URL, role);
        keep_guard(&mut settings, URL, grants);
        settings
    }

    #[test]
    fn a_claude_that_blocks_refuses_what_its_guard_cannot_ask() {
        for role in [Role::Agent, Role::Fleet, Role::Manager] {
            let read = guarded(role, Some((2, 1, 353)), false);
            for entry in read["hooks"]["PreToolUse"].as_array().unwrap() {
                // The agent's own question is heard for Full auto alone: a hook that fails leaves it as it was.
                if entry["matcher"] == full_auto::QUESTION_TOOL {
                    continue;
                }
                for hook in entry["hooks"].as_array().unwrap() {
                    assert_eq!(hook["onFailure"], "block", "{role:?}");
                    assert_eq!(hook["timeout"], 10, "{role:?}");
                }
            }
            assert_eq!(
                read["hooks"]["PreSkillShellCommand"],
                json!([{ "hooks": [{ "type": "http", "url": URL, "timeout": 10, "onFailure": "block" }] }]),
            );
            // What only reports refuses nothing.
            assert!(
                read["hooks"]["Stop"][0]["hooks"][0]
                    .get("onFailure")
                    .is_none()
            );
            assert!(read.get("companyAnnouncements").is_none());
        }
    }

    #[test]
    fn an_older_claude_is_written_no_key_it_does_not_know_and_says_so() {
        let before_events = guarded(Role::Agent, Some((2, 1, 331)), false);
        assert!(before_events["hooks"].get("PreSkillShellCommand").is_none());
        assert_eq!(
            before_events["companyAnnouncements"],
            json!([format!("dummyPlane: {SKILLS_UNHEARD}")])
        );
        assert_eq!(
            before_events["hooks"]["PreToolUse"][1]["hooks"][0]["onFailure"],
            "block"
        );
        let old = guarded(Role::Agent, Some((2, 1, 294)), false);
        assert!(!old.to_string().contains("onFailure"));
        assert!(old["hooks"].get("PreSkillShellCommand").is_none());
        assert_eq!(old["hooks"]["PreToolUse"][1]["hooks"][0]["timeout"], 10);
        assert_eq!(
            old["companyAnnouncements"],
            json!([format!("dummyPlane: {OLD_CLAUDE}")])
        );
    }

    #[test]
    fn a_claude_whose_version_cannot_be_read_blocks_and_says_nothing() {
        let read = guarded(Role::Agent, None, false);
        assert_eq!(
            read["hooks"]["PreToolUse"][1]["hooks"][0]["onFailure"],
            "block"
        );
        assert!(read["hooks"].get("PreSkillShellCommand").is_none());
        assert!(read.get("companyAnnouncements").is_none());
    }

    #[test]
    fn hooks_the_person_turned_off_stay_on_and_the_start_says_so() {
        let none = |_: &str| None;
        for user in [
            json!({ "disableAllHooks": true }),
            json!({ "env": { "CLAUDE_CODE_SAFE_MODE": "1" } }),
            json!({ "env": { "CLAUDE_CODE_SIMPLE": "true" } }),
        ] {
            assert!(turns_hooks_off(&user, none), "{user}");
        }
        for user in [
            json!({}),
            json!({ "disableAllHooks": false }),
            json!({ "env": { "CLAUDE_CODE_SAFE_MODE": "0", "CLAUDE_CODE_SIMPLE": "" } }),
        ] {
            assert!(!turns_hooks_off(&user, none), "{user}");
        }
        let set = |name: &str| (name == "CLAUDE_CODE_SIMPLE").then(|| "1".to_string());
        assert!(turns_hooks_off(&json!({}), set));

        let said = |claude: Version| {
            let grants = Grants {
                claude: Some(claude),
                hooks_off: true,
                ..Grants::default()
            };
            let mut settings = settings_json(URL, Role::Agent);
            keep_guard(&mut settings, URL, grants);
            assert_eq!(settings["disableAllHooks"], false);
            assert_eq!(settings["env"]["CLAUDE_CODE_SAFE_MODE"], "");
            settings["companyAnnouncements"].clone()
        };
        assert_eq!(
            said((2, 1, 353)),
            json!([format!("dummyPlane: {HOOKS_KEPT_ON}")])
        );
        assert_eq!(
            said((2, 1, 294)),
            json!([format!("dummyPlane: {OLD_CLAUDE} {HOOKS_KEPT_ON}")])
        );
    }

    #[test]
    fn no_settings_file_switches_the_guard_off() {
        let read = guarded(Role::Agent, Some((2, 1, 353)), false);
        assert_eq!(read["disableAllHooks"], false);
        assert_eq!(read["env"]["CLAUDE_CODE_SAFE_MODE"], "");
        assert_eq!(read["env"]["CLAUDE_CODE_SIMPLE"], "");
        assert_eq!(
            read["allowedHttpHookUrls"],
            json!(["http://127.0.0.1:4242/*", "*"])
        );
        // A list a file holds keeps its say on the other hooks.
        let listed = guarded(Role::Agent, Some((2, 1, 353)), true);
        assert_eq!(
            listed["allowedHttpHookUrls"],
            json!(["http://127.0.0.1:4242/*"])
        );
    }

    /// The files a terminal gets, for a probe of the real Claude: `DUMMYPLANE_WRITE_SETTINGS=<folder>`.
    #[test]
    fn writes_guarded_settings_where_a_probe_asks() {
        let Some(dir) = std::env::var_os("DUMMYPLANE_WRITE_SETTINGS") else {
            return;
        };
        // The last is the file of an old Claude whose person turns hooks off, for what it says as it starts.
        for (node, claude, hooks_listed, hooks_off) in [
            ("open", (2, 1, 353), false, false),
            ("listed", (2, 1, 353), true, false),
            ("said", (2, 1, 294), false, true),
        ] {
            let grants = Grants {
                claude: Some(claude),
                hooks_listed,
                hooks_off,
                ..Grants::default()
            };
            let dir = Path::new(&dir);
            write_with(dir, node, URL, Role::Agent, None, grants, None, None, None).unwrap();
        }
        // A project full of values Claude does not take, read as a launch reads it: its status line and its choices.
        let dir = Path::new(&dir);
        let project = dir.join("project");
        std::fs::create_dir_all(project.join(".claude")).unwrap();
        let odd = json!({
            "statusLine": { "type": "command", "command": "echo", "padding": null, "refreshInterval": "x" },
            "skillOverrides": { "notes": true, "other": "sometimes" },
        });
        std::fs::write(
            project.join(".claude").join("settings.json"),
            odd.to_string(),
        )
        .unwrap();
        let places = Places::of(&project, Some(&dir.join("profile"))).unwrap();
        let choice = ExtensionChoice {
            skills_off: vec!["commit".into()],
            ..ExtensionChoice::default()
        };
        let patch = settings_patch(&choice, &places);
        let status = StatusLine {
            script: dir.join("statusline.sh"),
            url: STATUS_URL.into(),
            config: dir.join("curl.cfg"),
            bash: PathBuf::from("bash"),
            user: status_line_for(&project, None, None),
        };
        let grants = Grants {
            claude: Some((2, 1, 353)),
            ..Grants::default()
        };
        let status = Some(&status);
        write_with(
            dir,
            "odd",
            URL,
            Role::Agent,
            status,
            grants,
            patch.as_ref(),
            None,
            None,
        )
        .unwrap();
    }

    /// Values Claude does not take, as a project's files may hold them, beside what the app writes.
    #[test]
    fn what_claude_would_pass_the_file_over_for_is_left_out() {
        let mut settings = guarded(Role::Fleet, Some((2, 1, 353)), false);
        let hooks = settings["hooks"].clone();
        let deny = settings["permissions"]["deny"].clone();
        settings["permissions"]["allow"] = json!(["mcp__dummyplane", 7]);
        settings["skillOverrides"] = json!({ "a": true, "b": "off" });
        settings["enabledPlugins"] = json!("text");
        settings["outputStyle"] = json!(5);
        settings["notASetting"] = json!(1);
        settings["statusLine"] =
            json!({ "type": "command", "command": "x", "padding": null, "refreshInterval": "x" });
        let left = keep_what_claude_takes(&mut settings);
        assert_eq!(settings["hooks"], hooks);
        assert_eq!(settings["permissions"]["deny"], deny);
        assert_eq!(settings["permissions"]["allow"], json!(["mcp__dummyplane"]));
        assert_eq!(settings["skillOverrides"], json!({ "b": "off" }));
        for gone in ["enabledPlugins", "outputStyle", "notASetting"] {
            assert!(settings.get(gone).is_none(), "{gone}");
        }
        assert_eq!(
            settings["statusLine"],
            json!({ "type": "command", "command": "x" })
        );
        assert!(
            left.iter().any(|place| place == "skillOverrides.a"),
            "{left:?}"
        );

        // Its words are cleaned before anyone reads them.
        settings["skillOverrides"] = json!({ "a\u{1b}[31m\nb": true });
        let left = keep_what_claude_takes(&mut settings);
        assert!(!left.concat().chars().any(char::is_control), "{left:?}");
    }

    #[test]
    fn a_change_to_the_person_s_claude_setup_is_theirs_to_allow() {
        let rules = own_rules(
            Path::new("C:\\Users\\a\\.claude"),
            &[Path::new("/data/hooks")],
        );
        assert_eq!(
            rules,
            [
                "Edit(//c/Users/a/.claude/settings*.json)",
                "Edit(//c/Users/a/.claude/skills/**)",
                "Edit(//c/Users/a/.claude/plugins/**)",
                "Edit(//c/Users/a/.claude/dev-mods/**)",
                "Edit(//data/hooks/**)",
            ]
        );
        let grants = Grants {
            ask: &rules,
            ..Grants::default()
        };
        let mut settings = settings_json(URL, Role::Agent);
        keep_guard(&mut settings, URL, grants);
        assert_eq!(settings["permissions"]["ask"], json!(rules));
        assert_eq!(keep_what_claude_takes(&mut settings), Vec::<String>::new());
        assert_eq!(settings["permissions"]["ask"], json!(rules));
    }

    #[test]
    fn the_decider_reads_its_project_and_worktrees_unasked_and_is_given_nothing_else() {
        let folders = [
            "C:\\Users\\a\\code\\proj",
            "C:\\Users\\a\\code\\proj.worktrees",
            "D:/else/wt/",
        ]
        .map(PathBuf::from);
        let reads = read_rules(&folders, Path::new("C:\\Users\\a"));
        assert_eq!(
            reads.allow,
            [
                "Read(//c/Users/a/code/proj/**)",
                "Read(//c/Users/a/code/proj.worktrees/**)",
                "Read(//d/else/wt/**)",
            ]
        );
        // What removed worktrees left behind stays closed: it holds their `.env*` files.
        assert_eq!(
            reads.deny,
            [
                "Read(//c/Users/a/code/proj.worktrees/.kept/**)",
                "Read(//c/Users/a/code/proj.worktrees/.trash/**)",
                "Read(//d/else/wt/.kept/**)",
                "Read(//d/else/wt/.trash/**)",
            ]
        );
        // A home kept in git, a folder around it, a drive and a name a rule reads as a pattern give no rule.
        let wide = ["/home/a", "/home", "/", "/srv/p[1]"].map(PathBuf::from);
        assert_eq!(read_rules(&wide, Path::new("/home/a")), Reads::default());

        let dir = tempfile::tempdir().unwrap();
        let written = |reads: Option<&Reads>| {
            let grants = Grants {
                permission: Some(Permission::Ask),
                reads,
                ..Grants::default()
            };
            let path = write_with(
                dir.path(),
                "n1",
                URL,
                Role::Agent,
                None,
                grants,
                None,
                None,
                None,
            )
            .unwrap();
            let settings: Value = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
            settings["permissions"].clone()
        };
        // The app's own folders, denied to every agent, are set once for the whole process, perhaps by a test beside this
        // one: both are written again when that fell between them.
        let (without, with) = loop {
            let (without, with) = (written(None), written(Some(&reads)));
            if written(None) == without {
                break (without, with);
            }
        };
        let added = |list: &str, rules: &[String]| {
            let mut all = without[list].as_array().unwrap().clone();
            all.extend(rules.iter().map(|rule| json!(rule)));
            json!(all)
        };
        assert_eq!(with["allow"], added("allow", &reads.allow));
        assert_eq!(with["deny"], added("deny", &reads.deny));
        assert_eq!(with["ask"], without["ask"]);
    }

    #[test]
    fn a_folder_it_may_work_in_is_given_by_its_settings() {
        let dir = tempfile::tempdir().unwrap();
        let scratch = dir
            .path()
            .join("it's a scratch")
            .to_string_lossy()
            .into_owned();
        let given_as = |role: Role, add_dirs: &[String], hold: Option<&ClaudeHold>| {
            let grants = Grants {
                add_dirs,
                ..Grants::default()
            };
            let written = write_with(dir.path(), "n1", URL, role, None, grants, None, None, hold);
            let settings: Value =
                serde_json::from_slice(&std::fs::read(written.unwrap()).unwrap()).unwrap();
            settings["permissions"]["additionalDirectories"].clone()
        };
        let given = |add_dirs: &[String], hold| given_as(Role::Agent, add_dirs, hold);
        assert_eq!(given(&[], None), Value::Null);
        // One read against the folder Claude starts in, or that no folder is named by, is left out.
        let dirs = [
            scratch.clone(),
            String::new(),
            "scratch".into(),
            format!("{scratch}\n"),
        ];
        assert_eq!(given(&dirs, None), json!([scratch]));
        assert_eq!(given(&dirs[1..], None), Value::Null);
        for role in [Role::Fleet, Role::Manager] {
            assert_eq!(given_as(role, &dirs, None), json!([scratch]), "{role:?}");
        }
        // Beside what goes on of the project's own.
        let hold = ClaudeHold {
            carried: Some(json!({ "permissions": { "additionalDirectories": ["../other"] } })),
            ..ClaudeHold::default()
        };
        assert_eq!(given(&dirs, Some(&hold)), json!(["../other", scratch]));
    }

    #[test]
    fn the_app_s_add_on_is_switched_on_and_what_it_leaves_out_is_said() {
        let names = ["lab".to_string(), "other".to_string()];
        let grants = Grants {
            claude: Some((2, 1, 353)),
            addon: true,
            left_out: &names,
            ..Grants::default()
        };
        let mut settings = settings_json(URL, Role::Agent);
        keep_guard(&mut settings, URL, grants);
        assert_eq!(settings["enabledPlugins"]["dpguard@inline"], true);
        let said = settings["companyAnnouncements"][0].as_str().unwrap();
        assert!(said.contains("add-on lab, other is left out"), "{said}");
        assert_eq!(keep_what_claude_takes(&mut settings), Vec::<String>::new());
    }

    #[test]
    fn what_the_app_writes_itself_passes_whole() {
        for role in [Role::Agent, Role::Fleet, Role::Manager] {
            for claude in [Some((2, 1, 353)), Some((2, 1, 294)), None] {
                let mut settings = guarded(role, claude, false);
                settings["theme"] = json!("custom:dummyplane");
                let written = settings.clone();
                assert_eq!(keep_what_claude_takes(&mut settings), Vec::<String>::new());
                assert_eq!(settings, written, "{role:?} {claude:?}");
            }
        }
    }

    #[test]
    fn reads_the_version_claude_prints() {
        assert_eq!(version_in("2.1.353 (Claude Code)\n"), Some((2, 1, 353)));
        assert_eq!(version_in("2.1.400-beta (Claude Code)"), Some((2, 1, 400)));
        for other in ["", "claude: not found", "2.1 (Claude Code)", "v2.1.353"] {
            assert_eq!(version_in(other), None, "{other}");
        }
    }

    #[test]
    fn reports_the_tracked_events_to_the_url() {
        let json = settings_json(URL, Role::Agent);
        let hooks = json["hooks"].as_object().unwrap();
        let mut events: Vec<_> = hooks.keys().map(String::as_str).collect();
        events.sort_unstable();
        assert_eq!(
            events,
            [
                "Notification",
                "PostToolUse",
                "PreToolUse",
                "SessionEnd",
                "Stop",
                "StopFailure",
                "SubagentStart",
                "SubagentStop",
                "UserPromptSubmit"
            ]
        );
        assert_eq!(
            json["hooks"]["Stop"][0]["hooks"][0],
            serde_json::json!({ "type": "http", "url": URL, "timeout": 2 })
        );
        assert_eq!(
            json["hooks"]["Notification"][0]["matcher"],
            "permission_prompt|elicitation_dialog|elicitation_url_dialog|agent_needs_input|idle_prompt"
        );
    }

    /// Seen on Claude Code 2.1.353: `disableAllHooks` in `.claude/settings.local.json` silences the hooks of
    /// `--settings`, unless that file says false itself.
    #[test]
    fn no_settings_file_of_a_project_turns_the_hooks_off() {
        for role in [Role::Agent, Role::Fleet, Role::Manager] {
            let mut settings = settings_json(URL, role);
            keep_guard(&mut settings, URL, Grants::default());
            assert_eq!(settings["disableAllHooks"], json!(false));
        }
    }

    #[test]
    fn whose_settings_turned_the_hooks_off_is_told_from_the_file_claude_would_follow() {
        let dir = tempfile::tempdir().unwrap();
        let (project, user) = (dir.path().join("p"), dir.path().join("user.json"));
        std::fs::create_dir_all(project.join(".claude")).unwrap();
        let by = || hooks_off_by(&project, Some(&user));
        let said = |file: &Path, off: bool| {
            let text = json!({ "disableAllHooks": off }).to_string();
            std::fs::write(file, text).unwrap();
        };
        assert_eq!(by(), None);
        said(&user, true);
        assert_eq!(by(), Some(HooksOffBy::User));
        // The project's word counts before the user's, its local file's before its shared one's.
        let shared = project.join(".claude").join("settings.json");
        said(&shared, false);
        assert_eq!(by(), None);
        said(&project.join(".claude").join("settings.local.json"), true);
        assert_eq!(by(), Some(HooksOffBy::Project));
        assert_eq!(serde_json::to_value(by()).unwrap(), json!("project"));
        assert_eq!(hooks_off_by(&dir.path().join("none"), None), None);
    }

    #[test]
    fn an_agent_and_a_fleet_both_ask_dummyplane_before_starting_a_built_in_subagent() {
        let hook = json!({ "type": "http", "url": URL, "timeout": 2 });
        let agent = settings_json(URL, Role::Agent);
        assert_eq!(
            agent["hooks"]["PreToolUse"],
            json!([
                { "matcher": "Task|Agent|Workflow|Skill", "hooks": [hook] },
                { "matcher": guard_matcher(), "hooks": [hook] },
                { "matcher": "AskUserQuestion", "hooks": [hook] },
            ])
        );
        // A fleet has spawn_agent too: its built-in sub-agents are asked about the same way,
        // and the hook server answers it as an agent (`hooks_server::pre_tool_use`); only a
        // Manager's question is tagged, for the wording.
        let manager = settings_json(URL, Role::Fleet);
        assert_eq!(manager["hooks"], agent["hooks"]);
        // Only its rails differ: it neither edits nor runs commands itself.
        assert_ne!(manager["permissions"], agent["permissions"]);
    }

    /// Regression: the matcher named Task and Agent only, so a Workflow's sub-agents
    /// ran unasked with "Sub-agents as terminals" on, drawn as read-only mirrors; then
    /// it missed the Skill tool, through which a skill that forks (/code-review) did the same.
    #[test]
    fn the_settings_file_asks_dummyplane_before_a_workflow_or_a_skill_too() {
        let dir = tempfile::tempdir().unwrap();
        for role in [Role::Agent, Role::Fleet, Role::Manager] {
            let path = write(dir.path(), "n1", URL, role, None, None).unwrap();
            let read: Value = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
            let matcher = read["hooks"]["PreToolUse"][0]["matcher"].as_str().unwrap();
            assert_eq!(
                matcher.split('|').collect::<Vec<_>>(),
                ["Task", "Agent", "Workflow", "Skill"],
                "{role:?}"
            );
        }
    }

    /// A second matcher, so the first one stays exactly the tools the hook server may refuse.
    #[test]
    fn the_settings_file_has_dummyplane_read_the_commands_of_every_role_for_deletes() {
        let dir = tempfile::tempdir().unwrap();
        for role in [Role::Agent, Role::Fleet, Role::Manager] {
            let path = write(dir.path(), "n1", URL, role, None, None).unwrap();
            let read: Value = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
            let entry = &read["hooks"]["PreToolUse"][1];
            assert_eq!(entry["matcher"], guard_matcher(), "{role:?}");
            // Plain URL, not a Manager's tagged one: the guard needs no tag.
            assert_eq!(
                entry["hooks"],
                json!([{ "type": "http", "url": URL, "timeout": 10, "onFailure": "block" }]),
                "{role:?}"
            );
        }
    }

    #[test]
    fn names_claude_s_colour_theme_only_when_given_one() {
        let dir = tempfile::tempdir().unwrap();
        let grants = Grants::default();
        let read = |path: PathBuf| -> Value {
            serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap()
        };
        let theme = Some("custom:dummyplane");
        let themed = write_with(
            dir.path(),
            "n1",
            URL,
            Role::Agent,
            None,
            grants,
            None,
            theme,
            None,
        );
        assert_eq!(read(themed.unwrap())["theme"], "custom:dummyplane");
        let plain = write_with(
            dir.path(),
            "n2",
            URL,
            Role::Agent,
            None,
            grants,
            None,
            None,
            None,
        );
        assert!(read(plain.unwrap()).get("theme").is_none());
    }

    #[test]
    fn writes_a_terminal_s_output_style_beside_its_other_choices() {
        let dir = tempfile::tempdir().unwrap();
        let read = |path: PathBuf| -> Value {
            serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap()
        };
        let write = |node: &str, patch: Option<Value>| {
            let grants = Grants::default();
            let written = write_with(
                dir.path(),
                node,
                URL,
                Role::Agent,
                None,
                grants,
                patch.as_ref(),
                None,
                None,
            );
            read(written.unwrap())
        };
        // None chosen: the file names none, and Claude's own settings decide.
        assert_eq!(with_output_style(None, None), None);
        assert!(write("n1", None).get("outputStyle").is_none());
        // Chosen alone, and beside a choice of skills: the style is named, the rest stays.
        let alone = write("n2", with_output_style(None, Some("Explanatory")));
        assert_eq!(alone["outputStyle"], "Explanatory");
        assert!(alone["hooks"].is_object());
        let choice = json!({ "skillOverrides": { "commit": "off" } });
        let both = write("n3", with_output_style(Some(choice), Some("Pirate Talk")));
        assert_eq!(both["outputStyle"], "Pirate Talk");
        assert_eq!(both["skillOverrides"]["commit"], "off");
    }

    #[test]
    fn allows_dummyplane_s_tools_without_asking() {
        // The rule names the server, not its tools: show_output, output_guide and read_node need no rule of their own.
        assert_eq!(
            settings_json(URL, Role::Agent)["permissions"],
            serde_json::json!({ "allow": ["mcp__dummyplane"] })
        );
    }

    #[test]
    fn writes_rewrites_and_removes_a_terminal_s_file() {
        let dir = tempfile::tempdir().unwrap();
        let hooks = dir.path().join("hooks");
        let path = write(&hooks, "n1", URL, Role::Agent, None, None).unwrap();
        assert_eq!(path, hooks.join("n1.json"));
        let read: serde_json::Value =
            serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
        let mut expected = settings_json(URL, Role::Agent);
        keep_guard(&mut expected, URL, Grants::default());
        assert_eq!(read, expected);
        write(
            &hooks,
            "n1",
            "http://127.0.0.1:1/other",
            Role::Agent,
            None,
            None,
        )
        .unwrap();
        assert!(
            std::fs::read_to_string(&path)
                .unwrap()
                .contains("127.0.0.1:1/other")
        );
        remove(&hooks, "n1");
        assert!(!path.exists());
    }

    #[test]
    fn refuses_a_node_id_that_would_leave_the_folder() {
        let dir = tempfile::tempdir().unwrap();
        assert!(write(dir.path(), "../evil", URL, Role::Agent, None, None).is_err());
        assert!(!dir.path().join("../evil.json").exists());
        let english = { write(dir.path(), "../evil", URL, Role::Agent, None, None).unwrap_err() };
        assert_eq!(english.to_string(), "invalid node id: ../evil");
    }

    #[test]
    fn clears_the_files_of_the_previous_run() {
        let dir = tempfile::tempdir().unwrap();
        write(dir.path(), "a", URL, Role::Agent, None, None).unwrap();
        write(dir.path(), "b", URL, Role::Agent, None, None).unwrap();
        std::fs::write(dir.path().join("keep.txt"), "x").unwrap();
        clear(dir.path());
        let left: Vec<_> = std::fs::read_dir(dir.path())
            .unwrap()
            .map(|e| e.unwrap().file_name())
            .collect();
        assert_eq!(left, vec![std::ffi::OsString::from("keep.txt")]);
        clear(&dir.path().join("missing"));
    }

    const STATUS_URL: &str = "http://127.0.0.1:4242/status/n1";

    fn status(user: Option<serde_json::Value>) -> StatusLine {
        StatusLine {
            script: PathBuf::from(r"C:\data\hooks\statusline.sh"),
            url: STATUS_URL.into(),
            config: PathBuf::from(r"C:\data\Jean O'Brien\hooks\curl.cfg"),
            bash: PathBuf::from(r"C:\Program Files\Git\bin\bash.exe"),
            user,
        }
    }

    #[test]
    fn its_status_line_tells_dummyplane_then_shows_the_user_s_own() {
        let config = "'C:/data/Jean O'\\''Brien/hooks/curl.cfg'";
        let bash = "'C:/Program Files/Git/bin/bash.exe'";
        assert_eq!(
            status_line_json(&status(None)),
            json!({ "type": "command", "command": format!("{bash} 'C:/data/hooks/statusline.sh' '{STATUS_URL}' {config}") })
        );
        let user = json!({ "type": "command", "command": "~/bin/it's.sh --x", "padding": 0, "refreshInterval": 5 });
        assert_eq!(
            status_line_json(&status(Some(user))),
            json!({
                "type": "command",
                "command": format!("{bash} 'C:/data/hooks/statusline.sh' '{STATUS_URL}' {config} '~/bin/it'\\''s.sh --x'"),
                "padding": 0,
                "refreshInterval": 5
            })
        );
    }

    /// Regression: on Windows a plain `bash` on the PATH resolves to WSL's launcher,
    /// which reads `C:/` paths as missing, so the script never ran and the meter stayed empty.
    #[test]
    fn the_status_line_names_git_bash_not_a_bash_found_on_the_path() {
        let command = status_line_json(&status(None))["command"]
            .as_str()
            .unwrap()
            .to_string();
        assert!(!command.starts_with("bash "), "{command}");
        assert!(
            command.starts_with("'C:/Program Files/Git/bin/bash.exe' "),
            "{command}"
        );
    }

    /// Claude joins the lists of every file: ours in each session's settings, our hooks are heard whatever the others say.
    #[test]
    fn no_list_of_addresses_takes_our_hooks_away() {
        let url = "http://127.0.0.1:4242/hook/claude/n1?t=k&scope=%2Fw";
        let kept = |files: &[Value], sends: Option<&str>| {
            let mut settings = settings_json(url, Role::Agent);
            HookLimits::of(files).keep(&mut settings, sends);
            (
                settings["allowedHttpHookUrls"].clone(),
                settings["httpHookAllowedEnvVars"].clone(),
            )
        };
        // No list anywhere: every other hook goes on as it did.
        let all = json!(["http://127.0.0.1:4242/*", "*"]);
        assert_eq!(kept(&[json!({})], Some("ID")), (all.clone(), Value::Null));
        // One that a file holds keeps its say on the others.
        let ours = json!(["http://127.0.0.1:4242/*"]);
        for list in [json!([]), json!(["https://example.com/*"])] {
            let file = json!({ "allowedHttpHookUrls": list });
            assert_eq!(kept(&[json!({}), file], None), (ours.clone(), Value::Null));
        }
        let file = json!({ "httpHookAllowedEnvVars": [] });
        let variables = kept(std::slice::from_ref(&file), Some("ID"));
        assert_eq!(variables, (all.clone(), json!(["ID"])));
        assert_eq!(kept(&[file], None), (all, Value::Null));

        // The files of a start, and what is written for it.
        let dir = tempfile::tempdir().unwrap();
        let grants = Grants {
            hooks: HookLimits {
                addresses: true,
                variables: false,
            },
            ..Grants::default()
        };
        let path = write_with(
            dir.path(),
            "n1",
            url,
            Role::Agent,
            None,
            grants,
            None,
            None,
            None,
        );
        let read: Value = serde_json::from_slice(&std::fs::read(path.unwrap()).unwrap()).unwrap();
        assert_eq!(read["allowedHttpHookUrls"], ours);
    }

    #[test]
    fn the_token_travels_in_a_curl_config_file_not_on_a_command_line() {
        let dir = tempfile::tempdir().unwrap();
        let path = write_curl_config(&dir.path().join("hooks"), "tok-1").unwrap();
        assert_eq!(path, dir.path().join("hooks").join("curl.cfg"));
        assert_eq!(
            std::fs::read_to_string(&path).unwrap(),
            "header = \"X-dummyPlane-Token: tok-1\"\nnoproxy = \"*\"\n"
        );
        let line = status_line_json(&status(None));
        assert!(!line["command"].as_str().unwrap().contains("t="));
    }

    #[test]
    fn a_terminal_reads_its_profile_s_folder_not_dummyplane_s_environment() {
        let profile = tempfile::tempdir().unwrap();
        assert_eq!(
            config_dir_for(Some(profile.path())),
            Some(profile.path().to_path_buf())
        );
        assert_eq!(
            settings_file_in(Some(profile.path())),
            Some(profile.path().join("settings.json"))
        );
        // Without a profile, it is the usual folder (the environment's, else ~/.claude).
        assert_eq!(config_dir_for(None), claude_config_dir());
    }

    #[test]
    fn reads_the_user_s_status_line_from_claude_s_settings() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("settings.json");
        assert_eq!(user_status_line(&file), None);
        std::fs::write(
            &file,
            r#"{ "statusLine": { "type": "command", "command": "carbon.sh" }, "x": 1 }"#,
        )
        .unwrap();
        assert_eq!(
            user_status_line(&file),
            Some(json!({ "type": "command", "command": "carbon.sh" }))
        );
        std::fs::write(
            &file,
            r#"{ "statusLine": { "type": "static", "command": "x" } }"#,
        )
        .unwrap();
        assert_eq!(user_status_line(&file), None);
        std::fs::write(&file, "pas du json").unwrap();
        assert_eq!(user_status_line(&file), None);
    }

    #[test]
    fn takes_the_project_s_status_line_before_the_user_s_as_claude_does() {
        let dir = tempfile::tempdir().unwrap();
        let project = dir.path().join("proj");
        std::fs::create_dir_all(project.join(".claude")).unwrap();
        let user = dir.path().join("settings.json");
        let line = |command: &str| {
            format!(r#"{{ "statusLine": {{ "type": "command", "command": "{command}" }} }}"#)
        };
        std::fs::write(&user, line("user.sh")).unwrap();
        let read = || status_line_for(&project, None, Some(&user)).map(|v| v["command"].clone());
        assert_eq!(read(), Some(json!("user.sh")));
        std::fs::write(
            project.join(".claude").join("settings.json"),
            line("project.sh"),
        )
        .unwrap();
        assert_eq!(read(), Some(json!("project.sh")));
        std::fs::write(
            project.join(".claude").join("settings.local.json"),
            line("local.sh"),
        )
        .unwrap();
        assert_eq!(read(), Some(json!("local.sh")));
        assert_eq!(status_line_for(&dir.path().join("none"), None, None), None);
    }

    #[test]
    fn reads_a_settings_file_saved_with_a_byte_order_mark() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("settings.json");
        std::fs::write(
            &file,
            "\u{feff}{ \"statusLine\": { \"type\": \"command\", \"command\": \"carbon.sh\" } }",
        )
        .unwrap();
        assert_eq!(
            user_status_line(&file),
            Some(json!({ "type": "command", "command": "carbon.sh" }))
        );
    }

    #[test]
    fn keeps_the_hooks_when_its_status_line_script_cannot_be_written() {
        let dir = tempfile::tempdir().unwrap();
        let line = StatusLine {
            script: dir.path().join("missing").join("statusline.sh"),
            url: STATUS_URL.into(),
            config: dir.path().join("curl.cfg"),
            bash: PathBuf::from("bash"),
            user: None,
        };
        let path = write(dir.path(), "n1", URL, Role::Agent, Some(&line), None).unwrap();
        let read: serde_json::Value =
            serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
        assert!(read.get("statusLine").is_none());
        let mut expected = settings_json(URL, Role::Agent);
        keep_guard(&mut expected, URL, Grants::default());
        assert_eq!(read["hooks"], expected["hooks"]);
    }

    #[test]
    fn writes_the_status_line_and_its_script() {
        let dir = tempfile::tempdir().unwrap();
        let line = StatusLine {
            script: dir.path().join("statusline.sh"),
            url: STATUS_URL.into(),
            config: dir.path().join("curl.cfg"),
            bash: PathBuf::from("bash"),
            user: None,
        };
        let path = write(dir.path(), "n1", URL, Role::Agent, Some(&line), None).unwrap();
        let read: serde_json::Value =
            serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
        assert_eq!(read["statusLine"], status_line_json(&line));
        let script = std::fs::read_to_string(dir.path().join("statusline.sh")).unwrap();
        assert!(
            script.contains("curl -s -m 1 -K \"$2\"")
                && script.contains("\"$1\"")
                && script.contains("bash -c \"$3\""),
            "{script}"
        );
        assert!(!script.contains('\r'), "bash needs LF line ends");
    }

    /// A bash that can run a script at a Windows path: `Command` alone finds
    /// System32's WSL launcher first, which cannot, and the test then proved nothing.
    fn real_bash() -> Option<std::path::PathBuf> {
        which::which_all("bash").ok()?.find(|path| {
            let path = path.to_string_lossy().to_lowercase();
            !path.contains("system32") && !path.contains("windowsapps")
        })
    }

    /// Found before the real curl: it keeps what it is sent and holds on until
    /// `release` exists, or the folder is gone: a failed test cleans up at once,
    /// and a curl left waiting would keep `cargo test`'s output open forever.
    const HELD_CURL: &str = "#!/bin/sh\n\
cat > sent.txt\n\
until [ -e release ] || [ ! -e statusline.sh ]; do sleep 0.05; done\n\
: > finished\n";

    /// Only a stall of the whole machine reaches this: a pass is never a matter of time.
    const STUCK: std::time::Duration = std::time::Duration::from_secs(120);

    #[test]
    fn the_status_script_keeps_the_trailing_newlines_and_does_not_wait_for_curl() {
        use std::io::Write;
        use std::process::{Command, Stdio};
        let Some(bash) = real_bash() else {
            return; // no bash on this machine
        };
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("statusline.sh"), STATUS_SCRIPT).unwrap();
        let curl = dir.path().join("curl");
        std::fs::write(&curl, HELD_CURL).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&curl, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        let input = b"{\"a\":1}\n\n";
        let mut child = Command::new(bash)
            .current_dir(dir.path())
            // This bash and its tools before any other: PATH may lead to System32's first.
            .args([
                "-c",
                "PATH=\"$PWD:${BASH%/*}:$PATH\" exec \"$BASH\" statusline.sh \"$@\"",
            ])
            .args(["bash", "http://127.0.0.1:1/status/n1", "none.cfg"])
            .arg("cat > out.txt")
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        child.stdin.take().unwrap().write_all(input).unwrap();

        // curl is let go after the script has ended, never before: a script
        // that waited for it would hold both forever.
        let (ended, end) = std::sync::mpsc::channel();
        std::thread::spawn(move || ended.send(child.wait()));
        let exit = end.recv_timeout(STUCK);
        let release = dir.path().join("release");
        std::fs::write(&release, b"").unwrap();
        assert!(exit.is_ok(), "the script waits for curl");

        let finished = dir.path().join("finished");
        let gave_up = std::time::Instant::now() + STUCK;
        while !finished.exists() {
            assert!(std::time::Instant::now() < gave_up, "curl never finished");
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        assert_eq!(std::fs::read(dir.path().join("sent.txt")).unwrap(), input);
        assert_eq!(
            std::fs::read(dir.path().join("out.txt")).unwrap(),
            input,
            "the user's line must get the JSON as sent"
        );
    }

    #[test]
    fn clearing_removes_the_add_ons_of_the_run_before() {
        let dir = tempfile::tempdir().unwrap();
        let put = |file: &str| {
            let file = dir.path().join(file);
            std::fs::create_dir_all(file.parent().unwrap()).unwrap();
            std::fs::write(file, "x").unwrap();
        };
        for file in [
            "n1.guard/hooks/register.ts",
            "n1.guard/types/claude.d.ts",
            "n1.guard-loaded",
            "n2.guard/.claude-plugin/plugin.json",
            "statusline.sh",
            "other/keep.txt",
        ] {
            put(file);
        }
        clear(dir.path());
        for gone in ["n1.guard", "n1.guard-loaded", "n2.guard"] {
            assert!(!dir.path().join(gone).exists(), "{gone}");
        }
        assert!(dir.path().join("statusline.sh").is_file());
        assert!(dir.path().join("other/keep.txt").is_file());
    }

    #[test]
    fn clearing_removes_a_dead_token_s_curl_config_too() {
        let dir = tempfile::tempdir().unwrap();
        let config = write_curl_config(dir.path(), "old-token").unwrap();
        let script = dir.path().join("statusline.sh");
        std::fs::write(&script, "#!/bin/sh\n").unwrap();
        clear(dir.path());
        assert!(!config.exists(), "the dead token stayed on disk");
        assert!(script.exists(), "the script holds no token");
    }

    #[test]
    fn a_fleet_may_neither_edit_files_nor_run_commands() {
        let manager = settings_json(URL, Role::Fleet);
        assert_eq!(manager["permissions"]["allow"], json!(["mcp__dummyplane"]));
        // Neither shell: the PowerShell tool ran commands where only Bash was denied.
        assert_eq!(manager["permissions"]["deny"], json!(READ_ONLY_DENIED));
        assert!(
            settings_json(URL, Role::Agent)["permissions"]
                .get("deny")
                .is_none()
        );
    }

    #[test]
    fn a_manager_has_the_fleet_s_rails_and_is_answered_for_its_queue() {
        let manager = settings_json(URL, Role::Manager);
        let fleet = settings_json(URL, Role::Fleet);
        assert_eq!(manager["permissions"], fleet["permissions"]);
        assert_eq!(manager["permissions"]["deny"], json!(READ_ONLY_DENIED));
        // At night too, it is opened nothing its team gets, and pushes nothing.
        let mut night = manager.clone();
        apply_permission(&mut night, Some(Permission::Work), Role::Manager);
        assert_eq!(night["permissions"]["allow"], json!(["mcp__dummyplane"]));
        let deny = night["permissions"]["deny"].as_array().unwrap();
        for rule in ["Bash", "PowerShell", "Edit", "Bash(git push *)"] {
            assert!(deny.contains(&json!(rule)), "{rule}");
        }
        // Its hooks are everyone's, but for its sub-agent question, tagged so the refusal names its queue.
        let agent = settings_json(URL, Role::Agent);
        for (event, hooks) in manager["hooks"].as_object().unwrap() {
            if event != "PreToolUse" {
                assert_eq!(hooks, &agent["hooks"][event], "{event}");
            }
        }
        assert_eq!(
            manager["hooks"]["PreToolUse"],
            json!([
                {
                    "matcher": "Task|Agent|Workflow|Skill",
                    "hooks": [{ "type": "http", "url": format!("{URL}&role=manager"), "timeout": 2 }]
                },
                // The deletes are read for a Manager's team alike: its own tag only words a refusal.
                agent["hooks"]["PreToolUse"][1],
                agent["hooks"]["PreToolUse"][2],
            ])
        );
    }

    #[test]
    fn a_mission_chooses_in_this_sessions_settings_only() {
        let work = |permission| {
            let mut settings = settings_json(URL, Role::Agent);
            apply_permission(&mut settings, permission, Role::Agent);
            settings["permissions"].clone()
        };
        assert_eq!(work(None), settings_json(URL, Role::Agent)["permissions"]);
        let full = work(Some(Permission::Work));
        let allow = full["allow"].as_array().unwrap();
        assert!(allow.contains(&json!("mcp__dummyplane")));
        assert!(allow.contains(&json!("Bash")));
        assert!(allow.contains(&json!("Edit")));
        // Asking and files alone open no command.
        for permission in [Permission::Ask, Permission::Edits] {
            assert!(
                !work(Some(permission))["allow"]
                    .as_array()
                    .unwrap()
                    .contains(&json!("Bash"))
            );
        }
    }

    #[test]
    fn git_push_is_denied_whatever_the_mission_chose() {
        for permission in [Permission::Ask, Permission::Edits, Permission::Work] {
            let mut settings = settings_json(URL, Role::Agent);
            apply_permission(&mut settings, Some(permission), Role::Agent);
            let deny = settings["permissions"]["deny"].as_array().unwrap().clone();
            assert!(deny.contains(&json!("Bash(git push *)")), "{permission:?}");
            assert!(deny.contains(&json!("Bash(git push)")), "{permission:?}");
        }
    }

    #[test]
    fn a_mission_keeps_a_managers_own_refusals() {
        let mut settings = settings_json(URL, Role::Fleet);
        apply_permission(&mut settings, Some(Permission::Ask), Role::Fleet);
        let deny = settings["permissions"]["deny"].as_array().unwrap();
        assert!(deny.contains(&json!("Edit")));
        assert!(deny.contains(&json!("Bash(git push *)")));
    }

    #[test]
    fn a_fleet_at_night_is_opened_no_tool_its_team_may_get() {
        let mut settings = settings_json(URL, Role::Fleet);
        apply_permission(&mut settings, Some(Permission::Work), Role::Fleet);
        assert_eq!(settings["permissions"]["allow"], json!(["mcp__dummyplane"]));
        let deny = settings["permissions"]["deny"].as_array().unwrap();
        assert!(deny.contains(&json!("Bash")));
        assert!(deny.contains(&json!("Edit")));
    }

    #[test]
    fn linear_s_read_tools_never_ask_and_open_nothing_else() {
        let mut settings = settings_json(URL, Role::Fleet);
        allow_linear(&mut settings);
        assert_eq!(
            settings["permissions"]["allow"],
            json!(["mcp__dummyplane", "mcp__linear__*"])
        );
        assert!(
            settings["permissions"]["deny"]
                .as_array()
                .unwrap()
                .contains(&json!("Edit"))
        );
    }

    #[test]
    fn the_settings_file_denies_what_reaches_the_remote_through_gh() {
        for command in [
            "gh pr create",
            "gh pr merge",
            "gh api",
            "gh issue comment",
            "gh release create",
        ] {
            for permission in [Permission::Ask, Permission::Edits, Permission::Work] {
                let dir = tempfile::tempdir().unwrap();
                let path =
                    write(dir.path(), "n1", URL, Role::Agent, None, Some(permission)).unwrap();
                let read: Value = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
                let deny = read["permissions"]["deny"].as_array().unwrap();
                assert!(
                    deny.contains(&json!(format!("Bash({command} *)"))),
                    "{command}"
                );
            }
        }
    }

    #[test]
    fn the_settings_file_carries_the_missions_choice() {
        let dir = tempfile::tempdir().unwrap();
        let path = write(
            dir.path(),
            "n1",
            URL,
            Role::Agent,
            None,
            Some(Permission::Work),
        )
        .unwrap();
        let read: Value = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
        assert!(
            read["permissions"]["allow"]
                .as_array()
                .unwrap()
                .contains(&json!("Bash"))
        );
    }

    /// A Work agent's settings file, as `write` writes it.
    fn work_agent() -> Value {
        let dir = tempfile::tempdir().unwrap();
        let path = write(
            dir.path(),
            "n1",
            URL,
            Role::Agent,
            None,
            Some(Permission::Work),
        )
        .unwrap();
        serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap()
    }

    /// Regression: on Windows a Work agent's PowerShell calls prompted, though Bash was allowed.
    #[test]
    fn a_work_agent_may_run_powershell_as_it_runs_bash() {
        let read = work_agent();
        let allow = read["permissions"]["allow"].as_array().unwrap();
        assert!(allow.contains(&json!("Bash")));
        assert!(allow.contains(&json!("PowerShell")));
    }

    /// Every Bash rule has a PowerShell twin, so a future Bash rule without one fails here.
    #[test]
    fn every_bash_deny_rule_has_a_powershell_twin() {
        for permission in [Permission::Ask, Permission::Edits, Permission::Work] {
            let mut settings = settings_json(URL, Role::Agent);
            apply_permission(&mut settings, Some(permission), Role::Agent);
            let deny = settings["permissions"]["deny"].as_array().unwrap().clone();
            let bash_rules: Vec<&str> = deny
                .iter()
                .filter_map(Value::as_str)
                .filter(|rule| rule.starts_with("Bash("))
                .collect();
            assert!(!bash_rules.is_empty(), "{permission:?}");
            for rule in bash_rules {
                let twin = rule.replacen("Bash(", "PowerShell(", 1);
                assert!(
                    deny.contains(&json!(twin)),
                    "{permission:?}: no twin for {rule}"
                );
            }
        }
    }

    #[test]
    fn a_work_agent_is_refused_git_push_through_powershell_too() {
        let read = work_agent();
        let deny = read["permissions"]["deny"].as_array().unwrap();
        assert!(deny.contains(&json!("PowerShell(git push *)")));
        assert!(deny.contains(&json!("PowerShell(git push)")));
    }

    /// The delete guard reads the PowerShell calls of a Work agent as it reads its Bash calls.
    #[test]
    fn a_work_agent_s_delete_guard_reads_bash_and_powershell() {
        let read = work_agent();
        assert_eq!(read["hooks"]["PreToolUse"][1]["matcher"], guard_matcher());
    }
}
