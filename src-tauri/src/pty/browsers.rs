//! What a paired browser may type into a terminal, and when. A browser that types can press any key a dialog on the
//! screen waits for, and some dialogs are the person's to answer at the PC alone: the delete guard's question, a change
//! to their Claude setup, what an agent's CLI asks before its session opens. So every key, paste and interrupt of a
//! browser's passes the one `Gate` of its terminal, which is shut from before such a question is on the screen until it
//! is known to be answered. A doubt shuts it.
//!
//! - **Before it is asked.** Claude asks us before it asks the person (its `PreToolUse` hook), and our add-on tells of
//!   the questions the hook does not hear and holds Claude's dialog back until it was answered here (`guard_addon`). The
//!   gate shuts under the lock a browser's keys are written under: none is written once the question exists. A question
//!   the add-on cannot tell of is refused, whatever it heard before.
//! - **Keys on their way.** What a browser wrote just before is given time to be read by Claude, as text for its prompt,
//!   before the dialog shows (`Gate::ask` says how long to hold it back).
//! - **Whose word counts.** The add-on says hello from inside Claude's own process. Which process is at the other end of
//!   the connection is Windows' to say (`peer`), and only the terminal's own agent is given a key, kept in its memory and
//!   ours and written nowhere. The gate opens once the add-on has shown that key: it knows then that it was heard, in
//!   whatever order and however late the two are answered.
//! - **Until it is answered.** Once the call is over, Yes or No, the add-on says so with its key, and Claude's own record
//!   must have left "waiting" too. Nothing else opens it: no hook, whose address is in a file, no line of the
//!   transcript, no turn's end. While what was allowed runs, the gate stays shut.
//! - **Typed for another screen.** `turn` changes each time the gate shuts or opens, and at each ordinary question, and
//!   no turn is ever used twice, by this gate or another. What a browser typed carries the turn it saw, and is dropped
//!   under another one: keys held up on the way never answer what came since.
//! - **Any other dialog.** Claude asks things of its own that nobody tells us of ("Make auto mode your default?"). Its
//!   record of the session (`<config>/sessions/<pid>.json`) says when a dialog holds the keys: the gate is shut then too.
//!   The record is some half a second behind the screen, so a session that opens is given `SETTLE` for the dialogs it
//!   shows as it does.
//! - **One session of one process.** An agent runs in a shell and may be started there again, which asks its first
//!   questions again: a key counts for the process it was given to, as long as it runs, and so do its questions.
//!
//! What cannot be known is in docs/design/web-access.md, "Terminals".

use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::Mutex;
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{Duration, Instant};

use serde_json::Value;

use super::shell::Agent;
use super::watch::{self, Proc};
use crate::error::AppResult;
use crate::process::Alive;
use crate::sync::lock;

/// How long a browser's last key is given to be read before a question may show.
const QUIET: Duration = Duration::from_millis(1500);
/// A key older than this was read long ago.
const TYPED_LATELY: Duration = Duration::from_secs(60);
/// The least a question is held back after a key: Claude comes back to ask again, and reads what waits as it does.
const AGAIN: Duration = Duration::from_millis(250);
/// How long after a Claude's session opened its own late dialogs may still come (0.4 s after, on 2.1.358).
const SETTLE: Duration = Duration::from_secs(3);

/// A turn no gate has used: a terminal started again under the same name takes nothing typed for the one before.
fn next_turn() -> u32 {
    static NEXT: AtomicU32 = AtomicU32::new(1);
    NEXT.fetch_add(1, Ordering::Relaxed)
}

/// Whether browsers may type into a terminal at all.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum Kind {
    /// A plain shell. dummyPlane asks nothing there, and a browser that types into it can run anything anyway.
    Free,
    /// An agent that says when its session is open and tells of its questions, tried so on the real CLI.
    Agent,
    /// Any other: what it asks cannot be told from the rest, or was never tried.
    #[default]
    View,
}

impl Kind {
    pub fn of(agent: Agent) -> Self {
        match agent {
            Agent::Shell => Self::Free,
            Agent::Claude => Self::Agent,
            _ => Self::View,
        }
    }
}

