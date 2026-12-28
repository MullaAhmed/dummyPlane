//! The Chat view's client: the chat engine's own web client (MIT), built from its source at the engine's tag
//! (`t3/build.mjs`, rebranded by overrides), served by our proxy (`proxy`) and framed by the app.
//!
//! `chat_client_open` starts the proxy, with its own session on the engine (`SCOPES`: no relay, no access writes, no
//! provider logins, no server upkeep), and answers the page's address with this run's secret. Every call of the client
//! passes the gate (`gate`, `t3/gate.json`); what the app must judge is sent as the `chat-client-gate` event and
//! answered with `chat_client_gate_answer`. Without a built client the app keeps its own Chat view.

pub mod app_bridge;
mod bundle;
pub mod gate;
mod lan;
pub mod proxy;
pub mod remote;
mod tailscale;
pub mod web_access;
pub mod ws;

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{Sender, channel};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::agents::engine::{Bridge, EngineState};
use crate::sync::lock;
use proxy::{AppDoor, Door, Judge, Proxy, Verdict};

/// What the proxy's session may do on the engine: the scopes the engine itself then refuses beyond, a second wall
/// behind the gate's default refusal. No terminal: a shell as the person, in any folder (dummyPlane's terminals are
/// on its canvas). No file written either (`projects.writeFile` is refused, and is all that right is for). The settings,
/// for the few the gate names one by one (`server.updateSettings`, the shortcuts): it refuses every other.
pub const SCOPES: [&str; 7] = [
    "orchestration:read",
    "orchestration:operate",
    "preview:operate",
    "diagnostics:read",
    "filesystem:read",
    "settings:write",
    "access:read",
];

/// How long a gated call waits for the app. A send is given up by the client after 60 s.
const ANSWER_TIMEOUT: Duration = Duration::from_secs(45);

/// The app's origins: the only ones that may frame the page. The dev server's only in a debug build: in a release,
/// any program serving port 1420 could frame it.
fn frame_ancestors() -> String {
    let app = "http://tauri.localhost https://tauri.localhost tauri://localhost";
    if cfg!(debug_assertions) {
        format!("{app} http://localhost:1420")
    } else {
        app.to_string()
    }
}

/// The page's own name: a loopback name of this run (`*.localhost` is loopback in WebView2 as in Chromium), so the
/// secret's cookie, kept to this host, is never sent to another port of 127.0.0.1 (an image in a thread could name one).
fn page_host() -> String {
    format!(
        "dp-{}.localhost",
        &uuid::Uuid::new_v4().simple().to_string()[..16]
    )
}

#[derive(Default)]
pub struct ChatClientState {
    running: Mutex<Option<Running>>,
    session: Arc<Mutex<Option<Session>>>,
    pending: Arc<Mutex<HashMap<u64, Sender<Verdict>>>>,
    next: Arc<AtomicU64>,
}

struct Running {
    proxy: Proxy,
    secret: String,
}

