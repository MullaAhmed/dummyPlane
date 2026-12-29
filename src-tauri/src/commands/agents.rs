//! Agent activity as the frontend sees it: the
//! hook server, the tracker, the `agent-activity` event and the snapshot.

use std::collections::{BTreeSet, HashMap, HashSet};
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use serde_json::{Value, json};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::agents::activity::{Activity, Change, HookSource, Tracker};
use crate::agents::claude_account::AccountCache;
use crate::agents::cli::AgentLaunch;
use crate::agents::codex_guard;
use crate::agents::delete_guard;
use crate::agents::engine::EngineState;
use crate::agents::extensions::{self, ClaudeExtensions, Places};
use crate::agents::full_auto;
use crate::agents::guard_addon;
use crate::agents::hooks_server::{self, HookHit, HookServer, HookSink};
use crate::agents::mcp::{Pending, Tokens};
use crate::agents::mode_gate::Held;
use crate::agents::model_proxy::{Grant, ModelProxy};
use crate::agents::subagents::{Emit, Job, SubagentHook, SubagentSnapshot, Subagents};
use crate::agents::unheard::{self, Unheard, Why};
use crate::agents::workplace::{Call, Workplaces};
use crate::agents::{
    claude_settings, claude_theme, codex_profile, forked_skills, mcp_files, presets, prompts,
};
use crate::agents::{codex_usage, extras, gemini_extension, gemini_policy, gemini_usage, models};
use crate::db::Db;
use crate::error::{AppError, AppResult};
use crate::library::approvals::Approvals;
use crate::library::hold::{self, CodexHold, Hold, Way};
use crate::library::setup::Program;
use crate::memory;
use crate::pty::PtyManager;
use crate::pty::browsers::{Gate, Question};
use crate::pty::shell::{
    Agent, AgentHooks, ClaudeLaunch, CodexLaunch, Role, find_git_bash, real_program,
    usable_add_dir, which_locate,
};
use crate::pty::watch;
use crate::skills;
use crate::sync::lock;

/// Quiet terminals are checked this often (the 1.5 s rule).
const TICK: Duration = Duration::from_millis(250);
/// An MCP call the interface has not answered by then fails.
const MCP_TIMEOUT: Duration = Duration::from_secs(30);
/// The same for a call that works on the disk: `warm_worktree` alone waits 45 s for its copy, and a worktree that took
/// 40 s on a loaded PC was made, but answered "not responding" at 30. Under the 60 s a CLI gives a tool.
const DISK_CALL_TIMEOUT: Duration = Duration::from_secs(55);

/// How long the interface has to answer a call.
fn answer_limit(method: &str, params: &Value) -> Duration {
    let tool = params["name"].as_str().unwrap_or_default();
    if method == "tools/call" && matches!(tool, "make_worktree" | "warm_worktree") {
        DISK_CALL_TIMEOUT
    } else {
        MCP_TIMEOUT
    }
}
/// The subagents' transcripts are read this often.
const SUBAGENT_POLL: Duration = Duration::from_millis(350);
/// How often the unheard Claude terminals are looked at: each look lists the PC's processes.
const UNHEARD_LOOK: Duration = Duration::from_secs(2);

pub struct AgentState {
    tracker: Mutex<Tracker>,
    hooks: Option<HookServer>,
    /// The curl config that carries the server's token.
    curl_config: Option<PathBuf>,
    /// The bash that runs the status line script: Git Bash on Windows, else `bash`. None when Windows has no Git Bash.
    status_bash: Option<PathBuf>,
    hooks_dir: PathBuf,
    mcp_dir: PathBuf,
    /// Where the Gemini extension's folder is made: it stays between runs (Gemini has it linked in place).
    gemini_dir: PathBuf,
    /// Where each Claude session's plugin of the project's skills is made (`skills::session_plugin`).
    skills_dir: PathBuf,
    /// One token per Claude launch, naming its node.
    mcp_tokens: Tokens,
    mcp_calls: Pending,
    subagents: Mutex<Subagents>,
    /// What each Claude session's last turn left running behind it (`HookHit::background`): its
    /// background tasks and crons. A session missing here has said nothing of them.
    background: Mutex<HashMap<String, u32>>,
    /// The `.claude.json` each Claude terminal's account is read from: its profile's, else the default one.
    claude_json: Mutex<HashMap<String, PathBuf>>,
    /// The Claude terminals not yet heard by a hook: one up, or at work, and unheard says so on its card.
    unheard: Mutex<Unheard>,
    /// Per Claude terminal, the mark its add-on leaves once loaded; none where it has no add-on. A terminal not here
    /// is not a Claude's.
    add_ons: Mutex<HashMap<String, Option<PathBuf>>>,
    /// The worktree each agent works in, as its calls say.
    workplaces: Mutex<Workplaces>,
    accounts: AccountCache,
}

impl AgentState {
    /// The URL of dummyPlane's MCP server; none when the local server did not start.
    pub fn mcp_url(&self) -> Option<String> {
        self.hooks.as_ref().map(HookServer::mcp_url)
    }

    /// Where the commands of the engine's chats are read before they run.
    pub fn chat_guard_url(&self) -> Option<String> {
        self.hooks.as_ref().map(HookServer::chat_guard_url)
    }

    /// The chat of the engine whose calls came from Claude session `session` first (`ChatSessions::chat`).
    pub fn chat_of_session(&self, session: &str) -> Option<String> {
        self.hooks.as_ref()?.sessions.chat(session)
    }

    /// The terminals whose agent exited back to their shell ("Agent exited"): no agent is there, so the
    /// home screen does not count them among the live agents, like the interface's live-agent counts.
    pub fn left_nodes(&self) -> HashSet<String> {
        lock(&self.tracker)
            .snapshot()
            .into_iter()
            .filter(|change| change.left)
            .map(|change| change.node_id)
            .collect()
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct McpCallEvent {
    call_id: u64,
    node_id: String,
    method: String,
    params: Value,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SubagentsEvent {
    node_id: String,
    running: u32,
}

/// What a Claude session's last turn left running (`HookHit::background`); None once its session or
/// its process ended, or for a page that reloads, a session that has said nothing of it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
struct BackgroundEvent {
    node_id: String,
    running: Option<u32>,
}

/// A session's subagents went with it: their nodes go.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SubagentSessionEvent {
    node_id: String,
}

/// The conversation a Codex terminal is in, once Codex has saved it: the next "Resume" names it.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct CodexSessionEvent {
    node_id: String,
    session_id: String,
}

/// What a Codex thread's rollout said at the end of a turn: the plan's windows and the thread's tokens (`codex_usage`).
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct CodexUsageEvent {
    node_id: String,
    session_id: String,
    #[serde(flatten)]
    usage: codex_usage::CodexUsage,
}

/// What a Gemini conversation has used at the end of a turn: its tokens, read from its session file (`gemini_usage`).
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct GeminiUsageEvent {
    node_id: String,
    session_id: String,
    #[serde(flatten)]
    usage: gemini_usage::GeminiUsage,
}

/// What a Claude session's status line was given.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct StatusEvent {
    node_id: String,
    status: Value,
    /// The account the terminal's Claude is logged in to now, as an opaque id: none when its `.claude.json` names none.
    #[serde(skip_serializing_if = "Option::is_none")]
    account: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivityEvent {
    node_id: String,
    activity: Activity,
    since: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    message: Option<String>,
    /// Claude exited and the terminal is back at its shell (`SessionEnd`).
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    left: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivitySnapshot {
    hooks_available: bool,
    activities: Vec<ActivityEvent>,
    /// The sessions running subagents, for a page that reloads.
    subagents: Vec<SubagentsEvent>,
    /// What the Claude sessions' last turns left running, for a page that reloads.
    background: Vec<BackgroundEvent>,
}

/// Wall-clock milliseconds of `at`, given `now` and the wall clock at `now`:
/// the frontend shows how long an agent has been in its state.
pub fn epoch_ms(at: Instant, now: Instant, wall_now_ms: u64) -> u64 {
    wall_now_ms.saturating_sub(now.saturating_duration_since(at).as_millis() as u64)
}

fn wall_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis() as u64)
        .unwrap_or(0)
}

