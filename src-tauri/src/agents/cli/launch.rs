//! The one launch block every CLI is started with (`SpawnSpec::launch`): what the terminal is for and what it was
//! asked to start with, whatever its CLI. Each adapter reads the fields its capability cells take and leaves the
//! others: Gemini, Qwen, Cursor, opencode and Aider read none yet, so a block sent for them changes nothing.
//!
//! `claude` and `codex` of the spec stay for one release, as the older shape: a spec that has only those still
//! reads (`SpawnSpec::resolved`), and where both come, this block is the one that is read.

use serde::Deserialize;

use crate::error::{AppError, AppResult};
use crate::pty::shell::{ClaudeLaunch, ClaudeMode, CodexLaunch, Effort, Permission, Role};

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentLaunch {
    /// How it starts: anew, on its conversation, or on the latest one.
    #[serde(default)]
    pub mode: ClaudeMode,
    /// The conversation: the id a CLI that sets it at start is given, or the one it saved, to resume.
    #[serde(default)]
    pub session_id: Option<String>,
    /// The terminal's title, for a CLI that names its conversation.
    #[serde(default)]
    pub title: String,
    /// An agent, a Fleet, or a mission's Manager. A CLI that cannot carry the last two refuses them
    /// (`CliAdapter::fleet_ready`).
    #[serde(default)]
    pub role: Role,
    /// Remote Control from the start, under this name.
    #[serde(default)]
    pub remote_control: Option<String>,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub effort: Option<Effort>,
    /// What a mission lets it do unasked; none outside a mission that made a choice.
    #[serde(default)]
    pub permission: Option<Permission>,
    /// A Fleet whose night reads its tickets in Linear.
    #[serde(default)]
    pub linear: bool,
    /// The account's folder: the CLI's own config home for this terminal (`CLAUDE_CONFIG_DIR` for Claude). The
    /// older shape called it `configDir`.
    #[serde(default, alias = "configDir")]
    pub config_home: Option<String>,
    /// The skills, plugins, MCP servers and subagents it turns off or on.
    #[serde(default)]
    pub extensions: Option<crate::agents::extensions::ExtensionChoice>,
    /// Claude's output style, chosen in the edit panel; none: its own.
    #[serde(default)]
    pub output_style: Option<String>,
    /// A sub-agent's: the skills, MCP servers and plugins its spawner picked for it.
    #[serde(default)]
    pub extras: Option<crate::agents::extras::Pick>,
    /// The agent preset it starts from; an agent's only.
    #[serde(default)]
    pub preset: Option<crate::agents::presets::PresetLaunch>,
    /// The repo has agent presets: its prompt says a preset is spawn_agent's shortcut.
    #[serde(default)]
    pub presets_hint: bool,
    /// Folders it may read and write beside its own: a fleet type's scratch folder. Absolute ones only.
    #[serde(default)]
    pub add_dirs: Vec<String>,
    /// A Fleet's or a Manager's: the fleet type's block, put after its role prompt.
    #[serde(default)]
    pub fleet_type: Option<String>,
    /// Started by another agent (spawn_agent, a mission's team, a Fleet or a Manager) and not by a person: nobody is
    /// at its terminal to answer a CLI's first-run question about trusting the folder, so a CLI that has a flag to skip
    /// it gets it (Gemini's `--skip-trust`). A launch by hand leaves the question to the person.
    #[serde(default)]
    pub by_agent: bool,
    /// The Decider of autonomous mode (`src/autonomy`): what would ask is refused (`ClaudeLaunch::decider`).
    #[serde(default)]
    pub decider: bool,
    /// Opened for a chat of the engine, on another CLI's terminal, or under such a one: its Ask is written in full, so that
    /// nothing the user's own settings say lets it act unasked where the chat could not.
    #[serde(default)]
    pub under_chat: bool,
}

impl AgentLaunch {
    /// What Claude's command line and files are made from. It always has a conversation id: its launch line is
    /// typed with one (a new conversation's is set at start), so a block without one is not Claude's.
    pub fn for_claude(&self) -> AppResult<ClaudeLaunch> {
        let session_id = self
            .session_id
            .clone()
            .filter(|id| !id.is_empty())
            .ok_or_else(|| {
                AppError::InvalidInput("Claude options missing: no session id".to_string())
            })?;
        Ok(ClaudeLaunch {
            mode: self.mode,
            session_id,
            title: self.title.clone(),
            role: self.role,
            remote_control: self.remote_control.clone(),
            model: self.model.clone(),
            effort: self.effort,
            permission: self.permission,
            linear: self.linear,
            config_dir: self.config_home.clone(),
            extensions: self.extensions.clone(),
            output_style: self.output_style.clone(),
            extras: self.extras.clone(),
            preset: self.preset.clone(),
            presets_hint: self.presets_hint,
            add_dirs: self.add_dirs.clone(),
            fleet_type: self.fleet_type.clone(),
            decider: self.decider,
            under_chat: self.under_chat,
        })
    }

