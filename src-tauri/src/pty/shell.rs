use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::agents::claude_settings::HOOKLESS_MODES;
use crate::agents::cli::{AgentLaunch, adapter};
use crate::error::{AppError, AppResult};
use crate::library::hold::{Hold, Way};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ShellKind {
    Default,
    PowerShell,
    Pwsh,
    Cmd,
    GitBash,
    /// The default distribution of the Windows Subsystem for Linux: a plain
    /// shell only (`launch_shell`).
    Wsl,
}

/// The agents of the launch menu.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Agent {
    Claude,
    Codex,
    Gemini,
    Qwen,
    Cursor,
    /// Grok Build (`grok`), which Cursor became: its successor, beside the legacy `cursor-agent`.
    Grok,
    Opencode,
    Aider,
    Ollama,
    Shell,
    Custom,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum OllamaMode {
    /// `ollama run <model>`: a conversation, no access to the repository.
    Chat,
    /// Aider driven by the local model: edits the repository.
    Code,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OllamaLaunch {
    pub model: String,
    pub mode: OllamaMode,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ClaudeMode {
    #[default]
    New,
    Resume,
    Continue,
}

/// What a Claude session is for: an agent, the
/// fleet that plans a mission with the user, or the Manager that runs its board
/// with the team. Neither of the last two codes.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    #[default]
    Agent,
    /// The wire value sent by the interface is still "orchestrator": kept for
    /// saved data and older builds.
    #[serde(rename = "orchestrator")]
    Fleet,
    /// A mission's Manager (wire value "manager"): it runs the board's cards
    /// with the team, on the fleet's rails.
    Manager,
}

impl Role {
    /// The fleet's rails, the Manager's too: it reads the repository and edits
    /// nothing, runs no command but read-only ones (Codex's sandbox), reads only
    /// the MCP servers it is given, and at night refuses what would ask.
    pub fn reads_only(self) -> bool {
        matches!(self, Role::Fleet | Role::Manager)
    }

    /// Whether a session may read the night's tickets in Linear: the fleet's
    /// alone, which plans them, never the Manager's nor an agent's.
    pub fn reads_linear(self) -> bool {
        self == Role::Fleet
    }
}

/// What a mission lets its agents do unasked.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Permission {
    /// As usual: a dialog stops the agent until someone answers.
    Ask,
    /// Files without asking; a command still asks.
    Edits,
    /// Files and commands without asking; the rest is refused, never asked.
    Work,
    /// A chat's auto mode, carried into its terminal view (`src/engine/continueAsTerminal.ts`): Claude's `auto`, its
    /// classifier deciding, under a chat only (else Claude's default). The other CLIs take it as Edits, never more.
    Auto,
    /// A chat's plan mode, carried into its terminal view: Claude's `plan`, nothing changed until a plan is accepted.
    /// The other CLIs take it as Ask.
    Plan,
}

/// Makes every push fail in git itself, whatever the command looks like: the
/// settings' rules only read its text (`git -C . push` passes them). The empty
/// prefix rewrites every push URL to a transport that does not exist. A remote
/// with an explicit `pushurl` is not rewritten: rule and environment each stop
/// what the other misses, neither is a sandbox.
pub const NO_PUSH_ENV: [(&str, &str); 3] = [
    ("GIT_CONFIG_COUNT", "1"),
    ("GIT_CONFIG_KEY_0", "url.dummyplane-no-push:.pushInsteadOf"),
    ("GIT_CONFIG_VALUE_0", ""),
];

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClaudeLaunch {
    pub mode: ClaudeMode,
    pub session_id: String,
    pub title: String,
    /// Interfaces of before the fleet send none: an agent.
    #[serde(default)]
    pub role: Role,
    /// Remote Control from the start, under this name (`--remote-control`).
    #[serde(default)]
    pub remote_control: Option<String>,
    /// The model the fleet's router chose, or the edit panel (`--model`).
    #[serde(default)]
    pub model: Option<String>,
    /// The effort level the edit panel chose (`--effort`); none: Claude's own.
    #[serde(default)]
    pub effort: Option<Effort>,
    /// A mission's choice; none outside a mission that made one. For a fleet, its night: it waits for nobody.
    #[serde(default)]
    pub permission: Option<Permission>,
    /// A fleet whose night reads its tickets in Linear: Linear's read-only MCP server joins its tools.
    #[serde(default)]
    pub linear: bool,
    /// The profile's folder, for this terminal's `CLAUDE_CONFIG_DIR`.
    #[serde(default)]
    pub config_dir: Option<String>,
    /// The skills, plugins, MCP servers and subagents it turns off or on (`agents::extensions`).
    #[serde(default)]
    pub extensions: Option<crate::agents::extensions::ExtensionChoice>,
    /// The output style the edit panel chose for it (`outputStyle` of its settings file); none: Claude's own.
    #[serde(default)]
    pub output_style: Option<String>,
    /// A sub-agent's: the skills, MCP servers and plugins its spawner picked for it (`agents::extras`).
    #[serde(default)]
    pub extras: Option<crate::agents::extras::Pick>,
    /// The agent preset it starts from (`agents::presets`): an agent's only, a fleet or a Manager ignores it.
    #[serde(default)]
    pub preset: Option<crate::agents::presets::PresetLaunch>,
    /// The repo has agent presets: its prompt says a preset is spawn_agent's shortcut (`prompts::with_presets_hint`).
    #[serde(default)]
    pub presets_hint: bool,
    /// Folders the session may read and write outside its own (`--add-dir`): a fleet type's scratch folder.
    /// Absolute ones only; `hooks_for` makes each before the launch.
    #[serde(default)]
    pub add_dirs: Vec<String>,
    /// A Fleet's or a Manager's: the fleet type's playbook, roster, phases and folders, built by the
    /// interface (`src/fleetTypes`) and put after its role prompt (`prompts::with_fleet_type`). Generic sends none.
    #[serde(default)]
    pub fleet_type: Option<String>,
    /// The Decider of autonomous mode (`src/autonomy`): whatever mode the user's own settings start Claude in, what
    /// would ask is refused at once, so an edit or a command of its own never runs and never waits on the user.
    #[serde(default)]
    pub decider: bool,
    /// Opened under a chat, as `AgentLaunch::under_chat` says it.
    #[serde(default)]
    pub under_chat: bool,
}

impl ClaudeLaunch {
    /// Its output style, when it applies: a name a settings file can hold, and an agent's only. A fleet and a
    /// Manager answer as their roles say, whatever style a terminal's panel once chose.
    pub fn applied_output_style(&self) -> Option<&str> {
        let style = self.output_style.as_deref()?.trim();
        let named = !style.is_empty() && style.len() <= 200 && !style.chars().any(char::is_control);
        (named && self.role == Role::Agent).then_some(style)
    }

    /// Its preset, when it applies: an agent's, not a fleet's nor a Manager's, whose role setups stay their own.
    pub fn applied_preset(&self) -> Option<&crate::agents::presets::PresetLaunch> {
        self.preset.as_ref().filter(|_| self.role == Role::Agent)
    }
}

/// The effort levels a CLI takes: Claude Code's, as `claude --effort` takes them (Claude Code 2.1.322: low, medium,
/// high, xhigh, max; the flag, not the settings' `effortLevel`, which has no `max`), and Codex's `ultra` beside them
/// (`-c model_reasoning_effort=ultra`, which `claude --effort` refuses). A closed list: it is typed into a shell.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Effort {
    Low,
    Medium,
    High,
    Xhigh,
    Max,
    Ultra,
}

impl Effort {
    fn flag_value(self) -> &'static str {
        match self {
            Effort::Low => "low",
            Effort::Medium => "medium",
            Effort::High => "high",
            Effort::Xhigh => "xhigh",
            Effort::Max => "max",
            Effort::Ultra => "ultra",
        }
    }

    /// Whether `claude --effort` takes it: Codex's `ultra` it does not, and a flag it refuses would not start.
    fn claude_takes(self) -> bool {
        self != Effort::Ultra
    }
}

/// What a Codex terminal is for, as `ClaudeLaunch` says it for Claude: its role,
/// what a mission lets it do unasked, and the saved conversation it resumes.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CodexLaunch {
    /// Codex's thread id: `codex resume <id>`. None starts a new conversation.
    #[serde(default)]
    pub session_id: Option<String>,
    #[serde(default)]
    pub role: Role,
    #[serde(default)]
    pub permission: Option<Permission>,
    /// A fleet whose night reads its tickets in Linear: Linear's read-only MCP server joins its tools.
    #[serde(default)]
    pub linear: bool,
    /// `-m`: a model a parent agent asked for its sub-agent.
    #[serde(default)]
    pub model: Option<String>,
    /// `-c model_reasoning_effort=`: Codex's levels are the ones of `Effort`, `ultra` among them (its model catalog's, `codex debug models`).
    #[serde(default)]
    pub effort: Option<Effort>,
    /// A sub-agent's: the skills, MCP servers and plugins its spawner picked for it (`agents::extras`).
    #[serde(default)]
    pub extras: Option<crate::agents::extras::Pick>,
    /// A Fleet's or a Manager's: the fleet type's block, as `ClaudeLaunch::fleet_type` says it.
    #[serde(default)]
    pub fleet_type: Option<String>,
    /// Folders it may write beside its own (`--add-dir`), as `ClaudeLaunch::add_dirs` says them: a fleet type's scratch folder.
    #[serde(default)]
    pub add_dirs: Vec<String>,
    /// The agent preset it starts from; an agent's only. What Codex takes of it is its instructions, after its role in
    /// its profile: the model, effort and permission arrive in this block's own fields, the lists in `extras`.
    #[serde(default)]
    pub preset: Option<crate::agents::presets::PresetLaunch>,
    /// Opened under a chat, as `AgentLaunch::under_chat` says it.
    #[serde(default)]
    pub under_chat: bool,
}

impl CodexLaunch {
    /// Its preset, when it applies: an agent's, not a Fleet's nor a Manager's, whose role setups stay their own.
    pub fn applied_preset(&self) -> Option<&crate::agents::presets::PresetLaunch> {
        self.preset.as_ref().filter(|_| self.role == Role::Agent)
    }
}

/// What the frontend asks for when it starts a terminal.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpawnSpec {
    pub cwd: String,
    pub shell: ShellKind,
    /// Saved terminals of plan 2 send `preset`; the ids are the same.
    #[serde(alias = "preset")]
    pub agent: Agent,
    #[serde(default)]
    pub command: String,
    /// The one launch block of every CLI (`agents::cli::launch`). Where `claude` or `codex` comes too, this is the
    /// one read.
    #[serde(default)]
    pub launch: Option<AgentLaunch>,
    /// The older shape of Claude's launch, kept for one release.
    pub claude: Option<ClaudeLaunch>,
    /// The older shape of Codex's launch, kept for one release.
    #[serde(default)]
    pub codex: Option<CodexLaunch>,
    #[serde(default)]
    pub ollama: Option<OllamaLaunch>,
}

impl SpawnSpec {
    /// The spec with Claude's or Codex's older block made from `launch`, when it came: what the rest of the launch
    /// reads of them. A spec with only the older blocks is as it was.
    pub fn resolved(mut self) -> AppResult<Self> {
        let Some(launch) = &self.launch else {
            return Ok(self);
        };
        match self.agent {
            Agent::Claude => self.claude = Some(launch.for_claude()?),
            Agent::Codex => self.codex = Some(launch.for_codex()),
            Agent::Gemini
            | Agent::Qwen
            | Agent::Cursor
            | Agent::Grok
            | Agent::Opencode
            | Agent::Aider
            | Agent::Ollama
            | Agent::Shell
            | Agent::Custom => {}
        }
        Ok(self)
    }

    /// The role its launch names; an agent without one.
    pub fn role(&self) -> Role {
        if let Some(launch) = &self.launch {
            return launch.role;
        }
        match self.agent {
            Agent::Claude => self.claude.as_ref().map(|c| c.role).unwrap_or_default(),
            Agent::Codex => self.codex.as_ref().map(|c| c.role).unwrap_or_default(),
            _ => Role::Agent,
        }
    }

    /// A sub-agent's pick of skills, MCP servers and plugins, when it picks any kind.
    pub fn extras(&self) -> Option<&crate::agents::extras::Pick> {
        if let Some(launch) = &self.launch {
            return launch.extras.as_ref().filter(|pick| !pick.is_empty());
        }
        let pick = match self.agent {
            Agent::Claude => self.claude.as_ref().and_then(|c| c.extras.as_ref()),
            Agent::Codex => self.codex.as_ref().and_then(|c| c.extras.as_ref()),
            _ => None,
        };
        pick.filter(|pick| !pick.is_empty())
    }

    /// Whether it starts with a set of its own, a sub-agent's pick or an agent preset: then with it, or not at all
    /// (`pick_applied`), never with everything.
    pub fn restricted(&self) -> bool {
        let preset = match &self.launch {
            Some(launch) => launch.preset.is_some() && launch.role == Role::Agent,
            None => self
                .claude
                .as_ref()
                .is_some_and(|c| c.applied_preset().is_some()),
        };
        self.extras().is_some() || (self.agent == Agent::Claude && preset)
    }

    /// What its mission lets it do unasked.
    pub fn permission(&self) -> Option<Permission> {
        if let Some(launch) = &self.launch {
            return launch.permission;
        }
        match self.agent {
            Agent::Claude => self.claude.as_ref().and_then(|c| c.permission),
            Agent::Codex => self.codex.as_ref().and_then(|c| c.permission),
            _ => None,
        }
    }
}

/// Quoting rules differ per shell, so each resolved shell carries its syntax.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ShellSyntax {
    PowerShell,
    Cmd,
    Posix,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ShellProgram {
    pub program: PathBuf,
    pub args: Vec<String>,
    pub syntax: ShellSyntax,
}

/// Everything needed to start a process in a PTY, independent of Tauri.
#[derive(Debug, Clone)]
pub struct SpawnPlan {
    pub program: PathBuf,
    pub args: Vec<String>,
    pub cwd: PathBuf,
    pub env: Vec<(String, String)>,
    /// Inherited variables the process must not see.
    pub env_remove: Vec<String>,
    /// Typed into the shell right after it starts, e.g. `claude --resume <id>\r`.
    pub initial_input: Option<String>,
    /// What `pty_interrupt` writes: the agent's interrupt key.
    pub interrupt: Option<&'static [u8]>,
    /// A plain Shell: an agent the user starts in it is looked for (`pty::watch`).
    pub watch_agents: bool,
    /// Whether a paired browser may type into it.
    pub browsers: super::browsers::Kind,
}

/// What dummyPlane passes to agents so they report their state.
#[derive(Debug, Clone, Default)]
pub struct AgentHooks {
    /// Claude: `claude --settings <file>`.
    pub claude_settings: Option<PathBuf>,
    /// Codex: the URL its `notify` posts to, without the token.
    pub codex_notify: Option<String>,
    /// The curl config that carries the local server's token.
    pub curl_config: Option<PathBuf>,
    /// Claude: `--mcp-config <file>`, dummyPlane's tools.
    pub mcp_config: Option<PathBuf>,
    /// Claude: `--append-system-prompt-file <file>`, its role.
    pub system_prompt: Option<PathBuf>,
    /// Claude: `--plugin-dir <folder>`, the project's own skills as a plugin of this session (`skills::session_plugin`).
    pub plugin_dir: Option<PathBuf>,
    /// Claude: `--plugin-dir <folder>`, the app's own add-on, written at this start (`guard_addon`).
    pub guard_dir: Option<PathBuf>,
    /// Codex: `-p <name>`, the profile with its role and dummyPlane's tools (`agents::codex_profile`).
    pub codex_profile: Option<String>,
    /// Codex: the MCP token, in the terminal's environment (`codex_profile::TOKEN_ENV`), never on its command line.
    pub mcp_token: Option<String>,
    /// Codex: what goes on its command line after its profile, which a project's config cannot outrank (`codex_profile::cli_args`).
    pub codex_args: Vec<String>,
    /// Codex: its delete check, a PreToolUse hook with its trust, as raw arguments (`agents::codex_guard::launch_args`).
    pub codex_guard: Vec<String>,
    /// Claude: `--strict-mcp-config` for an agent too, its MCP servers being a sub-agent's pick (`agents::extras`).
    pub strict_mcp: bool,
    /// Claude: `--chrome` or `--no-chrome`, a sub-agent's MCP pick saying whether it keeps Claude in Chrome.
    pub chrome: Option<bool>,
    /// Why a sub-agent's pick could not be applied: it does not start, rather than with everything (`pick_applied`).
    pub refused: Option<String>,
    /// What this start goes without, as the user has not approved it (`library::hold`).
    pub went_without: Hold,
    /// Claude: the project's folder when none of its files is to be loaded (`--setting-sources user`), but its `CLAUDE.md` and
    /// rules (`--add-dir`).
    pub alone_in: Option<PathBuf>,
    /// Why what waits could not be left out: it does not start, rather than with it.
    pub waits: Option<String>,
    /// Gemini: the `dummyplane` extension is linked and this launch has its values (`session_env`): `-e dummyplane`.
    pub gemini_extension: bool,
    /// Gemini: `--admin-policy <file>`, the read-only rail of a Fleet or a Manager (`agents::gemini_policy`).
    pub gemini_policy: Option<PathBuf>,
    /// Why a read-only rail could not be set up for this launch, said by the CLI that needs it (Gemini's system
    /// policies make it ignore the supplemental one): a Fleet or a Manager does not start without it.
    pub rail_blocked: Option<String>,
    /// The environment a CLI's own files read at each launch, set on the terminal's process only (Gemini's extension:
    /// the MCP address and token, the role file, the hook route).
    pub session_env: Vec<(String, String)>,
}

/// A sub-agent whose spawner picked its skills, MCP servers or plugins starts
/// with that pick or not at all: its settings, its tools' file or its Codex
/// profile missing, or the pick refused at launch (a name its CLI no longer
/// lets dummyPlane turn off), it would start with all of them.
pub fn pick_applied(agent: Agent, picked: bool, hooks: &AgentHooks) -> Result<(), String> {
    adapter(agent).pick_ready(picked, hooks)
}

/// What keeps a fleet, or a Manager, from coding: its
/// settings (`deny`), dummyPlane's tools and its role; for Codex, its profile
/// (role, tools, the user's servers off) and its token, the read-only sandbox
/// being on its command line. Without one of them it would start as a plain
/// agent in the user's folder, so it does not start. A CLI that cannot carry a
/// Fleet says so, by its name (`agents::cli`).
pub fn fleet_tools(agent: Agent, hooks: &AgentHooks, server_running: bool) -> Result<(), String> {
    adapter(agent).fleet_ready(hooks, server_running)
}

/// Claude Code marks the processes its tools start; an dummyPlane launched from
/// a Claude Code session must not pass them on, or its agents become child
/// sessions, left out of `--resume`.
pub const INHERITED_MARKERS: [&str; 8] = [
    "CLAUDECODE",
    "CLAUDE_CODE_CHILD_SESSION",
    "CLAUDE_CODE_SESSION_ID",
    "CLAUDE_CODE_ENTRYPOINT",
    "CLAUDE_CODE_BRIDGE_SESSION_ID",
    "CLAUDE_CODE_MESSAGING_SOCKET",
    "CLAUDE_CODE_MESSAGING_TOKEN",
    "CLAUDE_CODE_SKIP_PROMPT_HISTORY",
];

/// What a Claude Code session also sets for the processes it starts. Outside Claude Code they can be the user's own
/// settings (`GIT_EDITOR`…), so they are left alone there.
pub const CLAUDE_SESSION_EXTRAS: [&str; 8] = [
    "CLAUDE_CODE_SSE_PORT",
    "CLAUDE_CODE_SESSION_ATTENDED",
    "CLAUDE_CODE_EXECPATH",
    "CLAUDE_PID",
    "CLAUDE_EFFORT",
    "AI_AGENT",
    "GIT_EDITOR",
    "NoDefaultCurrentDirectoryInExePath",
];

/// The variables a terminal does not inherit; `inside_claude`: dummyPlane itself
/// was started from a Claude Code session.
pub fn removed_env(inside_claude: bool) -> Vec<String> {
    let extras: &[&str] = if inside_claude {
        &CLAUDE_SESSION_EXTRAS
    } else {
        &[]
    };
    INHERITED_MARKERS
        .iter()
        .chain(extras)
        .map(|key| key.to_string())
        .collect()
}