fn event(change: &Change) -> ActivityEvent {
    ActivityEvent {
        node_id: change.node_id.clone(),
        activity: change.activity,
        since: epoch_ms(change.since, Instant::now(), wall_ms()),
        message: change.message.clone(),
        left: change.left,
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UnheardEvent {
    node_id: String,
    why: Option<Why>,
}

/// Tells the interface what is wrong with the guard of `node_id`'s Claude, or that nothing is any more (`why` none).
fn say_unheard(app: &AppHandle, node_id: &str, why: Option<Why>) {
    let node_id = node_id.to_string();
    let _ = app.emit("agent-unheard", UnheardEvent { node_id, why });
}

/// Reads the session records of the Claude terminals still unheard.
fn look_for_unheard(app: &AppHandle) {
    let state = app.state::<AgentState>();
    if lock(&state.unheard).is_empty() {
        return;
    }
    let alive: HashSet<u32> = watch::processes()
        .iter()
        .map(|process| process.pid)
        .collect();
    let changes = lock(&state.unheard).look(
        |config, session| unheard::record_of(config, session, &alive),
        Instant::now(),
    );
    for (node_id, why) in changes {
        say_unheard(app, &node_id, why);
    }
}

/// The terminals said to be unheard: what a page that reloads missed.
#[tauri::command]
pub async fn agent_unheard_snapshot(state: State<'_, AgentState>) -> AppResult<Vec<UnheardEvent>> {
    let mut said = lock(&state.unheard).said();
    // The Codex terminals' delete check, as their cards say it.
    said.extend(
        codex_guard::notices()
            .into_iter()
            .map(|(node, notice)| (node, codex_why(notice))),
    );
    Ok(said
        .into_iter()
        .map(|(node_id, why)| UnheardEvent {
            node_id,
            why: Some(why),
        })
        .collect())
}

fn emit(app: &AppHandle, change: &Change) {
    let _ = app.emit("agent-activity", event(change));
}

/// The app's own folders (`delete_guard::own`): the engine's program and home, the chats' kits, the hooks' and MCP
/// servers' settings, and the built-in browser's profiles, the person's and the agents' (their sign-ins and cookies).
pub(crate) fn own_folders(
    data: &std::path::Path,
    local: &std::path::Path,
) -> Vec<std::path::PathBuf> {
    vec![
        local.join("engine-programs"),
        data.join("engine"),
        data.join("hooks"),
        data.join("mcp"),
        data.join("skills-plugin"),
        local.join("browser"),
    ]
}

/// Starts the hook server (the app runs without it if it cannot), clears the
/// settings files of the previous run, and checks quiet terminals.
pub fn setup(app: &AppHandle) -> tauri::Result<()> {
    let hooks_dir = app.path().app_data_dir()?.join("hooks");
    claude_settings::clear(&hooks_dir);
    let mcp_dir = app.path().app_data_dir()?.join("mcp");
    let gemini_dir = app.path().app_data_dir()?.join("gemini");
    mcp_files::clear(&mcp_dir);
    // The sessions that took the past run's copies of the project's skills ended with it.
    let skills_dir = app.path().app_data_dir()?.join("skills-plugin");
    skills::clear_sessions(&skills_dir);
    // Where the projects' agents work: the guard reads it, and so does each launch.
    crate::worktrees::commands::read_folder(app);
    // Before anything writes settings or judges a command.
    delete_guard::own::protect(own_folders(
        &app.path().app_data_dir()?,
        &app.path().app_local_data_dir()?,
    ));
    if let Some(home) = codex_profile::codex_home() {
        codex_profile::clear(&home);
        std::thread::spawn(move || codex_profile::clear_old(&home, codex_profile::SECOND_LOOK));
    }
    // The skills seen forking before: refused from the first call of this run.
    forked_skills::init(app.path().app_data_dir()?.join("forked-skills.json"));
    // Asked as the app starts, so that no first terminal waits for it.
    std::thread::spawn(|| claude_version_here(&std::env::temp_dir()));
    let hooks = match hooks_server::start(AppSink(app.clone())) {
        Ok(server) => {
            log::info!("local server on port {}", server.port);
            crate::browser::set_app_port(crate::browser::AppPort::Hooks, server.port);
            Some(server)
        }
        Err(err) => {
            log::error!("local server not started: {err}");
            None
        }
    };
    let curl_config = hooks.as_ref().and_then(|server| {
        claude_settings::write_curl_config(&hooks_dir, &server.token)
            .inspect_err(|err| log::error!("curl config not written: {err}"))
            .ok()
    });
    // A bare `bash` on Windows may be WSL's launcher, which cannot run the script: Git Bash's own, or none.
    let status_bash = if cfg!(windows) {
        which_locate("git").and_then(|git| find_git_bash(&git))
    } else {
        Some(PathBuf::from("bash"))
    };
    if status_bash.is_none() {
        log::warn!("Git Bash not found: Claude's usage meter stays empty");
    }
    app.manage(AgentState {
        tracker: Mutex::new(Tracker::default()),
        hooks,
        curl_config,
        status_bash,
        hooks_dir,
        mcp_dir,
        gemini_dir,
        skills_dir,
        mcp_tokens: Tokens::default(),
        mcp_calls: Pending::default(),
        subagents: Mutex::new(Subagents::default()),
        background: Mutex::new(HashMap::new()),
        claude_json: Mutex::new(HashMap::new()),
        unheard: Mutex::new(Unheard::default()),
        workplaces: Mutex::new(Workplaces::default()),
        add_ons: Mutex::new(HashMap::new()),
        accounts: AccountCache::default(),
    });
    let listener = app.clone();
    std::thread::spawn(move || {
        loop {
            std::thread::sleep(UNHEARD_LOOK);
            look_for_unheard(&listener);
        }
    });
    let ticker = app.clone();
    std::thread::spawn(move || {
        loop {
            std::thread::sleep(TICK);
            let changes = lock(&ticker.state::<AgentState>().tracker).tick(Instant::now());
            for change in &changes {
                emit(&ticker, change);
            }
        }
    });
    let poller = app.clone();
    std::thread::spawn(move || {
        loop {
            std::thread::sleep(SUBAGENT_POLL);
            // A transcript that makes the reading panic must not end the reading of the others.
            if catch_unwind(AssertUnwindSafe(|| poll_subagents(&poller))).is_err() {
                log::error!("subagent transcripts: a poll panicked");
            }
        }
    });
    Ok(())
}

/// Reads what the subagents' transcripts added, without holding the lock the
/// hooks take, then tells the frontend.
fn poll_subagents(app: &AppHandle) {
    let state = app.state::<AgentState>();
    let jobs = lock(&state.subagents).jobs(Instant::now());
    let done = jobs.into_iter().map(Job::run).collect();
    let mut subagents = lock(&state.subagents);
    let emits = subagents.apply(done, Instant::now());
    emit_subagents(app, emits);
}

/// Called with the lock held: the events reach the frontend in the order the
/// state changed, never one about a session after its end.
fn emit_subagents(app: &AppHandle, emits: Vec<Emit>) {
    for emit in emits {
        let _ = match emit {
            Emit::Running { node_id, running } => {
                app.emit("agent-subagents", SubagentsEvent { node_id, running })
            }
            Emit::Info(info) => app.emit("agent-subagent", info),
            Emit::Output(output) => app.emit("subagent-output", output),
        };
    }
}

/// The app behind the hook server.
struct AppSink(AppHandle);

impl AppSink {
    /// What stands between paired browsers and the terminal `node_id`; none while it does not run.
    fn gate(&self, node_id: &str) -> Option<Arc<Gate>> {
        self.0.try_state::<PtyManager>()?.gate(node_id)
    }
}

impl HookSink for AppSink {
    fn hit(&self, hit: HookHit) {
        on_hook(&self.0, hit);
    }

    fn may_ask(&self, node_id: &str) -> bool {
        let Some(state) = self.0.try_state::<AgentState>() else {
            return true;
        };
        match lock(&state.add_ons).get(node_id) {
            Some(mark) => mark.as_ref().is_some_and(|mark| mark.exists()),
            None => true,
        }
    }

    fn heard(&self, node_id: &str, status_line: bool) {
        let Some(state) = self.0.try_state::<AgentState>() else {
            return;
        };
        let taken_back = lock(&state.unheard).heard(node_id, status_line);
        if taken_back {
            say_unheard(&self.0, node_id, None);
        }
    }

    fn asks(&self, node_id: &str, question: Question) -> Duration {
        let gate = self.gate(node_id);
        gate.map_or(Duration::ZERO, |gate| gate.ask(question))
    }

    fn asks_plainly(&self, node_id: &str) -> Duration {
        self.gate(node_id)
            .map_or(Duration::ZERO, |gate| gate.ask_plainly())
    }

    fn hello(&self, node_id: &str, pid: Option<u32>, config: &Path) -> Option<String> {
        self.0
            .try_state::<PtyManager>()?
            .agent_says_hello(node_id, pid, config)
    }

    fn heard_back(&self, node_id: &str, key: &str) -> bool {
        self.gate(node_id).is_some_and(|gate| gate.heard(key))
    }

    fn over(&self, node_id: &str, id: &str, key: &str) -> bool {
        self.gate(node_id).is_some_and(|gate| gate.over(id, key))
    }

    fn subagent(&self, node_id: &str, hook: SubagentHook) {
        let Some(state) = self.0.try_state::<AgentState>() else {
            return;
        };
        let mut subagents = lock(&state.subagents);
        let emits = subagents.hook(node_id, hook, Instant::now());
        emit_subagents(&self.0, emits);
    }

    fn mcp_node(&self, token: &str) -> Option<String> {
        self.0.try_state::<AgentState>()?.mcp_tokens.node(token)
    }

    fn mcp_chat_node(&self, token: &str, chat: &str) -> Option<String> {
        self.0.try_state::<EngineState>()?.node_for(token, chat)
    }

    fn chat_held(&self, chat: &str) -> Option<Held> {
        self.0.try_state::<EngineState>()?.chat_held(chat)
    }

    fn chat_home(&self, chat: &str) -> Option<(String, PathBuf)> {
        self.0.try_state::<EngineState>()?.chat_home(chat)
    }

    fn handed(&self, node_id: &str, ids: Vec<String>) {
        let _ = self.0.emit(
            "engine-letters-handed",
            serde_json::json!({ "nodeId": node_id, "ids": ids }),
        );
    }

    fn worked(&self, node_id: &str, call: Call) {
        // In a thread of its own: its folders are looked up on the disk, and the hook's answer is due.
        let (app, node_id) = (self.0.clone(), node_id.to_string());
        let looked = std::thread::Builder::new()
            .name("workplace".into())
            .spawn(move || {
                let session_id = call.session().map(str::to_string);
                let found = call.find();
                let Some(state) = app.try_state::<AgentState>() else {
                    return;
                };
                let folder = lock(&state.workplaces).hear(&node_id, found);
                if let Some(folder) = folder {
                    let _ = app.emit(
                        "agent-workplace",
                        WorkplaceEvent {
                            node_id,
                            folder,
                            session_id,
                        },
                    );
                }
            });
        if let Err(err) = looked {
            log::error!("the worktree of an agent was not looked up, no thread: {err}");
        }
    }

    fn codex_thread(&self, node_id: &str, thread: &str) {
        // The title Codex writes for a new conversation ends on a thread of its own, never saved: not one to resume.
        let saved = codex_profile::codex_home()
            .is_some_and(|home| codex_profile::thread_saved(&home, thread));
        if saved {
            let _ = self.0.emit(
                "codex-session",
                CodexSessionEvent {
                    node_id: node_id.into(),
                    session_id: thread.into(),
                },
            );
            // The figures of the turn that ended: read off the file Codex wrote, in a thread of its own.
            let (app, node_id, thread) = (self.0.clone(), node_id.to_string(), thread.to_string());
            std::thread::spawn(move || {
                let usage =
                    codex_profile::codex_home().and_then(|home| codex_usage::read(&home, &thread));
                if let Some(usage) = usage {
                    let _ = app.emit(
                        "codex-usage",
                        CodexUsageEvent {
                            node_id,
                            session_id: thread,
                            usage,
                        },
                    );
                }
            });
        }
    }

    fn gemini_turn(&self, node_id: &str, transcript: Option<&str>, session: Option<&str>) {
        let (Some(transcript), Some(session)) = (transcript, session) else {
            return;
        };
        // Read in a thread of its own: a conversation is megabytes, and the hook is answered meanwhile.
        let (app, node_id, transcript, session) = (
            self.0.clone(),
            node_id.to_string(),
            transcript.to_string(),
            session.to_string(),
        );
        std::thread::spawn(move || {
            let usage = gemini_extension::gemini_dir()
                .and_then(|dir| gemini_usage::read(&dir, &transcript));
            if let Some(usage) = usage {
                let _ = app.emit(
                    "gemini-usage",
                    GeminiUsageEvent {
                        node_id,
                        session_id: session,
                        usage,
                    },
                );
            }
        });
    }

    fn status(&self, node_id: &str, status: Value) {
        let mut account = None;
        // A Claude started by hand in a shell its agent had left: the node has its agent again.
        if let Some(state) = self.0.try_state::<AgentState>() {
            let back = lock(&state.tracker).status(node_id, Instant::now());
            if let Some(change) = back {
                emit(&self.0, &change);
            }
            // Read at each status line: `/login` changes the account without a restart.
            let file = lock(&state.claude_json).get(node_id).cloned();
            account = file.and_then(|file| state.accounts.account(&file));
        }
        let _ = self.0.emit(
            "claude-status",
            StatusEvent {
                node_id: node_id.into(),
                status,
                account,
            },
        );
    }

    fn mcp_call(&self, node_id: &str, method: &str, params: Value) -> Result<Value, String> {
        let state = self
            .0
            .try_state::<AgentState>()
            .ok_or_else(|| "dummyPlane is not responding".to_string())?;
        let limit = answer_limit(method, &params);
        let (call_id, answer) = state.mcp_calls.open();
        let event = McpCallEvent {
            call_id,
            node_id: node_id.into(),
            method: method.into(),
            params,
        };
        let _ = self.0.emit("mcp-call", event);
        let result = answer.recv_timeout(limit);
        state.mcp_calls.close(call_id);
        result.map_err(|_| "dummyPlane is not responding".to_string())
    }
}

/// The checkout an agent works in now, by its top folder, as its calls say (`agents::workplace`).
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct WorkplaceEvent {
    node_id: String,
    folder: String,
    /// The conversation it says so in; none for a chat of the engine, which has only one.
    session_id: Option<String>,
}

/// What a hook does to the count of what its session's last turn left running (`HookHit::background`),
/// and the event that says so, if any. Each turn's end sets it, whatever the activity did: a turn a
/// task's end ran may change nothing. A Claude turn under way (a hit at work) and a session's end
/// clear it: a turn that ends with no `Stop` (an Esc, an API error, a hook lost) leaves it unknown,
/// never the count of the turn before, which a shell started since would belie.
fn background_change(
    background: &mut HashMap<String, u32>,
    hit: &HookHit,
) -> Option<BackgroundEvent> {
    if let Some(running) = hit.background {
        background.insert(hit.node_id.clone(), running);
        return Some(BackgroundEvent {
            node_id: hit.node_id.clone(),
            running: Some(running),
        });
    }
    let turn = hit.source == HookSource::Claude && hit.activity == Activity::Working;
    if (turn || hit.session_ended) && background.remove(&hit.node_id).is_some() {
        return Some(BackgroundEvent {
            node_id: hit.node_id.clone(),
            running: None,
        });
    }
    None
}

/// A process ended: what its turns left running went with it, and nothing is known of the next
/// one until its first turn ends.
fn clear_background(app: &AppHandle, state: &AgentState, node_id: &str) {
    if lock(&state.background).remove(node_id).is_some() {
        let _ = app.emit(
            "agent-background",
            BackgroundEvent {
                node_id: node_id.into(),
                running: None,
            },
        );
    }
}

/// A session or its process ended: its subagents went with it.
fn clear_subagents(app: &AppHandle, state: &AgentState, node_id: &str) {
    let mut subagents = lock(&state.subagents);
    let cleared = subagents.clear(node_id);
    if cleared.running {
        let _ = app.emit(
            "agent-subagents",
            SubagentsEvent {
                node_id: node_id.into(),
                running: 0,
            },
        );
    }
    if cleared.any {
        let _ = app.emit(
            "subagent-session-ended",
            SubagentSessionEvent {
                node_id: node_id.into(),
            },
        );
    }
}

fn on_hook(app: &AppHandle, hit: HookHit) {
    let Some(state) = app.try_state::<AgentState>() else {
        return;
    };
    // Read before the activity takes the hit's message.
    let background = background_change(&mut lock(&state.background), &hit);
    let mut tracker = lock(&state.tracker);
    let change = if hit.session_ended {
        tracker.session_end(&hit.node_id, Instant::now())
    } else {
        tracker.hook(
            &hit.node_id,
            hit.source,
            hit.activity,
            Instant::now(),
            hit.message,
        )
    };
    drop(tracker);
    if hit.session_ended {
        clear_subagents(app, &state, &hit.node_id);
    }
    if let Some(event) = background {
        let _ = app.emit("agent-background", event);
    }
    if let Some(change) = change {
        emit(app, &change);
    }
    // After the activity: the frontend seeds the agent's quick note from it (`@/mcp/quickNoteSeed`).
    if let Some(prompt) = hit.prompt {
        let _ = app.emit(
            "agent-prompt",
            PromptEvent {
                node_id: hit.node_id,
                prompt,
            },
        );
    }
}

/// The user sent an agent a prompt: its start (`HookHit::prompt`).
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct PromptEvent {
    node_id: String,
    prompt: String,
}

/// True when the local server runs: hooks, status line and MCP tools need it.
pub fn server_running(app: &AppHandle) -> bool {
    app.state::<AgentState>().hooks.is_some()
}

/// The hooks a new process gets: Claude's settings file, Codex's notify URL.
/// Without a server, Claude starts without `--settings`.
/// Where a terminal reports to: the token is in
/// the URL Claude reads from its settings file only; the status line and Codex
/// run commands, so their URLs are bare and curl reads the token from a file.
pub struct HookUrls {
    pub settings: String,
    pub status: String,
    pub codex: String,
}

pub fn hook_urls(server: &HookServer, node_id: &str) -> HookUrls {
    HookUrls {
        settings: server.url(HookSource::Claude, node_id),
        status: server.bare_status_url(node_id),
        codex: server.bare_url(HookSource::Codex, node_id),
    }
}

/// The project's memory as a new session reads it (`crate::memory`): the user's instructions, every project's then
/// this one's, and the newest facts its agents saved, told after its role. None when there is nothing to say; what
/// cannot be read is left out and logged: a launch is never refused for it. A session outside any project still
/// reads the instructions for every project.
fn memory_block(app: &AppHandle, node_id: &str, cwd: &std::path::Path) -> Option<String> {
    let db = app.try_state::<Db>()?;
    let (project, global) = db
        .with(|conn| {
            Ok((
                memory::project_for_launch(conn, node_id, cwd),
                memory::global_instructions(conn),
            ))
        })
        .inspect_err(|err| log::warn!("memory of {node_id} left out of its launch: {err}"))
        .ok()?;
    match project {
        Some(project) => memory::block_of(&project, &global),
        None => memory::launch_block(&global, "", &[]),
    }
}

/// The project folder a launch reads `.dummyplane/skills/` from: the node's project, as the memory does, else the one
/// its folder belongs to (a worktree's main checkout, `skills::project_for_cwd`).
fn skills_project(app: &AppHandle, node_id: &str, cwd: &std::path::Path) -> Option<PathBuf> {
    app.try_state::<Db>()
        .and_then(|db| {
            db.with(|conn| Ok(memory::project_for_launch(conn, node_id, cwd)))
                .ok()
                .flatten()
        })
        .or_else(|| skills::project_for_cwd(cwd))
}

/// Lets the agent that starts on node `node_id` write its temporary files where its project's go
/// (`worktrees::scratch_files`): a folder more in what it may write beside its own. A session that reads only, and the
/// Decider, write none.
pub fn give_scratch(app: &AppHandle, node_id: &str, spec: &mut crate::pty::shell::SpawnSpec) {
    let decider = spec.claude.as_ref().is_some_and(|claude| claude.decider);
    if spec.role().reads_only() || decider {
        return;
    }
    let cwd = PathBuf::from(&spec.cwd);
    let lists = [
        spec.claude.as_mut().map(|launch| &mut launch.add_dirs),
        spec.codex.as_mut().map(|launch| &mut launch.add_dirs),
        spec.launch.as_mut().map(|launch| &mut launch.add_dirs),
    ];
    if lists.iter().all(Option::is_none) {
        return;
    }
    let project = skills_project(app, node_id, &cwd);
    let Some(scratch) = crate::worktrees::scratch_files::for_launch(project.as_deref(), &cwd)
    else {
        return;
    };
    let scratch = scratch.to_string_lossy().into_owned();
    for list in lists.into_iter().flatten() {
        if !list.contains(&scratch) {
            list.push(scratch.clone());
        }
    }
}

/// The scratch root `give_scratch` added to `dirs`.
fn scratch_in(dirs: &[String]) -> Option<&std::path::Path> {
    prompts::scratch_among(dirs.iter().map(std::path::Path::new))
}

/// The person's home folder, empty when the environment names none.
pub(crate) fn user_home() -> PathBuf {
    std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)
        .unwrap_or_default()
}

/// What a session without the skills' plugin is told of the project's skills (`skills::prompt_block`). A Manager runs
/// the board and follows no skill: it has no `skills` tool either.
fn skills_block(
    project: Option<&std::path::Path>,
    role: Role,
    without: &BTreeSet<String>,
) -> Option<String> {
    if role == Role::Manager {
        return None;
    }
    project.and_then(|project| skills::prompt_block(project, without))
}

/// A Claude terminal's settings, written with what is asked of the Claude it starts (`version`) and read of the files
/// of its folder and its person (`places`), beside what it is `given`.
#[allow(clippy::too_many_arguments)]
fn launch_settings(
    dir: &std::path::Path,
    node_id: &str,
    url: &str,
    role: Role,
    status: Option<&claude_settings::StatusLine>,
    given: claude_settings::Grants,
    places: Option<&Places>,
    version: impl FnOnce() -> Option<claude_settings::Version>,
    extensions: Option<&Value>,
    theme: Option<&str>,
    hold: Option<&hold::ClaudeHold>,
) -> std::io::Result<PathBuf> {
    let grants = claude_settings::Grants {
        claude: version(),
        hooks_listed: places.is_some_and(Places::lists_hook_addresses),
        hooks_off: places.is_some_and(Places::person_turns_hooks_off),
        ..given
    };
    claude_settings::write_with(
        dir, node_id, url, role, status, grants, extensions, theme, hold,
    )
}

/// The version of the Claude a terminal in `folder` starts, found as the launch finds it
/// (`claude_settings::keep_guard`).
fn claude_version_here(folder: &std::path::Path) -> Option<claude_settings::Version> {
    let version = real_program(&which_locate, "claude")
        .and_then(|claude| claude_settings::claude_version(&claude, folder));
    if version.is_none() {
        log::warn!("Claude's version not read: its guard blocks, a skill's commands are not heard");
    }
    version
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct WithoutEvent<'a> {
    node_id: &'a str,
    /// What its report says of it.
    line: Option<String>,
    /// One of the things may refuse a call.
    refuses: bool,
    /// The app could not read its own approvals.
    fault: bool,
    /// git did not say which subfolders have skills.
    unsearched: bool,
}

impl<'a> WithoutEvent<'a> {
    fn of(node_id: &'a str, hold: &Hold) -> Self {
        WithoutEvent {
            node_id,
            line: hold.line(),
            refuses: hold.refuses(),
            fault: hold.fault,
            unsearched: hold.unsearched,
        }
    }
}

/// Says to the interface what a start goes without, at every start: one that has everything takes the last one's line away.
pub fn went_without(app: &AppHandle, node_id: &str, hold: &Hold) {
    let _ = app.emit("agent-without", WithoutEvent::of(node_id, hold));
}

/// What a start of `agent` in `cwd` goes without, as the user has not approved it. Looked at in the folder it starts in, right
/// before it does.
pub fn hold_of(
    app: &AppHandle,
    node_id: &str,
    agent: Agent,
    style: Option<&str>,
    cwd: &std::path::Path,
    config_dir: Option<&std::path::Path>,
    added: &[PathBuf],
) -> Hold {
    let (program, own_settings) = match agent {
        Agent::Claude => (
            Program::Claude,
            claude_settings::settings_file_in(config_dir),
        ),
        Agent::Codex => (
            Program::Codex,
            codex_profile::codex_home().map(|home| home.join("config.toml")),
        ),
        Agent::Gemini => (Program::Gemini, None),
        Agent::Grok => (Program::Grok, None),
        _ => return Hold::default(),
    };
    let db = app.state::<Db>();
    let project = db
        .with(|conn| Ok(memory::project_of_launch(conn, node_id, cwd)))
        .ok()
        .flatten();
    if project.is_none() {
        log::error!("the project {node_id} starts in is not known");
    }
    let folder = project.as_ref().map(|project| PathBuf::from(&project.path));
    hold::for_start(
        &app.state::<Approvals>(),
        &db,
        hold::Start {
            project_id: project.as_ref().map(|project| project.id.as_str()),
            project: folder.as_deref().unwrap_or(cwd),
            folder: cwd,
            program,
            own_settings: own_settings.as_deref(),
            style,
            added,
        },
    )
}

/// What dummyPlane passes to the agent that starts on node `node_id`, and what that start goes without (`library::hold`).
#[allow(clippy::too_many_arguments)]
pub fn hooks_for(
    app: &AppHandle,
    node_id: &str,
    agent: Agent,
    claude: Option<&ClaudeLaunch>,
    codex: Option<&CodexLaunch>,
    launch: Option<&AgentLaunch>,
    cwd: &std::path::Path,
    config_dir: Option<&std::path::Path>,
    proxy: Option<&Grant>,
) -> AgentHooks {
    let style = claude.and_then(ClaudeLaunch::applied_output_style);
    let added: Vec<PathBuf> = (claude.map(|it| &it.add_dirs))
        .or(launch.map(|it| &it.add_dirs))
        .into_iter()
        .flatten()
        .map(PathBuf::from)
        .collect();
    let hold = hold_of(app, node_id, agent, style, cwd, config_dir, &added);
    if let Some(cause) = hold.refusal() {
        return AgentHooks {
            waits: Some(cause),
            ..Default::default()
        };
    }
    let mut hooks = hooks_with(
        app, node_id, agent, claude, codex, launch, cwd, config_dir, &hold, proxy,
    );
    if let Some(proxy) = proxy {
        hooks.session_env.extend(proxy.env(agent));
    }
    // Only these files leave it out: without them, the start would have all of it.
    let told = match &hold.way {
        Way::Claude(_) => hooks.claude_settings.is_some(),
        Way::Codex(_) => hooks.codex_profile.is_some(),
        Way::Free | Way::Not(_) => true,
    };
    if !told && hooks.refused.is_none() {
        hooks.waits = Some(
            "something in this project waits for your approval, and dummyPlane could not write what leaves it out of this start: approve it in Library > Shared, or restart dummyPlane"
                .into(),
        );
    }
    hooks.alone_in = (hold.claude())
        .filter(|claude| claude.carried.is_some())
        .map(|_| cwd.to_path_buf());
    hooks.went_without = hold;
    hooks
}

/// Whether Full auto may apply to a Claude terminal: its mode runs commands unasked (Work, or a chat's auto carried into
/// its terminal view), and it is no Decider, Fleet nor Manager, which keep their own rules.
fn full_auto_scope(claude: &ClaudeLaunch) -> bool {
    use crate::pty::shell::Permission;
    if claude.decider || claude.role.reads_only() {
        return false;
    }
    match claude.permission {
        Some(Permission::Work) => true,
        Some(Permission::Auto) => claude.under_chat,
        _ => false,
    }
}

#[allow(clippy::too_many_arguments)]
fn hooks_with(
    app: &AppHandle,
    node_id: &str,
    agent: Agent,
    claude: Option<&ClaudeLaunch>,
    codex: Option<&CodexLaunch>,
    launch: Option<&AgentLaunch>,
    cwd: &std::path::Path,
    config_dir: Option<&std::path::Path>,
    hold: &Hold,
    proxy: Option<&Grant>,
) -> AgentHooks {
    let role = claude.map(|c| c.role).unwrap_or_default();
    let permission = claude.and_then(|c| c.permission);
    // Only a fleet reads the night's tickets: an agent or a Manager never gets Linear's server.
    let linear = role.reads_linear() && claude.is_some_and(|c| c.linear);
    let state = app.state::<AgentState>();
    let Some(server) = &state.hooks else {
        // A Claude does not start without it (`guard_ready`). A Codex does, and its card says what it lacks.
        if agent == Agent::Codex {
            codex_not_given(app, node_id);
        }
        return AgentHooks::default();
    };
    let urls = hook_urls(server, node_id);
    // Read once, for whichever CLI starts: the block that follows its role and its preset's instructions.
    let memory = match agent {
        Agent::Claude | Agent::Codex | Agent::Gemini => memory_block(app, node_id, cwd),
        _ => None,
    };
    // Where the project's own skills are read from (`.dummyplane/skills/`), for whichever CLI starts.
    let project = match agent {
        Agent::Claude | Agent::Codex | Agent::Gemini => skills_project(app, node_id, cwd),
        _ => None,
    };
    match agent {
        Agent::Claude => {
            let held = hold.claude();
            // The user's own status line goes on showing, after dummyPlane has read the usage.
            // Without the curl config, no status line: its token would go on a command line.
            // Without a bash to run it, none either: the user's own line then shows as it does without dummyPlane.
            let status = state
                .curl_config
                .clone()
                .zip(state.status_bash.clone())
                .map(|(config, bash)| claude_settings::StatusLine {
                    script: state.hooks_dir.join("statusline.sh"),
                    url: urls.status,
                    config,
                    bash,
                    user: claude_settings::status_line_for(
                        cwd,
                        held.and_then(|held| held.carried.as_ref()),
                        claude_settings::settings_file_in(config_dir).as_deref(),
                    ),
                });
            // The terminal's own skills, plugins, MCP servers and subagents, from its folder and profile.
            let choice = claude.and_then(|c| c.extensions.as_ref());
            let places = Places::of(cwd, config_dir).map(|places| Places {
                hold: held.cloned().unwrap_or_default(),
                ..places
            });
            if let Some(places) = &places {
                lock(&state.claude_json).insert(node_id.into(), places.claude_json.clone());
            }
            // A sub-agent's pick, over that choice: applied, or the sub-agent does not start (`pick_applied`).
            let pick = claude
                .and_then(|c| c.extras.as_ref())
                .filter(|pick| !pick.is_empty());
            // An agent's preset: its fixed sets, the servers it carries and its subagents, the choice on top
            // (`agents::presets`); what this folder lacks is left out. Applied, or the agent does not start.
            let preset = claude.and_then(ClaudeLaunch::applied_preset);
            let (preset_choice, preset_picked) = match (preset, places.as_ref()) {
                (None, _) => (None, None),
                (Some(preset), Some(places)) => {
                    match presets::for_claude(preset, pick, choice, places, &which_locate) {
                        Ok(applied) => (
                            Some(applied.choice),
                            Some(extras::ClaudeExtras {
                                settings: applied.settings,
                                servers: Some(applied.servers),
                                chrome: applied.chrome,
                            }),
                        ),
                        Err(cause) => return refused(cause),
                    }
                }
                (Some(_), None) => return refused("no Claude config folder".into()),
            };
            let choice = preset_choice.as_ref().or(choice);
            let mut extensions = choice
                .zip(places.as_ref())
                .and_then(|(choice, places)| extensions::settings_patch(choice, places));
            let picked = match (preset_picked, pick, places.as_ref()) {
                (Some(picked), _, _) => picked,
                (None, None, _) => extras::ClaudeExtras::default(),
                (None, Some(pick), Some(places)) => {
                    match extras::for_claude(pick, choice, places) {
                        Ok(picked) => picked,
                        Err(cause) => return refused(cause),
                    }
                }
                (None, Some(_), None) => return refused("no Claude config folder".into()),
            };
            if let Some(patch) = &picked.settings {
                match extensions.as_mut() {
                    Some(settings) => extensions::apply(settings, patch),
                    None => extensions = Some(patch.clone()),
                }
            }
            // The output style its edit panel chose, an agent's only. A style of Claude's is named in its settings
            // file, over Claude's own. A plugin's ruleset (`skill:<id>`) is read from the plugin and told after its
            // role's prompt, over Claude's standard style so that no style of its settings answers beside it; a
            // plugin gone since leaves the launch as if none were chosen.
            let style = extensions::applied_style(
                places.as_ref(),
                claude.and_then(ClaudeLaunch::applied_output_style),
            );
            // The project's own skills, as a plugin of this session (`--plugin-dir`): a copy of each one the launch's
            // final `skillOverrides` (the user's, the terminal's choice, a preset, a pick) does not turn off, as
            // Claude itself would not turn a plugin's skill off by them.
            // Not a Manager's: it runs the board and follows no skill.
            let plugin_dir = project
                .as_deref()
                .filter(|_| role != Role::Manager)
                .and_then(|project| {
                    let mut overrides = places
                        .as_ref()
                        .map(extensions::skill_overrides)
                        .unwrap_or_default();
                    if let Some(Value::Object(patch)) =
                        extensions.as_ref().and_then(|s| s.get("skillOverrides"))
                    {
                        overrides.extend(patch.clone());
                    }
                    let waits: BTreeSet<String> = hold
                        .own_skills
                        .iter()
                        .map(|name| skills::plugin_skill_id(name))
                        .collect();
                    let on = |id: &str| {
                        !waits.contains(id)
                            && overrides.get(id).and_then(Value::as_str) != Some("off")
                    };
                    if !hooks_server::valid_node_id(node_id) {
                        return None;
                    }
                    skills::session_plugin(&state.skills_dir, node_id, project, on)
                        .inspect_err(|err| log::error!("skills of {node_id} not copied: {err}"))
                        .ok()
                        .flatten()
                });
            let mut extensions =
                claude_settings::with_output_style(extensions, style.named.as_deref());
            if let Some(proxy) = proxy {
                let theirs = places.as_ref().map(Places::theirs).unwrap_or_default();
                proxy.write_claude(extensions.get_or_insert_with(|| json!({})), &theirs);
            }
            // A fleet or a Manager reads no MCP configuration but its own file (`--strict-mcp-config`):
            // the servers its MCP tab leaves on go into that file. So does a sub-agent with an MCP pick.
            let strict_mcp = picked.servers.is_some();
            let servers = match places.as_ref() {
                Some(places) if role.reads_only() => extensions::servers_on(places, choice),
                _ => picked.servers.unwrap_or_default(),
            };
            // Claude's own colours in the palette's, unless the user chose a theme of their own.
            let theme = claude_theme::for_terminal(
                cwd,
                claude_settings::config_dir_for(config_dir).as_deref(),
            );
            // The app's own add-on, for a Claude that knows add-ons with code (and one whose version cannot be read):
            // a project's code would stand above the guard. Without it the agent starts all the same.
            let version = claude_version_here(cwd);
            // A change to the person's Claude setup, or to what the app loads into it, is theirs to allow.
            let ask = places.as_ref().map(|places| {
                let app = [state.hooks_dir.as_path(), state.skills_dir.as_path()];
                claude_settings::own_rules(&places.config, &app)
            });
            let ask = ask.unwrap_or_default();
            // The Decider is refused what it would be asked: its project and worktrees it reads all the same.
            let reads = claude.filter(|claude| claude.decider).map(|_| {
                claude_settings::read_rules(&crate::mission::project_folders(cwd), &user_home())
            });
            let addon = places
                .as_ref()
                .filter(|_| version.is_none_or(|version| version >= guard_addon::SINCE))
                .and_then(|places| {
                    guard_addon::write(
                        &state.hooks_dir,
                        node_id,
                        places,
                        &ask,
                        &server.question_url(node_id),
                    )
                    .inspect_err(|err| log::error!("add-on of {node_id} not written: {err}"))
                    .ok()
                });
            let left_out = addon
                .as_ref()
                .zip(places.as_ref())
                .map(|(_, places)| guard_addon::project_addons(cwd, &places.config));
            let own_code = addon
                .as_ref()
                .zip(places.as_ref())
                .map(|(_, places)| guard_addon::own_addons(places));
            let settings = launch_settings(
                &state.hooks_dir,
                node_id,
                // The folder it starts in is what its deletes are judged against (`delete_guard`).
                &delete_guard::with_scope(&urls.settings, cwd),
                role,
                status.as_ref(),
                claude_settings::Grants {
                    permission,
                    linear,
                    hooks: places.as_ref().map(Places::hook_limits).unwrap_or_default(),
                    addon: addon.is_some(),
                    left_out: left_out.as_deref().unwrap_or_default(),
                    own_code: own_code.as_deref().unwrap_or_default(),
                    ask: &ask,
                    reads: reads.as_ref(),
                    add_dirs: claude.map(|c| c.add_dirs.as_slice()).unwrap_or_default(),
                    ..Default::default()
                },
                places.as_ref(),
                move || version,
                extensions.as_ref(),
                theme,
                held,
            );
            let Ok(settings) =
                settings.inspect_err(|err| log::error!("hooks of {node_id} not written: {err}"))
            else {
                return AgentHooks::default();
            };
            if let Some((launch, config)) = claude.zip(claude_settings::config_dir_for(config_dir))
            {
                let line = status.as_ref().is_some_and(|line| line.script.exists());
                let loaded = addon.as_ref().map(|addon| addon.loaded.clone());
                let mut unheard = lock(&state.unheard);
                if unheard.watch(node_id, &launch.session_id, &config, line, loaded) {
                    say_unheard(app, node_id, None);
                }
                if places.as_ref().is_some_and(Places::person_turns_hooks_off) {
                    unheard.off(node_id);
                    say_unheard(app, node_id, Some(Why::HooksOff));
                }
            }
            let mark = addon.as_ref().map(|addon| addon.loaded.clone());
            lock(&state.add_ons).insert(node_id.to_string(), mark);
            // Where Full auto may apply: a terminal whose mode runs commands unasked, launched here, by its session.
            if let Some(claude) = claude {
                full_auto::launched_terminal(
                    node_id,
                    Some(&claude.session_id),
                    full_auto_scope(claude),
                );
            }
            let chrome = picked.chrome;
            // A folder it may work in outside its own (a fleet type's scratch folder) is made
            // again here: one the user or the system's temp cleanup removed would start Claude with a
            // folder that does not exist. A folder not made never refuses the launch.
            make_add_dirs(
                claude.map(|c| c.add_dirs.as_slice()).unwrap_or_default(),
                node_id,
            );
            let token = state.mcp_tokens.issue(node_id);
            let files = mcp_files::write(
                &state.mcp_dir,
                node_id,
                &server.mcp_url(),
                &token,
                &servers,
                // The memory after the role and the preset's instructions; the answer's style last, over all of it.
                &extensions::with_answer_style(
                    &hold.after(&memory::with_block(
                        &prompts::with_scratch(
                            &presets::prompt(
                                &prompts::with_decider(
                                    prompts::with_fleet_type(
                                        &prompts::with_presets_hint(
                                            prompts::for_role(role),
                                            role,
                                            claude.is_some_and(|c| c.presets_hint),
                                        ),
                                        role,
                                        claude.and_then(|c| c.fleet_type.as_deref()),
                                    ),
                                    claude.is_some_and(|c| c.decider),
                                ),
                                preset,
                            ),
                            scratch_in(claude.map(|c| c.add_dirs.as_slice()).unwrap_or_default()),
                        ),
                        memory.as_deref(),
                    )),
                    style.rules.as_deref(),
                ),
                linear,
            )
            .inspect_err(|err| log::error!("tools of {node_id} not written: {err}"))
            .ok();
            AgentHooks {
                claude_settings: Some(settings),
                mcp_config: files.as_ref().map(|f| f.config.clone()),
                system_prompt: files.map(|f| f.prompt),
                plugin_dir,
                guard_dir: addon.map(|addon| addon.folder),
                strict_mcp,
                chrome,
                ..Default::default()
            }
        }
        Agent::Codex => {
            let mut hooks = AgentHooks {
                codex_notify: Some(urls.codex),
                curl_config: state.curl_config.clone(),
                codex_guard: codex_guard_hooks(app, node_id, server.port, cwd),
                ..Default::default()
            };
            // A Codex the interface started without its launch (an older build): its notify only.
            let Some(launch) = codex else {
                return hooks;
            };
            let Some(home) = codex_profile::codex_home() else {
                log::error!("tools of {node_id} not written: no Codex folder");
                return hooks;
            };
            let role = launch.role;
            let prompt = hold.after(&skills::with_block(
                &memory::with_block(
                    &prompts::with_scratch(&codex_prompt(launch), scratch_in(&launch.add_dirs)),
                    memory.as_deref(),
                ),
                skills_block(project.as_deref(), launch.role, &hold.own_skills).as_deref(),
            ));
            let held: Option<&CodexHold> = match &hold.way {
                Way::Codex(held) => Some(held),
                _ => None,
            };
            let profile = codex_profile::Profile {
                mcp_url: &server.mcp_url(),
                prompt: &prompt,
                role,
                linear: role.reads_linear() && launch.linear,
                hold: held,
            };
            let mut args = codex_profile::cli_args(role, &server.mcp_url());
            // Codex's own sub-agents give way to spawn_agent's terminals, as Claude's do (a Fleet's already are off).
            if !role.reads_only() && hooks_server::subagent_terminals() {
                args.extend(codex_profile::OWN_AGENTS_OFF.map(String::from));
            }
            // A folder it may work in outside its own (`--add-dir`), made again as Claude's is.
            make_add_dirs(&launch.add_dirs, node_id);
            let codex_bin = which_locate("codex");
            // A sub-agent's pick, after the profile's arguments: Codex lists what it loads in the folder, the rest is turned off.
            let picked = match launch.extras.as_ref().filter(|pick| !pick.is_empty()) {
                None => Vec::new(),
                Some(pick) => {
                    let Some(bin) = &codex_bin else {
                        return refused("codex not found in the PATH".into());
                    };
                    let run = |args: &[&str]| {
                        extras::run_codex_cached(bin, args, cwd, extras::LISTING_FRESH)
                    };
                    match extras::codex_installed(&run, extras::Kinds::of(pick))
                        .and_then(|installed| extras::for_codex(pick, &installed))
                    {
                        Ok(picked) => picked,
                        Err(cause) => return refused(cause),
                    }
                }
            };
            let listed = |name: &str| match &codex_bin {
                Some(bin) => codex_profile::list_servers(bin, name, &args, cwd),
                None => Err(std::io::Error::other("codex not found in the PATH")),
            };
            match codex_profile::prepare(&home, node_id, &profile, listed) {
                Ok(_) => {
                    hooks.codex_profile = Some(codex_profile::profile_name(node_id));
                    hooks.mcp_token = Some(state.mcp_tokens.issue(node_id));
                    hooks.codex_args = args;
                    hooks.codex_args.extend(picked);
                    hooks
                        .codex_args
                        .extend(proxy.map(Grant::codex_args).unwrap_or_default());
                }
                Err(err) => log::error!("tools of {node_id} not written: {err}"),
            }
            hooks
        }
        // Every CLI is named: a new one does not compile until its arm says what dummyPlane gives it (`agents::cli`).
        Agent::Gemini => gemini_hooks(
            &state,
            server,
            node_id,
            launch,
            memory.as_deref(),
            skills_block(
                project.as_deref(),
                launch.map(|l| l.role).unwrap_or_default(),
                &hold.own_skills,
            )
            .as_deref(),
            hold,
        ),
        Agent::Qwen => AgentHooks::default(),
        Agent::Cursor => AgentHooks::default(),
        Agent::Grok => AgentHooks::default(),
        Agent::Opencode => AgentHooks::default(),
        Agent::Aider => AgentHooks::default(),
        Agent::Ollama => AgentHooks::default(),
        Agent::Shell => AgentHooks::default(),
        Agent::Custom => AgentHooks::default(),
    }
}

/// A Codex terminal's delete check (`agents::codex_guard`), on Windows while the setting is on: the hook's arguments,
/// its start folder recorded, and its card told until the Codex at hand is known to trust the hook. Checking a Codex
/// it has not seen runs in the background, once per binary.
fn codex_guard_hooks(
    app: &AppHandle,
    node_id: &str,
    port: u16,
    cwd: &std::path::Path,
) -> Vec<String> {
    if !cfg!(windows) {
        return Vec::new();
    }
    if !codex_guard::is_on() {
        codex_guard::set_notice(node_id, Some(codex_guard::Notice::Off));
        say_codex(app, node_id);
        return Vec::new();
    }
    let token = codex_guard::token_for(node_id);
    let Some(args) = codex_guard::launch_args(&codex_guard::hook_command(port, node_id, &token))
    else {
        log::error!("the delete check of {node_id} has no hook line");
        codex_not_given(app, node_id);
        return Vec::new();
    };
    codex_guard::launched(node_id, cwd);
    let bin = which_locate("codex");
    // Seen to trust the hook, what the card said of the start before (off, by hand, not seen yet) is over.
    codex_guard::started_with(node_id, bin.as_deref());
    say_codex(app, node_id);
    if let (Some(bin), Ok(scratch)) = (bin, app.path().app_local_data_dir()) {
        let app = app.clone();
        let node_id = node_id.to_string();
        std::thread::spawn(move || {
            let scratch = scratch.join("codex-guard-check");
            if codex_guard::checked(&bin).is_some() {
                if codex_guard::still_the_same(&bin, &scratch) {
                    return;
                }
                // Another Codex than the one seen: not known to be checked, until it is.
                if codex_guard::folder_of(&node_id).is_some() {
                    codex_guard::started_with(&node_id, Some(&bin));
                    say_codex(&app, &node_id);
                }
            }
            match codex_guard::check_version(&bin, &scratch) {
                codex_guard::Checked::Trusted { version } => {
                    log::info!("Codex {version} takes the delete check");
                    for node in codex_guard::passed(&bin) {
                        say_codex(&app, &node);
                    }
                }
                codex_guard::Checked::Not { version, why } => {
                    log::warn!(
                        "Codex {} does not take the delete check: {why}",
                        version.unwrap_or_default()
                    );
                }
            }
        });
    }
    args
}

fn codex_why(notice: codex_guard::Notice) -> Why {
    match notice {
        codex_guard::Notice::Unchecked => Why::CodexUnchecked,
        codex_guard::Notice::Off => Why::CodexOff,
        codex_guard::Notice::ByHand => Why::CodexByHand,
        codex_guard::Notice::NotGiven => Why::CodexNotGiven,
    }
}

/// Tells the card of a Codex terminal what its delete check stands at now.
fn say_codex(app: &AppHandle, node_id: &str) {
    say_unheard(app, node_id, codex_guard::notice_of(node_id).map(codex_why));
}

/// A Codex terminal starts without the check it should have: its card says so for as long as it runs. On Windows, where
/// there is one; turned off, that is what is said.
fn codex_not_given(app: &AppHandle, node_id: &str) {
    if !cfg!(windows) {
        return;
    }
    let notice = if codex_guard::is_on() {
        codex_guard::Notice::NotGiven
    } else {
        codex_guard::Notice::Off
    };
    codex_guard::set_notice(node_id, Some(notice));
    say_codex(app, node_id);
}

/// A Codex the user typed in a terminal's shell runs (`by_hand`), or is gone: its card says that nothing checks its
/// commands. On Windows, where the Codex terminals dummyPlane starts are checked.
pub(crate) fn codex_by_hand(app: &AppHandle, node_id: &str, by_hand: bool) {
    if cfg!(windows) && codex_guard::set_by_hand(node_id, by_hand) {
        say_codex(app, node_id);
    }
}

/// The "Check deletes in Codex terminals" setting, at boot and on each change: read at each Codex terminal's start.
#[tauri::command]
pub fn set_codex_guard(on: bool) {
    codex_guard::set_on(on);
}

/// What a Codex session is told: its role's prompt, a fleet type's block, then an agent's preset instructions (the
/// profile's `developer_instructions`).
fn codex_prompt(launch: &CodexLaunch) -> String {
    presets::prompt(
        &prompts::with_fleet_type(
            &prompts::for_codex(launch.role),
            launch.role,
            launch.fleet_type.as_deref(),
        ),
        launch.applied_preset(),
    )
}

/// What a Gemini session is told, in the role file its extension's hook hands over: its role's prompt, a fleet type's
/// block, then an agent's preset instructions.
fn gemini_prompt(launch: Option<&AgentLaunch>) -> String {
    let role = launch.map(|l| l.role).unwrap_or_default();
    presets::prompt(
        &prompts::with_fleet_type(
            &prompts::with_presets_hint(
                prompts::for_role(role),
                role,
                launch.is_some_and(|l| l.presets_hint),
            ),
            role,
            launch.and_then(|l| l.fleet_type.as_deref()),
        ),
        launch.and_then(AgentLaunch::applied_preset),
    )
}

/// What a Gemini launch gets once the person has linked the `dummyplane` extension (AN-23): the role, the project's
/// memory after it and the names of its own skills last, in a file the extension's hook reads, and the values it needs in the terminal's environment
/// (`gemini_extension::session_env`).
/// Nothing without the extension: Gemini then runs on its flags alone, and nothing is written for it.
fn gemini_hooks(
    state: &AgentState,
    server: &hooks_server::HookServer,
    node_id: &str,
    launch: Option<&AgentLaunch>,
    memory: Option<&str>,
    skills_said: Option<&str>,
    hold: &Hold,
) -> AgentHooks {
    if !gemini_extension::linked() || !hooks_server::valid_node_id(node_id) {
        return AgentHooks::default();
    }
    let added = launch.map(|launch| launch.add_dirs.as_slice());
    let told = prompts::with_scratch(
        &gemini_prompt(launch),
        scratch_in(added.unwrap_or_default()),
    );
    let prompt = hold.after(&skills::with_block(
        &memory::with_block(&told, memory),
        skills_said,
    ));
    let role_file = state.mcp_dir.join(format!("{node_id}.md"));
    let written = std::fs::create_dir_all(&state.mcp_dir)
        .and_then(|()| std::fs::write(&role_file, prompt))
        .and_then(|()| gemini_extension::write(&state.gemini_dir));
    if let Err(err) = written {
        log::error!("tools of {node_id} not written: {err}");
        return AgentHooks::default();
    }
    // The rail of a Fleet or a Manager (`gemini_policy`): an admin policy file. A system policy makes Gemini ignore it,
    // so its session is told not to start rather than to run without the rail.
    let role = launch.map(|l| l.role).unwrap_or_default();
    let (gemini_policy, rail_blocked) = match gemini_policy::write(&state.mcp_dir, node_id, role) {
        Ok(Some(path)) => match gemini_policy::system_policies().first() {
            Some(system) => (
                None,
                Some(format!(
                    "Gemini ignores a policy given on the command line while {} holds one of its own",
                    system.display()
                )),
            ),
            None => (Some(path), None),
        },
        Ok(None) => (None, None),
        Err(err) => {
            log::error!("policy of {node_id} not written: {err}");
            (None, None)
        }
    };
    let token = state.mcp_tokens.issue(node_id);
    AgentHooks {
        gemini_extension: true,
        gemini_policy,
        rail_blocked,
        session_env: gemini_extension::session_env(&gemini_extension::SessionEnv {
            mcp_url: &server.mcp_url(),
            mcp_token: &token,
            role_file: &role_file,
            hook_url: &server.bare_url(HookSource::Gemini, node_id),
            hook_token: &server.token,
        }),
        ..Default::default()
    }
}

/// Whether the `dummyplane` extension is in Gemini's extensions folder.
#[tauri::command]
pub fn gemini_extension_linked() -> bool {
    gemini_extension::linked()
}

/// Links the extension into Gemini (`gemini extensions link <folder>`): the person has said yes to it. Gemini does the
/// writing in its own folder; dummyPlane only makes the extension's folder and runs the command.
#[tauri::command]
pub async fn gemini_link_extension(app: AppHandle) -> AppResult<()> {
    let dir = app.state::<AgentState>().gemini_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let gemini = which_locate("gemini")
            .ok_or_else(|| AppError::NotFound("gemini not found in the PATH".into()))?;
        let folder = gemini_extension::write(&dir)?;
        let folder = folder.display().to_string();
        extras::run_codex_within(
            &gemini,
            &["extensions", "link", &folder],
            &dir,
            std::time::Duration::from_secs(60),
        )
        .map(|_| ())
        .map_err(|err| {
            AppError::InvalidInput(format!("Gemini could not link its extension: {err}"))
        })
    })
    .await
    .map_err(|err| AppError::Io(std::io::Error::other(err.to_string())))?
}

