//! Holds `src/agents/capabilities.json` and the adapters to each other: a cell marked `built` must be something an
//! adapter really does, and an adapter that does something must be marked. A JSON edit that claims more than the
//! code does fails `cargo test`, and so does code that does more than the table says.

use std::collections::BTreeSet;
use std::path::PathBuf;

use serde_json::{Value, json};

use super::adapter;
use crate::agents::{CATALOG, claude_settings};
use crate::pty::shell::{
    Agent, AgentHooks, ClaudeLaunch, CodexLaunch, Effort, OllamaLaunch, OllamaMode, Permission,
    Role, ShellKind, ShellSyntax, SpawnSpec, agent_command, binary, fleet_tools,
    interrupt_sequence, pick_applied,
};

const TABLE: &str = include_str!("../../../../src/agents/capabilities.json");

/// The cells a launch can deliver and the adapters list in `delivers`: the flags and files of the line, and what
/// `hooks_for` writes for it. The others (the screen readers, usage, the hooks server's routes, the commands) are
/// done by other code and pinned by their own tests.
const LAUNCH_CELLS: [&str; 13] = [
    "tools",
    "role",
    "readOnly",
    "permission",
    "sessionId",
    "resume",
    "continue",
    "model",
    "effort",
    "addDirs",
    "extras",
    "instructions",
    "accounts",
];

/// What a Fleet or a Manager needs of its CLI (`src/agents/capabilities.ts`, `FLEET_NEEDS`).
const FLEET_NEEDS: [&str; 5] = ["tools", "role", "readOnly", "permission", "ready"];

const SESSION: &str = "00000000-0000-4000-8000-000000000001";

fn table() -> Value {
    serde_json::from_str(TABLE).expect("capabilities.json is JSON")
}

fn name_of(agent: Agent) -> String {
    serde_json::to_value(agent)
        .unwrap()
        .as_str()
        .unwrap()
        .to_string()
}

/// Whether the table marks the cell `unverified`: built from the CLI's documentation, not yet run on it.
fn unverified(table: &Value, agent: Agent, cell: &str) -> bool {
    table["agents"][name_of(agent)]["cells"][cell]["unverified"] == true
}

/// Whether the table marks the cell `built` for the agent, and says it is the CLI's own doing (`native`).
fn built(table: &Value, agent: Agent, cell: &str) -> (bool, bool) {
    let cell = &table["agents"][name_of(agent)]["cells"][cell];
    (
        cell["state"] == "built",
        cell["native"].as_bool().unwrap_or(false),
    )
}

fn kind_of(table: &Value, agent: Agent) -> String {
    table["agents"][name_of(agent)]["kind"]
        .as_str()
        .unwrap()
        .to_string()
}

fn spec(agent: Agent) -> SpawnSpec {
    SpawnSpec {
        cwd: "C:/work".to_string(),
        shell: ShellKind::PowerShell,
        agent,
        command: "run-it".to_string(),
        claude: None,
        codex: None,
        ollama: None,
        launch: None,
    }
}

fn claude(extra: Value) -> ClaudeLaunch {
    let mut launch = json!({ "mode": "new", "sessionId": SESSION, "title": "" });
    for (key, value) in extra.as_object().unwrap() {
        launch[key] = value.clone();
    }
    serde_json::from_value(launch).expect("a Claude launch")
}

/// Everything a launch can have written for it.
fn complete() -> AgentHooks {
    AgentHooks {
        claude_settings: Some(PathBuf::from("C:/data/hooks/n1.json")),
        codex_notify: Some("http://127.0.0.1:1/hook/codex/n1".to_string()),
        curl_config: Some(PathBuf::from("C:/data/hooks/curl.cfg")),
        mcp_config: Some(PathBuf::from("C:/data/mcp/n1.json")),
        system_prompt: Some(PathBuf::from("C:/data/mcp/n1.md")),
        codex_profile: Some("dummyplane-n1".to_string()),
        mcp_token: Some("tok".to_string()),
        gemini_extension: true,
        gemini_policy: Some(PathBuf::from("C:/data/mcp/n1.toml")),
        ..AgentHooks::default()
    }
}

