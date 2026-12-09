//! One adapter per CLI: what dummyPlane does to start it, to tell whether it can carry a Fleet, and to stop its turn.
//!
//! `pty::shell` (`agent_command`, `fleet_tools`, `pick_applied`, `interrupt_sequence`) only dispatches here, through
//! `adapter`, a `match` that lists every `Agent` and has no default arm: a new CLI does not compile until it has its
//! adapter. What each adapter really delivers is held to `src/agents/capabilities.json` by `parity`.

use crate::error::{AppError, AppResult};
use crate::pty::shell::{Agent, AgentHooks, ShellSyntax, SpawnSpec};

mod aider;
mod bare;
mod claude;
mod codex;
mod cursor;
mod gemini;
mod grok;
mod launch;
mod ollama;
mod opencode;
mod qwen;

pub use launch::AgentLaunch;

#[cfg(test)]
mod parity;

pub trait CliAdapter: Sync {
    /// How people read its name in a refusal ("Qwen Code").
    fn label(&self) -> &'static str;

    /// The command typed into the shell, or `None` for a plain shell.
    fn command(
        &self,
        spec: &SpawnSpec,
        syntax: ShellSyntax,
        hooks: &AgentHooks,
    ) -> AppResult<Option<String>>;

    /// What a Fleet or a Manager needs, all present, or why it does not start: it would run as a plain agent in
    /// the user's folder otherwise.
    fn fleet_ready(&self, hooks: &AgentHooks, server_running: bool) -> Result<(), String>;

    /// A sub-agent's pick of skills, MCP servers and plugins applied, or why it does not start.
    fn pick_ready(&self, picked: bool, hooks: &AgentHooks) -> Result<(), String>;

    /// What stops its current turn; none for a plain shell.
    fn interrupt(&self) -> Option<&'static [u8]>;

    /// The cells of `capabilities.json` this adapter really delivers in its launch (the names the parity test
    /// checks): a cell the table marks `built` and the adapter does not list fails `cargo test`, and so does the
    /// reverse. Cells that other code delivers (the screen readers, usage, the hooks server) are not listed.
    /// Read by the parity test alone.
    #[cfg_attr(not(test), allow(dead_code))]
    fn delivers(&self) -> &'static [&'static str];
}

/// The adapter of a CLI.
pub fn adapter(agent: Agent) -> &'static dyn CliAdapter {
    match agent {
        Agent::Claude => &claude::Claude,
        Agent::Codex => &codex::Codex,
        Agent::Gemini => &gemini::Gemini,
        Agent::Qwen => &qwen::Qwen,
        Agent::Cursor => &cursor::Cursor,
        Agent::Grok => &grok::Grok,
        Agent::Opencode => &opencode::Opencode,
        Agent::Aider => &aider::Aider,
        Agent::Ollama => &ollama::Ollama,
        Agent::Shell => &bare::PlainShell,
        Agent::Custom => &bare::CustomCommand,
    }
}

const NO_SERVER: &str = "dummyPlane's local server did not start";
const NOT_WRITTEN: &str = "its settings could not be written (see the log)";

/// A Fleet or a Manager of a CLI that carries one: the server is up and everything its launch needs is written.
fn fleet_when(server_running: bool, complete: bool) -> Result<(), String> {
    if !server_running {
        return Err(NO_SERVER.to_string());
    }
    if complete {
        Ok(())
    } else {
        Err(NOT_WRITTEN.to_string())
    }
}

/// A sub-agent's pick of a CLI that applies one: no pick asks nothing of the launch; a pick the launch refused, or
/// whose files are missing, means the sub-agent does not start rather than with everything.
fn pick_when(picked: bool, hooks: &AgentHooks, complete: bool) -> Result<(), String> {
    if !picked {
        return Ok(());
    }
    if let Some(cause) = &hooks.refused {
        return Err(cause.clone());
    }
    if complete {
        Ok(())
    } else {
        Err(NOT_WRITTEN.to_string())
    }
}

/// A CLI that cannot carry a Fleet or a Manager, and what it lacks.
fn no_fleet(label: &str, lacks: &str) -> Result<(), String> {
    Err(format!("{label} cannot run a Fleet or a Manager: {lacks}"))
}

/// A CLI that applies no pick of skills, MCP servers and plugins: asked for one, it does not start.
fn no_pick(picked: bool, label: &str) -> Result<(), String> {
    if picked {
        Err(format!(
            "{label} takes no pick of skills, MCP servers or plugins from dummyPlane"
        ))
    } else {
        Ok(())
    }
}

/// What a CLI that dummyPlane does not give its tools yet lacks, for a Fleet's refusal.
const NO_TOOLS_YET: &str = "dummyPlane does not start it with its tools yet";

/// What a CLI that has its tools but no rail dummyPlane could count on lacks: a Fleet and a Manager must never write
/// nor run a command, and words in a prompt do not stop that.
const NO_READ_ONLY_YET: &str = "no read-only rail it enforces is built yet";

/// The longest conversation id a CLI is asked to take up.
const MAX_SESSION_ID_LEN: usize = 64;

/// A conversation id that is typed into a shell: letters, digits, `-` and `_` (what Gemini's `--session-id` takes;
/// the ids dummyPlane gives are UUIDs, which are made of these). Anything else could carry a shell's metacharacter,
/// so it stops the launch, as Claude's does.
fn typed_session_id(id: &str) -> AppResult<&str> {
    let usable = !id.is_empty()
        && id.len() <= MAX_SESSION_ID_LEN
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'));
    if usable {
        Ok(id)
    } else {
        Err(AppError::InvalidInput(format!("invalid session id: {id}")))
    }
}

/// A conversation id that is a bare UUID, which never needs quoting (Grok Build's `-s` takes one, and names a new
/// session by it).
fn uuid_session_id(id: &str) -> AppResult<uuid::Uuid> {
    uuid::Uuid::parse_str(id)
        .map_err(|_| AppError::InvalidInput(format!("invalid session id: {id}")))
}