/// Makes each absolute folder of `dirs` (`ClaudeLaunch::add_dirs`) before the agent starts with it: a
/// scratch folder the user, or the system's temp cleanup, removed since the last launch is made again. One the launch
/// line leaves out (`shell::usable_add_dir`: relative, blank, or holding a control character) is not made; a folder
/// that cannot be made is logged, never a refusal.
fn make_add_dirs(dirs: &[String], node_id: &str) {
    for dir in dirs {
        if !usable_add_dir(dir) {
            continue;
        }
        if let Err(err) = std::fs::create_dir_all(dir) {
            log::warn!("folder {dir:?} of {node_id} not made: {err}");
        }
    }
}

/// The hooks of a sub-agent whose pick could not be applied: it does not start (`shell::pick_applied`).
fn refused(cause: String) -> AgentHooks {
    log::error!("a sub-agent's skills, MCP servers and plugins not set: {cause}");
    AgentHooks {
        refused: Some(cause),
        ..Default::default()
    }
}

/// The agent the user started by hand in a Shell terminal exited: the terminal is back at its shell.
pub fn agent_left(app: &AppHandle, node_id: &str) {
    let change = lock(&app.state::<AgentState>().tracker).session_end(node_id, Instant::now());
    if let Some(change) = change {
        emit(app, &change);
    }
}