/// Why a browser may not type now.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Held {
    /// Never in this kind of terminal.
    View,
    /// Its session is not known to be open: it starts, it has left, or it cannot say so (an older Claude Code).
    Starting,
    /// A question waits for the person at the PC, or what they allowed still runs.
    Question,
    /// A dialog of the agent's own holds the keys, and what it asks is not known.
    Dialog,
}

/// Whether browsers may type, and the turn what they type must carry.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Standing {
    pub turn: u32,
    pub held: Option<Held>,
}

/// A question about a call, which only the person at the PC answers.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Question {
    /// The call's `tool_use_id`. None: its end cannot be told, and the gate stays shut as long as its agent runs.
    pub id: Option<String>,
    /// The process that asks, where it is known.
    pub by: Option<u32>,
}

impl Question {
    /// Of a hook's body, or the add-on's.
    pub fn of(json: &Value, by: Option<u32>) -> Self {
        let id = json["tool_use_id"].as_str().map(str::to_string);
        Self { id, by }
    }
}

/// A question that waits.
struct Waiting {
    question: Question,
    /// Its asker, held: the question goes with it. None for one that is not known, whose question stays.
    asker: Option<Alive>,
    /// Its agent said that the call is over.
    over: bool,
}

/// An agent's process that said hello.
struct Session {
    pid: u32,
    process: Alive,
    /// What only this process and this gate know.
    key: String,
    /// Claude's own record of the session. None for a test's.
    record: Option<PathBuf>,
    /// Since when it is known to be past its first questions, and to know that it was heard.
    open: Option<Instant>,
}

#[derive(Default)]
struct State {
    kind: Kind,
    /// Those that run in the terminal: one, but for a second Claude started beside the first.
    sessions: Vec<Session>,
    questions: Vec<Waiting>,
    /// A browser's last key.
    typed: Option<Instant>,
    said: Option<Held>,
    turn: u32,
}

pub struct Gate(Mutex<State>);

impl Gate {
    pub fn new(kind: Kind) -> Self {
        let said = match kind {
            Kind::Free => None,
            Kind::Agent => Some(Held::Starting),
            Kind::View => Some(Held::View),
        };
        Self(Mutex::new(State {
            kind,
            said,
            turn: next_turn(),
            ..State::default()
        }))
    }

    pub fn standing(&self) -> Standing {
        lock(&self.0).standing()
    }

    /// Writes what a browser typed under `turn`, if it may still: `may` asks for its right. The gate cannot shut while
    /// `write` runs, so it is to be short. Otherwise, why not.
    pub fn write(
        &self,
        turn: u32,
        may: &dyn Fn() -> bool,
        write: impl FnOnce() -> AppResult<()>,
    ) -> AppResult<Result<(), Standing>> {
        let mut state = lock(&self.0);
        let now = state.standing();
        if now.held.is_some() || now.turn != turn || !may() {
            return Ok(Err(now));
        }
        state.typed = Some(Instant::now());
        let done = write();
        state.typed = Some(Instant::now());
        done.map(Ok)
    }

    /// `question` is about to be asked: nothing of a browser's is written from here on. How long to hold it back first;
    /// whoever asks then comes and says so again, until there is nothing left to wait for.
    pub fn ask(&self, question: Question) -> Duration {
        let mut state = lock(&self.0);
        if state.kind != Kind::Agent {
            return Duration::ZERO;
        }
        // The same call of another process is another question: neither ends the other's.
        let known = question.id.is_some()
            && (state.questions.iter()).any(|waiting| waiting.question == question);
        if !known {
            state.questions.push(Waiting {
                asker: question.by.and_then(Alive::of),
                question,
                over: false,
            });
            state.standing();
        }
        state.left_to_read(known)
    }

    /// An ordinary question, a browser's to answer too, is about to show: what was typed before it is no answer to it.
    /// How long to hold it back, once.
    pub fn ask_plainly(&self) -> Duration {
        let mut state = lock(&self.0);
        state.turn = next_turn();
        state.left_to_read(false)
    }

