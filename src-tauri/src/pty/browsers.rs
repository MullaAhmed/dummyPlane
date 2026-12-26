//! What a paired browser may type into a terminal, and when. A browser that types can press any key a dialog on the
//! screen waits for, and some dialogs are the person's to answer at the PC alone: the delete guard's question, a change
//! to their Claude setup, what an agent's CLI asks before its session opens. So every key, paste and interrupt of a
//! browser's passes the one `Gate` of its terminal, which is shut from before such a question is on the screen until it
//! is known to be answered. A doubt shuts it.
//!
//! - **Before it is asked.** Claude asks us before it asks the person (its `PreToolUse` hook), and our add-on tells of
//!   the questions the hook does not hear and holds Claude's dialog back until it was answered here (`guard_addon`). The
//!   gate shuts under the lock a browser's keys are written under: none is written once the question exists.
//! - **Keys on their way.** What a browser wrote just before is given time to be read by Claude, as text for its prompt,
//!   before the dialog shows (`Gate::ask` says how long to hold it back).
//! - **Until it is answered.** Yes: the call's `PostToolUse` hook, by its id. No: Claude sends no hook, and writes the
//!   call's result into the conversation's transcript, by its id. Nothing else opens it: a turn's end or a new prompt may
//!   be another agent's of the same session. While what was allowed runs, the gate stays shut.
//! - **Typed for another screen.** Each time the gate shuts or opens, `turn` goes up. What a browser typed carries the
//!   turn it saw, and is dropped under another one: keys held up on the way never answer what came since.
//! - **Any other dialog.** Claude asks things of its own that nobody tells us of ("Make auto mode your default?"). Its
//!   record of the session (`<config>/sessions/<pid>.json`) says when a dialog holds the keys: the gate is shut then too.
//!   The record is some half a second behind the screen, so a session that opens is given `SETTLE` for the dialogs it
//!   shows as it does.
//! - **One session of one process.** An agent runs in a shell and may be started there again, which asks its first
//!   questions again: the gate is open for the process that said it was past them, as long as it runs.
//!
//! What cannot be known is in docs/design/web-access.md, "Terminals".

use std::collections::HashSet;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde_json::Value;

use super::shell::Agent;
use super::watch::{self, Proc};
use crate::agents::subagent_transcript;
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
/// What one look reads of a transcript.
const READ_MOST: u64 = 8 * 1024 * 1024;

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
    /// The call's `tool_use_id`. None: its end cannot be told, and the gate stays shut for this session.
    pub id: Option<String>,
    /// The sub-agent whose call it is: its results are in a transcript of its own.
    pub agent: Option<String>,
    /// The session's transcript, when the question names it.
    pub transcript: Option<PathBuf>,
}

impl Question {
    /// Of a hook's body.
    pub fn of_hook(json: &Value) -> Self {
        let text = |key: &str| json[key].as_str().map(str::to_string);
        Self {
            id: text("tool_use_id"),
            agent: text("agent_id"),
            transcript: text("transcript_path").map(PathBuf::from),
        }
    }
}

/// A question that waits, and where its answer will be written.
struct Waiting {
    id: Option<String>,
    results: Option<PathBuf>,
    /// The transcript was looked through up to here.
    from: u64,
}

