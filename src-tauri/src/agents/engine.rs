//! The engine: the official upstream program (`t3`, MIT), run hidden in the background so dummyPlane can show its
//! Claude chats on the canvas. The user only ever sees dummyPlane: in text, "the engine".
//!
//! `EngineState::start` runs it once (a later call answers the same facts while it lives), inside a job that ends it
//! with the app, and answers where the interface reaches it: its URL, a session token, and the small program
//! (`dummyplane-mcp-bridge`) the engine starts inside each chat to reach dummyPlane's own tools. `ChatBindings` tells
//! which canvas node a chat of the engine is, for those tools' calls (`HookSink::mcp_chat_node`).

use std::collections::HashMap;
use std::ffi::OsStr;
use std::fs::{self, OpenOptions};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use serde::Serialize;

use super::browser_guard;
use super::chat_kit;
use super::claude_settings;
use super::engine_backup;
pub use super::engine_backup::Missed;
use super::mode_gate::Held;
use crate::process::{ProcessTree, hide_window, output_unless, output_within};
use crate::sync::lock;

/// The engine answers its environment's description when it can take calls (about 4 s after its start).
const READY_PATH: &str = "/.well-known/t3/environment";
/// Where a session token is traded for a connection's ticket: only the engine that issued it takes it.
const TICKET_PATH: &str = "/api/auth/websocket-ticket";
/// The exit code of an engine whose home another one holds.
const HOME_OWNED: i32 = 78;
/// How long the engine's own command to issue a session token has.
const TOKEN_TIMEOUT: Duration = Duration::from_secs(15);
/// How often a starting engine is looked at.
const READY_EVERY: Duration = Duration::from_millis(25);
/// How long a look waits for the connection. Windows tries a port nobody listens on yet for 2 s, by steps of 0.5 s: a
/// longer wait saw the engine's first moment up to 0.45 s late.
const READY_CONNECT: Duration = Duration::from_millis(100);
/// In the engine's home: the version that last started on it.
const KNOWN_FILE: &str = "dummyplane-started";
/// The settings file of the chats no kit of their own was made for (`chat_kit::settings`), and what they are told.
const ALLOW_FILE: &str = "dummyplane-allow.json";
const PROMPT_FILE: &str = "dummyplane-prompt.md";
/// What is read of an answer of the engine: its description is about 2 KB.
const ANSWER_LIMIT: u64 = 256 * 1024;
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
    /// What the chats of no kit are told (`--append-system-prompt-file`).
    pub default_prompt_path: String,
    /// The kits there are (`chat_kit::ids`): each is written and registered when a chat of it is opened.
    pub kits: Vec<String>,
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
    pub owner: Duration,
}

impl Default for Limits {
    fn default() -> Self {
        Self {
            ready: Duration::from_secs(180),
            owner: Duration::from_secs(11),
        }
    }
}

/// What a start needs from the app.
pub struct Launch {
    /// The app's data folder: the engine's home is in `engine/` under it.
    pub data_dir: PathBuf,
    /// The folder the engine is in.
    pub engine_dir: PathBuf,
    /// `DUMMYPLANE_ENGINE_EXE`, when set: the engine to run instead of the installed one.
    pub exe_override: Option<PathBuf>,
    /// What goes before the engine's own arguments: nothing, but for a stand-in in the tests.
    pub leading_args: Vec<String>,
    /// The only version taken (`engine_fetch::Pinned`); none for an engine pointed at by hand, which may be any.
    pub version: Option<String>,
    pub limits: Limits,
    /// dummyPlane's own MCP server (`HookServer::mcp_url`).
    pub mcp_url: String,
    /// Where the chats' commands are read before they run (`HookServer::chat_guard_url`).
    pub guard_url: String,
    /// What a chat of no kit is told: dummyPlane's instructions and the user's own.
    pub default_prompt: String,
    /// How the engine's own calls reach models, while the person's proxy is on (`model_proxy`).
    pub proxy: Option<super::model_proxy::ChatWay>,
    /// The bridge program, next to the app's own.
    pub bridge_exe: PathBuf,
}

/// The engine's process, and what was said of it once it was ready.
struct Running {
    child: Child,
    tree: ProcessTree,
    info: Option<EngineInfo>,
}

impl Running {
    fn alive(&mut self) -> bool {
        matches!(self.child.try_wait(), Ok(None))
    }

    /// Ends the engine with everything it started; returns once it is gone.
    fn end(&mut self) {
        self.tree.end();
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

/// Why a copy of the database was not made, with the folder of the copies, while the person has not been told.
type Untold = Option<(PathBuf, Missed)>;

/// The engine of this run, and the chats it holds.
#[derive(Default)]
pub struct EngineState {
    /// Held across a start, so two calls at once start one engine.
    starting: Mutex<()>,
    /// The engine's process, from its first moment: a stop reaches one still starting. Never held for long.
    process: Mutex<Option<Running>>,
    /// Counts the stops, under `process`: a start that finds another count than at its beginning gives up.
    stops: AtomicU64,
    chats: ChatBindings,
    /// The last start was stopped by the chats' database: only then may the person have its files changed.
    refused: AtomicBool,
    /// Why no copy of the database was made, until the interface has asked, and the folder of the copies.
    missed: Mutex<Untold>,
    /// The copy of the last start, being read through after that start was answered. Held while it is waited for, so
    /// that no other start touches the copies meanwhile.
    reading: Mutex<Option<JoinHandle<Untold>>>,
    /// The setting "Run agents at low priority" taken off: the engine and its chats run beside the user's programs.
    normal_priority: AtomicBool,
}

/// What the engine (0.1.16) writes as it ends over the chats' database: its own words for a file that is none, and
/// SQLite's for one broken further in (both seen on the real engine).
const DAMAGE: [&str; 4] = [
    "is damaged or is not a SQLite database",
    "database disk image is malformed",
    "malformed database schema",
    "file is not a database",
];

/// Which of them the log of this start holds.
fn damage_in(log: &Path) -> Option<&'static str> {
    let written = fs::read(log).ok()?;
    let written = String::from_utf8_lossy(&written);
    DAMAGE.into_iter().find(|said| written.contains(said))
}

/// Where the copies of the chats' database are kept.
fn copies_of(launch: &Launch) -> PathBuf {
    launch.data_dir.join("engine").join("copies")
}

/// Why one attempt at a start came to nothing.
enum Fault {
    /// Another engine holds the home.
    Owned,
    /// The engine ended by itself while its session token was being made beside it (`Early`).
    Beside(String),
    Other(String),
}

/// A session token being made while the engine starts. It takes a program of the engine's own, which needs 0.4 s on a
/// quiet PC and up to 6 s on a busy one: waited for once the engine is ready, that is all added to the start.
struct Early {
    off: Arc<AtomicBool>,
    made: JoinHandle<Result<String, String>>,
}

impl Early {
    fn begin(launch: &Launch, files: &Files) -> Option<Self> {
        let off = Arc::new(AtomicBool::new(false));
        let called_off = Arc::clone(&off);
        let (exe, home) = (files.exe.clone(), files.home.clone());
        let leading = launch.leading_args.clone();
        std::thread::Builder::new()
            .name("engine-token".into())
            .spawn(move || issue_token(&exe, &leading, &home, &called_off))
            .ok()
            .map(|made| Self { off, made })
    }

    /// The token, waited for. None when it could not be made: it is then made the usual way.
    fn token(self) -> Option<String> {
        self.made
            .join()
            .ok()?
            .inspect_err(|err| log::warn!("beside the engine's start: {err}"))
            .ok()
    }

