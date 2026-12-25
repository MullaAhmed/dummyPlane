//! Full auto: the person's switch that has agents in auto go on without stopping to ask them (Settings > Agents).
//!
//! Its state is this process's alone: an atomic, off at every start, never written to a file, the database, the
//! settings, the environment or the engine, so nothing an agent writes can turn it on or make it read as on. Only the
//! app's own command turns it on (`commands::full_auto`), after a native dialog of Rust's own that the page cannot
//! answer; anything turns it off.
//!
//! It applies to a call only where both say auto: the hook's own `permission_mode`, and the app's record of the node
//! that this process launched (a terminal in Work, or a chat's terminal view in auto, by the session it was started
//! with; a chat whose thread the app saw in auto and that no stricter mode holds). The stricter wins, and a node this
//! process did not launch gets today's answers whatever the switch says. Each hook reads the switch when it judges, so a
//! change counts from the next call, both ways, in every running agent.
//!
//! While it applies: a recursive delete outside the agent's folder goes on unasked in the few places named for it (the
//! system's temp folder, the agents' scratch files, leftover worktrees), once no link in the tree leads out of it
//! (`tree`), and so do a chat's own browser and the engine's posts to GitHub and Linear; every other question of
//! dummyPlane's becomes the refusal it already gives where nobody can answer; the agent's own question is refused with
//! "decide yourself". What went on is written down here, and in the app's log.

mod keep;
pub mod tree;

#[cfg(test)]
pub(crate) mod frozen_tree;
#[cfg(test)]
mod strict_tests;

pub use keep::keep_for;

#[cfg(test)]
mod tests;

use std::collections::{HashMap, VecDeque};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{LazyLock, Mutex, MutexGuard, OnceLock, PoisonError};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Serialize;
use serde_json::{Value, json};

use crate::worktrees::scratch_files::AtWork;

static ON: AtomicBool = AtomicBool::new(false);
/// How many times Full auto was switched on: a ticket issued before a switch tells it by this count, not by a clock.
static EPOCH: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

/// Full auto's switch count (`EPOCH`).
pub fn epoch() -> u64 {
    EPOCH.load(Ordering::SeqCst)
}
static STATE: LazyLock<Mutex<State>> = LazyLock::new(Default::default);
type Listener = Box<dyn Fn(&Passed) + Send + Sync>;
static LISTENER: OnceLock<Listener> = OnceLock::new();

/// The most calls let through that are kept for the person to read, for each agent: one agent's calls never push
/// another's out.
pub const MOST_PASSED: usize = 500;

/// The tool by which an agent asks the person a question of its own.
pub const QUESTION_TOOL: &str = "AskUserQuestion";

/// What the agent's own question is told while Full auto applies.
pub const DECIDE_YOURSELF: &str = "In dummyPlane, Full auto is on: the user is not asked questions now. Do not ask again: decide yourself with what you have, go on, and say in your answer what you chose and why.";

/// What a question no rule lets through is told while Full auto applies.
const REFUSED_INSTEAD: &str = "dummyPlane refused it instead of asking: Full auto is on, the user is not asked, and this is not something Full auto lets through. Do not retry it or go round it: do the rest of your work, and say what you left out.";

#[derive(Default)]
struct State {
    since: Option<u64>,
    /// A terminal this process launched where Full auto may apply, by the session it was started with.
    terminals: HashMap<String, String>,
    /// A chat's thread, and whether the app saw it run in auto.
    chats: HashMap<String, bool>,
    /// The nodes whose whole line of parents runs in auto, as the app sees them (`set_lines`): a child never gets more than
    /// its parent. A node it does not name gets none.
    lines: HashMap<String, bool>,
    /// The projects dummyPlane knows, as their folders: a delete that holds one is refused.
    projects: Vec<String>,
    /// dummyPlane's own data folders of this run (its data, its programs).
    app_dirs: Vec<String>,
    /// The folders agents are at work in now: another agent's are never deleted under Full auto.
    busy: Vec<String>,
    /// Those agents: whose scratch folder is whose.
    at_work: Vec<AtWork>,
    /// What went through, by agent.
    passed: HashMap<String, VecDeque<Passed>>,
}

/// One call Full auto let through.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Passed {
    /// Milliseconds since 1970.
    pub at: u64,
    /// The node of the agent.
    pub node: String,
    pub tool: String,
    /// What it did, as dummyPlane would have asked it.
    pub what: String,
}

