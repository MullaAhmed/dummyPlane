//! Gemini CLI. Built from its documentation (v0.73.0), not run: Gemini is not installed on the build machine, so every
//! flag below is unverified until someone with a Gemini licence runs it (AN-24).
//!
//! What a launch can give it is its per-launch flags: the permission (`--approval-mode`), the model (`-m`) and the folders
//! it may work in (`--include-directories`). Its tools, role and hooks need the dummyPlane extension in
//! `~/.gemini/extensions`, which the person agrees to once (AN-23: not built), so until then it cannot carry a Fleet.
//! Its conversation is the one session id (AN-3b): a new one is started on the id dummyPlane gives it
//! (`--session-id <id>`), a relaunch takes it up again (`--resume <id>`) and the latest of the folder is
//! `--resume latest`. The three are exclusive in Gemini, so a line carries one. `--skip-trust` waits for a launch
//! that says it was started by an agent.

use super::{CliAdapter, NO_SERVER, NOT_WRITTEN, no_fleet, no_pick, typed_session_id};
use crate::error::AppResult;
use crate::pty::shell::{
    Agent, AgentHooks, ClaudeMode, Permission, ShellSyntax, SpawnSpec, binary, checked_model,
    quote, usable_add_dir,
};

pub struct Gemini;

/// Whether the read-only rail has yet to be run on Gemini itself (AN-24): built from its documentation, so a Fleet or a
/// Manager is not started on it. The table's `readOnly` cell says `unverified` for as long as this holds
/// (`parity.rs` holds the two to each other); the person who runs the spike changes both.
pub const RAIL_UNVERIFIED: bool = true;

const RAIL_NOT_RUN: &str = "its read-only rail is built from Gemini's documentation and has not been run on it yet (AN-24)";

/// Every permission is written in full, Ask included, so that nothing a person's own settings say loosens it.
/// Work is `yolo`: a push is stopped by git itself (`NO_PUSH_ENV`, which every launch with a permission gets).
fn approval_mode(permission: Permission) -> &'static str {
    match permission {
        // Plan and auto, a chat's modes in its terminal view, are Claude's alone: never more than Ask and Edits here.
        Permission::Ask | Permission::Plan => "default",
        Permission::Edits | Permission::Auto => "auto_edit",
        Permission::Work => "yolo",
    }
}

impl CliAdapter for Gemini {
    fn label(&self) -> &'static str {
        "Gemini"
    }

    fn command(
        &self,
        spec: &SpawnSpec,
        syntax: ShellSyntax,
        hooks: &AgentHooks,
    ) -> AppResult<Option<String>> {
        let mut line = binary(Agent::Gemini).to_string();
        let Some(launch) = spec.launch.as_ref() else {
            return Ok(Some(line));
        };
        // The extension carries dummyPlane's tools, its role and its hooks, with the values of this launch in the
        // terminal's environment. It is linked once, with the person's yes: without it Gemini runs on its flags alone.
        if hooks.gemini_extension {
            line.push_str(&format!(" -e {}", crate::agents::gemini_extension::NAME));
        }
        // The rail of a Fleet or a Manager: an admin policy denying every tool but the ones that read and dummyPlane's own.
        if let Some(policy) = hooks.gemini_policy.as_deref() {
            line.push_str(&format!(
                " --admin-policy {}",
                quote(syntax, &policy.to_string_lossy())
            ));
        }
        if let Some(permission) = launch.permission {
            line.push_str(&format!(" --approval-mode {}", approval_mode(permission)));
        }
        if let Some(model) = launch.model.as_deref() {
            line.push_str(&format!(" -m {}", quote(syntax, checked_model(model)?)));
        }
        // One flag, the folders separated by commas: a folder with a comma in its name cannot be told apart, so it is left out.
        let dirs: Vec<&str> = launch
            .add_dirs
            .iter()
            .map(String::as_str)
            .filter(|dir| {
                let usable = usable_add_dir(dir) && !dir.contains(',');
                if !usable {
                    log::warn!("--include-directories left out, not a usable folder: {dir:?}");
                }
                usable
            })
            .collect();
        if !dirs.is_empty() {
            line.push_str(&format!(
                " --include-directories {}",
                quote(syntax, &dirs.join(","))
            ));
        }
        // A folder an agent opened is trusted by the person who asked for it: nobody is there to answer the question.
        if launch.by_agent {
            line.push_str(" --skip-trust");
        }
        match (
            launch.mode,
            launch.session_id.as_deref().filter(|id| !id.is_empty()),
        ) {
            (ClaudeMode::Continue, _) => line.push_str(" --resume latest"),
            (ClaudeMode::Resume, Some(id)) => {
                line.push_str(&format!(" --resume {}", typed_session_id(id)?));
            }
            (ClaudeMode::New, Some(id)) => {
                line.push_str(&format!(" --session-id {}", typed_session_id(id)?));
            }
            // Nothing to take up: it starts a conversation of its own.
            (ClaudeMode::Resume, None) | (ClaudeMode::New, None) => {}
        }
        Ok(Some(line))
    }

    fn fleet_ready(&self, hooks: &AgentHooks, server_running: bool) -> Result<(), String> {
        if RAIL_UNVERIFIED {
            return no_fleet(self.label(), RAIL_NOT_RUN);
        }
        rail_ready(hooks, server_running)
    }

    fn pick_ready(&self, picked: bool, _hooks: &AgentHooks) -> Result<(), String> {
        no_pick(picked, self.label())
    }

    fn interrupt(&self) -> Option<&'static [u8]> {
        Some(b"\x1b")
    }

    fn delivers(&self) -> &'static [&'static str] {
        &[
            "permission",
            "model",
            "addDirs",
            "sessionId",
            "resume",
            "continue",
            "tools",
            "role",
            "readOnly",
            "instructions",
        ]
    }
}