    /// The process `pid` of the terminal's agent says that its session is open, past whatever it asks as it starts: the
    /// key it is to say everything else with, the same one each time it says so. `record`: a Claude's own.
    pub fn hello(&self, pid: u32, record: Option<PathBuf>) -> Option<String> {
        let mut state = lock(&self.0);
        if state.kind != Kind::Agent {
            return None;
        }
        state.forget_those_that_left();
        if let Some(there) = state.sessions.iter().find(|session| session.pid == pid) {
            return Some(there.key.clone());
        }
        let key = uuid::Uuid::new_v4().simple().to_string();
        state.sessions.push(Session {
            pid,
            process: Alive::of(pid)?,
            key: key.clone(),
            record,
            open: None,
        });
        state.standing();
        Some(key)
    }

    /// The agent shows the key it was given: it knows that it was heard, and browsers may type from here on. False for a
    /// key of nobody's that runs.
    pub fn heard(&self, key: &str) -> bool {
        let mut state = lock(&self.0);
        let Some(session) = state.session_of(key) else {
            return false;
        };
        // Said again within one process (`/clear`), it is not new.
        session.open.get_or_insert_with(Instant::now);
        state.standing();
        true
    }

    /// The agent whose `key` it is says that its call `id` is over: allowed and run, or refused.
    pub fn over(&self, id: &str, key: &str) -> bool {
        let mut state = lock(&self.0);
        let Some(pid) = state.session_of(key).map(|session| session.pid) else {
            return false;
        };
        for waiting in &mut state.questions {
            let of_it = waiting.question.by.is_none_or(|by| by == pid);
            waiting.over |= of_it && waiting.question.id.as_deref() == Some(id);
        }
        state.standing();
        true
    }
}

impl State {
    fn forget_those_that_left(&mut self) {
        self.sessions.retain(|session| session.process.runs());
        self.questions
            .retain(|waiting| waiting.asker.as_ref().is_none_or(Alive::runs));
    }

    fn session_of(&mut self, key: &str) -> Option<&mut Session> {
        (self.sessions.iter_mut()).find(|session| session.key == key && session.process.runs())
    }

    /// How long a browser's last key is still given to be read; at least `AGAIN` the first time, for one of late.
    fn left_to_read(&self, again: bool) -> Duration {
        let Some(past) = self.typed.map(|typed| typed.elapsed()) else {
            return Duration::ZERO;
        };
        let left = QUIET.saturating_sub(past);
        if again || past > TYPED_LATELY {
            left
        } else {
            left.max(AGAIN)
        }
    }

    fn standing(&mut self) -> Standing {
        let held = match self.kind {
            Kind::Free => None,
            Kind::View => Some(Held::View),
            Kind::Agent => self.of_agent(),
        };
        if held != self.said {
            self.said = held;
            self.turn = next_turn();
        }
        Standing {
            turn: self.turn,
            held,
        }
    }

    fn of_agent(&mut self) -> Option<Held> {
        self.forget_those_that_left();
        let said: Vec<Said> = self.sessions.iter().map(Session::says).collect();
        // Its record still has it waiting: for the next question, or it is a little behind.
        let waits = said
            .iter()
            .any(|said| matches!(said, Said::Asks | Said::Dialog | Said::Unknown));
        self.questions.retain(|waiting| !waiting.over || waits);
        if self.sessions.is_empty() || self.sessions.iter().any(|session| session.open.is_none()) {
            return Some(Held::Starting);
        }
        if !self.questions.is_empty() {
            return Some(Held::Question);
        }
        if said.contains(&Said::Unknown) || (self.sessions.iter()).any(|session| session.settles())
        {
            return Some(Held::Starting);
        }
        said.contains(&Said::Dialog).then_some(Held::Dialog)
    }
}

/// What Claude's record says of the dialogs on its screen.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Said {
    None,
    /// An ordinary approval or a question to the person (`AskUserQuestion`), theirs from a browser too; or one of the
    /// PC's, which we were told of.
    Asks,
    /// One of Claude's own.
    Dialog,
    /// It cannot be read, or is an older Claude Code's, which does not say.
    Unknown,
}