/// An agent runs in a Shell terminal again: the terminal has its agent back.
pub fn agent_back(app: &AppHandle, node_id: &str) {
    let change = lock(&app.state::<AgentState>().tracker).arrived(node_id, Instant::now());
    if let Some(change) = change {
        emit(app, &change);
    }
}

/// A process is about to start: idle until it shows otherwise.
pub fn started(app: &AppHandle, node_id: &str) {
    let change = lock(&app.state::<AgentState>().tracker).start(node_id, Instant::now());
    emit(app, &change);
}

/// Each chunk of output; emits only when the activity changes.
pub fn output(app: &AppHandle, node_id: &str) {
    let change = lock(&app.state::<AgentState>().tracker).output(node_id, Instant::now());
    if let Some(change) = change {
        emit(app, &change);
    }
}

/// What the user typed: an answer hands a hooked agent back to its output.
pub fn input(app: &AppHandle, node_id: &str, data: &[u8]) {
    let change = lock(&app.state::<AgentState>().tracker).input(node_id, data, Instant::now());
    if let Some(change) = change {
        emit(app, &change);
    }
}

/// The interface saw the dialog a wait was on leave the terminal's screen, no key typed.
#[tauri::command]
pub async fn agent_answered(app: AppHandle, node_id: String) -> AppResult<()> {
    let change = lock(&app.state::<AgentState>().tracker).answered(&node_id, Instant::now());
    if let Some(change) = change {
        emit(&app, &change);
    }
    Ok(())
}