    /// Ends the program, and returns once it is gone: it may hold the database open, whose files the person may have moved next.
    fn call_off(self) {
        self.off.store(true, Ordering::SeqCst);
        let _ = self.made.join();
    }
}

impl EngineState {
    /// Runs the engine, or answers the facts of the one that runs. One that ended is started again.
    pub fn start(&self, launch: &Launch) -> Result<EngineInfo, String> {
        let stops = self.stops.load(Ordering::SeqCst);
        let _one = lock(&self.starting);
        if let Some(info) = self.running() {
            return Ok(self.renewed(launch, info));
        }
        {
            let mut slot = lock(&self.process);
            if slot.is_some() {
                log::warn!("the engine ended: starting it again");
            }
            if let Some(mut ended) = slot.take() {
                ended.end();
            }
        }
        // The copy of the start before may still be read through: the copies are changed by one at a time.
        self.copy_read();
        let files = Files::ready(launch)?;
        // No engine of this app's runs on the home: what it holds is copied, and kept if the engine starts on it.
        let copies = copies_of(launch);
        let mut taken =
            engine_backup::take(&files.home, &copies).map_err(|why| self.refuse(&copies, &why))?;
        let began = Instant::now();
        // For the first try alone: past it, another engine holds the home, or this one did not start that way.
        let mut beside = files.known(launch);
        loop {
            match self.attempt(launch, &files, stops, std::mem::take(&mut beside)) {
                Ok(info) => {
                    self.refused.store(false, Ordering::SeqCst);
                    files.note_known(launch);
                    engine_backup::started(&copies);
                    self.read_copy(copies, taken);
                    return Ok(info);
                }
                // The two may have met on the database: once more, one after the other.
                Err(Fault::Beside(error)) if damage_in(&files.log).is_none() => {
                    log::warn!("the engine did not start beside its token: {error}");
                }
                Err(Fault::Owned) if began.elapsed() < launch.limits.owner => {
                    // Taken while another engine had the home: it may be half written, and is never kept.
                    taken = Default::default();
                    std::thread::sleep(Duration::from_millis(250));
                }
                Err(Fault::Owned) => {
                    return Err(format!("engine-owned: {}", files.home.display()));
                }
                // The engine ends on a database that begins as one, and says why in its log.
                Err(Fault::Other(error) | Fault::Beside(error)) => {
                    return Err(match damage_in(&files.log) {
                        Some(said) => self.refuse(
                            &copies,
                            &format!("the engine could not read the chats' database: {said}"),
                        ),
                        None => error,
                    });
                }
            }
        }
    }

    /// The error of a start the chats' database stopped, as the interface reads it: when the copy on offer holds the
    /// chats as of, in ms since 1970, or `none`.
    fn refuse(&self, copies: &Path, why: &str) -> String {
        self.refused.store(true, Ordering::SeqCst);
        let copy = engine_backup::offered(copies)
            .map_or_else(|| "none".to_string(), |offer| offer.at_ms.to_string());
        format!("engine-damaged: copy={copy}: {why}")
    }

    /// The person's click on a refused start: the copy on offer takes the database's place, and the engine starts.
    pub fn bring_back(&self, launch: &Launch) -> Result<EngineInfo, String> {
        let copies = copies_of(launch);
        self.change_database(launch, |home, aside| {
            engine_backup::restore(home, &copies, aside)
        })?;
        self.start(launch).inspect_err(|error| {
            if error.starts_with("engine-damaged:") {
                engine_backup::tried(&copies);
            }
        })
    }

    /// The person's other answer: the engine starts with no chats.
    pub fn begin_anew(&self, launch: &Launch) -> Result<EngineInfo, String> {
        let copies = copies_of(launch);
        self.change_database(launch, |home, aside| {
            engine_backup::anew(home, &copies, aside)
        })?;
        self.start(launch)
    }

    /// Runs `change` on the database's files, with the home and the folder for what is moved aside: only after a start
    /// they stopped, and with no engine running.
    fn change_database(
        &self,
        launch: &Launch,
        change: impl FnOnce(&Path, &Path) -> std::io::Result<()>,
    ) -> Result<(), String> {
        let _one = lock(&self.starting);
        if !self.refused.load(Ordering::SeqCst) || self.running().is_some() {
            return Err("engine-failed: the chats' database stopped no start".to_string());
        }
        let engine = launch.data_dir.join("engine");
        change(&engine.join("home"), &engine.join("set-aside"))
            .map_err(|err| format!("engine-failed: the chats' database was not changed: {err}"))
    }

    /// Reads the copy through in a thread of its own, and keeps it when it is whole (`engine_backup::keep`).
    fn read_copy(&self, copies: PathBuf, taken: engine_backup::Taken) {
        let read = std::thread::Builder::new()
            .name("engine-copy".into())
            .spawn(move || {
                let missed = engine_backup::keep(&copies, taken)?;
                engine_backup::untold(&copies).then_some((copies, missed))
            });
        match read {
            Ok(read) => *lock(&self.reading) = Some(read),
            Err(err) => {
                log::error!("the copy of the chats' database was not kept, no thread: {err}")
            }
        }
    }

    /// Waits for the copy being read through, if one is, and notes why it was not kept.
    fn copy_read(&self) {
        let mut reading = lock(&self.reading);
        if let Some(read) = reading.take()
            && let Ok(Some(missed)) = read.join()
        {
            *lock(&self.missed) = Some(missed);
        }
    }

    /// Why no copy was made of the chats' database, once: not again until a copy was made in between. Waits until the
    /// last start's copy is read through.
    pub fn copy_missed(&self) -> Option<Missed> {
        self.copy_read();
        let (copies, missed) = lock(&self.missed).take()?;
        engine_backup::told(&copies);
        Some(missed)
    }

    /// What was said of the engine that runs, if one does.
    fn running(&self) -> Option<EngineInfo> {
        let mut slot = lock(&self.process);
        let running = slot.as_mut()?;
        running.alive().then(|| running.info.clone())?
    }

    /// `info` with a session token the engine takes. One lasts 30 days, less if the PC's clock moved: a refused one
    /// would be refused at every try after it, until the app was closed. An engine too busy to answer keeps the one
    /// it gave, and so does one whose new token cannot be had.
    fn renewed(&self, launch: &Launch, mut info: EngineInfo) -> EngineInfo {
        let port: Option<u16> = info
            .url
            .rsplit(':')
            .next()
            .and_then(|port| port.parse().ok());
        let refused = port.is_some_and(|port| {
            http(port, "POST", TICKET_PATH, Some(&info.token))
                .is_ok_and(|answer| matches!(answer.status, 401 | 403))
        });
        if !refused {
            return info;
        }
        let home = launch.data_dir.join("engine").join("home");
        let never = AtomicBool::new(false);
        match issue_token(&engine_exe(launch), &launch.leading_args, &home, &never) {
            Ok(token) => {
                info.token = token;
                if let Some(running) = lock(&self.process).as_mut() {
                    running.info = Some(info.clone());
                }
            }
            Err(err) => {
                log::warn!("the engine's session token is refused, and no other came: {err}")
            }
        }
        info
    }