impl Session {
    /// Whether late dialogs of its start may still come. Without a record there is nothing to be behind.
    fn settles(&self) -> bool {
        self.record.is_some() && self.open.is_none_or(|since| since.elapsed() < SETTLE)
    }

    fn says(&self) -> Said {
        let Some(record) = &self.record else {
            return Said::None;
        };
        // Read while Claude writes it: once more, then it is a doubt.
        let read = || serde_json::from_slice::<Value>(&std::fs::read(record).ok()?).ok();
        let said = read().or_else(|| {
            std::thread::sleep(Duration::from_millis(5));
            read()
        });
        let Some(said) = said else {
            return Said::Unknown;
        };
        match (said["status"].as_str(), said["waitingFor"].as_str()) {
            // `shell`: at rest, with a command of its own still running behind it.
            (Some("idle" | "busy" | "shell"), _) => Said::None,
            (Some("waiting"), Some("permission prompt" | "input needed")) => Said::Asks,
            (Some(_), _) => Said::Dialog,
            (None, _) => Said::Unknown,
        }
    }
}

/// The agent's processes in the shell `root`. Those with its name, else all the shell runs: npm starts Codex and Gemini
/// by a `node`. A shell in it is looked through, and nothing else is: what the agent itself starts is not its.
pub fn agent_under(procs: &[Proc], root: u32, agent: Agent) -> Vec<u32> {
    let mut found = Vec::new();
    let mut seen = HashSet::from([root]);
    let mut shells = vec![root];
    while let Some(shell) = shells.pop() {
        for child in procs.iter().filter(|proc| proc.parent == shell) {
            if !seen.insert(child.pid) {
                continue;
            }
            if watch::is_shell(&child.name) {
                shells.push(child.pid);
            } else {
                found.push((child.pid, watch::agent_named(&child.name) == Some(agent)));
            }
        }
    }
    let named = found.iter().any(|(_, named)| *named);
    found
        .into_iter()
        .filter(|(_, is_named)| *is_named || !named)
        .map(|(pid, _)| pid)
        .collect()
}

#[cfg(test)]
mod tests {
    use std::cell::Cell;
    use std::path::Path;

    use serde_json::json;

    use super::*;

    /// A process that runs until it is told to stop.
    struct Agents(std::process::Child);

    impl Agents {
        fn new() -> Self {
            let mut command = if cfg!(windows) {
                let mut command = std::process::Command::new("cmd");
                command.args(["/d", "/q", "/k"]);
                command
            } else {
                std::process::Command::new("cat")
            };
            let command = command
                .stdin(std::process::Stdio::piped())
                .stdout(std::process::Stdio::null());
            Self(command.spawn().unwrap())
        }
        fn pid(&self) -> u32 {
            self.0.id()
        }
        fn stop(&mut self) {
            self.0.kill().unwrap();
            self.0.wait().unwrap();
        }
    }

    impl Drop for Agents {
        fn drop(&mut self) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }

    /// Hello, and the key shown.
    fn opens(gate: &Gate, agent: &Agents, record: Option<&Path>) -> String {
        let key = gate.hello(agent.pid(), record.map(Path::to_path_buf));
        let key = key.expect("a key");
        assert!(gate.heard(&key));
        key
    }

    fn open_gate(agent: &Agents) -> (Gate, String) {
        let gate = Gate::new(Kind::Agent);
        let key = opens(&gate, agent, None);
        assert_eq!(gate.standing().held, None);
        (gate, key)
    }

    fn question(id: &str) -> Question {
        Question {
            id: Some(id.into()),
            by: None,
        }
    }

    fn asked_by(id: &str, agent: &Agents) -> Question {
        Question {
            by: Some(agent.pid()),
            ..question(id)
        }
    }

    /// Whether what was typed under `turn` was written.
    fn types(gate: &Gate, turn: u32) -> bool {
        let written = Cell::new(false);
        let done = gate.write(turn, &|| true, || {
            written.set(true);
            Ok(())
        });
        assert_eq!(done.unwrap().is_ok(), written.get());
        written.get()
    }

