//! The engine: the official T3 Code program (`t3`, MIT), run hidden in the background so dummyPlane can show its
//! Claude chats on the canvas. The user only ever sees dummyPlane: in text, "the engine".
//!
//! `EngineState::start` runs it once (a later call answers the same facts while it lives), inside a job that ends it
//! with the app, and answers where the interface reaches it: its URL, a session token, and the small program
//! (`dummyplane-mcp-bridge`) the engine starts inside each chat to reach dummyPlane's own tools. `ChatBindings` tells
//! which canvas node a chat of the engine is, for those tools' calls (`HookSink::mcp_chat_node`).

use std::collections::HashMap;
use std::ffi::OsStr;
use std::fs::{self, OpenOptions};
use std::io::{Read, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Serialize;

use crate::process::{ProcessTree, hide_window, output_within};
use crate::sync::lock;

/// The engine answers its environment's description when it can take calls (about 4 s after its start).
const READY_PATH: &str = "/.well-known/t3/environment";
/// How long the engine's own command to issue a session token has.
const TOKEN_TIMEOUT: Duration = Duration::from_secs(15);
/// The settings file that lets the agents of the engine run dummyPlane's own tools without asking.
const ALLOW_FILE: &str = "dummyplane-allow.json";
const ALLOW_SETTINGS: &str = r#"{"permissions":{"allow":["mcp__dummyplane"]}}"#;
/// What of the engine's log goes in an error.
const LOG_TAIL_LINES: usize = 12;

/// Where the interface reaches the engine, and what it registers with it. camelCase, as the interface reads it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineInfo {
    pub url: String,
    pub token: String,
    pub bridge: Bridge,
    pub allow_settings_path: String,
}

/// The stdio tool server the engine starts in each chat: the bridge to dummyPlane's `/mcp`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Bridge {
    pub command: String,
    pub args: Vec<String>,
    pub env: Vec<EnvVar>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct EnvVar {
    pub name: String,
    pub value: String,
}

/// How long a start waits, and for what.
pub struct Limits {
    /// For the engine to answer, the first start on a fresh home included (it probes the providers).
    pub ready: Duration,
    /// For another engine on the same home to leave: the one of a dummyPlane that is closing.
    #[expect(dead_code, reason = "read once a held home is waited for")]
    pub owner: Duration,
}

impl Default for Limits {
    fn default() -> Self {
        Self {
            ready: Duration::from_secs(60),
            owner: Duration::from_secs(11),
        }
    }
}

/// What a start needs from the app.
pub struct Launch {
    /// The app's data folder: the engine's home is in `engine/` under it.
    pub data_dir: PathBuf,
    /// Where the installer put the engine.
    #[expect(dead_code, reason = "read once the installer carries the engine")]
    pub installed_dir: PathBuf,
    /// `DUMMYPLANE_ENGINE_EXE`, when set: the engine to run instead of the installed one.
    pub exe_override: Option<PathBuf>,
    /// What goes before the engine's own arguments: nothing, but for a stand-in in the tests.
    pub leading_args: Vec<String>,
    pub limits: Limits,
    /// dummyPlane's own MCP server (`HookServer::mcp_url`).
    pub mcp_url: String,
    /// The bridge program, next to the app's own.
    pub bridge_exe: PathBuf,
}

/// The engine's process and what was said of it.
struct Running {
    child: Child,
    tree: ProcessTree,
    info: EngineInfo,
}

impl Running {
    fn alive(&mut self) -> bool {
        matches!(self.child.try_wait(), Ok(None))
    }