/// The process ended (or failed to start): forget it and its settings file.
pub fn ended(app: &AppHandle, node_id: &str) {
    let state = app.state::<AgentState>();
    lock(&state.tracker).remove(node_id);
    lock(&state.unheard).forget(node_id);
    lock(&state.workplaces).forget(node_id);
    lock(&state.add_ons).remove(node_id);
    lock(&state.claude_json).remove(node_id);
    full_auto::ended_terminal(node_id);
    hooks_server::forget_node_token(node_id);
    // What its card says of its check is over with it: a Fleet refused before it started would keep it.
    let said = codex_guard::notice_of(node_id).is_some();
    codex_guard::ended(node_id);
    if said {
        say_codex(app, node_id);
    }
    claude_settings::remove(&state.hooks_dir, node_id);
    state.mcp_tokens.revoke(node_id);
    app.state::<ModelProxy>().revoke(node_id);
    mcp_files::remove(&state.mcp_dir, node_id);
    if let Some(home) = codex_profile::codex_home() {
        codex_profile::remove(&home, node_id);
    }
    clear_subagents(app, &state, node_id);
    clear_background(app, &state, node_id);
}

/// The interface's answer to an MCP call.
#[tauri::command]
pub async fn mcp_reply(state: State<'_, AgentState>, call_id: u64, result: Value) -> AppResult<()> {
    state.mcp_calls.answer(call_id, result);
    Ok(())
}

