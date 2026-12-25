//! The Codex terminals' delete check on the Codex of this PC, by hand (`cargo test codex_guard_live -- --ignored`): the
//! app's own launch line typed into a real PowerShell, its hooks answered by the app's own server. `CODEX_LIVE` names a
//! fresh folder that holds `home` (a scratch `CODEX_HOME` whose config names a stand-in model, no login) and `work` (the
//! folder the agent starts in). `CODEX_LIVE_TURNS` is what is typed, one turn per `|`; the stand-in writes
//! `turn-<n>.done` as each ends. `CODEX_LIVE_GUARD`: `on`, `off` (no check), or `gone` (a port nothing listens on).
//! `CODEX_LIVE_SHELL`: `powershell` (the default) or `cmd`. What the terminal showed after each turn is kept in
//! `screen-<n>.raw`. A turn `GO-AGAIN` quits Codex and types `codex` by hand in the same shell: `by-hand.txt` says
//! whether the watch (`watch::codex_by_hand`) sees it, before and after.

use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use portable_pty::{CommandBuilder, PtySize, native_pty_system};
use serde_json::Value;

use super::activity::HookSource;
use super::codex_guard;
use super::hooks_server::{self, HookHit, HookSink};
use super::subagents::SubagentHook;
use crate::pty::shell::{
    Agent, AgentHooks, CodexLaunch, Permission, ShellKind, SpawnSpec, build_plan, which_locate,
};
use crate::pty::watch::{self, SystemProbe};

struct Quiet;

impl HookSink for Quiet {
    fn hit(&self, _hit: HookHit) {}
    fn subagent(&self, _node_id: &str, _hook: SubagentHook) {}
    fn mcp_node(&self, _token: &str) -> Option<String> {
        None
    }
    fn mcp_call(&self, _node_id: &str, _method: &str, _params: Value) -> Result<Value, String> {
        Err("no interface here".into())
    }
}

/// A port nothing listens on: one the system gave, given back.
fn closed_port() -> u16 {
    std::net::TcpListener::bind("127.0.0.1:0")
        .and_then(|listener| listener.local_addr())
        .unwrap()
        .port()
}