/// Finds an executable on PATH. Injected so tests don't depend on the machine.
pub type Locate<'a> = &'a dyn Fn(&str) -> Option<PathBuf>;

/// Looks `name` up on a given PATH, the refreshed one of `env_path`.
pub fn locate_in(name: &str, path: &std::ffi::OsStr) -> Option<PathBuf> {
    let cwd = std::env::current_dir().unwrap_or_else(|_| std::env::temp_dir());
    which::which_in(name, Some(path), cwd).ok()
}

pub fn which_locate(name: &str) -> Option<PathBuf> {
    match super::env_path::current() {
        Some(path) => locate_in(name, &path),
        None => which::which(name).ok(),
    }
}

pub fn resolve_shell(kind: ShellKind, locate: Locate) -> AppResult<ShellProgram> {
    let program = |name: &str, fallback: &str, args: &[&str], syntax| ShellProgram {
        program: locate(name).unwrap_or_else(|| PathBuf::from(fallback)),
        args: args.iter().map(|a| a.to_string()).collect(),
        syntax,
    };
    match kind {
        ShellKind::Default if cfg!(windows) => resolve_shell(ShellKind::PowerShell, locate),
        ShellKind::Default => Ok(ShellProgram {
            program: std::env::var("SHELL")
                .unwrap_or_else(|_| "/bin/bash".into())
                .into(),
            args: vec!["-l".into()],
            syntax: ShellSyntax::Posix,
        }),
        ShellKind::PowerShell => Ok(program(
            "powershell",
            "powershell.exe",
            &["-NoLogo"],
            ShellSyntax::PowerShell,
        )),
        ShellKind::Cmd => Ok(program("cmd", "cmd.exe", &[], ShellSyntax::Cmd)),
        ShellKind::Pwsh => locate("pwsh")
            .map(|p| ShellProgram {
                program: p,
                args: vec!["-NoLogo".into()],
                syntax: ShellSyntax::PowerShell,
            })
            .ok_or_else(|| AppError::NotFound("pwsh not found in the PATH".to_string())),
        ShellKind::GitBash => locate("git")
            .and_then(|git| find_git_bash(&git))
            .map(|p| ShellProgram {
                program: p,
                args: vec!["--login".into(), "-i".into()],
                syntax: ShellSyntax::Posix,
            })
            .ok_or_else(|| AppError::NotFound("Git Bash not found".to_string())),
        // No argument: WSL opens its default distribution's shell in the
        // terminal's folder, translated (`D:\code` → `/mnt/d/code`).
        ShellKind::Wsl => locate("wsl")
            .map(|p| ShellProgram {
                program: p,
                args: Vec::new(),
                syntax: ShellSyntax::Posix,
            })
            .ok_or_else(|| AppError::NotFound("WSL not found".to_string())),
    }
}

/// The shell a terminal starts in. WSL runs a plain Shell or a Custom command
/// only: an agent's command line carries Windows paths (its settings, its
/// tools) and calls Windows programs, which a Linux shell cannot use. An agent
/// asked for in it starts in the default shell instead.
pub fn launch_shell(spec: &SpawnSpec) -> ShellKind {
    match (spec.shell, spec.agent) {
        (ShellKind::Wsl, Agent::Shell | Agent::Custom) => ShellKind::Wsl,
        (ShellKind::Wsl, _) => ShellKind::Default,
        (shell, _) => shell,
    }
}

/// Whether WSL has a Linux distribution to open: `wsl.exe` ships with Windows
/// even when none is installed. Each registered distribution is a subkey of
/// `Lxss` naming it.
#[cfg(windows)]
pub fn wsl_distro_installed() -> bool {
    use winreg::{RegKey, enums::HKEY_CURRENT_USER};
    let Ok(lxss) = RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey(r"Software\Microsoft\Windows\CurrentVersion\Lxss")
    else {
        return false;
    };
    lxss.enum_keys().flatten().any(|id| {
        lxss.open_subkey(&id)
            .and_then(|distro| distro.get_value::<String, _>("DistributionName"))
            .is_ok_and(|name| shell_distro(&name))
    })
}

#[cfg(not(windows))]
pub fn wsl_distro_installed() -> bool {
    false
}

/// Docker Desktop registers its own distributions (`docker-desktop`,
/// `docker-desktop-data`): they run its engine, they are no shell to work in.
#[cfg(any(windows, test))]
pub fn shell_distro(name: &str) -> bool {
    !name.to_ascii_lowercase().starts_with("docker-desktop")
}

/// Git for Windows ships `bin\bash.exe` at its root, while `git.exe` lives in `cmd\`
/// or `mingw64\bin\`. Walking up from git avoids picking WSL's `bash.exe` from PATH.
pub fn find_git_bash(git: &Path) -> Option<PathBuf> {
    git.ancestors()
        .skip(1)
        .take(4)
        .map(|dir| dir.join("bin").join("bash.exe"))
        .find(|candidate| candidate.is_file())
}

/// Quotes one argument for the given shell's interactive syntax.
pub fn quote(syntax: ShellSyntax, value: &str) -> String {
    match syntax {
        // PowerShell also treats typographic single quotes as quote characters.
        ShellSyntax::PowerShell => {
            let mut out = String::from("'");
            for c in value.chars() {
                if matches!(c, '\'' | '\u{2018}' | '\u{2019}' | '\u{201A}' | '\u{201B}') {
                    out.push(c);
                }
                out.push(c);
            }
            out.push('\'');
            out
        }
        ShellSyntax::Posix => format!("'{}'", value.replace('\'', r"'\''")),
        // cmd has no reliable escape for `%` and `!` inside quotes, so we drop the
        // characters cmd would interpret rather than risk variable expansion.
        ShellSyntax::Cmd => {
            let safe: String = value
                .chars()
                .filter(|c| !matches!(c, '"' | '%' | '!' | '^'))
                .collect();
            format!("\"{safe}\"")
        }
    }
}

/// The program an agent runs; `list_agents` looks for it on the PATH.
pub fn binary(agent: Agent) -> &'static str {
    match agent {
        Agent::Claude => "claude",
        Agent::Codex => "codex",
        Agent::Gemini => "gemini",
        Agent::Qwen => "qwen",
        Agent::Cursor => "cursor-agent",
        Agent::Grok => "grok",
        Agent::Opencode => "opencode",
        Agent::Aider => "aider",
        Agent::Ollama => "ollama",
        Agent::Shell | Agent::Custom => "",
    }
}

/// What stops an agent's current turn: Escape, or Ctrl+C for the
/// agents that take it; nothing for a plain shell.
pub fn interrupt_sequence(agent: Agent) -> Option<&'static [u8]> {
    adapter(agent).interrupt()
}

/// The command typed into the shell for an agent, or `None` for a plain shell.
pub fn agent_command(
    spec: &SpawnSpec,
    syntax: ShellSyntax,
    hooks: &AgentHooks,
) -> AppResult<Option<String>> {
    adapter(spec.agent).command(spec, syntax, hooks)
}

/// Model names are typed into a shell: only the characters Ollama uses in them
/// ("qwen2.5-coder:7b", "hf.co/user/model:tag") are accepted.
pub(crate) fn ollama_command(
    launch: Option<&OllamaLaunch>,
    syntax: ShellSyntax,
) -> AppResult<String> {
    let launch =
        launch.ok_or_else(|| AppError::InvalidInput("Ollama options missing".to_string()))?;
    let model = launch.model.trim();
    let valid = !model.is_empty()
        && model
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "._:/-".contains(c));
    if !valid {
        return Err(AppError::InvalidInput(format!(
            "invalid Ollama model: {model}"
        )));
    }
    Ok(match launch.mode {
        OllamaMode::Chat => format!("ollama run {}", quote(syntax, model)),
        OllamaMode::Code => format!(
            "aider --model {}",
            quote(syntax, &format!("ollama_chat/{model}"))
        ),
    })
}

/// The longest model name or alias accepted for `--model`.
const MAX_MODEL_LEN: usize = 128;

/// One of the flags a terminal's Claude takes from its node, its value quoted for the shell.
#[derive(Debug, Clone, PartialEq, Eq)]
struct NodeFlag {
    flag: &'static str,
    value: Option<String>,
}

impl NodeFlag {
    fn text(&self) -> String {
        match &self.value {
            Some(value) => format!("{} {value}", self.flag),
            None => self.flag.to_string(),
        }
    }
}

/// Whether `dir` may be typed as an `--add-dir` folder (`ClaudeLaunch::add_dirs`): absolute, so that it does not
/// mean what Claude's own folder makes of it, and free of control characters, a line break among them: the line is
/// typed into a shell, and `quote` does not strip them.
pub fn usable_add_dir(dir: &str) -> bool {
    !dir.trim().is_empty() && !dir.chars().any(char::is_control) && Path::new(dir).is_absolute()
}

/// What a terminal's Claude starts with that belongs to its node, not to one
/// conversation: its settings (hooks, theme, extensions), dummyPlane's tools,
/// its role, its model and effort, and what its mission lets it do unasked.
/// The conversation's own flags (`--session-id`, `-n`, `--resume`,
/// `--continue`, `--remote-control`) are not among them.
fn claude_node_flags(
    launch: &ClaudeLaunch,
    syntax: ShellSyntax,
    hooks: &AgentHooks,
) -> AppResult<Vec<NodeFlag>> {
    let mut flags = Vec::new();
    let mut push = |flag, value: Option<String>| flags.push(NodeFlag { flag, value });
    let files = [
        ("--settings", &hooks.claude_settings),
        ("--mcp-config", &hooks.mcp_config),
        ("--append-system-prompt-file", &hooks.system_prompt),
        ("--plugin-dir", &hooks.plugin_dir),
        ("--plugin-dir", &hooks.guard_dir),
    ];
    for (flag, path) in files {
        if let Some(path) = path {
            push(flag, Some(quote(syntax, &path.to_string_lossy())));
            // The fleet, and a Manager, read their `--mcp-config` file only: dummyPlane's tools
            // and the servers its MCP tab leaves on (`extensions::servers_on`),
            // never one the panel doesn't list, such as a claude.ai connector.
            // So does a sub-agent whose spawner picked its servers (`extensions::servers_picked`).
            if flag == "--mcp-config" && (launch.role.reads_only() || hooks.strict_mcp) {
                push("--strict-mcp-config", None);
            }
        }
    }
    if let Some(folder) = &hooks.alone_in {
        push("--setting-sources", Some("user".to_string()));
        push("--add-dir", Some(quote(syntax, &folder.to_string_lossy())));
    }
    match hooks.chrome {
        Some(true) => push("--chrome", None),
        Some(false) => push("--no-chrome", None),
        None => {}
    }
    // One flag per folder, each quoted on its own: a blank or relative one would be read against the
    // folder Claude starts in, so it is left out.
    for dir in &launch.add_dirs {
        if !usable_add_dir(dir) {
            log::warn!("--add-dir left out, not an absolute folder: {dir:?}");
            continue;
        }
        push("--add-dir", Some(quote(syntax, dir)));
    }
    if let Some(model) = launch.model.as_deref() {
        push("--model", Some(quote(syntax, checked_model(model)?)));
    }
    if let Some(effort) = launch.effort.filter(|effort| effort.claude_takes()) {
        push("--effort", Some(effort.flag_value().to_string()));
    }
    // `--permission-mode`, not `defaultMode` in the settings: Claude's docs confirm the flag for one session.
    // Never `bypassPermissions`: its first use asks, and accepting writes to the user's settings.
    let mode = match (launch.role, launch.permission) {
        // A fleet or a Manager at night has nobody to ask: what would prompt is refused instead, and its
        // deny list keeps it from editing and running commands whatever the team may do.
        (role, Some(_)) if role.reads_only() => Some("dontAsk"),
        // The Decider must never act by itself, nor wait on the user for a tool of its own: a prompt in its terminal hands
        // the question it was deciding back to them (`src/autonomy`). What would prompt is refused at once; what it
        // reads its settings allow (`claude_settings::read_rules`). Never left to the user's settings, whose mode may
        // be auto.
        _ if launch.decider => Some("dontAsk"),
        // Nor to a chat's helper, which may do no more than the chat.
        // Under a chat a flag is always written (its terminal view above all): none would leave the user's settings,
        // whose mode may be bypass.
        (_, Some(Permission::Ask) | None) if launch.under_chat => Some("default"),
        (_, Some(Permission::Auto)) if launch.under_chat => Some("auto"),
        (_, Some(Permission::Auto)) => Some("default"),
        (_, Some(Permission::Plan)) => Some("plan"),
        (_, Some(Permission::Edits)) => Some("acceptEdits"),
        (_, Some(Permission::Work)) => Some("dontAsk"),
        (_, Some(Permission::Ask) | None) => None,
    };
    if let Some(mode) = mode {
        push("--permission-mode", Some(mode.to_string()));
    }
    Ok(flags)
}

pub(crate) fn claude_command(
    launch: Option<&ClaudeLaunch>,
    syntax: ShellSyntax,
    hooks: &AgentHooks,
) -> AppResult<String> {
    let launch =
        launch.ok_or_else(|| AppError::InvalidInput("Claude options missing".to_string()))?;
    claude_line("claude", launch, syntax, hooks)
}

/// The line that starts a terminal's Claude: `program`, the node's flags, then the conversation's.
fn claude_line(
    program: &str,
    launch: &ClaudeLaunch,
    syntax: ShellSyntax,
    hooks: &AgentHooks,
) -> AppResult<String> {
    let mut claude = program.to_string();
    for flag in claude_node_flags(launch, syntax, hooks)? {
        claude.push(' ');
        claude.push_str(&flag.text());
    }
    let remote = remote_flag(launch, syntax);
    if launch.mode == ClaudeMode::Continue {
        return Ok(format!("{claude} --continue{remote}"));
    }
    // Parsing guarantees the id is a bare UUID, so it never needs quoting.
    let session = uuid::Uuid::parse_str(&launch.session_id).map_err(|_| {
        let id = &launch.session_id;
        AppError::InvalidInput(format!("invalid session id: {id}"))
    })?;
    let title = clean_title(&launch.title);
    Ok(match launch.mode {
        ClaudeMode::Resume => format!("{claude} --resume {session}{remote}"),
        _ if title.is_empty() => format!("{claude} --session-id {session}{remote}"),
        // Git Bash rewrites arguments that look like paths ("/fix" → "C:/Program Files/Git/fix").
        _ if syntax == ShellSyntax::Posix => {
            format!(
                "MSYS_NO_PATHCONV=1 {claude} --session-id {session} -n {}{remote}",
                quote(syntax, &title)
            )
        }
        _ => format!(
            "{claude} --session-id {session} -n {}{remote}",
            quote(syntax, &title)
        ),
    })
}

/// Typed into a shell: a model's name, an alias like `sonnet[1m]`, or a gateway's name (`team/kimi-k3:free`), nothing else.
/// The first character is alphanumeric so the name can never read as a flag.
pub(crate) fn checked_model(model: &str) -> AppResult<&str> {
    let valid = model.len() <= MAX_MODEL_LEN
        && model.starts_with(|c: char| c.is_ascii_alphanumeric())
        && model.chars().all(|c| {
            c.is_ascii_alphanumeric() || matches!(c, '-' | '.' | '_' | '[' | ']' | '/' | ':' | '@')
        });
    if valid {
        Ok(model)
    } else {
        Err(AppError::InvalidInput(format!("invalid model: {model}")))
    }
}

/// `--remote-control [name]` comes last: its name is optional, and the flag
/// must not take the next argument of the command for one.
fn remote_flag(launch: &ClaudeLaunch, syntax: ShellSyntax) -> String {
    match launch.remote_control.as_deref().map(clean_title) {
        None => String::new(),
        Some(name) if name.is_empty() => " --remote-control".into(),
        Some(name) => format!(" --remote-control {}", quote(syntax, &name)),
    }
}

/// A Codex terminal: `codex`, or `codex resume <thread>`, with its profile, the
/// sandbox and approvals its role and mission give it, and its notify hook.
/// Checked on Codex 0.167: the read-only sandbox refuses writes, commits and the
/// network; no sandbox lets a commit through (Codex keeps `.git` read-only in
/// `workspace-write`, whatever the profile grants), so a mission's Work goes without one.
pub(crate) fn codex_command(
    launch: Option<&CodexLaunch>,
    syntax: ShellSyntax,
    hooks: &AgentHooks,
) -> AppResult<String> {
    let role = launch.map(|l| l.role).unwrap_or_default();
    // `ultra` hands the work to Codex's own sub-agents, which a Fleet's and a Manager's session keeps off, and so does
    // any session while sub-agents open as terminals (`codex_profile::OWN_AGENTS_OFF`): refused, never typed, whoever
    // asked for it.
    let own_agents_off = role.reads_only()
        || hooks
            .codex_args
            .iter()
            .any(|arg| arg == "agents.enabled=false");
    if own_agents_off && launch.and_then(|l| l.effort) == Some(Effort::Ultra) {
        return Err(AppError::InvalidInput(
            "Codex's Ultra effort hands work to Codex's own sub-agents, which this session keeps off (a Fleet, a Manager, or sub-agents opening as terminals): choose another effort"
                .to_string(),
        ));
    }
    let resume = match launch.and_then(|l| l.session_id.as_deref()) {
        // Parsing guarantees a bare UUID, which never needs quoting.
        Some(id) => Some(
            uuid::Uuid::parse_str(id)
                .map_err(|_| AppError::InvalidInput(format!("invalid session id: {id}")))?,
        ),
        None => None,
    };
    let mut codex = String::from(if resume.is_some() {
        "codex resume"
    } else {
        "codex"
    });
    match &hooks.codex_profile {
        // A profile name is letters, digits, `-` and `_` (`codex_profile::profile_name`).
        Some(profile) => {
            codex.push_str(&format!(" -p {profile}"));
            for arg in &hooks.codex_args {
                // Flags as they are; their values quoted for the shell.
                let arg = if arg.starts_with('-') {
                    arg.clone()
                } else {
                    quote(syntax, arg)
                };
                codex.push_str(&format!(" {arg}"));
            }
        }
        None if role == Role::Fleet => {
            return Err(AppError::InvalidInput(
                "the fleet's Codex profile is missing".to_string(),
            ));
        }
        None if role == Role::Manager => {
            return Err(AppError::InvalidInput(
                "the Manager's Codex profile is missing".to_string(),
            ));
        }
        None => {}
    }
    let (strict, tighter) = match &hooks.went_without.way {
        Way::Codex(hold) => (hold.strict, hold.tighter),
        _ => (false, false),
    };
    // Plan and auto, a chat's modes in its terminal view, are Claude's alone: never more than Ask and Edits here.
    codex.push_str(match (role, launch.and_then(|l| l.permission)) {
        // Day and night, nothing a fleet or a Manager runs can write, and it never waits for a yes.
        (role, _) if role.reads_only() => " -s read-only -a never",
        // The project's own prohibitions are off at this start, and Codex takes them from nowhere else: it asks instead.
        _ if strict => " -s read-only -a on-request",
        // Nor can it take the project's mode, which is off too: where the app gives none, or one that the project narrows.
        (
            _,
            Some(Permission::Edits | Permission::Auto | Permission::Ask | Permission::Plan) | None,
        ) if tighter => " -s read-only -a on-request",
        (_, Some(Permission::Work)) => " -s danger-full-access -a never",
        // Edits in its folder and sandboxed commands go ahead; a commit, or anything else out of the sandbox, asks or fails.
        (_, Some(Permission::Edits | Permission::Auto)) => " -s workspace-write -a on-request",
        // Ask alone is the user's own config, which can be full access: a chat's helper reads, and asks for the rest.
        (_, Some(Permission::Ask | Permission::Plan)) if launch.is_some_and(|l| l.under_chat) => {
            " -s read-only -a on-request"
        }
        (_, Some(Permission::Ask | Permission::Plan) | None) => "",
    });
    if let Some(model) = launch.and_then(|l| l.model.as_deref()) {
        codex.push_str(&format!(" -m {}", quote(syntax, checked_model(model)?)));
    }
    // A closed list, typed as it is; on the command line, where a project's own config does not outrank the person's choice.
    if let Some(effort) = launch.and_then(|l| l.effort) {
        codex.push_str(&format!(
            " -c model_reasoning_effort={}",
            effort.flag_value()
        ));
    }
    // One flag per folder, each quoted on its own, a relative or blank one left out, as Claude's are. A Fleet's and a
    // Manager's sandbox is read-only (`-s read-only`) and `--add-dir` makes a folder writable: they get none.
    let writable: &[String] = match launch {
        Some(launch) if !role.reads_only() => &launch.add_dirs,
        _ => &[],
    };
    for dir in writable {
        if !usable_add_dir(dir) {
            log::warn!("--add-dir left out, not an absolute folder: {dir:?}");
            continue;
        }
        codex.push_str(&format!(" --add-dir {}", quote(syntax, dir)));
    }
    codex.push_str(&notify_flag(
        syntax,
        hooks.codex_notify.as_deref(),
        hooks.curl_config.as_deref(),
    ));
    // The delete check: flags as they are, their values quoted for the shell.
    for arg in &hooks.codex_guard {
        let arg = if arg.starts_with('-') {
            arg.clone()
        } else {
            quote(syntax, arg)
        };
        codex.push_str(&format!(" {arg}"));
    }
    if let Some(id) = resume {
        codex.push_str(&format!(" {id}"));
    }
    Ok(codex)
}