    /// Ends the engine with everything it started.
    fn end(&mut self) {
        self.tree.end();
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

/// The engine of this run, and the chats it holds.
#[derive(Default)]
pub struct EngineState {
    /// Held across a start, so two calls at once start one engine.
    process: Mutex<Option<Running>>,
    chats: ChatBindings,
}

impl EngineState {
    /// Runs the engine, or answers the facts of the one that runs. One that ended is started again.
    pub fn start(&self, launch: &Launch) -> Result<EngineInfo, String> {
        let mut slot = lock(&self.process);
        if let Some(running) = slot.as_mut() {
            if running.alive() {
                return Ok(running.info.clone());
            }
            log::warn!("the engine ended: starting it again");
        }
        if let Some(mut ended) = slot.take() {
            ended.end();
        }
        let (running, key) = launch_engine(launch)?;
        let info = running.info.clone();
        self.chats.set_key(Some(key));
        *slot = Some(running);
        Ok(info)
    }

    /// Ends the engine, when the app does. A start still going on is left: the job it was put in ends the engine
    /// with the app's process.
    pub fn stop(&self) {
        if let Ok(mut slot) = self.process.try_lock()
            && let Some(mut running) = slot.take()
        {
            self.chats.set_key(None);
            running.end();
        }
    }

    pub fn bind_chat(&self, node_id: &str, thread_id: &str) {
        self.chats.bind(node_id, thread_id);
    }

    pub fn unbind_chat(&self, node_id: &str) {
        self.chats.unbind(node_id);
    }

    /// The node of a tool call that came with the engine's key (`ChatBindings::node_for`).
    pub fn node_for(&self, token: &str, chat: &str) -> Option<String> {
        self.chats.node_for(token, chat)
    }
}

/// Which node each chat of the engine is, and the key that proves a call comes from the engine.
#[derive(Default)]
pub struct ChatBindings {
    key: Mutex<Option<String>>,
    /// Thread id -> node id.
    chats: Mutex<HashMap<String, String>>,
}

impl ChatBindings {
    pub fn set_key(&self, key: Option<String>) {
        *lock(&self.key) = key;
    }

    pub fn bind(&self, node_id: &str, thread_id: &str) {
        lock(&self.chats).insert(thread_id.to_string(), node_id.to_string());
    }

    /// Every chat of a node: the node no longer shows one.
    pub fn unbind(&self, node_id: &str) {
        lock(&self.chats).retain(|_, node| node != node_id);
    }

    /// The node a call acts as: the one `chat` is bound to, when `token` is the engine's key. Nothing for another
    /// token, no key yet, or a chat nobody bound.
    pub fn node_for(&self, token: &str, chat: &str) -> Option<String> {
        if chat.is_empty() || lock(&self.key).as_deref() != Some(token) {
            return None;
        }
        lock(&self.chats).get(chat).cloned()
    }
}

fn engine_exe(launch: &Launch) -> PathBuf {
    launch.exe_override.clone().unwrap_or_else(|| {
        let name = if cfg!(windows) { "t3.exe" } else { "t3" };
        launch.data_dir.join("engine").join("t3").join(name)
    })
}

fn launch_engine(launch: &Launch) -> Result<(Running, String), String> {
    let exe = engine_exe(launch);
    if !exe.is_file() {
        return Err(format!("engine-missing: {}", exe.display()));
    }
    let home = launch.data_dir.join("engine").join("home");
    fs::create_dir_all(&home).map_err(|err| failed(format!("{}: {err}", home.display())))?;
    let allow = home.join(ALLOW_FILE);
    fs::write(&allow, ALLOW_SETTINGS)
        .map_err(|err| failed(format!("{}: {err}", allow.display())))?;
    let log_path = home.join("serve.log");
    let log = OpenOptions::new()
        .create(true)
        .append(true)
        .open(&log_path)
        .map_err(|err| failed(format!("{}: {err}", log_path.display())))?;
    let port = free_port().map_err(|err| failed(format!("no free port: {err}")))?;

    let mut command = Command::new(&exe);
    command
        .args(&launch.leading_args)
        .arg("serve")
        .arg("--base-dir")
        .arg(&home)
        .args(["--host", "127.0.0.1", "--port"])
        .arg(port.to_string())
        .arg("--no-browser")
        .arg(&home)
        .stdin(Stdio::null())
        .stdout(
            log.try_clone()
                .map_err(|err| failed(format!("{}: {err}", log_path.display())))?,
        )
        .stderr(log);
    clean_env(&mut command);
    let child = hide_window(&mut command)
        .spawn()
        .map_err(|err| failed(format!("{}: {err}", exe.display())))?;
    let tree = ProcessTree::of_child(&child);
    // From here, a failure ends the engine: `Running`'s end.
    let mut running = Running {
        child,
        tree,
        info: EngineInfo {
            url: format!("http://127.0.0.1:{port}"),
            token: String::new(),
            bridge: Bridge {
                command: String::new(),
                args: Vec::new(),
                env: Vec::new(),
            },
            allow_settings_path: String::new(),
        },
    };
    log::info!("engine started on port {port}");
    if let Err(detail) = wait_ready(port, &mut running.child, launch.limits.ready) {
        running.end();
        return Err(failed(format!("{detail}\n{}", log_tail(&log_path))));
    }
    let token = match issue_token(&exe, &launch.leading_args, &home) {
        Ok(token) => token,
        Err(detail) => {
            running.end();
            return Err(failed(detail));
        }
    };
    if !launch.bridge_exe.is_file() {
        // The chats still run; only dummyPlane's tools are out of their reach.
        log::warn!(
            "the engine's tool bridge is missing: {}",
            launch.bridge_exe.display()
        );
    }
    let key = uuid::Uuid::new_v4().to_string();
    running.info = EngineInfo {
        url: running.info.url,
        token,
        bridge: Bridge {
            command: launch.bridge_exe.display().to_string(),
            args: Vec::new(),
            env: vec![
                EnvVar {
                    name: "DUMMYPLANE_MCP_URL".into(),
                    value: launch.mcp_url.clone(),
                },
                EnvVar {
                    name: "DUMMYPLANE_MCP_KEY".into(),
                    value: key.clone(),
                },
            ],
        },
        // Forward slashes: the engine reads this path in a line of launch arguments, where a backslash is lost.
        allow_settings_path: allow.display().to_string().replace('\\', "/"),
    };
    Ok((running, key))
}

fn failed(detail: String) -> String {
    format!("engine-failed: {detail}")
}

/// A variable of the session dummyPlane runs in, which must not reach the agents the engine starts: it would tell
/// them they are inside another agent, and point them at dummyPlane's own servers.
fn is_session_var(name: &OsStr) -> bool {
    let name = name.to_string_lossy().to_ascii_uppercase();
    name == "CLAUDECODE" || name.starts_with("CLAUDE_CODE_") || name.starts_with("DUMMYPLANE_")
}

/// The environment the engine and its commands run in: dummyPlane's, without the session's, and no telemetry.
fn clean_env(command: &mut Command) {
    for (name, _) in std::env::vars_os() {
        if is_session_var(&name) {
            command.env_remove(name);
        }
    }
    command
        .env("T3CODE_TELEMETRY_ENABLED", "false")
        .env("DO_NOT_TRACK", "1");
}

fn issue_token(exe: &Path, leading: &[String], home: &Path) -> Result<String, String> {
    let mut command = Command::new(exe);
    command
        .args(leading)
        .args(["auth", "session", "issue", "--base-dir"])
        .arg(home)
        .args(["--token-only", "--label", "dummyPlane"]);
    clean_env(&mut command);
    let output = output_within(hide_window(&mut command), TOKEN_TIMEOUT)
        .map_err(|err| format!("no session token: {err}"))?;
    if !output.status.success() {
        return Err(format!(
            "no session token: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        ));
    }
    last_line(&String::from_utf8_lossy(&output.stdout))
        .map(str::to_string)
        .ok_or_else(|| "no session token: the engine printed none".to_string())
}

/// The last line that is not blank.
fn last_line(text: &str) -> Option<&str> {
    text.lines()
        .rev()
        .map(str::trim)
        .find(|line| !line.is_empty())
}

/// The end of the engine's log, for an error: its last lines.
fn log_tail(path: &Path) -> String {
    let Ok(text) = fs::read_to_string(path) else {
        return format!("(no log at {})", path.display());
    };
    let lines: Vec<&str> = text
        .lines()
        .filter(|line| !line.trim().is_empty())
        .collect();
    let start = lines.len().saturating_sub(LOG_TAIL_LINES);
    format!("log {}:\n{}", path.display(), lines[start..].join("\n"))
}

/// A port nobody listens on, found by asking for any and giving it back.
fn free_port() -> std::io::Result<u16> {
    Ok(TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?
        .local_addr()?
        .port())
}

/// Waits for the engine to answer, or says why it will not: it ended, or `limit` passed.
fn wait_ready(port: u16, child: &mut Child, limit: Duration) -> Result<(), String> {
    let started = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) => return Err(format!("the engine ended with {status}")),
            Ok(None) => {}
            Err(err) => return Err(format!("the engine's state is unknown: {err}")),
        }
        if matches!(http_status(port, READY_PATH), Ok(200)) {
            return Ok(());
        }
        if started.elapsed() >= limit {
            return Err(format!("no answer within {} s", limit.as_secs()));
        }
        std::thread::sleep(Duration::from_millis(150));
    }
}

/// The status of a GET to the engine, by plain HTTP.
fn http_status(port: u16, path: &str) -> std::io::Result<u16> {
    let address = SocketAddr::from((Ipv4Addr::LOCALHOST, port));
    let mut stream = TcpStream::connect_timeout(&address, Duration::from_secs(2))?;
    stream.set_read_timeout(Some(Duration::from_secs(3)))?;
    stream.set_write_timeout(Some(Duration::from_secs(3)))?;
    write!(
        stream,
        "GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n"
    )?;
    let mut head = [0u8; 256];
    let mut read = 0;
    // The status line is all that is read: the body is not waited for.
    while read < head.len() && !head[..read].contains(&b'\n') {
        match stream.read(&mut head[read..])? {
            0 => break,
            more => read += more,
        }
    }
    status_of(&head[..read]).ok_or_else(|| std::io::Error::other("no status line"))
}

/// The code in an HTTP response's first line (`HTTP/1.1 200 OK`).
fn status_of(head: &[u8]) -> Option<u16> {
    let line = std::str::from_utf8(head).ok()?.lines().next()?;
    let mut words = line.split_whitespace();
    words.next()?.starts_with("HTTP/").then_some(())?;
    words.next()?.parse().ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn launch(dir: &Path) -> Launch {
        Launch {
            data_dir: dir.to_path_buf(),
            installed_dir: dir.join("installed"),
            exe_override: None,
            leading_args: Vec::new(),
            limits: Limits::default(),
            mcp_url: "http://127.0.0.1:1/mcp".into(),
            bridge_exe: dir.join("dummyplane-mcp-bridge.exe"),
        }
    }

    #[test]
    fn a_chat_bound_to_a_node_acts_as_that_node_with_the_engine_key() {
        let chats = ChatBindings::default();
        chats.set_key(Some("engine-key".into()));
        chats.bind("node-1", "thread-a");
        assert_eq!(
            chats.node_for("engine-key", "thread-a"),
            Some("node-1".into())
        );
    }

    #[test]
    fn an_unknown_chat_or_another_key_or_no_chat_acts_as_nobody() {
        let chats = ChatBindings::default();
        chats.bind("node-1", "thread-a");
        // No key yet: no engine runs.
        assert_eq!(chats.node_for("engine-key", "thread-a"), None);
        chats.set_key(Some("engine-key".into()));
        assert_eq!(chats.node_for("engine-key", "thread-b"), None);
        assert_eq!(chats.node_for("engine-key", ""), None);
        assert_eq!(chats.node_for("other-key", "thread-a"), None);
        assert_eq!(chats.node_for("", "thread-a"), None);
        // The engine that ended takes its key with it.
        chats.set_key(None);
        assert_eq!(chats.node_for("engine-key", "thread-a"), None);
    }

    #[test]
    fn unbinding_a_node_frees_every_chat_it_held_and_no_other() {
        let chats = ChatBindings::default();
        chats.set_key(Some("k".into()));
        chats.bind("node-1", "thread-a");
        chats.bind("node-1", "thread-b");
        chats.bind("node-2", "thread-c");
        chats.unbind("node-1");
        assert_eq!(chats.node_for("k", "thread-a"), None);
        assert_eq!(chats.node_for("k", "thread-b"), None);
        assert_eq!(chats.node_for("k", "thread-c"), Some("node-2".into()));
        // A chat taken by another node goes to that node.
        chats.bind("node-3", "thread-c");
        assert_eq!(chats.node_for("k", "thread-c"), Some("node-3".into()));
    }

    #[test]
    fn a_start_without_the_engine_says_where_it_looked() {
        let dir = tempfile::tempdir().unwrap();
        let error = EngineState::default()
            .start(&launch(dir.path()))
            .unwrap_err();
        let looked = engine_exe(&launch(dir.path()));
        assert_eq!(error, format!("engine-missing: {}", looked.display()));
        // The override is what is looked at, when set.
        let elsewhere = dir.path().join("elsewhere").join("t3.exe");
        let error = EngineState::default()
            .start(&Launch {
                exe_override: Some(elsewhere.clone()),
                ..launch(dir.path())
            })
            .unwrap_err();
        assert_eq!(error, format!("engine-missing: {}", elsewhere.display()));
    }

    #[test]
    fn the_engine_does_not_inherit_the_session_it_was_started_from() {
        for name in [
            "CLAUDECODE",
            "CLAUDE_CODE_ENTRYPOINT",
            "claude_code_session",
            "DUMMYPLANE_ENGINE_EXE",
            "DUMMYPLANE_MCP_KEY",
        ] {
            assert!(is_session_var(OsStr::new(name)), "{name}");
        }
        for name in ["PATH", "CLAUDE_CONFIG_DIR", "ANTHROPIC_API_KEY", "HOME"] {
            assert!(!is_session_var(OsStr::new(name)), "{name}");
        }
    }

    #[test]
    fn the_token_is_the_last_line_that_is_not_blank() {
        assert_eq!(last_line("warming up\r\ntok-123\r\n\r\n"), Some("tok-123"));
        assert_eq!(last_line("tok-123"), Some("tok-123"));
        assert_eq!(last_line("\n  \r\n"), None);
    }

    #[test]
    fn reads_the_status_of_a_response() {
        assert_eq!(
            status_of(b"HTTP/1.1 200 OK\r\nContent-Length: 2"),
            Some(200)
        );
        assert_eq!(
            status_of(b"HTTP/1.1 503 Service Unavailable\r\n"),
            Some(503)
        );
        assert_eq!(status_of(b"garbage"), None);
        assert_eq!(status_of(b""), None);
    }

    #[test]
    fn the_log_tail_keeps_the_last_lines_only() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("serve.log");
        let text: String = (1..=30).map(|n| format!("line {n}\n\n")).collect();
        fs::write(&path, text).unwrap();
        let tail = log_tail(&path);
        assert!(tail.contains("line 30") && tail.contains("line 19"));
        assert!(!tail.contains("line 18\n") && !tail.contains("line 1\n"));
        assert!(log_tail(&dir.path().join("none.log")).starts_with("(no log at"));
    }

