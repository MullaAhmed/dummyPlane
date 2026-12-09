//! Aider: started by its name alone. It has no MCP (a real limit, not a missing card), so it never carries a
//! Fleet; its launch flags (AN-32a) are not built. Its guards are its own: it asks before every shell command.

use super::{CliAdapter, no_fleet, no_pick};
use crate::error::AppResult;
use crate::pty::shell::{Agent, AgentHooks, ShellSyntax, SpawnSpec, binary};

pub struct Aider;

impl CliAdapter for Aider {
    fn label(&self) -> &'static str {
        "Aider"
    }

    fn command(
        &self,
        _spec: &SpawnSpec,
        _syntax: ShellSyntax,
        _hooks: &AgentHooks,
    ) -> AppResult<Option<String>> {
        Ok(Some(binary(Agent::Aider).into()))
    }

    fn fleet_ready(&self, _hooks: &AgentHooks, _server_running: bool) -> Result<(), String> {
        no_fleet(
            self.label(),
            "it has no MCP, so it cannot reach dummyPlane's tools",
        )
    }

    fn pick_ready(&self, picked: bool, _hooks: &AgentHooks) -> Result<(), String> {
        no_pick(picked, self.label())
    }

    fn interrupt(&self) -> Option<&'static [u8]> {
        Some(b"\x03")
    }

    fn delivers(&self) -> &'static [&'static str] {
        &[]
    }
}