#[tauri::command]
pub async fn agent_activity_snapshot(state: State<'_, AgentState>) -> AppResult<ActivitySnapshot> {
    let activities = lock(&state.tracker).snapshot().iter().map(event).collect();
    let subagents = lock(&state.subagents)
        .running()
        .into_iter()
        .map(|(node_id, running)| SubagentsEvent { node_id, running })
        .collect();
    let background = lock(&state.background)
        .iter()
        .map(|(node_id, running)| BackgroundEvent {
            node_id: node_id.clone(),
            running: Some(*running),
        })
        .collect();
    Ok(ActivitySnapshot {
        hooks_available: state.hooks.is_some(),
        activities,
        subagents,
        background,
    })
}

/// The running subagents and their kept lines, for a page that reloads.
#[tauri::command]
pub async fn subagent_snapshot(state: State<'_, AgentState>) -> AppResult<Vec<SubagentSnapshot>> {
    Ok(lock(&state.subagents).snapshot())
}

/// Whose settings turn off every Claude hook in `project` (`claude_settings::hooks_off_by`): dummyPlane's agents have
/// them on all the same, for the delete guard. A terminal's own profile is not looked at.
#[tauri::command]
pub async fn claude_hooks_off_by(
    project: PathBuf,
) -> AppResult<Option<claude_settings::HooksOffBy>> {
    let user = claude_settings::settings_file_in(None);
    Ok(claude_settings::hooks_off_by(&project, user.as_deref()))
}

