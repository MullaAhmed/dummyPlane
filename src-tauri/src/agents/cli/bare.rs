//! Shell and Custom: terminals with no agent in them. A shell types nothing; a custom command is typed as it is.

use super::{CliAdapter, no_fleet, no_pick};
use crate::error::{AppError, AppResult};
use crate::pty::shell::{AgentHooks, ShellSyntax, SpawnSpec};

/// A plain shell.
pub struct PlainShell;

/// A command the person typed.
pub struct CustomCommand;

impl CliAdapter for PlainShell {
    fn label(&self) -> &'static str {
        "A shell"
    }

    fn command(
        &self,
        _spec: &SpawnSpec,
        _syntax: ShellSyntax,
        _hooks: &AgentHooks,
    ) -> AppResult<Option<String>> {
        Ok(None)
    }

    fn fleet_ready(&self, _hooks: &AgentHooks, _server_running: bool) -> Result<(), String> {
        no_fleet(self.label(), "it is not an agent")
    }

    fn pick_ready(&self, picked: bool, _hooks: &AgentHooks) -> Result<(), String> {
        no_pick(picked, self.label())
    }

    fn interrupt(&self) -> Option<&'static [u8]> {
        None
    }

    fn delivers(&self) -> &'static [&'static str] {
        &[]
    }
}

impl CliAdapter for CustomCommand {
    fn label(&self) -> &'static str {
        "A custom command"
    }

    fn command(
        &self,
        spec: &SpawnSpec,
        _syntax: ShellSyntax,
        _hooks: &AgentHooks,
    ) -> AppResult<Option<String>> {
        let command = spec.command.trim();
        if command.is_empty() {
            return Err(AppError::InvalidInput(
                "the custom command is empty".to_string(),
            ));
        }
        Ok(Some(command.to_string()))
    }

    fn fleet_ready(&self, _hooks: &AgentHooks, _server_running: bool) -> Result<(), String> {
        no_fleet(self.label(), "it is not an agent")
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