/// `notify` is given as TOML literal strings: PowerShell 5.1 drops the
/// double quotes nested in an argument passed to a native program. The token
/// comes from the curl config, never from the command line.
fn notify_flag(syntax: ShellSyntax, notify_url: Option<&str>, config: Option<&Path>) -> String {
    let (Some(url), Some(config)) = (notify_url, config) else {
        return String::new();
    };
    // cmd drops `%`, `!`, `^` and `"` from what it is given (see `quote`): the
    // path would be another one and curl would send no token. Without the
    // hook, the terminal's output decides its activity.
    if syntax == ShellSyntax::Cmd && config.to_string_lossy().contains(['%', '!', '^', '"']) {
        log::warn!(
            "codex notify not set: {} holds a character cmd cannot pass",
            config.display()
        );
        return String::new();
    }
    let curl = if cfg!(windows) { "curl.exe" } else { "curl" };
    let config = toml_literal(&config.to_string_lossy());
    let notify = format!("notify=['{curl}','-s','-K',{config},'-X','POST','{url}','-d']");
    format!(" -c {}", quote(syntax, &notify))
}

/// A TOML literal string; a path with an apostrophe (`O'Brien`) takes the
/// multi-line form, which may hold one.
fn toml_literal(text: &str) -> String {
    if text.contains('\'') {
        format!("'''{text}'''")
    } else {
        format!("'{text}'")
    }
}

/// Titles are typed into an interactive shell: control characters would submit or
/// cancel the line, PowerShell 5.1 drops embedded `"` before calling a native
/// program, and a trailing `\` escapes the closing quote in cmd and PowerShell.
fn clean_title(title: &str) -> String {
    let kept: String = title
        .chars()
        .filter(|c| !c.is_control() && *c != '"')
        .collect();
    kept.trim().trim_end_matches('\\').trim_end().to_string()
}

/// What a Claude terminal's shell gets so that `claude` typed in it by hand
/// once the agent has exited (`claude`, `claude -c`, `claude --resume`…)
/// starts the node's Claude again, with its hooks, tools, role and limits,
/// not a plain one dummyPlane cannot see. Given to the shell at its start,
/// never typed: the definition stays off the screen, out of the scrollback and
/// out of the shell's history. dummyPlane's own launch line calls the real
/// program by its full path, so it never goes through the wrapper.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ManualClaude {
    /// After the shell's own arguments.
    pub args: Vec<String>,
    pub env: Vec<(String, String)>,
    /// dummyPlane's launch line, typed into the shell as before.
    pub launch: String,
    /// The shell runs the launch line itself, from its own arguments: nothing is typed (`ran_by_shell`).
    pub run_by_shell: bool,
}

/// Whether a Claude launch runs from PowerShell's `-Command`, the line not typed: a chat's terminal view. Typed, the line
/// waits for PowerShell's line editor to come up: the CLI drew its prompt 797 ms after the spawn (733 to 979) against 499
/// (471 to 567) run from `-Command`, 5 runs each on a kit as heavy as a real one (2026-12-23, D:/temp/round-3/terminal-switch).
/// The switch to the terminal view waits on it; other terminals type their line as before (it stays in the shell's history).
fn ran_by_shell(launch: &ClaudeLaunch, syntax: ShellSyntax) -> bool {
    launch.under_chat && syntax == ShellSyntax::PowerShell
}

/// Carries cmd's macro to its `/K` command, which removes it from the environment.
pub const CMD_MACRO_ENV: &str = "DUMMYPLANE_CLAUDE";
/// Bash defines a function exported under this name when it starts.
pub const BASH_FUNCTION_ENV: &str = "BASH_FUNC_claude%%";

fn manual_claude(
    spec: &SpawnSpec,
    shell: &ShellProgram,
    hooks: &AgentHooks,
    locate: Locate,
) -> AppResult<Option<ManualClaude>> {
    let (Agent::Claude, Some(launch)) = (spec.agent, spec.claude.as_ref()) else {
        return Ok(None);
    };
    let syntax = shell.syntax;
    // Another POSIX shell (zsh, fish) would not read the function, only pass it on to every bash it starts.
    let bash = shell.program.file_stem().and_then(|stem| stem.to_str()) == Some("bash");
    if syntax == ShellSyntax::Posix && !bash {
        return Ok(None);
    }
    let Some(program) = real_program(locate, binary(Agent::Claude)) else {
        return Ok(None);
    };
    let path = program.to_string_lossy();
    // cmd drops these characters from what it is given (`quote`): it would call another program.
    if syntax == ShellSyntax::Cmd && path.contains(['%', '!', '^', '"']) {
        return Ok(None);
    }
    let mut flags = claude_node_flags(launch, syntax, hooks)?;
    // `--mcp-config` takes every word up to the next flag: the user's first argument
    // would become one of its files. `--settings`, which takes one value, closes the list.
    flags.sort_by_key(|flag| flag.flag == "--settings");
    // Nothing of the node's to keep, or never seen (its role file follows its tools): as before.
    if flags.last().is_none_or(|flag| flag.flag == "--mcp-config") {
        return Ok(None);
    }
    let call = match syntax {
        ShellSyntax::PowerShell => format!("& {}", quote(syntax, &path)),
        ShellSyntax::Cmd => quote(syntax, &path),
        // bash reads Windows paths with forward slashes.
        ShellSyntax::Posix => quote(syntax, &path.replace('\\', "/")),
    };
    let node: Vec<String> = flags.iter().map(NodeFlag::text).collect();
    let node = format!("{call} {}", node.join(" "));
    let line = claude_line(&call, launch, syntax, hooks)?;
    let run_by_shell = ran_by_shell(launch, syntax);
    let (args, env) = match syntax {
        ShellSyntax::PowerShell => (
            vec![
                "-NoExit".into(),
                "-Command".into(),
                if run_by_shell {
                    format!("{}; {line}", powershell_wrapper(&node))
                } else {
                    powershell_wrapper(&node)
                },
            ],
            Vec::new(),
        ),
        ShellSyntax::Cmd => (
            vec![
                "/K".into(),
                format!("doskey claude=%{CMD_MACRO_ENV}% & set {CMD_MACRO_ENV}="),
            ],
            vec![(CMD_MACRO_ENV.into(), cmd_macro(&node))],
        ),
        ShellSyntax::Posix => (
            Vec::new(),
            vec![(BASH_FUNCTION_ENV.into(), bash_function(&node))],
        ),
    };
    Ok(Some(ManualClaude {
        args,
        env,
        launch: line,
        run_by_shell,
    }))
}

/// The program `name` runs, by its full path, so the wrapper never calls itself.
/// On Windows, a file a Windows shell starts: npm puts a shell script beside its `.cmd`.
pub fn real_program(locate: Locate, name: &str) -> Option<PathBuf> {
    let found = locate(name)?;
    if !cfg!(windows) {
        return Some(found);
    }
    let runnable = |path: &Path| {
        path.extension()
            .and_then(|ext| ext.to_str())
            .is_some_and(|ext| {
                ["exe", "cmd", "bat", "com"]
                    .iter()
                    .any(|r| ext.eq_ignore_ascii_case(r))
            })
    };
    if runnable(&found) {
        return Some(found);
    }
    ["exe", "cmd"]
        .iter()
        .map(|ext| found.with_extension(ext))
        .find(|path| path.is_file())
}

/// `claude` as a function of the session, defined after the profile so that it
/// wins over one of its aliases or functions. A pipeline's input goes on to
/// Claude (`'text' | claude -p`); without one, Claude keeps the terminal. The
/// command that defines it is the history's first entry: the first prompt
/// removes it, then hands the prompt back to the profile's own.
fn powershell_wrapper(node: &str) -> String {
    let run = format!("{node} @args");
    format!(
        "Remove-Item -ErrorAction Ignore Alias:claude; \
         function global:claude {{ if ($MyInvocation.ExpectingInput) {{ $input | {run} }} else {{ {run} }} }}; \
         $global:__dummyPlanePrompt = $function:prompt; \
         function global:prompt {{ $p = $global:__dummyPlanePrompt; Remove-Variable -Scope Global __dummyPlanePrompt; \
         Set-Item function:global:prompt $p; Clear-History -Id 1 -ErrorAction Ignore; & $p }}"
    )
}

/// A doskey macro: `$*` stands for what is typed after `claude`, a `$` of the line is doubled.
/// Doskey reads only the start of a line: `x | claude` and ` claude` call the plain program.
fn cmd_macro(node: &str) -> String {
    format!("{} $*", node.replace('$', "$$"))
}

/// What bash reads from `BASH_FUNC_claude%%`. Exported, it reaches the bash
/// processes the session starts: inside Claude's own tools (`CLAUDECODE`),
/// `claude` stays the plain one, as before, so a Claude started there reports
/// nothing under this node. It un-exports itself before it starts Claude.
fn bash_function(node: &str) -> String {
    format!(
        "() {{ if [ -n \"${{CLAUDECODE:-}}\" ]; then command claude \"$@\"; return; fi; \
         export -fn claude; {node} \"$@\"; }}"
    )
}

/// The registry's PATH for a new terminal, once refreshed.
fn refreshed_path() -> Option<(String, String)> {
    super::env_path::current().map(|path| ("PATH".into(), path.to_string_lossy().into_owned()))
}

pub fn build_plan(
    node_id: &str,
    spec: &SpawnSpec,
    locate: Locate,
    hooks: &AgentHooks,
) -> AppResult<SpawnPlan> {
    let cwd = PathBuf::from(&spec.cwd);
    if !cwd.is_dir() {
        let cwd = &spec.cwd;
        return Err(AppError::NotFound(format!("folder not found: {cwd}")));
    }
    let shell = resolve_shell(launch_shell(spec), locate)?;
    let manual = manual_claude(spec, &shell, hooks, locate)?;
    let command = match &manual {
        Some(manual) if manual.run_by_shell => None,
        Some(manual) => Some(manual.launch.clone()),
        None => agent_command(spec, shell.syntax, hooks)?,
    };
    let initial_input = command.map(|command| format!("{command}\r"));
    let (manual_args, manual_env) = manual.map(|m| (m.args, m.env)).unwrap_or_default();
    // A profile's folder reaches this terminal only; an invalid one is refused,
    // never replaced by another account's.
    let profile_dir = match spec.claude.as_ref().and_then(|c| c.config_dir.as_deref()) {
        Some(dir) => Some((
            "CLAUDE_CONFIG_DIR".to_string(),
            crate::accounts::checked_dir(dir)?
                .to_string_lossy()
                .into_owned(),
        )),
        None => None,
    };
    Ok(SpawnPlan {
        program: shell.program,
        args: shell.args.into_iter().chain(manual_args).collect(),
        cwd,
        env: vec![
            ("TERM".into(), "xterm-256color".into()),
            ("COLORTERM".into(), "truecolor".into()),
            ("DUMMYPLANE".into(), "1".into()),
            ("DUMMYPLANE_NODE_ID".into(), node_id.into()),
        ]
        .into_iter()
        .chain(refreshed_path())
        .chain(
            // A Codex fleet or Manager runs commands, read-only ones: the push block holds for it day and night.
            (spec.permission().is_some()
                || (spec.agent == Agent::Codex && spec.role().reads_only()))
            .then_some(NO_PUSH_ENV)
            .into_iter()
            .flatten()
            .map(|(key, value)| (key.to_string(), value.to_string())),
        )
        .chain(hooks.mcp_token.iter().map(|token| {
            (
                crate::agents::codex_profile::TOKEN_ENV.to_string(),
                token.clone(),
            )
        }))
        .chain(hooks.session_env.iter().cloned())
        .chain(profile_dir)
        .chain(manual_env)
        .collect(),
        env_remove: removed_env(std::env::var_os("CLAUDECODE").is_some())
            .into_iter()
            // A Claude given dummyPlane's settings runs its hooks: not started in safe or simple mode.
            .chain((hooks.claude_settings.iter()).flat_map(|_| HOOKLESS_MODES.map(String::from)))
            .collect(),
        initial_input,
        interrupt: interrupt_sequence(spec.agent),
        watch_agents: spec.agent == Agent::Shell,
        browsers: super::browsers::Kind::of(spec.agent),
    })
}

/// A Claude starts with its settings file or not at all: its delete question is in it. The other CLIs guard their own
/// way.
pub fn guard_ready(agent: Agent, hooks: &AgentHooks, server_running: bool) -> Result<(), String> {
    if agent != Agent::Claude {
        return Ok(());
    }
    crate::agents::cli::fleet_when(server_running, hooks.claude_settings.is_some())
}

#[cfg(test)]
mod tests {
    use super::*;

    const SESSION: &str = "0b9c4b5e-6f1a-4c39-9d2e-8f6c2d1a7e10";

    fn nothing_on_path(_: &str) -> Option<PathBuf> {
        None
    }

    fn spec(agent: Agent, claude: Option<ClaudeLaunch>) -> SpawnSpec {
        SpawnSpec {
            cwd: std::env::temp_dir().to_string_lossy().into_owned(),
            shell: ShellKind::Cmd,
            agent,
            command: String::new(),
            claude,
            codex: None,
            ollama: None,
            launch: None,
        }
    }

    fn claude(mode: ClaudeMode, title: &str) -> Option<ClaudeLaunch> {
        Some(ClaudeLaunch {
            mode,
            session_id: SESSION.into(),
            title: title.into(),
            role: Role::Agent,
            remote_control: None,
            model: None,
            effort: None,
            permission: None,
            linear: false,
            config_dir: None,
            extensions: None,
            output_style: None,
            extras: None,
            preset: None,
            presets_hint: false,
            add_dirs: Vec::new(),
            fleet_type: None,
            decider: false,
            under_chat: false,
        })
    }

    #[test]
    fn quotes_for_powershell_doubling_all_single_quote_variants() {
        assert_eq!(quote(ShellSyntax::PowerShell, "it's"), "'it''s'");
        assert_eq!(
            quote(ShellSyntax::PowerShell, "l\u{2019}api"),
            "'l\u{2019}\u{2019}api'"
        );
        assert_eq!(quote(ShellSyntax::PowerShell, "$env:PATH"), "'$env:PATH'");
    }

    #[test]
    fn quotes_for_posix_shells() {
        assert_eq!(quote(ShellSyntax::Posix, "it's"), r"'it'\''s'");
    }

    #[test]
    fn quotes_for_cmd_by_dropping_expansion_characters() {
        assert_eq!(quote(ShellSyntax::Cmd, "50% \"done\"!"), "\"50 done\"");
    }

    #[test]
    fn new_claude_session_passes_id_and_title() {
        let cmd = agent_command(
            &spec(Agent::Claude, claude(ClaudeMode::New, "Mon agent")),
            ShellSyntax::PowerShell,
            &AgentHooks::default(),
        )
        .unwrap();
        assert_eq!(
            cmd.as_deref(),
            Some("claude --session-id 0b9c4b5e-6f1a-4c39-9d2e-8f6c2d1a7e10 -n 'Mon agent'")
        );
    }

    #[test]
    fn new_claude_session_without_title_omits_name() {
        let cmd = agent_command(
            &spec(Agent::Claude, claude(ClaudeMode::New, "  ")),
            ShellSyntax::Posix,
            &AgentHooks::default(),
        )
        .unwrap();
        assert_eq!(
            cmd.as_deref(),
            Some("claude --session-id 0b9c4b5e-6f1a-4c39-9d2e-8f6c2d1a7e10")
        );
    }

    #[test]
    fn strips_control_characters_from_the_title() {
        // A carriage return would submit the line early and run the rest as a command.
        let cmd = agent_command(
            &spec(Agent::Claude, claude(ClaudeMode::New, "Fix\r del *\x03")),
            ShellSyntax::Cmd,
            &AgentHooks::default(),
        )
        .unwrap();
        assert_eq!(
            cmd.as_deref(),
            Some("claude --session-id 0b9c4b5e-6f1a-4c39-9d2e-8f6c2d1a7e10 -n \"Fix del *\"")
        );
    }

    #[test]
    fn drops_double_quotes_and_trailing_backslashes_from_the_title() {
        let cmd = agent_command(
            &spec(
                Agent::Claude,
                claude(ClaudeMode::New, "Fix \"login\" page\\"),
            ),
            ShellSyntax::PowerShell,
            &AgentHooks::default(),
        )
        .unwrap();
        assert_eq!(
            cmd.as_deref(),
            Some("claude --session-id 0b9c4b5e-6f1a-4c39-9d2e-8f6c2d1a7e10 -n 'Fix login page'")
        );
    }

    #[test]
    fn disables_msys_path_conversion_for_posix_titles() {
        // Git Bash would otherwise turn "/fix login" into "C:/Program Files/Git/fix login".
        let cmd = agent_command(
            &spec(Agent::Claude, claude(ClaudeMode::New, "/fix login")),
            ShellSyntax::Posix,
            &AgentHooks::default(),
        )
        .unwrap();
        assert_eq!(
            cmd.as_deref(),
            Some(
                "MSYS_NO_PATHCONV=1 claude --session-id 0b9c4b5e-6f1a-4c39-9d2e-8f6c2d1a7e10 -n '/fix login'"
            )
        );
    }

    #[test]
    fn a_title_of_only_control_characters_omits_the_name() {
        let cmd = agent_command(
            &spec(Agent::Claude, claude(ClaudeMode::New, "\r\n\t")),
            ShellSyntax::PowerShell,
            &AgentHooks::default(),
        )
        .unwrap();
        assert_eq!(
            cmd.as_deref(),
            Some("claude --session-id 0b9c4b5e-6f1a-4c39-9d2e-8f6c2d1a7e10")
        );
    }

    #[test]
    fn resume_and_continue_modes() {
        let resume = agent_command(
            &spec(Agent::Claude, claude(ClaudeMode::Resume, "x")),
            ShellSyntax::Cmd,
            &AgentHooks::default(),
        )
        .unwrap();
        assert_eq!(
            resume.as_deref(),
            Some("claude --resume 0b9c4b5e-6f1a-4c39-9d2e-8f6c2d1a7e10")
        );
        let cont = agent_command(
            &spec(Agent::Claude, claude(ClaudeMode::Continue, "x")),
            ShellSyntax::Cmd,
            &AgentHooks::default(),
        )
        .unwrap();
        assert_eq!(cont.as_deref(), Some("claude --continue"));
    }

    #[test]
    fn rejects_a_session_id_that_is_not_a_uuid() {
        let launch = Some(ClaudeLaunch {
            mode: ClaudeMode::Resume,
            session_id: "x; rm -rf /".into(),
            title: String::new(),
            role: Role::Agent,
            remote_control: None,
            model: None,
            effort: None,
            permission: None,
            linear: false,
            config_dir: None,
            extensions: None,
            output_style: None,
            extras: None,
            preset: None,
            presets_hint: false,
            add_dirs: Vec::new(),
            fleet_type: None,
            decider: false,
            under_chat: false,
        });
        let err = agent_command(
            &spec(Agent::Claude, launch),
            ShellSyntax::Posix,
            &AgentHooks::default(),
        )
        .unwrap_err();
        assert_eq!(err.kind(), "invalidInput");
        let english = {
            agent_command(
                &spec(Agent::Claude, launch_with("x; rm -rf /")),
                ShellSyntax::Posix,
                &AgentHooks::default(),
            )
            .unwrap_err()
        };
        assert_eq!(english.to_string(), "invalid session id: x; rm -rf /");
    }