/// The "Sub-agents open as terminals" setting, at boot and on each change: the
/// hook server reads it at each call, so running sessions follow it too.
#[tauri::command]
pub fn set_subagent_terminals(on: bool) {
    hooks_server::set_subagent_terminals(on);
}

/// "Connect Linear" for a Codex fleet's Linear: Codex's own sign-in, in the browser.
#[tauri::command]
pub async fn codex_linear_login() -> AppResult<()> {
    let codex = which_locate("codex")
        .ok_or_else(|| AppError::NotFound("codex not found in the PATH".into()))?;
    tauri::async_runtime::spawn_blocking(move || codex_profile::linear_login(&codex))
        .await
        .map_err(|err| AppError::Io(std::io::Error::other(err.to_string())))?
        .map_err(|err| AppError::Io(std::io::Error::other(err)))
}

/// The skills, plugins, MCP servers and subagents a Claude terminal in `cwd`,
/// with this profile folder (none: the default account), would get.
#[tauri::command]
pub async fn claude_extensions(
    cwd: String,
    config_dir: Option<String>,
) -> AppResult<ClaudeExtensions> {
    let profile = match config_dir.as_deref() {
        Some(dir) => Some(crate::accounts::checked_dir(dir)?),
        None => None,
    };
    tauri::async_runtime::spawn_blocking(move || {
        let places = Places::of(std::path::Path::new(&cwd), profile.as_deref())
            .ok_or_else(|| AppError::NotFound("Claude config folder".into()))?;
        Ok(extensions::list(&places))
    })
    .await
    .map_err(|err| AppError::Io(std::io::Error::other(err.to_string())))?
}

/// What a sub-agent on `agent` (Claude or Codex) in `cwd`, with this profile
/// folder for Claude, would load: what its spawner can pick from (`agents::extras`).
fn installed_extras(
    agent: Agent,
    cwd: &std::path::Path,
    profile: Option<&std::path::Path>,
    kinds: extras::Kinds,
    max_age: std::time::Duration,
) -> AppResult<extras::Installed> {
    match agent {
        Agent::Claude => {
            let places = Places::of(cwd, profile)
                .ok_or_else(|| AppError::NotFound("Claude config folder".into()))?;
            Ok(extras::claude_installed(&places))
        }
        Agent::Codex => {
            let codex = which_locate("codex")
                .ok_or_else(|| AppError::NotFound("codex not found in the PATH".into()))?;
            // Kept for a while: the first one of a cold Codex outlasts a tool call (`extras::LISTING_WARM`).
            let run = |args: &[&str]| extras::run_codex_cached(&codex, args, cwd, max_age);
            extras::codex_installed(&run, kinds).map_err(AppError::InvalidInput)
        }
        other => Err(AppError::InvalidInput(format!(
            "{other:?} sub-agents take no skills, MCP servers or plugins from dummyPlane"
        ))),
    }
}

fn profile_of(config_dir: Option<&str>) -> AppResult<Option<std::path::PathBuf>> {
    match config_dir {
        Some(dir) => Ok(Some(crate::accounts::checked_dir(dir)?)),
        None => Ok(None),
    }
}

/// The skills, MCP servers and plugins a sub-agent on `agent` in `cwd` could
/// be given, each with whether it is on by default and why one cannot be picked.
/// The models `agent`'s own CLI offers for a terminal in `cwd`, with the reasoning levels each takes; none for a CLI
/// whose list dummyPlane does not read (`agents::models`), which takes a model typed by name. While the person's model
/// proxy is on, the ones it lists, for the tools it serves: Claude Code has a list then alone, and no folder is read for it.
#[tauri::command]
pub async fn agent_models(
    app: AppHandle,
    agent: Agent,
    cwd: String,
) -> AppResult<Vec<models::ModelChoice>> {
    if !matches!(agent, Agent::Claude | Agent::Codex) {
        return Ok(Vec::new());
    }
    let listed = app.state::<ModelProxy>().models_for(agent).await;
    if agent == Agent::Claude {
        let names = listed.map_err(AppError::InvalidInput)?.unwrap_or_default();
        // Another maker's model with the levels the proxy honours for it, which its picker and slider offer.
        let levels = app.state::<ModelProxy>().levels_of(&names);
        let known = levels
            .into_iter()
            .map(|(name, efforts)| models::ModelChoice {
                id: name.clone(),
                label: name,
                efforts,
                default_effort: None,
            });
        return Ok(models::on_proxy(&names, known.collect()));
    }
    let catalog = tauri::async_runtime::spawn_blocking(move || {
        let codex = which_locate("codex")
            .ok_or_else(|| AppError::NotFound("codex not found in the PATH".into()))?;
        models::codex_catalog(&codex, std::path::Path::new(&cwd)).map_err(AppError::InvalidInput)
    })
    .await
    .map_err(|err| AppError::Io(std::io::Error::other(err.to_string())))?;
    match listed {
        // Codex's own list still says which reasoning levels a model takes.
        Ok(Some(names)) => Ok(models::on_proxy(&names, catalog.unwrap_or_default())),
        Ok(None) => catalog,
        Err(why) => {
            log::warn!("model proxy: {why}: Codex's own list is shown");
            catalog
        }
    }
}

#[tauri::command]
pub async fn subagent_extras(
    agent: Agent,
    cwd: String,
    config_dir: Option<String>,
) -> AppResult<extras::Installed> {
    let profile = profile_of(config_dir.as_deref())?;
    tauri::async_runtime::spawn_blocking(move || {
        installed_extras(
            agent,
            std::path::Path::new(&cwd),
            profile.as_deref(),
            extras::Kinds::ALL,
            extras::LISTING_WARM,
        )
    })
    .await
    .map_err(|err| AppError::Io(std::io::Error::other(err.to_string())))?
}

/// spawn_agent's pick, checked against what the sub-agent's CLI loads in `cwd`
/// before its terminal opens: the pick as the launch will read it, or why it is refused.
#[tauri::command]
pub async fn check_subagent_extras(
    agent: Agent,
    cwd: String,
    config_dir: Option<String>,
    pick: extras::Pick,
) -> AppResult<extras::Pick> {
    if pick.is_empty() {
        return Ok(extras::Pick::default());
    }
    let profile = profile_of(config_dir.as_deref())?;
    tauri::async_runtime::spawn_blocking(move || {
        let kinds = extras::Kinds::of(&pick);
        let cli = if agent == Agent::Codex {
            "Codex"
        } else {
            "Claude"
        };
        let list = |age| {
            installed_extras(
                agent,
                std::path::Path::new(&cwd),
                profile.as_deref(),
                kinds,
                age,
            )
        };
        // Codex's listings are kept: a refusal is checked again on a fresh one.
        extras::check_listed(
            &list,
            &pick,
            cli,
            agent == Agent::Codex,
            AppError::InvalidInput,
        )
    })
    .await
    .map_err(|err| AppError::Io(std::io::Error::other(err.to_string())))?
}

/// What a Claude terminal in `cwd`, with this profile folder, starts on when
/// its launch names no model: the edit panel's "Claude picks" choice.
#[tauri::command]
pub async fn claude_launch_defaults(
    cwd: String,
    config_dir: Option<String>,
) -> AppResult<extensions::LaunchDefaults> {
    let profile = match config_dir.as_deref() {
        Some(dir) => Some(crate::accounts::checked_dir(dir)?),
        None => None,
    };
    tauri::async_runtime::spawn_blocking(move || {
        let places = Places::of(std::path::Path::new(&cwd), profile.as_deref())
            .ok_or_else(|| AppError::NotFound("Claude config folder".into()))?;
        Ok(extensions::launch_defaults(&places))
    })
    .await
    .map_err(|err| AppError::Io(std::io::Error::other(err.to_string())))?
}

