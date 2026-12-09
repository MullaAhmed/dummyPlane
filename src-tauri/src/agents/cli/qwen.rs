//! Qwen Code: started by its name alone. Its launch flags, MCP file and hooks (AN-21a, AN-21b) are not built.

use super::{CliAdapter, NO_TOOLS_YET, no_fleet, no_pick};
use crate::error::AppResult;
use crate::pty::shell::{Agent, AgentHooks, ShellSyntax, SpawnSpec, binary};

pub struct Qwen;

impl CliAdapter for Qwen {
    fn label(&self) -> &'static str {
        "Qwen Code"
    }

    fn command(
        &self,
        _spec: &SpawnSpec,
        _syntax: ShellSyntax,
        _hooks: &AgentHooks,
    ) -> AppResult<Option<String>> {
        Ok(Some(binary(Agent::Qwen).into()))
    }

    fn fleet_ready(&self, _hooks: &AgentHooks, _server_running: bool) -> Result<(), String> {
        no_fleet(self.label(), NO_TOOLS_YET)
    }

    fn pick_ready(&self, picked: bool, _hooks: &AgentHooks) -> Result<(), String> {
        no_pick(picked, self.label())
    }

    fn interrupt(&self) -> Option<&'static [u8]> {
        Some(b"\x1b")
    }

    fn delivers(&self) -> &'static [&'static str] {
        &[]
    }
}