/// The proxy's session on one start of the engine: its port, and the token issued for it.
#[derive(Clone)]
struct Session {
    /// The start it was issued on: each has a key of its own here, which a renewed token leaves as it is.
    engine: Bridge,
    port: u16,
    token: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatClientInfo {
    /// False when no client is built: the app keeps its own Chat view.
    pub available: bool,
    /// The page to frame, with this run's secret; empty when not available.
    pub url: String,
}

/// What the app answers a gated call.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum Answer {
    Pass,
    Payload { payload: Value },
    Refuse { words: String },
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct GateEvent {
    id: u64,
    #[serde(flatten)]
    ask: gate::Ask,
    payload: Value,
}

/// Where the built client is: `DUMMYPLANE_CHAT_CLIENT`, the app's resources, then (in a debug build) the source tree's.
pub fn bundle_dir(app: &AppHandle) -> Option<PathBuf> {
    let candidates = [
        std::env::var_os("DUMMYPLANE_CHAT_CLIENT").map(PathBuf::from),
        app.path()
            .resource_dir()
            .ok()
            .map(|dir| dir.join("chat-client")),
        cfg!(debug_assertions)
            .then(|| PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("chat-client")),
    ];
    candidates
        .into_iter()
        .flatten()
        .find(|dir| dir.join("index.html").is_file())
}

struct AppEngine {
    session: Arc<Mutex<Option<Session>>>,
    /// The start of the engine that runs, if one does.
    running: Box<dyn Fn() -> Option<Bridge> + Send + Sync>,
}

impl proxy::Engine for AppEngine {
    /// Looked at on every call: once the start the session was issued on is over, its port is anyone's to take, so the
    /// session is forgotten, and the next `renew_session` issues one.
    fn target(&self) -> Option<(u16, String)> {
        let mut session = lock(&self.session);
        // Asked with the session held, so that one issued meanwhile is not judged by the start before.
        let running = (self.running)();
        session.take_if(|s| running.as_ref() != Some(&s.engine));
        session.as_ref().map(|s| (s.port, s.token.clone()))
    }
}

struct AppJudge {
    app: AppHandle,
    pending: Arc<Mutex<HashMap<u64, Sender<Verdict>>>>,
    next: Arc<AtomicU64>,
}

impl gate::Chats for AppJudge {
    fn bound(&self, thread_id: &str) -> bool {
        self.app
            .state::<EngineState>()
            .chat_home(thread_id)
            .is_some()
    }
}

impl Judge for AppJudge {
    fn ask(&self, ask: gate::Ask, payload: Value) -> Verdict {
        let id = self.next.fetch_add(1, Ordering::SeqCst);
        let (tx, rx) = channel();
        lock(&self.pending).insert(id, tx);
        let sent = self
            .app
            .emit("chat-client-gate", GateEvent { id, ask, payload });
        let verdict = match sent {
            Ok(()) => rx
                .recv_timeout(ANSWER_TIMEOUT)
                .unwrap_or_else(|_| Verdict::Refuse(gate::words("unanswered"))),
            Err(_) => Verdict::Refuse(gate::words("no-app")),
        };
        lock(&self.pending).remove(&id);
        verdict
    }
}

fn port_of(url: &str) -> Option<u16> {
    url.rsplit(':').next()?.trim_end_matches('/').parse().ok()
}

/// Starts the Chat view's server, or answers the one that runs. The engine must run: its session is issued for it.
#[tauri::command]
pub async fn chat_client_open(app: AppHandle) -> Result<ChatClientInfo, String> {
    tauri::async_runtime::spawn_blocking(move || open(&app))
        .await
        .map_err(|err| format!("chat-client-failed: {err}"))?
}

fn open(app: &AppHandle) -> Result<ChatClientInfo, String> {
    let Some(bundle) = bundle_dir(app) else {
        return Ok(ChatClientInfo {
            available: false,
            url: String::new(),
        });
    };
    renew_session(app)?;
    let state = app.state::<ChatClientState>();
    let mut running = lock(&state.running);
    if running.is_none() {
        let secret = format!(
            "{}{}",
            uuid::Uuid::new_v4().simple(),
            uuid::Uuid::new_v4().simple()
        );
        let settings = proxy::Settings {
            bundle,
            app: None,
            door: Door::App(AppDoor {
                frame_ancestors: frame_ancestors(),
                secret: secret.clone(),
                host: page_host(),
            }),
        };
        let (engine, judge) = engine_and_judge(app);
        let proxy = proxy::start(settings, engine, judge)
            .map_err(|err| format!("chat-client-failed: {err}"))?;
        crate::browser::set_app_port(crate::browser::AppPort::ChatClient, proxy.port);
        *running = Some(Running { proxy, secret });
    }
    let running = running.as_ref().expect("started above");
    Ok(ChatClientInfo {
        available: true,
        url: running.proxy.url(&running.secret),
    })
}

/// What a server of the client's calls the engine and the app by: one session and one gate for them all.
fn engine_and_judge(app: &AppHandle) -> (Arc<dyn proxy::Engine>, Arc<dyn Judge>) {
    let state = app.state::<ChatClientState>();
    let started = app.clone();
    let engine = Arc::new(AppEngine {
        session: state.session.clone(),
        running: Box::new(move || {
            let info = started.state::<EngineState>().running_info();
            info.map(|info| info.bridge)
        }),
    });
    let judge = Arc::new(AppJudge {
        app: app.clone(),
        pending: state.pending.clone(),
        next: state.next.clone(),
    });
    (engine, judge)
}

/// The proxy's session on the engine that runs: a new one after the engine started again.
fn renew_session(app: &AppHandle) -> Result<(), String> {
    let engine = app.state::<EngineState>();
    let info = engine
        .running_info()
        .ok_or("engine-not-running: start the engine first")?;
    let state = app.state::<ChatClientState>();
    let renew = lock(&state.session)
        .as_ref()
        .is_none_or(|s| s.engine != info.bridge);
    if renew {
        let port =
            port_of(&info.url).ok_or("chat-client-failed: the engine's address is unknown")?;
        let token = crate::commands::engine::issue_scoped_token(app, &SCOPES)?;
        *lock(&state.session) = Some(Session {
            engine: info.bridge.clone(),
            port,
            token,
        });
    }
    Ok(())
}

/// The app's answer to a gated call (`chat-client-gate`).
#[tauri::command]
pub fn chat_client_gate_answer(state: State<'_, ChatClientState>, id: u64, answer: Answer) {
    let verdict = match answer {
        Answer::Pass => Verdict::Pass,
        Answer::Payload { payload } => Verdict::Payload(payload),
        Answer::Refuse { words } => Verdict::Refuse(words),
    };
    if let Some(tx) = lock(&state.pending).remove(&id) {
        let _ = tx.send(verdict);
    }
}

/// Whether a built client is there, without starting anything.
#[tauri::command]
pub fn chat_client_available(app: AppHandle) -> bool {
    bundle_dir(&app).is_some()
}

impl Drop for ChatClientState {
    fn drop(&mut self) {
        if let Some(running) = lock(&self.running).take() {
            running.proxy.stop();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use proxy::Engine;

    fn start(key: &str) -> Bridge {
        Bridge {
            command: "bridge".into(),
            args: vec![key.into()],
            env: Vec::new(),
        }
    }

    #[test]
    fn nothing_is_sent_to_an_engine_that_ended_with_its_session() {
        let session = Arc::new(Mutex::new(None));
        let running = Arc::new(Mutex::new(Some(start("first"))));
        let now = running.clone();
        let engine = AppEngine {
            session: session.clone(),
            running: Box::new(move || lock(&now).clone()),
        };
        let issued = || Session {
            engine: start("first"),
            port: 4100,
            token: "first-token".into(),
        };
        *lock(&session) = Some(issued());
        assert_eq!(engine.target(), Some((4100, "first-token".into())));

        // It ended, or another one is starting; then the next one runs, its session not issued yet.
        for next in [None, Some(start("second"))] {
            *lock(&session) = Some(issued());
            *lock(&running) = next;
            assert_eq!(engine.target(), None);
            assert!(lock(&session).is_none(), "the old session is forgotten");
        }
    }
}