#[cfg(test)]
mod tests {
    use std::time::{Duration, Instant};

    /// N-1: the built-in browser's folder, both profiles in it, is among the app's own: agents' file tools are denied
    /// it and a command reaching it is asked about.
    #[test]
    fn the_browsers_profiles_are_among_the_apps_own_folders() {
        let data = std::path::Path::new("C:/Users/u/AppData/Roaming/dp.test");
        let local = std::path::Path::new("C:/Users/u/AppData/Local/dp.test");
        let folders = super::own_folders(data, local);
        assert!(folders.contains(&local.join("browser")), "{folders:?}");
        let rules = super::delete_guard::own::deny_rules(&folders);
        assert!(
            rules.contains(&"Read(//c/Users/u/AppData/Local/dp.test/browser/**)".to_string()),
            "{rules:?}"
        );
        assert!(
            rules.contains(&"Edit(//c/Users/u/AppData/Local/dp.test/browser/**)".to_string()),
            "{rules:?}"
        );
    }

    use super::*;

    #[test]
    fn a_call_that_works_on_the_disk_outlasts_the_wait_it_promises_and_no_other_does() {
        let limit = |method: &str, tool: &str| {
            answer_limit(
                method,
                &serde_json::json!({ "name": tool, "arguments": {} }),
            )
        };
        assert!(limit("tools/call", "warm_worktree") > crate::mission::WARM_WAIT);
        assert_eq!(limit("tools/call", "make_worktree"), DISK_CALL_TIMEOUT);
        // A CLI gives a tool 60 s: past it, nobody hears the answer.
        assert!(DISK_CALL_TIMEOUT < Duration::from_secs(60));
        assert_eq!(limit("tools/call", "report"), MCP_TIMEOUT);
        assert_eq!(answer_limit("tools/list", &Value::Null), MCP_TIMEOUT);
    }

    #[test]
    fn a_launch_writes_what_the_version_it_asked_for_takes() {
        let dir = tempfile::tempdir().unwrap();
        let written = |node: &str, asked: claude_settings::Version| {
            let path = launch_settings(
                dir.path(),
                node,
                "http://127.0.0.1:4242/hook/claude/n1?t=tok",
                Role::Agent,
                None,
                claude_settings::Grants::default(),
                None,
                || Some(asked),
                None,
                None,
                None,
            )
            .unwrap();
            std::fs::read_to_string(path).unwrap()
        };
        assert!(written("new", (2, 1, 353)).contains("onFailure"));
        assert!(!written("old", (2, 1, 294)).contains("onFailure"));
    }

    /// A turn's end sets what it left running; a turn under way or a session's end clears it, so a
    /// turn that ends with no `Stop` leaves nothing known rather than the turn before's count.
    #[test]
    fn a_new_turn_forgets_what_the_last_one_left_running() {
        let hit = |activity: Activity, background: Option<u32>, session_ended: bool| HookHit {
            node_id: "n1".into(),
            source: HookSource::Claude,
            activity,
            session_ended,
            message: None,
            prompt: None,
            background,
        };
        let said = |running: Option<u32>| {
            Some(BackgroundEvent {
                node_id: "n1".into(),
                running,
            })
        };
        let mut background = HashMap::new();
        assert_eq!(
            background_change(&mut background, &hit(Activity::Idle, Some(0), false)),
            said(Some(0))
        );
        assert_eq!(background.get("n1"), Some(&0));
        // A new turn: the count of the last one no longer holds.
        assert_eq!(
            background_change(&mut background, &hit(Activity::Working, None, false)),
            said(None)
        );
        assert!(background.is_empty());
        // It ends with no `Stop` (an Esc): nothing is known, and nothing is said twice.
        assert_eq!(
            background_change(&mut background, &hit(Activity::Idle, None, false)),
            None
        );
        assert_eq!(
            background_change(&mut background, &hit(Activity::Working, None, false)),
            None
        );
        assert_eq!(
            background_change(&mut background, &hit(Activity::Idle, Some(2), false)),
            said(Some(2))
        );
        // A wait is no new turn; a session's end clears it.
        assert_eq!(
            background_change(&mut background, &hit(Activity::Waiting, None, false)),
            None
        );
        assert_eq!(
            background_change(&mut background, &hit(Activity::Idle, None, true)),
            said(None)
        );
        // Codex says nothing of it, and its turns touch no count.
        background.insert("n1".into(), 0);
        let codex = HookHit {
            source: HookSource::Codex,
            ..hit(Activity::Working, None, false)
        };
        assert_eq!(background_change(&mut background, &codex), None);
    }
    use crate::agents::presets::PresetLaunch;
    use crate::pty::shell::Role;

    fn preset(instructions: &str) -> PresetLaunch {
        PresetLaunch {
            id: "p1".into(),
            instructions: instructions.into(),
            ..PresetLaunch::default()
        }
    }

    #[test]
    fn a_codex_agent_is_told_its_presets_instructions_after_its_role_and_a_fleet_is_not() {
        let agent = CodexLaunch {
            preset: Some(preset("  Answer in French.  ")),
            ..CodexLaunch::default()
        };
        let told = codex_prompt(&agent);
        let plain = codex_prompt(&CodexLaunch::default());
        assert_eq!(told, format!("{plain}\n\nAnswer in French.\n"));
        // No instructions: the prompt is the role's, to the byte.
        let blank = CodexLaunch {
            preset: Some(preset("   ")),
            ..CodexLaunch::default()
        };
        assert_eq!(codex_prompt(&blank), plain);
        // A Fleet's and a Manager's role setups stay their own.
        for role in [Role::Fleet, Role::Manager] {
            let launch = CodexLaunch {
                role,
                preset: Some(preset("Answer in French.")),
                ..CodexLaunch::default()
            };
            assert!(
                !codex_prompt(&launch).contains("Answer in French."),
                "{role:?}"
            );
        }
    }

    #[test]
    fn a_gemini_agent_is_told_its_presets_instructions_in_its_role_file() {
        let launch = |role: &str| -> AgentLaunch {
            serde_json::from_value(serde_json::json!({
                "mode": "new", "role": role,
                "preset": { "id": "p1", "instructions": "Answer in French." },
            }))
            .unwrap()
        };
        let plain = gemini_prompt(None);
        assert_eq!(
            gemini_prompt(Some(&launch("agent"))),
            format!("{plain}\n\nAnswer in French.\n")
        );
        for role in ["orchestrator", "manager"] {
            assert!(
                !gemini_prompt(Some(&launch(role))).contains("Answer in French."),
                "{role}"
            );
        }
    }

    #[test]
    fn a_start_with_nothing_for_the_person_says_so_and_takes_the_last_line_away() {
        let said = |hold: &Hold| serde_json::to_value(WithoutEvent::of("n1", hold)).unwrap();
        let nothing = serde_json::json!({
            "nodeId": "n1", "line": null, "refuses": false, "fault": false, "unsearched": false,
        });
        assert_eq!(said(&Hold::default()), nothing);
        // The look through an added folder that stopped is the agent's to know, a look that git cut short the person's too.
        let cut = Hold {
            added_cut: true,
            ..Hold::default()
        };
        assert_eq!(said(&cut), nothing);
        let missed = Hold {
            unsearched: true,
            ..Hold::default()
        };
        assert_eq!(said(&missed)["unsearched"], true);
    }

    #[test]
    fn a_folder_it_may_work_in_is_made_again_before_the_launch() {
        let tmp = tempfile::tempdir().unwrap();
        let removed = tmp.path().join("dummyplane").join("p1").join("run");
        let kept = tmp.path().join("kept");
        std::fs::create_dir_all(&kept).unwrap();
        std::fs::write(kept.join("a.txt"), "x").unwrap();
        make_add_dirs(
            &[
                removed.to_string_lossy().into_owned(),
                kept.to_string_lossy().into_owned(),
                "relative/dir".into(),
                String::new(),
            ],
            "n1",
        );
        assert!(removed.is_dir());
        assert!(kept.join("a.txt").is_file());
        // Nothing relative is made in the folder the tests run in.
        assert!(!std::path::Path::new("relative").exists());
        // A folder that cannot be made does not stop the others, nor the launch.
        let file = tmp.path().join("file");
        std::fs::write(&file, "x").unwrap();
        let after = tmp.path().join("after");
        make_add_dirs(
            &[
                file.join("inside").to_string_lossy().into_owned(),
                after.to_string_lossy().into_owned(),
            ],
            "n1",
        );
        assert!(after.is_dir());
    }

    #[test]
    fn dates_a_change_in_wall_clock_milliseconds() {
        let now = Instant::now();
        assert_eq!(
            epoch_ms(now - Duration::from_millis(1500), now, 1_000_000),
            998_500
        );
        assert_eq!(epoch_ms(now, now, 1_000_000), 1_000_000);
    }

    #[test]
    fn the_token_reaches_only_the_settings_file_never_a_command_line() {
        use crate::pty::shell::{ShellKind, ShellSyntax, SpawnSpec, agent_command};
        let server = HookServer {
            port: 4242,
            token: "tok-secret".into(),
            sessions: Default::default(),
        };
        let urls = hook_urls(&server, "n1");
        // Claude's hooks read their node's own token from a file (`hooks_server::node_token`), never the run's.
        let own = hooks_server::node_token("n1");
        assert!(
            urls.settings.contains(&own),
            "Claude's hooks read it from a file"
        );
        assert!(!urls.settings.contains("tok-secret"));
        let config = PathBuf::from(r"C:\data\hooks\curl.cfg");
        let line = claude_settings::status_line_json(&claude_settings::StatusLine {
            script: PathBuf::from(r"C:\data\hooks\statusline.sh"),
            url: urls.status.clone(),
            config: config.clone(),
            bash: PathBuf::from("bash"),
            user: None,
        });
        let codex = AgentHooks {
            codex_notify: Some(urls.codex.clone()),
            curl_config: Some(config),
            ..Default::default()
        };
        let spec = SpawnSpec {
            cwd: ".".into(),
            shell: ShellKind::Cmd,
            agent: Agent::Codex,
            command: String::new(),
            claude: None,
            codex: None,
            ollama: None,
            launch: None,
        };
        for syntax in [
            ShellSyntax::Cmd,
            ShellSyntax::PowerShell,
            ShellSyntax::Posix,
        ] {
            let command = agent_command(&spec, syntax, &codex).unwrap().unwrap();
            assert!(!command.contains("tok-secret"), "{command}");
        }
        assert!(!line["command"].as_str().unwrap().contains("tok-secret"));
    }
}