fn wait_for(path: &Path, within: Duration) -> bool {
    let until = Instant::now() + within;
    while Instant::now() < until {
        if path.exists() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    false
}

#[test]
#[ignore = "types into the real Codex, with a stand-in model"]
fn the_check_answers_a_codex_started_from_the_typed_line() {
    let base = PathBuf::from(std::env::var("CODEX_LIVE").expect("CODEX_LIVE: a fresh folder"));
    let turns = std::env::var("CODEX_LIVE_TURNS").expect("CODEX_LIVE_TURNS");
    let guard = std::env::var("CODEX_LIVE_GUARD").unwrap_or_else(|_| "on".into());
    let work = base.join("work");
    assert!(
        base.join("home/config.toml").is_file(),
        "a scratch home first"
    );

    let server = hooks_server::start(Quiet).unwrap();
    let port = if guard == "gone" {
        closed_port()
    } else {
        server.port
    };
    let node = "codex-live";
    let token = codex_guard::token_for(node);
    codex_guard::launched(node, &work);
    // `notify`, as every Codex terminal has it: a `-c` keeps Codex off its shared background server.
    let mut hooks = AgentHooks {
        codex_notify: Some(server.bare_url(HookSource::Codex, node)),
        curl_config: Some(
            super::claude_settings::write_curl_config(&base.join("hooks"), &server.token).unwrap(),
        ),
        ..Default::default()
    };
    if guard != "off" {
        hooks.codex_guard =
            codex_guard::launch_args(&codex_guard::hook_command(port, node, &token)).unwrap();
    }
    let spec = SpawnSpec {
        cwd: work.to_string_lossy().into_owned(),
        shell: match std::env::var("CODEX_LIVE_SHELL").as_deref() {
            Ok("cmd") => ShellKind::Cmd,
            _ => ShellKind::PowerShell,
        },
        agent: Agent::Codex,
        command: String::new(),
        claude: None,
        codex: Some(CodexLaunch {
            permission: Some(Permission::Work),
            ..Default::default()
        }),
        ollama: None,
        launch: None,
    };
    let plan = build_plan(node, &spec, &which_locate, &hooks).unwrap();
    let line = plan.initial_input.clone().unwrap();
    std::fs::write(base.join("line.txt"), &line).unwrap();

    let pair = native_pty_system()
        .openpty(PtySize {
            rows: 50,
            cols: 150,
            pixel_width: 0,
            pixel_height: 0,
        })
        .unwrap();
    let mut command = CommandBuilder::new(&plan.program);
    command.args(&plan.args);
    // What is typed here stays out of the user's own PowerShell history: this session saves none.
    if matches!(spec.shell, ShellKind::PowerShell) {
        command.args([
            "-NoExit",
            "-Command",
            "Set-PSReadLineOption -HistorySaveStyle SaveNothing",
        ]);
    }
    command.cwd(&plan.cwd);
    // Nothing of the terminal this runs in: no app's token, no key, never the user's own Codex folder.
    for (name, _) in std::env::vars() {
        let upper = name.to_ascii_uppercase();
        if ["DUMMYPLANE", "T3", "CLAUDE", "CODEX", "OPENAI"]
            .iter()
            .any(|start| upper.starts_with(start))
        {
            command.env_remove(&name);
        }
    }
    for (name, value) in &plan.env {
        command.env(name, value);
    }
    // Another Codex than the one on PATH: its folder first.
    if let Some(folder) = std::env::var_os("CODEX_LIVE_BIN")
        .as_deref()
        .and_then(|bin| Path::new(bin).parent())
    {
        let path = plan
            .env
            .iter()
            .find(|(name, _)| name.eq_ignore_ascii_case("PATH"))
            .map(|(_, value)| value.clone())
            .or_else(|| std::env::var("PATH").ok())
            .unwrap_or_default();
        command.env("PATH", format!("{};{path}", folder.display()));
    }
    command.env("CODEX_HOME", base.join("home"));
    command.env("PROBE_KEY", "x");
    let mut child = pair.slave.spawn_command(command).unwrap();
    drop(pair.slave);

    let shown = Arc::new(Mutex::new(Vec::<u8>::new()));
    let writer = Arc::new(Mutex::new(pair.master.take_writer().unwrap()));
    let mut reader = pair.master.try_clone_reader().unwrap();
    let (kept, answers) = (Arc::clone(&shown), Arc::clone(&writer));
    std::thread::spawn(move || {
        let mut chunk = [0u8; 8192];
        while let Ok(read) = reader.read(&mut chunk) {
            if read == 0 {
                break;
            }
            // ConPTY and Codex ask where the cursor is, and wait for it.
            if chunk[..read].windows(4).any(|four| four == b"\x1b[6n") {
                let _ = answers.lock().unwrap().write_all(b"\x1b[1;1R");
            }
            kept.lock().unwrap().extend_from_slice(&chunk[..read]);
        }
    });
    let typed = |text: &str| writer.lock().unwrap().write_all(text.as_bytes()).unwrap();
    let quiet_for = |still: Duration, within: Duration| {
        let until = Instant::now() + within;
        let (mut size, mut since) = (0, Instant::now());
        while Instant::now() < until {
            let now = shown.lock().unwrap().len();
            if now != size {
                (size, since) = (now, Instant::now());
            } else if size > 0 && since.elapsed() > still {
                break;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
    };

    quiet_for(Duration::from_millis(1200), Duration::from_secs(20));
    typed(&line);
    quiet_for(Duration::from_secs(3), Duration::from_secs(40));
    std::fs::write(base.join("screen-0.raw"), &*shown.lock().unwrap()).unwrap();
    let mut late = Vec::new();
    for (at, turn) in turns.split('|').enumerate() {
        // A key, not a turn: what Codex shows on F2 (its warnings).
        if turn == "GO-KEY" {
            typed("\x1bOQ");
            quiet_for(Duration::from_millis(1200), Duration::from_secs(6));
            std::fs::write(base.join("screen-key.raw"), &*shown.lock().unwrap()).unwrap();
            break;
        }
        if turn == "GO-AGAIN" {
            let seen = || {
                let root = child.process_id().unwrap();
                watch::codex_by_hand(&watch::processes(), root, &SystemProbe, &|line| {
                    codex_guard::carries_hook(node, line)
                })
            };
            let first = seen();
            for _ in 0..3 {
                typed("\x03");
                std::thread::sleep(Duration::from_millis(700));
            }
            quiet_for(Duration::from_secs(2), Duration::from_secs(10));
            let between = seen();
            typed("codex -s read-only\r");
            quiet_for(Duration::from_secs(3), Duration::from_secs(30));
            let again = seen();
            std::fs::write(
                base.join("by-hand.txt"),
                format!("dummyPlane's own: {first}; none: {between}; typed again: {again}"),
            )
            .unwrap();
            std::fs::write(base.join("screen-again.raw"), &*shown.lock().unwrap()).unwrap();
            break;
        }
        typed(turn);
        std::thread::sleep(Duration::from_millis(400));
        typed("\r");
        let done = wait_for(
            &base.join(format!("turn-{}.done", at + 1)),
            Duration::from_secs(400),
        );
        quiet_for(Duration::from_millis(1200), Duration::from_secs(6));
        std::fs::write(
            base.join(format!("screen-{}.raw", at + 1)),
            &*shown.lock().unwrap(),
        )
        .unwrap();
        if !done {
            late.push(turn.to_string());
            break;
        }
    }
    typed("\x03");
    std::thread::sleep(Duration::from_millis(300));
    typed("\x03");
    std::thread::sleep(Duration::from_millis(1500));
    let _ = child.kill();
    codex_guard::ended(node);
    assert!(late.is_empty(), "not finished: {late:?}");
}

/// The background check of a Codex (`check_version`), on the one `CODEX_LIVE_BIN` names, else the one on PATH, in the
/// scratch folder `CODEX_LIVE`.
#[test]
#[ignore = "starts the real Codex, with no login"]
fn a_codex_says_whether_it_trusts_the_hook() {
    let base = PathBuf::from(std::env::var("CODEX_LIVE").expect("CODEX_LIVE: a folder"));
    let bin = std::env::var("CODEX_LIVE_BIN")
        .map(PathBuf::from)
        .ok()
        .or_else(|| which_locate("codex"))
        .expect("a codex");
    let at = Instant::now();
    let scratch = base.join("check");
    let said = codex_guard::check_version(&bin, &scratch);
    println!("{} said {said:?} in {:?}", bin.display(), at.elapsed());
    assert!(matches!(said, codex_guard::Checked::Trusted { .. }));
    assert!(codex_guard::still_the_same(&bin, &scratch));
}