    #[test]
    fn answers_in_camel_case_as_the_interface_reads_it() {
        let info = EngineInfo {
            url: "http://127.0.0.1:9".into(),
            token: "t".into(),
            bridge: Bridge {
                command: "C:/app/dummyplane-mcp-bridge.exe".into(),
                args: Vec::new(),
                env: vec![EnvVar {
                    name: "DUMMYPLANE_MCP_URL".into(),
                    value: "http://127.0.0.1:1/mcp".into(),
                }],
            },
            allow_settings_path: "C:/data/engine/home/dummyplane-allow.json".into(),
        };
        assert_eq!(
            serde_json::to_value(info).unwrap(),
            serde_json::json!({
                "url": "http://127.0.0.1:9",
                "token": "t",
                "bridge": {
                    "command": "C:/app/dummyplane-mcp-bridge.exe",
                    "args": [],
                    "env": [{ "name": "DUMMYPLANE_MCP_URL", "value": "http://127.0.0.1:1/mcp" }],
                },
                "allowSettingsPath": "C:/data/engine/home/dummyplane-allow.json",
            })
        );
    }

    #[test]
    fn waits_for_the_engine_to_answer_and_gives_up_when_it_ended() {
        // A stand-in that answers 503 once, then 200.
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = std::thread::spawn(move || {
            for status in ["503 Service Unavailable", "200 OK"] {
                let (mut stream, _) = listener.accept().unwrap();
                let mut request = [0u8; 512];
                let _ = stream.read(&mut request);
                let _ = write!(
                    stream,
                    "HTTP/1.1 {status}\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{{}}"
                );
            }
        });
        // Any process that lives long enough.
        let mut command = if cfg!(windows) {
            let mut ping = Command::new("ping");
            ping.args(["-n", "30", "127.0.0.1"]);
            ping
        } else {
            let mut sleep = Command::new("sleep");
            sleep.arg("30");
            sleep
        };
        let mut child = hide_window(&mut command)
            .stdout(Stdio::null())
            .spawn()
            .unwrap();
        let ready = wait_ready(port, &mut child, Duration::from_secs(20));
        let _ = child.kill();
        let _ = child.wait();
        server.join().unwrap();
        assert_eq!(ready, Ok(()));
        // An engine that already ended is not waited for.
        let ended = wait_ready(port, &mut child, Duration::from_secs(20)).unwrap_err();
        assert!(ended.starts_with("the engine ended with"), "{ended}");
    }

