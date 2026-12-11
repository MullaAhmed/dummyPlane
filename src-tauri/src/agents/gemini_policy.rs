//! The read-only rail of a Gemini Fleet or Manager: a policy file given to Gemini with `--admin-policy <file>`.
//!
//! Built from Gemini CLI 0.73.0's policy engine documentation and `--admin-policy` option, not run: Gemini is not
//! installed on the build machine, so whether a rule holds, and whether dummyPlane's own tools still pass it, are the
//! questions of AN-24. Until they are answered the table marks the cell `unverified`, and no Fleet is offered on Gemini.
//!
//! What the file says, in the Admin tier (which no user, workspace, extension nor default rule outranks, `yolo`'s
//! allow-all and a person's "always allow" included):
//! - every tool is denied (`toolName = "*"`, priority 1);
//! - the tools that read are allowed (priority 10): the repository's files, the web, the todo list, a skill's text;
//! - dummyPlane's own server is allowed whole (`mcpName`, priority 20): its tools never ask. Its name holds no `_`
//!   (Gemini splits a tool's fully qualified name on the first one);
//! - a Fleet, which plans with the person, may ask them (`ask_user`): a Manager, who works at night, may not.
//!
//! A Fleet runs no command and writes no file, as Claude's does (`claude_settings::READ_ONLY_DENIED`): `run_shell_command`,
//! `write_file`, `replace` and `save_memory` (which writes `GEMINI.md`) stay denied by the first rule.
//!
//! Gemini ignores supplemental admin policies when its standard system folder holds any `.toml` file (so that a flag
//! cannot override a central policy): a Fleet then does not start (`system_policies`).

use std::io;
use std::path::{Path, PathBuf};

use super::gemini_extension::NAME as SERVER;
use crate::pty::shell::Role;

/// The tools of Gemini 0.73.0 that read: files, folders, the web, the todo list and a skill's own text.
pub const READ_TOOLS: [&str; 9] = [
    "glob",
    "grep_search",
    "list_directory",
    "read_file",
    "read_many_files",
    "google_web_search",
    "web_fetch",
    "write_todos",
    "activate_skill",
];

/// What a Fleet may ask the person with: its questions of the mission's plan.
pub const FLEET_ONLY_TOOL: &str = "ask_user";

/// The priorities, inside the Admin tier: the deny first, then what reads, then dummyPlane's own server.
pub const DENY_PRIORITY: u16 = 1;
pub const READ_PRIORITY: u16 = 10;
pub const SERVER_PRIORITY: u16 = 20;

const DENY_MESSAGE: &str = "A Fleet and its Manager read the repository and change nothing: open an agent with spawn_agent for that.";

