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
/// How long it has to answer, the first start on a fresh home included (it probes the providers).
const READY_TIMEOUT: Duration = Duration::from_secs(60);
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

/// What a start needs from the app.
pub struct Launch {
    /// The app's data folder: the engine's files live in `engine/` under it.
    pub data_dir: PathBuf,
    /// `DUMMYPLANE_ENGINE_EXE`, when set: the engine to run instead of the one in the data folder.
    pub exe_override: Option<PathBuf>,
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
    if let Err(detail) = wait_ready(port, &mut running.child, READY_TIMEOUT) {
        running.end();
        return Err(failed(format!("{detail}\n{}", log_tail(&log_path))));
    }
    let token = match issue_token(&exe, &home) {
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

fn issue_token(exe: &Path, home: &Path) -> Result<String, String> {
    let mut command = Command::new(exe);
    command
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
            exe_override: None,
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
        assert!(
            looked.ends_with(Path::new("engine").join("t3").join(if cfg!(windows) {
                "t3.exe"
            } else {
                "t3"
            }))
        );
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
}