    /// What Codex's command line and profile are made from. Its session id is the thread it saved, to resume:
    /// the interface sends none for a new conversation.
    pub fn for_codex(&self) -> CodexLaunch {
        CodexLaunch {
            session_id: self.session_id.clone().filter(|id| !id.is_empty()),
            role: self.role,
            permission: self.permission,
            linear: self.linear,
            model: self.model.clone(),
            effort: self.effort,
            extras: self.extras.clone(),
            fleet_type: self.fleet_type.clone(),
            add_dirs: self.add_dirs.clone(),
            preset: self.preset.clone(),
            under_chat: self.under_chat,
        }
    }

    /// Its preset, when it applies: an agent's, not a Fleet's nor a Manager's, whose role setups stay their own.
    pub fn applied_preset(&self) -> Option<&crate::agents::presets::PresetLaunch> {
        self.preset.as_ref().filter(|_| self.role == Role::Agent)
    }
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use super::*;
    use crate::agents::cli::adapter;
    use crate::pty::shell::{
        Agent, AgentHooks, ShellSyntax, SpawnSpec, agent_command, fleet_tools,
    };

    const SESSION: &str = "00000000-0000-4000-8000-000000000002";

    fn spec(json: Value) -> SpawnSpec {
        serde_json::from_value(json).expect("a spawn spec")
    }

    fn with(agent: &str, blocks: Value) -> Value {
        let mut spec =
            json!({ "cwd": "C:/work", "shell": "powershell", "agent": agent, "command": "" });
        for (key, block) in blocks.as_object().unwrap() {
            spec[key] = block.clone();
        }
        spec
    }

    fn line(spec: &SpawnSpec) -> String {
        agent_command(spec, ShellSyntax::PowerShell, &AgentHooks::default())
            .unwrap()
            .unwrap()
    }

    #[test]
    fn a_claude_launch_reads_the_same_in_either_shape() {
        let old = json!({ "claude": {
            "mode": "resume", "sessionId": SESSION, "title": "Agent", "role": "agent",
            "model": "sonnet", "effort": "high", "permission": "edits",
            "addDirs": [if cfg!(windows) { "C:/scratch" } else { "/scratch" }],
            "configDir": "C:/profiles/work",
        } });
        let new = json!({ "launch": {
            "mode": "resume", "sessionId": SESSION, "title": "Agent", "role": "agent",
            "model": "sonnet", "effort": "high", "permission": "edits",
            "addDirs": [if cfg!(windows) { "C:/scratch" } else { "/scratch" }],
            "configHome": "C:/profiles/work",
        } });
        let old = spec(with("claude", old)).resolved().unwrap();
        let new = spec(with("claude", new)).resolved().unwrap();
        assert_eq!(line(&old), line(&new));
        assert!(line(&new).contains(&format!("--resume {SESSION}")));
        assert!(line(&new).contains("--model 'sonnet'"));
        assert_eq!(
            old.claude.as_ref().unwrap().config_dir,
            new.claude.as_ref().unwrap().config_dir
        );
        assert_eq!(new.permission(), Some(Permission::Edits));
    }

    #[test]
    fn an_output_style_reads_in_either_shape_and_applies_to_an_agent_only() {
        let block = |role: &str, style: &str| json!({ "mode": "new", "sessionId": SESSION, "title": "Agent", "role": role, "outputStyle": style });
        let style_of = |spec: SpawnSpec| {
            let launch = spec.resolved().unwrap().claude.unwrap();
            launch.applied_output_style().map(str::to_string)
        };
        let old = spec(with(
            "claude",
            json!({ "claude": block("agent", "Explanatory") }),
        ));
        let new = spec(with(
            "claude",
            json!({ "launch": block("agent", "Pirate Talk") }),
        ));
        assert_eq!(style_of(old).as_deref(), Some("Explanatory"));
        // A custom style's name is its front matter's: spaces and all.
        assert_eq!(style_of(new).as_deref(), Some("Pirate Talk"));
        // Both blocks sent, as the interface does: the launch block is the one read.
        let both = spec(with(
            "claude",
            json!({ "claude": block("agent", "Concise"), "launch": block("agent", "Learning") }),
        ));
        assert_eq!(style_of(both).as_deref(), Some("Learning"));
        // A Fleet and a Manager keep their roles' own way of answering; a blank name is none.
        for role in ["orchestrator", "manager"] {
            let fleet = spec(with("claude", json!({ "launch": block(role, "Concise") })));
            assert_eq!(style_of(fleet), None);
        }
        let blank = spec(with("claude", json!({ "launch": block("agent", "  ") })));
        assert_eq!(style_of(blank), None);
    }

