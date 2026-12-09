//! opencode: started by its name alone. Its per-launch config, events and permission rail (AN-16 to AN-20) are
//! not built.

use super::{CliAdapter, NO_TOOLS_YET, no_fleet, no_pick};
use crate::error::AppResult;
use crate::pty::shell::{Agent, AgentHooks, ShellSyntax, SpawnSpec, binary};

pub struct Opencode;

impl CliAdapter for Opencode {
    fn label(&self) -> &'static str {
        "opencode"
    }

    fn command(
        &self,
        _spec: &SpawnSpec,
        _syntax: ShellSyntax,
        _hooks: &AgentHooks,
    ) -> AppResult<Option<String>> {
        Ok(Some(binary(Agent::Opencode).into()))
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
