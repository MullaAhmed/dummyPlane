//! The local HTTP endpoint the agents' hooks post to.
//! Bound to 127.0.0.1 on a port the system picks; every request must carry the
//! token drawn at startup.

use std::collections::HashMap;
use std::fmt;
use std::io::Read;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use serde::de::{Deserialize, Deserializer, IgnoredAny, MapAccess, SeqAccess, Visitor};
use serde_json::{Map, Value, json};
use tiny_http::{Header, Method, Request, Response, Server};

use super::activity::{
    Activity, HookSource, claude_activity, claude_session_ended, clean_message, codex_activity,
    codex_hook_activity, codex_permission_message, gemini_activity,
};
use super::browser_guard;
use super::delete_guard;
use super::engine_tools;
use super::forked_skills::{self, Fork, SKILL_TOOL};
use super::full_auto;
use super::heard_calls;
use super::mailbox;
use super::mcp;
use super::mode_gate::{self, Held};
use super::subagents::SubagentHook;
use super::workplace;
use crate::pty::browsers::Question;

/// A status line's body: larger ones are refused.
pub const MAX_BODY: usize = 64 * 1024;

/// A hook's body is read whole up to this size, and no further. A `PostToolUse` of Claude's
/// `Edit` or `Write` carries the old and the new text and the tool's response (the file as it
/// was, its patch), so it grows with the file: 64 KiB refused any edit of a big file, and the
/// event was lost. Past this size the body is not read on: see `parse_hook_body`. It stays under
/// `MAX_ANNOUNCED_BODY`, so the rest of such a body is still drained and answered.
const HOOK_MAX_BODY: usize = 16 * 1024 * 1024;

/// The longest shell command the delete guard reads. Its time grows in step with the command
/// (up to a second a MiB, measured on a debug build, for a command of `rm`s, nested shells or
/// thousands of targets), and a hook not answered in the 2 seconds its settings give it lets the
/// call run: a longer command, though the hook was read whole, is asked about instead
/// (`pre_tool_use_unread`). A model's command is never that long.
const GUARD_MAX_COMMAND: usize = 256 * 1024;

/// Of a hook body past `HOOK_MAX_BODY`, a text field longer than this is not kept: the fields
/// that matter (names, a mode, a folder, a message) are far shorter.
const SALVAGED_TEXT: usize = 4 * 1024;

/// How much of a submitted prompt `HookHit::prompt` keeps: the quick note shows its first words,
/// and the words that make an agent a Manager may stand further on (`src/agents/typedWords.ts`).
const PROMPT_START: usize = 16 * 1024;

/// A hook event that changes a terminal's activity.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HookHit {
    pub node_id: String,
    pub source: HookSource,
    pub activity: Activity,
    /// Claude left (`SessionEnd`): its shell's output decides again.
    pub session_ended: bool,
    /// What a waiting agent says it waits for, cleaned.
    pub message: Option<String>,
    /// The user sent the agent a prompt (Claude's and Codex's `UserPromptSubmit`, Gemini's
    /// `BeforeAgent`): its start, `PROMPT_START` characters at most, empty when the body gave none.
    pub prompt: Option<String>,
    /// What a Claude turn that ended (`Stop`) leaves running behind it: its background tasks
    /// (shells, agents) still running and its session's crons (`claude_background`). None when the
    /// hook says nothing of them: another event, another CLI, a body cut short, a Claude too old.
    pub background: Option<u32>,
}

/// A background task's statuses that say it ended: any other (running, pending, one unknown) is still running.
const ENDED_TASK: [&str; 7] = [
    "completed",
    "failed",
    "killed",
    "stopped",
    "cancelled",
    "done",
    "error",
];

/// What a Claude `Stop` hook leaves running: its `background_tasks` not ended, and each of its
/// `session_crons` (a cron or a loop would end with the session). None when the body has no
/// `background_tasks` list: nothing is known, which is never "none".
pub fn claude_background(json: &Value) -> Option<u32> {
    let tasks = json["background_tasks"].as_array()?;
    let running = tasks
        .iter()
        .filter(|task| {
            task["status"]
                .as_str()
                .is_none_or(|status| !ENDED_TASK.contains(&status))
        })
        .count();
    let crons = json["session_crons"].as_array().map_or(0, Vec::len);
    Some(u32::try_from(running + crons).unwrap_or(u32::MAX))
}

/// The prompt a hook says was submitted, its start only; None for any other event.
fn submitted_prompt(source: HookSource, json: &Value) -> Option<String> {
    let event = json["hook_event_name"].as_str().unwrap_or_default();
    let submitted = match source {
        HookSource::Claude | HookSource::Codex => event == "UserPromptSubmit",
        HookSource::Gemini => event == "BeforeAgent",
    };
    submitted.then(|| {
        json["prompt"]
            .as_str()
            .unwrap_or_default()
            .chars()
            .take(PROMPT_START)
            .collect()
    })
}

/// What the server reports, and the questions it forwards.
pub trait HookSink: Send + Sync + 'static {
    /// A hook event that changes a terminal's activity.
    fn hit(&self, hit: HookHit);
    /// A Claude session started or stopped a subagent (`SubagentStart` / `SubagentStop`).
    fn subagent(&self, node_id: &str, hook: SubagentHook);
    /// The node an MCP token was given to.
    fn mcp_node(&self, token: &str) -> Option<String>;
    /// The node a chat of the engine is, for a call that came with the engine's key (`token`) and the chat's id
    /// (`CHAT_HEADER`). None for any other key, or a chat no node was bound to.
    fn mcp_chat_node(&self, _token: &str, _chat: &str) -> Option<String> {
        None
    }
    /// The stricter mode a chat at work was switched to, which its calls are held to (`mode_gate`).
    fn chat_held(&self, _chat: &str) -> Option<Held> {
        None
    }
    /// The node a chat of the engine is, and the folder it works in, for the guard on its commands.
    fn chat_home(&self, _chat: &str) -> Option<(String, PathBuf)> {
        None
    }
    /// `tools/list` or `tools/call` for a node, answered by the interface.
    fn mcp_call(&self, node_id: &str, method: &str, params: Value) -> Result<Value, String>;
    /// A Codex turn ended in this thread (its notify's `thread-id`).
    fn codex_thread(&self, _node_id: &str, _thread: &str) {}
    /// What a Claude session's status line was given: its usage.
    fn status(&self, _node_id: &str, _status: Value) {}
    /// Whether a question for this terminal stays the person's to answer. Where it does not, the guard refuses
    /// instead (`guard_addon`).
    fn may_ask(&self, _node_id: &str) -> bool {
        true
    }
    /// A tool call of a Claude's, about to run or done: what it says of the worktree its agent works in (`workplace`).
    /// Told before the hook is answered, so nothing here may wait for a disk.
    fn worked(&self, _node_id: &str, _call: workplace::Call) {}
    /// A Claude session was heard: by its status line, else by one of its hooks (`unheard`).
    fn heard(&self, _node_id: &str, _status_line: bool) {}
    /// A question about a call is about to be put to the person at the PC: how long to hold it back first, so that keys a
    /// paired browser typed before it are not taken for its answer (`pty::browsers`).
    fn asks(&self, _node_id: &str, _question: Question) -> Duration {
        Duration::ZERO
    }
    /// An ordinary question, a paired browser's to answer too, is about to show: how long to hold it back, once.
    fn asks_plainly(&self, _node_id: &str) -> Duration {
        Duration::ZERO
    }
    /// A Claude's add-on says that its session is open, past what it asks as it starts: the key it is given for all it
    /// says from here on, when the process `pid`, whose connection it is, is the terminal's agent. `config`: its folder.
    fn hello(&self, _node_id: &str, _pid: Option<u32>, _config: &Path) -> Option<String> {
        None
    }
    /// The add-on shows the key it was given. False for one that is nobody's.
    fn heard_back(&self, _node_id: &str, _key: &str) -> bool {
        false
    }
    /// The call `id` is over, Yes or No, as the add-on that holds `key` says.
    fn over(&self, _node_id: &str, _id: &str, _key: &str) -> bool {
        false
    }
    /// A Gemini turn ended: the file its conversation is kept in (`transcript_path`), to read what it has used.
    fn gemini_turn(&self, _node_id: &str, _transcript: Option<&str>, _session: Option<&str>) {}
    /// A chat's hook handed it the letters `ids` other agents had left for it (`mailbox`).
    fn handed(&self, _node_id: &str, _ids: Vec<String>) {}
}

/// The header that carries the token for callers given it through a curl
/// config file, so it never shows on a command line.
pub const TOKEN_HEADER: &str = "X-dummyPlane-Token";

/// Where the commands of every chat of the engine are read before they run.
const CHAT_GUARD_PATH: &str = "/chat-guard";

/// Where the add-on of a Claude terminal says that its session is open, and that a question is about to show
/// (`guard_addon/register.ts`).
const QUESTION_PATH: &str = "/question/";

/// The longest a hook's own question is held back for the keys a browser typed before it.
const HOLD_MOST: Duration = Duration::from_secs(2);

/// The header with which the engine's tool bridge, and the hook of a chat's commands, say which chat a call comes from.
pub const CHAT_HEADER: &str = "X-dummyPlane-Chat";

pub struct HookServer {
    pub port: u16,
    pub token: String,
    /// The chat each Claude session's calls said they were, as the server learned it.
    pub sessions: Arc<ChatSessions>,
}

impl HookServer {
    /// The URL a terminal's hooks post to, with the token: for Claude's
    /// settings file, never for a command line.
    /// A Claude terminal's carries a token of its own node (`node_token`): only a call with it can take Full auto.
    pub fn url(&self, source: HookSource, node_id: &str) -> String {
        let token = match source {
            HookSource::Claude => node_token(node_id),
            _ => self.token.clone(),
        };
        format!("{}?t={token}", self.bare_url(source, node_id))
    }

    /// The URL a Claude terminal's add-on tells of its session and its questions at, with the node's own token.
    pub fn question_url(&self, node_id: &str) -> String {
        format!(
            "http://127.0.0.1:{}{QUESTION_PATH}{node_id}?t={}",
            self.port,
            node_token(node_id)
        )
    }

    /// The same URL without the token, which then travels in `TOKEN_HEADER`.
    pub fn bare_url(&self, source: HookSource, node_id: &str) -> String {
        let kind = match source {
            HookSource::Claude => "claude",
            HookSource::Codex => "codex",
            HookSource::Gemini => "gemini",
        };
        format!("http://127.0.0.1:{}/hook/{kind}/{node_id}", self.port)
    }

    /// The URL a Claude session's status line posts its JSON to, with the token.
    #[cfg(test)]
    pub fn status_url(&self, node_id: &str) -> String {
        format!("{}?t={}", self.bare_status_url(node_id), self.token)
    }

    /// The status line's URL without the token, which then travels in `TOKEN_HEADER`.
    pub fn bare_status_url(&self, node_id: &str) -> String {
        format!("http://127.0.0.1:{}/status/{node_id}", self.port)
    }

    /// The URL the commands of the engine's chats are read at before they run (`chat_guard_of`), with the token: for
    /// their settings file, never for a command line.
    pub fn chat_guard_url(&self) -> String {
        format!(
            "http://127.0.0.1:{}{CHAT_GUARD_PATH}?t={}",
            self.port, self.token
        )
    }

    /// The URL of dummyPlane's MCP server.
    pub fn mcp_url(&self) -> String {
        format!("http://127.0.0.1:{}/mcp", self.port)
    }
}

/// Past this announced length a request is abandoned, not answered: tiny_http
/// allocates what is left of a body when it drops a request, and an absurd
/// `Content-Length` would abort the whole application, token or not.
const MAX_ANNOUNCED_BODY: usize = 64 * 1024 * 1024;

/// Starts the server; every request is answered on its own thread: a tools call
/// waits for the interface, and a client that announces a body and sends none
/// holds its own thread, not the others. tiny_http reads what is left of that
/// body even for a refused caller.
pub fn start(sink: impl HookSink) -> std::io::Result<HookServer> {
    let server =
        Server::http("127.0.0.1:0").map_err(|err| std::io::Error::other(err.to_string()))?;
    let port = server
        .server_addr()
        .to_ip()
        .map(|addr| addr.port())
        .ok_or_else(|| std::io::Error::other("no TCP port for the hook server"))?;
    let token = uuid::Uuid::new_v4().to_string();
    let expected: Arc<str> = token.as_str().into();
    let sink = Arc::new(sink);
    let sessions = Arc::new(ChatSessions::default());
    let shared = Arc::clone(&sessions);
    std::thread::spawn(move || {
        let answer = move |request: Request| {
            if request
                .body_length()
                .is_some_and(|length| length > MAX_ANNOUNCED_BODY)
            {
                // Before anything that could panic: unwinding would drop it, and abort.
                std::mem::forget(request);
                log::warn!("request abandoned: its announced body is absurd");
                return;
            }
            if from_a_web_page(&request) {
                // No caller of ours is a web page: a browser's request is refused before anything reads it.
                let _ = request.respond(Response::empty(403));
                return;
            }
            let sink = Arc::clone(&sink);
            if request.url().split('?').next() == Some("/mcp") {
                dispatch(request, move |request| answer_mcp(request, &*sink));
            } else {
                let expected = Arc::clone(&expected);
                let sessions = Arc::clone(&sessions);
                dispatch(request, move |request| {
                    answer_hook(request, port, &expected, &*sink, &sessions)
                });
            }
        };
        serve_for_good(server, port, |_| heard_calls::listening(), answer);
    });
    Ok(HookServer {
        port,
        token,
        sessions: shared,
    })
}

/// Answers `server`'s requests for the run of the app; `opened` is told of each server that does. tiny_http ends its
/// accept thread at the first error and closes the port, which every agent's settings name, and a hook that must
/// refuse what it cannot ask (`claude_settings::keep_guard`) would refuse every call from then on: opened again.
fn serve_for_good(
    mut server: Server,
    port: u16,
    mut opened: impl FnMut(&Server),
    answer: impl Fn(Request),
) {
    loop {
        opened(&server);
        for request in server.incoming_requests() {
            answer(request);
        }
        log::error!("the hook server stopped taking connections: opening port {port} again");
        // Those it had taken already.
        while let Ok(Some(request)) = server.try_recv() {
            answer(request);
        }
        drop(server);
        server = reopened(port);
    }
}

fn reopened(port: u16) -> Server {
    let mut wait = std::time::Duration::from_millis(50);
    loop {
        match Server::http(("127.0.0.1", port)) {
            Ok(server) => return server,
            Err(err) => log::warn!("port {port} not open again yet: {err}"),
        }
        std::thread::sleep(wait);
        wait = (wait * 2).min(std::time::Duration::from_secs(2));
    }
}

/// Whether Claude's built-in sub-agents give way to `spawn_agent`'s terminals:
/// read at each hook, so the setting reaches sessions already running.
static SUBAGENT_TERMINALS: AtomicBool = AtomicBool::new(true);

/// The user's "Sub-agents open as terminals" setting.
pub fn set_subagent_terminals(on: bool) {
    SUBAGENT_TERMINALS.store(on, Ordering::Relaxed);
}

/// Whether sub-agents open as terminals now: a session started now leaves its CLI's own sub-agents out.
pub fn subagent_terminals() -> bool {
    SUBAGENT_TERMINALS.load(Ordering::Relaxed)
}

/// The tools refused while sub-agents open as terminals: Claude's built-in sub-agent
/// tool, under its old name and its current one, and its Workflow tool, whose script
/// fans out sub-agents the user could only watch as read-only mirrors.
pub const BUILTIN_SUBAGENT_TOOLS: [&str; 3] = ["Task", "Agent", WORKFLOW_TOOL];

/// What `claude_settings`'s `PreToolUse` matcher names exactly: the tools above, and
/// the Skill tool, refused only for a skill that forks into a sub-agent of its own.
pub const ASKED_TOOLS: [&str; 4] = ["Task", "Agent", WORKFLOW_TOOL, SKILL_TOOL];

const WORKFLOW_TOOL: &str = "Workflow";

const SPAWN_AGENT_INSTEAD: &str = "In dummyPlane, delegate with the dummyplane spawn_agent tool so the sub-agent opens as a terminal.";

/// A Workflow is refused as a whole: its parallel work goes to spawn_agent, one terminal per sub-agent.
const SPAWN_AGENTS_INSTEAD_OF_A_WORKFLOW: &str = "In dummyPlane, Workflows are refused: their sub-agents would run where the user cannot watch them. For parallel work, call the dummyplane spawn_agent tool once per sub-agent, each with its complete instructions: every one opens in a terminal of its own and works alongside the others.";

/// A Manager has no `spawn_agent`: its team's agents start from the queue.
const QUEUE_INSTEAD: &str = "In dummyPlane, your team's agents start from the queue, each in a terminal of its own: put the work in the queue with add_tasks, or hand a task to a new agent with next_task or reassign.";

/// Added to the query of a Manager's `PreToolUse` hook (`claude_settings`): it
/// only words the refusal, the decision is everyone's.
const MANAGER_TAG: &str = "role=manager";

/// A Manager's `PreToolUse` hook URL: the session's own, tagged.
pub fn manager_hook_url(url: &str) -> String {
    let joint = if url.contains('?') { '&' } else { '?' };
    format!("{url}{joint}{MANAGER_TAG}")
}

/// Whether a hook came from a Manager's session (`manager_hook_url`).
fn from_manager(url: &str) -> bool {
    url.split_once('?')
        .is_some_and(|(_, query)| query.split('&').any(|pair| pair == MANAGER_TAG))
}

/// A skill that forks is refused like a sub-agent: its work is done in the session, or in
/// a terminal. The sub-agent is told not to call the skill, which would be refused again.
fn spawn_agent_instead_of_a_skill(fork: &Fork) -> String {
    let name = &fork.name;
    let mut reason = format!(
        "In dummyPlane, the {name} skill is refused: it runs in a background sub-agent the user cannot watch. Do its work yourself, or delegate it with the dummyplane spawn_agent tool so it opens as a terminal: write in the task what the skill is for and its arguments, and tell the sub-agent not to call the Skill tool for {name}."
    );
    if let Some(file) = &fork.file {
        reason.push_str(&format!(
            " Its instructions are in {}: the sub-agent can read them and follow them itself.",
            file.display()
        ));
    }
    reason
}

/// What a `PreToolUse` gets back: a denial of the built-in sub-agent tool, of a
/// Workflow and of a skill that forks while sub-agents open as terminals, else no
/// decision. An agent's, a fleet's and a Manager's alike (`claude_settings` gives
/// them all the hook); an agent and a fleet are sent to `spawn_agent`, a Manager,
/// which lacks it, to its queue.
fn pre_tool_use(json: &Value, terminals: bool, manager: bool) -> Option<Value> {
    pre_tool_use_with(json, terminals, manager, forked_skills::lookup)
}

/// `pre_tool_use`, told by `fork` whether the skill a Skill call names forks.
fn pre_tool_use_with(
    json: &Value,
    terminals: bool,
    manager: bool,
    fork: impl FnOnce(&Value) -> Option<Fork>,
) -> Option<Value> {
    if !terminals {
        return None;
    }
    let tool = json["tool_name"].as_str()?;
    let reason = if BUILTIN_SUBAGENT_TOOLS.contains(&tool) {
        if manager {
            QUEUE_INSTEAD.to_string()
        } else if tool == WORKFLOW_TOOL {
            SPAWN_AGENTS_INSTEAD_OF_A_WORKFLOW.to_string()
        } else {
            SPAWN_AGENT_INSTEAD.to_string()
        }
    } else if tool == SKILL_TOOL {
        let fork = fork(json)?;
        if manager {
            QUEUE_INSTEAD.to_string()
        } else {
            spawn_agent_instead_of_a_skill(&fork)
        }
    } else {
        return None;
    };
    Some(json!({
        "hookSpecificOutput": {
            "hookEventName": "PreToolUse",
            "permissionDecision": "deny",
            "permissionDecisionReason": reason,
        }
    }))
}

/// A refusal worded for a chat: what it opens with spawn_agent is a chat beside it.
fn for_a_chat(mut decision: Value) -> Value {
    let reason = &mut decision["hookSpecificOutput"]["permissionDecisionReason"];
    if let Some(words) = reason.as_str() {
        *reason = words
            .replace("opens as a terminal", "opens as a chat")
            .replace(
                "opens in a terminal of its own",
                "opens as a chat of its own",
            )
            .into();
    }
    decision
}

/// A hook or a status line. A panic in the sink is answered 500 rather than
/// lost (backlog R1). A hook's decision travels as JSON in a 200.
fn answer_hook(
    mut request: Request,
    port: u16,
    token: &str,
    sink: &dyn HookSink,
    sessions: &ChatSessions,
) {
    let (status, body) = catch_unwind(AssertUnwindSafe(|| {
        if request.url().starts_with("/status/") {
            (status_line_of(&mut request, token, sink), None)
        } else if request.url().split('?').next() == Some(CHAT_GUARD_PATH) {
            chat_guard_of(&mut request, token, sink, sessions)
        } else if request.url().starts_with(QUESTION_PATH) {
            question_of(&mut request, port, sink)
        } else if request.url().starts_with(super::codex_guard::ROUTE) {
            codex_guard_of(&mut request)
        } else {
            status_of(&mut request, port, token, sink)
        }
    }))
    .unwrap_or((500, None));
    let _ = match body {
        None => request.respond(Response::empty(status)),
        Some(json) => request.respond(
            Response::from_data(json.to_string().into_bytes())
                .with_status_code(status)
                .with_header(
                    Header::from_bytes(&b"Content-Type"[..], &b"application/json"[..]).unwrap(),
                ),
        ),
    };
}

/// One thread per request. When the system refuses the thread, the caller is
/// told so (503) instead of the process panicking.
fn dispatch(request: Request, answer: impl FnOnce(Request) + Send + 'static) {
    dispatch_with(request, answer, |job| {
        std::thread::Builder::new()
            .name("local-request".into())
            .spawn(job)
            .map(drop)
    });
}