    #[test]
    fn a_shell_takes_keys_and_an_agent_but_claude_never_does() {
        let shell = Gate::new(Kind::of(Agent::Shell));
        assert!(types(&shell, shell.standing().turn));
        assert_eq!(Kind::of(Agent::Claude), Kind::Agent);
        for agent in [
            Agent::Codex,
            Agent::Gemini,
            Agent::Qwen,
            Agent::Grok,
            Agent::Opencode,
            Agent::Aider,
            Agent::Cursor,
            Agent::Ollama,
            Agent::Custom,
        ] {
            let gate = Gate::new(Kind::of(agent));
            assert_eq!(gate.standing().held, Some(Held::View));
            assert_eq!(gate.hello(std::process::id(), None), None);
            assert!(!types(&gate, gate.standing().turn), "{agent:?}");
        }
    }

    #[test]
    fn an_agent_takes_keys_once_it_is_open_and_as_long_as_it_runs() {
        let gate = Gate::new(Kind::Agent);
        let before = gate.standing();
        assert_eq!(before.held, Some(Held::Starting));
        assert!(!types(&gate, before.turn));
        let mut agent = Agents::new();
        let key = opens(&gate, &agent, None);
        let open = gate.standing();
        assert!(!types(&gate, before.turn), "typed while it started");
        assert!(types(&gate, open.turn));
        // It left, and another is started in the same shell: that one asks its first questions again.
        agent.stop();
        assert_eq!(gate.standing().held, Some(Held::Starting));
        assert!(!types(&gate, open.turn));
        assert!(!gate.heard(&key), "the key of one that left");
        let next = Agents::new();
        opens(&gate, &next, None);
        assert!(!types(&gate, open.turn) && types(&gate, gate.standing().turn));
        // A second one beside it: shut until that one is past its own first questions.
        let beside = Agents::new();
        let key = gate.hello(beside.pid(), None).unwrap();
        assert_eq!(gate.standing().held, Some(Held::Starting));
        assert!(gate.heard(&key));
        assert_eq!(gate.standing().held, None);
        // No process of that number.
        assert_eq!(gate.hello(0, None), None);
    }

    /// The hello and its answer, lost or late at each step: the gate opens only once the agent has shown its key.
    #[test]
    fn it_never_opens_before_the_agent_knows_that_it_was_heard() {
        let agent = Agents::new();
        let gate = Gate::new(Kind::Agent);
        let first = gate.hello(agent.pid(), None).unwrap();
        // Its answer was lost: nothing opens, and the question that comes shuts it all the same.
        assert_eq!(gate.standing().held, Some(Held::Starting));
        assert!(!gate.heard("") && !gate.heard("another"));
        gate.ask(asked_by("one", &agent));
        // It says hello again, and is given the same key; the word of before arrives only now.
        assert_eq!(gate.hello(agent.pid(), None).as_ref(), Some(&first));
        assert!(gate.heard(&first));
        assert_eq!(gate.standing().held, Some(Held::Question));
        assert!(gate.heard(&first), "late, and twice");
        assert_eq!(gate.standing().held, Some(Held::Question));
        assert!(gate.over("one", &first));
        assert_eq!(gate.standing().held, None);
    }

    #[test]
    fn nothing_is_typed_from_a_question_on_until_it_is_answered() {
        let mut agent = Agents::new();
        let (gate, key) = open_gate(&agent);
        let before = gate.standing().turn;
        assert_eq!(gate.ask(question("one")), Duration::ZERO);
        assert_eq!(gate.ask(asked_by("two", &agent)), Duration::ZERO);
        let held = gate.standing();
        assert_eq!(held.held, Some(Held::Question));
        assert!(!types(&gate, before) && !types(&gate, held.turn));
        assert!(gate.over("one", &key) && gate.over("another", &key));
        assert_eq!(gate.standing(), held, "one still waits");
        // A program that has no key, and an agent that speaks of another's call.
        let beside = Agents::new();
        let other = opens(&gate, &beside, None);
        assert!(!gate.over("two", "") && !gate.over("two", "guessed"));
        assert!(gate.over("two", &other));
        assert_eq!(gate.standing().held, Some(Held::Question));
        gate.over("two", &key);
        let after = gate.standing();
        assert_eq!(after.held, None);
        // Keys that were on their way while it was asked and answered.
        assert!(!types(&gate, before) && !types(&gate, held.turn));
        assert!(types(&gate, after.turn));
        // A question whose end nobody can tell shuts it until the agent leaves.
        gate.ask(Question {
            id: None,
            by: Some(agent.pid()),
        });
        opens(&gate, &agent, None);
        assert_eq!(gate.standing().held, Some(Held::Question));
        agent.stop();
        assert_eq!(gate.standing().held, None, "the other one goes on");
    }

