//! The engine's own tools in its chats (its server `t3-code`), which it lets every agent use unasked, whatever the
//! chat's mode (run on the engine, 0.1.16, 2026-12-20). Judged here, before each call:
//!
//! - **refused:** what acts on other chats, makes a worktree, starts or schedules work, loads a web page or changes a
//!   setting. dummyPlane has its own tool for each that matters (`spawn_agent`, `message_agent`, `read_agent`,
//!   `make_worktree`), which keep to the person's links, seats and folders;
//! - **asked of the person alone** (`GUARD_MARKER`: no Decider, no parent may say yes): what writes on GitHub or Linear
//!   under their name, and any tool on no list, so that a new engine cannot add a silent one;
//! - **free:** what only reads the project and its issues, or labels the chat itself.
//!
//! Its browser's tools (`preview_*`, `t3_preview_close`) are `browser_guard`'s. The engine gives them to a chat only where
//! its project has the browser on.

use serde_json::{Value, json};

use super::delete_guard::GUARD_MARKER;
use super::full_auto::Judged;

const SERVER: &str = "mcp__t3-code__";

/// The hook's matcher for these tools.
pub const MATCHER: &str = "mcp__t3-code__.*";

/// Refused, with what to use in their place.
const REFUSED: [(&str, &[&str]); 5] = [
    (
        "use dummyPlane's spawn_agent to start an agent",
        &[
            "create_threads",
            "delegate_task",
            "t3_thread_launch",
            "t3_thread_import",
            "t3_workflow",
            "write_pull_request_guides",
        ],
    ),
    (
        "use dummyPlane's linked_agents, message_agent and read_agent: they reach the agents the user linked to this one",
        &[
            "t3_thread_list",
            "t3_thread_read",
            "t3_thread_search",
            "t3_thread_wait",
            "t3_thread_send",
            "t3_thread_send_attachments",
            "t3_thread_interrupt",
            "t3_thread_force_stop",
            "t3_thread_transfer",
            "t3_pending_request",
            "t3_queue",
        ],
    ),
    (
        "use dummyPlane's make_worktree: every worktree of a project stands in one folder",
        &["t3_worktree_handoff"],
    ),
    (
        "it is the user's to do, in the app",
        &[
            "t3_thread_organize",
            "t3_thread_configure",
            "schedule_task",
            "delete_scheduled_task",
            "run_scheduled_task_now",
            "pull_request_merge",
            "t3_project_create",
            "t3_project_update",
            "t3_project_delete",
            "t3_project_clone",
            "t3_environment_preferences_update",
            "t3_environment_link",
            "t3_environment_unlink",
            "t3_mcp_server_update",
            "t3_theme_set",
            "t3_feedback",
        ],
    ),
    (
        "this chat has no device, and no page of its own to draw",
        &[
            "html_preview",
            "html_render",
            "device_list",
            "device_open",
            "device_screenshot",
            "device_close",
        ],
    ),
];

/// Whole families refused, whatever an engine adds to them.
const REFUSED_FAMILIES: [&str; 2] = ["device_", "html_"];

/// They read, or touch the chat's own labels and tasks.
const FREE: [&str; 38] = [
    "t3_preview_list",
    "orchestrator_capabilities",
    "t3_environment_read",
    "t3_environment_links",
    "t3_mcp_servers_read",
    "t3_project_list",
    "t3_project_read",
    "t3_worktree_list",
    "t3_worktree_status",
    "t3_theme_read",
    "list_scheduled_tasks",
    "list_issues",
    "read_issue",
    "list_thread_issues",
    "list_thread_pull_requests",
    "pull_request_read",
    "pull_request_list",
    "ci_logs",
    "read_pull_request_guide",
    "t3_thread_handoff",
    "request_secret",
    "t3_thread_update",
    "t3_thread_group",
    "link_issue",
    "unlink_issue",
    "link_pull_requests",
    "unlink_pull_requests",
    "watch_pull_request",
    "unwatch_pull_request",
    "send_to_user",
    "t3_attachment_prepare_upload",
    "t3_attachment_discard",
    "task_status",
    "task_cancel",
    "t3_workflow_stop",
    "t3_background_wait",
    "t3_submit_output",
    "tool_search",
];

/// The refused tools as a settings file's `permissions.deny` names them: the agent is not even shown them, and they
/// stay refused should the hook not answer.
pub fn denied() -> Vec<String> {
    denied_with(crate::browser::native_on())
}

/// The engine's own browser's tools: refused while the built-in browser (`crate::browser`) is on, whose `browser_*`
/// tools of the dummyplane server take their place. Not offered to the model at all, as every tool denied here.
const ENGINE_BROWSER: [&str; 2] = ["preview_*", "t3_preview_*"];