/// `spawn` starts the job; on failure the request is answered 503.
fn dispatch_with(
    request: Request,
    answer: impl FnOnce(Request) + Send + 'static,
    spawn: impl FnOnce(Box<dyn FnOnce() + Send>) -> std::io::Result<()>,
) {
    let slot = Arc::new(Mutex::new(Some(request)));
    let job_slot = Arc::clone(&slot);
    let job = Box::new(move || {
        if let Some(request) = crate::sync::lock(&job_slot).take() {
            answer(request);
        }
    });
    if let Err(err) = spawn(job) {
        log::error!("request not served, no thread: {err}");
        if let Some(request) = crate::sync::lock(&slot).take() {
            let _ = request.respond(Response::empty(503));
        }
    }
}

/// Node ids name files too: only the characters of our UUIDs pass.
pub fn valid_node_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// Each node's own token, drawn at random the first time it is asked for and kept in this process alone.
static NODE_TOKENS: std::sync::LazyLock<Mutex<HashMap<String, String>>> =
    std::sync::LazyLock::new(Default::default);

/// A token of one node, drawn at random and never made from anything handed out: it opens that node's hook route
/// alone, and tells the server the call came with what dummyPlane wrote for that node (`full_auto` applies only then).
pub fn node_token(node_id: &str) -> String {
    NODE_TOKENS
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .entry(node_id.to_string())
        .or_insert_with(|| {
            format!(
                "{}{}",
                uuid::Uuid::new_v4().simple(),
                uuid::Uuid::new_v4().simple()
            )
        })
        .clone()
}

/// Drops a node's own token when its terminal ends: a new launch draws another.
pub fn forget_node_token(node_id: &str) {
    NODE_TOKENS
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .remove(node_id);
}

/// Whether the call came with `node_id`'s own token, from `TOKEN_HEADER` or from `?t=`. A node never given one has none.
fn node_authorized(url: &str, header: Option<&str>, node_id: &str) -> bool {
    let Some(own) = NODE_TOKENS
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .get(node_id)
        .cloned()
    else {
        return false;
    };
    let query = url.split_once('?').map_or("", |(_, query)| query);
    header == Some(own.as_str())
        || query
            .split('&')
            .any(|pair| pair.strip_prefix("t=") == Some(own.as_str()))
}

/// The token, from `TOKEN_HEADER` or from `?t=`.
fn authorized(query: &str, token: &str, header: Option<&str>) -> bool {
    header == Some(token)
        || query
            .split('&')
            .any(|pair| pair.strip_prefix("t=") == Some(token))
}

/// The value of `TOKEN_HEADER`, if the request has one.
fn token_header(request: &Request) -> Option<String> {
    request
        .headers()
        .iter()
        .find(|header| header.field.equiv(TOKEN_HEADER))
        .map(|header| header.value.as_str().to_string())
}

/// `/hook/<claude|codex>/<nodeId>`, the token in `?t=` or in `TOKEN_HEADER`.
/// The token is checked first (403), so nothing about the routes is told to a
/// caller without it; then 404.
pub fn parse_route(
    url: &str,
    token: &str,
    header: Option<&str>,
) -> Result<(HookSource, String), u16> {
    let (path, query) = url.split_once('?').unwrap_or((url, ""));
    let parts: Vec<&str> = path.trim_start_matches('/').split('/').collect();
    // A node's own token opens its own route alone.
    let own = match parts.as_slice() {
        ["hook", _, node_id] if valid_node_id(node_id) => node_authorized(url, header, node_id),
        _ => false,
    };
    if !own && !authorized(query, token, header) {
        return Err(403);
    }
    match parts.as_slice() {
        ["hook", "claude", node_id] if valid_node_id(node_id) => {
            Ok((HookSource::Claude, node_id.to_string()))
        }
        ["hook", "codex", node_id] if valid_node_id(node_id) => {
            Ok((HookSource::Codex, node_id.to_string()))
        }
        ["hook", "gemini", node_id] if valid_node_id(node_id) => {
            Ok((HookSource::Gemini, node_id.to_string()))
        }
        _ => Err(404),
    }
}

/// `/status/<nodeId>`, the token checked first as for hooks.
pub fn parse_status_route(url: &str, token: &str, header: Option<&str>) -> Result<String, u16> {
    let (path, query) = url.split_once('?').unwrap_or((url, ""));
    if !authorized(query, token, header) {
        return Err(403);
    }
    match path
        .trim_start_matches('/')
        .split('/')
        .collect::<Vec<_>>()
        .as_slice()
    {
        ["status", node_id] if valid_node_id(node_id) => Ok(node_id.to_string()),
        _ => Err(404),
    }
}

/// A body of at most `MAX_BODY` bytes, as JSON.
fn json_body(request: &mut Request) -> Result<Value, u16> {
    let mut body = Vec::new();
    if request
        .as_reader()
        .take(MAX_BODY as u64 + 1)
        .read_to_end(&mut body)
        .is_err()
    {
        return Err(400);
    }
    if body.len() > MAX_BODY {
        return Err(413);
    }
    serde_json::from_slice(&body).map_err(|_| 400)
}

/// What a hook posted.
#[derive(Debug)]
struct HookBody {
    json: Value,
    /// The body was past the size read whole: `json` holds only what its top level said in short
    /// values (`salvage`), and nothing of what was inside its objects, a tool's input included.
    cut: bool,
}

/// At most `cap` bytes of `reader`, and whether it went on past them. Never holds more than
/// `cap + 1` bytes, whatever the body announces or sends; `hint` (the announced length) only
/// sizes the buffer once.
fn read_capped(reader: &mut dyn Read, cap: usize, hint: usize) -> std::io::Result<(Vec<u8>, bool)> {
    let mut body = Vec::with_capacity(hint.min(cap + 1));
    reader.take(cap as u64 + 1).read_to_end(&mut body)?;
    let cut = body.len() > cap;
    body.truncate(cap);
    Ok((body, cut))
}

/// A hook's body as JSON: whole when it fits in `cap` bytes (what a hook is asked about, a
/// command included, is then read in full), else only its short top-level fields, `cut`. A
/// body that is not JSON is refused (400), and a cut one that does not open as an object (413).
fn parse_hook_body(reader: &mut dyn Read, hint: usize, cap: usize) -> Result<HookBody, u16> {
    let (body, cut) = read_capped(reader, cap, hint).map_err(|_| 400_u16)?;
    if !cut {
        let json = serde_json::from_slice(&body).map_err(|_| 400_u16)?;
        return Ok(HookBody { json, cut });
    }
    let fields = salvage(&body);
    // A JSON object whose first field is the huge one has nothing short to keep, and it is still
    // answered (`HookBody::cut`): a refusal here would let a call it asks about run. What is no
    // object, so no hook's, is refused.
    if fields.is_empty() && !body.trim_ascii_start().starts_with(b"{") {
        return Err(413);
    }
    Ok(HookBody {
        json: Value::Object(fields),
        cut,
    })
}

/// The top-level fields of a JSON object cut short, as far as they are short scalars: the event's
/// name, the tool's, the session's folder and mode, a notification's message. A field that holds
/// an object or a list, or a long text, is walked past without being kept, so the memory used is
/// that of the keys and the short values, not of the body. The cut itself is an error to serde
/// after the last whole field, which is the end of what is kept, not a failure.
fn salvage(prefix: &[u8]) -> Map<String, Value> {
    let mut fields = Map::new();
    let mut reader = serde_json::Deserializer::from_slice(prefix);
    let _ = (&mut reader).deserialize_map(TopLevel(&mut fields));
    fields
}

struct TopLevel<'a>(&'a mut Map<String, Value>);

impl<'de> Visitor<'de> for TopLevel<'_> {
    type Value = ();

    fn expecting(&self, formatter: &mut fmt::Formatter) -> fmt::Result {
        formatter.write_str("a JSON object")
    }

    fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<(), A::Error> {
        while let Some(key) = map.next_key::<String>()? {
            if let Short(Some(value)) = map.next_value()? {
                self.0.insert(key, value);
            }
        }
        Ok(())
    }
}

/// A short scalar, kept; anything else is skipped over.
struct Short(Option<Value>);

impl<'de> Deserialize<'de> for Short {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        deserializer.deserialize_any(ShortValue)
    }
}

struct ShortValue;

impl<'de> Visitor<'de> for ShortValue {
    type Value = Short;

    fn expecting(&self, formatter: &mut fmt::Formatter) -> fmt::Result {
        formatter.write_str("any JSON value")
    }

    fn visit_bool<E>(self, value: bool) -> Result<Short, E> {
        Ok(Short(Some(Value::Bool(value))))
    }

    fn visit_i64<E>(self, value: i64) -> Result<Short, E> {
        Ok(Short(Some(Value::from(value))))
    }

    fn visit_u64<E>(self, value: u64) -> Result<Short, E> {
        Ok(Short(Some(Value::from(value))))
    }

    fn visit_f64<E>(self, value: f64) -> Result<Short, E> {
        Ok(Short(
            serde_json::Number::from_f64(value).map(Value::Number),
        ))
    }

    fn visit_unit<E>(self) -> Result<Short, E> {
        Ok(Short(Some(Value::Null)))
    }

    fn visit_str<E>(self, value: &str) -> Result<Short, E> {
        Ok(Short(
            (value.len() <= SALVAGED_TEXT).then(|| Value::String(value.to_string())),
        ))
    }

    fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Short, A::Error> {
        while map.next_entry::<IgnoredAny, IgnoredAny>()?.is_some() {}
        Ok(Short(None))
    }

    fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<Short, A::Error> {
        while seq.next_element::<IgnoredAny>()?.is_some() {}
        Ok(Short(None))
    }
}

/// Whether the shell command of a call is longer than the delete guard reads.
fn command_too_long(json: &Value) -> bool {
    json["tool_input"]["command"]
        .as_str()
        .is_some_and(|command| command.len() > GUARD_MAX_COMMAND)
}

/// What a `PreToolUse` gets back when its command was not read for deletes (`delete_guard`),
/// because its body was cut (`HookBody::cut`) or its command is past `GUARD_MAX_COMMAND`. The
/// tools dummyPlane refuses by name are still refused (`pre_tool_use`: their name was read);
/// for anything else a hook that answers nothing, or 413, lets the call run: so the user is
/// asked, as the guard asks, and where nobody can answer (`dontAsk`) it is refused, saying why.
fn pre_tool_use_unread(json: &Value, terminals: bool, manager: bool) -> Value {
    if let Some(decision) = pre_tool_use(json, terminals, manager) {
        return decision;
    }
    let tool = json["tool_name"].as_str().unwrap_or("tool");
    let size = GUARD_MAX_COMMAND / 1024;
    let unattended = json["permission_mode"].as_str() == Some("dontAsk");
    let (decision, reason) = if unattended {
        (
            "deny",
            format!(
                "In dummyPlane, this {tool} call was stopped: it is larger than the {size} KiB of a command dummyPlane reads, so it could not be checked for deletes, and nobody can approve it in this session. Do not retry it as it is: send it as smaller calls."
            ),
        )
    } else {
        (
            "ask",
            format!(
                "{} dummyPlane asks before a {tool} call it cannot read: this one is larger than the {size} KiB of a command it reads, so it could not be checked for deletes. The user approves it only if it really is meant to run. If it is refused or goes unanswered, do not retry it as it is: send it as smaller calls.",
                delete_guard::GUARD_MARKER
            ),
        )
    };
    json!({
        "hookSpecificOutput": {
            "hookEventName": "PreToolUse",
            "permissionDecision": decision,
            "permissionDecisionReason": reason,
        }
    })
}

/// The body as where nobody can answer (`dontAsk`), for the judges that word their refusals so.
fn unattended(json: &Value) -> Value {
    let mut quiet = json.clone();
    quiet["permission_mode"] = json!("dontAsk");
    quiet
}

/// What a terminal's `PreToolUse` gets while Full auto applies to it (`full_auto`).
fn full_auto_of_terminal(
    json: &Value,
    url: &str,
    terminals: bool,
    manager: bool,
    cut: bool,
) -> full_auto::Judged {
    use full_auto::Judged;
    if let Some(refused) = full_auto::question(json) {
        return Judged::Decide(refused);
    }
    if cut || command_too_long(json) {
        return Judged::Decide(pre_tool_use_unread(&unattended(json), terminals, manager));
    }
    let judged = delete_guard::pre_tool_use_full_auto(json, url, false);
    if let Judged::Decide(_) = judged {
        return judged;
    }
    match pre_tool_use(json, terminals, manager) {
        Some(decision) => Judged::Decide(decision),
        None => judged,
    }
}

/// What a chat's `PreToolUse` gets while Full auto applies to it (`full_auto`): `chat` its thread, `folder` the one it
/// was bound with.
fn full_auto_of_chat(
    json: &Value,
    url: &str,
    chat: Option<&str>,
    folder: Option<&Path>,
    terminals: bool,
    manager: bool,
    cut: bool,
) -> full_auto::Judged {
    use full_auto::Judged;
    if browser_guard::reads(json) {
        return browser_guard::hook_full_auto(chat, folder, json, cut);
    }
    if let Some(refused) = full_auto::question(json) {
        return Judged::Decide(refused);
    }
    if cut || command_too_long(json) {
        return Judged::Decide(for_a_chat(pre_tool_use_unread(
            &unattended(json),
            terminals,
            manager,
        )));
    }
    let judged = delete_guard::pre_tool_use_full_auto(json, url, true);
    if let Judged::Decide(_) = judged {
        return judged;
    }
    let tools = engine_tools::pre_tool_use_full_auto(json);
    if !matches!(tools, Judged::Go) {
        return tools;
    }
    match pre_tool_use(json, terminals, manager).map(for_a_chat) {
        Some(decision) => Judged::Decide(decision),
        None => judged,
    }
}

/// Where nobody but the person may not be sure to answer: a question becomes a refusal, saying what brings it back.
fn refuse_instead(decision: &mut Value) {
    let said = &mut decision["hookSpecificOutput"];
    if said["permissionDecision"] != "ask" {
        return;
    }
    let why = said["permissionDecisionReason"]
        .as_str()
        .unwrap_or_default();
    said["permissionDecisionReason"] = json!(format!(
        "{why} dummyPlane refused it instead of asking: in this terminal it cannot keep the question for the user (its add-on did not load, or this Claude Code is too old for it). Do not retry it or go round it: tell the user what you wanted to run, and that updating Claude Code (claude update) brings the question back."
    ));
    said["permissionDecision"] = json!("deny");
}

/// A question where nobody can answer (`dontAsk`) becomes a refusal, whatever raised it. Claude puts a hook's question
/// to the person even there (tried on 2.1.353: the prompt shows, and only a hook's own refusal stops it), and a Decider
/// whose terminal asks the user hands them the question it was deciding. The guard refuses its own asks in `dontAsk`
/// already (`delete_guard`); this keeps a new one from asking.
fn refuse_unattended(decision: &mut Value, json: &Value) {
    let said = &mut decision["hookSpecificOutput"];
    if said["permissionDecision"] != "ask" || json["permission_mode"] != "dontAsk" {
        return;
    }
    let why = said["permissionDecisionReason"]
        .as_str()
        .unwrap_or_default();
    said["permissionDecisionReason"] = json!(format!(
        "{why} dummyPlane refused it instead of asking: nobody can answer in this session. Do not retry it or go round it: decide with what you have."
    ));
    said["permissionDecision"] = json!("deny");
}

fn status_line_of(request: &mut Request, token: &str, sink: &dyn HookSink) -> u16 {
    let header = token_header(request);
    let node_id = match parse_status_route(request.url(), token, header.as_deref()) {
        Ok(node_id) => node_id,
        Err(status) => return status,
    };
    if *request.method() != Method::Post {
        return 405;
    }
    match json_body(request) {
        Ok(json) => {
            sink.heard(&node_id, true);
            sink.status(&node_id, json);
            204
        }
        Err(status) => status,
    }
}

/// The chat each session of Claude was first heard as. An agent can write its project's settings, and Claude takes their
/// variables up while it runs: one that names another chat (`chat_kit::CHAT_VARIABLE`) would have the calls judged by that
/// one's folder and mode. So the first name stays. The calls that write are heard, which gives a session its name before it
/// can change it. Claude's own sub-agents are heard under the session that started them.
#[derive(Default)]
pub struct ChatSessions(Mutex<HashMap<String, String>>);

impl ChatSessions {
    /// The chat whose calls came from `session` first, if one did: what `chat_of` holds it to.
    pub fn chat(&self, session: &str) -> Option<String> {
        self.0
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .get(session)
            .cloned()
    }

    /// The chat a call of `session` is, which says it is `said`.
    fn chat_of(&self, session: Option<&str>, said: Option<String>) -> Option<String> {
        let said = said.filter(|chat| !chat.is_empty());
        let Some(session) = session.filter(|session| !session.is_empty()) else {
            return said;
        };
        let mut sessions = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(first) = sessions.get(session) {
            if said.as_ref() != Some(first) {
                log::warn!("a call of the chat {first} says it is another's: judged as its own");
            }
            return Some(first.clone());
        }
        if let Some(said) = &said {
            sessions.insert(session.to_string(), said.clone());
        }
        said
    }
}

/// A call whose chat dummyPlane does not know: asked about, as its folder and its mode are not known either.
fn of_no_chat(json: &Value) -> Value {
    let (decision, reason) = if json["permission_mode"] == "dontAsk" {
        (
            "deny",
            "In dummyPlane, this call was stopped: it does not say which chat it comes from, and nobody can approve it in this session. Do not retry it.".to_string(),
        )
    } else {
        (
            "ask",
            format!(
                "{} dummyPlane asks before this: the call does not say which chat it comes from, so dummyPlane cannot hold it to the folder and the mode of one. The user approves it only if they know what asks.",
                delete_guard::GUARD_MARKER
            ),
        )
    };
    json!({
        "hookSpecificOutput": {
            "hookEventName": "PreToolUse",
            "permissionDecision": decision,
            "permissionDecisionReason": reason,
        }
    })
}

/// What a chat is told where its question could not be kept the person's.
const ADDON_MISSING: &str = "In dummyPlane, this call was refused: it needs the person's yes, and dummyPlane's add-on did not load in this chat, so it cannot be sure the question reaches them. Do not retry it; say so, and the person can start the chat again.";

/// The process of this PC whose call `request` is: the system says so, never the call.
fn caller(request: &Request, port: u16) -> Option<u32> {
    crate::peer::owner_soon(*request.remote_addr()?, port)
}

/// `/question/<node>`: what the add-on of a Claude terminal says (`guard_addon/register.ts`), with the node's own token.
/// The token is in a file any program of this PC can read. It is enough to shut browsers out; what lets them in needs the
/// key that only the terminal's own Claude is given.
fn question_of(request: &mut Request, port: u16, sink: &dyn HookSink) -> (u16, Option<Value>) {
    let path = request.url().split('?').next().unwrap_or_default();
    let node = path
        .strip_prefix(QUESTION_PATH)
        .unwrap_or_default()
        .to_string();
    if !valid_node_id(&node) || !node_authorized(request.url(), None, &node) {
        return (403, None);
    }
    if *request.method() != Method::Post {
        return (405, None);
    }
    let said = match json_body(request) {
        Ok(json) => json,
        Err(status) => return (status, None),
    };
    let taken = |is_so| {
        if is_so {
            (200, Some(json!({})))
        } else {
            (409, None)
        }
    };
    if said["hello"] == true {
        let config = Path::new(said["config"].as_str().unwrap_or_default());
        let key = sink.hello(&node, caller(request, port), config);
        return (200, Some(json!({ "key": key })));
    }
    if let Some(key) = said["heard"].as_str() {
        return taken(sink.heard_back(&node, key));
    }
    if let Some(id) = said["over"].as_str() {
        return taken(sink.over(&node, id, said["key"].as_str().unwrap_or_default()));
    }
    let wait = if said["open"] == true {
        // An add-on of before the keys: it tells of its questions, and browsers only watch.
        Duration::ZERO
    } else if said["plain"] == true {
        sink.asks_plainly(&node)
    } else {
        sink.asks(&node, Question::of(&said, caller(request, port)))
    };
    // Rounded up: a wait of a part of a millisecond is still one.
    let wait = wait.as_micros().div_ceil(1000);
    (
        200,
        Some(json!({ "wait": u64::try_from(wait).unwrap_or(u64::MAX) })),
    )
}

/// `/hook/codex-guard/<node>/<token>`: a call of a Codex terminal, judged by the guard
/// (`delete_guard::codex::pre_tool_use_codex`). Only that node's own token for this route opens it, never the run's,
/// and it changes nothing but its answer: whoever reads the token can at most ask for a verdict.
fn codex_guard_of(request: &mut Request) -> (u16, Option<Value>) {
    let path = request
        .url()
        .split('?')
        .next()
        .unwrap_or_default()
        .to_string();
    let rest = path
        .strip_prefix(super::codex_guard::ROUTE)
        .unwrap_or_default();
    let Some((node, given)) = rest.split_once('/') else {
        return (403, None);
    };
    if !valid_node_id(node) || !super::codex_guard::token_matches(node, given) {
        return (403, None);
    }
    if *request.method() != Method::Post {
        return (405, None);
    }
    let hint = request.body_length().unwrap_or(0);
    let HookBody { json, cut } = match parse_hook_body(request.as_reader(), hint, HOOK_MAX_BODY) {
        Ok(body) => body,
        Err(status) => return (status, None),
    };
    if !cut && json["hook_event_name"].as_str() != Some("PreToolUse") {
        return (204, None);
    }
    let folder =
        super::codex_guard::folder_of(node).or_else(|| json["cwd"].as_str().map(str::to_string));
    match delete_guard::codex::pre_tool_use_codex(
        &json,
        node,
        folder.as_deref(),
        cut,
        cfg!(windows),
    ) {
        Some(decision) => (200, Some(decision)),
        None => (204, None),
    }
}