    fn launch_with(session_id: &str) -> Option<ClaudeLaunch> {
        Some(ClaudeLaunch {
            mode: ClaudeMode::Resume,
            session_id: session_id.into(),
            title: String::new(),
            role: Role::Agent,
            remote_control: None,
            model: None,
            effort: None,
            permission: None,
            linear: false,
            config_dir: None,
            extensions: None,
            output_style: None,
            extras: None,
            preset: None,
            presets_hint: false,
            add_dirs: Vec::new(),
            fleet_type: None,
            decider: false,
            under_chat: false,
        })
    }

    #[test]
    fn custom_preset_requires_a_command() {
        let mut s = spec(Agent::Custom, None);
        assert_eq!(
            agent_command(&s, ShellSyntax::Cmd, &AgentHooks::default())
                .unwrap_err()
                .kind(),
            "invalidInput"
        );
        s.command = "  npm run dev ".into();
        assert_eq!(
            agent_command(&s, ShellSyntax::Cmd, &AgentHooks::default())
                .unwrap()
                .as_deref(),
            Some("npm run dev")
        );
    }

    #[test]
    fn shell_preset_types_nothing() {
        assert_eq!(
            agent_command(
                &spec(Agent::Shell, None),
                ShellSyntax::Cmd,
                &AgentHooks::default()
            )
            .unwrap(),
            None
        );
    }

    #[test]
    fn only_a_plain_shell_is_looked_into_for_an_agent_the_user_starts_in_it() {
        let plan = |agent| {
            build_plan(
                "n",
                &spec(agent, None),
                &nothing_on_path,
                &AgentHooks::default(),
            )
            .unwrap()
        };
        assert!(plan(Agent::Shell).watch_agents);
        // An agent terminal, a sub-agent and a mission member are agents already; a custom command is the user's own.
        for agent in [Agent::Aider, Agent::Gemini] {
            assert!(!plan(agent).watch_agents, "{agent:?}");
        }
        let claude_spec = spec(Agent::Claude, claude(ClaudeMode::New, "t"));
        let claude_plan = build_plan("n", &claude_spec, &nothing_on_path, &AgentHooks::default());
        assert!(!claude_plan.unwrap().watch_agents);
    }

    #[test]
    fn plan_types_command_with_carriage_return_and_sets_env() {
        let plan = build_plan(
            "node-1",
            &spec(Agent::Aider, None),
            &nothing_on_path,
            &AgentHooks::default(),
        )
        .unwrap();
        assert_eq!(plan.program, PathBuf::from("cmd.exe"));
        assert_eq!(plan.initial_input.as_deref(), Some("aider\r"));
        assert!(
            plan.env
                .contains(&("DUMMYPLANE_NODE_ID".into(), "node-1".into()))
        );
        assert!(plan.env.contains(&("TERM".into(), "xterm-256color".into())));
    }

    #[test]
    fn interrupt_keys_follow_the_catalog() {
        assert_eq!(interrupt_sequence(Agent::Claude), Some(&b"\x1b"[..]));
        assert_eq!(interrupt_sequence(Agent::Opencode), Some(&b"\x1b"[..]));
        assert_eq!(interrupt_sequence(Agent::Aider), Some(&b"\x03"[..]));
        assert_eq!(interrupt_sequence(Agent::Custom), Some(&b"\x03"[..]));
        assert_eq!(interrupt_sequence(Agent::Shell), None);
        let plan = build_plan(
            "node-1",
            &spec(Agent::Codex, None),
            &nothing_on_path,
            &AgentHooks::default(),
        )
        .unwrap();
        assert_eq!(plan.interrupt, Some(&b"\x1b"[..]));
    }

    #[test]
    fn gives_claude_dummyplane_s_tools_and_its_role() {
        let hooks = AgentHooks {
            claude_settings: Some(PathBuf::from(r"C:\data\hooks\n1.json")),
            mcp_config: Some(PathBuf::from(r"C:\data\mcp\n1.json")),
            system_prompt: Some(PathBuf::from(r"C:\data\mcp\n1.md")),
            ..Default::default()
        };
        assert_eq!(
            agent_command(
                &spec(Agent::Claude, claude(ClaudeMode::Resume, "")),
                ShellSyntax::PowerShell,
                &hooks
            )
            .unwrap(),
            Some(format!(
                r"claude --settings 'C:\data\hooks\n1.json' --mcp-config 'C:\data\mcp\n1.json' --append-system-prompt-file 'C:\data\mcp\n1.md' --resume {SESSION}"
            ))
        );
    }

    fn tooled() -> AgentHooks {
        AgentHooks {
            claude_settings: Some(PathBuf::from(r"C:\data\hooks\n1.json")),
            mcp_config: Some(PathBuf::from(r"C:\data\mcp\n1.json")),
            system_prompt: Some(PathBuf::from(r"C:\data\mcp\n1.md")),
            ..Default::default()
        }
    }

    #[test]
    fn a_fleet_needs_all_its_tools() {
        assert_eq!(fleet_tools(Agent::Claude, &tooled(), true), Ok(()));
        assert_eq!(
            fleet_tools(Agent::Claude, &AgentHooks::default(), false),
            Err("dummyPlane's local server did not start".to_string())
        );
        for partial in [
            AgentHooks {
                claude_settings: None,
                ..tooled()
            },
            AgentHooks {
                mcp_config: None,
                ..tooled()
            },
            AgentHooks {
                system_prompt: None,
                ..tooled()
            },
        ] {
            assert_eq!(
                fleet_tools(Agent::Claude, &partial, true),
                Err("its settings could not be written (see the log)".to_string())
            );
        }
    }

    fn codex_tooled() -> AgentHooks {
        AgentHooks {
            codex_profile: Some("dummyplane-n1".into()),
            mcp_token: Some("tok".into()),
            ..Default::default()
        }
    }

    #[test]
    fn a_codex_fleet_needs_its_profile_and_its_token() {
        assert_eq!(fleet_tools(Agent::Codex, &codex_tooled(), true), Ok(()));
        // Claude's files make no Codex fleet.
        assert!(fleet_tools(Agent::Codex, &tooled(), true).is_err());
        for partial in [
            AgentHooks {
                codex_profile: None,
                ..codex_tooled()
            },
            AgentHooks {
                mcp_token: None,
                ..codex_tooled()
            },
        ] {
            assert!(fleet_tools(Agent::Codex, &partial, true).is_err());
        }
        assert!(fleet_tools(Agent::Codex, &codex_tooled(), false).is_err());
    }

    #[test]
    fn a_sub_agent_with_an_mcp_pick_reads_its_servers_alone_and_says_whether_it_keeps_chrome() {
        let line = |hooks: &AgentHooks| {
            agent_command(
                &spec(Agent::Claude, claude(ClaudeMode::Resume, "")),
                ShellSyntax::PowerShell,
                hooks,
            )
            .unwrap()
            .unwrap()
        };
        // No pick: today's line, byte for byte.
        assert_eq!(
            line(&tooled()),
            format!(
                r"claude --settings 'C:\data\hooks\n1.json' --mcp-config 'C:\data\mcp\n1.json' --append-system-prompt-file 'C:\data\mcp\n1.md' --resume {SESSION}"
            )
        );
        let picked = AgentHooks {
            strict_mcp: true,
            chrome: Some(false),
            ..tooled()
        };
        assert_eq!(
            line(&picked),
            format!(
                r"claude --settings 'C:\data\hooks\n1.json' --mcp-config 'C:\data\mcp\n1.json' --strict-mcp-config --append-system-prompt-file 'C:\data\mcp\n1.md' --no-chrome --resume {SESSION}"
            )
        );
        let chrome = AgentHooks {
            strict_mcp: true,
            chrome: Some(true),
            ..tooled()
        };
        assert!(line(&chrome).contains(" --chrome --resume "));
    }

    /// The Claude line of a launch that may read and write `dirs` besides its own folder.
    fn line_with_dirs(
        syntax: ShellSyntax,
        role: Role,
        dirs: &[&str],
        hooks: &AgentHooks,
    ) -> String {
        let launch = claude(ClaudeMode::Resume, "").map(|launch| ClaudeLaunch {
            role,
            add_dirs: dirs.iter().map(|dir| dir.to_string()).collect(),
            ..launch
        });
        agent_command(&spec(Agent::Claude, launch), syntax, hooks)
            .unwrap()
            .unwrap()
    }