/// What a Fleet or a Manager on Gemini needs written once its rail is verified: the extension (tools, role), the
/// policy file, and no system policy that would make Gemini ignore it.
fn rail_ready(hooks: &AgentHooks, server_running: bool) -> Result<(), String> {
    if !server_running {
        return Err(NO_SERVER.to_string());
    }
    if let Some(cause) = &hooks.rail_blocked {
        return Err(cause.clone());
    }
    if hooks.gemini_extension && hooks.gemini_policy.is_some() {
        Ok(())
    } else {
        Err(NOT_WRITTEN.to_string())
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::pty::shell::ShellKind;

    fn line(launch: serde_json::Value, syntax: ShellSyntax) -> String {
        let spec: SpawnSpec = serde_json::from_value(json!({
            "cwd": "C:/work", "shell": "powershell", "agent": "gemini", "command": "", "launch": launch,
        }))
        .unwrap();
        assert_eq!(spec.shell, ShellKind::PowerShell);
        Gemini
            .command(&spec, syntax, &AgentHooks::default())
            .unwrap()
            .unwrap()
    }

    fn abs(rest: &str) -> String {
        if cfg!(windows) {
            format!("C:/{rest}")
        } else {
            format!("/{rest}")
        }
    }

    #[test]
    fn a_launch_that_asks_nothing_is_started_by_its_name() {
        assert_eq!(
            line(
                json!({ "mode": "new", "role": "agent", "title": "Agent" }),
                ShellSyntax::PowerShell
            ),
            "gemini"
        );
    }

    #[test]
    fn each_permission_is_written_in_full_and_ask_loosens_nothing() {
        for (permission, mode) in [
            ("ask", "default"),
            ("edits", "auto_edit"),
            ("work", "yolo"),
            // A chat's modes, never more than Ask and Edits.
            ("plan", "default"),
            ("auto", "auto_edit"),
        ] {
            assert_eq!(
                line(json!({ "permission": permission }), ShellSyntax::PowerShell),
                format!("gemini --approval-mode {mode}")
            );
        }
    }

    #[test]
    fn the_model_is_checked_and_quoted_and_a_bad_one_stops_the_launch() {
        assert_eq!(
            line(
                json!({ "model": "gemini-2.5-pro" }),
                ShellSyntax::PowerShell
            ),
            "gemini -m 'gemini-2.5-pro'"
        );
        let spec: SpawnSpec = serde_json::from_value(json!({
            "cwd": "C:/work", "shell": "powershell", "agent": "gemini", "command": "",
            "launch": { "model": "x; rm -rf /" },
        }))
        .unwrap();
        assert!(
            Gemini
                .command(&spec, ShellSyntax::PowerShell, &AgentHooks::default())
                .is_err()
        );
    }

    #[test]
    fn its_folders_go_in_one_flag_and_an_unusable_one_is_left_out() {
        let (a, b) = (abs("scratch/a"), abs("scratch/b"));
        assert_eq!(
            line(
                json!({ "addDirs": [a, b, "relative/dir", abs("with,comma"), ""] }),
                ShellSyntax::PowerShell
            ),
            format!("gemini --include-directories '{a},{b}'")
        );
    }

    const SESSION: &str = "00000000-0000-4000-8000-000000000003";

    #[test]
    fn a_new_conversation_is_started_on_the_id_it_is_given() {
        assert_eq!(
            line(
                json!({ "mode": "new", "sessionId": SESSION }),
                ShellSyntax::PowerShell
            ),
            format!("gemini --session-id {SESSION}")
        );
    }

    #[test]
    fn a_relaunch_takes_the_conversation_up_and_the_latest_is_asked_by_its_word() {
        assert_eq!(
            line(
                json!({ "mode": "resume", "sessionId": SESSION }),
                ShellSyntax::PowerShell
            ),
            format!("gemini --resume {SESSION}")
        );
        // The three flags of a conversation are exclusive in Gemini: the latest carries no id.
        assert_eq!(
            line(
                json!({ "mode": "continue", "sessionId": SESSION }),
                ShellSyntax::PowerShell
            ),
            "gemini --resume latest"
        );
    }

    #[test]
    fn nothing_to_take_up_starts_a_conversation_of_its_own() {
        assert_eq!(
            line(json!({ "mode": "resume" }), ShellSyntax::PowerShell),
            "gemini"
        );
        assert_eq!(
            line(
                json!({ "mode": "resume", "sessionId": "" }),
                ShellSyntax::PowerShell
            ),
            "gemini"
        );
    }

    #[test]
    fn an_id_that_a_shell_could_read_stops_the_launch() {
        for bad in ["a b", "x;calc", "$(calc)", "../x", "a\"b"] {
            let spec: SpawnSpec = serde_json::from_value(json!({
                "cwd": "C:/work", "shell": "powershell", "agent": "gemini", "command": "",
                "launch": { "mode": "resume", "sessionId": bad },
            }))
            .unwrap();
            assert!(
                Gemini
                    .command(&spec, ShellSyntax::PowerShell, &AgentHooks::default())
                    .is_err(),
                "{bad}"
            );
        }
    }

    #[test]
    fn only_a_launch_an_agent_made_skips_the_trust_question() {
        assert_eq!(
            line(json!({ "byAgent": true }), ShellSyntax::PowerShell),
            "gemini --skip-trust"
        );
        // By hand it is left to the person, as Claude's is.
        assert_eq!(
            line(json!({ "byAgent": false }), ShellSyntax::PowerShell),
            "gemini"
        );
    }

    #[test]
    fn the_whole_line_reads_in_that_order() {
        let a = abs("scratch/a");
        assert_eq!(
            line(
                json!({ "permission": "edits", "model": "flash", "addDirs": [a], "mode": "resume", "sessionId": SESSION }),
                ShellSyntax::PowerShell
            ),
            format!(
                "gemini --approval-mode auto_edit -m 'flash' --include-directories '{a}' --resume {SESSION}"
            )
        );
    }

    fn rail_hooks() -> AgentHooks {
        AgentHooks {
            gemini_extension: true,
            gemini_policy: Some(std::path::PathBuf::from("C:/data/mcp/n1.toml")),
            ..AgentHooks::default()
        }
    }

    #[test]
    fn the_rail_is_one_admin_policy_flag_after_the_extension_and_never_without_a_file() {
        let spec: SpawnSpec = serde_json::from_value(json!({
            "cwd": "C:/work", "shell": "powershell", "agent": "gemini", "command": "",
            "launch": { "mode": "new", "role": "orchestrator", "permission": "ask" },
        }))
        .unwrap();
        let with = Gemini
            .command(&spec, ShellSyntax::PowerShell, &rail_hooks())
            .unwrap()
            .unwrap();
        assert_eq!(
            with,
            "gemini -e dummyplane --admin-policy 'C:/data/mcp/n1.toml' --approval-mode default"
        );
        // No file written: no flag, so no claim of a rail.
        let without = Gemini
            .command(&spec, ShellSyntax::PowerShell, &AgentHooks::default())
            .unwrap()
            .unwrap();
        assert!(!without.contains("--admin-policy"), "{without}");
    }

    #[test]
    fn a_fleet_is_not_started_on_gemini_while_its_rail_is_unverified_and_says_why() {
        const { assert!(RAIL_UNVERIFIED) };
        let cause = Gemini.fleet_ready(&rail_hooks(), true).unwrap_err();
        assert!(
            cause.starts_with("Gemini cannot run a Fleet or a Manager: "),
            "{cause}"
        );
        assert!(cause.contains("read-only rail"), "{cause}");
        assert!(cause.contains("AN-24"), "{cause}");
    }

    #[test]
    fn once_verified_a_fleet_needs_the_server_the_extension_and_the_policy_and_no_system_policy() {
        assert_eq!(rail_ready(&rail_hooks(), true), Ok(()));
        assert!(
            rail_ready(&rail_hooks(), false)
                .unwrap_err()
                .contains("server")
        );
        let no_policy = AgentHooks {
            gemini_policy: None,
            ..rail_hooks()
        };
        assert_eq!(rail_ready(&no_policy, true), Err(NOT_WRITTEN.to_string()));
        let no_extension = AgentHooks {
            gemini_extension: false,
            ..rail_hooks()
        };
        assert_eq!(
            rail_ready(&no_extension, true),
            Err(NOT_WRITTEN.to_string())
        );
        let blocked = AgentHooks {
            gemini_policy: None,
            rail_blocked: Some("a system policy".into()),
            ..rail_hooks()
        };
        assert_eq!(
            rail_ready(&blocked, true),
            Err("a system policy".to_string())
        );
    }
}