    /// A question of a process that asks the same as Claude, and leaves, takes nothing of Claude's with it.
    #[test]
    fn a_question_asked_twice_is_each_asker_s_own() {
        let agent = Agents::new();
        let (gate, key) = open_gate(&agent);
        let mut other = Agents::new();
        gate.ask(asked_by("one", &other));
        gate.ask(asked_by("one", &agent));
        other.stop();
        assert_eq!(gate.standing().held, Some(Held::Question));
        gate.over("one", &key);
        assert_eq!(gate.standing().held, None);
    }

    #[test]
    fn the_end_of_a_call_counts_once_claude_s_record_has_left_waiting() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("1.json");
        let says = |record: Value| std::fs::write(&file, record.to_string()).unwrap();
        says(json!({ "status": "idle" }));
        let agent = Agents::new();
        let gate = Gate::new(Kind::Agent);
        let key = opens(&gate, &agent, Some(&file));
        lock(&gate.0).sessions[0].open = Some(Instant::now() - SETTLE);
        gate.ask(asked_by("one", &agent));
        says(json!({ "status": "waiting", "waitingFor": "permission prompt" }));
        gate.over("one", &key);
        assert_eq!(gate.standing().held, Some(Held::Question));
        std::fs::write(&file, "{").unwrap();
        assert_eq!(gate.standing().held, Some(Held::Question));
        says(json!({ "status": "busy" }));
        assert_eq!(gate.standing().held, None);
        // Its record alone says nothing of a question that waits.
        gate.ask(asked_by("two", &agent));
        assert_eq!(gate.standing().held, Some(Held::Question));
    }

    #[test]
    fn a_turn_is_never_used_twice_and_changes_with_an_ordinary_question() {
        let (one, two) = (Gate::new(Kind::Free), Gate::new(Kind::Free));
        assert_ne!(one.standing().turn, two.standing().turn);
        let agent = Agents::new();
        let (gate, _) = open_gate(&agent);
        let before = gate.standing();
        assert!(types(&gate, before.turn));
        assert!(gate.ask_plainly() > Duration::from_millis(1000));
        let after = gate.standing();
        assert_eq!(after.held, None, "a browser may answer it");
        assert!(!types(&gate, before.turn) && types(&gate, after.turn));
    }

    #[test]
    fn a_dialog_of_claude_s_own_shuts_it_and_a_record_that_does_not_say() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("1.json");
        let says = |record: Value| std::fs::write(&file, record.to_string()).unwrap();
        says(json!({ "status": "idle" }));
        let agent = Agents::new();
        let gate = Gate::new(Kind::Agent);
        opens(&gate, &agent, Some(&file));
        let held = || gate.standing().held;
        assert_eq!(
            held(),
            Some(Held::Starting),
            "its late dialogs may still come"
        );
        lock(&gate.0).sessions[0].open = Some(Instant::now() - SETTLE);
        assert_eq!(held(), None);
        // Said again within the same session: it is not new.
        opens(&gate, &agent, Some(&file));
        assert_eq!(held(), None);
        let turn = gate.standing().turn;
        for (record, wanted) in [
            (json!({ "status": "busy" }), None),
            (json!({ "status": "shell" }), None),
            (
                json!({ "status": "waiting", "waitingFor": "dialog open" }),
                Some(Held::Dialog),
            ),
            (
                json!({ "status": "waiting", "waitingFor": "permission prompt" }),
                None,
            ),
            (
                json!({ "status": "waiting", "waitingFor": "input needed" }),
                None,
            ),
            (
                json!({ "status": "waiting", "waitingFor": "something new" }),
                Some(Held::Dialog),
            ),
            (json!({ "status": "waiting" }), Some(Held::Dialog)),
            (json!({ "status": "another" }), Some(Held::Dialog)),
            (json!({ "pid": 1 }), Some(Held::Starting)),
        ] {
            says(record.clone());
            assert_eq!(held(), wanted, "{record}");
        }
        says(json!({ "status": "idle" }));
        assert!(!types(&gate, turn), "typed before the dialog");
        std::fs::write(&file, "{").unwrap();
        assert_eq!(held(), Some(Held::Starting));
        std::fs::remove_file(&file).unwrap();
        assert_eq!(held(), Some(Held::Starting));
    }

    #[test]
    fn a_question_waits_for_the_keys_before_it() {
        let agent = Agents::new();
        let (gate, key) = open_gate(&agent);
        assert!(types(&gate, gate.standing().turn));
        let first = gate.ask(question("one"));
        assert!(
            first > Duration::from_millis(1000) && first <= QUIET,
            "{first:?}"
        );
        // Said again once it waited: there is nothing left.
        std::thread::sleep(first);
        assert_eq!(gate.ask(question("one")), Duration::ZERO);
        // Keys of a few seconds ago: Claude comes back once all the same.
        gate.over("one", &key);
        lock(&gate.0).typed = Some(Instant::now() - Duration::from_secs(5));
        assert_eq!(gate.ask(question("two")), AGAIN);
        assert_eq!(gate.ask(question("two")), Duration::ZERO);
    }

    /// Browsers that type without a pause against questions that come and go: no key is written while one waits.
    #[test]
    fn no_key_is_written_while_a_question_waits() {
        use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
        let agent = Agents::new();
        let (gate, key) = open_gate(&agent);
        let (asked, over) = (AtomicBool::new(false), AtomicBool::new(false));
        let (written, late) = (AtomicUsize::new(0), AtomicUsize::new(0));
        std::thread::scope(|threads| {
            for _ in 0..4 {
                threads.spawn(|| {
                    while !over.load(Ordering::SeqCst) {
                        let turn = gate.standing().turn;
                        let done = gate.write(turn, &|| true, || {
                            late.fetch_add(asked.load(Ordering::SeqCst).into(), Ordering::SeqCst);
                            written.fetch_add(1, Ordering::SeqCst);
                            Ok(())
                        });
                        done.unwrap().ok();
                    }
                });
            }
            for n in 0..2000 {
                gate.ask(question(&n.to_string()));
                // From here on Claude may have the answer "ask".
                asked.store(true, Ordering::SeqCst);
                std::thread::yield_now();
                asked.store(false, Ordering::SeqCst);
                gate.over(&n.to_string(), &key);
            }
            over.store(true, Ordering::SeqCst);
        });
        assert_eq!(late.load(Ordering::SeqCst), 0);
        assert!(written.load(Ordering::SeqCst) > 0);
    }

    #[test]
    fn a_right_taken_away_counts_from_the_next_key_on() {
        let gate = Gate::new(Kind::Free);
        let turn = gate.standing().turn;
        let done = gate.write(turn, &|| false, || panic!("written"));
        assert!(done.unwrap().is_err());
    }

    #[test]
    fn the_agent_is_found_under_its_shell() {
        let proc = |pid, parent, name: &str| Proc {
            pid,
            parent,
            name: name.into(),
        };
        let procs = [
            proc(10, 1, "powershell"),
            proc(11, 10, "claude"),
            proc(12, 11, "node"),
            proc(13, 10, "notepad"),
            proc(20, 1, "cmd"),
            proc(21, 20, "cmd"),
            proc(22, 21, "node"),
            proc(30, 1, "powershell"),
        ];
        assert_eq!(agent_under(&procs, 10, Agent::Claude), [11]);
        // npm's Codex: a script of the shell's that starts a node.
        assert_eq!(agent_under(&procs, 20, Agent::Codex), [22]);
        assert!(agent_under(&procs, 30, Agent::Claude).is_empty());
    }
}