    /// An absolute folder on this platform: a drive's on Windows, the root's elsewhere.
    fn abs(rest: &str) -> String {
        if cfg!(windows) {
            format!(r"C:\{}", rest.replace('/', r"\"))
        } else {
            format!("/{rest}")
        }
    }

    #[cfg(windows)]
    #[test]
    fn a_folder_it_may_work_in_is_one_add_dir_flag_after_its_tools() {
        // A fleet type's scratch folder, quoted as the files are.
        assert_eq!(
            line_with_dirs(
                ShellSyntax::PowerShell,
                Role::Agent,
                &[r"C:\tmp\dummyplane\p1\design-audit\m"],
                &tooled()
            ),
            format!(
                r"claude --settings 'C:\data\hooks\n1.json' --mcp-config 'C:\data\mcp\n1.json' --append-system-prompt-file 'C:\data\mcp\n1.md' --add-dir 'C:\tmp\dummyplane\p1\design-audit\m' --resume {SESSION}"
            )
        );
    }

    #[test]
    fn its_folder_comes_after_the_chrome_flag_and_before_the_model() {
        let chrome = AgentHooks {
            chrome: Some(false),
            ..tooled()
        };
        let scratch = abs("scratch");
        let launch = claude(ClaudeMode::Resume, "").map(|launch| ClaudeLaunch {
            model: Some("opus".into()),
            add_dirs: vec![scratch.clone()],
            ..launch
        });
        let line = agent_command(
            &spec(Agent::Claude, launch),
            ShellSyntax::PowerShell,
            &chrome,
        )
        .unwrap()
        .unwrap();
        assert!(
            line.contains(&format!(
                " --no-chrome --add-dir '{scratch}' --model 'opus' --resume "
            )),
            "{line}"
        );
    }

    #[test]
    fn a_folder_with_a_space_is_quoted_in_every_shell() {
        let dir = abs("Users/Ann Lee/tmp/run");
        let in_shell =
            |syntax| line_with_dirs(syntax, Role::Agent, &[&dir], &AgentHooks::default());
        assert!(in_shell(ShellSyntax::PowerShell).contains(&format!(" --add-dir '{dir}' ")));
        assert!(in_shell(ShellSyntax::Cmd).contains(&format!(" --add-dir \"{dir}\" ")));
        assert!(in_shell(ShellSyntax::Posix).contains(&format!(" --add-dir '{dir}' ")));
        // A quote inside is doubled, never closing the argument early.
        let quoted = abs("tmp/it's");
        let line = line_with_dirs(
            ShellSyntax::Posix,
            Role::Agent,
            &[&quoted],
            &AgentHooks::default(),
        );
        let escaped = quoted.replace('\'', r"'\''");
        assert!(line.contains(&format!(" --add-dir '{escaped}' ")), "{line}");
    }

    #[test]
    fn two_folders_are_two_flags_in_their_order() {
        let (one, two) = (abs("one"), abs("two"));
        let line = line_with_dirs(
            ShellSyntax::PowerShell,
            Role::Agent,
            &[&one, &two],
            &AgentHooks::default(),
        );
        assert!(
            line.contains(&format!(" --add-dir '{one}' --add-dir '{two}' ")),
            "{line}"
        );
    }

    #[test]
    fn without_a_folder_the_line_is_the_same_as_before() {
        for role in [Role::Agent, Role::Fleet, Role::Manager] {
            let plain = line_with_dirs(ShellSyntax::PowerShell, role, &[], &tooled());
            assert!(!plain.contains("--add-dir"), "{plain}");
        }
        assert_eq!(
            line_with_dirs(ShellSyntax::PowerShell, Role::Agent, &[], &tooled()),
            format!(
                r"claude --settings 'C:\data\hooks\n1.json' --mcp-config 'C:\data\mcp\n1.json' --append-system-prompt-file 'C:\data\mcp\n1.md' --resume {SESSION}"
            )
        );
    }

    #[test]
    fn a_blank_or_relative_folder_is_left_out() {
        let kept = abs("kept");
        let line = line_with_dirs(
            ShellSyntax::PowerShell,
            Role::Agent,
            &["", "   ", "scratch", r"..\up", r".\here", &kept],
            &AgentHooks::default(),
        );
        assert_eq!(line.matches("--add-dir").count(), 1, "{line}");
        assert!(line.contains(&format!(" --add-dir '{kept}' ")), "{line}");
    }

    #[test]
    fn a_folder_with_a_control_character_is_left_out_whatever_the_shell() {
        // A line break would submit the line early and run the rest as a command.
        let kept = abs("kept");
        let broken = [
            format!("{}\nrm -rf x", abs("a")),
            format!("{}\r", abs("b")),
            format!("{}\u{3}", abs("c")),
            format!("{}\t", abs("d")),
        ];
        for syntax in [
            ShellSyntax::PowerShell,
            ShellSyntax::Cmd,
            ShellSyntax::Posix,
        ] {
            let mut dirs: Vec<&str> = broken.iter().map(String::as_str).collect();
            dirs.push(&kept);
            let line = line_with_dirs(syntax, Role::Agent, &dirs, &AgentHooks::default());
            assert_eq!(line.matches("--add-dir").count(), 1, "{line}");
            assert!(!line.contains(['\n', '\r', '\u{3}', '\t']), "{line:?}");
        }
        assert!(usable_add_dir(&kept));
        assert!(!usable_add_dir(&broken[0]));
    }

    #[test]
    fn a_launch_names_its_folders_and_its_fleet_type_in_camel_case_and_defaults_both() {
        let claude =
            |value: serde_json::Value| -> ClaudeLaunch { serde_json::from_value(value).unwrap() };
        let base = serde_json::json!({
            "mode": "new",
            "sessionId": SESSION,
            "title": "t",
        });
        let none = claude(base.clone());
        assert!(none.add_dirs.is_empty());
        assert_eq!(none.fleet_type, None);
        let mut with = base;
        with["addDirs"] = serde_json::json!([abs("a"), abs("b")]);
        with["fleetType"] = serde_json::json!("Fleet type: Audit");
        let with = claude(with);
        assert_eq!(with.add_dirs, vec![abs("a"), abs("b")]);
        assert_eq!(with.fleet_type.as_deref(), Some("Fleet type: Audit"));
        // Codex's launch takes the block too, and no folders.
        let codex: CodexLaunch =
            serde_json::from_value(serde_json::json!({ "role": "orchestrator", "fleetType": "x" }))
                .unwrap();
        assert_eq!(codex.fleet_type.as_deref(), Some("x"));
        let codex: CodexLaunch = serde_json::from_value(serde_json::json!({})).unwrap();
        assert_eq!(codex.fleet_type, None);
    }

    #[test]
    fn a_fleet_and_a_manager_carry_their_folders_too() {
        let run = abs("tmp/dummyplane/p1/run");
        for role in [Role::Fleet, Role::Manager] {
            let line = line_with_dirs(ShellSyntax::PowerShell, role, &[&run], &tooled());
            assert!(line.contains(&format!(" --add-dir '{run}' ")), "{line}");
        }
    }

    #[test]
    fn a_sub_agent_starts_with_its_pick_or_not_at_all() {
        // No pick: nothing more is asked of its launch.
        assert_eq!(
            pick_applied(Agent::Claude, false, &AgentHooks::default()),
            Ok(())
        );
        assert_eq!(pick_applied(Agent::Claude, true, &tooled()), Ok(()));
        assert_eq!(pick_applied(Agent::Codex, true, &codex_tooled()), Ok(()));
        for (agent, hooks) in [
            (
                Agent::Claude,
                AgentHooks {
                    claude_settings: None,
                    ..tooled()
                },
            ),
            (
                Agent::Claude,
                AgentHooks {
                    mcp_config: None,
                    ..tooled()
                },
            ),
            (Agent::Codex, AgentHooks::default()),
        ] {
            assert!(pick_applied(agent, true, &hooks).is_err());
        }
        let refused = AgentHooks {
            refused: Some("codex not found in the PATH".into()),
            ..AgentHooks::default()
        };
        assert_eq!(
            pick_applied(Agent::Codex, true, &refused),
            Err("codex not found in the PATH".to_string())
        );
        // The spec says which launches carry a pick: an empty one is none.
        let mut launch = claude(ClaudeMode::New, "").unwrap();
        launch.extras = Some(crate::agents::extras::Pick::default());
        assert!(spec(Agent::Claude, Some(launch.clone())).extras().is_none());
        launch.extras = Some(crate::agents::extras::Pick {
            skills: Some(Vec::new()),
            ..Default::default()
        });
        assert!(spec(Agent::Claude, Some(launch)).extras().is_some());
    }

    #[test]
    fn a_claude_that_reads_none_of_the_projects_files_is_given_its_folder_for_its_texts() {
        let hooks = AgentHooks {
            alone_in: Some(PathBuf::from(r"C:\it's\a")),
            ..Default::default()
        };
        assert_eq!(
            agent_command(
                &spec(Agent::Claude, claude(ClaudeMode::Resume, "")),
                ShellSyntax::PowerShell,
                &hooks
            )
            .unwrap(),
            Some(format!(
                r"claude --setting-sources user --add-dir 'C:\it''s\a' --resume {SESSION}"
            ))
        );
    }

    #[test]
    fn a_codex_without_the_projects_prohibitions_asks_whatever_its_mission_lets_it_do() {
        let hooks = |strict| AgentHooks {
            went_without: Hold {
                way: Way::Codex(crate::library::hold::CodexHold {
                    strict,
                    ..Default::default()
                }),
                ..Default::default()
            },
            ..codex_tooled()
        };
        let line = |role, permission, strict| {
            let launch = CodexLaunch {
                role,
                permission,
                ..Default::default()
            };
            agent_command(&codex_spec(launch), ShellSyntax::Posix, &hooks(strict))
                .unwrap()
                .unwrap()
        };
        let asks = "codex -p dummyplane-n1 -s read-only -a on-request";
        for permission in [
            None,
            Some(Permission::Ask),
            Some(Permission::Edits),
            Some(Permission::Work),
        ] {
            assert_eq!(line(Role::Agent, permission, true), asks);
        }
        assert_eq!(line(Role::Agent, None, false), "codex -p dummyplane-n1");
        // Nothing a Fleet runs writes, and it waits for nobody.
        assert_eq!(
            line(Role::Fleet, None, true),
            "codex -p dummyplane-n1 -s read-only -a never"
        );
    }

    #[test]
    fn a_codex_sub_agent_s_pick_is_quoted_for_each_shell() {
        let hooks = AgentHooks {
            codex_args: vec![
                "-c".into(),
                "skills.config=[{name='imagegen',enabled=false},{name='pdf:pdf',enabled=false}]"
                    .into(),
                "-c".into(),
                "plugins.figma@openai-curated.enabled=true".into(),
            ],
            ..codex_tooled()
        };
        let line = |syntax| {
            agent_command(&codex_spec(CodexLaunch::default()), syntax, &hooks)
                .unwrap()
                .unwrap()
        };
        assert_eq!(
            line(ShellSyntax::PowerShell),
            "codex -p dummyplane-n1 -c 'skills.config=[{name=''imagegen'',enabled=false},{name=''pdf:pdf'',enabled=false}]' -c 'plugins.figma@openai-curated.enabled=true'"
        );
        assert_eq!(
            line(ShellSyntax::Cmd),
            "codex -p dummyplane-n1 -c \"skills.config=[{name='imagegen',enabled=false},{name='pdf:pdf',enabled=false}]\" -c \"plugins.figma@openai-curated.enabled=true\""
        );
        assert_eq!(
            line(ShellSyntax::Posix),
            "codex -p dummyplane-n1 -c 'skills.config=[{name='\\''imagegen'\\'',enabled=false},{name='\\''pdf:pdf'\\'',enabled=false}]' -c 'plugins.figma@openai-curated.enabled=true'"
        );
    }

    fn codex_spec(launch: CodexLaunch) -> SpawnSpec {
        SpawnSpec {
            codex: Some(launch),
            ..spec(Agent::Codex, None)
        }
    }

    fn codex_line(launch: CodexLaunch, hooks: &AgentHooks) -> String {
        agent_command(&codex_spec(launch), ShellSyntax::PowerShell, hooks)
            .unwrap()
            .unwrap()
    }

    #[test]
    fn a_codex_terminal_starts_at_the_effort_chosen_and_with_the_folders_it_is_granted() {
        let granted = abs("tmp/dummyplane/p1/run");
        let other = abs("tmp/o'brien");
        for effort in [
            Effort::Low,
            Effort::Medium,
            Effort::High,
            Effort::Xhigh,
            Effort::Max,
            Effort::Ultra,
        ] {
            let line = codex_line(
                CodexLaunch {
                    effort: Some(effort),
                    ..CodexLaunch::default()
                },
                &AgentHooks::default(),
            );
            let level = effort.flag_value();
            assert_eq!(line, format!("codex -c model_reasoning_effort={level}"));
        }
        // Its folders one flag each, quoted on their own, after the model and before the thread it resumes.
        let line = codex_line(
            CodexLaunch {
                session_id: Some(SESSION.into()),
                model: Some("gpt-5".into()),
                effort: Some(Effort::High),
                add_dirs: vec![
                    granted.clone(),
                    other.clone(),
                    "relative/dir".into(),
                    String::new(),
                ],
                ..CodexLaunch::default()
            },
            &AgentHooks::default(),
        );
        assert_eq!(
            line,
            format!(
                "codex resume -m 'gpt-5' -c model_reasoning_effort=high --add-dir '{granted}' --add-dir '{}' {SESSION}",
                other.replace('\'', "''")
            )
        );
        // None asked: the line is what it was.
        assert_eq!(
            codex_line(CodexLaunch::default(), &AgentHooks::default()),
            "codex"
        );
        // A Fleet and a Manager keep their read-only sandbox whole: a folder to write in is none of theirs.
        for role in [Role::Fleet, Role::Manager] {
            let hooks = AgentHooks {
                codex_profile: Some("dummyplane-n1".into()),
                mcp_token: Some("tok".into()),
                ..AgentHooks::default()
            };
            let line = codex_line(
                CodexLaunch {
                    role,
                    add_dirs: vec![granted.clone()],
                    ..CodexLaunch::default()
                },
                &hooks,
            );
            assert!(line.contains("-s read-only -a never"), "{line}");
            assert!(!line.contains("--add-dir"), "{line}");
        }
    }

    #[test]
    fn a_codex_session_with_its_own_sub_agents_off_refuses_ultra_and_takes_every_other_effort() {
        let hooks = AgentHooks {
            codex_profile: Some("dummyplane-n1".into()),
            mcp_token: Some("tok".into()),
            codex_args: vec!["-c".into(), "agents.enabled=false".into()],
            ..AgentHooks::default()
        };
        for role in [Role::Fleet, Role::Manager] {
            let line = |effort| {
                agent_command(
                    &codex_spec(CodexLaunch {
                        role,
                        effort: Some(effort),
                        ..CodexLaunch::default()
                    }),
                    ShellSyntax::PowerShell,
                    &hooks,
                )
            };
            let refused = line(Effort::Ultra).unwrap_err().to_string();
            assert!(refused.contains("Ultra"), "{refused}");
            assert!(refused.contains("sub-agents"), "{refused}");
            for effort in [
                Effort::Low,
                Effort::Medium,
                Effort::High,
                Effort::Xhigh,
                Effort::Max,
            ] {
                let typed = line(effort).unwrap().unwrap();
                assert!(
                    typed.contains(&format!("model_reasoning_effort={}", effort.flag_value())),
                    "{typed}"
                );
            }
        }
        // An agent's session refuses it too while its own sub-agents are off (sub-agents open as terminals), and keeps
        // it once they are on.
        let ultra = || CodexLaunch {
            effort: Some(Effort::Ultra),
            ..CodexLaunch::default()
        };
        let off = AgentHooks {
            codex_profile: Some("dummyplane-n1".into()),
            codex_args: vec!["-c".into(), "agents.enabled=false".into()],
            ..AgentHooks::default()
        };
        assert!(agent_command(&codex_spec(ultra()), ShellSyntax::PowerShell, &off).is_err());
        let on = AgentHooks {
            codex_profile: Some("dummyplane-n1".into()),
            ..AgentHooks::default()
        };
        let line = codex_line(ultra(), &on);
        assert!(line.contains("model_reasoning_effort=ultra"), "{line}");
        assert_eq!(
            codex_line(ultra(), &AgentHooks::default()),
            "codex -c model_reasoning_effort=ultra"
        );
    }

    #[test]
    fn a_codex_fleet_runs_read_only_and_never_waits_day_or_night() {
        let fleet = |permission| CodexLaunch {
            role: Role::Fleet,
            permission,
            ..Default::default()
        };
        for permission in [
            None,
            Some(Permission::Ask),
            Some(Permission::Edits),
            Some(Permission::Work),
        ] {
            assert_eq!(
                codex_line(fleet(permission), &codex_tooled()),
                "codex -p dummyplane-n1 -s read-only -a never"
            );
        }
        // Without its profile it would be a plain Codex in the user's folder: refused.
        assert!(
            agent_command(
                &codex_spec(fleet(None)),
                ShellSyntax::PowerShell,
                &AgentHooks::default()
            )
            .is_err()
        );
    }

    #[test]
    fn a_codex_session_s_own_arguments_follow_its_profile_quoted_for_the_shell() {
        let hooks = AgentHooks {
            codex_args: vec![
                "-c".into(),
                "mcp_servers.dummyplane.url='http://127.0.0.1:1/mcp'".into(),
                "--disable".into(),
                "plugins".into(),
            ],
            ..codex_tooled()
        };
        let line = agent_command(
            &codex_spec(CodexLaunch {
                role: Role::Fleet,
                ..Default::default()
            }),
            ShellSyntax::PowerShell,
            &hooks,
        )
        .unwrap()
        .unwrap();
        assert_eq!(
            line,
            "codex -p dummyplane-n1 -c 'mcp_servers.dummyplane.url=''http://127.0.0.1:1/mcp''' --disable 'plugins' -s read-only -a never"
        );
    }

    #[test]
    fn a_codex_fleet_keeps_the_push_block_by_day() {
        let spec = codex_spec(CodexLaunch {
            role: Role::Fleet,
            ..Default::default()
        });
        let plan = build_plan("n1", &spec, &nothing_on_path, &codex_tooled()).unwrap();
        assert!(plan.env.iter().any(|(key, _)| key == "GIT_CONFIG_KEY_0"));
    }

    #[test]
    fn a_codex_agent_takes_the_sandbox_its_mission_lets_it_have() {
        let agent = |permission| CodexLaunch {
            permission,
            ..Default::default()
        };
        let hooks = codex_tooled();
        assert_eq!(codex_line(agent(None), &hooks), "codex -p dummyplane-n1");
        assert_eq!(
            codex_line(agent(Some(Permission::Ask)), &hooks),
            "codex -p dummyplane-n1"
        );
        assert_eq!(
            codex_line(agent(Some(Permission::Edits)), &hooks),
            "codex -p dummyplane-n1 -s workspace-write -a on-request"
        );
        assert_eq!(
            codex_line(agent(Some(Permission::Work)), &hooks),
            "codex -p dummyplane-n1 -s danger-full-access -a never"
        );
        // No profile (no local server): a plain Codex, as before.
        assert_eq!(codex_line(agent(None), &AgentHooks::default()), "codex");
    }

    /// Ask passes no flag, and the user's own config may run everything unasked: not for a chat's helper.
    #[test]
    fn a_chats_helper_on_codex_asks_whatever_the_users_config_says() {
        let helper = |permission| CodexLaunch {
            permission,
            under_chat: true,
            ..Default::default()
        };
        let hooks = codex_tooled();
        assert_eq!(
            codex_line(helper(Some(Permission::Ask)), &hooks),
            "codex -p dummyplane-n1 -s read-only -a on-request"
        );
        assert_eq!(
            codex_line(helper(Some(Permission::Edits)), &hooks),
            "codex -p dummyplane-n1 -s workspace-write -a on-request"
        );
        // The user's own choice in its Edit panel, "The agent's settings", stays theirs.
        assert_eq!(codex_line(helper(None), &hooks), "codex -p dummyplane-n1");
    }

    /// Codex's Work mode has no sandbox and nobody to ask (`-s danger-full-access -a never`: a commit needs it),
    /// and dummyPlane's delete guard is a hook of Claude Code: so only the agent's prompt keeps its recursive deletes
    /// in its folder, and the night dialog says so. Codex 0.167 has a `PreToolUse` hook, but it runs only once
    /// the user has trusted it, and `--dangerously-bypass-hook-trust` would also run their other untrusted hooks:
    /// no launch of dummyPlane's passes it, nor `--dangerously-bypass-approvals-and-sandbox`.
    #[test]
    fn a_codex_work_launch_carries_the_prompt_rule_and_never_bypasses_hook_trust() {
        use crate::agents::{codex_profile, prompts};
        let work = |role| CodexLaunch {
            role,
            permission: Some(Permission::Work),
            ..Default::default()
        };
        for role in [Role::Agent, Role::Fleet, Role::Manager] {
            let hooks = AgentHooks {
                codex_args: codex_profile::cli_args(role, "http://127.0.0.1:4242/mcp"),
                ..codex_tooled()
            };
            for permission in [
                None,
                Some(Permission::Ask),
                Some(Permission::Edits),
                Some(Permission::Work),
            ] {
                let launch = CodexLaunch {
                    permission,
                    ..work(role)
                };
                for syntax in [
                    ShellSyntax::PowerShell,
                    ShellSyntax::Cmd,
                    ShellSyntax::Posix,
                ] {
                    let line = agent_command(&codex_spec(launch.clone()), syntax, &hooks)
                        .unwrap()
                        .unwrap();
                    assert!(!line.contains("dangerously"), "{role:?}: {line}");
                    assert!(!line.contains("hook-trust"), "{role:?}: {line}");
                }
            }
        }
        // The Work agent's own launch: no sandbox, no question.
        let hooks = codex_tooled();
        assert_eq!(
            codex_line(work(Role::Agent), &hooks),
            "codex -p dummyplane-n1 -s danger-full-access -a never"
        );
        // Its profile holds the prompt, and the prompt says that nothing stops it.
        let prompt = prompts::for_codex(Role::Agent);
        let profile = codex_profile::profile_toml(
            &codex_profile::Profile {
                mcp_url: "http://127.0.0.1:4242/mcp",
                prompt: &prompt,
                role: Role::Agent,
                linear: false,
                hold: None,
            },
            &[],
        );
        assert!(
            profile.contains(
                "Nothing stops you: never run a recursive delete outside the folder you were started in, nor of a drive-relative path, the root of a drive or the home folder; ask the user first."
            ),
            "{profile}"
        );
        assert!(!profile.contains("dummyPlane denies"), "{profile}");
        assert!(!profile.contains("dangerously"));
    }

    /// The Edit panel's restart of a running terminal resumes its conversation (canvas/launchRestart.ts): the permission
    /// changed there goes on the resumed line as on a new one, for Claude and for Codex.
    #[test]
    fn a_restart_that_resumes_starts_with_the_permission_the_panel_changed() {
        let mut launch = claude(ClaudeMode::Resume, "t");
        launch.as_mut().unwrap().permission = Some(Permission::Edits);
        assert_eq!(
            agent_command(
                &spec(Agent::Claude, launch),
                ShellSyntax::PowerShell,
                &AgentHooks::default(),
            )
            .unwrap()
            .unwrap(),
            format!("claude --permission-mode acceptEdits --resume {SESSION}")
        );
        let thread = "01a1c9a1-5e88-7920-b099-408693fc32af";
        let codex = CodexLaunch {
            session_id: Some(thread.into()),
            permission: Some(Permission::Edits),
            ..Default::default()
        };
        assert_eq!(
            codex_line(codex, &codex_tooled()),
            format!("codex resume -p dummyplane-n1 -s workspace-write -a on-request {thread}")
        );
    }

    #[test]
    fn a_codex_terminal_resumes_its_saved_thread_with_its_model() {
        let launch = CodexLaunch {
            session_id: Some("01a1c9a1-5e88-7920-b099-408693fc32af".into()),
            model: Some("gpt-5.6-luna".into()),
            ..Default::default()
        };
        assert_eq!(
            codex_line(launch, &codex_tooled()),
            "codex resume -p dummyplane-n1 -m 'gpt-5.6-luna' 01a1c9a1-5e88-7920-b099-408693fc32af"
        );
        for bad in [
            CodexLaunch {
                session_id: Some("--last".into()),
                ..Default::default()
            },
            CodexLaunch {
                model: Some("-x".into()),
                ..Default::default()
            },
        ] {
            assert!(
                agent_command(&codex_spec(bad), ShellSyntax::PowerShell, &codex_tooled()).is_err()
            );
        }
    }

    #[test]
    fn a_codex_terminal_gets_its_token_and_its_mission_s_push_block_by_environment() {
        let hooks = AgentHooks {
            mcp_token: Some("tok-secret".into()),
            ..codex_tooled()
        };
        let spec = codex_spec(CodexLaunch {
            permission: Some(Permission::Work),
            ..Default::default()
        });
        let plan = build_plan("n1", &spec, &nothing_on_path, &hooks).unwrap();
        assert!(
            plan.env
                .contains(&("DUMMYPLANE_MCP_TOKEN".to_string(), "tok-secret".to_string()))
        );
        assert!(plan.env.iter().any(|(key, _)| key == "GIT_CONFIG_KEY_0"));
        assert!(!plan.initial_input.unwrap().contains("tok-secret"));
        let day = build_plan(
            "n1",
            &codex_spec(CodexLaunch::default()),
            &nothing_on_path,
            &hooks,
        )
        .unwrap();
        assert!(!day.env.iter().any(|(key, _)| key == "GIT_CONFIG_KEY_0"));
    }

    #[test]
    fn a_gemini_terminal_gets_its_extension_and_its_values_by_environment_never_on_its_line() {
        let here = std::env::current_dir().unwrap().display().to_string();
        let spec: SpawnSpec = serde_json::from_value(serde_json::json!({
            "cwd": here, "shell": "powershell", "agent": "gemini", "command": "",
            "launch": { "mode": "new", "role": "agent", "sessionId": SESSION },
        }))
        .unwrap();
        let hooks = AgentHooks {
            gemini_extension: true,
            session_env: vec![
                ("DUMMYPLANE_MCP_TOKEN".into(), "tok-secret".into()),
                ("DUMMYPLANE_ROLE_FILE".into(), "C:/data/mcp/n1.md".into()),
            ],
            ..Default::default()
        };
        let plan = build_plan("n1", &spec, &nothing_on_path, &hooks).unwrap();
        assert!(
            plan.env
                .contains(&("DUMMYPLANE_MCP_TOKEN".to_string(), "tok-secret".to_string()))
        );
        assert!(
            plan.env
                .iter()
                .any(|(key, _)| key == "DUMMYPLANE_ROLE_FILE")
        );
        let typed = plan.initial_input.unwrap();
        assert!(typed.contains(" -e dummyplane"), "{typed}");
        assert!(!typed.contains("tok-secret"));
        // Without the extension: its flags alone, and none of its values.
        let plain = build_plan("n1", &spec, &nothing_on_path, &AgentHooks::default()).unwrap();
        assert!(!plain.initial_input.unwrap().contains(" -e "));
        assert!(
            !plain
                .env
                .iter()
                .any(|(key, _)| key.starts_with("DUMMYPLANE_MCP"))
        );
    }

    #[test]
    fn a_fleet_reads_only_its_own_mcp_config() {
        let mut launch = claude(ClaudeMode::New, "");
        launch.as_mut().unwrap().role = Role::Fleet;
        let manager = agent_command(&spec(Agent::Claude, launch), ShellSyntax::Cmd, &tooled())
            .unwrap()
            .unwrap();
        assert!(
            manager.contains(r#"--mcp-config "C:\data\mcp\n1.json" --strict-mcp-config"#),
            "{manager}"
        );
        let agent = agent_command(
            &spec(Agent::Claude, claude(ClaudeMode::New, "")),
            ShellSyntax::Cmd,
            &tooled(),
        )
        .unwrap()
        .unwrap();
        assert!(!agent.contains("--strict-mcp-config"), "{agent}");
    }

    fn hooked(settings: &str) -> AgentHooks {
        AgentHooks {
            claude_settings: Some(PathBuf::from(settings)),
            ..Default::default()
        }
    }

    #[test]
    fn claude_reports_its_state_through_its_settings_file() {
        let cmd = agent_command(
            &spec(Agent::Claude, claude(ClaudeMode::New, "Mon agent")),
            ShellSyntax::PowerShell,
            &hooked(r"C:\data\hooks\n1.json"),
        )
        .unwrap();
        assert_eq!(
            cmd.as_deref(),
            Some(
                r"claude --settings 'C:\data\hooks\n1.json' --session-id 0b9c4b5e-6f1a-4c39-9d2e-8f6c2d1a7e10 -n 'Mon agent'"
            )
        );
        let resume = agent_command(
            &spec(Agent::Claude, claude(ClaudeMode::Resume, "x")),
            ShellSyntax::Cmd,
            &hooked(r"C:\data\hooks\n1.json"),
        )
        .unwrap();
        assert_eq!(
            resume.as_deref(),
            Some(
                r#"claude --settings "C:\data\hooks\n1.json" --resume 0b9c4b5e-6f1a-4c39-9d2e-8f6c2d1a7e10"#
            )
        );
        let cont = agent_command(
            &spec(Agent::Claude, claude(ClaudeMode::Continue, "x")),
            ShellSyntax::Posix,
            &hooked("C:/hooks/n1.json"),
        )
        .unwrap();
        assert_eq!(
            cont.as_deref(),
            Some("claude --settings 'C:/hooks/n1.json' --continue")
        );
    }

    #[test]
    fn a_curl_config_under_a_name_with_an_apostrophe_stays_one_toml_string() {
        let hooks = AgentHooks {
            codex_notify: Some("http://127.0.0.1:1/hook/codex/n1".into()),
            curl_config: Some(PathBuf::from(r"C:\Users\O'Brien\curl.cfg")),
            ..Default::default()
        };
        let cmd = agent_command(&spec(Agent::Codex, None), ShellSyntax::Cmd, &hooks)
            .unwrap()
            .unwrap();
        assert!(
            cmd.contains(r"'-K','''C:\Users\O'Brien\curl.cfg''','-X'"),
            "{cmd}"
        );
    }

    #[test]
    fn codex_gets_no_hook_rather_than_a_wrong_config_path_under_cmd() {
        let hooks = AgentHooks {
            codex_notify: Some("http://127.0.0.1:1/hook/codex/n1".into()),
            curl_config: Some(PathBuf::from(r"C:\Users\100%Jean\curl.cfg")),
            ..Default::default()
        };
        let under = |syntax| {
            agent_command(&spec(Agent::Codex, None), syntax, &hooks)
                .unwrap()
                .unwrap()
        };
        assert_eq!(under(ShellSyntax::Cmd), "codex");
        // PowerShell and POSIX shells keep the path as it is.
        assert!(under(ShellSyntax::PowerShell).contains(r"100%Jean"));
    }

    #[test]
    fn codex_carries_its_delete_check_as_one_argument_in_every_shell() {
        let command = crate::agents::codex_guard::hook_command(4242, "n1", "abc123");
        let guard = crate::agents::codex_guard::launch_args(&command).unwrap();
        let hooks = AgentHooks {
            codex_guard: guard.clone(),
            ..Default::default()
        };
        for syntax in [
            ShellSyntax::PowerShell,
            ShellSyntax::Cmd,
            ShellSyntax::Posix,
        ] {
            let line = agent_command(&spec(Agent::Codex, None), syntax, &hooks)
                .unwrap()
                .unwrap();
            assert!(
                line.contains(&format!(" -c {}", quote(syntax, &guard[1]))),
                "{line}"
            );
            assert!(
                line.ends_with(&format!(" -c {}", quote(syntax, "features.hooks=true"))),
                "{line}"
            );
        }
        // PowerShell: one literal argument, its single quotes doubled.
        let line = agent_command(&spec(Agent::Codex, None), ShellSyntax::PowerShell, &hooks)
            .unwrap()
            .unwrap();
        assert!(
            line.contains("-c 'hooks={PreToolUse=[{matcher=''.*''"),
            "{line}"
        );
        // Off, the line is today's.
        let off = agent_command(
            &spec(Agent::Codex, None),
            ShellSyntax::PowerShell,
            &AgentHooks::default(),
        )
        .unwrap()
        .unwrap();
        assert_eq!(off, "codex");
    }

    #[test]
    fn codex_notifies_the_end_of_its_turns() {
        let curl = if cfg!(windows) { "curl.exe" } else { "curl" };
        let hooks = AgentHooks {
            codex_notify: Some("http://127.0.0.1:4242/hook/codex/n1".into()),
            curl_config: Some(PathBuf::from(r"C:\Users\Jean Dupont\hooks\curl.cfg")),
            ..Default::default()
        };
        let cmd = agent_command(&spec(Agent::Codex, None), ShellSyntax::Cmd, &hooks).unwrap();
        assert_eq!(
            cmd.unwrap(),
            format!(
                r#"codex -c "notify=['{curl}','-s','-K','C:\Users\Jean Dupont\hooks\curl.cfg','-X','POST','http://127.0.0.1:4242/hook/codex/n1','-d']""#
            )
        );
        let plain = agent_command(
            &spec(Agent::Codex, None),
            ShellSyntax::Cmd,
            &AgentHooks::default(),
        )
        .unwrap();
        assert_eq!(plain.as_deref(), Some("codex"));
    }

    #[test]
    fn a_profile_s_folder_becomes_this_terminal_s_claude_config_dir_only() {
        let folder = tempfile::tempdir().unwrap();
        let launch = |dir: Option<String>| {
            let mut launch = claude(ClaudeMode::New, "");
            launch.as_mut().unwrap().config_dir = dir;
            spec(Agent::Claude, launch)
        };
        let plan = |s: &SpawnSpec| build_plan("n", s, &nothing_on_path, &AgentHooks::default());
        let with = plan(&launch(Some(folder.path().to_string_lossy().into_owned()))).unwrap();
        assert!(
            with.env
                .iter()
                .any(|(k, v)| k == "CLAUDE_CONFIG_DIR" && v == &folder.path().to_string_lossy())
        );
        let without = plan(&launch(None)).unwrap();
        assert!(without.env.iter().all(|(k, _)| k != "CLAUDE_CONFIG_DIR"));
        // An invalid folder refuses the start rather than falling back to another account.
        assert!(plan(&launch(Some("relative/dir".into()))).is_err());
        assert!(plan(&launch(Some("C:/a/../b".into()))).is_err());
    }

    #[test]
    fn terminals_do_not_inherit_claude_code_session_markers() {
        let plan = build_plan(
            "node-1",
            &spec(Agent::Shell, None),
            &nothing_on_path,
            &AgentHooks::default(),
        )
        .unwrap();
        for marker in INHERITED_MARKERS {
            assert!(plan.env_remove.iter().any(|key| key == marker), "{marker}");
        }
    }

    #[test]
    fn inside_claude_code_its_session_variables_stay_behind() {
        let outside = removed_env(false);
        assert_eq!(outside.len(), INHERITED_MARKERS.len());
        assert!(!outside.contains(&"GIT_EDITOR".to_string()));
        let inside = removed_env(true);
        for key in INHERITED_MARKERS.iter().chain(CLAUDE_SESSION_EXTRAS.iter()) {
            assert!(inside.contains(&key.to_string()), "{key}");
        }
        for key in [
            "CLAUDE_CODE_SSE_PORT",
            "CLAUDE_CODE_SESSION_ATTENDED",
            "CLAUDE_CODE_EXECPATH",
            "CLAUDE_PID",
            "CLAUDE_EFFORT",
            "AI_AGENT",
            "GIT_EDITOR",
            "NoDefaultCurrentDirectoryInExePath",
        ] {
            assert!(inside.contains(&key.to_string()), "{key}");
        }
    }

    #[test]
    fn plan_rejects_missing_working_directory() {
        let mut s = spec(Agent::Shell, None);
        s.cwd = "Z:/definitely/not/here".into();
        assert_eq!(
            build_plan("n", &s, &nothing_on_path, &AgentHooks::default())
                .unwrap_err()
                .kind(),
            "notFound"
        );
        let english =
            { build_plan("n", &s, &nothing_on_path, &AgentHooks::default()).unwrap_err() };
        assert_eq!(
            english.to_string(),
            "folder not found: Z:/definitely/not/here"
        );
    }

    #[test]
    fn pwsh_must_be_on_path() {
        assert_eq!(
            resolve_shell(ShellKind::Pwsh, &nothing_on_path)
                .unwrap_err()
                .kind(),
            "notFound"
        );
        let found = resolve_shell(ShellKind::Pwsh, &|_| {
            Some(PathBuf::from("C:/pwsh/pwsh.exe"))
        })
        .unwrap();
        assert_eq!(found.syntax, ShellSyntax::PowerShell);
        assert_eq!(found.args, vec!["-NoLogo".to_string()]);
    }

    #[test]
    fn wsl_must_be_on_path_and_opens_a_posix_shell() {
        assert_eq!(
            resolve_shell(ShellKind::Wsl, &nothing_on_path)
                .unwrap_err()
                .kind(),
            "notFound"
        );
        let found = resolve_shell(ShellKind::Wsl, &|name: &str| {
            (name == "wsl").then(|| PathBuf::from("C:/Windows/System32/wsl.exe"))
        })
        .unwrap();
        assert_eq!(found.program, PathBuf::from("C:/Windows/System32/wsl.exe"));
        assert_eq!(found.syntax, ShellSyntax::Posix);
        assert!(found.args.is_empty());
    }

    #[test]
    fn only_a_shell_or_a_custom_command_starts_in_wsl() {
        let spec = |agent| SpawnSpec {
            cwd: "C:/code".into(),
            shell: ShellKind::Wsl,
            agent,
            command: String::new(),
            claude: None,
            codex: None,
            ollama: None,
            launch: None,
        };
        assert_eq!(launch_shell(&spec(Agent::Shell)), ShellKind::Wsl);
        assert_eq!(launch_shell(&spec(Agent::Custom)), ShellKind::Wsl);
        for agent in [Agent::Claude, Agent::Codex, Agent::Aider, Agent::Ollama] {
            assert_eq!(launch_shell(&spec(agent)), ShellKind::Default, "{agent:?}");
        }
        let git_bash = SpawnSpec {
            shell: ShellKind::GitBash,
            ..spec(Agent::Claude)
        };
        assert_eq!(launch_shell(&git_bash), ShellKind::GitBash);
    }

    #[test]
    fn the_plan_opens_wsl_for_a_shell_and_the_default_shell_for_an_agent() {
        let wsl = PathBuf::from("C:/Windows/System32/wsl.exe");
        let locate = |name: &str| (name == "wsl").then(|| wsl.clone());
        let in_wsl = |agent, claude| SpawnSpec {
            shell: ShellKind::Wsl,
            ..spec(agent, claude)
        };
        let shell = build_plan(
            "n",
            &in_wsl(Agent::Shell, None),
            &locate,
            &AgentHooks::default(),
        )
        .unwrap();
        assert_eq!(shell.program, wsl);
        assert_eq!(shell.initial_input, None);
        let agent = build_plan(
            "n",
            &in_wsl(Agent::Claude, claude(ClaudeMode::New, "")),
            &locate,
            &AgentHooks::default(),
        )
        .unwrap();
        assert_ne!(agent.program, wsl);
        assert!(agent.initial_input.unwrap().starts_with("claude "));
    }

    #[test]
    fn docker_desktop_distributions_are_no_shell() {
        assert!(shell_distro("Ubuntu"));
        assert!(shell_distro("Debian"));
        assert!(!shell_distro("docker-desktop"));
        assert!(!shell_distro("docker-desktop-data"));
    }

    #[test]
    fn finds_git_bash_from_either_git_location() {
        let root = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(root.path().join("bin")).unwrap();
        std::fs::write(root.path().join("bin").join("bash.exe"), b"").unwrap();
        let expected = Some(root.path().join("bin").join("bash.exe"));
        assert_eq!(
            find_git_bash(&root.path().join("cmd").join("git.exe")),
            expected
        );
        assert_eq!(
            find_git_bash(&root.path().join("mingw64").join("bin").join("git.exe")),
            expected
        );
        assert_eq!(find_git_bash(Path::new("C:/nowhere/git.exe")), None);
    }

    #[test]
    fn deserializes_spawn_spec_from_frontend_json() {
        let json = serde_json::json!({
            "cwd": "C:/code", "shell": "gitbash", "preset": "claude", "command": "",
            "claude": { "mode": "resume", "sessionId": SESSION, "title": "t" }
        });
        let s: SpawnSpec = serde_json::from_value(json).unwrap();
        assert_eq!(s.shell, ShellKind::GitBash);
        assert_eq!(s.claude.unwrap().mode, ClaudeMode::Resume);
    }

    #[test]
    fn starts_remote_control_last_under_the_agent_s_name() {
        let with_remote = |mode, title: &str, name: &str| {
            let mut launch = claude(mode, title);
            launch.as_mut().unwrap().remote_control = Some(name.into());
            agent_command(
                &spec(Agent::Claude, launch),
                ShellSyntax::PowerShell,
                &AgentHooks::default(),
            )
            .unwrap()
            .unwrap()
        };
        assert_eq!(
            with_remote(ClaudeMode::New, "Mon agent", "Batman"),
            format!("claude --session-id {SESSION} -n 'Mon agent' --remote-control 'Batman'")
        );
        assert_eq!(
            with_remote(ClaudeMode::Resume, "", "Batman"),
            format!("claude --resume {SESSION} --remote-control 'Batman'")
        );
        // Without a name, the flag ends the line: it takes no argument of the command for one.
        assert_eq!(
            with_remote(ClaudeMode::Continue, "", " \"\n"),
            "claude --continue --remote-control"
        );
    }

    #[test]
    fn starts_claude_on_the_model_the_router_chose() {
        let with_model = |mode, model: &str| {
            let mut launch = claude(mode, "");
            launch.as_mut().unwrap().model = Some(model.into());
            agent_command(
                &spec(Agent::Claude, launch),
                ShellSyntax::PowerShell,
                &AgentHooks::default(),
            )
        };
        assert_eq!(
            with_model(ClaudeMode::New, "claude-haiku-5-5")
                .unwrap()
                .unwrap(),
            format!("claude --model 'claude-haiku-5-5' --session-id {SESSION}")
        );
        assert_eq!(
            with_model(ClaudeMode::Continue, "sonnet[1m]")
                .unwrap()
                .unwrap(),
            "claude --model 'sonnet[1m]' --continue"
        );
        // Typed into a shell: anything but a model's name is refused.
        assert_eq!(
            with_model(ClaudeMode::New, "opus; rm -rf /")
                .unwrap_err()
                .kind(),
            "invalidInput"
        );
        // Nor a name that would read as a flag, nor an endless one.
        for bad in ["--dangerous", "-x", ".hidden", &"a".repeat(129)] {
            assert_eq!(
                with_model(ClaudeMode::New, bad).unwrap_err().kind(),
                "invalidInput",
                "{bad}"
            );
        }
    }

    #[test]
    fn starts_claude_at_the_effort_the_panel_chose_after_its_model() {
        let with_effort = |mode, effort: serde_json::Value| {
            let mut launch = claude(mode, "");
            let launch_mut = launch.as_mut().unwrap();
            launch_mut.model = Some("opus".into());
            launch_mut.effort = serde_json::from_value(effort).unwrap();
            agent_command(
                &spec(Agent::Claude, launch),
                ShellSyntax::PowerShell,
                &AgentHooks::default(),
            )
            .unwrap()
            .unwrap()
        };
        assert_eq!(
            with_effort(ClaudeMode::New, serde_json::json!("xhigh")),
            format!("claude --model 'opus' --effort xhigh --session-id {SESSION}")
        );
        // `max`, which the settings' `effortLevel` cannot hold, goes on the command line too.
        assert_eq!(
            with_effort(ClaudeMode::Resume, serde_json::json!("max")),
            format!("claude --model 'opus' --effort max --resume {SESSION}")
        );
        // None given: Claude's own level, no flag.
        assert_eq!(
            with_effort(ClaudeMode::Continue, serde_json::json!(null)),
            "claude --model 'opus' --continue"
        );
        // Codex's `ultra` is a level of the list, but `claude --effort` refuses it: no flag, so Claude starts.
        assert_eq!(
            with_effort(ClaudeMode::Continue, serde_json::json!("ultra")),
            "claude --model 'opus' --continue"
        );
        // Anything but one of Claude's levels is refused before a shell sees it.
        let parsed: Result<ClaudeLaunch, _> = serde_json::from_value(serde_json::json!({
            "mode": "new", "sessionId": SESSION, "title": "", "effort": "max; rm -rf /"
        }));
        assert!(parsed.is_err());
    }

    #[test]
    fn quotes_the_model_for_cmd_and_git_bash_too() {
        let with = |syntax, model: &str| {
            let mut launch = claude(ClaudeMode::Continue, "");
            launch.as_mut().unwrap().model = Some(model.into());
            agent_command(&spec(Agent::Claude, launch), syntax, &AgentHooks::default())
                .unwrap()
                .unwrap()
        };
        assert_eq!(
            with(ShellSyntax::Cmd, "claude-haiku-5-5"),
            "claude --model \"claude-haiku-5-5\" --continue"
        );
        assert_eq!(
            with(ShellSyntax::Posix, "sonnet[1m]"),
            "claude --model 'sonnet[1m]' --continue"
        );
    }

    #[test]
    fn quotes_paths_with_spaces_and_apostrophes_for_cmd_and_git_bash() {
        let hooks = AgentHooks {
            claude_settings: Some(PathBuf::from("C:/Users/Jean d'Arc/My Data/n1.json")),
            ..AgentHooks::default()
        };
        let with = |syntax| {
            agent_command(
                &spec(Agent::Claude, claude(ClaudeMode::Continue, "")),
                syntax,
                &hooks,
            )
            .unwrap()
            .unwrap()
        };
        assert_eq!(
            with(ShellSyntax::Cmd),
            "claude --settings \"C:/Users/Jean d'Arc/My Data/n1.json\" --continue"
        );
        assert_eq!(
            with(ShellSyntax::Posix),
            "claude --settings 'C:/Users/Jean d'\\''Arc/My Data/n1.json' --continue"
        );
        assert_eq!(
            with(ShellSyntax::PowerShell),
            "claude --settings 'C:/Users/Jean d''Arc/My Data/n1.json' --continue"
        );
    }

    #[test]
    fn reads_remote_control_of_a_claude_session_off_by_default() {
        let launch =
            |claude: serde_json::Value| -> ClaudeLaunch { serde_json::from_value(claude).unwrap() };
        assert_eq!(
            launch(serde_json::json!({ "mode": "new", "sessionId": SESSION, "title": "t", "remoteControl": "Batman" }))
                .remote_control
                .as_deref(),
            Some("Batman")
        );
        assert_eq!(
            launch(serde_json::json!({ "mode": "new", "sessionId": SESSION, "title": "t" }))
                .remote_control,
            None
        );
    }

    #[test]
    fn reads_the_role_of_a_claude_session_an_agent_by_default() {
        let spec = |claude: serde_json::Value| -> SpawnSpec {
            serde_json::from_value(serde_json::json!({
                "cwd": "C:/code", "shell": "cmd", "agent": "claude", "command": "", "claude": claude
            }))
            .unwrap()
        };
        // The wire value is still "orchestrator": the interface sends it, saved
        // data and older builds keep it.
        let fleet = spec(
            serde_json::json!({ "mode": "new", "sessionId": SESSION, "title": "t", "role": "orchestrator" }),
        );
        assert_eq!(fleet.claude.unwrap().role, Role::Fleet);
        let older = spec(serde_json::json!({ "mode": "new", "sessionId": SESSION, "title": "t" }));
        assert_eq!(older.claude.unwrap().role, Role::Agent);
        // A mission's Manager goes by "manager", for Claude and Codex alike.
        let manager = spec(
            serde_json::json!({ "mode": "new", "sessionId": SESSION, "title": "t", "role": "manager" }),
        );
        assert_eq!(manager.claude.unwrap().role, Role::Manager);
        let codex: SpawnSpec = serde_json::from_value(serde_json::json!({
            "cwd": "C:/code", "shell": "cmd", "agent": "codex", "command": "",
            "codex": { "role": "manager" }
        }))
        .unwrap();
        assert_eq!(codex.role(), Role::Manager);
        // Its name only: "Manager" or "fleet" read as nothing known.
        for unknown in ["Manager", "fleet"] {
            assert!(
                serde_json::from_value::<Role>(serde_json::json!(unknown)).is_err(),
                "{unknown}"
            );
        }
    }

    #[test]
    fn a_manager_rides_the_fleet_s_rails_but_never_reads_linear() {
        assert!(!Role::Agent.reads_only());
        assert!(Role::Fleet.reads_only());
        assert!(Role::Manager.reads_only());
        // Linear's tickets are planned by the fleet: its server is the fleet's alone.
        assert!(Role::Fleet.reads_linear());
        assert!(!Role::Manager.reads_linear());
        assert!(!Role::Agent.reads_linear());
    }

    /// A Claude launch of `role` that carries an agent preset.
    fn launch_with_preset(role: Role) -> ClaudeLaunch {
        ClaudeLaunch {
            role,
            preset: Some(crate::agents::presets::PresetLaunch {
                id: "p-1".into(),
                ..Default::default()
            }),
            ..claude(ClaudeMode::New, "t").unwrap()
        }
    }

    #[test]
    fn a_preset_applies_to_an_agent_alone_never_to_a_fleet_or_a_manager() {
        assert_eq!(
            launch_with_preset(Role::Agent)
                .applied_preset()
                .map(|preset| preset.id.as_str()),
            Some("p-1")
        );
        assert!(launch_with_preset(Role::Fleet).applied_preset().is_none());
        assert!(launch_with_preset(Role::Manager).applied_preset().is_none());
        // An agent without one has none to apply.
        assert!(
            claude(ClaudeMode::New, "t")
                .unwrap()
                .applied_preset()
                .is_none()
        );
    }

    #[test]
    fn a_claude_agent_with_a_preset_starts_restricted_a_fleet_with_one_does_not() {
        let with = |role| spec(Agent::Claude, Some(launch_with_preset(role)));
        assert!(with(Role::Agent).restricted());
        assert!(!with(Role::Fleet).restricted());
        assert!(!with(Role::Manager).restricted());
        // Neither a preset nor a pick: it starts with everything.
        assert!(!spec(Agent::Claude, claude(ClaudeMode::New, "t")).restricted());
        // The preset is Claude's: another agent's spec never carries it.
        assert!(!spec(Agent::Codex, Some(launch_with_preset(Role::Agent))).restricted());
    }

    #[test]
    fn a_manager_reads_only_its_own_mcp_config_and_never_waits_at_night() {
        let manager = |permission| {
            with_permission(permission).map(|launch| ClaudeLaunch {
                role: Role::Manager,
                ..launch
            })
        };
        let line = agent_command(
            &spec(Agent::Claude, manager(None)),
            ShellSyntax::Cmd,
            &tooled(),
        )
        .unwrap()
        .unwrap();
        assert!(
            line.contains(r#"--mcp-config "C:\data\mcp\n1.json" --strict-mcp-config"#),
            "{line}"
        );
        assert!(!line.contains("--permission-mode"), "{line}");
        for permission in [Permission::Ask, Permission::Edits, Permission::Work] {
            let command = claude_command(
                manager(Some(permission)).as_ref(),
                ShellSyntax::PowerShell,
                &AgentHooks::default(),
            )
            .unwrap();
            assert!(
                command.contains(" --permission-mode dontAsk"),
                "{permission:?}"
            );
        }
    }

    #[test]
    fn a_codex_manager_launches_read_only_with_its_profile_and_the_push_block() {
        let manager = |permission| CodexLaunch {
            role: Role::Manager,
            permission,
            ..Default::default()
        };
        for permission in [
            None,
            Some(Permission::Ask),
            Some(Permission::Edits),
            Some(Permission::Work),
        ] {
            assert_eq!(
                codex_line(manager(permission), &codex_tooled()),
                "codex -p dummyplane-n1 -s read-only -a never"
            );
        }
        // Without its profile it would be a plain Codex in the user's folder: refused, by its name.
        let missing = agent_command(
            &codex_spec(manager(None)),
            ShellSyntax::PowerShell,
            &AgentHooks::default(),
        )
        .unwrap_err();
        assert!(
            missing.to_string().contains("Manager's Codex profile"),
            "{missing}"
        );
        let day = build_plan(
            "n1",
            &codex_spec(manager(None)),
            &nothing_on_path,
            &codex_tooled(),
        )
        .unwrap();
        assert!(day.env.iter().any(|(key, _)| key == "GIT_CONFIG_KEY_0"));
    }

    #[test]
    fn each_agent_types_its_own_command() {
        let agents = [
            (Agent::Codex, "codex"),
            (Agent::Gemini, "gemini"),
            (Agent::Qwen, "qwen"),
            (Agent::Cursor, "cursor-agent"),
            (Agent::Opencode, "opencode"),
            (Agent::Aider, "aider"),
        ];
        for (agent, command) in agents {
            assert_eq!(
                agent_command(
                    &spec(agent, None),
                    ShellSyntax::PowerShell,
                    &AgentHooks::default()
                )
                .unwrap()
                .as_deref(),
                Some(command)
            );
        }
    }

    #[test]
    fn ollama_runs_a_model_in_chat_or_through_aider() {
        let mut s = spec(Agent::Ollama, None);
        s.ollama = Some(OllamaLaunch {
            model: "qwen2.5-coder:7b".into(),
            mode: OllamaMode::Chat,
        });
        assert_eq!(
            agent_command(&s, ShellSyntax::PowerShell, &AgentHooks::default())
                .unwrap()
                .as_deref(),
            Some("ollama run 'qwen2.5-coder:7b'")
        );
        s.ollama = Some(OllamaLaunch {
            model: "qwen2.5-coder:7b".into(),
            mode: OllamaMode::Code,
        });
        assert_eq!(
            agent_command(&s, ShellSyntax::Cmd, &AgentHooks::default())
                .unwrap()
                .as_deref(),
            Some("aider --model \"ollama_chat/qwen2.5-coder:7b\"")
        );
    }

    #[test]
    fn rejects_a_missing_or_unsafe_ollama_model() {
        let mut s = spec(Agent::Ollama, None);
        assert_eq!(
            agent_command(&s, ShellSyntax::Cmd, &AgentHooks::default())
                .unwrap_err()
                .kind(),
            "invalidInput"
        );
        s.ollama = Some(OllamaLaunch {
            model: "llama3 & del *".into(),
            mode: OllamaMode::Chat,
        });
        assert_eq!(
            agent_command(&s, ShellSyntax::Cmd, &AgentHooks::default())
                .unwrap_err()
                .kind(),
            "invalidInput"
        );
    }

    #[test]
    fn deserializes_the_agent_and_its_ollama_options() {
        let json = serde_json::json!({
            "cwd": "C:/code", "shell": "cmd", "agent": "ollama", "command": "",
            "ollama": { "model": "llama3", "mode": "code" }
        });
        let s: SpawnSpec = serde_json::from_value(json).unwrap();
        assert_eq!(s.agent, Agent::Ollama);
        assert_eq!(s.ollama.unwrap().mode, OllamaMode::Code);
    }

    #[test]
    fn locates_a_binary_in_a_given_path() {
        let dir = tempfile::tempdir().unwrap();
        let name = if cfg!(windows) {
            "fake-agent.exe"
        } else {
            "fake-agent"
        };
        let file = dir.path().join(name);
        std::fs::write(&file, "").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        let path = std::env::join_paths([std::path::Path::new("nowhere"), dir.path()]).unwrap();
        assert_eq!(locate_in("fake-agent", &path), Some(file));
        assert_eq!(locate_in("other-agent", &path), None);
    }

    fn with_permission(permission: Option<Permission>) -> Option<ClaudeLaunch> {
        claude(ClaudeMode::New, "Mon agent").map(|launch| ClaudeLaunch {
            permission,
            ..launch
        })
    }

    fn command_with(permission: Option<Permission>) -> String {
        claude_command(
            with_permission(permission).as_ref(),
            ShellSyntax::PowerShell,
            &AgentHooks::default(),
        )
        .unwrap()
    }

    #[test]
    fn a_missions_choice_is_passed_at_launch() {
        assert!(!command_with(None).contains("--permission-mode"));
        assert!(!command_with(Some(Permission::Ask)).contains("--permission-mode"));
        assert!(command_with(Some(Permission::Edits)).contains(" --permission-mode acceptEdits"));
        assert!(command_with(Some(Permission::Work)).contains(" --permission-mode dontAsk"));
    }

    #[test]
    fn a_claude_under_a_chat_asks_whatever_mode_the_users_settings_start_in() {
        let flags = |permission| {
            let launch = with_permission(permission).map(|launch| ClaudeLaunch {
                under_chat: true,
                ..launch
            });
            claude_command(
                launch.as_ref(),
                ShellSyntax::PowerShell,
                &AgentHooks::default(),
            )
            .unwrap()
        };
        assert!(flags(Some(Permission::Ask)).contains(" --permission-mode default"));
        assert!(flags(Some(Permission::Edits)).contains(" --permission-mode acceptEdits"));
        // None writes a flag too: the user's own mode may be bypass.
        assert!(flags(None).contains(" --permission-mode default"));
    }

    /// A chat in terminal view (`src/engine/continueAsTerminal.ts`): each of its four modes as Claude's own, one flag,
    /// never `dontAsk` (work), never none, never bypass.
    #[test]
    fn a_chat_in_terminal_view_runs_in_its_own_mode_and_never_in_full_access() {
        let flags = |permission| {
            let launch = with_permission(Some(permission)).map(|launch| ClaudeLaunch {
                under_chat: true,
                ..launch
            });
            claude_command(
                launch.as_ref(),
                ShellSyntax::PowerShell,
                &AgentHooks::default(),
            )
            .unwrap()
        };
        for (permission, mode) in [
            (Permission::Ask, "default"),
            (Permission::Edits, "acceptEdits"),
            (Permission::Plan, "plan"),
            (Permission::Auto, "auto"),
        ] {
            let command = flags(permission);
            assert!(
                command.contains(&format!(" --permission-mode {mode} "))
                    || command.ends_with(&format!(" --permission-mode {mode}")),
                "{command}"
            );
            assert_eq!(command.matches("--permission-mode").count(), 1, "{command}");
            assert!(
                !command.contains("dontAsk") && !command.contains("bypass"),
                "{command}"
            );
        }
    }

    #[test]
    fn auto_out_of_a_chat_is_claudes_default_and_plan_is_plan() {
        assert!(command_with(Some(Permission::Auto)).contains(" --permission-mode default"));
        assert!(!command_with(Some(Permission::Auto)).contains("--permission-mode auto"));
        assert!(command_with(Some(Permission::Plan)).contains(" --permission-mode plan"));
    }

    #[test]
    fn the_decider_is_refused_what_it_would_ask_whatever_mode_the_users_settings_start_in() {
        for permission in [None, Some(Permission::Ask), Some(Permission::Work)] {
            let launch = with_permission(permission).map(|launch| ClaudeLaunch {
                decider: true,
                ..launch
            });
            let command = claude_command(
                launch.as_ref(),
                ShellSyntax::PowerShell,
                &AgentHooks::default(),
            )
            .unwrap();
            assert!(command.contains(" --permission-mode dontAsk"), "{command}");
            assert_eq!(command.matches("--permission-mode").count(), 1, "{command}");
        }
    }

    #[test]
    fn a_fleet_at_night_never_waits_for_a_yes_whatever_its_team_may_do() {
        for permission in [Permission::Ask, Permission::Edits, Permission::Work] {
            let launch = with_permission(Some(permission)).map(|launch| ClaudeLaunch {
                role: Role::Fleet,
                ..launch
            });
            let command = claude_command(
                launch.as_ref(),
                ShellSyntax::PowerShell,
                &AgentHooks::default(),
            )
            .unwrap();
            assert!(
                command.contains(" --permission-mode dontAsk"),
                "{permission:?}"
            );
        }
        let day = with_permission(None).map(|launch| ClaudeLaunch {
            role: Role::Fleet,
            ..launch
        });
        let command = claude_command(
            day.as_ref(),
            ShellSyntax::PowerShell,
            &AgentHooks::default(),
        )
        .unwrap();
        assert!(!command.contains("--permission-mode"));
    }

    #[test]
    fn no_choice_ever_bypasses_permissions() {
        for permission in [
            None,
            Some(Permission::Ask),
            Some(Permission::Edits),
            Some(Permission::Work),
        ] {
            assert!(!command_with(permission).contains("bypass"));
            assert!(!command_with(permission).contains("dangerously"));
        }
    }

    fn git(dir: &Path, args: &[&str], env: &[(&str, &str)]) -> std::process::Output {
        let mut command = std::process::Command::new("git");
        command.arg("-C").arg(dir).args(args);
        for (key, value) in env {
            command.env(key, value);
        }
        command.output().unwrap()
    }

    #[test]
    fn no_push_env_stops_a_push_in_git_itself() {
        let dir = tempfile::tempdir().unwrap();
        let remote = dir.path().join("remote.git");
        let work = dir.path().join("work");
        std::fs::create_dir(&work).unwrap();
        assert!(
            git(dir.path(), &["init", "--bare", "remote.git"], &[])
                .status
                .success()
        );
        assert!(git(&work, &["init"], &[]).status.success());
        let identity = [
            "-c",
            "user.name=t",
            "-c",
            "user.email=t@t",
            "commit",
            "--allow-empty",
            "-m",
            "a",
        ];
        assert!(git(&work, &identity, &[]).status.success());
        let url = remote.to_string_lossy().replace('\\', "/");
        assert!(
            git(&work, &["remote", "add", "origin", &url], &[])
                .status
                .success()
        );
        // By the remote's name, by its URL, and through -C, which the settings' rule cannot see.
        assert!(
            !git(
                &work,
                &["push", "origin", "HEAD:refs/heads/a"],
                &NO_PUSH_ENV
            )
            .status
            .success()
        );
        assert!(
            !git(&work, &["push", &url, "HEAD:refs/heads/b"], &NO_PUSH_ENV)
                .status
                .success()
        );
        // The agent's other work goes on, and the barrier is only in this environment.
        assert!(
            git(&work, &["fetch", "origin"], &NO_PUSH_ENV)
                .status
                .success()
        );
        assert!(
            git(&work, &["push", "origin", "HEAD:refs/heads/c"], &[])
                .status
                .success()
        );
    }

    #[test]
    fn a_mission_agent_starts_with_the_barrier_and_others_without() {
        let plan_of = |permission| {
            let dir = std::env::temp_dir();
            let spec = SpawnSpec {
                cwd: dir.to_string_lossy().into_owned(),
                shell: ShellKind::Cmd,
                agent: Agent::Claude,
                command: String::new(),
                claude: with_permission(permission),
                codex: None,
                ollama: None,
                launch: None,
            };
            build_plan(
                "n1",
                &spec,
                &|name: &str| Some(PathBuf::from(name)),
                &AgentHooks::default(),
            )
            .unwrap()
        };
        let has = |plan: &SpawnPlan| plan.env.iter().any(|(key, _)| key == "GIT_CONFIG_KEY_0");
        assert!(has(&plan_of(Some(Permission::Ask))));
        assert!(has(&plan_of(Some(Permission::Work))));
        assert!(!has(&plan_of(None)));
    }

    // A program and data under a name with a space, an apostrophe and an ampersand.
    const REAL: &str = r"C:\Users\Jean d'Arc & co\.local\bin\claude.exe";

    fn real_on_path(name: &str) -> Option<PathBuf> {
        (name == "claude").then(|| PathBuf::from(REAL))
    }

    fn data_hooks() -> AgentHooks {
        AgentHooks {
            claude_settings: Some(PathBuf::from(
                r"C:\Users\Jean d'Arc & co\data\hooks\n1.json",
            )),
            mcp_config: Some(PathBuf::from(r"C:\Users\Jean d'Arc & co\data\mcp\n1.json")),
            system_prompt: Some(PathBuf::from(r"C:\Users\Jean d'Arc & co\data\mcp\n1.md")),
            ..Default::default()
        }
    }

    fn shell_of(syntax: ShellSyntax) -> ShellProgram {
        let (program, args) = match syntax {
            ShellSyntax::PowerShell => ("powershell.exe", vec!["-NoLogo".to_string()]),
            ShellSyntax::Cmd => ("cmd.exe", vec![]),
            ShellSyntax::Posix => (
                // Off Windows, only the last component of a path names the shell.
                if cfg!(windows) {
                    r"C:\Program Files\Git\bin\bash.exe"
                } else {
                    "/bin/bash"
                },
                vec!["--login".to_string(), "-i".to_string()],
            ),
        };
        ShellProgram {
            program: PathBuf::from(program),
            args,
            syntax,
        }
    }

    fn manual(
        syntax: ShellSyntax,
        launch: Option<ClaudeLaunch>,
        hooks: &AgentHooks,
    ) -> ManualClaude {
        manual_claude(
            &spec(Agent::Claude, launch),
            &shell_of(syntax),
            hooks,
            &real_on_path,
        )
        .unwrap()
        .expect("a wrapper")
    }

    /// The text that defines the wrapper, whatever the shell carries it in.
    fn wrapper_text(manual: &ManualClaude) -> String {
        manual
            .args
            .iter()
            .cloned()
            .chain(manual.env.iter().map(|(_, value)| value.clone()))
            .collect::<Vec<_>>()
            .join("\n")
    }

    #[test]
    fn powershell_defines_claude_after_the_profile_and_cleans_its_history() {
        let m = manual(
            ShellSyntax::PowerShell,
            claude(ClaudeMode::New, "Mon agent"),
            &data_hooks(),
        );
        let node = r"& 'C:\Users\Jean d''Arc & co\.local\bin\claude.exe' --mcp-config 'C:\Users\Jean d''Arc & co\data\mcp\n1.json' --append-system-prompt-file 'C:\Users\Jean d''Arc & co\data\mcp\n1.md' --settings 'C:\Users\Jean d''Arc & co\data\hooks\n1.json'";
        assert_eq!(
            m.args,
            vec![
                "-NoExit".to_string(),
                "-Command".to_string(),
                format!(
                    "Remove-Item -ErrorAction Ignore Alias:claude; function global:claude {{ if ($MyInvocation.ExpectingInput) {{ $input | {node} @args }} else {{ {node} @args }} }}; $global:__dummyPlanePrompt = $function:prompt; function global:prompt {{ $p = $global:__dummyPlanePrompt; Remove-Variable -Scope Global __dummyPlanePrompt; Set-Item function:global:prompt $p; Clear-History -Id 1 -ErrorAction Ignore; & $p }}"
                ),
            ]
        );
        assert!(m.env.is_empty());
        // No double quote: the PTY's command line would escape it as `\"`.
        assert!(!m.args.iter().any(|arg| arg.contains('"')), "{:?}", m.args);
        // dummyPlane's own line calls the program itself, never the wrapper.
        assert_eq!(
            m.launch,
            format!(
                r"& 'C:\Users\Jean d''Arc & co\.local\bin\claude.exe' --settings 'C:\Users\Jean d''Arc & co\data\hooks\n1.json' --mcp-config 'C:\Users\Jean d''Arc & co\data\mcp\n1.json' --append-system-prompt-file 'C:\Users\Jean d''Arc & co\data\mcp\n1.md' --session-id {SESSION} -n 'Mon agent'"
            )
        );
    }

    #[test]
    fn cmd_gets_a_doskey_macro_through_a_variable_its_command_removes() {
        let hooks = AgentHooks {
            claude_settings: Some(PathBuf::from(r"C:\data$\hooks\n1.json")),
            ..data_hooks()
        };
        let m = manual(ShellSyntax::Cmd, claude(ClaudeMode::Resume, ""), &hooks);
        assert_eq!(
            m.args,
            vec![
                "/K".to_string(),
                "doskey claude=%DUMMYPLANE_CLAUDE% & set DUMMYPLANE_CLAUDE=".to_string()
            ]
        );
        assert_eq!(
            m.env,
            vec![(
                "DUMMYPLANE_CLAUDE".to_string(),
                r#""C:\Users\Jean d'Arc & co\.local\bin\claude.exe" --mcp-config "C:\Users\Jean d'Arc & co\data\mcp\n1.json" --append-system-prompt-file "C:\Users\Jean d'Arc & co\data\mcp\n1.md" --settings "C:\data$$\hooks\n1.json" $*"#
                    .to_string()
            )]
        );
        assert_eq!(
            m.launch,
            format!(
                r#""C:\Users\Jean d'Arc & co\.local\bin\claude.exe" --settings "C:\data$\hooks\n1.json" --mcp-config "C:\Users\Jean d'Arc & co\data\mcp\n1.json" --append-system-prompt-file "C:\Users\Jean d'Arc & co\data\mcp\n1.md" --resume {SESSION}"#
            )
        );
    }

    #[test]
    fn git_bash_imports_a_function_inert_inside_claude_s_own_tools() {
        let m = manual(
            ShellSyntax::Posix,
            claude(ClaudeMode::New, "/fix login"),
            &data_hooks(),
        );
        assert!(m.args.is_empty(), "{:?}", m.args);
        assert_eq!(
            m.env,
            vec![(
                "BASH_FUNC_claude%%".to_string(),
                r#"() { if [ -n "${CLAUDECODE:-}" ]; then command claude "$@"; return; fi; export -fn claude; 'C:/Users/Jean d'\''Arc & co/.local/bin/claude.exe' --mcp-config 'C:\Users\Jean d'\''Arc & co\data\mcp\n1.json' --append-system-prompt-file 'C:\Users\Jean d'\''Arc & co\data\mcp\n1.md' --settings 'C:\Users\Jean d'\''Arc & co\data\hooks\n1.json' "$@"; }"#
                    .to_string()
            )]
        );
        assert_eq!(
            m.launch,
            format!(
                r"MSYS_NO_PATHCONV=1 'C:/Users/Jean d'\''Arc & co/.local/bin/claude.exe' --settings 'C:\Users\Jean d'\''Arc & co\data\hooks\n1.json' --mcp-config 'C:\Users\Jean d'\''Arc & co\data\mcp\n1.json' --append-system-prompt-file 'C:\Users\Jean d'\''Arc & co\data\mcp\n1.md' --session-id {SESSION} -n '/fix login'"
            )
        );
    }

    #[test]
    fn the_wrapper_leaves_the_conversation_s_flags_to_the_user() {
        let syntaxes = [
            ShellSyntax::PowerShell,
            ShellSyntax::Cmd,
            ShellSyntax::Posix,
        ];
        for syntax in syntaxes {
            for mode in [ClaudeMode::New, ClaudeMode::Resume, ClaudeMode::Continue] {
                let mut launch = claude(mode, "Mon agent");
                launch.as_mut().unwrap().remote_control = Some("Batman".into());
                let m = manual(syntax, launch, &data_hooks());
                let wrapper = wrapper_text(&m);
                for session in [
                    SESSION,
                    "--session-id",
                    "--resume",
                    "--continue",
                    // `-n`'s title: bash's own `[ -n … ]` is no conversation flag.
                    "Mon agent",
                    "--remote-control",
                    "Batman",
                    "MSYS_NO_PATHCONV",
                ] {
                    assert!(
                        !wrapper.contains(session),
                        "{syntax:?} {mode:?}: {session} in {wrapper}"
                    );
                }
                // The launch line keeps them.
                assert!(m.launch.contains("--remote-control"), "{}", m.launch);
            }
        }
    }

    #[test]
    fn a_fleet_keeps_its_tools_role_and_limits_through_the_wrapper() {
        let fleet = claude(ClaudeMode::Resume, "").map(|launch| ClaudeLaunch {
            role: Role::Fleet,
            permission: Some(Permission::Work),
            model: Some("opus".into()),
            effort: Some(Effort::High),
            ..launch
        });
        let tail = [
            (ShellSyntax::PowerShell, " @args"),
            (ShellSyntax::Cmd, " $*"),
            (ShellSyntax::Posix, " \"$@\"; }"),
        ];
        for (syntax, args) in tail {
            let m = manual(syntax, fleet.clone(), &tooled());
            let wrapper = wrapper_text(&m);
            let settings = quote(syntax, r"C:\data\hooks\n1.json").replace('$', "$$");
            let expected = format!(
                "--mcp-config {} --strict-mcp-config --append-system-prompt-file {} --model {} --effort high --permission-mode dontAsk --settings {settings}{args}",
                quote(syntax, r"C:\data\mcp\n1.json"),
                quote(syntax, r"C:\data\mcp\n1.md"),
                quote(syntax, "opus"),
            );
            assert!(wrapper.contains(&expected), "{syntax:?}: {wrapper}");
        }
    }

    #[test]
    fn the_last_flag_before_the_user_s_arguments_takes_one_value() {
        // `--mcp-config` would take `claude "fix this"`'s prompt for one of its files.
        for syntax in [
            ShellSyntax::PowerShell,
            ShellSyntax::Cmd,
            ShellSyntax::Posix,
        ] {
            let wrapper = wrapper_text(&manual(syntax, claude(ClaudeMode::New, ""), &tooled()));
            let settings = format!("--settings {}", quote(syntax, r"C:\data\hooks\n1.json"));
            for end in [" @args", " $*", " \"$@\""] {
                // The last one: bash's first `"$@"` goes to the plain program, inside Claude's tools.
                if let Some(at) = wrapper.rfind(end) {
                    assert!(wrapper[..at].ends_with(&settings), "{syntax:?}: {wrapper}");
                }
            }
        }
        // Tools without the role file never happen; the wrapper would then end on them: none.
        let tools_only = AgentHooks {
            mcp_config: Some(PathBuf::from(r"C:\data\mcp\n1.json")),
            ..Default::default()
        };
        let none = manual_claude(
            &spec(Agent::Claude, claude(ClaudeMode::New, "")),
            &shell_of(ShellSyntax::PowerShell),
            &tools_only,
            &real_on_path,
        )
        .unwrap();
        assert_eq!(none, None);
    }

    #[test]
    fn a_mission_agent_keeps_its_permission_mode_and_its_model_alone_without_a_server() {
        let launch = with_permission(Some(Permission::Edits)).map(|launch| ClaudeLaunch {
            model: Some("sonnet".into()),
            ..launch
        });
        let m = manual(ShellSyntax::PowerShell, launch, &AgentHooks::default());
        assert!(
            wrapper_text(&m).contains(&format!(
                "& '{}' --model 'sonnet' --permission-mode acceptEdits @args",
                REAL.replace('\'', "''")
            )),
            "{}",
            wrapper_text(&m)
        );
        // Nothing of the node's to keep: no wrapper, and the line of before.
        let plain = manual_claude(
            &spec(Agent::Claude, claude(ClaudeMode::New, "")),
            &shell_of(ShellSyntax::PowerShell),
            &AgentHooks::default(),
            &real_on_path,
        )
        .unwrap();
        assert_eq!(plain, None);
    }

    #[test]
    fn a_chat_s_terminal_view_runs_its_line_from_powershell_s_command_with_nothing_typed() {
        let mut launch = claude(ClaudeMode::Resume, "");
        launch.as_mut().unwrap().under_chat = true;
        let s = SpawnSpec {
            shell: ShellKind::PowerShell,
            ..spec(Agent::Claude, launch)
        };
        let plan = build_plan("n1", &s, &real_on_path, &tooled()).unwrap();
        // Typed, the line waited for PowerShell's line editor: about 300 ms more before the CLI drew its prompt.
        assert_eq!(plan.initial_input, None);
        assert_eq!(&plan.args[..3], ["-NoLogo", "-NoExit", "-Command"]);
        let command = &plan.args[3];
        assert!(
            command.starts_with(
                "Remove-Item -ErrorAction Ignore Alias:claude; function global:claude"
            ),
            "{command}"
        );
        // The same line as typed before, the real program with the guard's settings, after the wrapper.
        let line = manual_claude(
            &s,
            &shell_of(ShellSyntax::PowerShell),
            &tooled(),
            &real_on_path,
        )
        .unwrap()
        .unwrap()
        .launch;
        assert!(
            line.contains(r"--settings 'C:\data\hooks\n1.json'")
                && line.contains(&format!("--resume {SESSION}")),
            "{line}"
        );
        assert!(command.ends_with(&format!("; {line}")), "{command}");
        assert!(!command.contains('"'), "{command}");
        // Other shells, and a terminal of its own: typed as before.
        let cmd = build_plan(
            "n1",
            &SpawnSpec {
                shell: ShellKind::Cmd,
                ..s.clone()
            },
            &real_on_path,
            &tooled(),
        )
        .unwrap();
        assert!(cmd.initial_input.is_some());
        let own = build_plan(
            "n1",
            &SpawnSpec {
                shell: ShellKind::PowerShell,
                ..spec(Agent::Claude, claude(ClaudeMode::Resume, ""))
            },
            &real_on_path,
            &tooled(),
        )
        .unwrap();
        assert!(
            own.initial_input
                .as_deref()
                .is_some_and(|typed| typed.ends_with(&format!("--resume {SESSION}\r")))
        );
        assert!(!own.args[3].contains("--resume"));
    }

    /// A chat's terminal view under each shell: PowerShell (and WSL, which a Claude terminal leaves for the default
    /// shell, `launch_shell`) runs its line from `-Command`; cmd and Git Bash type it, as before.
    #[test]
    fn a_terminal_view_types_its_line_in_cmd_and_git_bash_as_before() {
        let anywhere = |name: &str| {
            Some(if name == "claude" {
                PathBuf::from(REAL)
            } else {
                PathBuf::from(format!(r"C:\Program Files\Git\bin\{name}.exe"))
            })
        };
        let mut launch = claude(ClaudeMode::Resume, "");
        launch.as_mut().unwrap().under_chat = true;
        let under = |shell| SpawnSpec {
            shell,
            ..spec(Agent::Claude, launch.clone())
        };
        for shell in [ShellKind::Cmd, ShellKind::GitBash] {
            let plan = build_plan("n1", &under(shell), &anywhere, &tooled()).unwrap();
            let typed = plan.initial_input.unwrap_or_default();
            assert!(
                typed.ends_with(&format!("--resume {SESSION}\r")),
                "{shell:?}: {typed}"
            );
            assert!(
                !plan.args.iter().any(|arg| arg.contains("--resume")),
                "{shell:?}"
            );
        }
        for shell in [ShellKind::PowerShell, ShellKind::Default, ShellKind::Wsl] {
            let plan = build_plan("n1", &under(shell), &anywhere, &tooled()).unwrap();
            if plan.program != Path::new("powershell.exe") {
                continue;
            }
            assert_eq!(plan.initial_input, None, "{shell:?}");
            assert_eq!(
                &plan.args[..3],
                ["-NoLogo", "-NoExit", "-Command"],
                "{shell:?}"
            );
            assert!(
                plan.args[3].ends_with(&format!("--resume {SESSION}")),
                "{shell:?}"
            );
        }
    }

    /// What reaches PowerShell's `-Command` stays a value: a Remote Control name with a quote, `;`, `$(…)` and a double
    /// quote runs nothing, and the shell is still open, reading its input, once its line is done (`-NoExit`).
    #[cfg(windows)]
    #[test]
    fn a_terminal_view_s_command_runs_no_value_and_keeps_its_shell_open() {
        use std::io::Write;
        use std::process::{Command, Stdio};
        let mut launch = claude(ClaudeMode::Resume, "");
        {
            let launch = launch.as_mut().unwrap();
            launch.under_chat = true;
            launch.remote_control =
                Some("x'; Write-Output INJ$(1+1)ECTED; 'y\"z ; $(Write-Output INJ3ECTED)".into());
        }
        let s = SpawnSpec {
            shell: ShellKind::PowerShell,
            ..spec(Agent::Claude, launch)
        };
        let plan = build_plan("n1", &s, &real_on_path, &tooled()).unwrap();
        // No double quote: the PTY's command line would escape it as `\"`.
        assert!(
            !plan.args.iter().any(|arg| arg.contains('"')),
            "{:?}",
            plan.args
        );
        // Its program is not there: PowerShell says so and goes on with the line, as it would with anything injected.
        let mut shell = Command::new(&plan.program)
            .args(&plan.args)
            .current_dir(&plan.cwd)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        shell
            .stdin
            .take()
            .unwrap()
            .write_all(b"Write-Output STILL-OPEN\r\nexit\r\n")
            .unwrap();
        let out = shell.wait_with_output().unwrap();
        let text = format!(
            "{}{}",
            String::from_utf8_lossy(&out.stdout),
            String::from_utf8_lossy(&out.stderr)
        );
        assert!(
            !text.contains("INJ2ECTED") && !text.contains("INJ3ECTED"),
            "{text}"
        );
        assert!(text.contains("STILL-OPEN"), "{text}");
    }

    #[test]
    fn the_plan_starts_the_shell_with_the_wrapper_and_types_the_real_program() {
        let s = SpawnSpec {
            shell: ShellKind::PowerShell,
            ..spec(Agent::Claude, claude(ClaudeMode::Continue, ""))
        };
        let plan = build_plan("n1", &s, &real_on_path, &tooled()).unwrap();
        assert_eq!(plan.program, PathBuf::from("powershell.exe"));
        assert_eq!(&plan.args[..3], ["-NoLogo", "-NoExit", "-Command"]);
        assert!(
            plan.args[3].starts_with(
                "Remove-Item -ErrorAction Ignore Alias:claude; function global:claude"
            )
        );
        assert_eq!(
            plan.initial_input.as_deref(),
            Some(
                r"& 'C:\Users\Jean d''Arc & co\.local\bin\claude.exe' --settings 'C:\data\hooks\n1.json' --mcp-config 'C:\data\mcp\n1.json' --append-system-prompt-file 'C:\data\mcp\n1.md' --continue"
                    .to_string()
                    + "\r"
            )
            .as_deref()
        );
        let cmd = build_plan(
            "n1",
            &SpawnSpec {
                shell: ShellKind::Cmd,
                ..s.clone()
            },
            &real_on_path,
            &tooled(),
        )
        .unwrap();
        assert_eq!(cmd.args[0], "/K");
        assert!(cmd.env.iter().any(|(key, _)| key == CMD_MACRO_ENV));
    }

    #[test]
    fn a_manual_claude_inherits_the_profile_s_folder_and_the_push_block_from_the_shell() {
        let folder = tempfile::tempdir().unwrap();
        let mut launch = with_permission(Some(Permission::Work));
        launch.as_mut().unwrap().config_dir = Some(folder.path().to_string_lossy().into_owned());
        let plan =
            build_plan("n1", &spec(Agent::Claude, launch), &real_on_path, &tooled()).unwrap();
        let keys: Vec<&str> = plan.env.iter().map(|(key, _)| key.as_str()).collect();
        for key in [
            "CLAUDE_CONFIG_DIR",
            "GIT_CONFIG_KEY_0",
            "DUMMYPLANE_NODE_ID",
            CMD_MACRO_ENV,
        ] {
            assert!(keys.contains(&key), "{key}: {keys:?}");
        }
    }

    #[test]
    fn no_wrapper_where_it_could_not_call_the_right_program() {
        let plan = |agent, shell, locate: Locate| {
            let launch = (agent == Agent::Claude)
                .then(|| claude(ClaudeMode::New, ""))
                .flatten();
            let s = SpawnSpec {
                shell,
                ..spec(agent, launch)
            };
            build_plan("n1", &s, locate, &tooled()).unwrap()
        };
        // No claude on the PATH: the shell and the line of before.
        let lost = plan(Agent::Claude, ShellKind::PowerShell, &nothing_on_path);
        assert_eq!(lost.args, vec!["-NoLogo".to_string()]);
        assert!(lost.initial_input.unwrap().starts_with("claude --settings"));
        // Not a Claude terminal.
        for agent in [Agent::Codex, Agent::Shell, Agent::Aider] {
            let other = plan(agent, ShellKind::Cmd, &real_on_path);
            assert!(other.args.is_empty(), "{agent:?}");
            assert!(other.env.iter().all(|(key, _)| key != CMD_MACRO_ENV));
        }
        // cmd would drop the `%` of the program's path and call another one.
        let percent = |name: &str| (name == "claude").then(|| PathBuf::from(r"C:\100%\claude.exe"));
        let dropped = plan(Agent::Claude, ShellKind::Cmd, &percent);
        assert!(dropped.args.is_empty());
        assert!(
            dropped
                .initial_input
                .unwrap()
                .starts_with("claude --settings")
        );
        // A POSIX shell that is not bash would only pass the function on.
        let zsh = ShellProgram {
            program: PathBuf::from("/bin/zsh"),
            args: vec!["-l".into()],
            syntax: ShellSyntax::Posix,
        };
        let none = manual_claude(
            &spec(Agent::Claude, claude(ClaudeMode::New, "")),
            &zsh,
            &tooled(),
            &real_on_path,
        )
        .unwrap();
        assert_eq!(none, None);
    }

    #[cfg(windows)]
    #[test]
    fn calls_npm_s_cmd_rather_than_the_shell_script_beside_it() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("claude"), "#!/bin/sh\n").unwrap();
        std::fs::write(dir.path().join("claude.cmd"), "@echo off\n").unwrap();
        let script = dir.path().join("claude");
        let locate = |_: &str| Some(script.clone());
        assert_eq!(
            real_program(&locate, "claude"),
            Some(dir.path().join("claude.cmd"))
        );
        let exe = |_: &str| Some(PathBuf::from(REAL));
        assert_eq!(real_program(&exe, "claude"), Some(PathBuf::from(REAL)));
        let nothing = |_: &str| Some(dir.path().join("gone"));
        assert_eq!(real_program(&nothing, "claude"), None);
    }

    /// Writes the plans of a Claude terminal in each shell for the PTY probe in
    /// `D:\temp\manual-claude` (`DUMMYPLANE_PROBE_PLANS`: the JSON file;
    /// `DUMMYPLANE_PROBE_CLAUDE`: the stand-in program).
    #[test]
    #[ignore]
    fn writes_plans_for_the_pty_probe() {
        let out = std::env::var("DUMMYPLANE_PROBE_PLANS").unwrap();
        let fake = PathBuf::from(std::env::var("DUMMYPLANE_PROBE_CLAUDE").unwrap());
        let data = PathBuf::from(&out)
            .parent()
            .unwrap()
            .join("data dir")
            .join("it's & co");
        let hooks = AgentHooks {
            claude_settings: Some(data.join("hooks").join("n1.json")),
            mcp_config: Some(data.join("mcp").join("n1.json")),
            system_prompt: Some(data.join("mcp").join("n1.md")),
            ..Default::default()
        };
        let locate = |name: &str| match name {
            "claude" => Some(fake.clone()),
            other => which_locate(other),
        };
        let fleet = claude(ClaudeMode::New, "Probe fleet").map(|launch| ClaudeLaunch {
            role: Role::Fleet,
            permission: Some(Permission::Work),
            ..launch
        });
        let mut plans = serde_json::Map::new();
        for (name, shell) in [
            ("powershell", ShellKind::PowerShell),
            ("cmd", ShellKind::Cmd),
            ("gitbash", ShellKind::GitBash),
        ] {
            let s = SpawnSpec {
                shell,
                ..spec(Agent::Claude, fleet.clone())
            };
            let plan = build_plan("probe-node", &s, &locate, &hooks).unwrap();
            plans.insert(
                name.into(),
                serde_json::json!({
                    "program": plan.program,
                    "args": plan.args,
                    "env": plan.env,
                    "envRemove": plan.env_remove,
                    "initialInput": plan.initial_input,
                }),
            );
        }
        std::fs::write(&out, serde_json::to_vec_pretty(&plans).unwrap()).unwrap();
    }

    /// Set in the PC's own environment too, they would start it without the hooks its settings name.
    #[test]
    fn a_claude_given_settings_is_not_started_in_safe_or_simple_mode() {
        let removed = |agent: Agent, hooks: &AgentHooks| {
            let launch = (agent == Agent::Claude)
                .then(|| claude(ClaudeMode::Resume, ""))
                .flatten();
            build_plan("n1", &spec(agent, launch), &nothing_on_path, hooks)
                .unwrap()
                .env_remove
        };
        let hooks = AgentHooks {
            claude_settings: Some(PathBuf::from("n1.json")),
            ..AgentHooks::default()
        };
        for mode in HOOKLESS_MODES {
            assert!(removed(Agent::Claude, &hooks).iter().any(|key| key == mode));
            assert!(
                !removed(Agent::Shell, &AgentHooks::default())
                    .iter()
                    .any(|key| key == mode)
            );
        }
    }

    #[test]
    fn a_claude_without_its_settings_file_does_not_start() {
        let written = AgentHooks {
            claude_settings: Some(PathBuf::from("n1.json")),
            ..AgentHooks::default()
        };
        assert_eq!(guard_ready(Agent::Claude, &written, true), Ok(()));
        for (hooks, server) in [(AgentHooks::default(), true), (written, false)] {
            assert!(guard_ready(Agent::Claude, &hooks, server).is_err());
            assert_eq!(guard_ready(Agent::Shell, &hooks, server), Ok(()));
            assert_eq!(guard_ready(Agent::Codex, &hooks, server), Ok(()));
        }
    }

    #[test]
    fn a_claude_launch_takes_the_app_s_add_on_beside_the_project_s_skills() {
        let hooks = AgentHooks {
            plugin_dir: Some(PathBuf::from(r"C:\data\skills-plugin\n1")),
            guard_dir: Some(PathBuf::from(r"C:\data\hooks\n1.guard")),
            ..tooled()
        };
        let line = agent_command(
            &spec(Agent::Claude, claude(ClaudeMode::Resume, "")),
            ShellSyntax::PowerShell,
            &hooks,
        )
        .unwrap()
        .unwrap();
        assert!(
            line.contains("skills-plugin") && line.contains("n1.guard"),
            "{line}"
        );
        assert_eq!(line.matches("--plugin-dir").count(), 2, "{line}");
    }

    /// A chat in terminal view (`src/engine/continueAsTerminal.ts`) launches as every dummyPlane Claude terminal: its
    /// hooks' settings, the guard add-on, its MCP config, its session resumed, its chat's mode as Claude's own.
    #[test]
    fn a_chat_in_terminal_view_launches_with_the_guard_and_its_own_mode() {
        let hooks = AgentHooks {
            guard_dir: Some(PathBuf::from(r"C:\data\hooks\n1.guard")),
            ..tooled()
        };
        for (permission, mode) in [(Permission::Auto, "auto"), (Permission::Plan, "plan")] {
            let launch = claude(ClaudeMode::Resume, "").map(|launch| ClaudeLaunch {
                under_chat: true,
                permission: Some(permission),
                ..launch
            });
            let line = agent_command(
                &spec(Agent::Claude, launch),
                ShellSyntax::PowerShell,
                &hooks,
            )
            .unwrap()
            .unwrap();
            for part in [
                "--settings",
                "n1.guard",
                "--mcp-config",
                &format!("--permission-mode {mode}"),
                "--resume",
            ] {
                assert!(line.contains(part), "{part} missing: {line}");
            }
            assert!(
                !line.contains("dontAsk") && !line.contains("bypass"),
                "{line}"
            );
        }
    }

    #[test]
    fn a_claude_launch_takes_the_project_s_skills_as_a_plugin_of_its_session() {
        let hooks = AgentHooks {
            plugin_dir: Some(PathBuf::from(r"C:\data\skills-plugin\n1")),
            ..tooled()
        };
        let line = agent_command(
            &spec(Agent::Claude, claude(ClaudeMode::Resume, "")),
            ShellSyntax::PowerShell,
            &hooks,
        )
        .unwrap()
        .unwrap();
        assert!(
            line.contains(r" --append-system-prompt-file 'C:\data\mcp\n1.md' --plugin-dir 'C:\data\skills-plugin\n1' --resume "),
            "{line}"
        );
        // Without the project's skills, none.
        let plain = agent_command(
            &spec(Agent::Claude, claude(ClaudeMode::Resume, "")),
            ShellSyntax::PowerShell,
            &tooled(),
        )
        .unwrap()
        .unwrap();
        assert!(!plain.contains("--plugin-dir"), "{plain}");
    }
}