/// What a hook says of a call while Full auto applies.
#[derive(Debug, PartialEq)]
pub enum Judged {
    /// Nothing to say: the call goes on to the agent's own mode.
    Go,
    /// A decision for the hook to give.
    Decide(Value),
    /// It goes on, and what it does is written down.
    Passed(String),
}

fn state() -> MutexGuard<'static, State> {
    STATE.lock().unwrap_or_else(PoisonError::into_inner)
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |time| time.as_millis() as u64)
}

/// Whether Full auto is on in this process.
pub fn is_on() -> bool {
    ON.load(Ordering::SeqCst)
}

/// Since when it is on, in milliseconds since 1970.
pub fn since() -> Option<u64> {
    if is_on() { state().since } else { None }
}

/// Turns it on or off. Only the app's own commands call it (`commands::full_auto`): no MCP tool, hook or page does.
pub(crate) fn set(on: bool) {
    let mut state = state();
    let was = ON.swap(on, Ordering::SeqCst);
    match (was, on) {
        (false, true) => {
            EPOCH.fetch_add(1, Ordering::SeqCst);
            state.since = Some(now_ms());
            state.passed.clear();
            log::warn!("Full auto turned on by the person: agents in auto are no longer asked");
        }
        (true, false) => {
            state.since = None;
            log::info!("Full auto turned off");
        }
        _ => {}
    }
}

/// Who hears each call let through (the app's window), set once at the start.
pub fn listen(listener: impl Fn(&Passed) + Send + Sync + 'static) {
    let _ = LISTENER.set(Box::new(listener));
}

/// A terminal this process launches: `in_scope` when its mode runs commands unasked (Work, or a chat's auto carried into
/// its terminal view) and it is no Decider, Fleet nor Manager; `session` the session it is started with.
pub fn launched_terminal(node: &str, session: Option<&str>, in_scope: bool) {
    let mut state = state();
    match session.filter(|session| in_scope && !session.is_empty()) {
        Some(session) => state
            .terminals
            .insert(node.to_string(), session.to_string()),
        None => state.terminals.remove(node),
    };
}

/// A terminal's process ended.
pub fn ended_terminal(node: &str) {
    state().terminals.remove(node);
}

/// The mode the app saw each chat's thread run in, as the engine reports it: the whole list, which replaces the last.
pub fn set_chats(chats: HashMap<String, bool>) {
    state().chats = chats;
}

/// Which nodes have their whole line of parents in auto, and are no Decider, Fleet nor Manager: the whole list.
pub fn set_lines(lines: HashMap<String, bool>) {
    state().lines = lines;
}

/// The folders agents are at work in now, as the app sees them: the whole list.
pub fn set_busy(busy: Vec<String>) {
    state().busy = busy;
}

/// The agents at work now, as the app sees them: the whole list.
pub fn set_at_work(at_work: Vec<AtWork>) {
    state().at_work = at_work;
}

pub(super) fn agents_at_work() -> Vec<AtWork> {
    state().at_work.clone()
}

/// The projects dummyPlane knows, by their folders.
pub fn set_projects(projects: Vec<String>) {
    state().projects = projects;
}

/// dummyPlane's own data folders of this run.
pub fn set_app_dirs(dirs: Vec<String>) {
    state().app_dirs = dirs;
}

/// The projects and the app's data folders this run was told of (`keep::keep_for` reads them).
pub(super) fn known_folders() -> (Vec<String>, Vec<String>, Vec<String>) {
    let state = state();
    (
        state.projects.clone(),
        state.app_dirs.clone(),
        state.busy.clone(),
    )
}

/// Whether Full auto applies to a terminal's call, `json` the hook's body.
/// `bound`: the call came with the node's own token, not the run's shared one.
pub fn terminal_applies(node: &str, json: &Value, bound: bool) -> bool {
    if !bound || !is_on() || !matches!(json["permission_mode"].as_str(), Some("auto" | "dontAsk")) {
        return false;
    }
    let session = json["session_id"].as_str().unwrap_or_default();
    let state = state();
    state.lines.get(node) == Some(&true)
        && state
            .terminals
            .get(node)
            .is_some_and(|launched| !session.is_empty() && launched == session)
}