#[derive(Default)]
struct State {
    kind: Kind,
    /// The agent that said its session is open, one or several processes: all of them run.
    open: Vec<Alive>,
    /// When it said so.
    since: Option<Instant>,
    /// Claude's own record of the session. None for an agent that keeps none.
    record: Option<PathBuf>,
    questions: Vec<Waiting>,
    /// The main transcript of the session, as its hooks name it.
    transcript: Option<PathBuf>,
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
        let known = question.id.is_some()
            && state
                .questions
                .iter()
                .any(|waiting| waiting.id == question.id);
        if !known {
            let main = question.transcript.as_deref().map(main_transcript);
            let main = main.or_else(|| state.transcript.clone());
            let agent = question.agent.as_deref().map(subagent_transcript::bare_id);
            let results = match agent {
                None => main,
                // An agent with no name: nobody knows where its results are.
                Some(None) => None,
                Some(Some(agent)) => {
                    main.map(|main| subagent_transcript::transcript_file(&main, &agent))
                }
            };
            // Its result comes after it: what is there already is not looked at. A file not there yet starts at 0.
            let from = results
                .as_deref()
                .and_then(|file| std::fs::metadata(file).ok())
                .map_or(0, |file| file.len());
            state.questions.push(Waiting {
                id: question.id,
                results,
                from,
            });
            state.standing();
        }
        let Some(past) = state.typed.map(|typed| typed.elapsed()) else {
            return Duration::ZERO;
        };
        let left = QUIET.saturating_sub(past);
        if known || past > TYPED_LATELY {
            left
        } else {
            left.max(AGAIN)
        }
    }

    /// The call `id` has run: it was allowed.
    pub fn answered(&self, id: &str) {
        let mut state = lock(&self.0);
        state
            .questions
            .retain(|waiting| waiting.id.as_deref() != Some(id));
        state.standing();
    }

    /// A hook of the session's names its transcript.
    pub fn transcript(&self, path: &Path) {
        lock(&self.0).transcript = Some(main_transcript(path));
    }

    /// Its agent's session is open, past whatever it asks as it starts: `agent` are its processes. Said again within one
    /// process (`/clear`), what waits still waits. `record`: a Claude's own.
    pub fn opened(&self, agent: Vec<Alive>, record: Option<PathBuf>) {
        let mut state = lock(&self.0);
        if state.open.is_empty() || state.has_left() {
            state.questions.clear();
            state.since = Some(Instant::now());
        }
        state.open = agent;
        state.record = record;
        state.standing();
    }

    /// Whether `opened` has anything to tell it.
    pub fn is_open(&self) -> bool {
        let state = lock(&self.0);
        !state.open.is_empty() && !state.has_left()
    }
}

impl State {
    fn has_left(&self) -> bool {
        self.open.iter().any(|process| !process.runs())
    }

    fn standing(&mut self) -> Standing {
        let held = match self.kind {
            Kind::Free => None,
            Kind::View => Some(Held::View),
            Kind::Agent if self.open.is_empty() || self.has_left() => Some(Held::Starting),
            Kind::Agent => {
                self.questions.retain_mut(|waiting| !waiting.is_answered());
                if self.questions.is_empty() {
                    self.of_record()
                } else {
                    Some(Held::Question)
                }
            }
        };
        if held != self.said {
            self.said = held;
            self.turn = self.turn.wrapping_add(1);
        }
        Standing {
            turn: self.turn,
            held,
        }
    }
}

impl State {
    /// What Claude's record says of the dialogs we are not told of.
    fn of_record(&self) -> Option<Held> {
        let record = self.record.as_deref()?;
        if self.since.is_none_or(|since| since.elapsed() < SETTLE) {
            return Some(Held::Starting);
        }
        // Read while Claude writes it: once more, then it is a doubt.
        let read = || serde_json::from_slice::<Value>(&std::fs::read(record).ok()?).ok();
        let said = read().or_else(|| {
            std::thread::sleep(Duration::from_millis(5));
            read()
        });
        let Some(said) = said else {
            return Some(Held::Starting);
        };
        match (said["status"].as_str(), said["waitingFor"].as_str()) {
            (Some("idle" | "busy"), _) => None,
            // An ordinary approval and a question to the person (`AskUserQuestion`): theirs from a browser too.
            (Some("waiting"), Some("permission prompt" | "input needed")) => None,
            (Some(_), _) => Some(Held::Dialog),
            // An older Claude Code, whose record does not say.
            (None, _) => Some(Held::Starting),
        }
    }
}