    /// One engine started and waited for; ended if it came to nothing. `beside`: its token is made while it starts.
    fn attempt(
        &self,
        launch: &Launch,
        files: &Files,
        stops: u64,
        beside: bool,
    ) -> Result<EngineInfo, Fault> {
        let port = free_port().map_err(|err| failed(format!("no free port: {err}")))?;
        browser_guard::own_servers(port, &launch.guard_url);
        crate::browser::set_app_port(crate::browser::AppPort::Engine, port);
        {
            let mut slot = lock(&self.process);
            // A stop asked before there was a process to end.
            if self.stops.load(Ordering::SeqCst) != stops {
                return Err(failed("it was stopped while it started".into()));
            }
            let mut child = files
                .serve(launch, port)
                .spawn()
                .map_err(|err| failed(format!("{}: {err}", files.exe.display())))?;
            if let Some(printed) = child.stdout.take() {
                let log = files.open_log();
                std::thread::spawn(move || match log {
                    Some(log) => keep_log(printed, log),
                    None => keep_log(printed, std::io::sink()),
                });
            }
            let tree = ProcessTree::of_child(&child);
            // As agents' terminals: the engine, its chats' Claudes and its browser, below the user's own programs.
            tree.set_low_priority(!self.normal_priority.load(Ordering::SeqCst));
            *slot = Some(Running {
                child,
                tree,
                info: None,
            });
        }
        log::info!("engine started on port {port}");
        let early = beside.then(|| Early::begin(launch, files)).flatten();
        let made = match (self.wait_ready(launch, files, port), early) {
            (Ok(()), early) => self.introduce(launch, files, port, early.and_then(Early::token)),
            (Err(fault), None) => Err(fault),
            (Err(fault), Some(early)) => {
                early.call_off();
                Err(match fault {
                    Fault::Other(error) if self.ended() => Fault::Beside(error),
                    fault => fault,
                })
            }
        };
        let mut slot = lock(&self.process);
        match made {
            Ok((info, key)) => {
                let Some(running) = slot.as_mut() else {
                    return Err(failed("it was stopped while it started".into()));
                };
                running.info = Some(info.clone());
                self.chats.set_key(Some(key));
                Ok(info)
            }
            Err(fault) => {
                if let Some(mut running) = slot.take() {
                    running.end();
                }
                Err(fault)
            }
        }
    }

    /// Whether the engine being started ended by itself: nobody stopped it.
    fn ended(&self) -> bool {
        lock(&self.process)
            .as_mut()
            .is_some_and(|running| !running.alive())
    }

    /// Waits for the engine to answer, or says why it will not: it ended, was stopped, or the limit passed.
    fn wait_ready(&self, launch: &Launch, files: &Files, port: u16) -> Result<(), Fault> {
        let began = Instant::now();
        loop {
            self.still_starting(files)?;
            if let Ok(answer) = http_within(READY_CONNECT, port, "GET", READY_PATH, None)
                && answer.status == 200
            {
                return match (&launch.version, version_in(&answer.body)) {
                    (Some(needed), found) if found != Some(needed) => {
                        let found = found.unwrap_or("none");
                        Err(Fault::Other(format!(
                            "engine-version: found {found}, needs {needed}"
                        )))
                    }
                    _ => Ok(()),
                };
            }
            if began.elapsed() >= launch.limits.ready {
                return Err(failed(format!(
                    "no answer within {} s\n{}",
                    launch.limits.ready.as_secs(),
                    log_tail(&files.log)
                )));
            }
            std::thread::sleep(READY_EVERY);
        }
    }

    /// The engine being started still runs.
    fn still_starting(&self, files: &Files) -> Result<(), Fault> {
        let mut slot = lock(&self.process);
        let Some(running) = slot.as_mut() else {
            return Err(failed("it was stopped while it started".into()));
        };
        match running.child.try_wait() {
            Ok(None) => Ok(()),
            Ok(Some(status)) if status.code() == Some(HOME_OWNED) => Err(Fault::Owned),
            Ok(Some(status)) => Err(failed(format!(
                "the engine ended with {status}\n{}",
                log_tail(&files.log)
            ))),
            Err(err) => Err(failed(format!("the engine's state is unknown: {err}"))),
        }
    }

    /// What the interface needs to reach the engine that answers on `port`, and the key its chats' tools come with.
    fn introduce(
        &self,
        launch: &Launch,
        files: &Files,
        port: u16,
        early: Option<String>,
    ) -> Result<(EngineInfo, String), Fault> {
        let token = match early {
            Some(token) => token,
            None => {
                let never = AtomicBool::new(false);
                issue_token(&files.exe, &launch.leading_args, &files.home, &never)
                    .map_err(failed)?
            }
        };
        self.take_token(files, port, &token)?;
        let key = uuid::Uuid::new_v4().to_string();
        let var = |name: &str, value: &str| EnvVar {
            name: name.into(),
            value: value.into(),
        };
        let info = EngineInfo {
            url: format!("http://127.0.0.1:{port}"),
            token,
            bridge: Bridge {
                command: launch.bridge_exe.display().to_string(),
                args: Vec::new(),
                env: vec![
                    var("DUMMYPLANE_MCP_URL", &launch.mcp_url),
                    var("DUMMYPLANE_MCP_KEY", &key),
                ],
            },
            // Forward slashes: the engine reads this path in a line of launch arguments, where a backslash is lost.
            allow_settings_path: files.allow.display().to_string().replace('\\', "/"),
            default_prompt_path: files.prompt.display().to_string().replace('\\', "/"),
            kits: Vec::new(),
        };
        Ok((info, key))
    }

    /// What answers on `port` takes the engine's token: the port was free a moment before the engine took it, and another
    /// program could have got there first. A busy engine that is slow to answer is asked again.
    fn take_token(&self, files: &Files, port: u16, token: &str) -> Result<(), Fault> {
        let began = Instant::now();
        loop {
            match http(port, "POST", TICKET_PATH, Some(token)) {
                Ok(answer) if (200..300).contains(&answer.status) => return Ok(()),
                Ok(answer) => {
                    return Err(failed(format!(
                        "what answers on port {port} does not take this engine's token ({})",
                        answer.status
                    )));
                }
                Err(err) if began.elapsed() >= TOKEN_TIMEOUT => {
                    return Err(failed(format!("no answer to the engine's token: {err}")));
                }
                Err(_) => {
                    self.still_starting(files)?;
                    std::thread::sleep(Duration::from_millis(150));
                }
            }
        }
    }

    /// `running`, for outside this module: the facts of the engine that runs; none is started.
    pub fn running_info(&self) -> Option<EngineInfo> {
        self.running()
    }

    /// Ends the engine, one still starting included, and returns once it is gone.
    pub fn stop(&self) {
        let mut slot = lock(&self.process);
        self.stops.fetch_add(1, Ordering::SeqCst);
        self.chats.set_key(None);
        if let Some(mut running) = slot.take() {
            running.end();
        }
    }

    /// The setting "Run agents at low priority", for the engine that runs and the next one (`ProcessTree::set_low_priority`).
    pub fn set_low_priority(&self, on: bool) {
        let slot = lock(&self.process);
        self.normal_priority.store(!on, Ordering::SeqCst);
        if let Some(running) = slot.as_ref() {
            running.tree.set_low_priority(on);
        }
    }

    /// `look` at the engine's processes, while one runs (`engine_ram`).
    pub fn with_tree<T>(&self, look: impl FnOnce(&ProcessTree) -> T) -> Option<T> {
        lock(&self.process)
            .as_ref()
            .map(|running| look(&running.tree))
    }

    /// The node that shows chat `thread`, if one does.
    pub fn node_of_chat(&self, thread: &str) -> Option<String> {
        self.chats.home_of(thread).map(|(node, _)| node)
    }

    /// `folder` is the one the chat works in.
    pub fn bind_chat(&self, node_id: &str, thread_id: &str, folder: &str) {
        self.chats.bind(node_id, thread_id, folder);
    }