/// Whether Full auto applies to a chat's call: `chat` the thread the call was pinned to, `node` the node it is bound to,
/// `held` a stricter mode holds it.
pub fn chat_applies(chat: Option<&str>, node: &str, held: bool, json: &Value) -> bool {
    if !is_on() || held || json["permission_mode"].as_str() != Some("auto") {
        return false;
    }
    let state = state();
    state.lines.get(node) == Some(&true)
        && chat.is_some_and(|chat| state.chats.get(chat) == Some(&true))
}

/// An agent's words as a line can show them: no control character, nothing that turns the text's direction.
pub fn shown(text: &str) -> String {
    text.chars()
        .map(|c| {
            let bidi = matches!(c, '\u{200e}' | '\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}' | '\u{061c}');
            if c.is_control() || bidi { ' ' } else { c }
        })
        .collect()
}

/// Writes down a call let through, and tells the app.
pub fn note(node: &str, tool: &str, what: &str) -> Passed {
    let passed = Passed {
        at: now_ms(),
        node: node.to_string(),
        tool: shown(tool),
        what: shown(what),
    };
    log::info!(
        "Full auto let a call of {node} through ({tool}): {}",
        passed.what
    );
    {
        let mut state = state();
        let ring = state.passed.entry(node.to_string()).or_default();
        if ring.len() >= MOST_PASSED {
            ring.pop_front();
        }
        ring.push_back(passed.clone());
    }
    if let Some(listener) = LISTENER.get() {
        listener(&passed);
    }
    passed
}

/// The calls let through since it was turned on, the oldest first.
pub fn passed() -> Vec<Passed> {
    let mut all: Vec<Passed> = state().passed.values().flatten().cloned().collect();
    all.sort_by_key(|passed| passed.at);
    all
}

/// A refusal for the hook to give.
pub fn deny(reason: &str) -> Value {
    json!({
        "hookSpecificOutput": {
            "hookEventName": "PreToolUse",
            "permissionDecision": "deny",
            "permissionDecisionReason": reason,
        }
    })
}

/// What the agent's own question to the person gets back, if this call is one.
pub fn question(json: &Value) -> Option<Value> {
    (json["tool_name"].as_str() == Some(QUESTION_TOOL)).then(|| deny(DECIDE_YOURSELF))
}

/// A question left in a decision becomes a refusal: while Full auto applies, nothing asks the person.
pub fn refuse_asks(decision: &mut Value) {
    let said = &mut decision["hookSpecificOutput"];
    if said["permissionDecision"] != "ask" {
        return;
    }
    let why = said["permissionDecisionReason"]
        .as_str()
        .unwrap_or_default()
        .to_string();
    // The guard's mark is the app's, not words for the agent.
    let why = why
        .strip_prefix(super::delete_guard::GUARD_MARKER)
        .map(str::trim_start)
        .unwrap_or(&why);
    said["permissionDecisionReason"] = json!(format!("{why} {REFUSED_INSTEAD}").trim().to_string());
    said["permissionDecision"] = json!("deny");
}

/// The answer of a hook while Full auto applies: a decision with no question in it, or none (the call goes on).
pub fn answer_of(judged: Judged, node: &str, tool: &str) -> Option<Value> {
    match judged {
        Judged::Go => None,
        Judged::Passed(what) => {
            note(node, tool, &what);
            None
        }
        Judged::Decide(mut decision) => {
            refuse_asks(&mut decision);
            Some(decision)
        }
    }
}

/// Held by every test that turns the switch: they would otherwise race on it.
#[cfg(test)]
pub(crate) static TEST_LOCK: Mutex<()> = Mutex::new(());

/// The switch held for a test, from a start: off, nothing launched, nothing written down. Off again when it ends.
#[cfg(test)]
pub(crate) struct TestSwitch(#[allow(dead_code)] MutexGuard<'static, ()>);

#[cfg(test)]
impl TestSwitch {
    pub(crate) fn take() -> Self {
        let held = TEST_LOCK.lock().unwrap_or_else(PoisonError::into_inner);
        ON.store(false, Ordering::SeqCst);
        *state() = State::default();
        TestSwitch(held)
    }
}

#[cfg(test)]
impl Drop for TestSwitch {
    fn drop(&mut self) {
        ON.store(false, Ordering::SeqCst);
        *state() = State::default();
    }
}