    #[test]
    fn the_older_shape_alone_still_reads_with_no_launch_block() {
        let old = spec(with(
            "codex",
            json!({ "codex": { "role": "orchestrator", "permission": "work", "model": "gpt-5" } }),
        ))
        .resolved()
        .unwrap();
        assert!(old.launch.is_none());
        assert_eq!(old.role(), Role::Fleet);
        assert_eq!(old.permission(), Some(Permission::Work));
        // A Codex Fleet starts only with its profile: its sandbox is on its line, with the model it was given.
        let hooks = AgentHooks {
            codex_profile: Some("dummyplane-n1".into()),
            mcp_token: Some("tok".into()),
            ..AgentHooks::default()
        };
        let fleet = agent_command(&old, ShellSyntax::PowerShell, &hooks)
            .unwrap()
            .unwrap();
        assert!(fleet.contains("-s read-only -a never"), "{fleet}");
        assert!(fleet.contains("-m 'gpt-5'"), "{fleet}");
        // Without its profile it does not start as a plain agent in the person's folder.
        assert!(agent_command(&old, ShellSyntax::PowerShell, &AgentHooks::default()).is_err());
    }

    #[test]
    fn a_codex_launch_reads_the_same_in_either_shape() {
        let old = json!({ "codex": { "sessionId": SESSION, "role": "agent", "permission": "edits", "model": "gpt-5" } });
        let new = json!({ "launch": { "mode": "resume", "sessionId": SESSION, "role": "agent", "permission": "edits", "model": "gpt-5" } });
        let old = spec(with("codex", old)).resolved().unwrap();
        let new = spec(with("codex", new)).resolved().unwrap();
        assert_eq!(line(&old), line(&new));
        assert!(line(&new).starts_with("codex resume"), "{}", line(&new));
        assert!(line(&new).ends_with(SESSION));
    }

    #[test]
    fn where_both_shapes_come_the_launch_block_is_the_one_read() {
        let both = json!({
            "claude": { "mode": "new", "sessionId": SESSION, "title": "", "role": "agent", "model": "haiku" },
            "launch": { "mode": "new", "sessionId": SESSION, "role": "agent", "model": "opus" },
        });
        let both = spec(with("claude", both)).resolved().unwrap();
        assert!(line(&both).contains("--model 'opus'"), "{}", line(&both));
        assert!(!line(&both).contains("haiku"));
    }

    #[test]
    fn a_claude_launch_without_a_conversation_is_refused() {
        for session in [json!(null), json!("")] {
            let spec = spec(with(
                "claude",
                json!({ "launch": { "mode": "new", "sessionId": session, "role": "agent" } }),
            ));
            assert!(spec.resolved().is_err());
        }
    }

    #[test]
    fn every_cli_reads_its_launch_block_for_what_it_is_for() {
        for agent in ["gemini", "qwen", "cursor", "opencode", "aider"] {
            let spec = spec(with(
                agent,
                json!({ "launch": {
                    "mode": "new", "sessionId": SESSION, "role": "orchestrator",
                    "permission": "work", "model": "m", "extras": { "skills": ["a"] },
                } }),
            ))
            .resolved()
            .unwrap();
            assert_eq!(spec.role(), Role::Fleet, "{agent}");
            assert_eq!(spec.permission(), Some(Permission::Work), "{agent}");
            assert!(spec.extras().is_some(), "{agent}");
            assert!(spec.restricted(), "{agent}");
            // Gemini reads its permission, model and conversation; the others read none of it yet and start by their name.
            let expected = match agent {
                "gemini" => format!("gemini --approval-mode yolo -m 'm' --session-id {SESSION}"),
                _ => agent_binary(spec.agent).to_string(),
            };
            assert_eq!(line(&spec), expected, "{agent}");
            // And none of them carries a Fleet, so a block that asks for one stops it by its name.
            let cause = fleet_tools(spec.agent, &AgentHooks::default(), true).unwrap_err();
            assert!(
                cause.starts_with(adapter(spec.agent).label()),
                "{agent}: {cause}"
            );
        }
    }

    fn agent_binary(agent: Agent) -> &'static str {
        crate::pty::shell::binary(agent)
    }

    #[test]
    fn a_block_with_nothing_in_it_reads_as_an_agent_with_nothing_asked() {
        let spec = spec(with("gemini", json!({ "launch": {} })))
            .resolved()
            .unwrap();
        assert_eq!(spec.role(), Role::Agent);
        assert_eq!(spec.permission(), None);
        assert!(spec.extras().is_none());
        assert!(!spec.restricted());
        assert_eq!(line(&spec), "gemini");
    }

    #[test]
    fn a_field_this_build_does_not_know_is_left_alone() {
        let spec = spec(with(
            "qwen",
            json!({ "launch": { "role": "agent", "somethingNew": { "a": 1 } } }),
        ));
        assert!(spec.resolved().is_ok());
    }
}