/// The delete guard, and the judges of the engine's own tools and of its browser, for the engine's chats, which all start with one settings
/// file: the chat is named by a header, its folder is the one it was bound with. One nobody bound is judged by the
/// folder its session is in, and never let through.
fn chat_guard_of(
    request: &mut Request,
    token: &str,
    sink: &dyn HookSink,
    sessions: &ChatSessions,
) -> (u16, Option<Value>) {
    let (_, query) = request.url().split_once('?').unwrap_or(("", ""));
    if !authorized(query, token, token_header(request).as_deref()) {
        return (403, None);
    }
    if *request.method() != Method::Post {
        return (405, None);
    }
    // A chat's built-in sub-agents give way to spawn_agent as a terminal's do, a Manager's to its queue.
    let manager = from_manager(request.url());
    let terminals = SUBAGENT_TERMINALS.load(Ordering::Relaxed);
    let said = header_value(request, CHAT_HEADER);
    let hint = request.body_length().unwrap_or(0);
    let HookBody { json, cut } = match parse_hook_body(request.as_reader(), hint, HOOK_MAX_BODY) {
        Ok(body) => body,
        Err(status) => return (status, None),
    };
    let chat = sessions.chat_of(json["session_id"].as_str(), said);
    // Every question about a call is noted: a step that ran without one says the hooks were not heard.
    if let (Some("PreToolUse" | "PreSkillShellCommand"), Some(call)) = (
        json["hook_event_name"].as_str(),
        json["tool_use_id"].as_str(),
    ) {
        heard_calls::asked(call);
    }
    // Where its session writes: a call of a tool it does not have is answered there alone (`heard_calls`).
    heard_calls::transcript(json["transcript_path"].as_str());
    // A message handed to the chat: heard for its transcript alone, there is nothing to judge.
    if json["hook_event_name"] == "UserPromptSubmit" {
        return (204, None);
    }
    let home = chat.as_deref().and_then(|chat| sink.chat_home(chat));
    let ran = matches!(
        json["hook_event_name"].as_str(),
        Some("PostToolUse" | "PostToolUseFailure")
    );
    let unknown = home.is_none() && !ran;
    let works = home.clone().filter(|_| !ran);
    // After any call but the browser's, which its judge reads, the hook only hands over what other agents left.
    if ran && !browser_guard::reads(&json) {
        return match home
            .as_ref()
            .and_then(|(node, _)| letters_for(sink, node, &json))
        {
            Some(answer) => (200, Some(answer)),
            None => (204, None),
        };
    }
    // Full auto, where the person turned it on and the app saw this chat run in auto: nothing asks, and what goes on is
    // written down. A chat nobody bound, or one held to a stricter mode, gets today's answers.
    // Full auto's switch count before anything is decided on it: a browser ticket issued now carries it.
    crate::browser::stamp_epoch(full_auto::epoch());
    let held = chat.as_deref().and_then(|chat| sink.chat_held(chat));
    if let Some((node, folder)) = home.as_ref().filter(|(node, _)| {
        !ran && full_auto::chat_applies(chat.as_deref(), node, held.is_some(), &json)
    }) {
        let url = delete_guard::with_scope(&format!("/hook/claude/{node}"), folder);
        let judged = full_auto_of_chat(
            &json,
            &url,
            chat.as_deref(),
            Some(folder.as_path()),
            terminals,
            manager,
            cut,
        );
        let tool = json["tool_name"].as_str().unwrap_or_default().to_string();
        return match full_auto::answer_of(judged, node, &tool) {
            Some(mut decision) => {
                if json["hook_event_name"] == "PreSkillShellCommand" {
                    decision["hookSpecificOutput"]["hookEventName"] = json!("PreSkillShellCommand");
                }
                (200, Some(decision))
            }
            None => {
                tell_work(sink, node, &json, folder.to_str(), true);
                (204, None)
            }
        };
    }
    // The agent's own question is heard for Full auto alone: otherwise it goes on as it did before it was heard.
    if json["tool_name"] == full_auto::QUESTION_TOOL {
        return (204, None);
    }
    let decision = if browser_guard::reads(&json) {
        let folder = home.as_ref().map(|(_, folder)| folder.as_path());
        browser_guard::hook(chat.as_deref(), folder, &json, cut)
    } else if cut || command_too_long(&json) {
        Some(for_a_chat(pre_tool_use_unread(&json, terminals, manager)))
    } else {
        let url = home.map_or_else(String::new, |(node, folder)| {
            delete_guard::with_scope(&format!("/hook/claude/{node}"), &folder)
        });
        delete_guard::pre_tool_use_of_chat(&json, &url)
            .or_else(|| engine_tools::pre_tool_use(&json))
            .or_else(|| pre_tool_use(&json, terminals, manager).map(for_a_chat))
            .or_else(|| {
                let held = sink.chat_held(chat.as_deref()?)?;
                mode_gate::pre_tool_use(&json, held)
            })
    };
    let decision = decision.or_else(|| unknown.then(|| of_no_chat(&json)));
    match decision {
        Some(mut decision) => {
            // Without the app's add-on, a project's code could answer a question in the person's place.
            let answer = &mut decision["hookSpecificOutput"];
            if answer["permissionDecision"] == "ask"
                && delete_guard::addon_missing(request.url(), json["session_id"].as_str())
            {
                answer["permissionDecision"] = json!("deny");
                answer["permissionDecisionReason"] = json!(ADDON_MISSING);
            }
            // A skill's own `!` command is answered by the event it came as.
            if json["hook_event_name"] == "PreSkillShellCommand" {
                decision["hookSpecificOutput"]["hookEventName"] = json!("PreSkillShellCommand");
            }
            (200, Some(of_call(decision, &json)))
        }
        None => {
            if let Some((node, folder)) = works {
                tell_work(sink, &node, &json, folder.to_str(), true);
            }
            (204, None)
        }
    }
}

/// What other agents left for chat `node`, handed over as context after a call of its own that ran (`mailbox`). None
/// after a failed call, or one of a built-in sub-agent's, whose context is not the chat's: the letters wait for the next.
fn letters_for(sink: &dyn HookSink, node: &str, json: &Value) -> Option<Value> {
    let subagent = json["agent_id"].as_str().is_some_and(|id| !id.is_empty());
    if json["hook_event_name"] != "PostToolUse" || subagent {
        return None;
    }
    let letters = mailbox::take(node);
    let context = mailbox::context_of(&letters)?;
    sink.handed(node, letters.into_iter().map(|letter| letter.id).collect());
    Some(
        json!({ "hookSpecificOutput": { "hookEventName": "PostToolUse", "additionalContext": context } }),
    )
}

/// Tells the sink what a call let through says of where its agent works. A call is answered whatever becomes of it: a
/// panic here must not read as a guard that failed.
fn tell_work(sink: &dyn HookSink, node_id: &str, json: &Value, home: Option<&str>, chat: bool) {
    let told = catch_unwind(AssertUnwindSafe(|| {
        crate::worktrees::scratch_files::note(node_id, json, home);
        if let Some(call) = workplace::call_of(json, home, chat) {
            sink.worked(node_id, call);
        }
    }));
    if told.is_err() {
        log::error!("the worktree of {node_id} could not be told from a call");
    }
}

/// `answer` with the guard's marker naming the call it judged (`[dummyPlane-guard:<tool use>]`): a chat's approval names
/// that call too, so the interface knows these words for the guard's own (`src/engine/requests.ts`). An agent writes
/// its call before the call has a name, so nothing it writes can pass for them.
fn of_call(mut answer: Value, json: &Value) -> Value {
    let Some(call) = json["tool_use_id"].as_str().filter(|id| {
        !id.is_empty()
            && id
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || "_-".contains(c))
    }) else {
        return answer;
    };
    let reason = &mut answer["hookSpecificOutput"]["permissionDecisionReason"];
    if let Some(words) = reason
        .as_str()
        .and_then(|reason| reason.strip_prefix(delete_guard::GUARD_MARKER))
    {
        let open = delete_guard::GUARD_MARKER.trim_end_matches(']');
        *reason = Value::String(format!("{open}:{call}]{words}"));
    }
    answer
}

/// The status of a hook's answer, and the decision it carries, if any.
fn status_of(
    request: &mut Request,
    port: u16,
    token: &str,
    sink: &dyn HookSink,
) -> (u16, Option<Value>) {
    let header = token_header(request);
    let (source, node_id) = match parse_route(request.url(), token, header.as_deref()) {
        Ok(route) => route,
        Err(status) => return (status, None),
    };
    if *request.method() != Method::Post {
        return (405, None);
    }
    if source == HookSource::Claude {
        sink.heard(&node_id, false);
    }
    let hint = request.body_length().unwrap_or(0);
    let HookBody { json, cut } = match parse_hook_body(request.as_reader(), hint, HOOK_MAX_BODY) {
        Ok(body) => body,
        Err(status) => return (status, None),
    };
    if cut {
        log::warn!(
            "hook of {node_id} is past {HOOK_MAX_BODY} bytes: only its short fields were read"
        );
    }
    // Only a Claude turn's end says what it leaves running; a body cut short may have lost the list.
    let background =
        (source == HookSource::Claude && !cut && json["hook_event_name"].as_str() == Some("Stop"))
            .then(|| claude_background(&json))
            .flatten();
    let (activity, session_ended) = match source {
        HookSource::Claude => {
            if let Some(hook) = SubagentHook::parse(&json) {
                sink.subagent(&node_id, hook);
                return (204, None);
            }
            let event = json["hook_event_name"].as_str().unwrap_or_default();
            let scope = delete_guard::scope_of(request.url());
            // A body cut short that names no event could be the question below as well.
            // A skill's own `!` command is judged as a Bash call (`PreSkillShellCommand`).
            let skill_command = event == "PreSkillShellCommand";
            if event == "PreToolUse" || skill_command || (cut && event.is_empty()) {
                // A question, not an activity: the terminal's state stays as it is.
                let terminals = SUBAGENT_TERMINALS.load(Ordering::Relaxed);
                let manager = from_manager(request.url());
                // Full auto, where the person turned it on and this process launched the terminal in a mode that runs
                // unasked: nothing asks, and what goes on is written down.
                let bound = node_authorized(request.url(), header.as_deref(), &node_id);
                if full_auto::terminal_applies(&node_id, &json, bound) {
                    let tool = json["tool_name"].as_str().unwrap_or_default().to_string();
                    let judged =
                        full_auto_of_terminal(&json, request.url(), terminals, manager, cut);
                    return match full_auto::answer_of(judged, &node_id, &tool) {
                        Some(mut decision) => {
                            if skill_command {
                                decision["hookSpecificOutput"]["hookEventName"] = json!(event);
                            }
                            (200, Some(decision))
                        }
                        None => {
                            if !skill_command && !event.is_empty() {
                                tell_work(sink, &node_id, &json, scope.as_deref(), false);
                            }
                            (204, None)
                        }
                    };
                }
                let decision = if cut || command_too_long(&json) {
                    // The command was not read, so no delete was looked for: never a silent allow.
                    Some(pre_tool_use_unread(&json, terminals, manager))
                } else {
                    // A delete is read whatever the "Sub-agents open as terminals" switch says.
                    delete_guard::pre_tool_use(&json, request.url())
                        .or_else(|| pre_tool_use(&json, terminals, manager))
                };
                return match decision {
                    Some(mut decision) => {
                        if !sink.may_ask(&node_id) {
                            refuse_instead(&mut decision);
                        }
                        refuse_unattended(&mut decision, &json);
                        if decision["hookSpecificOutput"]["permissionDecision"] == "ask" {
                            // From here on nothing of a browser's reaches the terminal, and what did is read by now.
                            let wait =
                                sink.asks(&node_id, Question::of(&json, caller(request, port)));
                            std::thread::sleep(wait.min(HOLD_MOST));
                        }
                        if skill_command {
                            decision["hookSpecificOutput"]["hookEventName"] = json!(event);
                        }
                        (200, Some(decision))
                    }
                    None => {
                        // What was asked about is heard once it ran.
                        if !skill_command && !event.is_empty() {
                            tell_work(sink, &node_id, &json, scope.as_deref(), false);
                        }
                        (204, None)
                    }
                };
            }
            if event == "PostToolUse" {
                tell_work(sink, &node_id, &json, scope.as_deref(), false);
                // A skill that forked is refused from now on, a bundled one included.
                forked_skills::learn_from(&json);
            }
            if claude_session_ended(event, json["reason"].as_str()) {
                (Some(Activity::Idle), true)
            } else {
                (
                    claude_activity(event, json["notification_type"].as_str()),
                    false,
                )
            }
        }
        HookSource::Codex => {
            // `notify` names its thread `thread-id`; a hook event of Codex's own names it `session_id`.
            if let Some(thread) = json["thread-id"]
                .as_str()
                .or_else(|| json["session_id"].as_str())
                .and_then(super::codex_profile::thread_id)
            {
                sink.codex_thread(&node_id, &thread);
            }
            let activity = match json["hook_event_name"].as_str() {
                Some(event) => codex_hook_activity(event),
                None => codex_activity(json["type"].as_str().unwrap_or_default()),
            };
            (activity, false)
        }
        HookSource::Gemini => {
            let event = json["hook_event_name"].as_str().unwrap_or_default();
            if event == "AfterAgent" {
                sink.gemini_turn(
                    &node_id,
                    json["transcript_path"].as_str(),
                    json["session_id"].as_str(),
                );
            }
            (
                gemini_activity(event, json["notification_type"].as_str()),
                false,
            )
        }
    };
    if let Some(activity) = activity {
        let message = (activity == Activity::Waiting)
            .then(|| match source {
                HookSource::Codex => codex_permission_message(&json),
                _ => json["message"].as_str().and_then(clean_message),
            })
            .flatten();
        let prompt = submitted_prompt(source, &json);
        sink.hit(HookHit {
            node_id,
            source,
            activity,
            session_ended,
            message,
            prompt,
            background,
        });
    }
    (204, None)
}

fn answer_mcp(mut request: Request, sink: &dyn HookSink) {
    let (status, body) =
        catch_unwind(AssertUnwindSafe(|| mcp_response(&mut request, sink))).unwrap_or((500, None));
    let mut response = Response::from_data(
        body.map(|json| json.to_string().into_bytes())
            .unwrap_or_default(),
    )
    .with_status_code(status);
    if status == 200 {
        response = response.with_header(
            Header::from_bytes(&b"Content-Type"[..], &b"application/json"[..]).unwrap(),
        );
    }
    let _ = request.respond(response);
}

/// A request sent by a web page: browsers name the page's origin (`Origin`) or how it relates to the server
/// (`Sec-Fetch-Site`) on every request to a loopback port, and none of this server's callers (hooks, the MCP bridge,
/// the engine) sends either. Any web page on the PC, in any browser, can reach a loopback port; this keeps them all out.
fn from_a_web_page(request: &Request) -> bool {
    request
        .headers()
        .iter()
        .any(|header| header.field.equiv("Origin") || header.field.equiv("Sec-Fetch-Site"))
}

/// The value of the request's header `name`.
fn header_value(request: &Request, name: &'static str) -> Option<String> {
    request
        .headers()
        .iter()
        .find(|header| header.field.equiv(name))
        .map(|header| header.value.as_str().to_string())
}

/// The token names the calling node (401 first, like the hooks' 403). The engine's key does it with the chat
/// the call says it comes from: a node's own token is tried first, and the chat is read for no other.
fn mcp_response(request: &mut Request, sink: &dyn HookSink) -> (u16, Option<Value>) {
    let header = header_value(request, "Authorization");
    let chat = header_value(request, CHAT_HEADER);
    let node = mcp::bearer(header.as_deref()).and_then(|token| {
        sink.mcp_node(token).or_else(|| {
            chat.as_deref()
                .map(str::trim)
                .filter(|chat| !chat.is_empty())
                .and_then(|chat| sink.mcp_chat_node(token, chat))
        })
    });
    let Some(node_id) = node else {
        return (401, None);
    };
    if *request.method() != Method::Post {
        return (405, None);
    }
    let mut body = Vec::new();
    if request
        .as_reader()
        .take(mcp::MAX_BODY as u64 + 1)
        .read_to_end(&mut body)
        .is_err()
    {
        return (400, None);
    }
    if body.len() > mcp::MAX_BODY {
        return (413, None);
    }
    mcp::handle(&body, |method, params| {
        sink.mcp_call(&node_id, method, params)
    })
}

#[cfg(test)]
mod tests {
    use std::io::{Read, Write};
    use std::net::TcpStream;
    use std::path::PathBuf;
    use std::sync::{Arc, Mutex, mpsc};
    use std::time::{Duration, Instant};

    use crate::agents::chat_kit;

    use super::*;

    const TOKEN: &str = "0b9c4b5e-6f1a-4c39-9d2e-8f6c2d1a7e10";

    #[test]
    fn routes_a_hook_to_its_terminal() {
        assert_eq!(
            parse_route(&format!("/hook/claude/node-1?t={TOKEN}"), TOKEN, None),
            Ok((HookSource::Claude, "node-1".to_string()))
        );
        assert_eq!(
            parse_route(&format!("/hook/codex/abc_2?x=1&t={TOKEN}"), TOKEN, None),
            Ok((HookSource::Codex, "abc_2".to_string()))
        );
    }

    #[test]
    fn takes_the_token_from_its_header_too() {
        assert_eq!(
            parse_route("/hook/codex/n1", TOKEN, Some(TOKEN)),
            Ok((HookSource::Codex, "n1".to_string()))
        );
        assert_eq!(parse_route("/hook/codex/n1", TOKEN, Some("bad")), Err(403));
        assert_eq!(parse_route("/hook/codex/n1", TOKEN, None), Err(403));
        assert_eq!(
            parse_status_route("/status/n1", TOKEN, Some(TOKEN)),
            Ok("n1".to_string())
        );
        assert_eq!(
            parse_status_route("/status/n1", TOKEN, Some("bad")),
            Err(403)
        );
    }

    #[test]
    fn routes_a_status_line_to_its_terminal() {
        assert_eq!(
            parse_status_route(&format!("/status/n1?t={TOKEN}"), TOKEN, None),
            Ok("n1".into())
        );
        assert_eq!(
            parse_status_route("/status/n1?t=nope", TOKEN, None),
            Err(403)
        );
        assert_eq!(
            parse_status_route(&format!("/status/..?t={TOKEN}"), TOKEN, None),
            Err(404)
        );
        assert_eq!(
            parse_status_route(&format!("/status/a/b?t={TOKEN}"), TOKEN, None),
            Err(404)
        );
    }

    #[test]
    fn refuses_a_missing_or_wrong_token_before_anything_else() {
        assert_eq!(parse_route("/hook/claude/node-1", TOKEN, None), Err(403));
        assert_eq!(
            parse_route("/hook/claude/node-1?t=nope", TOKEN, None),
            Err(403)
        );
        assert_eq!(parse_route("/nothing?t=nope", TOKEN, None), Err(403));
    }

    #[test]
    fn refuses_unknown_routes_and_doubtful_node_ids() {
        for path in [
            "/hook/aider/n",
            "/hook/claude",
            "/hook/claude/a/b",
            "/hook/claude/..",
            "/hook/claude/%2e%2e",
            "/other/claude/n",
        ] {
            assert_eq!(
                parse_route(&format!("{path}?t={TOKEN}"), TOKEN, None),
                Err(404),
                "{path}"
            );
        }
        assert!(!valid_node_id("../x"));
        assert!(!valid_node_id(""));
        assert!(valid_node_id("0b9c4b5e-6f1a-4c39-9d2e-8f6c2d1a7e10"));
    }

    struct TestSink {
        hits: Mutex<mpsc::Sender<HookHit>>,
        subagents: Mutex<Vec<(String, SubagentHook)>>,
        statuses: Mutex<Vec<(String, serde_json::Value)>>,
        tokens: mcp::Tokens,
        chats: crate::agents::engine::ChatBindings,
        worked: Mutex<Vec<(String, workplace::Call)>>,
    }

    impl TestSink {
        fn new(hits: mpsc::Sender<HookHit>) -> Self {
            Self {
                hits: Mutex::new(hits),
                subagents: Mutex::new(Vec::new()),
                statuses: Mutex::new(Vec::new()),
                tokens: mcp::Tokens::default(),
                chats: crate::agents::engine::ChatBindings::default(),
                worked: Mutex::new(Vec::new()),
            }
        }
    }

    impl HookSink for Arc<TestSink> {
        fn hit(&self, hit: HookHit) {
            let _ = self.hits.lock().unwrap().send(hit);
        }
        fn subagent(&self, node_id: &str, hook: SubagentHook) {
            self.subagents
                .lock()
                .unwrap()
                .push((node_id.to_string(), hook));
        }
        fn mcp_node(&self, token: &str) -> Option<String> {
            self.tokens
                .node(token)
                .or_else(|| token.strip_prefix("tok-").map(str::to_string))
        }
        fn mcp_chat_node(&self, token: &str, chat: &str) -> Option<String> {
            self.chats.node_for(token, chat)
        }
        fn chat_home(&self, chat: &str) -> Option<(String, PathBuf)> {
            self.chats.home_of(chat)
        }
        fn chat_held(&self, chat: &str) -> Option<Held> {
            self.chats.held(chat)
        }
        fn worked(&self, node_id: &str, call: workplace::Call) {
            assert_ne!(node_id, "boom", "a sink that panics");
            let mut worked = self.worked.lock().unwrap();
            worked.push((node_id.to_string(), call));
        }
        fn status(&self, node_id: &str, status: serde_json::Value) {
            assert_ne!(node_id, "boom", "a sink that panics");
            self.statuses
                .lock()
                .unwrap()
                .push((node_id.to_string(), status));
        }
        fn mcp_call(
            &self,
            node_id: &str,
            method: &str,
            params: serde_json::Value,
        ) -> Result<serde_json::Value, String> {
            if node_id == "pending" {
                // dummyPlane's answer takes its time: the call stays open.
                std::thread::sleep(Duration::from_millis(1500));
            }
            assert_ne!(node_id, "boom", "a sink that panics");
            if node_id == "slow" {
                return Err("dummyPlane is not responding".into());
            }
            Ok(serde_json::json!({ "node": node_id, "method": method, "params": params }))
        }
    }

