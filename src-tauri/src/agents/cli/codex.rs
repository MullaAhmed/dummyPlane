//! Codex: dummyPlane's tools and role through a profile of its own (`agents::codex_profile`), its token in the
//! terminal's environment, the sandbox and approvals of its role and permission, and its thread id learnt from
//! `notify`.

use super::{CliAdapter, fleet_when, pick_when};
use crate::error::AppResult;
use crate::pty::shell::{AgentHooks, ShellSyntax, SpawnSpec, codex_command};

pub struct Codex;

impl CliAdapter for Codex {
    fn label(&self) -> &'static str {
        "Codex"
    }

    fn command(
        &self,
        spec: &SpawnSpec,
        syntax: ShellSyntax,
        hooks: &AgentHooks,
    ) -> AppResult<Option<String>> {
        Ok(Some(codex_command(spec.codex.as_ref(), syntax, hooks)?))
    }

    fn fleet_ready(&self, hooks: &AgentHooks, server_running: bool) -> Result<(), String> {
        fleet_when(
            server_running,
            hooks.codex_profile.is_some() && hooks.mcp_token.is_some(),
        )
    }

    fn pick_ready(&self, picked: bool, hooks: &AgentHooks) -> Result<(), String> {
        pick_when(picked, hooks, hooks.codex_profile.is_some())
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
            "model",
            "effort",
            "addDirs",
            "extras",
            "instructions",
        ]
    }
}