pub(crate) fn denied_with(native_browser: bool) -> Vec<String> {
    let engine_browser = ENGINE_BROWSER
        .iter()
        .filter(|_| native_browser)
        .map(|family| format!("{SERVER}{family}"));
    REFUSED
        .iter()
        .flat_map(|(_, tools)| tools.iter())
        .map(|tool| format!("{SERVER}{tool}"))
        .chain(
            REFUSED_FAMILIES
                .iter()
                .map(|family| format!("{SERVER}{family}*")),
        )
        .chain(engine_browser)
        .collect()
}

/// The most of a tool's input shown to the person who is asked about it.
const MAX_GIVEN: usize = 6_000;

/// What the agent gives the tool, for the person to read before they answer: the engine's approval shows the reason
/// alone for a tool that is no command. Cut in its middle, and said so, when it is very long.
pub(super) fn given(tool: &str, input: &Value) -> String {
    let text = serde_json::to_string_pretty(input).unwrap_or_default();
    let count = text.chars().count();
    if count <= MAX_GIVEN {
        return format!("{tool} {text}");
    }
    let head: String = text.chars().take(MAX_GIVEN / 2).collect();
    let tail: String = text.chars().skip(count - MAX_GIVEN / 2).collect();
    let left = count - MAX_GIVEN;
    format!("{tool} {head}\n[… {left} characters left out here …]\n{tail}")
}

/// What the hook of a call gets back; none for a tool that is not the engine's, or is free.
pub fn pre_tool_use(json: &Value) -> Option<Value> {
    let tool = json["tool_name"].as_str()?.strip_prefix(SERVER)?;
    if FREE.contains(&tool) {
        return None;
    }
    let instead = REFUSED
        .iter()
        .find(|(_, tools)| tools.contains(&tool))
        .map(|(instead, _)| *instead)
        .or_else(|| {
            REFUSED_FAMILIES
                .iter()
                .any(|family| tool.starts_with(family))
                .then_some("this chat has no device, and no page of its own to draw")
        });
    let (decision, reason) = match instead {
        Some(instead) => (
            "deny",
            format!("In dummyPlane, {tool} is refused: {instead}."),
        ),
        None => (
            "ask",
            format!(
                "{GUARD_MARKER} {tool} is a tool of the engine that acts outside this chat, in the user's name where it writes on GitHub or Linear: only the user allows it, each time.\n\n{}",
                given(tool, &json["tool_input"])
            ),
        ),
    };
    Some(json!({
        "hookSpecificOutput": {
            "hookEventName": "PreToolUse",
            "permissionDecision": decision,
            "permissionDecisionReason": reason,
        }
    }))
}

/// The engine's tools that post on GitHub or Linear in the person's name: what Full auto lets through, written down.
pub const FORGE: [&str; 8] = [
    "create_issue",
    "comment_on_issue",
    "set_issue_state",
    "pull_request_create",
    "pull_request_update",
    "pull_request_respond",
    "pull_request_review",
    "ci_rerun",
];

