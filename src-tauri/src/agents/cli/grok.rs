//! Grok Build (`grok`), the successor of the legacy Cursor CLI. Built from its documentation (docs.grok.com/build, CLI
//! reference), not run: it is not installed on the build machine, so every flag below is unverified.
//!
//! A launch gives it the model (`-m`), the reasoning effort (`--effort`), the permission (`--permission-mode`, always
//! written, with the deny rules that keep a push out) and its conversation, the one session id (AN-3b): a new one is
//! named by the id dummyPlane gives it (`-s <uuid>`), a relaunch takes it up (`-r <id>`) and the folder's latest is `-c`.
//! All from Grok Build's open documentation (`docs/user-guide`, 14-headless-mode and 22-permissions-and-safety), whose
//! flags the TUI takes as well as headless runs. Its tools, role and state hooks wait for a one-time registration the
//! person agrees to, as Gemini's extension does: Grok Build has no per-launch file for an MCP server (the
//! `GROK_CONFIG` overlay drops `mcp_servers`), but it expands `${VAR}` in a registered server's `url` and headers (and
//! in an http hook's `url`) from the terminal's environment, so a static entry in `~/.grok` can take each launch's
//! values. The table's cells say each route (`tools`, `activity`, `waiting`); none is built, and until then it cannot
//! carry a Fleet. Its read-only rail is `--sandbox read-only` (Linux and macOS only): on Windows its `--deny` rules
//! cannot spare dummyPlane's own server from a deny of MCP tools, so the rail would leave a user's servers open.

use super::{CliAdapter, NO_TOOLS_YET, no_fleet, no_pick, uuid_session_id};
use crate::error::AppResult;
use crate::pty::shell::{
    Agent, AgentHooks, ClaudeMode, Effort, Permission, ShellSyntax, SpawnSpec, binary,
    checked_model, quote,
};

pub struct Grok;

/// Every permission is written in full, Ask included, so that nothing a person's own settings say loosens it: Ask is its
/// default mode, Edits lets file edits go ahead, Work is always-approve (`bypassPermissions`).
fn permission_mode(permission: Permission) -> &'static str {
    match permission {
        // Plan and auto, a chat's modes in its terminal view, are Claude's alone: never more than Ask and Edits here.
        Permission::Ask | Permission::Plan => "default",
        Permission::Edits | Permission::Auto => "acceptEdits",
        Permission::Work => "bypassPermissions",
    }
}

/// A push stays out of any permission it is given: deny rules win over every mode, always-approve's included. Git's own
/// stop (`NO_PUSH_ENV`, which every launch with a permission gets) stands behind it.
const NO_PUSH_RULES: [&str; 2] = ["Bash(git push)", "Bash(git push *)"];

/// The levels `--effort` takes on every model that has them (a model accepts the ones its menu advertises); `ultra` is
/// Codex's alone.
fn effort_level(effort: Effort) -> Option<&'static str> {
    match effort {
        Effort::Low => Some("low"),
        Effort::Medium => Some("medium"),
        Effort::High => Some("high"),
        Effort::Xhigh => Some("xhigh"),
        Effort::Max => Some("max"),
        Effort::Ultra => None,
    }
}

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
        if let Some(level) = launch.effort.and_then(effort_level) {
            line.push_str(&format!(" --effort {level}"));
        }
        if let Some(permission) = launch.permission {
            line.push_str(&format!(
                " --permission-mode {}",
                permission_mode(permission)
            ));
            for rule in NO_PUSH_RULES {
                line.push_str(&format!(" --deny {}", quote(syntax, rule)));
            }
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
        &[
            "model",
            "effort",
            "permission",
            "sessionId",
            "resume",
            "continue",
        ]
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
    fn every_permission_is_written_in_full_with_the_deny_rules_that_keep_a_push_out() {
        let deny = " --deny 'Bash(git push)' --deny 'Bash(git push *)'";
        for (permission, mode) in [
            ("ask", "default"),
            ("edits", "acceptEdits"),
            ("work", "bypassPermissions"),
            // A chat's modes, never more than Ask and Edits.
            ("plan", "default"),
            ("auto", "acceptEdits"),
        ] {
            assert_eq!(
                line(json!({ "permission": permission }))
                    .unwrap()
                    .as_deref(),
                Some(format!("grok --permission-mode {mode}{deny}").as_str()),
                "{permission}"
            );
        }
        // None given: Grok's own settings, no flag and no rule.
        assert_eq!(line(json!({})).unwrap().as_deref(), Some("grok"));
    }

    #[test]
    fn takes_the_effort_its_menu_has_and_leaves_codex_s_ultra_off() {
        for (effort, level) in [
            ("low", "low"),
            ("medium", "medium"),
            ("high", "high"),
            ("xhigh", "xhigh"),
            ("max", "max"),
        ] {
            assert_eq!(
                line(json!({ "effort": effort })).unwrap().as_deref(),
                Some(format!("grok --effort {level}").as_str())
            );
        }
        assert_eq!(
            line(json!({ "effort": "ultra" })).unwrap().as_deref(),
            Some("grok")
        );
    }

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