    /// The node and the folder of a chat (`ChatBindings::home_of`).
    pub fn chat_home(&self, chat: &str) -> Option<(String, PathBuf)> {
        self.chats.home_of(chat)
    }

    /// Holds the chat's calls to a stricter mode, or lets them go (`ChatBindings::hold`).
    pub fn hold_chat(&self, chat: &str, mode: Option<Held>) {
        self.chats.hold(chat, mode);
    }

    pub fn chat_held(&self, chat: &str) -> Option<Held> {
        self.chats.held(chat)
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
    /// Thread id -> the node that shows it, and the folder it works in.
    chats: Mutex<HashMap<String, (String, PathBuf)>>,
    /// Thread id -> the stricter mode its calls are held to until the engine is told of it (`mode_gate`).
    held: Mutex<HashMap<String, Held>>,
}

impl ChatBindings {
    pub fn set_key(&self, key: Option<String>) {
        *lock(&self.key) = key;
    }

    pub fn bind(&self, node_id: &str, thread_id: &str, folder: &str) {
        lock(&self.chats).insert(
            thread_id.to_string(),
            (node_id.to_string(), PathBuf::from(folder)),
        );
    }

    pub fn hold(&self, chat: &str, mode: Option<Held>) {
        let mut held = lock(&self.held);
        match mode {
            Some(mode) => held.insert(chat.to_string(), mode),
            None => held.remove(chat),
        };
    }

    pub fn held(&self, chat: &str) -> Option<Held> {
        lock(&self.held).get(chat).copied()
    }

    /// The node that shows the chat, and the folder it works in.
    pub fn home_of(&self, chat: &str) -> Option<(String, PathBuf)> {
        lock(&self.chats).get(chat).cloned()
    }

    /// Every chat of a node: the node no longer shows one.
    pub fn unbind(&self, node_id: &str) {
        lock(&self.chats).retain(|_, (node, _)| node != node_id);
    }

    /// The node a call acts as: the one `chat` is bound to, when `token` is the engine's key. Nothing for another
    /// token, no key yet, or a chat nobody bound.
    pub fn node_for(&self, token: &str, chat: &str) -> Option<String> {
        if chat.is_empty() || lock(&self.key).as_deref() != Some(token) {
            return None;
        }
        self.home_of(chat).map(|(node, _)| node)
    }
}

fn engine_exe(launch: &Launch) -> PathBuf {
    launch
        .exe_override
        .clone()
        .unwrap_or_else(|| program_in(&launch.engine_dir))
}

/// The engine's program, in the folder of one.
pub(super) fn program_in(folder: &Path) -> PathBuf {
    folder.join(if cfg!(windows) { "t3.exe" } else { "t3" })
}

/// The engine's files on disk, checked and written before it starts.
/// The settings of a chat of no kit and of what the engine writes itself (a chat's title).
fn put_allow(
    allow: &Path,
    guard_url: &str,
    proxy: Option<&super::model_proxy::ChatWay>,
) -> std::io::Result<()> {
    let mut settings = chat_kit::settings(guard_url, chat_kit::KitRole::Agent, None);
    chat_kit::hold_to(&mut settings, claude_settings::chats_claude());
    if let Some(proxy) = proxy {
        proxy.write(&mut settings, allow)?;
        proxy.own_calls(&mut settings);
    }
    chat_kit::put_settings(allow, &settings, guard_url)
}

/// The same written again for an engine that runs, whose next Claude reads it: the person's proxy was turned on or off.
/// Nothing where no engine started yet: its start writes it.
pub fn follow_proxy(
    data_dir: &Path,
    guard_url: &str,
    proxy: Option<&super::model_proxy::ChatWay>,
) -> std::io::Result<()> {
    let allow = data_dir.join("engine").join("home").join(ALLOW_FILE);
    if !allow.is_file() {
        return Ok(());
    }
    put_allow(&allow, guard_url, proxy)
}

struct Files {
    exe: PathBuf,
    home: PathBuf,
    allow: PathBuf,
    prompt: PathBuf,
    log: PathBuf,
}

impl Files {
    fn ready(launch: &Launch) -> Result<Self, String> {
        let exe = engine_exe(launch);
        if !exe.is_file() {
            return Err(format!("engine-missing: {}", exe.display()));
        }
        let wrong = |detail: String| format!("engine-failed: {detail}");
        if !launch.bridge_exe.is_file() {
            // The chats would run with none of dummyPlane's tools, and nothing would say so.
            return Err(wrong(format!(
                "the tool bridge is missing: {}",
                launch.bridge_exe.display()
            )));
        }
        let home = launch.data_dir.join("engine").join("home");
        fs::create_dir_all(&home).map_err(|err| wrong(format!("{}: {err}", home.display())))?;
        // What a run before left of the kits: their guard's address is that run's.
        chat_kit::stale(&launch.data_dir.join("engine").join("kits"))?;
        let held = home.join("userdata").join("settings.json");
        if let Err(err) = chat_kit::forget_instances(&held) {
            log::warn!("the engine keeps its kits' instances: {err}");
        }
        let allow = home.join(ALLOW_FILE);
        put_allow(&allow, &launch.guard_url, launch.proxy.as_ref())
            .map_err(|err| wrong(format!("{}: {err}", allow.display())))?;
        let prompt = home.join(PROMPT_FILE);
        chat_kit::put_prompt(&prompt, &launch.default_prompt)
            .map_err(|err| wrong(format!("{}: {err}", prompt.display())))?;
        browser_guard::engine_started();
        // One log per start, the one before kept: what a crash said is read after the next start.
        let log = home.join("serve.log");
        let _ = fs::rename(&log, home.join("serve.previous.log"));
        Ok(Self {
            exe,
            home,
            allow,
            prompt,
            log,
        })
    }

    /// Whether this very version started on this home before, and its database is there: its token can then be made while
    /// it starts. Otherwise the engine first makes the database, or brings it up to its version, alone.
    fn known(&self, launch: &Launch) -> bool {
        launch.version.as_ref().is_some_and(|version| {
            fs::read_to_string(self.home.join(KNOWN_FILE)).is_ok_and(|known| known == *version)
        }) && engine_backup::has_database(&self.home)
    }

    /// Notes the version that started here. Never a failure: without it the next start is only slower.
    fn note_known(&self, launch: &Launch) {
        let version = launch.version.as_deref().unwrap_or_default();
        if let Err(err) = fs::write(self.home.join(KNOWN_FILE), version) {
            log::warn!("the engine's version is not noted in its home: {err}");
        }
    }

    fn open_log(&self) -> Option<fs::File> {
        let mut options = OpenOptions::new();
        options.create(true).append(true).open(&self.log).ok()
    }