/// What the hook of a call gets back while Full auto applies to its chat: a post on GitHub or Linear goes on and is
/// written down; a tool on no list is refused (a later engine's, which nobody weighed); a refused one stays refused.
pub fn pre_tool_use_full_auto(json: &Value) -> Judged {
    let Some(tool) = json["tool_name"]
        .as_str()
        .and_then(|tool| tool.strip_prefix(SERVER))
    else {
        return Judged::Go;
    };
    if FORGE.contains(&tool) {
        let given = given(tool, &json["tool_input"]);
        return Judged::Passed(format!("posted on GitHub or Linear in your name: {given}"));
    }
    match pre_tool_use(json) {
        Some(decision) => Judged::Decide(decision),
        None => Judged::Go,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn judged(tool: &str) -> (String, String) {
        let said = pre_tool_use(&json!({ "tool_name": tool, "tool_input": {} }));
        let part = |key: &str| {
            said.as_ref()
                .and_then(|said| said["hookSpecificOutput"][key].as_str())
                .unwrap_or_default()
                .to_string()
        };
        (part("permissionDecision"), part("permissionDecisionReason"))
    }

    #[test]
    fn what_acts_on_other_chats_or_starts_work_is_refused_and_the_agent_told_what_to_use() {
        for tool in ["t3_thread_send", "t3_thread_read", "t3_pending_request"] {
            let (decision, reason) = judged(&format!("{SERVER}{tool}"));
            assert_eq!(decision, "deny", "{tool}");
            assert!(reason.contains("message_agent"), "{reason}");
            // A refusal reaches only the agent: nothing to ask the person.
            assert!(!reason.contains(GUARD_MARKER), "{reason}");
        }
        assert!(
            judged(&format!("{SERVER}create_threads"))
                .1
                .contains("spawn_agent")
        );
        assert!(
            judged(&format!("{SERVER}t3_worktree_handoff"))
                .1
                .contains("make_worktree")
        );
        for tool in [
            "html_render",
            "schedule_task",
            "pull_request_merge",
            "device_tap",
        ] {
            assert_eq!(judged(&format!("{SERVER}{tool}")).0, "deny", "{tool}");
        }
    }

    #[test]
    fn what_writes_on_a_forge_or_is_on_no_list_is_asked_of_the_person_alone() {
        for tool in [
            "pull_request_create",
            "ci_rerun",
            "create_issue",
            "comment_on_issue",
            "a_tool_of_a_later_engine",
        ] {
            let (decision, reason) = judged(&format!("{SERVER}{tool}"));
            assert_eq!(decision, "ask", "{tool}");
            assert!(reason.starts_with(GUARD_MARKER), "{reason}");
            assert!(reason.contains(tool), "{reason}");
        }
    }

    #[test]
    fn the_person_reads_what_the_tool_is_given_and_is_told_when_it_is_cut() {
        let asked = |input: Value| {
            let said = pre_tool_use(
                &json!({ "tool_name": format!("{SERVER}create_issue"), "tool_input": input }),
            );
            said.unwrap()["hookSpecificOutput"]["permissionDecisionReason"]
                .as_str()
                .unwrap()
                .to_string()
        };
        let short = asked(json!({ "title": "Fix the login" }));
        let (why, what) = short.split_once("\n\n").unwrap();
        assert!(why.ends_with("each time."), "{why}");
        assert_eq!(what, "create_issue {\n  \"title\": \"Fix the login\"\n}");
        let long = asked(json!({ "body": format!("start{}end", "é".repeat(MAX_GIVEN)) }));
        assert!(long.contains("start") && long.contains("end"));
        assert!(long.contains("characters left out here"));
        assert!(long.chars().count() < MAX_GIVEN + 400);
    }

    #[test]
    fn what_only_reads_goes_on_and_no_other_server_is_judged() {
        for tool in [
            "t3_project_read",
            "list_issues",
            "send_to_user",
            "request_secret",
        ] {
            assert_eq!(judged(&format!("{SERVER}{tool}")).0, "", "{tool}");
        }
        for tool in [
            "Bash",
            "mcp__dummyplane__spawn_agent",
            "mcp__tickets__t3_thread_send",
        ] {
            assert_eq!(judged(tool).0, "", "{tool}");
        }
    }

    /// Full auto lets the posts on a forge through, written down; each is one the person is asked about today.
    #[test]
    fn full_auto_lets_forge_posts_through_and_refuses_a_tool_on_no_list() {
        for tool in FORGE {
            assert_eq!(judged(&format!("{SERVER}{tool}")).0, "ask", "{tool}");
            let said = pre_tool_use_full_auto(
                &json!({ "tool_name": format!("{SERVER}{tool}"), "tool_input": { "title": "x" } }),
            );
            assert!(
                matches!(&said, Judged::Passed(what) if what.contains(tool)),
                "{tool}: {said:?}"
            );
        }
        for tool in ["a_tool_of_a_later_engine", "t3_thread_send"] {
            let said = pre_tool_use_full_auto(
                &json!({ "tool_name": format!("{SERVER}{tool}"), "tool_input": {} }),
            );
            assert!(matches!(&said, Judged::Decide(_)), "{tool}: {said:?}");
        }
        assert_eq!(
            pre_tool_use_full_auto(&json!({ "tool_name": format!("{SERVER}list_issues") })),
            Judged::Go
        );
        assert_eq!(
            pre_tool_use_full_auto(&json!({ "tool_name": "Bash" })),
            Judged::Go
        );
    }

    #[test]
    fn no_tool_is_both_free_and_refused_and_each_refused_one_is_hidden_too() {
        let denied = denied();
        for (_, tools) in REFUSED {
            for tool in tools {
                assert!(!FREE.contains(tool), "{tool}");
                assert!(denied.contains(&format!("{SERVER}{tool}")), "{tool}");
            }
        }
        for free in FREE {
            assert!(
                !REFUSED_FAMILIES
                    .iter()
                    .any(|family| free.starts_with(family)),
                "{free}"
            );
        }
        assert!(denied.contains(&"mcp__t3-code__device_*".to_string()));
        // The browser's are the engine's own switch and `browser_guard`'s.
        assert!(!denied.iter().any(|tool| {
            tool.starts_with("mcp__t3-code__preview_")
                || tool.starts_with("mcp__t3-code__t3_preview_")
        }));
    }
}