impl Waiting {
    /// Whether the transcript has the call's result by now. What was looked through is not read again.
    fn is_answered(&mut self) -> bool {
        let (Some(id), Some(file)) = (&self.id, &self.results) else {
            return false;
        };
        let Ok(mut file) = File::open(file) else {
            return false;
        };
        if file.metadata().is_ok_and(|now| now.len() <= self.from)
            || file.seek(SeekFrom::Start(self.from)).is_err()
        {
            return false;
        }
        let mut text = Vec::new();
        if file.take(READ_MOST).read_to_end(&mut text).is_err() {
            return false;
        }
        // A line half written is read whole next time, and one longer than a look is passed over: it is a result's text.
        let whole = match text.iter().rposition(|byte| *byte == b'\n') {
            Some(end) => end + 1,
            None if text.len() as u64 == READ_MOST => text.len(),
            None => return false,
        };
        self.from += whole as u64;
        text[..whole]
            .split(|byte| *byte == b'\n')
            .any(|line| is_result_of(line, id))
    }
}

/// Whether a transcript's line is the result of the call `id`, whoever wrote what in it: its place in the line tells, never
/// its words.
fn is_result_of(line: &[u8], id: &str) -> bool {
    if !line.windows(id.len()).any(|part| part == id.as_bytes()) {
        return false;
    }
    let Ok(line) = serde_json::from_slice::<Value>(line) else {
        return false;
    };
    line["type"] == "user"
        && line["message"]["content"].as_array().is_some_and(|blocks| {
            blocks
                .iter()
                .any(|block| block["type"] == "tool_result" && block["tool_use_id"] == id)
        })
}

/// The session's own transcript, of a path that may be one of its sub-agents'
/// (`<session>/subagents/agent-<id>.jsonl`).
fn main_transcript(path: &Path) -> PathBuf {
    path.parent()
        .filter(|folder| folder.file_name().is_some_and(|name| name == "subagents"))
        .and_then(Path::parent)
        .map_or_else(
            || path.to_path_buf(),
            |session| session.with_extension("jsonl"),
        )
}