    /// The real engine, by hand: `DUMMYPLANE_ENGINE_EXE=<t3.exe> cargo test engine_live -- --ignored --nocapture`.
    #[test]
    #[ignore = "starts the real engine"]
    fn engine_live_starts_once_answers_the_same_and_ends() {
        let Some(exe) = std::env::var_os("DUMMYPLANE_ENGINE_EXE") else {
            panic!("DUMMYPLANE_ENGINE_EXE is not set");
        };
        let dir = tempfile::tempdir().unwrap();
        let state = EngineState::default();
        let launch = Launch {
            exe_override: Some(PathBuf::from(exe)),
            ..launch(dir.path())
        };
        let started = Instant::now();
        let info = state.start(&launch).unwrap();
        println!("started in {:?}: {info:?}", started.elapsed());
        assert_eq!(http_status(port_of(&info.url), READY_PATH).unwrap(), 200);
        assert!(!info.token.is_empty() && !info.token.contains('\n'));
        assert_eq!(info.bridge.env[0].value, launch.mcp_url);
        let key = info.bridge.env[1].value.clone();
        assert_eq!(
            fs::read_to_string(&info.allow_settings_path).unwrap(),
            ALLOW_SETTINGS
        );
        // The same facts while it lives; the key and the chats work.
        assert_eq!(state.start(&launch).unwrap(), info);
        state.bind_chat("node-1", "thread-a");
        assert_eq!(state.node_for(&key, "thread-a"), Some("node-1".into()));
        state.unbind_chat("node-1");
        assert_eq!(state.node_for(&key, "thread-a"), None);
        // Ended with its tree: nobody answers on its port any more.
        let port = port_of(&info.url);
        state.stop();
        std::thread::sleep(Duration::from_millis(500));
        assert!(http_status(port, READY_PATH).is_err());
        // And started again after it ended.
        let again = state.start(&launch).unwrap();
        assert_ne!(again.url, info.url);
        state.stop();
    }

