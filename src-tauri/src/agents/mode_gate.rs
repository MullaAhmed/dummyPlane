//! A stricter mode picked while a chat was at work. The engine ends the run of a chat whose mode it changes, so until
//! the chat rests its calls are held here to the new one. It only ever asks or refuses more.

use serde::Deserialize;
use serde_json::{Value, json};

/// The stricter modes a chat can be held to.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Held {
    Plan,
    Asks,
    Edits,
}

/// The calls a kit's hook hears for this, beside the shells: the engine's own tools are heard already, and
/// dummyPlane's run unasked in every mode.
pub const MATCHER: &str = "Edit|MultiEdit|Write|NotebookEdit|Monitor|WebFetch|WebSearch|mcp__(?!t3-code__|dummyplane__).*";

const WRITES: [&str; 4] = ["Edit", "MultiEdit", "Write", "NotebookEdit"];
const REACHES: [&str; 5] = ["Bash", "PowerShell", "Monitor", "WebFetch", "WebSearch"];

/// What the hook of a call gets back while its chat is held; none for a call the mode leaves alone.
pub fn pre_tool_use(json: &Value, held: Held) -> Option<Value> {
    let tool = json["tool_name"].as_str()?;
    let writes = WRITES.contains(&tool);
    let outside = tool.starts_with("mcp__")
        && !tool.starts_with("mcp__dummyplane__")
        && !tool.starts_with("mcp__t3-code__");
    // A tool nobody has named that is given a command runs one as a shell does.
    let reaches = REACHES.contains(&tool) || !json["tool_input"]["command"].is_null();
    if !writes && !reaches && !outside {
        return None;
    }
    let (decision, reason) = match held {
        Held::Edits if writes => return None,
        Held::Plan if writes => (
            "deny",
            "The user switched this chat to plan mode: nothing is written until they approve a plan. Say what you would change instead.",
        ),
        _ => (
            "ask",
            "The user switched this chat to a stricter mode while it worked: this call asks first.",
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

#[cfg(test)]
mod tests {
    use super::*;

    fn decided(tool: &str, held: Held) -> Option<String> {
        pre_tool_use(&json!({ "tool_name": tool }), held)?["hookSpecificOutput"]["permissionDecision"]
            .as_str()
            .map(str::to_string)
    }

    #[test]
    fn a_held_chat_asks_for_what_its_new_mode_would() {
        for tool in [
            "Write",
            "Edit",
            "Bash",
            "PowerShell",
            "Monitor",
            "WebFetch",
            "mcp__tracker__create",
        ] {
            assert_eq!(decided(tool, Held::Asks).as_deref(), Some("ask"), "{tool}");
        }
        let unnamed = json!({ "tool_name": "ANewTool", "tool_input": { "command": "ls" } });
        assert!(pre_tool_use(&unnamed, Held::Plan).is_some());
        assert_eq!(decided("Write", Held::Edits), None);
        assert_eq!(decided("Bash", Held::Edits).as_deref(), Some("ask"));
        assert_eq!(decided("Write", Held::Plan).as_deref(), Some("deny"));
        assert_eq!(decided("Bash", Held::Plan).as_deref(), Some("ask"));
    }

    #[test]
    fn reads_and_dummyplane_s_own_tools_are_left_alone() {
        for tool in [
            "Read",
            "Grep",
            "mcp__dummyplane__report",
            "mcp__t3-code__t3_thread_list",
        ] {
            assert_eq!(decided(tool, Held::Plan), None, "{tool}");
        }
    }
}
