//! Grok Build (`grok`), the successor of the legacy Cursor CLI. Built from its documentation (docs.grok.com/build, CLI
//! reference), not run: it is not installed on the build machine, so every flag below is unverified.
//!
//! A launch gives it the model (`-m`). Its conversation (`-s <uuid>`, `-r <id>`, `-c`) waits for the one session id
//! (AN-3b), its role (`--rules`) and tools for a per-session MCP route the docs do not give (`grok mcp add` keeps a
//! server in its config), and its permission has no flag for Edits: until then it cannot carry a Fleet.

use super::{CliAdapter, NO_TOOLS_YET, no_fleet, no_pick};
use crate::error::AppResult;
use crate::pty::shell::{Agent, AgentHooks, ShellSyntax, SpawnSpec, binary, checked_model, quote};

pub struct Grok;

impl CliAdapter for Grok {
    fn label(&self) -> &'static str {
        "Grok Build"
    }

    fn command(
        &self,
        spec: &SpawnSpec,
        syntax: ShellSyntax,
        _hooks: &AgentHooks,
    ) -> AppResult<Option<String>> {
        let mut line = binary(Agent::Grok).to_string();
        if let Some(model) = spec.launch.as_ref().and_then(|l| l.model.as_deref()) {
            line.push_str(&format!(" -m {}", quote(syntax, checked_model(model)?)));
        }
        Ok(Some(line))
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
        &["model"]
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn line(launch: serde_json::Value) -> AppResult<Option<String>> {
        let spec: SpawnSpec = serde_json::from_value(json!({
            "cwd": "C:/work", "shell": "powershell", "agent": "grok", "command": "", "launch": launch,
        }))
        .unwrap();
        Grok.command(&spec, ShellSyntax::PowerShell, &AgentHooks::default())
    }

    #[test]
    fn is_started_by_its_name_and_takes_the_model_in_its_flag() {
        assert_eq!(
            line(json!({ "role": "agent" })).unwrap().as_deref(),
            Some("grok")
        );
        assert_eq!(
            line(json!({ "model": "grok-4" })).unwrap().as_deref(),
            Some("grok -m 'grok-4'")
        );
        assert!(line(json!({ "model": "$(calc)" })).is_err());
    }

    #[test]
    fn grok_is_found_by_its_program_name_and_is_no_fleet() {
        assert_eq!(crate::pty::watch::agent_named("grok"), Some(Agent::Grok));
        assert_eq!(serde_json::to_value(Agent::Grok).unwrap(), "grok");
        let cause = Grok.fleet_ready(&AgentHooks::default(), true).unwrap_err();
        assert!(
            cause.starts_with("Grok Build cannot run a Fleet"),
            "{cause}"
        );
    }
}