/// The agent's processes in the shell `root`, to be told when it leaves. Those with its name, else all the shell runs: npm
/// starts Codex and Gemini by a `node`. A shell in it is looked through.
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
    use std::io::Write;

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
        fn alive(&self) -> Vec<Alive> {
            vec![Alive::of(self.0.id()).unwrap()]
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

    fn open_gate(agent: &Agents) -> Gate {
        let gate = Gate::new(Kind::Agent);
        gate.opened(agent.alive(), None);
        assert_eq!(gate.standing().held, None);
        gate
    }

    fn question(id: &str) -> Question {
        Question {
            id: Some(id.into()),
            agent: None,
            transcript: None,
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

    fn add(file: &Path, line: &Value) {
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        let mut file = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(file)
            .unwrap();
        writeln!(file, "{line}").unwrap();
    }

    fn result(id: &str) -> Value {
        json!({ "type": "user", "message": { "role": "user", "content": [
            { "type": "tool_result", "tool_use_id": id, "is_error": true, "content": "rejected" },
        ] } })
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
            gate.opened(vec![], None);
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
        gate.opened(agent.alive(), None);
        let open = gate.standing();
        assert!(!types(&gate, before.turn), "typed while it started");
        assert!(types(&gate, open.turn));
        // It left, and another is started in the same shell: that one asks its first questions again.
        agent.stop();
        assert_eq!(gate.standing().held, Some(Held::Starting));
        assert!(!types(&gate, open.turn));
        let next = Agents::new();
        gate.opened(next.alive(), None);
        assert!(!types(&gate, open.turn) && types(&gate, gate.standing().turn));
        // Processes nobody could name are none.
        gate.opened(vec![], None);
        assert_eq!(gate.standing().held, Some(Held::Starting));
    }

    #[test]
    fn nothing_is_typed_from_a_question_on_until_it_is_answered() {
        let agent = Agents::new();
        let gate = open_gate(&agent);
        let before = gate.standing().turn;
        assert_eq!(gate.ask(question("one")), Duration::ZERO);
        assert_eq!(gate.ask(question("two")), Duration::ZERO);
        let held = gate.standing();
        assert_eq!(held.held, Some(Held::Question));
        assert!(!types(&gate, before) && !types(&gate, held.turn));
        gate.answered("one");
        gate.answered("another");
        assert_eq!(gate.standing(), held, "one still waits");
        gate.answered("two");
        let after = gate.standing().turn;
        // Keys that were on their way while it was asked and answered.
        assert!(!types(&gate, before) && !types(&gate, held.turn));
        assert!(types(&gate, after));
        // A question whose end nobody can tell shuts it until the agent leaves.
        gate.ask(Question {
            id: None,
            ..question("")
        });
        gate.opened(agent.alive(), None);
        assert_eq!(gate.standing().held, Some(Held::Question));
    }

    #[test]
    fn a_dialog_of_claude_s_own_shuts_it_and_a_record_that_does_not_say() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("1.json");
        let says = |record: Value| std::fs::write(&file, record.to_string()).unwrap();
        says(json!({ "status": "idle" }));
        let agent = Agents::new();
        let gate = Gate::new(Kind::Agent);
        gate.opened(agent.alive(), Some(file.clone()));
        let held = || gate.standing().held;
        assert_eq!(
            held(),
            Some(Held::Starting),
            "its late dialogs may still come"
        );
        lock(&gate.0).since = Some(Instant::now() - SETTLE);
        assert_eq!(held(), None);
        // Said again within the same session: it is not new.
        gate.opened(agent.alive(), Some(file.clone()));
        assert_eq!(held(), None);
        let turn = gate.standing().turn;
        for (record, wanted) in [
            (json!({ "status": "busy" }), None),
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
    fn a_no_is_read_from_the_transcript_by_the_call_s_id() {
        let dir = tempfile::tempdir().unwrap();
        let main = dir.path().join("p/session.jsonl");
        let sub = dir.path().join("p/session/subagents/agent-a1.jsonl");
        // A result of before the question, as a retry of a call would leave: not its answer.
        add(&main, &result("one"));
        let agent = Agents::new();
        let gate = open_gate(&agent);
        gate.transcript(&main);
        gate.ask(question("one"));
        gate.ask(Question {
            agent: Some("agent-a1".into()),
            // A hook inside a sub-agent may name its own file.
            transcript: Some(sub.clone()),
            ..question("two")
        });
        let held = || gate.standing().held == Some(Held::Question);
        assert!(held());
        // Words that say so, the call itself, another call's result, and the same id in the wrong transcript.
        let says = json!({ "type": "user", "message": { "role": "user",
            "content": r#"{"type":"tool_result","tool_use_id":"one"}"# } });
        add(&main, &says);
        let by_the_agent = json!({ "type": "assistant", "message": { "content": [
            { "type": "tool_result", "tool_use_id": "one" }, { "type": "tool_use", "id": "one" },
        ] } });
        add(&main, &by_the_agent);
        add(&main, &result("three"));
        add(&main, &result("two"));
        assert!(held());
        // Half a line is no answer yet.
        let line = result("one").to_string();
        let mut half = std::fs::OpenOptions::new()
            .append(true)
            .open(&main)
            .unwrap();
        half.write_all(&line.as_bytes()[..40]).unwrap();
        assert!(held());
        half.write_all(&line.as_bytes()[40..]).unwrap();
        half.write_all(b"\n").unwrap();
        assert!(held(), "the sub-agent's still waits");
        add(&sub, &result("two"));
        assert!(!held());
    }

    #[test]
    fn a_question_waits_for_the_keys_before_it() {
        let agent = Agents::new();
        let gate = open_gate(&agent);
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
        gate.answered("one");
        lock(&gate.0).typed = Some(Instant::now() - Duration::from_secs(5));
        assert_eq!(gate.ask(question("two")), AGAIN);
        assert_eq!(gate.ask(question("two")), Duration::ZERO);
    }

    /// Browsers that type without a pause against questions that come and go: no key is written while one waits.
    #[test]
    fn no_key_is_written_while_a_question_waits() {
        use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
        let agent = Agents::new();
        let gate = open_gate(&agent);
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
                gate.answered(&n.to_string());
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
