//! Grok Build (`grok`), the successor of the legacy Cursor CLI. Built from its documentation (docs.grok.com/build, CLI
//! reference), not run: it is not installed on the build machine, so every flag below is unverified.
//!
//! A launch gives it the model (`-m`) and its conversation, the one session id (AN-3b): a new one is named by the id
//! dummyPlane gives it (`-s <uuid>`), a relaunch takes it up (`-r <id>`) and the folder's latest is `-c`. Its role
//! (`--rules`) and tools wait for a per-session MCP route the docs do not give (`grok mcp add` keeps a server in its
//! config), and its permission has no flag for Edits: until then it cannot carry a Fleet.

use super::{CliAdapter, NO_TOOLS_YET, no_fleet, no_pick, uuid_session_id};
use crate::error::AppResult;
use crate::pty::shell::{
    Agent, AgentHooks, ClaudeMode, ShellSyntax, SpawnSpec, binary, checked_model, quote,
};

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
        let Some(launch) = spec.launch.as_ref() else {
            return Ok(Some(line));
        };
        if let Some(model) = launch.model.as_deref() {
            line.push_str(&format!(" -m {}", quote(syntax, checked_model(model)?)));
        }
        // Parsing guarantees a bare UUID, which never needs quoting.
        match (
            launch.mode,
            launch.session_id.as_deref().filter(|id| !id.is_empty()),
        ) {
            (ClaudeMode::Continue, _) => line.push_str(" -c"),
            (ClaudeMode::Resume, Some(id)) => {
                line.push_str(&format!(" -r {}", uuid_session_id(id)?));
            }
            (ClaudeMode::New, Some(id)) => {
                line.push_str(&format!(" -s {}", uuid_session_id(id)?));
            }
            (ClaudeMode::Resume, None) | (ClaudeMode::New, None) => {}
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
        &["model", "sessionId", "resume", "continue"]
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

    const SESSION: &str = "00000000-0000-4000-8000-000000000004";

    #[test]
    fn a_new_conversation_is_named_by_the_id_it_is_given_and_a_relaunch_takes_it_up() {
        assert_eq!(
            line(json!({ "mode": "new", "sessionId": SESSION }))
                .unwrap()
                .as_deref(),
            Some(format!("grok -s {SESSION}").as_str())
        );
        assert_eq!(
            line(json!({ "mode": "resume", "sessionId": SESSION }))
                .unwrap()
                .as_deref(),
            Some(format!("grok -r {SESSION}").as_str())
        );
        // The folder's latest: no id on the line.
        assert_eq!(
            line(json!({ "mode": "continue", "sessionId": SESSION }))
                .unwrap()
                .as_deref(),
            Some("grok -c")
        );
        // Nothing to take up: a conversation of its own.
        assert_eq!(
            line(json!({ "mode": "resume" })).unwrap().as_deref(),
            Some("grok")
        );
    }

    #[test]
    fn an_id_that_is_no_uuid_stops_the_launch() {
        for bad in ["latest", "a b", "$(calc)", "x;calc"] {
            assert!(
                line(json!({ "mode": "resume", "sessionId": bad })).is_err(),
                "{bad}"
            );
        }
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