fn line(spec: &SpawnSpec, hooks: &AgentHooks) -> String {
    agent_command(spec, ShellSyntax::PowerShell, hooks)
        .unwrap()
        .unwrap()
}

fn claude_settings_with_a_folder() -> String {
    let dir = tempfile::tempdir().unwrap();
    let grants = claude_settings::Grants {
        add_dirs: &[dir.path().to_string_lossy().into_owned()],
        ..Default::default()
    };
    let url = "http://127.0.0.1:1/hook/claude/n1";
    let file = claude_settings::write_with(
        dir.path(),
        "n1",
        url,
        Role::Agent,
        None,
        grants,
        None,
        None,
        None,
    );
    std::fs::read_to_string(file.unwrap()).unwrap()
}

/// The agent's launch line with its launch block asking for `cell`, when a flag of the line can show it.
/// Claude and Codex are the only ones that have such flags today; the others have no block to ask with.
fn probe(agent: Agent, cell: &str) -> Option<String> {
    let hooks = complete();
    match agent {
        Agent::Claude => {
            let extra = match cell {
                "tools" | "role" => json!({}),
                "readOnly" => json!({ "role": "orchestrator", "permission": "work" }),
                "permission" => json!({ "permission": "edits" }),
                "sessionId" => json!({}),
                "resume" => json!({ "mode": "resume" }),
                "continue" => json!({ "mode": "continue" }),
                "model" => json!({ "model": "sonnet" }),
                "effort" => json!({ "effort": "high" }),
                // In the settings file the line names.
                "addDirs" => return Some(claude_settings_with_a_folder()),
                _ => return None,
            };
            let mut spec = spec(Agent::Claude);
            spec.claude = Some(claude(extra));
            Some(line(&spec, &hooks))
        }
        Agent::Codex => {
            let launch = match cell {
                "tools" | "role" | "sessionId" => CodexLaunch::default(),
                "readOnly" => CodexLaunch {
                    role: Role::Fleet,
                    ..CodexLaunch::default()
                },
                "permission" => CodexLaunch {
                    permission: Some(Permission::Edits),
                    ..CodexLaunch::default()
                },
                "resume" => CodexLaunch {
                    session_id: Some(SESSION.to_string()),
                    ..CodexLaunch::default()
                },
                "model" => CodexLaunch {
                    model: Some("gpt-5".to_string()),
                    ..CodexLaunch::default()
                },
                "effort" => CodexLaunch {
                    effort: Some(Effort::High),
                    ..CodexLaunch::default()
                },
                "addDirs" => CodexLaunch {
                    add_dirs: vec![
                        if cfg!(windows) {
                            "C:/scratch"
                        } else {
                            "/scratch"
                        }
                        .to_string(),
                    ],
                    ..CodexLaunch::default()
                },
                _ => return None,
            };
            let mut spec = spec(Agent::Codex);
            spec.codex = Some(launch);
            Some(line(&spec, &hooks))
        }
        Agent::Gemini => {
            let launch = match cell {
                "permission" => json!({ "permission": "edits" }),
                "model" => json!({ "model": "flash" }),
                "addDirs" => {
                    json!({ "addDirs": [if cfg!(windows) { "C:/scratch" } else { "/scratch" }] })
                }
                "tools" | "role" => json!({}),
                "readOnly" => json!({ "role": "orchestrator" }),
                "sessionId" => json!({ "mode": "new", "sessionId": SESSION }),
                "resume" => json!({ "mode": "resume", "sessionId": SESSION }),
                "continue" => json!({ "mode": "continue", "sessionId": SESSION }),
                _ => return None,
            };
            let mut spec = spec(Agent::Gemini);
            spec.launch = Some(serde_json::from_value(launch).expect("a launch block"));
            Some(line(&spec, &hooks))
        }
        Agent::Grok => {
            let launch = match cell {
                "model" => json!({ "model": "grok-4" }),
                "effort" => json!({ "effort": "high" }),
                "permission" => json!({ "permission": "edits" }),
                "sessionId" => json!({ "mode": "new", "sessionId": SESSION }),
                "resume" => json!({ "mode": "resume", "sessionId": SESSION }),
                "continue" => json!({ "mode": "continue", "sessionId": SESSION }),
                _ => return None,
            };
            let mut spec = spec(Agent::Grok);
            spec.launch = Some(serde_json::from_value(launch).expect("a launch block"));
            Some(line(&spec, &hooks))
        }
        Agent::Ollama => {
            if cell != "model" {
                return None;
            }
            let mut spec = spec(Agent::Ollama);
            spec.ollama = Some(OllamaLaunch {
                model: "qwen2.5-coder:7b".to_string(),
                mode: OllamaMode::Chat,
            });
            Some(line(&spec, &hooks))
        }
        _ => None,
    }
}