    /// The command that runs the engine on `port`, its words for the log.
    fn serve(&self, launch: &Launch, port: u16) -> Command {
        let log = || self.open_log().map_or_else(Stdio::null, Stdio::from);
        let mut command = Command::new(&self.exe);
        command
            .args(&launch.leading_args)
            .arg("serve")
            .arg("--base-dir")
            .arg(&self.home)
            .args(["--host", "127.0.0.1", "--port"])
            .arg(port.to_string())
            .arg("--no-browser")
            .arg(&self.home)
            .stdin(Stdio::null())
            // Read line by line (`keep_log`): it prints a code that lets its reader in as its administrator.
            .stdout(Stdio::piped())
            .stderr(log());
        clean_env(&mut command);
        hide_window(&mut command);
        command
    }
}

/// Whether a line the engine prints tells its start code: in words, in a link, or as a picture of one in block characters.
fn tells_code(line: &str) -> bool {
    let line = line.to_lowercase();
    ["token", "pairing", "app link", "█", "▀", "▄"]
        .iter()
        .any(|sign| line.contains(sign))
}

/// Writes what the engine prints to its log until it ends, its start code left out: logs are sent to others.
fn keep_log(printed: impl Read, mut log: impl Write) {
    let mut printed = BufReader::new(printed);
    let mut line = Vec::new();
    let mut left_out = false;
    // Read on whatever the log's state: a full pipe would hold the engine.
    while matches!(printed.read_until(b'\n', &mut line), Ok(read) if read > 0) {
        if !tells_code(&String::from_utf8_lossy(&line)) {
            let _ = log.write_all(&line);
            left_out = false;
        } else if !left_out {
            let _ = log.write_all("(the engine's start code is left out)\n".as_bytes());
            left_out = true;
        }
        line.clear();
    }
}

fn failed(detail: String) -> Fault {
    Fault::Other(format!("engine-failed: {detail}"))
}

/// A variable of the session dummyPlane runs in, which must not reach the agents the engine starts: it would tell
/// them they are inside another agent, and point them at dummyPlane's own servers.
fn is_session_var(name: &OsStr) -> bool {
    let name = name.to_string_lossy().to_ascii_uppercase();
    name == "CLAUDECODE" || name.starts_with("CLAUDE_CODE_") || name.starts_with("DUMMYPLANE_")
}

/// The engine's name for itself (`T3CODE_ENVIRONMENT_LABEL`, t3 0.1.16): the chat page says it where it would name the
/// machine (its reconnect banner, a thread's run context), so it never shows the PC's name. A label only: the
/// environment's id, which links and routes use, is its own.
pub const ENVIRONMENT_LABEL: &str = "dummyPlane";

/// The environment the engine and its commands run in: dummyPlane's, without the session's, no telemetry, and the
/// engine named dummyPlane rather than after the PC.
fn clean_env(command: &mut Command) {
    for (name, _) in std::env::vars_os() {
        if is_session_var(&name) {
            command.env_remove(name);
        }
    }
    command
        .env("T3CODE_TELEMETRY_ENABLED", "false")
        .env("DO_NOT_TRACK", "1")
        .env("T3CODE_ENVIRONMENT_LABEL", ENVIRONMENT_LABEL);
}

/// `off`: set, it ends the program and fails.
fn issue_token(
    exe: &Path,
    leading: &[String],
    home: &Path,
    off: &AtomicBool,
) -> Result<String, String> {
    let mut command = Command::new(exe);
    command
        .args(leading)
        .args(["auth", "session", "issue", "--base-dir"])
        .arg(home)
        .args(["--token-only", "--label", "dummyPlane"]);
    clean_env(&mut command);
    let output = output_unless(hide_window(&mut command), TOKEN_TIMEOUT, off)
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

/// A session of the engine's for another of its clients (the Chat view's proxy, `chat_client`): `scopes` alone, so
/// the engine itself refuses what lies beyond them.
pub fn issue_session(launch: &Launch, scopes: &[&str], label: &str) -> Result<String, String> {
    let home = launch.data_dir.join("engine").join("home");
    let mut command = Command::new(engine_exe(launch));
    command
        .args(&launch.leading_args)
        .args(["auth", "session", "issue", "--base-dir"])
        .arg(&home)
        .args(["--token-only", "--label", label]);
    for scope in scopes {
        command.args(["--scope", scope]);
    }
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

struct Answer {
    status: u16,
    body: String,
}

/// One request to the engine, by plain HTTP. 1.0: the answer comes whole, not in chunks, and the connection closes.
fn http(port: u16, method: &str, path: &str, token: Option<&str>) -> std::io::Result<Answer> {
    http_within(Duration::from_secs(2), port, method, path, token)
}

/// `http`, the connection waited for `connect` at most.
fn http_within(
    connect: Duration,
    port: u16,
    method: &str,
    path: &str,
    token: Option<&str>,
) -> std::io::Result<Answer> {
    let address = SocketAddr::from((Ipv4Addr::LOCALHOST, port));
    let mut stream = TcpStream::connect_timeout(&address, connect)?;
    stream.set_read_timeout(Some(Duration::from_secs(3)))?;
    stream.set_write_timeout(Some(Duration::from_secs(3)))?;
    let authorization = token.map_or(String::new(), |token| {
        format!("Authorization: Bearer {token}\r\n")
    });
    // In one piece: an answer to the first piece alone would close the connection under the rest.
    let request = format!(
        "{method} {path} HTTP/1.0\r\nHost: 127.0.0.1:{port}\r\n{authorization}Content-Length: 0\r\nConnection: close\r\n\r\n"
    );
    stream.write_all(request.as_bytes())?;
    let mut raw = Vec::new();
    // An answer cut short (a reset after the last byte, on Windows) still says its status.
    let cut = stream.take(ANSWER_LIMIT).read_to_end(&mut raw).err();
    let status = status_of(&raw)
        .ok_or_else(|| cut.unwrap_or_else(|| std::io::Error::other("no status line")))?;
    let text = String::from_utf8_lossy(&raw);
    let body = text.split_once("\r\n\r\n").map_or("", |(_, body)| body);
    Ok(Answer {
        status,
        body: body.to_string(),
    })
}

/// The version the engine says it is, in its environment's description.
fn version_in(body: &str) -> Option<&str> {
    let rest = body.split_once(r#""serverVersion":""#)?.1;
    Some(rest.split_once('"')?.0)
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
    use crate::agents::browser_guard::tests::beside_engines;
    use crate::agents::engine_fetch::Pinned;

    fn launch(dir: &Path) -> Launch {
        Launch {
            data_dir: dir.to_path_buf(),
            engine_dir: dir.join("installed"),
            exe_override: None,
            leading_args: Vec::new(),
            limits: Limits::default(),
            version: Some(VERSION.into()),
            mcp_url: "http://127.0.0.1:1/mcp".into(),
            guard_url: "http://127.0.0.1:1/chat-guard?t=k".into(),
            default_prompt: String::new(),
            proxy: None,
            bridge_exe: dir.join("dummyplane-mcp-bridge.exe"),
        }
    }

    /// The version the stand-in engine says it is, unless its plan says another.
    const VERSION: &str = "1.2.3";

    #[test]
    fn a_chat_bound_to_a_node_acts_as_that_node_with_the_engine_key() {
        let chats = ChatBindings::default();
        chats.set_key(Some("engine-key".into()));
        chats.bind("node-1", "thread-a", "/work");
        assert_eq!(
            chats.node_for("engine-key", "thread-a"),
            Some("node-1".into())
        );
    }

    #[test]
    fn an_unknown_chat_or_another_key_or_no_chat_acts_as_nobody() {
        let chats = ChatBindings::default();
        chats.bind("node-1", "thread-a", "/work");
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
        chats.bind("node-1", "thread-a", "/work");
        chats.bind("node-1", "thread-b", "/work");
        chats.bind("node-2", "thread-c", "/work");
        chats.unbind("node-1");
        assert_eq!(chats.node_for("k", "thread-a"), None);
        assert_eq!(chats.node_for("k", "thread-b"), None);
        assert_eq!(chats.node_for("k", "thread-c"), Some("node-2".into()));
        // A chat taken by another node goes to that node.
        chats.bind("node-3", "thread-c", "/work");
        assert_eq!(chats.node_for("k", "thread-c"), Some("node-3".into()));
    }

    /// Checked on the real engine (2026-12-20): the chat's id comes in the header, and the question reaches the person
    /// with its reason, in a chat that asks before it acts and in one with full access.
    #[test]
    fn a_chat_of_no_kit_starts_with_the_floor_of_every_kit_and_what_it_is_told() {
        let _engines = beside_engines();
        let dir = tempfile::tempdir().unwrap();
        let mut launch = launch(dir.path());
        launch.default_prompt = "told".into();
        fs::create_dir_all(&launch.engine_dir).unwrap();
        fs::write(engine_exe(&launch), "").unwrap();
        fs::write(&launch.bridge_exe, "").unwrap();
        let files = Files::ready(&launch).unwrap();
        let written: serde_json::Value =
            serde_json::from_slice(&fs::read(&files.allow).unwrap()).unwrap();
        assert_eq!(
            written,
            chat_kit::settings(&launch.guard_url, chat_kit::KitRole::Agent, None)
        );
        assert_eq!(fs::read_to_string(&files.prompt).unwrap(), "told");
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

    /// The engine's `record` sends nothing with these: no usage data, and no feedback report.
    #[test]
    fn the_engine_runs_with_its_telemetry_off() {
        let mut command = Command::new("engine");
        clean_env(&mut command);
        for (name, value) in [("T3CODE_TELEMETRY_ENABLED", "false"), ("DO_NOT_TRACK", "1")] {
            let set = command.get_envs().find(|(key, _)| *key == OsStr::new(name));
            assert_eq!(set.and_then(|(_, v)| v), Some(OsStr::new(value)), "{name}");
        }
    }

    #[test]
    fn the_engine_is_named_dummyplane_never_after_the_pc() {
        let mut command = Command::new("t3");
        clean_env(&mut command);
        let label = command
            .get_envs()
            .find(|(name, _)| *name == OsStr::new("T3CODE_ENVIRONMENT_LABEL"))
            .and_then(|(_, value)| value);
        assert_eq!(label, Some(OsStr::new("dummyPlane")));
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
    fn the_log_keeps_what_the_engine_prints_but_its_start_code() {
        // As the engine prints it at its start (0.1.16).
        let printed = "listening\nT3 Code server is ready.\nConnection string: http://127.0.0.1:9\nToken: ABCD-1234\nPairing URL: http://127.0.0.1:9/pair#token=ABCD-1234\nApp link: t3code://pair?x=ABCD-1234\n\n  █▀▀▄ ▄█\n  ▀ ▀  ▀\n\nrun started\nlast, with no end of line";
        let mut log = Vec::new();
        keep_log(printed.as_bytes(), &mut log);
        let log = String::from_utf8(log).unwrap();
        assert!(!log.contains("ABCD-1234") && !log.contains('█') && !log.contains('▀'));
        for kept in [
            "listening\n",
            "server is ready.",
            "http://127.0.0.1:9\n",
            "run started\nlast, with no end of line",
        ] {
            assert!(log.contains(kept), "{kept}: {log}");
        }
        assert_eq!(log.matches("start code is left out").count(), 2);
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
            default_prompt_path: "C:/data/engine/home/dummyplane-prompt.md".into(),
            kits: vec!["dp-1".into()],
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
                "defaultPromptPath": "C:/data/engine/home/dummyplane-prompt.md",
                "kits": ["dp-1"],
            })
        );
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
            version: Some(Pinned::of_app().version),
            ..launch(dir.path())
        };
        fs::write(&launch.bridge_exe, "").unwrap();
        let started = Instant::now();
        let info = state.start(&launch).unwrap();
        println!("started in {:?}: {info:?}", started.elapsed());
        assert_eq!(
            http(port_of(&info.url), "GET", READY_PATH, None)
                .unwrap()
                .status,
            200
        );
        assert!(!info.token.is_empty() && !info.token.contains('\n'));
        assert_eq!(info.bridge.env[0].value, launch.mcp_url);
        let key = info.bridge.env[1].value.clone();
        assert_eq!(
            fs::read_to_string(&info.allow_settings_path).unwrap(),
            serde_json::to_string_pretty(&chat_kit::settings(
                &launch.guard_url,
                chat_kit::KitRole::Agent,
                None
            ))
            .unwrap()
        );
        // The same facts while it lives; the key and the chats work.
        assert_eq!(state.start(&launch).unwrap(), info);
        state.bind_chat("node-1", "thread-a", "/work");
        assert_eq!(state.node_for(&key, "thread-a"), Some("node-1".into()));
        state.unbind_chat("node-1");
        assert_eq!(state.node_for(&key, "thread-a"), None);
        // Ended with its tree: nobody answers on its port any more.
        let port = port_of(&info.url);
        state.stop();
        assert!(!listens(port));
        // And started again after it ended.
        let again = state.start(&launch).unwrap();
        assert_ne!(again.url, info.url);
        // A second dummyPlane on the same home is told so.
        let other = Launch {
            limits: Limits {
                owner: Duration::from_secs(3),
                ..Limits::default()
            },
            exe_override: launch.exe_override.clone(),
            version: None,
            ..self::launch(dir.path())
        };
        let error = EngineState::default().start(&other).unwrap_err();
        assert!(error.starts_with("engine-owned: "), "{error}");
        state.stop();
    }

    /// The real engine on its own database, by hand as above: what it keeps reads through, a copy brought back starts,
    /// and what it calls damaged is refused.
    #[test]
    #[ignore = "starts the real engine"]
    fn engine_live_brings_its_database_back() {
        let Some(exe) = std::env::var_os("DUMMYPLANE_ENGINE_EXE") else {
            panic!("DUMMYPLANE_ENGINE_EXE is not set");
        };
        let dir = tempfile::tempdir().unwrap();
        let state = EngineState::default();
        let launch = Launch {
            exe_override: Some(PathBuf::from(exe)),
            version: Some(Pinned::of_app().version),
            ..launch(dir.path())
        };
        fs::write(&launch.bridge_exe, "").unwrap();
        // The first start makes the database, the second copies it.
        for _ in 0..2 {
            state.start(&launch).unwrap();
            state.stop();
        }
        let copy = dir.path().join("engine").join("copies").join("1");
        assert!(
            copy.join("statev2.sqlite").is_file(),
            "{:?}",
            state.copy_missed()
        );
        let userdata = dir.path().join("engine").join("home").join("userdata");
        let database = userdata.join("statev2.sqlite");
        fs::write(&database, "").unwrap();
        let why = state.start(&launch).unwrap_err();
        assert!(why.starts_with("engine-damaged: copy="), "{why}");
        state.bring_back(&launch).unwrap();
        state.stop();
        // It begins as a database and is none past that: the engine says so itself.
        let mut bytes = fs::read(&database).unwrap();
        bytes[100..4096].fill(0xAA);
        fs::write(&database, bytes).unwrap();
        let _ = fs::remove_file(userdata.join("statev2.sqlite-wal"));
        let _ = fs::remove_file(userdata.join("statev2.sqlite-shm"));
        let why = state.start(&launch).unwrap_err();
        assert!(why.starts_with("engine-damaged: copy="), "{why}");
        assert!(!why.contains("copy=none"), "{why}");
        state.begin_anew(&launch).unwrap();
        state.stop();
    }

    fn port_of(url: &str) -> u16 {
        url.rsplit(':').next().unwrap().parse().unwrap()
    }

    // Cases ported from upstream v0.1.16, apps/desktop/src/backend/DesktopBackendManager.test.ts, DesktopHomeOwner.test.ts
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
            // One issued after the first is past its time (`expired`) is another.
            let renewed = if home.join("expired").exists() {
                "-renewed"
            } else {
                ""
            };
            // Whether it was asked for before the engine was ready (`token_was_early`).
            if !home.join("ready").exists() {
                fs::write(home.join("early"), "").unwrap();
            }
            println!("\nstand-in-token{renewed}");
            std::process::exit(0);
        }
        let plan = fs::read_to_string(home.join("stand-in.txt")).unwrap_or_default();
        let told = |key: &str| plan.lines().find_map(|line| line.strip_prefix(key));
        note_start(&home);
        if fs::remove_file(home.join("ends-once")).is_ok() {
            std::process::exit(1);
        }
        if home.join("held").exists() {
            eprintln!("another engine owns this home");
            std::process::exit(OWNED);
        }
        if let Some(code) = told("exit=") {
            eprintln!("{}", told("says=").unwrap_or("its last words"));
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
        let version = told("version=").unwrap_or(VERSION);
        let described = format!(r#"{{"platform":{{"os":"windows"}},"serverVersion":"{version}"}}"#);
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, port)).unwrap();
        loop {
            let (mut stream, _) = listener.accept().unwrap();
            let mut request = [0u8; 2048];
            let read = stream.read(&mut request).unwrap_or(0);
            let request = String::from_utf8_lossy(&request[..read]).into_owned();
            let (status, body) = if request.starts_with("POST /api/auth/websocket-ticket") {
                // A server that is not the one started here knows nothing of the token.
                // A token past its time: the first one, once the test says so.
                let past =
                    home.join("expired").exists() && request.contains("Bearer stand-in-token\r\n");
                if told("stranger").is_some() || past {
                    ("401 Unauthorized", "{}")
                } else {
                    ("200 OK", r#"{"ticket":"once"}"#)
                }
            } else if started.elapsed() < ready_after {
                ("503 Service Unavailable", "{}")
            } else {
                let _ = fs::write(home.join("ready"), "");
                ("200 OK", described.as_str())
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
        fs::write(dir.join("dummyplane-mcp-bridge.exe"), "").unwrap();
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
        let _engines = beside_engines();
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
        let _engines = beside_engines();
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
        let _engines = beside_engines();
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
        let _engines = beside_engines();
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

    /// The engine runs below the user's programs as agents' terminals do, from its start, and follows the setting.
    #[cfg(windows)]
    #[test]
    fn the_engine_runs_at_the_agents_low_priority_and_follows_the_setting() {
        use windows_sys::Win32::Foundation::CloseHandle;
        use windows_sys::Win32::System::Threading::{
            BELOW_NORMAL_PRIORITY_CLASS, GetPriorityClass, OpenProcess,
            PROCESS_QUERY_LIMITED_INFORMATION,
        };
        let class = |pid: u32| {
            // SAFETY: the handle opened is closed at once.
            unsafe {
                let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
                assert!(!handle.is_null(), "process {pid} is not there");
                let class = GetPriorityClass(handle);
                CloseHandle(handle);
                class
            }
        };
        let _engines = beside_engines();
        let dir = tempfile::tempdir().unwrap();
        let state = EngineState::default();
        state.start(&stand_in(dir.path(), "")).unwrap();
        let pid: u32 = fs::read_to_string(home_of(dir.path()).join("starts"))
            .unwrap()
            .trim()
            .parse()
            .unwrap();
        let low = class(pid);
        state.set_low_priority(false);
        let off = class(pid);
        state.set_low_priority(true);
        let again = class(pid);
        state.stop();
        assert_eq!(low, BELOW_NORMAL_PRIORITY_CLASS);
        // Back beside the user's programs: this test's own class, unless a job above it holds it lower.
        assert!(
            off != BELOW_NORMAL_PRIORITY_CLASS
                || class(std::process::id()) == BELOW_NORMAL_PRIORITY_CLASS,
            "{off}"
        );
        assert_eq!(again, BELOW_NORMAL_PRIORITY_CLASS);
    }

    #[test]
    fn a_start_right_after_a_stop_gives_a_new_engine() {
        let _engines = beside_engines();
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
    fn a_session_token_the_engine_no_longer_takes_is_made_again() {
        let _engines = beside_engines();
        let dir = tempfile::tempdir().unwrap();
        let state = EngineState::default();
        let first = state.start(&stand_in(dir.path(), "")).unwrap();
        fs::write(home_of(dir.path()).join("expired"), "").unwrap();
        let again = state.start(&stand_in(dir.path(), "")).unwrap();
        assert_eq!(again.url, first.url);
        assert_ne!(again.token, first.token);
        // And kept: the next asker gets the new one, from the same engine.
        assert_eq!(state.start(&stand_in(dir.path(), "")).unwrap(), again);
        assert_eq!(starts(dir.path()), 1);
        state.stop();
    }

    /// A database of one chat where the engine keeps its own.
    fn chats_database(dir: &Path) -> PathBuf {
        let userdata = home_of(dir).join("userdata");
        fs::create_dir_all(&userdata).unwrap();
        let path = userdata.join("statev2.sqlite");
        rusqlite::Connection::open(&path)
            .unwrap()
            .execute_batch("CREATE TABLE chats(name TEXT)")
            .unwrap();
        path
    }

    /// Whether the token of the last start was asked for before its engine was ready; forgotten for the next.
    fn token_was_early(dir: &Path) -> bool {
        let _ = fs::remove_file(home_of(dir).join("ready"));
        fs::remove_file(home_of(dir).join("early")).is_ok()
    }

    #[test]
    fn the_token_is_made_while_an_engine_that_started_here_before_starts_again() {
        let _engines = beside_engines();
        let dir = tempfile::tempdir().unwrap();
        let state = EngineState::default();
        chats_database(dir.path());
        let slow = "ready_after=2500";
        // Its first start may have the database to make or to bring up: alone.
        state.start(&stand_in(dir.path(), slow)).unwrap();
        state.stop();
        assert!(!token_was_early(dir.path()));
        let info = state.start(&stand_in(dir.path(), slow)).unwrap();
        assert_eq!(info.token, "stand-in-token");
        state.stop();
        assert!(token_was_early(dir.path()));
        // Another version, or a database that is gone: alone again.
        let other = Launch {
            version: Some("9.9.9".into()),
            ..stand_in(dir.path(), "ready_after=2500\nversion=9.9.9")
        };
        state.start(&other).unwrap();
        state.stop();
        assert!(!token_was_early(dir.path()));
    }

    #[test]
    fn an_engine_that_ends_beside_its_token_is_started_once_more_alone() {
        let _engines = beside_engines();
        let dir = tempfile::tempdir().unwrap();
        let state = EngineState::default();
        chats_database(dir.path());
        state.start(&stand_in(dir.path(), "")).unwrap();
        state.stop();
        fs::write(home_of(dir.path()).join("ends-once"), "").unwrap();
        state.start(&stand_in(dir.path(), "")).unwrap();
        state.stop();
        assert_eq!(starts(dir.path()), 3);
        // One that ends every time is said, after that one more try.
        let error = state.start(&stand_in(dir.path(), "exit=3")).unwrap_err();
        assert!(error.contains("its last words"), "{error}");
        assert_eq!(starts(dir.path()), 5);
    }

    #[test]
    fn a_copy_that_does_not_read_through_is_told_after_the_start_and_replaces_none() {
        let _engines = beside_engines();
        let dir = tempfile::tempdir().unwrap();
        let state = EngineState::default();
        let database = chats_database(dir.path());
        state.start(&stand_in(dir.path(), "")).unwrap();
        state.stop();
        assert_eq!(state.copy_missed(), None);
        let first = dir.path().join("engine").join("copies").join("1");
        let good = fs::read(first.join("statev2.sqlite")).unwrap();
        // It begins as a database, and is none past that.
        let mut bytes = fs::read(&database).unwrap();
        bytes[100..].fill(0xAA);
        fs::write(&database, bytes).unwrap();
        state.start(&stand_in(dir.path(), "")).unwrap();
        assert_eq!(state.copy_missed().unwrap().why, "damaged");
        assert_eq!(state.copy_missed(), None);
        state.stop();
        assert_eq!(fs::read(first.join("statev2.sqlite")).unwrap(), good);
    }

    #[test]
    fn a_refused_start_is_answered_by_the_copy_or_by_beginning_anew() {
        let _engines = beside_engines();
        let dir = tempfile::tempdir().unwrap();
        let state = EngineState::default();
        let database = chats_database(dir.path());
        let whole = fs::read(&database).unwrap();
        state.start(&stand_in(dir.path(), "")).unwrap();
        // While nothing stopped a start, neither answer touches the files.
        assert!(state.begin_anew(&stand_in(dir.path(), "")).is_err());
        state.stop();
        assert!(state.bring_back(&stand_in(dir.path(), "")).is_err());
        assert_eq!(fs::read(&database).unwrap(), whole);

        fs::write(&database, "").unwrap();
        let error = state.start(&stand_in(dir.path(), "")).unwrap_err();
        assert!(error.starts_with("engine-damaged: copy="), "{error}");
        assert!(!error.contains("copy=none"), "{error}");
        assert_eq!(starts(dir.path()), 1);
        state.bring_back(&stand_in(dir.path(), "")).unwrap();
        assert_eq!(fs::read(&database).unwrap(), whole);
        assert_eq!(starts(dir.path()), 2);
        state.stop();

        fs::write(&database, "").unwrap();
        assert!(state.start(&stand_in(dir.path(), "")).is_err());
        state.begin_anew(&stand_in(dir.path(), "")).unwrap();
        assert!(!database.exists());
        state.stop();
        let aside = dir.path().join("engine").join("set-aside");
        assert_eq!(fs::read_dir(aside).unwrap().count(), 2);
    }

    #[test]
    fn what_the_engine_calls_damaged_is_refused_the_same_way() {
        let _engines = beside_engines();
        let dir = tempfile::tempdir().unwrap();
        let state = EngineState::default();
        let database = chats_database(dir.path());
        for says in [
            "exit=1\nsays=The database at x is damaged or is not a SQLite database",
            "exit=1\nsays=  [cause]: Error: database disk image is malformed",
        ] {
            let error = state.start(&stand_in(dir.path(), says)).unwrap_err();
            assert!(error.starts_with("engine-damaged: copy=none: "), "{error}");
        }
        // With nothing to go back to, only beginning anew answers it.
        assert!(state.bring_back(&stand_in(dir.path(), "")).is_err());
        assert!(database.is_file());
        state.begin_anew(&stand_in(dir.path(), "")).unwrap();
        assert!(!database.exists());
        state.stop();
    }

    #[test]
    fn two_starts_at_once_give_one_engine() {
        let _engines = beside_engines();
        let dir = tempfile::tempdir().unwrap();
        let state = EngineState::default();
        let launch = stand_in(dir.path(), "ready_after=500");
        let (first, second) = std::thread::scope(|scope| {
            let other = scope.spawn(|| state.start(&launch));
            (state.start(&launch), other.join().unwrap())
        });
        assert_eq!(first.unwrap(), second.unwrap());
        assert_eq!(starts(dir.path()), 1);
        state.stop();
    }

    #[test]
    fn an_engine_that_ended_is_started_again_when_asked_for() {
        let _engines = beside_engines();
        let dir = tempfile::tempdir().unwrap();
        let state = EngineState::default();
        let first = state.start(&stand_in(dir.path(), "")).unwrap();
        lock(&state.process).as_mut().unwrap().child.kill().unwrap();
        assert!(within(Duration::from_secs(5), || !listens(port_of(
            &first.url
        ))));
        let second = state.start(&stand_in(dir.path(), "")).unwrap();
        assert!(listens(port_of(&second.url)));
        // The key of the engine that ended opens nothing any more.
        state.bind_chat("node", "thread", "/work");
        let key = |info: &EngineInfo| info.bridge.env[1].value.clone();
        assert_eq!(state.node_for(&key(&first), "thread"), None);
        assert_eq!(state.node_for(&key(&second), "thread"), Some("node".into()));
        state.stop();
    }

    #[test]
    fn an_engine_of_another_version_is_refused_and_ended() {
        let _engines = beside_engines();
        let dir = tempfile::tempdir().unwrap();
        let state = EngineState::default();
        let error = state
            .start(&stand_in(dir.path(), "version=9.9.9"))
            .unwrap_err();
        assert_eq!(
            error,
            format!("engine-version: found 9.9.9, needs {VERSION}")
        );
        assert!(lock(&state.process).is_none());
        // One pointed at by hand (`DUMMYPLANE_ENGINE_EXE`) may be any.
        let any = Launch {
            version: None,
            ..stand_in(dir.path(), "version=9.9.9")
        };
        state.start(&any).unwrap();
        state.stop();
    }

    #[test]
    fn the_version_asked_for_is_the_one_the_build_pins() {
        let pinned = Pinned::of_app().version;
        assert!(pinned.split('.').count() == 3, "{pinned}");
        assert!(include_str!("../../engine.json").contains(&format!("t3-{pinned}-win32-x64.zip")));
    }

    #[test]
    fn a_start_without_the_tool_bridge_says_so() {
        let dir = tempfile::tempdir().unwrap();
        let launch = stand_in(dir.path(), "");
        fs::remove_file(&launch.bridge_exe).unwrap();
        // Without it every chat would run with none of dummyPlane's tools, and no word of it.
        let error = EngineState::default().start(&launch).unwrap_err();
        assert_eq!(
            error,
            format!(
                "engine-failed: the tool bridge is missing: {}",
                launch.bridge_exe.display()
            )
        );
        assert_eq!(starts(dir.path()), 0);
    }

    #[test]
    fn a_stop_asked_while_the_engine_starts_is_not_lost() {
        let _engines = beside_engines();
        let dir = tempfile::tempdir().unwrap();
        let state = EngineState::default();
        let launch = stand_in(dir.path(), "ready_after=3000\nchatter");
        let port_file = home_of(dir.path()).join("chatter-port");
        std::thread::scope(|scope| {
            let starting = scope.spawn(|| state.start(&launch));
            assert!(within(Duration::from_secs(20), || {
                fs::read_to_string(&port_file).is_ok_and(|port| !port.is_empty())
            }));
            let asked = Instant::now();
            state.stop();
            assert!(
                asked.elapsed() < Duration::from_secs(2),
                "the app's end waits for a start"
            );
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
        let _engines = beside_engines();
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
        let _engines = beside_engines();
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

    /// Upstream's own case is for macOS and Linux, where a process outlives the one that started it: ours is not held there.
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
    fn the_engine_is_looked_for_in_its_folder_and_nowhere_else() {
        let dir = tempfile::tempdir().unwrap();
        let name = if cfg!(windows) { "t3.exe" } else { "t3" };
        let looked = engine_exe(&launch(dir.path()));
        assert_eq!(looked, dir.path().join("installed").join(name));
    }
}