/// What a rule applies to.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Target {
    /// `toolName = "*"`: every tool, MCP's included.
    Every,
    /// `toolName = [...]`: these built-in tools.
    Tools(Vec<&'static str>),
    /// `mcpName = "<server>"`: every tool of that MCP server.
    Server(&'static str),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Decision {
    Allow,
    Deny,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Rule {
    pub target: Target,
    pub decision: Decision,
    pub priority: u16,
    pub deny_message: Option<&'static str>,
}

/// The rules of a role's session: none for an agent, which has no rail.
pub fn rules(role: Role) -> Vec<Rule> {
    if !role.reads_only() {
        return Vec::new();
    }
    let mut out = vec![
        Rule {
            target: Target::Every,
            decision: Decision::Deny,
            priority: DENY_PRIORITY,
            deny_message: Some(DENY_MESSAGE),
        },
        Rule {
            target: Target::Tools(READ_TOOLS.to_vec()),
            decision: Decision::Allow,
            priority: READ_PRIORITY,
            deny_message: None,
        },
        Rule {
            target: Target::Server(SERVER),
            decision: Decision::Allow,
            priority: SERVER_PRIORITY,
            deny_message: None,
        },
    ];
    if role == Role::Fleet {
        out.push(Rule {
            target: Target::Tools(vec![FLEET_ONLY_TOOL]),
            decision: Decision::Allow,
            priority: READ_PRIORITY,
            deny_message: None,
        });
    }
    out
}

/// A TOML basic string: the characters its rules of ours can hold (quotes and backslashes are escaped).
fn toml_string(text: &str) -> String {
    let mut out = String::from("\"");
    for c in text.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            c if c.is_control() => out.push(' '),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

/// The policy file's text for a role: one `[[rule]]` per rule.
pub fn render(role: Role) -> String {
    let mut out = String::from(
        "# Written by dummyPlane for one Gemini session of a Fleet or a Manager; removed when it closes.\n",
    );
    for rule in rules(role) {
        out.push_str("\n[[rule]]\n");
        match &rule.target {
            Target::Every => out.push_str("toolName = \"*\"\n"),
            Target::Tools(names) => {
                let list: Vec<String> = names.iter().map(|name| toml_string(name)).collect();
                out.push_str(&format!("toolName = [{}]\n", list.join(", ")));
            }
            Target::Server(name) => out.push_str(&format!("mcpName = {}\n", toml_string(name))),
        }
        let decision = match rule.decision {
            Decision::Allow => "allow",
            Decision::Deny => "deny",
        };
        out.push_str(&format!("decision = \"{decision}\"\n"));
        out.push_str(&format!("priority = {}\n", rule.priority));
        if let Some(message) = rule.deny_message {
            out.push_str(&format!("denyMessage = {}\n", toml_string(message)));
        }
    }
    out
}

/// Whether a path can be given to `--admin-policy`: the flag takes a comma-separated list, so a path with a comma
/// is two, and one with a control character cannot be typed.
pub fn usable(path: &Path) -> bool {
    let text = path.to_string_lossy();
    !text.contains(',') && !text.chars().any(char::is_control)
}

/// The file of a node's policy beside its tools' files.
pub fn file_for(dir: &Path, node_id: &str) -> PathBuf {
    dir.join(format!("{node_id}.toml"))
}

/// Writes the role's policy; the file's path, or why it could not be written. An agent's has none.
pub fn write(dir: &Path, node_id: &str, role: Role) -> io::Result<Option<PathBuf>> {
    if !role.reads_only() {
        return Ok(None);
    }
    let path = file_for(dir, node_id);
    if !usable(&path) {
        return Err(io::Error::other(format!(
            "its path cannot be given to --admin-policy: {}",
            path.display()
        )));
    }
    std::fs::create_dir_all(dir)?;
    std::fs::write(&path, render(role))?;
    Ok(Some(path))
}

/// Gemini's standard system folder for admin policies, where it looks first.
pub fn system_dir() -> Option<PathBuf> {
    if cfg!(windows) {
        let base = std::env::var_os("ProgramData")
            .map_or_else(|| PathBuf::from("C:\\ProgramData"), PathBuf::from);
        Some(base.join("gemini-cli").join("policies"))
    } else if cfg!(target_os = "macos") {
        Some(PathBuf::from(
            "/Library/Application Support/GeminiCli/policies",
        ))
    } else {
        Some(PathBuf::from("/etc/gemini-cli/policies"))
    }
}

/// The `.toml` files of a folder: any of them makes Gemini ignore a supplemental admin policy.
pub fn policies_in(dir: &Path) -> Vec<PathBuf> {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut found: Vec<PathBuf> = entries
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| {
            path.extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("toml"))
        })
        .collect();
    found.sort();
    found
}

/// The system policy that would make Gemini ignore the rail, if there is one.
pub fn system_policies() -> Vec<PathBuf> {
    system_dir()
        .map(|dir| policies_in(&dir))
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn allowed(role: Role) -> Vec<String> {
        rules(role)
            .iter()
            .filter(|rule| rule.decision == Decision::Allow)
            .flat_map(|rule| match &rule.target {
                Target::Every => vec!["*".to_string()],
                Target::Tools(names) => names.iter().map(|name| name.to_string()).collect(),
                Target::Server(name) => vec![format!("mcp:{name}")],
            })
            .collect()
    }

    #[test]
    fn an_agent_has_no_rail_and_a_fleet_and_a_manager_deny_everything_first() {
        assert!(rules(Role::Agent).is_empty());
        assert!(
            render(Role::Agent)
                .lines()
                .all(|line| line.starts_with('#'))
        );
        for role in [Role::Fleet, Role::Manager] {
            let rules = rules(role);
            // The first rule denies every tool, lowest of all: what no rule allows is refused.
            assert_eq!(rules[0].target, Target::Every, "{role:?}");
            assert_eq!(rules[0].decision, Decision::Deny, "{role:?}");
            assert!(
                rules[0]
                    .deny_message
                    .is_some_and(|m| m.contains("spawn_agent")),
                "{role:?}"
            );
            let lowest = rules.iter().map(|rule| rule.priority).min().unwrap();
            assert_eq!(rules[0].priority, lowest);
            // Every other rule allows, above the deny.
            for rule in &rules[1..] {
                assert_eq!(rule.decision, Decision::Allow, "{role:?} {rule:?}");
                assert!(rule.priority > rules[0].priority, "{role:?} {rule:?}");
            }
        }
    }

    #[test]
    fn what_is_allowed_reads_and_never_writes_nor_runs_a_command() {
        let manager = allowed(Role::Manager);
        for tool in [
            "glob",
            "grep_search",
            "list_directory",
            "read_file",
            "read_many_files",
            "google_web_search",
            "web_fetch",
            "write_todos",
            "activate_skill",
        ] {
            assert!(manager.contains(&tool.to_string()), "{tool}");
        }
        for tool in [
            "run_shell_command",
            "write_file",
            "replace",
            "save_memory",
            "invoke_agent",
            "enter_plan_mode",
            "*",
        ] {
            assert!(
                !manager.contains(&tool.to_string()),
                "{tool} must stay denied"
            );
        }
        // The one server allowed whole is dummyPlane's, under the name its extension gives it.
        assert_eq!(
            manager
                .iter()
                .filter(|name| name.starts_with("mcp:"))
                .collect::<Vec<_>>(),
            ["mcp:dummyplane"]
        );
        assert!(
            !SERVER.contains('_'),
            "Gemini splits a tool's name on the first underscore"
        );
    }

    #[test]
    fn only_a_fleet_may_ask_the_person_a_question() {
        assert!(allowed(Role::Fleet).contains(&"ask_user".to_string()));
        assert!(!allowed(Role::Manager).contains(&"ask_user".to_string()));
        // Otherwise the two are alike.
        let mut fleet = allowed(Role::Fleet);
        fleet.retain(|name| name != "ask_user");
        assert_eq!(fleet, allowed(Role::Manager));
    }

    #[test]
    fn the_priorities_stay_inside_what_a_rule_may_hold_and_order_the_three_levels() {
        const { assert!(DENY_PRIORITY < READ_PRIORITY && READ_PRIORITY < SERVER_PRIORITY) };
        const { assert!(SERVER_PRIORITY <= 999) };
        for role in [Role::Fleet, Role::Manager] {
            assert!(rules(role).iter().all(|rule| rule.priority <= 999));
        }
    }

    #[test]
    fn the_file_is_the_rules_in_gemini_s_toml() {
        let text = render(Role::Manager);
        assert!(text.starts_with("# Written by dummyPlane"));
        assert_eq!(text.matches("[[rule]]").count(), 3);
        assert!(
            text.contains("toolName = \"*\"\ndecision = \"deny\"\npriority = 1\ndenyMessage = \"")
        );
        assert!(text.contains("toolName = [\"glob\", \"grep_search\", \"list_directory\", \"read_file\", \"read_many_files\", \"google_web_search\", \"web_fetch\", \"write_todos\", \"activate_skill\"]\ndecision = \"allow\"\npriority = 10\n"));
        assert!(text.contains("mcpName = \"dummyplane\"\ndecision = \"allow\"\npriority = 20\n"));
        // A Fleet adds its question tool, as a rule of its own.
        let fleet = render(Role::Fleet);
        assert_eq!(fleet.matches("[[rule]]").count(), 4);
        assert!(fleet.contains("toolName = [\"ask_user\"]\ndecision = \"allow\"\npriority = 10\n"));
        assert!(!text.contains("ask_user"));
        // No quote nor backslash is left loose in a message.
        assert!(!text.contains("\\\\"));
        assert_eq!(toml_string("a\"b\\c\nd"), "\"a\\\"b\\\\c d\"");
    }

    #[test]
    fn it_is_written_for_a_fleet_and_a_manager_alone_and_only_at_a_path_the_flag_can_take() {
        let tmp = tempfile::tempdir().unwrap();
        assert_eq!(write(tmp.path(), "n1", Role::Agent).unwrap(), None);
        assert!(!file_for(tmp.path(), "n1").exists());
        let path = write(tmp.path(), "n1", Role::Fleet).unwrap().unwrap();
        assert_eq!(path, tmp.path().join("n1.toml"));
        assert_eq!(std::fs::read_to_string(&path).unwrap(), render(Role::Fleet));
        // A folder with a comma in its name would be two policies to the flag: refused, nothing written.
        let odd = tmp.path().join("a,b");
        let err = write(&odd, "n2", Role::Manager).unwrap_err().to_string();
        assert!(err.contains("--admin-policy"), "{err}");
        assert!(!odd.exists());
        assert!(usable(Path::new("C:/data/mcp/n1.toml")));
        assert!(!usable(Path::new("C:/data,x/n1.toml")));
    }

    #[test]
    fn a_system_policy_folder_with_a_toml_file_is_told_and_one_without_is_not() {
        let tmp = tempfile::tempdir().unwrap();
        assert!(policies_in(&tmp.path().join("missing")).is_empty());
        assert!(policies_in(tmp.path()).is_empty());
        std::fs::write(tmp.path().join("notes.txt"), "x").unwrap();
        assert!(policies_in(tmp.path()).is_empty());
        std::fs::write(tmp.path().join("corp.TOML"), "x").unwrap();
        std::fs::write(tmp.path().join("a.toml"), "x").unwrap();
        let found = policies_in(tmp.path());
        assert_eq!(found.len(), 2);
        assert!(found[0].ends_with("a.toml"));
        assert!(
            system_dir().is_some_and(|dir| dir.to_string_lossy().to_lowercase().contains("gemini"))
        );
    }
}
