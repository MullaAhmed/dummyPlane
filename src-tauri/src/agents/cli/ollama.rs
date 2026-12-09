//! Ollama: `ollama run <model>` (a chat with no tools), or Aider driven by the local model.

use super::{CliAdapter, no_fleet, no_pick};
use crate::error::AppResult;
use crate::pty::shell::{AgentHooks, ShellSyntax, SpawnSpec, ollama_command};

pub struct Ollama;

impl CliAdapter for Ollama {
    fn label(&self) -> &'static str {
        "Ollama"
    }

    fn command(
        &self,
        spec: &SpawnSpec,
        syntax: ShellSyntax,
        _hooks: &AgentHooks,
    ) -> AppResult<Option<String>> {
        Ok(Some(ollama_command(spec.ollama.as_ref(), syntax)?))
    }

    fn fleet_ready(&self, _hooks: &AgentHooks, _server_running: bool) -> Result<(), String> {
        no_fleet(
            self.label(),
            "a chat has no MCP, so it cannot reach dummyPlane's tools",
        )
    }

    fn pick_ready(&self, picked: bool, _hooks: &AgentHooks) -> Result<(), String> {
        no_pick(picked, self.label())
    }

    fn interrupt(&self) -> Option<&'static [u8]> {
        Some(b"\x03")
    }

    fn delivers(&self) -> &'static [&'static str] {
        &["model"]
    }
}