/// What the probe's line must hold for the cell to be there.
fn shows(agent: Agent, cell: &str) -> &'static str {
    match (agent, cell) {
        (Agent::Claude, "tools") => "--mcp-config",
        (Agent::Claude, "role") => "--append-system-prompt-file",
        (Agent::Claude, "readOnly") => "--strict-mcp-config",
        (Agent::Claude, "permission") => "--permission-mode acceptEdits",
        (Agent::Claude, "sessionId") => "--session-id",
        (Agent::Claude, "resume") => "--resume",
        (Agent::Claude, "continue") => "--continue",
        (Agent::Claude, "model") => "--model 'sonnet'",
        (Agent::Claude, "effort") => "--effort high",
        (Agent::Claude, "addDirs") => "\"additionalDirectories\"",
        (Agent::Codex, "tools" | "role") => " -p dummyplane-n1",
        (Agent::Codex, "readOnly") => "-s read-only -a never",
        (Agent::Codex, "permission") => "-s workspace-write -a on-request",
        // Its thread id is learnt from the notify hook the line carries.
        (Agent::Codex, "sessionId") => "notify=",
        (Agent::Codex, "resume") => "codex resume",
        (Agent::Codex, "model") => "-m 'gpt-5'",
        (Agent::Codex, "effort") => " -c model_reasoning_effort=high",
        (Agent::Codex, "addDirs") => " --add-dir '",
        (Agent::Gemini, "permission") => "--approval-mode auto_edit",
        (Agent::Gemini, "model") => "-m 'flash'",
        (Agent::Gemini, "addDirs") => "--include-directories '",
        // The extension carries both, its server and the role its hook hands over.
        (Agent::Gemini, "tools" | "role") => " -e dummyplane",
        // The rail: an admin policy file, the node's own.
        (Agent::Gemini, "readOnly") => " --admin-policy 'C:/data/mcp/n1.toml'",
        (Agent::Gemini, "sessionId") => "--session-id ",
        (Agent::Gemini, "resume") => "--resume 0",
        (Agent::Gemini, "continue") => "--resume latest",
        (Agent::Grok, "model") => "-m 'grok-4'",
        (Agent::Grok, "effort") => "--effort high",
        (Agent::Grok, "permission") => "--permission-mode acceptEdits",
        (Agent::Grok, "sessionId") => " -s ",
        (Agent::Grok, "resume") => " -r ",
        (Agent::Grok, "continue") => " -c",
        (Agent::Ollama, "model") => "qwen2.5-coder:7b",
        _ => panic!("no probe line for {agent:?} {cell}: add one to `shows`"),
    }
}

/// The cells of the launch that show on the command line itself.
const LINE_CELLS: [&str; 10] = [
    "tools",
    "role",
    "readOnly",
    "permission",
    "sessionId",
    "resume",
    "continue",
    "model",
    "effort",
    "addDirs",
];