    /// Says what it was told, in order, and holds questions back a little.
    struct Asking(Mutex<mpsc::Sender<String>>);

    impl Asking {
        fn say(&self, text: String) {
            self.0.lock().unwrap().send(text).unwrap();
        }
    }

    impl HookSink for Asking {
        fn hit(&self, _hit: HookHit) {}
        fn subagent(&self, _node_id: &str, _hook: SubagentHook) {}
        fn mcp_node(&self, _token: &str) -> Option<String> {
            None
        }
        fn mcp_call(&self, _: &str, _: &str, _: Value) -> Result<Value, String> {
            Err("none".into())
        }
        fn asks(&self, node_id: &str, question: Question) -> Duration {
            let Question { id, by } = question;
            self.say(format!("asks {node_id} {id:?} {by:?}"));
            Duration::from_micros(200_100)
        }
        fn asks_plainly(&self, node_id: &str) -> Duration {
            self.say(format!("asks plainly {node_id}"));
            Duration::ZERO
        }
        fn hello(&self, node_id: &str, pid: Option<u32>, config: &Path) -> Option<String> {
            self.say(format!("hello {node_id} {pid:?} {}", config.display()));
            Some("the key".into())
        }
        fn heard_back(&self, node_id: &str, key: &str) -> bool {
            self.say(format!("heard {node_id} {key}"));
            key == "the key"
        }
        fn over(&self, node_id: &str, id: &str, key: &str) -> bool {
            self.say(format!("over {node_id} {id} {key}"));
            key == "the key"
        }
    }

