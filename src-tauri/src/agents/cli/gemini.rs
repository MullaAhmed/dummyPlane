//! Gemini CLI: started by its name alone. Its flags (AN-22) and the dummyPlane extension that gives it tools,
//! a role and hooks (AN-23) are not built; until they are, it cannot carry a Fleet.

use super::{CliAdapter, NO_TOOLS_YET, no_fleet, no_pick};
use crate::error::AppResult;
use crate::pty::shell::{Agent, AgentHooks, ShellSyntax, SpawnSpec, binary};

pub struct Gemini;

impl CliAdapter for Gemini {
    fn label(&self) -> &'static str {
        "Gemini"
    }

    fn command(
        &self,
        _spec: &SpawnSpec,
        _syntax: ShellSyntax,
        _hooks: &AgentHooks,
    ) -> AppResult<Option<String>> {
        Ok(Some(binary(Agent::Gemini).into()))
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