#[test]
fn the_table_and_the_agents_name_the_same_clis() {
    let table = table();
    let ids: BTreeSet<String> = table["agents"]
        .as_object()
        .unwrap()
        .keys()
        .cloned()
        .collect();
    let agents: BTreeSet<String> = CATALOG.iter().map(|&agent| name_of(agent)).collect();
    assert_eq!(ids, agents);
    assert_eq!(
        CATALOG.len(),
        agents.len(),
        "an agent is listed twice in CATALOG"
    );
    let cells: BTreeSet<&str> = table["capabilities"]
        .as_object()
        .unwrap()
        .keys()
        .map(String::as_str)
        .collect();
    for cell in LAUNCH_CELLS.iter().chain(FLEET_NEEDS.iter()) {
        assert!(cells.contains(cell), "{cell} is not a cell of the table");
    }
}

#[test]
fn a_fleet_runs_exactly_where_the_table_says_it_can() {
    let table = table();
    for &agent in &CATALOG {
        // A rail built from the CLI's documentation and not yet run on it carries no Fleet (`unverified`).
        let needs_built = FLEET_NEEDS
            .iter()
            .all(|cell| built(&table, agent, cell).0 && !unverified(&table, agent, cell));
        let ready = fleet_tools(agent, &complete(), true);
        assert_eq!(
            ready.is_ok(),
            needs_built,
            "{agent:?}: the table says a Fleet {}, its adapter says {ready:?}",
            if needs_built { "runs" } else { "does not run" }
        );
        // Never without the server, whatever else is written.
        assert!(fleet_tools(agent, &complete(), false).is_err(), "{agent:?}");
        // Nothing written: no Fleet either.
        assert!(
            fleet_tools(agent, &AgentHooks::default(), true).is_err(),
            "{agent:?}"
        );
    }
}

#[test]
fn a_cli_that_cannot_carry_a_fleet_says_so_by_its_name() {
    let table = table();
    for &agent in &CATALOG {
        if FLEET_NEEDS
            .iter()
            .all(|cell| built(&table, agent, cell).0 && !unverified(&table, agent, cell))
        {
            continue;
        }
        let cause = fleet_tools(agent, &complete(), true).unwrap_err();
        let label = adapter(agent).label();
        assert!(
            cause.starts_with(&format!("{label} cannot run a Fleet or a Manager: ")),
            "{agent:?}: {cause}"
        );
    }
}

#[test]
fn only_a_cli_that_applies_a_pick_may_be_asked_for_one() {
    for &agent in &CATALOG {
        assert_eq!(pick_applied(agent, false, &AgentHooks::default()), Ok(()));
        let applies = adapter(agent).delivers().contains(&"extras");
        let asked = pick_applied(agent, true, &complete());
        assert_eq!(asked.is_ok(), applies, "{agent:?}: {asked:?}");
        if !applies {
            let cause = asked.unwrap_err();
            assert!(cause.starts_with(adapter(agent).label()), "{cause}");
        }
    }
}

#[test]
fn an_agent_stops_its_turn_and_a_plain_shell_does_not() {
    let table = table();
    for &agent in &CATALOG {
        let stops = interrupt_sequence(agent);
        match agent {
            Agent::Shell => assert_eq!(stops, None),
            Agent::Custom => assert_eq!(stops, Some(&b"\x03"[..])),
            _ => assert_eq!(kind_of(&table, agent), "agent", "{agent:?}"),
        }
        if kind_of(&table, agent) == "agent" {
            assert!(stops.is_some(), "{agent:?} has no interrupt");
        }
    }
}