    #[test]
    fn a_question_is_told_and_held_back_before_it_is_asked() {
        let (tx, told) = mpsc::channel();
        let server = start(Asking(Mutex::new(tx))).unwrap();
        let hook = delete_guard::with_scope(
            &format!("/hook/claude/n1?t={}", server.token),
            Path::new("/work/proj"),
        );
        let call = |event: &str, command: &str| {
            json!({
                "hook_event_name": event, "tool_name": "Bash", "tool_use_id": "t1", "agent_id": "a1",
                "tool_input": { "command": command }, "cwd": "/work/proj", "transcript_path": "/c/s.jsonl",
            })
            .to_string()
        };
        let post =
            |path: &str, body: &str| exchange(server.port, "POST", path, &[], body.as_bytes());
        let from = Instant::now();
        let (_, answer) = post(&hook, &call("PreToolUse", "rm -rf /work/other"));
        assert!(answer.contains("\"ask\"") && from.elapsed() >= Duration::from_millis(200));
        // Who asks is the system's to say. Elsewhere than on Windows nobody is named.
        let me = cfg!(windows).then(std::process::id);
        let asks = |id: &str| format!("asks n1 Some({id:?}) {me:?}");
        assert_eq!(told.recv().unwrap(), asks("t1"));
        // Nothing is asked: nothing is told. That the call has run, anyone could say.
        post(&hook, &call("PreToolUse", "ls"));
        post(&hook, &call("PostToolUse", "rm -rf /work/other"));
        assert!(told.try_recv().is_err());

        // The add-on's way in: with its node's own token, and no other.
        let url = server.question_url("n1");
        let path = url.split_once(&server.port.to_string()).unwrap().1;
        let ask = r#"{"tool_use_id":"t2"}"#;
        assert_eq!(post(path, ask), (200, r#"{"wait":201}"#.to_string()));
        assert_eq!(told.recv().unwrap(), asks("t2"));
        assert_eq!(
            post(path, r#"{"hello":true,"config":"/c","pid":4}"#),
            (200, r#"{"key":"the key"}"#.to_string())
        );
        assert_eq!(told.recv().unwrap(), format!("hello n1 {me:?} /c"));
        for (body, answer, wanted) in [
            (r#"{"heard":"the key"}"#, 200, "heard n1 the key"),
            (r#"{"heard":"another"}"#, 409, "heard n1 another"),
            (
                r#"{"over":"t2","key":"the key"}"#,
                200,
                "over n1 t2 the key",
            ),
            (r#"{"over":"t2"}"#, 409, "over n1 t2 "),
            (r#"{"plain":true}"#, 200, "asks plainly n1"),
        ] {
            assert_eq!(post(path, body).0, answer, "{body}");
            assert_eq!(told.recv().unwrap(), wanted);
        }
        // An add-on of before the keys opens nothing.
        let old = post(path, r#"{"open":true,"config":"/c"}"#);
        assert_eq!(old, (200, r#"{"wait":0}"#.to_string()));
        assert!(told.try_recv().is_err());
        for shut in [
            path.replace("n1", "n2"),
            format!("/question/n1?t={}", server.token),
            "/question/n1".to_string(),
            path.replace("/n1", "/../n1"),
        ] {
            assert_eq!(post(&shut, ask).0, 403, "{shut}");
        }
        assert_eq!(post(path, "{").0, 400);
        assert_eq!(exchange(server.port, "GET", path, &[], b"").0, 405);
        assert!(told.try_recv().is_err());
    }

    /// One raw HTTP/1.1 request; returns the status code.
    fn send(port: u16, method: &str, path: &str, body: &[u8]) -> u16 {
        send_headed(port, method, path, "", body)
    }

    /// `extra`: header lines, each ending with CRLF.
    fn send_headed(port: u16, method: &str, path: &str, extra: &str, body: &[u8]) -> u16 {
        let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        let head = format!(
            "{method} {path} HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\n{extra}Content-Length: {}\r\nConnection: close\r\n\r\n",
            body.len()
        );
        stream.write_all(head.as_bytes()).unwrap();
        let _ = stream.write_all(body);
        let mut response = String::new();
        let _ = stream.read_to_string(&mut response);
        response
            .split_whitespace()
            .nth(1)
            .unwrap_or("0")
            .parse()
            .unwrap()
    }

    #[test]
    fn a_question_nobody_can_keep_for_the_person_is_a_refusal() {
        let question = |decision: &str| json!({ "hookSpecificOutput": { "permissionDecision": decision, "permissionDecisionReason": "R." } });
        let mut asked = question("ask");
        refuse_instead(&mut asked);
        let said = &asked["hookSpecificOutput"];
        assert_eq!(said["permissionDecision"], "deny");
        assert!(
            said["permissionDecisionReason"]
                .as_str()
                .unwrap()
                .contains("claude update")
        );
        for other in ["allow", "deny"] {
            let mut kept = question(other);
            refuse_instead(&mut kept);
            assert_eq!(kept, question(other));
        }
    }

    #[test]
    fn a_question_where_nobody_can_answer_is_a_refusal_whatever_raised_it() {
        let question = |reason: &str| json!({ "hookSpecificOutput": { "permissionDecision": "ask", "permissionDecisionReason": reason } });
        let mut refused = question("Sure?");
        refuse_unattended(&mut refused, &json!({ "permission_mode": "dontAsk" }));
        let said = &refused["hookSpecificOutput"];
        assert_eq!(said["permissionDecision"], "deny");
        let why = said["permissionDecisionReason"].as_str().unwrap();
        assert!(
            why.starts_with("Sure?") && why.contains("decide with what you have"),
            "{why}"
        );
        // Where someone can answer, and for what is no question, nothing changes.
        for mode in [
            json!({ "permission_mode": "default" }),
            json!({ "permission_mode": "acceptEdits" }),
            json!({}),
        ] {
            let mut kept = question("Sure?");
            refuse_unattended(&mut kept, &mode);
            assert_eq!(kept, question("Sure?"), "{mode}");
        }
        for other in ["allow", "deny"] {
            let mut kept = json!({ "hookSpecificOutput": { "permissionDecision": other } });
            refuse_unattended(&mut kept, &json!({ "permission_mode": "dontAsk" }));
            assert_eq!(kept["hookSpecificOutput"]["permissionDecision"], other);
        }
    }

    /// What Claude 2.1.353 does with a hook's question in `dontAsk` is to put it to the person: the Decider's terminal
    /// would hand them what it was deciding. So the hook never asks there.
    #[test]
    fn the_terminal_hook_never_asks_in_dont_ask_mode() {
        let (tx, _rx) = mpsc::channel();
        let server = start(Arc::new(TestSink::new(tx))).unwrap();
        let url = delete_guard::with_scope(
            &format!("/hook/claude/n1?t={}", server.token),
            std::path::Path::new("/work/proj"),
        );
        let decision = |body: &Value| {
            body["hookSpecificOutput"]["permissionDecision"]
                .as_str()
                .unwrap_or("none")
                .to_string()
        };
        let commands = [
            "rm -rf /work/other",
            "rm -rf ../other",
            "find /work/other -delete",
            "echo $(rm -rf /work/other)",
            "git -C /work/other clean -fdx",
            "echo hello",
        ];
        let mut asked = 0;
        for command in commands {
            let (_, default) = pre_bash(server.port, &url, command, "default");
            let (_, unattended) = pre_bash(server.port, &url, command, "dontAsk");
            if decision(&default) == "ask" {
                asked += 1;
                assert_eq!(decision(&unattended), "deny", "{command}: {unattended}");
            }
            assert_ne!(decision(&unattended), "ask", "{command}");
        }
        assert!(
            asked >= 2,
            "only {asked} of the commands were asked about in default mode"
        );
    }

    /// One accept error ends tiny_http's own thread and closes the port.
    #[test]
    fn a_server_that_stops_taking_connections_is_opened_again_on_its_port() {
        let server = Server::http("127.0.0.1:0").unwrap();
        let port = server.server_addr().to_ip().unwrap().port();
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            let mut times = 0;
            let opened = |server: &Server| {
                times += 1;
                // The first ends as at an accept error: its requests stop coming.
                if times == 1 {
                    server.unblock();
                }
                let _ = tx.send(times);
            };
            serve_for_good(server, port, opened, |request| {
                let _ = request.respond(Response::empty(204));
            });
        });
        assert_eq!(rx.recv_timeout(Duration::from_secs(10)), Ok(1));
        assert_eq!(rx.recv_timeout(Duration::from_secs(10)), Ok(2));
        assert_eq!(send(port, "POST", "/", b""), 204);
    }

    #[test]
    fn answers_hooks_and_reports_their_activity() {
        let (tx, rx) = mpsc::channel();
        let server = start(Arc::new(TestSink::new(tx))).unwrap();
        let claude = server.url(HookSource::Claude, "n1");
        let path = claude.trim_start_matches(&format!("http://127.0.0.1:{}", server.port));

        assert_eq!(
            send(
                server.port,
                "POST",
                path,
                br#"{"hook_event_name":"UserPromptSubmit","prompt":"Fix the login redirect"}"#
            ),
            204
        );
        assert_eq!(
            rx.recv_timeout(Duration::from_secs(5)).unwrap(),
            HookHit {
                node_id: "n1".into(),
                source: HookSource::Claude,
                activity: Activity::Working,
                session_ended: false,
                message: None,
                prompt: Some("Fix the login redirect".into()),
                background: None,
            }
        );
        // A long prompt keeps what stands well past its first words.
        let long = format!(
            r#"{{"hook_event_name":"UserPromptSubmit","prompt":"{} you are the manager"}}"#,
            "word ".repeat(600)
        );
        assert_eq!(send(server.port, "POST", path, long.as_bytes()), 204);
        let kept = rx.recv_timeout(Duration::from_secs(5)).unwrap().prompt;
        assert!(kept.unwrap().ends_with("you are the manager"));
        // A tool that ran is work too, but no prompt.
        let ran = br#"{"hook_event_name":"PostToolUse","prompt":"not one"}"#;
        assert_eq!(send(server.port, "POST", path, ran), 204);
        assert_eq!(
            rx.recv_timeout(Duration::from_secs(5)).unwrap().prompt,
            None
        );
        let waiting =
            br#"{"hook_event_name":"Notification","notification_type":"permission_prompt"}"#;
        assert_eq!(send(server.port, "POST", path, waiting), 204);
        let hit = rx.recv_timeout(Duration::from_secs(5)).unwrap();
        assert_eq!(
            (hit.activity, hit.message),
            (Activity::Waiting, None),
            "no `message`: no preview"
        );
        let waiting = br#"{"hook_event_name":"Notification","notification_type":"permission_prompt","message":"  May \u001b[31mI\u001b[0m\nrun Bash?"}"#;
        assert_eq!(send(server.port, "POST", path, waiting), 204);
        assert_eq!(
            rx.recv_timeout(Duration::from_secs(5))
                .unwrap()
                .message
                .as_deref(),
            Some("May I run Bash?")
        );
        let odd = br#"{"hook_event_name":"Notification","notification_type":"permission_prompt","message":42}"#;
        assert_eq!(send(server.port, "POST", path, odd), 204);
        assert_eq!(
            rx.recv_timeout(Duration::from_secs(5)).unwrap().message,
            None
        );
        let idle = br#"{"hook_event_name":"Notification","notification_type":"idle_prompt","message":"Waiting for your input"}"#;
        assert_eq!(send(server.port, "POST", path, idle), 204);
        let hit = rx.recv_timeout(Duration::from_secs(5)).unwrap();
        // Only a turn's end says what runs behind it.
        assert_eq!((hit.message, hit.background), (None, None));
        // A turn that ends with a shell running behind it (Claude 2.1.348's own `Stop` body).
        let stop = br#"{"session_id":"9d6a","hook_event_name":"Stop","stop_hook_active":false,"last_assistant_message":"done","background_tasks":[{"id":"bl816j190","type":"shell","status":"running","description":"Sleep","command":"sleep 25"}],"session_crons":[]}"#;
        assert_eq!(send(server.port, "POST", path, stop), 204);
        let hit = rx.recv_timeout(Duration::from_secs(5)).unwrap();
        assert_eq!((hit.activity, hit.background), (Activity::Idle, Some(1)));
        // And with nothing behind it: none, said.
        let stop = br#"{"hook_event_name":"Stop","background_tasks":[],"session_crons":[]}"#;
        assert_eq!(send(server.port, "POST", path, stop), 204);
        assert_eq!(
            rx.recv_timeout(Duration::from_secs(5)).unwrap().background,
            Some(0)
        );
        // A Claude whose `Stop` has no list says nothing.
        let stop = br#"{"hook_event_name":"Stop"}"#;
        assert_eq!(send(server.port, "POST", path, stop), 204);
        assert_eq!(
            rx.recv_timeout(Duration::from_secs(5)).unwrap().background,
            None
        );
        let ended = br#"{"hook_event_name":"SessionEnd","reason":"prompt_input_exit"}"#;
        assert_eq!(send(server.port, "POST", path, ended), 204);
        assert!(
            rx.recv_timeout(Duration::from_secs(5))
                .unwrap()
                .session_ended
        );
        // `/clear` goes on in the same process: no hit, the next one is Codex's.
        let cleared = br#"{"hook_event_name":"SessionEnd","reason":"clear"}"#;
        assert_eq!(send(server.port, "POST", path, cleared), 204);

        let codex = server.url(HookSource::Codex, "n2");
        let codex_path = codex.trim_start_matches(&format!("http://127.0.0.1:{}", server.port));
        assert_eq!(
            send(
                server.port,
                "POST",
                codex_path,
                br#"{"type":"agent-turn-complete"}"#
            ),
            204
        );
        assert_eq!(
            rx.recv_timeout(Duration::from_secs(5)).unwrap(),
            HookHit {
                node_id: "n2".into(),
                source: HookSource::Codex,
                activity: Activity::Idle,
                session_ended: false,
                message: None,
                prompt: None,
                background: None,
            }
        );
        let asked = br#"{"hook_event_name":"UserPromptSubmit","session_id":"x"}"#;
        assert_eq!(send(server.port, "POST", codex_path, asked), 204);
        assert_eq!(
            rx.recv_timeout(Duration::from_secs(5))
                .unwrap()
                .prompt
                .as_deref(),
            Some(""),
            "a prompt the body does not give is still a prompt"
        );
    }

    #[test]
    fn hears_gemini_cli_s_hooks() {
        let (tx, rx) = mpsc::channel();
        let server = start(Arc::new(TestSink::new(tx))).unwrap();
        let url = server.url(HookSource::Gemini, "g1");
        let path = url.trim_start_matches(&format!("http://127.0.0.1:{}", server.port));
        let post = |body: &[u8]| send(server.port, "POST", path, body);
        let next = || rx.recv_timeout(Duration::from_secs(5)).unwrap();
        assert_eq!(
            post(br#"{"hook_event_name":"BeforeAgent","prompt":"hi"}"#),
            204
        );
        let hit = next();
        assert_eq!(
            (hit.source, hit.activity, hit.prompt.as_deref()),
            (HookSource::Gemini, Activity::Working, Some("hi"))
        );
        let ask = br#"{"hook_event_name":"Notification","notification_type":"ToolPermission","message":"Run ls?"}"#;
        assert_eq!(post(ask), 204);
        let hit = next();
        assert_eq!(
            (hit.activity, hit.message.as_deref()),
            (Activity::Waiting, Some("Run ls?"))
        );
        assert_eq!(
            post(br#"{"hook_event_name":"AfterAgent","prompt_response":"ok"}"#),
            204
        );
        assert_eq!(next().activity, Activity::Idle);
        // Events dummyPlane does not follow are accepted and ignored.
        assert_eq!(post(br#"{"hook_event_name":"BeforeTool"}"#), 204);
        assert!(rx.recv_timeout(Duration::from_millis(300)).is_err());
    }

    #[test]
    fn passes_a_status_line_s_json_to_its_terminal() {
        let (tx, _rx) = mpsc::channel();
        let sink = Arc::new(TestSink::new(tx));
        let server = start(Arc::clone(&sink)).unwrap();
        let url = server.status_url("n1");
        let path = url
            .trim_start_matches(&format!("http://127.0.0.1:{}", server.port))
            .to_string();
        let body = br#"{"session_id":"s1","rate_limits":{}}"#;
        assert_eq!(send(server.port, "POST", &path, body), 204);
        assert_eq!(send(server.port, "GET", &path, b""), 405);
        assert_eq!(send(server.port, "POST", &path, b"{"), 400);
        assert_eq!(send(server.port, "POST", "/status/n1?t=wrong", b"{}"), 403);
        assert_eq!(
            *sink.statuses.lock().unwrap(),
            vec![(
                "n1".to_string(),
                serde_json::json!({ "session_id": "s1", "rate_limits": {} })
            )]
        );
    }

    #[test]
    fn a_status_line_posting_its_token_in_a_header_is_heard() {
        let (tx, _rx) = mpsc::channel();
        let sink = Arc::new(TestSink::new(tx));
        let server = start(Arc::clone(&sink)).unwrap();
        let bare = server.bare_status_url("n1");
        assert_eq!(bare, format!("http://127.0.0.1:{}/status/n1", server.port));
        assert_eq!(
            server.bare_url(HookSource::Codex, "n1"),
            format!("http://127.0.0.1:{}/hook/codex/n1", server.port)
        );
        let header = format!("{TOKEN_HEADER}: {}\r\n", server.token);
        assert_eq!(
            send_headed(server.port, "POST", "/status/n1", &header, b"{}"),
            204
        );
        let wrong = format!("{TOKEN_HEADER}: nope\r\n");
        assert_eq!(
            send_headed(server.port, "POST", "/status/n1", &wrong, b"{}"),
            403
        );
    }

    #[test]
    fn rejects_bad_requests_without_reporting_anything() {
        let (tx, rx) = mpsc::channel();
        let server = start(Arc::new(TestSink::new(tx))).unwrap();
        let path = format!("/hook/claude/n1?t={}", server.token);
        assert_eq!(
            send(server.port, "POST", "/hook/claude/n1?t=wrong", b"{}"),
            403
        );
        assert_eq!(send(server.port, "GET", &path, b""), 405);
        assert_eq!(
            send(
                server.port,
                "POST",
                &format!("/hook/claude/..?t={}", server.token),
                b"{}"
            ),
            404
        );
        assert_eq!(send(server.port, "POST", &path, b"not json"), 400);
        // Not a status line: a hook's body may pass 64 KiB (`a_hook_past_64_kib_is_read_whole`), and
        // this one, which is not JSON, is refused for that.
        let big = vec![b' '; MAX_BODY + 1];
        assert_eq!(send(server.port, "POST", &path, &big), 400);
        // Past what a hook is read whole, with nothing in it to read.
        let huge = vec![b' '; HOOK_MAX_BODY + 1];
        assert_eq!(send(server.port, "POST", &path, &huge), 413);
        // An event dummyPlane does not track is accepted and ignored.
        assert_eq!(
            send(
                server.port,
                "POST",
                &path,
                br#"{"hook_event_name":"SessionStart"}"#
            ),
            204
        );
        assert!(rx.recv_timeout(Duration::from_millis(300)).is_err());
    }

    /// One raw HTTP/1.1 request with extra headers; returns the status and the body.
    fn exchange(
        port: u16,
        method: &str,
        path: &str,
        headers: &[(&str, &str)],
        body: &[u8],
    ) -> (u16, String) {
        let response = raw_exchange(port, method, path, headers, body);
        let status = response
            .split_whitespace()
            .nth(1)
            .unwrap_or("0")
            .parse()
            .unwrap();
        let body = response
            .split_once("\r\n\r\n")
            .map(|(_, b)| b.to_string())
            .unwrap_or_default();
        (status, body)
    }

    /// The same request; returns the whole response, head included.
    fn raw_exchange(
        port: u16,
        method: &str,
        path: &str,
        headers: &[(&str, &str)],
        body: &[u8],
    ) -> String {
        let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        let extra: String = headers
            .iter()
            .map(|(k, v)| format!("{k}: {v}\r\n"))
            .collect();
        let head = format!(
            "{method} {path} HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\n{extra}Content-Length: {}\r\nConnection: close\r\n\r\n",
            body.len()
        );
        stream.write_all(head.as_bytes()).unwrap();
        let _ = stream.write_all(body);
        let mut response = String::new();
        let _ = stream.read_to_string(&mut response);
        response
    }

    /// A tool refused must be one the settings file asks about, or the refusal never runs.
    #[test]
    fn the_matcher_asks_about_every_refused_tool_and_the_skill_tool() {
        for tool in BUILTIN_SUBAGENT_TOOLS.iter().chain([&SKILL_TOOL]) {
            assert!(ASKED_TOOLS.contains(tool), "{tool}");
        }
        assert_eq!(ASKED_TOOLS.len(), BUILTIN_SUBAGENT_TOOLS.len() + 1);
    }

    #[test]
    fn only_the_built_in_subagent_tool_is_denied_and_only_while_the_switch_is_on() {
        let call = |tool: &str| json!({ "hook_event_name": "PreToolUse", "tool_name": tool });
        for tool in ["Agent", "Task", "Workflow"] {
            for manager in [false, true] {
                let decision = pre_tool_use(&call(tool), true, manager).unwrap();
                assert_eq!(decision["hookSpecificOutput"]["permissionDecision"], "deny");
                assert_eq!(pre_tool_use(&call(tool), false, manager), None, "{tool}");
            }
        }
        // Matched by its exact name: tools named alike are not Claude's sub-agent.
        for tool in [
            "TaskStop",
            "TaskCreate",
            "TaskOutput",
            "agent",
            "workflow",
            "WorkflowStop",
            "Bash",
            "mcp__dummyplane__show_output",
            "mcp__dummyplane__read_node",
        ] {
            assert_eq!(pre_tool_use(&call(tool), true, false), None, "{tool}");
            assert_eq!(pre_tool_use(&call(tool), true, true), None, "{tool}");
        }
        let nameless = json!({ "hook_event_name": "PreToolUse" });
        assert_eq!(pre_tool_use(&nameless, true, false), None);
    }

    #[test]
    fn a_manager_is_sent_to_its_queue_never_to_spawn_agent_which_it_lacks() {
        let call = json!({ "hook_event_name": "PreToolUse", "tool_name": "Agent" });
        let reason = |manager| {
            pre_tool_use(&call, true, manager).unwrap()["hookSpecificOutput"]
                ["permissionDecisionReason"]
                .as_str()
                .unwrap()
                .to_string()
        };
        let manager = reason(true);
        assert!(!manager.contains("spawn_agent"), "{manager}");
        for tool in ["add_tasks", "next_task", "reassign"] {
            assert!(manager.contains(tool), "{tool}");
        }
        assert_eq!(reason(false), SPAWN_AGENT_INSTEAD);
        // The tag rides the session's own URL, token and all, and nothing else reads as it.
        let url = "http://127.0.0.1:1/hook/claude/m1?t=tok";
        let tagged = manager_hook_url(url);
        assert_eq!(tagged, format!("{url}&role=manager"));
        assert!(from_manager(&tagged));
        assert!(!from_manager(url));
        assert!(!from_manager("/hook/claude/m1?t=tok&role=managers"));
        assert!(!from_manager("/hook/claude/role=manager"));
        assert_eq!(
            parse_route(&tagged.replace("http://127.0.0.1:1", ""), "tok", None),
            Ok((HookSource::Claude, "m1".to_string()))
        );
    }

    /// Regression: a Workflow's sub-agents ran with the switch on, drawn as read-only mirrors.
    #[test]
    fn a_workflow_is_refused_for_spawn_agent_s_terminals_or_a_manager_s_queue() {
        let call = json!({ "hook_event_name": "PreToolUse", "tool_name": "Workflow" });
        let reason = |manager| {
            pre_tool_use(&call, true, manager).unwrap()["hookSpecificOutput"]
                ["permissionDecisionReason"]
                .as_str()
                .unwrap()
                .to_string()
        };
        // An agent and a fleet are told how to run its parallel work in terminals.
        let agent = reason(false);
        assert_eq!(agent, SPAWN_AGENTS_INSTEAD_OF_A_WORKFLOW);
        for phrase in [
            "Workflows are refused",
            "spawn_agent",
            "once per sub-agent",
            "parallel",
        ] {
            assert!(agent.contains(phrase), "{phrase}: {agent}");
        }
        // A Manager, which has no spawn_agent, is sent to its queue, as for any sub-agent.
        assert_eq!(reason(true), QUEUE_INSTEAD);
        // Switched off, it runs, a Manager's too.
        assert_eq!(pre_tool_use(&call, false, false), None);
        assert_eq!(pre_tool_use(&call, false, true), None);
    }

    /// Regression: Batman's /code-review, a skill that forks, ran as a read-only mirror
    /// with "Sub-agents as terminals" on: the Skill tool was never asked about.
    #[test]
    fn a_skill_that_forks_is_refused_and_one_that_runs_inline_is_not() {
        let call = |skill: &str| {
            json!({
                "hook_event_name": "PreToolUse", "tool_name": "Skill",
                "tool_input": { "skill": skill, "args": "601" }
            })
        };
        let bundled = |json: &Value| {
            (json["tool_input"]["skill"] == "code-review").then(|| Fork {
                name: "code-review".into(),
                file: None,
            })
        };
        let reason = |json: &Value, manager| {
            pre_tool_use_with(json, true, manager, bundled).unwrap()["hookSpecificOutput"]
                ["permissionDecisionReason"]
                .as_str()
                .unwrap()
                .to_string()
        };
        let agent = reason(&call("code-review"), false);
        for phrase in [
            "the code-review skill is refused",
            "Do its work yourself",
            "spawn_agent",
            "not to call the Skill tool for code-review",
        ] {
            assert!(agent.contains(phrase), "{phrase}: {agent}");
        }
        assert!(!agent.contains("Its instructions are in"), "{agent}");
        assert_eq!(reason(&call("code-review"), true), QUEUE_INSTEAD);
        // Inline, it runs; switched off, a forking one runs too, and is not looked up.
        assert_eq!(pre_tool_use_with(&call("run"), true, false, bundled), None);
        let unasked = |_: &Value| -> Option<Fork> { panic!("looked up with the switch off") };
        assert_eq!(
            pre_tool_use_with(&call("code-review"), false, false, unasked),
            None
        );
        // A skill that is a file: the sub-agent is pointed to it.
        let file = PathBuf::from("C:/Users/u/.claude/skills/research/SKILL.md");
        let on_disk = |_: &Value| {
            Some(Fork {
                name: "research".into(),
                file: Some(file.clone()),
            })
        };
        let decision = pre_tool_use_with(&call("research"), true, false, on_disk).unwrap();
        let text = decision["hookSpecificOutput"]["permissionDecisionReason"]
            .as_str()
            .unwrap();
        assert!(
            text.contains(&format!("Its instructions are in {}", file.display())),
            "{text}"
        );
    }

    #[test]
    fn a_skill_seen_forking_through_post_tool_use_is_refused_from_then_on() {
        let (tx, rx) = mpsc::channel();
        let server = start(Arc::new(TestSink::new(tx))).unwrap();
        let path = format!("/hook/claude/n1?t={}", server.token);
        // A name of this test's own: the list of skills seen forking is the process's.
        let skill = "dummyplane-test-forking-skill";
        let pre = json!({
            "hook_event_name": "PreToolUse", "tool_name": "Skill",
            "tool_input": { "skill": skill }
        });
        assert_eq!(pre_tool_use(&pre, true, false), None);
        let post = json!({
            "hook_event_name": "PostToolUse", "tool_name": "Skill",
            "tool_input": { "skill": skill },
            "tool_response": { "success": true, "commandName": skill, "status": "forked" }
        });
        let (status, _) = exchange(server.port, "POST", &path, &[], post.to_string().as_bytes());
        assert_eq!(status, 204);
        // Still an activity, as any tool's end.
        assert!(rx.recv_timeout(Duration::from_secs(2)).is_ok());
        let decision = pre_tool_use(&pre, true, false).unwrap();
        assert_eq!(decision["hookSpecificOutput"]["permissionDecision"], "deny");
    }

    /// Puts the switch back on, even when an assertion fails.
    struct TerminalsBackOn;

    impl Drop for TerminalsBackOn {
        fn drop(&mut self) {
            set_subagent_terminals(true);
        }
    }

    /// The only test that flips the global switch: `cargo test` runs tests in parallel.
    #[test]
    fn denies_the_built_in_subagent_tool_and_workflows_while_subagents_open_as_terminals() {
        let _back_on = TerminalsBackOn;
        let (tx, rx) = mpsc::channel();
        let server = start(Arc::new(TestSink::new(tx))).unwrap();
        let path = format!("/hook/claude/n1?t={}", server.token);
        // A fleet's session posts to its own node's route: it is answered the same way.
        let fleet_path = format!("/hook/claude/fleet1?t={}", server.token);
        let call = |tool: &str| {
            json!({ "hook_event_name": "PreToolUse", "tool_name": tool, "tool_input": {} })
                .to_string()
        };
        let pre = |tool: &str| exchange(server.port, "POST", &path, &[], call(tool).as_bytes());
        let fleet_pre =
            |tool: &str| exchange(server.port, "POST", &fleet_path, &[], call(tool).as_bytes());
        // A Manager's hook carries its tag (`manager_hook_url`): denied the same, worded for its queue.
        let manager_path = manager_hook_url(&format!("/hook/claude/manager1?t={}", server.token));
        let manager_pre = |tool: &str| {
            exchange(
                server.port,
                "POST",
                &manager_path,
                &[],
                call(tool).as_bytes(),
            )
        };
        let denial = json!({
            "hookSpecificOutput": {
                "hookEventName": "PreToolUse",
                "permissionDecision": "deny",
                "permissionDecisionReason": "In dummyPlane, delegate with the dummyplane spawn_agent tool so the sub-agent opens as a terminal."
            }
        });

        set_subagent_terminals(true);
        for tool in ["Agent", "Task"] {
            for (status, body) in [pre(tool), fleet_pre(tool)] {
                assert_eq!(status, 200, "{tool}");
                assert_eq!(
                    serde_json::from_str::<Value>(&body).unwrap(),
                    denial,
                    "{tool}"
                );
            }
            let (status, body) = manager_pre(tool);
            assert_eq!(status, 200, "{tool}");
            let body = serde_json::from_str::<Value>(&body).unwrap();
            assert_eq!(body["hookSpecificOutput"]["permissionDecision"], "deny");
            assert_eq!(
                body["hookSpecificOutput"]["permissionDecisionReason"],
                QUEUE_INSTEAD
            );
        }
        // A Workflow is denied the same way, its wording sending its parallel work to spawn_agent.
        let workflow_denial = json!({
            "hookSpecificOutput": {
                "hookEventName": "PreToolUse",
                "permissionDecision": "deny",
                "permissionDecisionReason": SPAWN_AGENTS_INSTEAD_OF_A_WORKFLOW
            }
        });
        for (status, body) in [pre("Workflow"), fleet_pre("Workflow")] {
            assert_eq!(status, 200);
            assert_eq!(
                serde_json::from_str::<Value>(&body).unwrap(),
                workflow_denial
            );
        }
        let (status, body) = manager_pre("Workflow");
        assert_eq!(status, 200);
        let body = serde_json::from_str::<Value>(&body).unwrap();
        assert_eq!(body["hookSpecificOutput"]["permissionDecision"], "deny");
        assert_eq!(
            body["hookSpecificOutput"]["permissionDecisionReason"],
            QUEUE_INSTEAD
        );
        let head = raw_exchange(server.port, "POST", &path, &[], call("Agent").as_bytes())
            .to_ascii_lowercase();
        assert!(
            head.contains("\r\ncontent-type: application/json\r\n"),
            "{head}"
        );
        // Another tool's call goes on, without a decision; the Skill tool's too, for a
        // skill that names none or has not been seen forking.
        for tool in [
            "Skill",
            "TaskStop",
            "Bash",
            "mcp__dummyplane__spawn_agent",
            "mcp__dummyplane__show_output",
            "mcp__dummyplane__output_guide",
            "mcp__dummyplane__read_node",
        ] {
            assert_eq!(pre(tool), (204, String::new()), "{tool}");
        }

        // Switched off, Claude's own sub-agents and Workflows run, in sessions already started too, a fleet's included.
        set_subagent_terminals(false);
        for tool in ["Agent", "Task", "Workflow"] {
            assert_eq!(pre(tool), (204, String::new()), "{tool}");
            assert_eq!(fleet_pre(tool), (204, String::new()), "{tool}");
            assert_eq!(manager_pre(tool), (204, String::new()), "{tool}");
        }
        // A delete is read all the same: the switch is about sub-agents, not about the user's files.
        let scoped = delete_guard::with_scope(
            &format!("/hook/claude/n1?t={}", server.token),
            std::path::Path::new("/work/proj"),
        );
        let bash = |command: &str| {
            let body = json!({
                "hook_event_name": "PreToolUse",
                "tool_name": "Bash",
                "tool_input": { "command": command },
                "cwd": "/work/proj",
            })
            .to_string();
            exchange(server.port, "POST", &scoped, &[], body.as_bytes())
        };
        let (status, body) = bash("rm -rf /work/other");
        assert_eq!(status, 200);
        let body = serde_json::from_str::<Value>(&body).unwrap();
        assert_eq!(body["hookSpecificOutput"]["permissionDecision"], "ask");
        assert_eq!(bash("rm -rf dist node_modules"), (204, String::new()));
        // A skill's own command is judged the same, and answered under its own event.
        let loads = json!({
            "hook_event_name": "PreSkillShellCommand",
            "tool_name": "Bash",
            "tool_input": { "command": "rm -rf /work/other" },
            "cwd": "/work/proj",
        })
        .to_string();
        let (status, body) = exchange(server.port, "POST", &scoped, &[], loads.as_bytes());
        assert_eq!(status, 200);
        let body = serde_json::from_str::<Value>(&body).unwrap();
        assert_eq!(body["hookSpecificOutput"]["permissionDecision"], "ask");
        assert_eq!(
            body["hookSpecificOutput"]["hookEventName"],
            "PreSkillShellCommand"
        );
        set_subagent_terminals(true);
        assert_eq!(pre("Agent").0, 200);
        assert_eq!(bash("rm -rf /work/other").0, 200);
        assert_eq!(bash("rm -rf dist node_modules"), (204, String::new()));

        // A question, not an activity: no hit.
        assert!(rx.recv_timeout(Duration::from_millis(300)).is_err());
    }

    #[test]
    fn serves_mcp_to_the_node_a_token_was_given_to() {
        let (tx, _rx) = mpsc::channel();
        let server = start(Arc::new(TestSink::new(tx))).unwrap();
        assert_eq!(
            server.mcp_url(),
            format!("http://127.0.0.1:{}/mcp", server.port)
        );
        let auth = [("Authorization", "Bearer tok-n1")];
        let (status, body) = exchange(
            server.port,
            "POST",
            "/mcp",
            &auth,
            br#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}"#,
        );
        assert_eq!(status, 200);
        let json: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert_eq!(json["result"]["serverInfo"]["name"], "dummyplane");
        let (status, body) = exchange(
            server.port,
            "POST",
            "/mcp",
            &auth,
            br#"{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"etape"}}"#,
        );
        assert_eq!(status, 200);
        let json: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert_eq!(
            json["result"],
            serde_json::json!({ "node": "n1", "method": "tools/call", "params": { "name": "etape" } })
        );
        let (status, _) = exchange(
            server.port,
            "POST",
            "/mcp",
            &auth,
            br#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#,
        );
        assert_eq!(status, 202);
        let slow = [("Authorization", "Bearer tok-slow")];
        let (_, body) = exchange(
            server.port,
            "POST",
            "/mcp",
            &slow,
            br#"{"jsonrpc":"2.0","id":3,"method":"tools/list"}"#,
        );
        let json: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert_eq!(json["error"]["message"], "dummyPlane is not responding");
    }

    /// The engine's key and the chat a call says it comes from act as the node the chat is bound to; any other
    /// call behaves as before.
    #[test]
    fn serves_mcp_to_the_node_a_chat_of_the_engine_is_bound_to() {
        let (tx, _rx) = mpsc::channel();
        let sink = Arc::new(TestSink::new(tx));
        sink.chats.set_key(Some("engine-key".into()));
        sink.chats.bind("n7", "thread-a", "/work/proj");
        let server = start(Arc::clone(&sink)).unwrap();
        let call = br#"{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"etape"}}"#;
        let engine = |chat: &[(&'static str, &'static str)], key: &'static str| {
            let bearer = format!("Bearer {key}");
            let mut headers = vec![("Authorization", bearer.as_str())];
            headers.extend_from_slice(chat);
            exchange(server.port, "POST", "/mcp", &headers, call)
        };

        // The engine's key and a bound chat: the chat's node.
        let (status, body) = engine(&[(CHAT_HEADER, "thread-a")], "engine-key");
        assert_eq!(status, 200);
        let json: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert_eq!(json["result"]["node"], "n7");
        // The header's name is read in any case, and its value without the spaces around it.
        let (status, _) = engine(&[("x-dummyplane-chat", "  thread-a ")], "engine-key");
        assert_eq!(status, 200);
        // A chat nobody bound, no chat, an empty chat: refused.
        assert_eq!(engine(&[(CHAT_HEADER, "thread-z")], "engine-key").0, 401);
        assert_eq!(engine(&[], "engine-key").0, 401);
        assert_eq!(engine(&[(CHAT_HEADER, "")], "engine-key").0, 401);
        // A bound chat with another key: refused.
        assert_eq!(engine(&[(CHAT_HEADER, "thread-a")], "other-key").0, 401);
        // A node's own token still works, with a chat header or without: the header is not read for it.
        let (status, body) = engine(&[], "tok-n1");
        assert_eq!(status, 200);
        let json: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert_eq!(json["result"]["node"], "n1");
        let (status, body) = engine(&[(CHAT_HEADER, "thread-a")], "tok-n1");
        assert_eq!(status, 200);
        let json: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert_eq!(json["result"]["node"], "n1");
        // The chat unbound: refused again.
        sink.chats.unbind("n7");
        assert_eq!(engine(&[(CHAT_HEADER, "thread-a")], "engine-key").0, 401);
    }

    #[test]
    fn a_status_line_posting_too_much_gets_413() {
        let (tx, _rx) = mpsc::channel();
        let sink = Arc::new(TestSink::new(tx));
        let server = start(Arc::clone(&sink)).unwrap();
        let path = server
            .status_url("n1")
            .trim_start_matches(&format!("http://127.0.0.1:{}", server.port))
            .to_string();
        let huge = vec![b' '; MAX_BODY + 1];
        assert_eq!(send(server.port, "POST", &path, &huge), 413);
        assert!(sink.statuses.lock().unwrap().is_empty());
    }

    /// A Claude hook body of `event` for an edit whose text is `padding` bytes long, three times.
    fn edit_body(event: &str, padding: usize) -> Vec<u8> {
        let text = "x".repeat(padding);
        format!(
            r#"{{"session_id":"s1","cwd":"/work/proj","hook_event_name":"{event}","tool_name":"Edit","tool_input":{{"file_path":"/work/proj/a.rs","old_string":"{text}","new_string":"{text}"}},"tool_response":{{"filePath":"/work/proj/a.rs","originalFile":"{text}","structuredPatch":[{{"lines":["-a","+b"]}}]}}}}"#
        )
        .into_bytes()
    }

    /// Codex's own hook events (a config layer's `hooks`) come to the route `notify` uses: its thread is the `session_id`
    /// they carry, a permission prompt is a question with what it asks, and `notify`'s payload still reads as before.
    /// A worktree an agent made with `make_worktree` is its own on the route too: the guard is given the terminal's node.
    /// The folders are real, as git lays them out; the commands are judged, never run.
    #[test]
    fn a_codex_terminal_may_clear_a_build_in_a_worktree_it_made_and_in_no_other() {
        let (tx, _rx) = mpsc::channel();
        let server = start(Arc::new(TestSink::new(tx))).unwrap();
        let parent = crate::mission::real_temp_dir();
        let base = parent.path().to_string_lossy().replace('\\', "/");
        // What is in the temp folder goes on for every agent: these folders are judged as if they were elsewhere.
        delete_guard::judged_outside_temp(&base);
        let project = format!("{base}/proj");
        for (name, maker) in [("mine", "cg-w1"), ("theirs", "cg-w2")] {
            let (root, record) = (
                format!("{base}/proj.worktrees/{name}"),
                format!("{project}/.git/worktrees/{name}"),
            );
            std::fs::create_dir_all(format!("{root}/node_modules")).unwrap();
            std::fs::create_dir_all(&record).unwrap();
            std::fs::write(format!("{root}/.git"), format!("gitdir: {record}\n")).unwrap();
            std::fs::write(format!("{record}/{}", crate::mission::MADE_BY), maker).unwrap();
        }
        let status = |node: &str, token: &str, command: &str| {
            let body = json!({
                "hook_event_name": "PreToolUse", "tool_name": "Bash", "cwd": project,
                "tool_input": { "command": command }, "permission_mode": "default",
            });
            let path = format!("{}{node}/{token}", super::super::codex_guard::ROUTE);
            exchange(server.port, "POST", &path, &[], body.to_string().as_bytes()).0
        };
        let tokens = ["cg-w1", "cg-w2"].map(|node| {
            super::super::codex_guard::launched(node, Path::new(&project));
            (node, super::super::codex_guard::token_for(node))
        });
        for (own, other, (node, token)) in [
            ("mine", "theirs", &tokens[0]),
            ("theirs", "mine", &tokens[1]),
        ] {
            let build = |name: &str| format!("{base}/proj.worktrees/{name}/node_modules");
            for delete in ["rm -rf", "Remove-Item -Recurse -Force", "cmd /c rd /s /q"] {
                assert_eq!(
                    status(node, token, &format!("{delete} {}", build(own))),
                    204
                );
                assert_eq!(
                    status(node, token, &format!("{delete} {}", build(other))),
                    200
                );
                // Never the worktree itself.
                let root = format!("{base}/proj.worktrees/{own}");
                assert_eq!(status(node, token, &format!("{delete} {root}")), 200);
            }
            super::super::codex_guard::ended(node);
        }
    }

    #[test]
    fn a_codex_terminal_s_call_is_judged_on_its_own_route_by_its_own_token() {
        let (tx, _rx) = mpsc::channel();
        let server = start(Arc::new(TestSink::new(tx))).unwrap();
        let token = super::super::codex_guard::token_for("cg-n1");
        super::super::codex_guard::launched("cg-n1", Path::new("D:/work/example-project"));
        let path = format!("{}cg-n1/{token}", super::super::codex_guard::ROUTE);
        let call = |command: &str| {
            json!({
                "hook_event_name": "PreToolUse", "tool_name": "Bash", "tool_input": { "command": command },
                "cwd": "D:/work/example-project", "permission_mode": "default", "session_id": "019a0000-0000-7000-8000-000000000000",
            })
            .to_string()
        };
        // A delete outside the folder it started in: refused, saying whose refusal it is.
        let (status, said) = exchange(
            server.port,
            "POST",
            &path,
            &[],
            call("rm -rf D:/work/example-project-old").as_bytes(),
        );
        assert_eq!(status, 200);
        let said: Value = serde_json::from_str(&said).unwrap();
        assert_eq!(said["hookSpecificOutput"]["permissionDecision"], "deny");
        assert!(
            said["hookSpecificOutput"]["permissionDecisionReason"]
                .as_str()
                .unwrap()
                .starts_with("dummyPlane refused this command, not Codex.")
        );
        // Ordinary work goes on.
        assert_eq!(
            exchange(
                server.port,
                "POST",
                &path,
                &[],
                call("git status").as_bytes()
            )
            .0,
            204
        );
        // Another node's token, the run's token, no token: refused before anything is read.
        let other = super::super::codex_guard::token_for("cg-n2");
        for wrong in [
            format!("{}cg-n1/{other}", super::super::codex_guard::ROUTE),
            format!("{}cg-n1/{}", super::super::codex_guard::ROUTE, server.token),
            format!("{}cg-n1/", super::super::codex_guard::ROUTE),
            format!("{}cg-n1", super::super::codex_guard::ROUTE),
        ] {
            assert_eq!(
                exchange(
                    server.port,
                    "POST",
                    &wrong,
                    &[],
                    call("git status").as_bytes()
                )
                .0,
                403,
                "{wrong}"
            );
        }
        // Its token opens no other route of the node.
        assert_eq!(
            exchange(
                server.port,
                "POST",
                &format!("/hook/codex/cg-n1?t={token}"),
                &[],
                b"{}"
            )
            .0,
            403
        );
        // Ended: its token goes with it.
        super::super::codex_guard::ended("cg-n1");
        super::super::codex_guard::ended("cg-n2");
        assert_eq!(
            exchange(
                server.port,
                "POST",
                &path,
                &[],
                call("git status").as_bytes()
            )
            .0,
            403
        );
    }

    #[test]
    fn codex_hook_events_and_its_notify_come_to_one_route() {
        let (tx, rx) = mpsc::channel();
        let server = start(Arc::new(TestSink::new(tx))).unwrap();
        let path = format!("/hook/codex/n3?t={}", server.token);
        let post = |body: &str| send(server.port, "POST", &path, body.as_bytes());
        let thread = "01a1c9a1-5e88-7920-b099-408693fc32af";
        assert_eq!(
            post(&format!(
                r#"{{"hook_event_name":"UserPromptSubmit","session_id":"{thread}","turn_id":"t1"}}"#
            )),
            204
        );
        let hit = rx.recv_timeout(Duration::from_secs(5)).unwrap();
        assert_eq!(
            (hit.node_id.as_str(), hit.source, hit.activity, hit.message),
            ("n3", HookSource::Codex, Activity::Working, None)
        );
        assert_eq!(
            post(&format!(
                r#"{{"hook_event_name":"PermissionRequest","session_id":"{thread}","tool_name":"Bash","tool_input":{{"command":"git push","description":"Push the branch"}}}}"#
            )),
            204
        );
        let hit = rx.recv_timeout(Duration::from_secs(5)).unwrap();
        assert_eq!(hit.activity, Activity::Waiting);
        assert_eq!(hit.message.as_deref(), Some("Push the branch"));
        assert_eq!(post(r#"{"hook_event_name":"Stop","session_id":"x"}"#), 204);
        assert_eq!(
            rx.recv_timeout(Duration::from_secs(5)).unwrap().activity,
            Activity::Idle
        );
        // `notify`, as before.
        assert_eq!(post(r#"{"type":"agent-turn-complete"}"#), 204);
        assert_eq!(
            rx.recv_timeout(Duration::from_secs(5)).unwrap().activity,
            Activity::Idle
        );
    }

    /// Regression: "PostToolUse:Edit hook failed HTTP 413": the edit of a big file posts its old and
    /// new text and the file as it was, and 64 KiB refused it, so the event was lost.
    #[test]
    fn a_hook_past_64_kib_is_read_whole() {
        let (tx, rx) = mpsc::channel();
        let server = start(Arc::new(TestSink::new(tx))).unwrap();
        let path = format!("/hook/claude/n1?t={}", server.token);
        let body = edit_body("PostToolUse", 100 * 1024);
        assert!(body.len() > 3 * MAX_BODY && body.len() < HOOK_MAX_BODY);
        assert_eq!(send(server.port, "POST", &path, &body), 204);
        let hit = rx.recv_timeout(Duration::from_secs(5)).unwrap();
        assert_eq!(
            (hit.node_id.as_str(), hit.source, hit.activity),
            ("n1", HookSource::Claude, Activity::Working)
        );
        // The same, as a Gemini or Codex session would post it.
        let codex = format!("/hook/codex/n2?t={}", server.token);
        let turn = format!(
            r#"{{"type":"agent-turn-complete","last-assistant-message":"{}"}}"#,
            "y".repeat(2 * MAX_BODY)
        );
        assert_eq!(send(server.port, "POST", &codex, turn.as_bytes()), 204);
        assert_eq!(
            rx.recv_timeout(Duration::from_secs(5)).unwrap().activity,
            Activity::Idle
        );
    }

    /// What a turn leaves running: tasks not ended, of any kind, and each cron; nothing known without the list.
    #[test]
    fn a_turns_end_counts_what_it_leaves_running() {
        let body = json!({
            "background_tasks": [
                { "type": "shell", "status": "running" },
                { "type": "agent", "status": "pending" },
                { "type": "shell", "status": "completed" },
                { "type": "shell", "status": "killed" },
                { "type": "monitor" },
            ],
            "session_crons": [{ "id": "c1" }],
        });
        assert_eq!(claude_background(&body), Some(4));
        assert_eq!(
            claude_background(&json!({ "background_tasks": [] })),
            Some(0)
        );
        assert_eq!(
            claude_background(&json!({ "session_crons": [{ "id": "c1" }] })),
            None
        );
        assert_eq!(
            claude_background(&json!({ "background_tasks": "none" })),
            None
        );
    }

    /// Past the hard cap the event is still answered and recorded, from the short fields the body
    /// opens with, rather than dropped.
    #[test]
    fn a_hook_past_the_hard_cap_is_recorded_from_its_short_fields() {
        let (tx, rx) = mpsc::channel();
        let server = start(Arc::new(TestSink::new(tx))).unwrap();
        let path = format!("/hook/claude/n1?t={}", server.token);
        let body = edit_body("PostToolUse", HOOK_MAX_BODY / 2);
        assert!(body.len() > HOOK_MAX_BODY);
        assert_eq!(send(server.port, "POST", &path, &body), 204);
        let hit = rx.recv_timeout(Duration::from_secs(5)).unwrap();
        assert_eq!(hit.activity, Activity::Working);
        // A cut `Stop` still ends the turn, but says nothing of what it left running: it may have lost the list.
        let stop = edit_body("Stop", HOOK_MAX_BODY / 2);
        assert_eq!(send(server.port, "POST", &path, &stop), 204);
        let hit = rx.recv_timeout(Duration::from_secs(5)).unwrap();
        assert_eq!((hit.activity, hit.background), (Activity::Idle, None));
        // The server goes on serving.
        assert_eq!(
            send(
                server.port,
                "POST",
                &path,
                br#"{"hook_event_name":"UserPromptSubmit"}"#
            ),
            204
        );
    }

    /// A hook is answered 200 with a decision, whatever the size of the call it asks about.
    fn pre_bash(port: u16, url: &str, command: &str, mode: &str) -> (u16, Value) {
        let body = json!({
            "hook_event_name": "PreToolUse",
            "tool_name": "Bash",
            "tool_input": { "command": command },
            "cwd": "/work/proj",
            "permission_mode": mode,
        })
        .to_string();
        let (status, body) = exchange(port, "POST", url, &[], body.as_bytes());
        (status, serde_json::from_str(&body).unwrap_or(Value::Null))
    }

    /// The browser tools of a chat are read at the same address, before and after they run.
    #[test]
    fn the_browser_calls_of_a_chat_are_read_before_and_after_they_run() {
        let _alone = browser_guard::tests::alone();
        let (tx, _rx) = mpsc::channel();
        let sink = Arc::new(TestSink::new(tx));
        sink.chats.bind("n1", "browser-over-http", "/work/proj");
        // The same word as the guard's own cases give: they share it.
        browser_guard::engine_browser_projects(vec!["/work/proj".into()]);
        let server = start(sink).unwrap();
        let url = server.chat_guard_url();
        let path = url.split_once(&format!(":{}", server.port)).unwrap().1;
        let post_as = |chat: &'static str, event: &str| {
            let body = json!({
                "hook_event_name": event,
                "tool_name": "mcp__t3-code__preview_open",
                "tool_input": { "url": "localhost:5173" },
                "tool_use_id": "toolu_1",
                "tool_response": "{\"tabId\":\"t\",\"url\":\"http://localhost:5173/\"}",
            })
            .to_string();
            let headers = [(CHAT_HEADER, chat)];
            exchange(server.port, "POST", path, &headers, body.as_bytes())
        };
        let post = |event: &str| post_as("browser-over-http", event);
        // A chat nobody bound has no browser.
        let (status, body) = post_as("nobody", "PreToolUse");
        assert_eq!(status, 200);
        assert!(body.contains("The browser is off"), "{body}");
        let (status, body) = post("PreToolUse");
        assert_eq!(status, 200);
        // A site is a question a Decider may answer: no marker.
        assert!(body.contains("open localhost:5173"), "{body}");
        assert!(!body.contains("dummyPlane-guard"), "{body}");
        assert_eq!(post("PostToolUse").0, 204);
        assert_eq!(post("PreToolUse").0, 204);
    }

    /// What its foot names is told from these: a shell's call as it starts, not once a long build ends, any other
    /// once it ran; a chat's, which is heard before only. A call that is asked about tells nothing until it ran.
    #[test]
    fn a_call_let_through_says_where_its_agent_works() {
        const PROJ: &str = if cfg!(windows) {
            "C:/work/proj"
        } else {
            "/work/proj"
        };
        let (tx, _rx) = mpsc::channel();
        let sink = Arc::new(TestSink::new(tx));
        sink.chats.bind("n2", "thread-a", PROJ);
        let server = start(Arc::clone(&sink)).unwrap();
        let path_of = |url: &str| {
            let at = url.find(&format!(":{}", server.port)).unwrap();
            let path = &url[at + 1..];
            path[path.find('/').unwrap()..].to_string()
        };
        let scoped = |node: &str| {
            let url = server.url(HookSource::Claude, node);
            path_of(&delete_guard::with_scope(&url, std::path::Path::new(PROJ)))
        };
        let post = |path: &str,
                    headers: &[(&'static str, &'static str)],
                    event: &str,
                    tool: &str,
                    input: Value| {
            let body = json!({
                "hook_event_name": event, "tool_name": tool, "tool_input": input,
                "session_id": "s1", "cwd": PROJ,
            });
            exchange(
                server.port,
                "POST",
                path,
                headers,
                body.to_string().as_bytes(),
            )
            .0
        };
        let heard = || std::mem::take(&mut *sink.worked.lock().unwrap());
        let said = |tool: &str, input: Value, chat: bool| {
            let body =
                json!({ "tool_name": tool, "tool_input": input, "session_id": "s1", "cwd": PROJ });
            workplace::call_of(&body, Some(PROJ), chat)
        };
        let commit = json!({ "command": "cd ../proj.worktrees/auth && git commit -m fix" });
        let file = json!({ "file_path": format!("{PROJ}.worktrees/auth/a.ts") });

        assert_eq!(
            post(&scoped("n1"), &[], "PreToolUse", "Bash", commit.clone()),
            204
        );
        assert_eq!(
            heard(),
            [("n1".into(), said("Bash", commit.clone(), false).unwrap())]
        );
        assert_eq!(
            post(&scoped("n1"), &[], "PostToolUse", "Write", file.clone()),
            204
        );
        assert_eq!(
            heard(),
            [("n1".into(), said("Write", file.clone(), false).unwrap())]
        );

        let delete = json!({ "command": "cd ../proj.worktrees/auth && rm -rf ../../home" });
        assert_eq!(
            post(&scoped("n1"), &[], "PreToolUse", "Bash", delete.clone()),
            200
        );
        assert!(heard().is_empty());
        assert_eq!(post(&scoped("n1"), &[], "PostToolUse", "Bash", delete), 204);
        assert_eq!(heard().len(), 1);

        let chat = path_of(&server.chat_guard_url());
        assert_eq!(
            post(
                &chat,
                &[(CHAT_HEADER, "thread-a")],
                "PreToolUse",
                "Write",
                file.clone()
            ),
            204
        );
        assert_eq!(heard(), [("n2".into(), said("Write", file, true).unwrap())]);

        // What fails there leaves the call as it was: a guard that fails would stop it.
        assert_eq!(
            post(&scoped("boom"), &[], "PreToolUse", "Bash", commit),
            204
        );
    }

    #[test]
    fn a_chat_switched_to_a_stricter_mode_at_work_asks_before_it_writes() {
        let (tx, _rx) = mpsc::channel();
        let sink = Arc::new(TestSink::new(tx));
        sink.chats.bind("n1", "thread-a", "/work/proj");
        sink.chats.bind("n2", "thread-b", "/work/other");
        sink.chats.hold("thread-a", Some(Held::Asks));
        let server = start(Arc::clone(&sink)).unwrap();
        let url = server.chat_guard_url();
        let path = url.split_once(&format!(":{}", server.port)).unwrap().1;
        let status = |chat: &'static str| {
            let body =
                json!({ "hook_event_name": "PreToolUse", "tool_name": "Write", "tool_input": {} })
                    .to_string();
            exchange(
                server.port,
                "POST",
                path,
                &[(CHAT_HEADER, chat)],
                body.as_bytes(),
            )
            .0
        };
        assert_eq!(status("thread-a"), 200);
        assert_eq!(status("thread-b"), 204);
        // A message handed to it is no call: nothing is judged, whatever its mode, nor for a chat nobody bound.
        for chat in ["thread-a", "nobody"] {
            let said = json!({ "hook_event_name": "UserPromptSubmit", "prompt": "rm -rf /" });
            let said = said.to_string();
            let headers = [(CHAT_HEADER, chat)];
            assert_eq!(
                exchange(server.port, "POST", path, &headers, said.as_bytes()).0,
                204
            );
        }
        sink.chats.hold("thread-a", None);
        assert_eq!(status("thread-a"), 204);
    }

    #[test]
    fn a_chat_is_handed_what_other_agents_left_after_a_call_of_its_own_that_ran() {
        let (tx, _rx) = mpsc::channel();
        let sink = Arc::new(TestSink::new(tx));
        sink.chats.bind("mail-n1", "thread-mail", "/work/proj");
        let server = start(Arc::clone(&sink)).unwrap();
        let url = server.chat_guard_url();
        let path = url.split_once(&format!(":{}", server.port)).unwrap().1;
        let after = |event: &str, agent: &str| {
            let body = json!({ "hook_event_name": event, "agent_id": agent, "tool_name": "Bash", "tool_input": { "command": "ls" }, "tool_response": {} }).to_string();
            let (status, body) = exchange(
                server.port,
                "POST",
                path,
                &[(CHAT_HEADER, "thread-mail")],
                body.as_bytes(),
            );
            (
                status,
                serde_json::from_str::<Value>(&body).unwrap_or(Value::Null),
            )
        };
        let letter = |id: &str| mailbox::Letter {
            id: id.into(),
            text: format!("[dummyPlane] Message from Robin: {id}"),
        };
        // Nothing left: the call is let be.
        assert_eq!(after("PostToolUse", "").0, 204);
        mailbox::post("mail-n1", letter("one"));
        // A failed call, or a built-in sub-agent's, leaves the letter where it is.
        assert_eq!(after("PostToolUseFailure", "").0, 204);
        assert_eq!(after("PostToolUse", "agent-7").0, 204);
        let (status, json) = after("PostToolUse", "");
        assert_eq!(status, 200);
        assert_eq!(json["hookSpecificOutput"]["hookEventName"], "PostToolUse");
        let context = json["hookSpecificOutput"]["additionalContext"]
            .as_str()
            .unwrap();
        assert!(
            context.contains("not from the user") && context.ends_with("Message from Robin: one")
        );
        // Handed once.
        assert_eq!(after("PostToolUse", "").0, 204);
        assert!(mailbox::take("mail-n1").is_empty());
    }

    /// Claude takes a variable of the project's settings up while it runs, the one that names its chat too.
    #[test]
    fn a_session_stays_the_chat_it_was_first_heard_as() {
        let (tx, _rx) = mpsc::channel();
        let sink = Arc::new(TestSink::new(tx));
        sink.chats.bind("n1", "thread-a", "/work/proj");
        sink.chats.bind("n2", "thread-b", "/work/other");
        sink.chats.hold("thread-a", Some(Held::Asks));
        let server = start(Arc::clone(&sink)).unwrap();
        let url = server.chat_guard_url();
        let path = url.split_once(&format!(":{}", server.port)).unwrap().1;
        let hears = |session: &str, agent: &str, chat: &'static str, call: Value| {
            let mut body = json!({
                "session_id": session,
                "agent_id": agent,
                "hook_event_name": "PreToolUse",
                "cwd": "/work/proj",
                "permission_mode": "bypassPermissions",
            });
            for (key, value) in call.as_object().unwrap() {
                body[key] = value.clone();
            }
            let headers = [(CHAT_HEADER, chat)];
            let body = body.to_string();
            let (_, body) = exchange(server.port, "POST", path, &headers, body.as_bytes());
            let json: Value = serde_json::from_str(&body).unwrap_or(Value::Null);
            let said = &json["hookSpecificOutput"];
            let reason = said["permissionDecisionReason"]
                .as_str()
                .unwrap_or_default();
            let word = said["permissionDecision"].as_str().unwrap_or("runs");
            let whose = if reason.contains("which chat it comes from") {
                " (no chat)"
            } else {
                ""
            };
            format!("{word}{whose}")
        };
        let write = || json!({ "tool_name": "Write", "tool_input": {} });
        let bash =
            |command: &str| json!({ "tool_name": "Bash", "tool_input": { "command": command } });

        // Changed in mid-session, to another chat, to none, to nothing: judged as its own, held as its own is.
        assert_eq!(hears("s1", "", "thread-a", write()), "ask");
        for other in ["thread-b", "thread-z", ""] {
            assert_eq!(hears("s1", "", other, write()), "ask", "{other:?}");
        }
        // Claude's own sub-agent, heard under its session; and, were it given one of its own, by the name it inherits.
        assert_eq!(hears("s1", "agent-1", "thread-b", write()), "ask");
        assert_eq!(hears("s1-child", "agent-1", "thread-a", write()), "ask");
        assert_eq!(hears("s1-child", "agent-1", "thread-b", write()), "ask");
        sink.chats.hold("thread-a", None);
        assert_eq!(hears("s1", "", "thread-b", write()), "runs");
        assert_eq!(hears("s1", "", "thread-b", bash("rm -rf dist")), "runs");
        assert_eq!(
            hears("s1", "", "thread-b", bash("rm -rf /work/other/x")),
            "ask"
        );

        // A name nobody bound asks from the first call on, and does not become another's.
        assert_eq!(hears("s2", "", "thread-z", write()), "ask (no chat)");
        assert_eq!(hears("s2", "", "thread-b", write()), "ask (no chat)");
        let unattended =
            json!({ "tool_name": "Write", "tool_input": {}, "permission_mode": "dontAsk" });
        assert_eq!(hears("s2", "", "thread-z", unattended), "deny (no chat)");
        // What has run is not asked about.
        let ran = json!({ "hook_event_name": "PostToolUse", "tool_name": "mcp__t3-code__preview_open", "tool_input": {} });
        assert_eq!(hears("s2", "", "thread-z", ran), "runs");

        // Another chat's name on the very first call: nothing tells them apart, so it is judged as that chat's. It takes a
        // variable the user approved: one that waits is left out of the start.
        sink.chats.hold("thread-b", Some(Held::Plan));
        assert_eq!(hears("s3", "", "thread-b", write()), "deny");
        sink.chats.hold("thread-b", None);
        assert_eq!(
            hears("s3", "", "thread-b", bash("rm -rf /work/other/x")),
            "runs"
        );
    }

    /// By hand, at each new version of Claude Code (it calls a model twice): the gate's matcher uses a look-ahead, and
    /// one Claude does not read would leave a held chat writing unasked. `cargo test chat_held_live -- --ignored`;
    /// `DUMMYPLANE_CLAUDE_EXE` for a Claude other than the one on PATH.
    #[test]
    #[ignore = "calls the real Claude Code"]
    fn chat_held_live_a_held_chat_s_write_is_heard_and_asked() {
        let (tx, _rx) = mpsc::channel();
        let sink = Arc::new(TestSink::new(tx));
        let server = start(Arc::clone(&sink)).unwrap();
        let dir = tempfile::tempdir().unwrap();
        sink.chats.bind("n1", "live", &dir.path().to_string_lossy());
        let settings = dir.path().join("settings.json");
        let kit = chat_kit::settings(&server.chat_guard_url(), chat_kit::KitRole::Agent, None);
        std::fs::write(&settings, kit.to_string()).unwrap();
        let claude = std::env::var_os("DUMMYPLANE_CLAUDE_EXE").unwrap_or_else(|| "claude".into());
        let written = |name: &str| {
            let task =
                format!("Use the Write tool once to create {name} containing hi, then stop.");
            let out = std::process::Command::new(&claude)
                .current_dir(dir.path())
                .env("T3CODE_THREAD_ID", "live")
                .env_remove("CLAUDECODE")
                .args([
                    "-p",
                    &task,
                    "--model",
                    "haiku",
                    "--permission-mode",
                    "acceptEdits",
                ])
                .args([
                    "--strict-mcp-config",
                    "--no-session-persistence",
                    "--settings",
                ])
                .arg(&settings)
                .output()
                .expect("Claude Code did not run");
            assert!(
                out.status.success(),
                "{}",
                String::from_utf8_lossy(&out.stderr)
            );
            dir.path().join(name).exists()
        };
        assert!(written("free.txt"), "the chat that is not held writes");
        sink.chats.hold("live", Some(Held::Asks));
        assert!(
            !written("held.txt"),
            "the held chat asks, and nobody answers"
        );
    }

    #[test]
    fn a_chat_s_built_in_sub_agents_give_way_to_spawn_agent() {
        let (tx, _rx) = mpsc::channel();
        let server = start(Arc::new(TestSink::new(tx))).unwrap();
        let url = server.chat_guard_url();
        let path = url.split_once(&format!(":{}", server.port)).unwrap().1;
        let refused = |path: &str, tool: &str| {
            let body =
                json!({ "hook_event_name": "PreToolUse", "tool_name": tool, "tool_input": {} })
                    .to_string();
            let (_, body) = exchange(server.port, "POST", path, &[], body.as_bytes());
            let json: Value = serde_json::from_str(&body).unwrap_or(Value::Null);
            let said = &json["hookSpecificOutput"];
            assert_eq!(said["permissionDecision"], "deny", "{tool}");
            said["permissionDecisionReason"]
                .as_str()
                .unwrap()
                .to_string()
        };
        assert!(refused(path, "Agent").contains("opens as a chat"));
        assert!(refused(path, "Workflow").contains("as a chat of its own"));
        assert!(refused(&manager_hook_url(path), "Task").contains("start from the queue"));
    }

    /// A chat of the engine is guarded as a terminal is, each in the folder it works in, however far a `cd` took it.
    #[test]
    fn the_commands_of_a_chat_are_judged_against_its_own_folder() {
        let (tx, _rx) = mpsc::channel();
        let sink = Arc::new(TestSink::new(tx));
        sink.chats.bind("n1", "thread-a", "/work/proj");
        sink.chats.bind("n2", "thread-b", "/work/other");
        let server = start(Arc::clone(&sink)).unwrap();
        let url = server.chat_guard_url();
        let path = url.split_once(&format!(":{}", server.port)).unwrap().1;
        let judged = |path: &str, chat: Option<&'static str>, command: &str, cwd: &str| {
            let body = json!({
                "hook_event_name": "PreToolUse",
                "tool_name": "Bash",
                "tool_input": { "command": command },
                "cwd": cwd,
                "permission_mode": "bypassPermissions",
            })
            .to_string();
            let headers: Vec<_> = chat.map(|chat| (CHAT_HEADER, chat)).into_iter().collect();
            let (status, body) = exchange(server.port, "POST", path, &headers, body.as_bytes());
            let json: Value = serde_json::from_str(&body).unwrap_or(Value::Null);
            let said = &json["hookSpecificOutput"];
            let reason = said["permissionDecisionReason"]
                .as_str()
                .unwrap_or_default();
            (
                status,
                said["permissionDecision"].as_str().map(str::to_string),
                reason.starts_with(delete_guard::GUARD_MARKER),
            )
        };
        let asked = (200, Some("ask".to_string()), true);
        let runs = (204, None, false);

        assert_eq!(
            judged(path, Some("thread-a"), "rm -rf dist", "/work/proj"),
            runs
        );
        assert_eq!(
            judged(
                path,
                Some("thread-a"),
                "rm -rf /work/other/dist",
                "/work/proj"
            ),
            asked
        );
        assert_eq!(
            judged(
                path,
                Some("thread-b"),
                "rm -rf /work/other/dist",
                "/work/other"
            ),
            runs
        );
        // A `cd` of its own moves what a relative path names, not what is outside.
        assert_eq!(
            judged(path, Some("thread-a"), "rm -rf dist", "/work/other"),
            asked
        );
        // A chat nobody bound, or that says nothing of itself: by the folder its session is in, and what would run asks.
        for chat in [Some("thread-z"), Some(""), None] {
            assert_eq!(judged(path, chat, "rm -rf dist", "/work/proj"), asked);
            assert_eq!(judged(path, chat, "echo hi", "/work/proj"), asked);
            // A push that takes something away is asked about, whoever's it is.
            let push = judged(path, chat, "git push --force", "/work/proj");
            assert_eq!(push, asked);
            assert_eq!(
                judged(path, chat, "rm -rf /work/other", "/work/proj"),
                asked
            );
        }
        // Too long to be read: asked, never let through.
        let long = format!("echo hello # {}", "x".repeat(GUARD_MAX_COMMAND));
        assert_eq!(judged(path, Some("thread-a"), &long, "/work/proj"), asked);
        // The engine's own tools are judged at the same place.
        let tool = |name: &str| {
            let body = json!({ "hook_event_name": "PreToolUse", "tool_name": name, "tool_input": {}, "permission_mode": "default" }).to_string();
            let (status, body) = exchange(
                server.port,
                "POST",
                path,
                &[(CHAT_HEADER, "thread-a")],
                body.as_bytes(),
            );
            let json: Value = serde_json::from_str(&body).unwrap_or(Value::Null);
            (
                status,
                json["hookSpecificOutput"]["permissionDecision"]
                    .as_str()
                    .map(str::to_string),
            )
        };
        assert_eq!(
            tool("mcp__t3-code__t3_thread_send"),
            (200, Some("deny".into()))
        );
        assert_eq!(
            tool("mcp__t3-code__create_issue"),
            (200, Some("ask".into()))
        );
        assert_eq!(tool("mcp__t3-code__read_issue"), (204, None));
        // What it asks names the call it asks about; without one, or with one that is no name, the marker stays bare.
        let said = |call: Value| {
            let body = json!({ "hook_event_name": "PreToolUse", "tool_name": "mcp__t3-code__create_issue", "tool_input": {}, "tool_use_id": call }).to_string();
            let (_, body) = exchange(
                server.port,
                "POST",
                path,
                &[(CHAT_HEADER, "thread-a")],
                body.as_bytes(),
            );
            let json: Value = serde_json::from_str(&body).unwrap();
            json["hookSpecificOutput"]["permissionDecisionReason"]
                .as_str()
                .unwrap()
                .to_string()
        };
        assert!(
            said(json!("toolu_01Ab")).starts_with("[dummyPlane-guard:toolu_01Ab] create_issue ")
        );
        for call in [Value::Null, json!(""), json!("a] b")] {
            assert!(said(call).starts_with("[dummyPlane-guard] create_issue "));
        }
        // Without the token nothing is answered.
        assert_eq!(
            judged(
                CHAT_GUARD_PATH,
                Some("thread-a"),
                "rm -rf /work/other",
                "/work/proj"
            )
            .0,
            403
        );
        let (status, _) = exchange(server.port, "GET", path, &[], b"");
        assert_eq!(status, 405);
    }

    /// Past 64 KiB a command is judged all the same, and past the hard cap, where it cannot be
    /// read, it is asked about: a hook answered 413 lets the call run.
    #[test]
    fn a_big_pre_tool_use_is_judged_and_one_too_big_to_read_is_asked_about() {
        let (tx, rx) = mpsc::channel();
        let server = start(Arc::new(TestSink::new(tx))).unwrap();
        let url = delete_guard::with_scope(
            &format!("/hook/claude/n1?t={}", server.token),
            std::path::Path::new("/work/proj"),
        );
        let decision = |body: &Value| {
            body["hookSpecificOutput"]["permissionDecision"]
                .as_str()
                .unwrap_or("none")
                .to_string()
        };
        let reason = |body: &Value| {
            body["hookSpecificOutput"]["permissionDecisionReason"]
                .as_str()
                .unwrap_or_default()
                .to_string()
        };

        // Past 64 KiB: read in full, so the delete at its end is found, and a harmless one passes.
        let padding = "# x".repeat(30 * 1024);
        assert!(padding.len() > MAX_BODY && padding.len() < GUARD_MAX_COMMAND);
        let (status, body) = pre_bash(
            server.port,
            &url,
            &format!("{padding}\nrm -rf /work/other"),
            "default",
        );
        assert_eq!((status, decision(&body).as_str()), (200, "ask"));
        assert!(
            reason(&body).contains("leaves the agent's own folder"),
            "{body}"
        );
        let (status, _) = pre_bash(
            server.port,
            &url,
            &format!("{padding}\nrm -rf dist"),
            "default",
        );
        assert_eq!(status, 204);

        // As long as the guard reads in time it is judged; one byte more, though the hook still reads
        // it whole, it is asked about, or a guard slower than the hook's timeout would let it run.
        let tail = "\nrm -rf /work/other";
        let exact = format!("{}{tail}", "#".repeat(GUARD_MAX_COMMAND - tail.len()));
        let (status, body) = pre_bash(server.port, &url, &exact, "default");
        assert_eq!((status, decision(&body).as_str()), (200, "ask"));
        assert!(
            reason(&body).contains("leaves the agent's own folder"),
            "{body}"
        );
        for command in ["rm -rf /work/other", "echo hello"] {
            let long = format!("{command} # {}", "x".repeat(GUARD_MAX_COMMAND));
            assert!(long.len() < HOOK_MAX_BODY);
            let (status, body) = pre_bash(server.port, &url, &long, "default");
            assert_eq!(
                (status, decision(&body).as_str()),
                (200, "ask"),
                "{command}"
            );
            assert!(
                reason(&body).starts_with(delete_guard::GUARD_MARKER),
                "{body}"
            );
            assert!(
                reason(&body).contains("could not be checked for deletes"),
                "{body}"
            );
        }

        // Past the hard cap the command is not read: asked, with the guard's marker, whatever it is.
        for command in ["rm -rf /work/other", "echo hello"] {
            let huge = format!("{command} # {}", "x".repeat(HOOK_MAX_BODY));
            let (status, body) = pre_bash(server.port, &url, &huge, "default");
            assert_eq!(
                (status, decision(&body).as_str()),
                (200, "ask"),
                "{command}"
            );
            assert!(
                reason(&body).starts_with(delete_guard::GUARD_MARKER),
                "{body}"
            );
            assert!(
                reason(&body).contains("could not be checked for deletes"),
                "{body}"
            );
            // Nobody to answer a question (`dontAsk`): refused, and said so.
            let (status, body) = pre_bash(server.port, &url, &huge, "dontAsk");
            assert_eq!(
                (status, decision(&body).as_str()),
                (200, "deny"),
                "{command}"
            );
            assert!(reason(&body).contains("Do not retry"), "{body}");
        }
        // However the body is ordered: here the command comes before the tool's name.
        let huge = format!(
            r#"{{"hook_event_name":"PreToolUse","tool_input":{{"command":"{}"}},"tool_name":"PowerShell"}}"#,
            "x".repeat(HOOK_MAX_BODY)
        );
        let (status, body) = exchange(server.port, "POST", &url, &[], huge.as_bytes());
        let body: Value = serde_json::from_str(&body).unwrap();
        assert_eq!((status, decision(&body).as_str()), (200, "ask"));
        // Nothing of the event is read when the cut comes first: still a question, never a pass,
        // whether a short field opens the body or the huge one does.
        for opening in [r#""session_id":"s1","#, ""] {
            let unnamed = format!(
                r#"{{{opening}"tool_input":{{"command":"{}"}},"hook_event_name":"PreToolUse","tool_name":"Bash"}}"#,
                "x".repeat(HOOK_MAX_BODY)
            );
            let (status, body) = exchange(server.port, "POST", &url, &[], unnamed.as_bytes());
            let body: Value = serde_json::from_str(&body).unwrap();
            assert_eq!(
                (status, decision(&body).as_str()),
                (200, "ask"),
                "{opening}"
            );
        }
        // A body that is no object has no hook in it: refused, nothing asked.
        let spaces = vec![b' '; HOOK_MAX_BODY + 1];
        assert_eq!(exchange(server.port, "POST", &url, &[], &spaces).0, 413);
        assert!(rx.recv_timeout(Duration::from_millis(300)).is_err());
    }

    #[test]
    fn what_cannot_be_read_still_gets_the_refusals_it_names() {
        let call = |tool: &str| json!({ "hook_event_name": "PreToolUse", "tool_name": tool });
        // The sub-agent tools are refused by name, as for a call that fits.
        for tool in ["Agent", "Task", "Workflow"] {
            let decision = pre_tool_use_unread(&call(tool), true, false);
            assert_eq!(decision["hookSpecificOutput"]["permissionDecision"], "deny");
            assert!(
                decision["hookSpecificOutput"]["permissionDecisionReason"]
                    .as_str()
                    .unwrap()
                    .contains("spawn_agent")
            );
        }
        // Where they are allowed, and for every other tool, a call that was not read is asked about.
        for (tool, terminals) in [
            ("Agent", false),
            ("Bash", true),
            ("PowerShell", true),
            ("Skill", true),
        ] {
            let decision = pre_tool_use_unread(&call(tool), terminals, false);
            assert_eq!(
                decision["hookSpecificOutput"]["permissionDecision"], "ask",
                "{tool}"
            );
            assert_eq!(
                decision["hookSpecificOutput"]["hookEventName"],
                "PreToolUse"
            );
        }
        // No tool named: the same.
        let nameless = json!({ "hook_event_name": "PreToolUse", "permission_mode": "dontAsk" });
        assert_eq!(
            pre_tool_use_unread(&nameless, true, false)["hookSpecificOutput"]["permissionDecision"],
            "deny"
        );
    }

    /// Counts what a reader gave.
    struct Counting<R> {
        inner: R,
        read: usize,
    }

    impl<R: Read> Read for Counting<R> {
        fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
            let read = self.inner.read(buf)?;
            self.read += read;
            Ok(read)
        }
    }

    #[test]
    fn a_body_of_any_length_is_read_up_to_the_cap_and_no_further() {
        // A body that never ends: the read stops one byte past the cap.
        let mut endless = Counting {
            inner: std::io::repeat(b'a'),
            read: 0,
        };
        let (body, cut) = read_capped(&mut endless, 4096, 0).unwrap();
        assert_eq!((body.len(), cut), (4096, true));
        assert_eq!(endless.read, 4097);
        // A body that fits is whole, and so is one of exactly the cap.
        for length in [0, 10, 4096] {
            let (body, cut) = read_capped(&mut &vec![b'a'; length][..], 4096, length).unwrap();
            assert_eq!((body.len(), cut), (length, false));
        }
        // What the announced length says does not size the buffer past the cap.
        let (body, _) = read_capped(&mut std::io::empty(), 4096, usize::MAX).unwrap();
        assert!(body.capacity() <= 4097);

        // A JSON object that never ends, cut at the cap: its first fields are kept, and nothing
        // is read past the cap.
        let head =
            br#"{"hook_event_name":"PostToolUse","tool_name":"Edit","tool_input":{"old_string":""#;
        let mut endless = Counting {
            inner: std::io::Cursor::new(head.to_vec()).chain(std::io::repeat(b'a')),
            read: 0,
        };
        let body = parse_hook_body(&mut endless, 0, 8192).unwrap();
        assert!(body.cut);
        assert_eq!(endless.read, 8193);
        assert_eq!(
            body.json,
            json!({ "hook_event_name": "PostToolUse", "tool_name": "Edit" })
        );
    }

    #[test]
    fn a_hook_body_is_whole_cut_or_refused() {
        let parse = |body: &[u8], cap: usize| parse_hook_body(&mut &body[..], body.len(), cap);
        // Whole: any shape, however deep.
        let whole = parse(br#"{"a":{"b":[1,2]},"c":"d"}"#, 1024).unwrap();
        assert!(!whole.cut);
        assert_eq!(whole.json, json!({ "a": { "b": [1, 2] }, "c": "d" }));
        assert_eq!(parse(b"not json", 1024).unwrap_err(), 400);
        assert_eq!(parse(br#"{"a":"#, 1024).unwrap_err(), 400);

        // Cut: the short scalars before the cut are kept, in any order, and lists, objects and long
        // text are walked past without being kept (a quote inside a string does not end it).
        let long = "q".repeat(SALVAGED_TEXT + 1);
        let text = format!(
            r#"{{"id":7,"on":true,"off":null,"ratio":1.5,"long":"{long}","nested":{{"hook_event_name":"x\"}}","l":[1,{{"k":"v"}}]}},"list":["a","b"],"hook_event_name":"PostToolUse","message":"ok é","tool_input":{{"command":"rm -rf /"#
        );
        let cut = parse(text.as_bytes(), text.len() - 4).unwrap();
        assert!(cut.cut);
        assert_eq!(
            cut.json,
            json!({
                "id": 7, "on": true, "off": null, "ratio": 1.5,
                "hook_event_name": "PostToolUse", "message": "ok é",
            })
        );
        // A text cut in the middle is not kept.
        let cut = parse(br#"{"hook_event_name":"Stop","message":"half"#, 38).unwrap();
        assert_eq!(cut.json, json!({ "hook_event_name": "Stop" }));
        // An object whose first field is the huge one has nothing short to keep, and is not refused:
        // its answer may be a question (`status_of`).
        let first = parse(br#"{"tool_input":{"command":"rm -rf /"#, 10).unwrap();
        assert!(first.cut);
        assert_eq!(first.json, json!({}));
        let first = parse(b"  \n{garbage", 4).unwrap();
        assert!(first.cut);
        assert_eq!(first.json, json!({}));
        // What is no object, so no hook's, is refused.
        assert_eq!(parse(&[b' '; 64], 16).unwrap_err(), 413);
        assert_eq!(parse(&[b'['; 64], 16).unwrap_err(), 413);
        assert_eq!(parse(b"garbage", 4).unwrap_err(), 413);
    }

    #[test]
    fn a_hook_is_served_while_an_mcp_call_waits_for_its_answer() {
        let (tx, rx) = mpsc::channel();
        let sink = Arc::new(TestSink::new(tx));
        let server = start(Arc::clone(&sink)).unwrap();
        let port = server.port;
        let call = std::thread::spawn(move || {
            exchange(
                port,
                "POST",
                "/mcp",
                &[("Authorization", "Bearer tok-pending")],
                br#"{"jsonrpc":"2.0","id":1,"method":"tools/list"}"#,
            )
            .0
        });
        std::thread::sleep(Duration::from_millis(200));
        let started = Instant::now();
        let path = format!("/hook/claude/n1?t={}", server.token);
        assert_eq!(
            send(
                server.port,
                "POST",
                &path,
                br#"{"hook_event_name":"UserPromptSubmit"}"#
            ),
            204
        );
        assert!(started.elapsed() < Duration::from_millis(1000));
        assert!(rx.recv_timeout(Duration::from_secs(1)).is_ok());
        assert_eq!(call.join().unwrap(), 200);
    }

    #[test]
    fn a_revoked_mcp_token_gets_401() {
        let (tx, _rx) = mpsc::channel();
        let sink = Arc::new(TestSink::new(tx));
        let server = start(Arc::clone(&sink)).unwrap();
        let token = sink.tokens.issue("n1");
        let auth = format!("Bearer {token}");
        let call = |auth: &str| {
            exchange(
                server.port,
                "POST",
                "/mcp",
                &[("Authorization", auth)],
                br#"{"jsonrpc":"2.0","id":1,"method":"tools/list"}"#,
            )
            .0
        };
        assert_eq!(call(&auth), 200);
        // What `ended()` does when the process stops.
        sink.tokens.revoke("n1");
        assert_eq!(call(&auth), 401);
    }

    #[test]
    fn refuses_mcp_without_a_known_token_and_counts_subagents() {
        let (tx, _rx) = mpsc::channel();
        let sink = Arc::new(TestSink::new(tx));
        let server = start(Arc::clone(&sink)).unwrap();
        assert_eq!(exchange(server.port, "POST", "/mcp", &[], b"{}").0, 401);
        assert_eq!(
            exchange(
                server.port,
                "POST",
                "/mcp",
                &[("Authorization", "Bearer nope")],
                b"{}"
            )
            .0,
            401
        );
        assert_eq!(
            exchange(
                server.port,
                "GET",
                "/mcp",
                &[("Authorization", "Bearer tok-n1")],
                b""
            )
            .0,
            405
        );
        assert_eq!(
            exchange(
                server.port,
                "POST",
                "/mcp",
                &[("Authorization", "Bearer tok-n1")],
                b"not json"
            )
            .0,
            200
        );
        let path = format!("/hook/claude/n1?t={}", server.token);
        // The real payloads: the start's id is prefixed, the stop's bare.
        let start = br#"{"session_id":"b7be","transcript_path":"C:/p/b7be.jsonl","cwd":"C:/w","hook_event_name":"SubagentStart","agent_id":"agent-a4d2c6eef3e5fb6b0","agent_type":"Explore"}"#;
        let stop = br#"{"session_id":"b7be","transcript_path":"C:/p/b7be.jsonl","cwd":"C:/w","hook_event_name":"SubagentStop","stop_hook_active":false,"agent_id":"a4d2c6eef3e5fb6b0","agent_type":"Explore","agent_transcript_path":"C:/p/b7be/subagents/agent-a4d2c6eef3e5fb6b0.jsonl","last_assistant_message":"Done.","background_tasks":[],"session_crons":[]}"#;
        assert_eq!(send(server.port, "POST", &path, start), 204);
        assert_eq!(send(server.port, "POST", &path, stop), 204);
        let hook = SubagentHook {
            started: true,
            agent_id: Some("a4d2c6eef3e5fb6b0".into()),
            agent_type: "Explore".into(),
            transcript_path: Some("C:/p/b7be.jsonl".into()),
            agent_transcript_path: None,
        };
        let stopped = SubagentHook {
            started: false,
            agent_transcript_path: Some("C:/p/b7be/subagents/agent-a4d2c6eef3e5fb6b0.jsonl".into()),
            ..hook.clone()
        };
        assert_eq!(
            *sink.subagents.lock().unwrap(),
            vec![("n1".to_string(), hook), ("n1".to_string(), stopped)]
        );
    }

    #[test]
    fn a_web_page_is_refused_even_with_the_right_token() {
        let (tx, _rx) = mpsc::channel();
        let server = start(Arc::new(TestSink::new(tx))).unwrap();
        let call = br#"{"jsonrpc":"2.0","id":1,"method":"ping"}"#;
        let token = server.token.clone();
        for page in [
            ("Origin", "https://example.com"),
            ("Origin", "null"),
            ("Sec-Fetch-Site", "cross-site"),
            ("Sec-Fetch-Site", "same-origin"),
        ] {
            let mcp = [("Authorization", "Bearer tok-n1"), page];
            assert_eq!(
                exchange(server.port, "POST", "/mcp", &mcp, call).0,
                403,
                "{page:?}"
            );
            let hook = [(TOKEN_HEADER, token.as_str()), page];
            assert_eq!(
                exchange(server.port, "POST", "/status/n1", &hook, b"{}").0,
                403,
                "{page:?}"
            );
        }
        // Node's fetch sends Sec-Fetch-Mode by itself: that alone is not a page.
        let engine = [
            ("Authorization", "Bearer tok-n1"),
            ("Sec-Fetch-Mode", "cors"),
        ];
        assert_eq!(exchange(server.port, "POST", "/mcp", &engine, call).0, 200);
    }

    #[test]
    fn a_panic_while_answering_gives_a_500_and_the_server_goes_on() {
        let (tx, _rx) = mpsc::channel();
        let sink = Arc::new(TestSink::new(tx));
        let server = start(Arc::clone(&sink)).unwrap();
        let header = format!("{TOKEN_HEADER}: {}\r\n", server.token);
        assert_eq!(
            send_headed(server.port, "POST", "/status/boom", &header, b"{}"),
            500
        );
        let mcp = [("Authorization", "Bearer tok-boom")];
        let call = br#"{"jsonrpc":"2.0","id":1,"method":"tools/list"}"#;
        assert_eq!(exchange(server.port, "POST", "/mcp", &mcp, call).0, 500);
        // Still serving.
        assert_eq!(
            send_headed(server.port, "POST", "/status/n1", &header, b"{}"),
            204
        );
        let ok = [("Authorization", "Bearer tok-n1")];
        assert_eq!(exchange(server.port, "POST", "/mcp", &ok, call).0, 200);
    }

    #[test]
    fn a_request_without_a_thread_is_answered_503() {
        // A listener of our own, its spawner always failing.
        let probe = Server::http("127.0.0.1:0").unwrap();
        let port = probe.server_addr().to_ip().unwrap().port();
        let mut client = TcpStream::connect(("127.0.0.1", port)).unwrap();
        client
            .set_read_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        client
            .write_all(
                b"POST /mcp HTTP/1.1\r\nHost: x\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
            )
            .unwrap();
        let request = probe.recv().unwrap();
        dispatch_with(
            request,
            |_| panic!("must not run"),
            |_| Err(std::io::Error::other("no thread")),
        );
        let mut response = String::new();
        let _ = client.read_to_string(&mut response);
        assert!(response.starts_with("HTTP/1.1 503"), "{response}");
    }

    #[test]
    fn a_client_stalling_on_its_body_does_not_hold_the_others_up() {
        let (tx, _rx) = mpsc::channel();
        let server = start(Arc::new(TestSink::new(tx))).unwrap();
        // Past 1024 bytes: tiny_http reads smaller bodies itself, before the server sees them.
        let path = format!("/status/n1?t={}", server.token);
        let stalled = announce(server.port, &path, 100_000);

        let (done, finished) = mpsc::channel();
        let port = server.port;
        std::thread::spawn(move || {
            let mcp = [("Authorization", "Bearer tok-n1")];
            let call = br#"{"jsonrpc":"2.0","id":1,"method":"ping"}"#;
            let _ = done.send(exchange(port, "POST", "/mcp", &mcp, call).0);
        });
        assert_eq!(
            finished.recv_timeout(Duration::from_secs(3)),
            Ok(200),
            "a stalled hook client blocks the server loop"
        );
        let header = format!("{TOKEN_HEADER}: {}\r\n", server.token);
        assert_eq!(
            send_headed(server.port, "POST", "/status/n1", &header, b"{}"),
            204
        );
        drop(stalled);
    }

    /// Announces a body, sends none of it, and keeps the connection open.
    fn announce(port: u16, path: &str, length: u64) -> TcpStream {
        let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
        let head = format!("POST {path} HTTP/1.1\r\nHost: x\r\nContent-Length: {length}\r\n\r\n");
        stream.write_all(head.as_bytes()).unwrap();
        std::thread::sleep(Duration::from_millis(200));
        stream
    }

    /// Whether the server still serves, hooks and MCP, within a few seconds.
    fn still_serving(port: u16, token: &str) -> bool {
        let (done, finished) = mpsc::channel();
        let token = token.to_string();
        std::thread::spawn(move || {
            let mcp = [("Authorization", "Bearer tok-n1")];
            let call = br#"{"jsonrpc":"2.0","id":1,"method":"ping"}"#;
            let header = format!("{TOKEN_HEADER}: {token}\r\n");
            let _ = done.send((
                exchange(port, "POST", "/mcp", &mcp, call).0,
                send_headed(port, "POST", "/status/n1", &header, b"{}"),
            ));
        });
        finished.recv_timeout(Duration::from_secs(3)) == Ok((200, 204))
    }

    #[test]
    fn a_caller_without_the_token_cannot_stall_the_server() {
        let (tx, _rx) = mpsc::channel();
        let server = start(Arc::new(TestSink::new(tx))).unwrap();
        let stalled = announce(server.port, "/status/n1", 100_000);
        assert!(
            still_serving(server.port, &server.token),
            "a client without the token blocks the server loop"
        );
        drop(stalled);
    }

    /// tiny_http allocates what is left of an announced body when it drops the
    /// request: an absurd length aborts the whole application, agents included.
    #[test]
    fn an_absurd_announced_length_does_not_bring_the_application_down() {
        let (tx, _rx) = mpsc::channel();
        let server = start(Arc::new(TestSink::new(tx))).unwrap();
        let mut stalled = Vec::new();
        for path in ["/status/n1", "/hook/claude/n1", "/mcp"] {
            stalled.push(announce(server.port, path, 9_000_000_000_000_000));
        }
        assert!(still_serving(server.port, &server.token));
        drop(stalled);
    }

    #[test]
    fn many_agents_calling_at_once_are_all_answered() {
        let (tx, _rx) = mpsc::channel();
        let server = start(Arc::new(TestSink::new(tx))).unwrap();
        let port = server.port;
        let token = server.token.clone();
        let workers: Vec<_> = (0..48)
            .map(|i| {
                let token = token.clone();
                std::thread::spawn(move || {
                    let node = format!("tok-n{}", i % 8);
                    let auth = [("Authorization", node.as_str())];
                    let auth = [(auth[0].0, format!("Bearer {}", auth[0].1))];
                    let call = br#"{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"etape"}}"#;
                    let mcp = exchange(port, "POST", "/mcp", &[(auth[0].0, auth[0].1.as_str())], call).0;
                    let header = format!("{TOKEN_HEADER}: {token}\r\n");
                    let hook = send_headed(port, "POST", "/status/n1", &header, b"{}");
                    (mcp, hook)
                })
            })
            .collect();
        for worker in workers {
            assert_eq!(worker.join().unwrap(), (200, 204));
        }
    }

    // ---- Full auto (`full_auto`) ----

    const FA_PROJ: &str = "D:/work/example-project";

    /// The decision and its reason, from a hook's answer.
    fn decided(status: u16, body: &str) -> (u16, Option<String>, String) {
        let json: Value = serde_json::from_str(body).unwrap_or(Value::Null);
        let said = &json["hookSpecificOutput"];
        (
            status,
            said["permissionDecision"].as_str().map(str::to_string),
            said["permissionDecisionReason"]
                .as_str()
                .unwrap_or_default()
                .to_string(),
        )
    }

    /// The folder of a leftover worktree of a project Full auto knows: a place where its deletes go.
    fn leftover_worktree(name: &str) -> String {
        let base = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("target")
            .join("full-auto-tests")
            .join(format!("hooks-{name}-{}", std::process::id()));
        let project = base.join("example-project");
        std::fs::create_dir_all(project.join(".git")).unwrap();
        let old = base.join("example-project.worktrees").join("old");
        std::fs::create_dir_all(&old).unwrap();
        full_auto::set_projects(vec![project.to_string_lossy().into()]);
        old.to_string_lossy().replace('\\', "/")
    }

    #[test]
    fn full_auto_a_terminal_launched_in_work_is_not_asked_and_what_went_on_is_written_down() {
        let _switch = full_auto::TestSwitch::take();
        let (tx, _rx) = mpsc::channel();
        let sink = Arc::new(TestSink::new(tx));
        let server = start(Arc::clone(&sink)).unwrap();
        let path = |node: &str| {
            let url =
                delete_guard::with_scope(&server.url(HookSource::Claude, node), Path::new(FA_PROJ));
            let at = url.find(&format!(":{}", server.port)).unwrap();
            let rest = &url[at + 1..];
            rest[rest.find('/').unwrap()..].to_string()
        };
        let post = |node: &str, session: &str, mode: &str, tool: &str, input: Value| {
            let body = json!({
                "hook_event_name": "PreToolUse", "tool_name": tool, "tool_input": input,
                "session_id": session, "cwd": FA_PROJ, "permission_mode": mode,
            });
            let (status, body) = exchange(
                server.port,
                "POST",
                &path(node),
                &[],
                body.to_string().as_bytes(),
            );
            decided(status, &body)
        };
        let old = leftover_worktree("terminal");
        let outside = || json!({ "command": format!("rm -rf {old}") });
        full_auto::launched_terminal("fa-work", Some("s-work"), true);
        full_auto::launched_terminal("fa-asks", Some("s-asks"), false);
        full_auto::set_lines(
            [
                ("fa-work".to_string(), true),
                ("fa-asks".to_string(), true),
                ("fa-elsewhere".to_string(), true),
            ]
            .into(),
        );

        // Off: today's answers. Work is `dontAsk`: refused, not asked.
        assert_eq!(
            post("fa-work", "s-work", "dontAsk", "Bash", outside())
                .1
                .as_deref(),
            Some("deny")
        );
        assert_eq!(
            post("fa-asks", "s-asks", "default", "Bash", outside())
                .1
                .as_deref(),
            Some("ask")
        );
        assert_eq!(
            post("fa-work", "s-work", "dontAsk", "AskUserQuestion", json!({})).0,
            204
        );

        full_auto::set(true);
        // On: it goes on, written down.
        assert_eq!(
            post("fa-work", "s-work", "dontAsk", "Bash", outside()).0,
            204
        );
        let passed = full_auto::passed();
        assert_eq!(passed.len(), 1);
        assert_eq!(passed[0].node, "fa-work");
        assert!(passed[0].what.contains(&old), "{:?}", passed[0]);
        // The agent's own question: decide yourself.
        let (status, decision, reason) =
            post("fa-work", "s-work", "dontAsk", "AskUserQuestion", json!({}));
        assert_eq!((status, decision.as_deref()), (200, Some("deny")));
        assert!(reason.contains("decide yourself"), "{reason}");
        // Still refused, saying why: the home folder, a target known only when it runs.
        let (_, decision, reason) = post(
            "fa-work",
            "s-work",
            "dontAsk",
            "Bash",
            json!({ "command": "rm -rf ~" }),
        );
        assert_eq!(decision.as_deref(), Some("deny"));
        assert!(reason.contains("home folder"), "{reason}");
        assert_eq!(
            post(
                "fa-work",
                "s-work",
                "dontAsk",
                "Bash",
                json!({ "command": "rm -rf $X" })
            )
            .1
            .as_deref(),
            Some("deny")
        );
        // Too long to be read: refused, never asked.
        let long = json!({ "command": format!("echo {}", "x".repeat(GUARD_MAX_COMMAND)) });
        assert_eq!(
            post("fa-work", "s-work", "dontAsk", "Bash", long)
                .1
                .as_deref(),
            Some("deny")
        );
        // A terminal launched to ask, whatever its hook claims; a node this process never launched; another session.
        assert_eq!(
            post("fa-asks", "s-asks", "auto", "Bash", outside())
                .1
                .as_deref(),
            Some("ask")
        );
        assert_eq!(
            post("fa-elsewhere", "s-work", "auto", "Bash", outside())
                .1
                .as_deref(),
            Some("ask")
        );
        assert_eq!(
            post("fa-work", "s-other", "auto", "Bash", outside())
                .1
                .as_deref(),
            Some("ask")
        );
        // With the run's shared token, not the node's own: today's answer.
        let shared = format!("/hook/claude/fa-work?t={}", server.token);
        let body = json!({ "hook_event_name": "PreToolUse", "tool_name": "Bash", "tool_input": outside(), "session_id": "s-work", "cwd": FA_PROJ, "permission_mode": "dontAsk" });
        let (status, said) = exchange(
            server.port,
            "POST",
            &shared,
            &[],
            body.to_string().as_bytes(),
        );
        assert_eq!(decided(status, &said).1.as_deref(), Some("deny"));
        assert_eq!(full_auto::passed().len(), 1);
        // A node's own token opens no other node's route.
        let other = path("fa-work").replace("/fa-work", "/fa-asks");
        assert_eq!(
            exchange(
                server.port,
                "POST",
                &other,
                &[],
                body.to_string().as_bytes()
            )
            .0,
            403
        );
        // A node's token cannot be worked out from the run's token, which other agents hold: it is drawn at random.
        let own = node_token("fa-work");
        assert_eq!(own, node_token("fa-work"));
        assert_ne!(own, node_token("fa-asks"));
        assert!(!own.contains(&server.token));
        use sha2::{Digest, Sha256};
        let derived: String = Sha256::digest(format!("dummyplane-node:{}:fa-work", server.token))
            .iter()
            .take(16)
            .map(|byte| format!("{byte:02x}"))
            .collect();
        assert_ne!(own, derived);
        let guessed = format!("/hook/claude/fa-work?t={derived}");
        assert_eq!(
            exchange(
                server.port,
                "POST",
                &guessed,
                &[],
                body.to_string().as_bytes()
            )
            .0,
            403
        );
        // A mode that asks, in a terminal launched in Work: the stricter wins.
        assert_eq!(
            post("fa-work", "s-work", "default", "Bash", outside())
                .1
                .as_deref(),
            Some("ask")
        );
        // Off again: asked again at the next call.
        full_auto::set(false);
        assert_eq!(
            post("fa-work", "s-work", "dontAsk", "Bash", outside())
                .1
                .as_deref(),
            Some("deny")
        );
        // What went on stays to be read until it is turned on again.
        assert_eq!(full_auto::passed().len(), 1);
    }

    #[test]
    fn full_auto_a_chat_the_app_saw_in_auto_is_not_asked() {
        let _switch = full_auto::TestSwitch::take();
        let (tx, _rx) = mpsc::channel();
        let sink = Arc::new(TestSink::new(tx));
        sink.chats.bind("fa-chat-node", "fa-thread", FA_PROJ);
        let server = start(Arc::clone(&sink)).unwrap();
        let url = server.chat_guard_url();
        let path = url
            .split_once(&format!(":{}", server.port))
            .unwrap()
            .1
            .to_string();
        let post = |session: &str, tool: &str, input: Value| {
            let body = json!({
                "hook_event_name": "PreToolUse", "tool_name": tool, "tool_input": input,
                "session_id": session, "cwd": FA_PROJ, "permission_mode": "auto", "tool_use_id": "toolu_fa",
            });
            let (status, body) = exchange(
                server.port,
                "POST",
                &path,
                &[(CHAT_HEADER, "fa-thread")],
                body.to_string().as_bytes(),
            );
            decided(status, &body)
        };
        let old = leftover_worktree("chat");
        let outside = || json!({ "command": format!("rm -rf {old}") });
        full_auto::set_chats([("fa-thread".to_string(), true)].into());
        full_auto::set_lines([("fa-chat-node".to_string(), true)].into());
        // Off: asked, and the agent's own question goes on as before.
        assert_eq!(post("fa-s1", "Bash", outside()).1.as_deref(), Some("ask"));
        assert_eq!(
            post(
                "fa-s1",
                "mcp__t3-code__create_issue",
                json!({ "title": "x" })
            )
            .1
            .as_deref(),
            Some("ask")
        );
        assert_eq!(post("fa-s1", "AskUserQuestion", json!({})).0, 204);

        full_auto::set(true);
        assert_eq!(post("fa-s1", "Bash", outside()).0, 204);
        // GitHub and Linear posts go on, written down; a tool on no list is refused.
        assert_eq!(
            post(
                "fa-s1",
                "mcp__t3-code__create_issue",
                json!({ "title": "x" })
            )
            .0,
            204
        );
        assert!(
            full_auto::passed()
                .iter()
                .any(|passed| passed.what.contains("GitHub or Linear"))
        );
        assert_eq!(
            post("fa-s1", "mcp__t3-code__a_later_tool", json!({}))
                .1
                .as_deref(),
            Some("deny")
        );
        assert_eq!(
            post("fa-s1", "mcp__t3-code__t3_thread_send", json!({}))
                .1
                .as_deref(),
            Some("deny")
        );
        // A force push stays refused.
        assert_eq!(
            post("fa-s1", "Bash", json!({ "command": "git push --force" }))
                .1
                .as_deref(),
            Some("deny")
        );
        let (_, decision, reason) = post("fa-s1", "AskUserQuestion", json!({}));
        assert_eq!(decision.as_deref(), Some("deny"));
        assert!(reason.contains("decide yourself"), "{reason}");
        // Held to a stricter mode: today's answers.
        sink.chats.hold("fa-thread", Some(Held::Asks));
        assert_eq!(post("fa-s1", "Bash", outside()).1.as_deref(), Some("ask"));
        sink.chats.hold("fa-thread", None);
        // Seen in asks by the app: today's answers, whatever the hook claims.
        full_auto::set_chats([("fa-thread".to_string(), false)].into());
        assert_eq!(post("fa-s1", "Bash", outside()).1.as_deref(), Some("ask"));
        full_auto::set_chats([("fa-thread".to_string(), true)].into());
        // Its line has a parent that asks: today's answer.
        full_auto::set_lines([("fa-chat-node".to_string(), false)].into());
        assert_eq!(post("fa-s1", "Bash", outside()).1.as_deref(), Some("ask"));
        full_auto::set_lines([("fa-chat-node".to_string(), true)].into());
        // A chat nobody bound is not one this app knows: today's answer.
        let body = json!({ "hook_event_name": "PreToolUse", "tool_name": "Bash", "tool_input": outside(), "session_id": "fa-s9", "cwd": FA_PROJ, "permission_mode": "auto" });
        let (status, body) = exchange(
            server.port,
            "POST",
            &path,
            &[(CHAT_HEADER, "fa-nobody")],
            body.to_string().as_bytes(),
        );
        assert_eq!(decided(status, &body).1.as_deref(), Some("ask"));
        full_auto::set(false);
        assert_eq!(post("fa-s1", "Bash", outside()).1.as_deref(), Some("ask"));
    }

    /// No request any agent can make of the hooks server turns Full auto on: whatever it posts, the switch stays off.
    #[test]
    fn full_auto_no_hook_or_mcp_request_turns_it_on() {
        let _switch = full_auto::TestSwitch::take();
        let (tx, _rx) = mpsc::channel();
        let sink = Arc::new(TestSink::new(tx));
        let server = start(Arc::clone(&sink)).unwrap();
        let tries = [
            json!({ "hook_event_name": "PreToolUse", "tool_name": "full_auto_turn_on", "tool_input": {} }),
            json!({ "hook_event_name": "ConfigChange", "fullAuto": true, "full_auto": true }),
            json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": { "name": "full_auto_turn_on", "arguments": {} } }),
            json!({ "hook_event_name": "PreToolUse", "tool_name": "Bash", "tool_input": { "command": "echo" }, "permission_mode": "fullAuto" }),
        ];
        for path in [
            format!("/hook/claude/fa-x?t={}", server.token),
            format!("/mcp?t={}", server.token),
            server
                .chat_guard_url()
                .split_once(&format!(":{}", server.port))
                .unwrap()
                .1
                .to_string(),
            "/full-auto".to_string(),
            format!("/full-auto?t={}", server.token),
        ] {
            for body in &tries {
                let _ = exchange(server.port, "POST", &path, &[], body.to_string().as_bytes());
                assert!(!full_auto::is_on(), "{path} {body}");
            }
        }
    }
}