    fn port_of(url: &str) -> u16 {
        url.rsplit(':').next().unwrap().parse().unwrap()
    }

    // Cases ported from T3 Code v0.1.16, apps/desktop/src/backend/DesktopBackendManager.test.ts, DesktopHomeOwner.test.ts
    // and DesktopBackendRecovery.test.ts, rewritten against this file.
    // Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.

    /// The exit code of an engine whose home another one holds (seen on 0.1.16).
    const OWNED: i32 = 78;

    /// The stand-in engine: this test program run again as one of its own, told what to do by `stand-in.txt` in its
    /// home. It answers as the engine does where a start looks, and needs neither the engine nor a provider.
    #[test]
    #[ignore = "a program the tests start, not a test"]
    #[expect(
        clippy::zombie_processes,
        reason = "left to run: what ends it is tested"
    )]
    fn stand_in_engine() {
        let args: Vec<String> = std::env::args().collect();
        let after = |flag: &str| {
            let at = args.iter().position(|arg| arg == flag)?;
            args.get(at + 1).cloned()
        };
        let Some(home) = after("--base-dir").map(PathBuf::from) else {
            return;
        };
        if args.iter().any(|arg| arg == "auth") {
            println!("\nstand-in-token");
            std::process::exit(0);
        }
        let plan = fs::read_to_string(home.join("stand-in.txt")).unwrap_or_default();
        let told = |key: &str| plan.lines().find_map(|line| line.strip_prefix(key));
        note_start(&home);
        if home.join("held").exists() {
            eprintln!("another engine owns this home");
            std::process::exit(OWNED);
        }
        if let Some(code) = told("exit=") {
            eprintln!("its last words");
            std::process::exit(code.parse().unwrap());
        }
        if told("chatter").is_some() {
            // A process of its own that listens and never stops writing.
            let mut child = Command::new(std::env::current_exe().unwrap());
            child
                .args(stand_in_args("stand_in_chatter"))
                .arg("--base-dir")
                .arg(&home);
            hide_window(&mut child).spawn().unwrap();
        }
        let ready_after =
            Duration::from_millis(told("ready_after=").map_or(0, |ms| ms.parse().unwrap()));
        let started = Instant::now();
        let port: u16 = after("--port").unwrap().parse().unwrap();
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, port)).unwrap();
        loop {
            let (mut stream, _) = listener.accept().unwrap();
            let mut request = [0u8; 2048];
            let read = stream.read(&mut request).unwrap_or(0);
            let request = String::from_utf8_lossy(&request[..read]).into_owned();
            let (status, body) = if request.starts_with("POST /api/auth/websocket-ticket") {
                // A server that is not the one started here knows nothing of the token.
                if told("stranger").is_some() {
                    ("401 Unauthorized", "{}")
                } else {
                    ("200 OK", r#"{"ticket":"once"}"#)
                }
            } else if started.elapsed() < ready_after {
                ("503 Service Unavailable", "{}")
            } else {
                ("200 OK", "{}")
            };
            let _ = write!(
                stream,
                "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
        }
    }

    #[test]
    #[ignore = "a program the tests start, not a test"]
    fn stand_in_chatter() {
        let mut args = std::env::args()
            .skip_while(|arg| arg != "--base-dir")
            .skip(1);
        let Some(home) = args.next() else {
            return;
        };
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        fs::write(Path::new(&home).join("chatter-port"), port.to_string()).unwrap();
        loop {
            println!("still writing");
            std::thread::sleep(Duration::from_millis(5));
        }
    }

    /// An app that starts the engine and dies without ending it.
    #[test]
    #[ignore = "a program the tests start, not a test"]
    fn stand_in_app() {
        let mut args = std::env::args()
            .skip_while(|arg| arg != "--data-dir")
            .skip(1);
        let Some(dir) = args.next().map(PathBuf::from) else {
            return;
        };
        let info = EngineState::default().start(&stand_in(&dir, "")).unwrap();
        fs::write(dir.join("engine-port"), port_of(&info.url).to_string()).unwrap();
        std::process::abort();
    }

    fn stand_in_args(name: &str) -> Vec<String> {
        [
            "--exact",
            &format!("agents::engine::tests::{name}"),
            "--ignored",
            "--nocapture",
            "--",
        ]
        .map(str::to_string)
        .to_vec()
    }

    fn home_of(dir: &Path) -> PathBuf {
        dir.join("engine").join("home")
    }

    /// A start of the stand-in, on a home that holds its plan.
    fn stand_in(dir: &Path, plan: &str) -> Launch {
        fs::create_dir_all(home_of(dir)).unwrap();
        fs::write(home_of(dir).join("stand-in.txt"), plan).unwrap();
        Launch {
            exe_override: Some(std::env::current_exe().unwrap()),
            leading_args: stand_in_args("stand_in_engine"),
            limits: Limits {
                ready: Duration::from_secs(30),
                owner: Duration::from_secs(30),
            },
            ..launch(dir)
        }
    }

    fn note_start(home: &Path) {
        let mut starts = OpenOptions::new()
            .create(true)
            .append(true)
            .open(home.join("starts"))
            .unwrap();
        writeln!(starts, "{}", std::process::id()).unwrap();
    }

    fn starts(dir: &Path) -> usize {
        fs::read_to_string(home_of(dir).join("starts")).map_or(0, |text| text.lines().count())
    }

    fn listens(port: u16) -> bool {
        TcpStream::connect_timeout(
            &SocketAddr::from((Ipv4Addr::LOCALHOST, port)),
            Duration::from_millis(500),
        )
        .is_ok()
    }

    fn within(limit: Duration, mut done: impl FnMut() -> bool) -> bool {
        let started = Instant::now();
        while started.elapsed() < limit {
            if done() {
                return true;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        done()
    }

    #[test]
    fn an_engine_is_ready_only_when_the_one_started_here_answers() {
        let dir = tempfile::tempdir().unwrap();
        let state = EngineState::default();
        // Something answers on the port, but takes no token of this home: another server got there first.
        let error = state
            .start(&stand_in(dir.path(), "stranger"))
            .expect_err("a stranger was taken for the engine");
        assert!(error.starts_with("engine-failed:"), "{error}");
        // Nothing of it is kept: the next start is a new one.
        let info = state.start(&stand_in(dir.path(), "")).unwrap();
        assert_eq!(info.token, "stand-in-token");
        assert_eq!(starts(dir.path()), 2);
        state.stop();
    }

    #[test]
    fn an_engine_that_ends_while_it_starts_is_said_at_once_with_its_last_words() {
        let dir = tempfile::tempdir().unwrap();
        let started = Instant::now();
        let error = EngineState::default()
            .start(&stand_in(dir.path(), "exit=3"))
            .unwrap_err();
        assert!(error.starts_with("engine-failed:"), "{error}");
        assert!(error.contains("its last words"), "{error}");
        assert!(
            started.elapsed() < Duration::from_secs(20),
            "waited for an engine that had ended"
        );
    }

    #[test]
    fn a_slow_start_is_waited_for_and_one_that_never_answers_is_said_and_ended() {
        // The first start on a fresh home took up to 45 s on a busy PC: a minute is too short.
        assert!(Limits::default().ready >= Duration::from_secs(180));
        let slow = tempfile::tempdir().unwrap();
        let state = EngineState::default();
        let info = state
            .start(&stand_in(slow.path(), "ready_after=1500"))
            .unwrap();
        assert!(listens(port_of(&info.url)));
        state.stop();

        let never = tempfile::tempdir().unwrap();
        let launch = Launch {
            limits: Limits {
                ready: Duration::from_secs(2),
                ..Limits::default()
            },
            ..stand_in(never.path(), "ready_after=600000\nchatter")
        };
        let error = EngineState::default().start(&launch).unwrap_err();
        assert!(error.contains("no answer within 2 s"), "{error}");
        let chatter = fs::read_to_string(home_of(never.path()).join("chatter-port"));
        if let Ok(port) = chatter {
            assert!(within(Duration::from_secs(5), || !listens(
                port.parse().unwrap()
            )));
        }
    }

    #[test]
    fn a_stop_ends_the_engine_and_all_it_started_though_they_still_write() {
        let dir = tempfile::tempdir().unwrap();
        let state = EngineState::default();
        let info = state.start(&stand_in(dir.path(), "chatter")).unwrap();
        let port_file = home_of(dir.path()).join("chatter-port");
        assert!(within(Duration::from_secs(20), || {
            fs::read_to_string(&port_file).is_ok_and(|port| !port.is_empty())
        }));
        let chatter: u16 = fs::read_to_string(&port_file).unwrap().parse().unwrap();
        assert!(listens(chatter));
        state.stop();
        // The stop returns once the engine is gone: an update may replace its files right after.
        assert!(!listens(port_of(&info.url)));
        assert!(within(Duration::from_secs(5), || !listens(chatter)));
    }

    #[test]
    fn a_start_right_after_a_stop_gives_a_new_engine() {
        let dir = tempfile::tempdir().unwrap();
        let state = EngineState::default();
        let first = state.start(&stand_in(dir.path(), "")).unwrap();
        assert_eq!(state.start(&stand_in(dir.path(), "")).unwrap(), first);
        state.stop();
        let second = state.start(&stand_in(dir.path(), "")).unwrap();
        assert!(listens(port_of(&second.url)));
        assert_eq!(starts(dir.path()), 2);
        state.stop();
    }

    #[test]
    fn a_stop_asked_while_the_engine_starts_is_not_lost() {
        let dir = tempfile::tempdir().unwrap();
        let state = EngineState::default();
        let launch = stand_in(dir.path(), "ready_after=3000\nchatter");
        let port_file = home_of(dir.path()).join("chatter-port");
        std::thread::scope(|scope| {
            let starting = scope.spawn(|| state.start(&launch));
            assert!(within(Duration::from_secs(20), || {
                fs::read_to_string(&port_file).is_ok_and(|port| !port.is_empty())
            }));
            state.stop();
            let ended = starting.join().unwrap();
            assert!(
                ended.is_err(),
                "the engine runs on after the stop: {ended:?}"
            );
        });
        let chatter: u16 = fs::read_to_string(&port_file).unwrap().parse().unwrap();
        assert!(within(Duration::from_secs(5), || !listens(chatter)));
    }

    #[test]
    fn a_home_held_by_a_closing_engine_is_waited_for() {
        let dir = tempfile::tempdir().unwrap();
        let launch = stand_in(dir.path(), "");
        let held = home_of(dir.path()).join("held");
        fs::write(&held, "").unwrap();
        let state = EngineState::default();
        std::thread::scope(|scope| {
            scope.spawn(|| {
                within(Duration::from_secs(20), || starts(dir.path()) >= 1);
                fs::remove_file(&held).unwrap();
            });
            let info = state.start(&launch).unwrap();
            assert!(listens(port_of(&info.url)));
        });
        state.stop();
    }

    #[test]
    fn a_home_another_engine_keeps_is_said_and_not_tried_for_ever() {
        let dir = tempfile::tempdir().unwrap();
        let launch = Launch {
            limits: Limits {
                owner: Duration::from_secs(1),
                ..Limits::default()
            },
            ..stand_in(dir.path(), "")
        };
        fs::write(home_of(dir.path()).join("held"), "").unwrap();
        let error = EngineState::default().start(&launch).unwrap_err();
        assert_eq!(
            error,
            format!("engine-owned: {}", home_of(dir.path()).display())
        );
        let tried = starts(dir.path());
        std::thread::sleep(Duration::from_secs(2));
        assert_eq!(starts(dir.path()), tried);
    }

    /// T3's own case is for macOS and Linux, where a process outlives the one that started it: ours is not held there.
    #[cfg(windows)]
    #[test]
    fn an_app_that_dies_takes_its_engine_with_it() {
        let dir = tempfile::tempdir().unwrap();
        let mut app = Command::new(std::env::current_exe().unwrap());
        app.args(stand_in_args("stand_in_app"))
            .arg("--data-dir")
            .arg(dir.path())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        let status = hide_window(&mut app).status().unwrap();
        assert!(!status.success());
        let port = fs::read_to_string(dir.path().join("engine-port")).unwrap();
        assert!(within(Duration::from_secs(5), || !listens(
            port.parse().unwrap()
        )));
    }

    #[test]
    fn the_engine_of_the_installer_is_the_one_that_runs() {
        let dir = tempfile::tempdir().unwrap();
        let launch = launch(dir.path());
        let name = if cfg!(windows) { "t3.exe" } else { "t3" };
        // Where a start without any engine says it looked, too.
        assert_eq!(engine_exe(&launch), dir.path().join("installed").join(name));
        // One left in the data folder by an earlier trial is not it.
        let old = dir.path().join("engine").join("t3");
        fs::create_dir_all(&old).unwrap();
        fs::write(old.join(name), "").unwrap();
        assert_eq!(engine_exe(&launch), dir.path().join("installed").join(name));
    }
}