#[test]
fn an_adapter_delivers_what_the_table_marks_built_and_nothing_else() {
    let table = table();
    for &agent in &CATALOG {
        let delivered: BTreeSet<&str> = adapter(agent).delivers().iter().copied().collect();
        assert_eq!(
            delivered.len(),
            adapter(agent).delivers().len(),
            "{agent:?} lists a cell twice"
        );
        for cell in &delivered {
            assert!(
                LAUNCH_CELLS.contains(cell),
                "{agent:?} lists {cell}, which no launch delivers (LAUNCH_CELLS)"
            );
        }
        // The cells the CLI does by itself (`native`) need no adapter.
        let marked: BTreeSet<&str> = LAUNCH_CELLS
            .iter()
            .copied()
            .filter(|cell| {
                let (is_built, native) = built(&table, agent, cell);
                is_built && !native
            })
            .collect();
        assert_eq!(
            marked, delivered,
            "{agent:?}: the table marks {marked:?} built, its adapter delivers {delivered:?}"
        );
    }
}

#[test]
fn what_an_adapter_says_it_delivers_shows_in_its_launch_line() {
    for &agent in &CATALOG {
        for cell in adapter(agent).delivers() {
            if !LINE_CELLS.contains(cell) {
                continue;
            }
            let line = probe(agent, cell)
                .unwrap_or_else(|| panic!("{agent:?} delivers {cell}: give it a probe"));
            let expected = shows(agent, cell);
            assert!(
                line.contains(expected),
                "{agent:?} delivers {cell}, its line does not show {expected:?}: {line}"
            );
        }
    }
}

#[test]
fn a_cli_that_delivers_nothing_is_started_by_its_name_alone() {
    let hooks = complete();
    for &agent in &CATALOG {
        if !adapter(agent).delivers().is_empty() {
            continue;
        }
        let mut spec = spec(agent);
        // Every launch block present: none of them is read for it.
        spec.claude = Some(claude(json!({ "model": "sonnet", "role": "orchestrator" })));
        spec.codex = Some(CodexLaunch::default());
        let line = agent_command(&spec, ShellSyntax::PowerShell, &hooks).unwrap();
        match agent {
            Agent::Shell => assert_eq!(line, None),
            Agent::Custom => assert_eq!(line.as_deref(), Some("run-it")),
            _ => assert_eq!(line.as_deref(), Some(binary(agent)), "{agent:?}"),
        }
    }
}

/// The parts of an agent preset a CLI can take: its model, effort, permission, skills, plugins and MCP servers
/// (`extras`) and instructions.
const PRESET_PARTS: [&str; 5] = ["model", "effort", "permission", "extras", "instructions"];

#[test]
fn only_a_cli_that_takes_a_part_of_a_preset_has_presets() {
    let table = table();
    let mut with_presets = Vec::new();
    for &agent in &CATALOG {
        let name = name_of(agent);
        let flagged = table["agents"][&name]["traits"]["presets"] == true;
        let takes: Vec<&str> = PRESET_PARTS
            .iter()
            .copied()
            .filter(|cell| built(&table, agent, cell).0)
            .collect();
        if flagged {
            assert!(
                !takes.is_empty(),
                "{agent:?} has presets and takes no part of one"
            );
            with_presets.push(name);
        }
    }
    // The focus CLIs. Ollama has a model and no preset (a chat); the others have nothing built yet.
    assert_eq!(with_presets, ["claude", "codex", "gemini", "grok"]);
}

#[test]
fn only_a_rail_the_table_calls_unverified_keeps_a_fleet_off_its_cli() {
    let table = table();
    for &agent in &CATALOG {
        for cell in FLEET_NEEDS {
            // An `unverified` mark belongs to a built cell, and to the read-only rail alone.
            if unverified(&table, agent, cell) {
                assert!(built(&table, agent, cell).0, "{agent:?} {cell}");
                assert_eq!(cell, "readOnly", "{agent:?} {cell}");
            }
        }
    }
    // Gemini's rail is built from its documentation: its adapter and the table say so together.
    assert_eq!(
        super::gemini::RAIL_UNVERIFIED,
        unverified(&table, Agent::Gemini, "readOnly")
    );
    assert!(built(&table, Agent::Gemini, "readOnly").0);
    // Claude's and Codex's are run, and carry Fleets.
    for agent in [Agent::Claude, Agent::Codex] {
        assert!(!unverified(&table, agent, "readOnly"), "{agent:?}");
    }
}
