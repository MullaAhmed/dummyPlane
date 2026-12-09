//! Claude Code: dummyPlane's tools (`--mcp-config`), role (`--append-system-prompt-file`) and state hooks
//! (`--settings`), a session id set at launch, a permission mode and the rails of a Fleet in its settings.

use super::{CliAdapter, fleet_when, pick_when};
use crate::error::AppResult;
use crate::pty::shell::{AgentHooks, ShellSyntax, SpawnSpec, claude_command};

pub struct Claude;

impl CliAdapter for Claude {
    fn label(&self) -> &'static str {
        "Claude Code"
    }

    fn command(
        &self,
        spec: &SpawnSpec,
        syntax: ShellSyntax,
        hooks: &AgentHooks,
    ) -> AppResult<Option<String>> {
        Ok(Some(claude_command(spec.claude.as_ref(), syntax, hooks)?))
    }

    fn fleet_ready(&self, hooks: &AgentHooks, server_running: bool) -> Result<(), String> {
        fleet_when(
            server_running,
            hooks.claude_settings.is_some()
                && hooks.mcp_config.is_some()
                && hooks.system_prompt.is_some(),
        )
    }

    fn pick_ready(&self, picked: bool, hooks: &AgentHooks) -> Result<(), String> {
        pick_when(
            picked,
            hooks,
            hooks.claude_settings.is_some() && hooks.mcp_config.is_some(),
        )
    }

    fn interrupt(&self) -> Option<&'static [u8]> {
        Some(b"\x1b")
    }

    fn delivers(&self) -> &'static [&'static str] {
        &[
            "tools",
            "role",
            "readOnly",
            "permission",
            "sessionId",
            "resume",
            "continue",
            "model",
            "effort",
            "addDirs",
            "extras",
            "instructions",
            "accounts",
        ]
    }
}
