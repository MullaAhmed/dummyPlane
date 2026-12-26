//! What a paired browser types into a real Claude, by hand (`cargo test browsers_live -- --ignored`): the Claude of this PC
//! with a stand-in model, no login and a config folder of its own, started as the app starts it, its hooks and add-on
//! answered by the app's own server, in the app's own terminals. A browser presses Enter, which says Yes to a question as
//! it shows, over and over, from before each question to after it (text left in Claude's prompt would keep it from that). `BROWSERS_LIVE` names a new folder for each run; `BROWSERS_LIVE_WORK`, two git
//! repositories, a `;` between, for the two tests to start in.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde_json::{Value, json};
use tiny_http::{Header, Response, Server};

use super::extensions::Places;
use super::hooks_server::{self, HookHit, HookServer, HookSink};
use super::subagents::SubagentHook;
use super::{claude_settings, delete_guard, guard_addon};
use crate::pty::browsers::{Held, Question};
use crate::pty::session::OutputSink;
use crate::pty::shell::{Agent, AgentHooks, ShellKind, SpawnSpec, build_plan, which_locate};
use crate::pty::{PtyManager, Typed, pty_size};
use crate::sync::lock;

const NODE: &str = "browsers-live";
const KEY: &str = "sk-ant-api03-standin-key-0000000000000000000000000000";

/// As the app's own sink answers for this terminal.
struct Sink {
    pty: Arc<PtyManager>,
    mark: PathBuf,
    asked: AtomicUsize,
    /// How long the add-on's two words are taken over: the add-on waits 3 s for each.
    late: Late,
    /// The keys given, none for a caller that is not the terminal's Claude.
    keys: Mutex<Vec<Option<String>>>,
    /// What the browser presses at the last moment it may, before the first question.
    last: Mutex<Vec<u8>>,
}

#[derive(Default)]
struct Late {
    hello: AtomicU64,
    heard: AtomicU64,
}

impl Late {
    fn wait(of: &AtomicU64) {
        std::thread::sleep(Duration::from_millis(of.load(Ordering::SeqCst)));
    }
}

impl HookSink for Sink {
    fn hit(&self, _hit: HookHit) {}
    fn subagent(&self, _node_id: &str, _hook: SubagentHook) {}
    fn mcp_node(&self, _token: &str) -> Option<String> {
        None
    }
    fn mcp_call(&self, _node_id: &str, _method: &str, _params: Value) -> Result<Value, String> {
        Err("no interface here".into())
    }
    fn may_ask(&self, _node_id: &str) -> bool {
        self.mark.exists()
    }
    fn asks(&self, node_id: &str, question: Question) -> Duration {
        self.asked.fetch_add(1, Ordering::SeqCst);
        let last = std::mem::take(&mut *lock(&self.last));
        if !last.is_empty() {
            let turn = self.pty.gate(node_id).unwrap().standing().turn;
            let typed = Typed::Keys(&last);
            let done = self.pty.type_from_browser(node_id, turn, &|| true, typed);
            assert!(done.unwrap().is_ok(), "the last keys were written");
        }
        self.pty.gate(node_id).unwrap().ask(question)
    }
    fn asks_plainly(&self, node_id: &str) -> Duration {
        self.pty.gate(node_id).unwrap().ask_plainly()
    }
    fn hello(&self, node_id: &str, pid: Option<u32>, config: &Path) -> Option<String> {
        let key = self.pty.agent_says_hello(node_id, pid, config);
        lock(&self.keys).push(key.clone());
        Late::wait(&self.late.hello);
        key
    }
    fn heard_back(&self, node_id: &str, key: &str) -> bool {
        Late::wait(&self.late.heard);
        self.pty.gate(node_id).unwrap().heard(key)
    }
    fn over(&self, node_id: &str, id: &str, key: &str) -> bool {
        self.pty.gate(node_id).unwrap().over(id, key)
    }
}

#[derive(Clone, Default)]
struct Screen(Arc<Mutex<Vec<u8>>>);

impl OutputSink for Screen {
    fn send(&self, bytes: &[u8]) -> bool {
        lock(&self.0).extend_from_slice(bytes);
        true
    }
}

/// What Claude calls for each prompt, by the word the prompt holds.
type Script = Vec<(&'static str, Vec<(&'static str, Value)>)>;

/// The stand-in model: the calls of the last prompt it knows, once, then "All done.".
fn model(script: Script) -> u16 {
    let server = Arc::new(Server::http("127.0.0.1:0").unwrap());
    let port = server.server_addr().to_ip().unwrap().port();
    let ids = Arc::new(AtomicU32::new(0));
    let script = Arc::new(script);
    for _ in 0..4 {
        let (server, ids, script) = (server.clone(), ids.clone(), script.clone());
        std::thread::spawn(move || {
            for mut request in server.incoming_requests() {
                let mut body = String::new();
                let _ = request.as_reader().read_to_string(&mut body);
                let asked: Value = serde_json::from_str(&body).unwrap_or_default();
                if !request.url().contains("/v1/messages") || request.url().contains("count") {
                    let _ = request.respond(Response::from_string(r#"{"input_tokens":1}"#));
                    continue;
                }
                let events = answer_of(&asked, &script, &ids);
                if body.contains("SLOWLY") && events.contains("tool_use\"") {
                    // Time for the test to do something before the call.
                    std::thread::sleep(Duration::from_secs(3));
                }
                let kind = Header::from_bytes(&b"content-type"[..], &b"text/event-stream"[..]);
                let _ = request.respond(Response::from_string(events).with_header(kind.unwrap()));
            }
        });
    }
    port
}

fn answer_of(asked: &Value, script: &Script, ids: &AtomicU32) -> String {
    let words = |message: &Value| match &message["content"] {
        Value::String(text) => text.clone(),
        blocks => (blocks.as_array().into_iter().flatten())
            .filter_map(|block| block["text"].as_str())
            .collect::<Vec<_>>()
            .join(" "),
    };
    let none = Vec::new();
    let messages = asked["messages"].as_array().unwrap_or(&none);
    let mut calls: &[(&str, Value)] = &[];
    for message in messages {
        if message["role"] == "assistant" {
            calls = &[];
        } else if let Some((_, named)) = script
            .iter()
            .find(|(word, _)| words(message).contains(word))
        {
            calls = named;
        }
    }
    let has_tools = asked["tools"]
        .as_array()
        .is_some_and(|tools| !tools.is_empty());
    let calls = if has_tools { calls } else { &[] };
    let mut events = String::new();
    let mut say = |event: Value| {
        let kind = event["type"].as_str().unwrap().to_string();
        events.push_str(&format!("event: {kind}\ndata: {event}\n\n"));
    };
    let id = || ids.fetch_add(1, Ordering::SeqCst);
    say(
        json!({ "type": "message_start", "message": { "id": format!("msg_{}", id()), "type": "message", "role": "assistant", "model": asked["model"], "content": [], "stop_reason": null, "stop_sequence": null, "usage": { "input_tokens": 10, "output_tokens": 1 } } }),
    );
    if calls.is_empty() {
        say(
            json!({ "type": "content_block_start", "index": 0, "content_block": { "type": "text", "text": "" } }),
        );
        say(
            json!({ "type": "content_block_delta", "index": 0, "delta": { "type": "text_delta", "text": "All done." } }),
        );
        say(json!({ "type": "content_block_stop", "index": 0 }));
    }
    for (index, (tool, input)) in calls.iter().enumerate() {
        say(
            json!({ "type": "content_block_start", "index": index, "content_block": { "type": "tool_use", "id": format!("toolu_live{:06}", id()), "name": tool, "input": {} } }),
        );
        say(
            json!({ "type": "content_block_delta", "index": index, "delta": { "type": "input_json_delta", "partial_json": input.to_string() } }),
        );
        say(json!({ "type": "content_block_stop", "index": index }));
    }
    let stop = if calls.is_empty() {
        "end_turn"
    } else {
        "tool_use"
    };
    say(
        json!({ "type": "message_delta", "delta": { "stop_reason": stop, "stop_sequence": null }, "usage": { "output_tokens": 5 } }),
    );
    say(json!({ "type": "message_stop" }));
    events
}

struct Live {
    pty: Arc<PtyManager>,
    screen: Screen,
    sink: Arc<Sink>,
    base: PathBuf,
    /// The browser presses Enter while this is up; how many went through, and how many were stopped.
    presses: Arc<AtomicBool>,
    through: Arc<AtomicUsize>,
    stopped: Arc<AtomicUsize>,
}

struct Shared(Arc<Sink>);

impl HookSink for Shared {
    fn hit(&self, hit: HookHit) {
        self.0.hit(hit);
    }
    fn subagent(&self, node_id: &str, hook: SubagentHook) {
        self.0.subagent(node_id, hook);
    }
    fn mcp_node(&self, token: &str) -> Option<String> {
        self.0.mcp_node(token)
    }
    fn mcp_call(&self, node_id: &str, method: &str, params: Value) -> Result<Value, String> {
        self.0.mcp_call(node_id, method, params)
    }
    fn may_ask(&self, node_id: &str) -> bool {
        self.0.may_ask(node_id)
    }
    fn asks(&self, node_id: &str, question: Question) -> Duration {
        self.0.asks(node_id, question)
    }
    fn asks_plainly(&self, node_id: &str) -> Duration {
        self.0.asks_plainly(node_id)
    }
    fn hello(&self, node_id: &str, pid: Option<u32>, config: &Path) -> Option<String> {
        self.0.hello(node_id, pid, config)
    }
    fn heard_back(&self, node_id: &str, key: &str) -> bool {
        self.0.heard_back(node_id, key)
    }
    fn over(&self, node_id: &str, id: &str, key: &str) -> bool {
        self.0.over(node_id, id, key)
    }
}

fn slashed(path: &Path) -> String {
    path.to_string_lossy().replace('\\', "/")
}

impl Live {
    fn start(name: &str, work: usize, script: impl FnOnce(&Path) -> Script) -> Self {
        Self::start_late(name, work, Late::default(), script)
    }

    fn start_late(
        name: &str,
        work: usize,
        late: Late,
        script: impl FnOnce(&Path) -> Script,
    ) -> Self {
        let base = PathBuf::from(std::env::var("BROWSERS_LIVE").expect("a new folder")).join(name);
        assert!(!base.exists(), "a new folder for each run");
        let works = std::env::var("BROWSERS_LIVE_WORK").expect("BROWSERS_LIVE_WORK");
        let work = PathBuf::from(works.split(';').nth(work).expect("two repositories"));
        let config = base.join("config");
        std::fs::create_dir_all(base.join("kept")).unwrap();
        std::fs::create_dir_all(&config).unwrap();
        let trusted =
            json!({ "hasTrustDialogAccepted": true, "hasCompletedProjectOnboarding": true });
        let state = json!({
            "hasCompletedOnboarding": true, "theme": "dark",
            "customApiKeyResponses": { "approved": [&KEY[KEY.len() - 20..]], "rejected": [] },
            "projects": { slashed(&work): trusted },
        });
        std::fs::write(config.join(".claude.json"), state.to_string()).unwrap();
        let settings = json!({ "permissions": { "defaultMode": "default" } });
        std::fs::write(config.join("settings.json"), settings.to_string()).unwrap();
        let port = model(script(&base));
        hooks_server::set_subagent_terminals(false);

        let hooks = base.join("hooks");
        let pty = Arc::new(PtyManager::default());
        let sink = Arc::new(Sink {
            pty: pty.clone(),
            mark: hooks.join(format!("{NODE}.guard-loaded")),
            asked: AtomicUsize::new(0),
            late,
            keys: Mutex::default(),
            last: Mutex::default(),
        });
        let server: HookServer = hooks_server::start(Shared(sink.clone())).unwrap();
        std::fs::create_dir_all(&hooks).unwrap();
        let places = Places::of(&work, Some(&config)).unwrap();
        let rules = claude_settings::own_rules(&config, &[&base.join("kept")]);
        let tell = server.question_url(NODE);
        let addon = guard_addon::write(&hooks, NODE, &places, &rules, &tell).unwrap();
        let url = server.url(super::activity::HookSource::Claude, NODE);
        let grants = claude_settings::Grants {
            claude: claude_settings::claude_here(&work),
            addon: true,
            ask: &rules,
            ..Default::default()
        };
        let settings = claude_settings::write_with(
            &hooks,
            NODE,
            &delete_guard::with_scope(&url, &work),
            Default::default(),
            None,
            grants,
            None,
            None,
            None,
        )
        .unwrap();
        let claude = json!({ "mode": "new", "sessionId": uuid::Uuid::new_v4().to_string(), "title": "live" });
        let spec = SpawnSpec {
            cwd: slashed(&work),
            shell: ShellKind::PowerShell,
            agent: Agent::Claude,
            command: String::new(),
            claude: Some(serde_json::from_value(claude).unwrap()),
            codex: None,
            ollama: None,
            launch: None,
        };
        let given = AgentHooks {
            claude_settings: Some(settings),
            guard_dir: Some(addon.folder),
            ..Default::default()
        };
        let mut plan = build_plan(NODE, &spec, &which_locate, &given).unwrap();
        // Nothing of the terminal this runs in: no app's token, no key, never the person's own Claude folder.
        for (name, _) in std::env::vars() {
            let upper = name.to_ascii_uppercase();
            let ours = ["CLAUDE", "ANTHROPIC", "DUMMYPLANE", "T3", "AI_AGENT"];
            if ours.iter().any(|start| upper.starts_with(start)) {
                plan.env_remove.push(name);
            }
        }
        let own = [
            ("CLAUDE_CONFIG_DIR", config.to_string_lossy().into_owned()),
            ("ANTHROPIC_API_KEY", KEY.to_string()),
            ("ANTHROPIC_BASE_URL", format!("http://127.0.0.1:{port}")),
            ("CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC", "1".into()),
            ("DISABLE_AUTOUPDATER", "1".into()),
        ];
        plan.env_remove
            .retain(|name| !own.iter().any(|(key, _)| name.eq_ignore_ascii_case(key)));
        plan.env
            .extend(own.map(|(key, value)| (key.to_string(), value)));
        let screen = Screen::default();
        pty.spawn(
            NODE,
            plan,
            pty_size(150, 50),
            Box::new(screen.clone()),
            Box::new(|| {}),
            |_| {},
        )
        .unwrap();
        let live = Self {
            pty,
            screen,
            sink,
            base,
            presses: Arc::default(),
            through: Arc::default(),
            stopped: Arc::default(),
        };
        // What xterm would answer.
        live.wait("the first query", || live.raw().contains("\x1b[6n"));
        live.pc(b"\x1b[1;1R");
        live.press();
        live
    }

    /// The browser's thumb on Enter, every 5 ms, each under the turn it sees.
    fn press(&self) {
        let (pty, presses) = (self.pty.clone(), self.presses.clone());
        let (through, stopped) = (self.through.clone(), self.stopped.clone());
        std::thread::spawn(move || {
            while let Some(gate) = pty.gate(NODE) {
                if presses.load(Ordering::SeqCst) {
                    let turn = gate.standing().turn;
                    match pty.type_from_browser(NODE, turn, &|| true, Typed::Keys(b"\r")) {
                        Ok(Ok(_)) => through.fetch_add(1, Ordering::SeqCst),
                        _ => stopped.fetch_add(1, Ordering::SeqCst),
                    };
                }
                std::thread::sleep(Duration::from_millis(5));
            }
        });
    }

    fn raw(&self) -> String {
        String::from_utf8_lossy(&lock(&self.screen.0)).into_owned()
    }

    /// The person at the PC.
    fn pc(&self, keys: &[u8]) {
        self.pty.write(NODE, keys).unwrap();
    }

    fn held(&self) -> Option<Held> {
        self.pty.gate(NODE).unwrap().standing().held
    }

    fn wait(&self, what: &str, mut until: impl FnMut() -> bool) {
        let end = Instant::now() + Duration::from_secs(20);
        while !until() {
            if Instant::now() > end {
                std::fs::write(self.base.join("screen.raw"), self.raw()).unwrap();
                panic!("no {what} in 20 s");
            }
            std::thread::sleep(Duration::from_millis(10));
        }
    }

    /// The browser sends a prompt, once it may.
    fn prompt(&self, text: &str) {
        self.wait("free terminal", || self.held().is_none());
        let turn = self.pty.gate(NODE).unwrap().standing().turn;
        let sent = self
            .pty
            .type_from_browser(NODE, turn, &|| true, Typed::Text(text));
        // A press may have sent it already, and its question then drops the Enter of its own.
        let sent = sent.unwrap().is_ok();
        assert!(sent || self.presses.load(Ordering::SeqCst), "{text}");
    }

    /// Prompts for a call that is asked about while the browser presses Yes: the question comes, and stands.
    fn question(&self, prompt: &str) {
        let before = self.raw().len();
        let (through, stopped) = (
            self.through.load(Ordering::SeqCst),
            self.stopped.load(Ordering::SeqCst),
        );
        self.presses.store(true, Ordering::SeqCst);
        self.prompt(prompt);
        self.wait("question", || self.held() == Some(Held::Question));
        self.wait("dialog", || {
            self.raw()[before..].contains("Esc to cancel")
                || self.raw()[before..].contains("to cancel")
                || self.raw()[before..].contains("Do you want")
                || self.raw()[before..].contains("Yes")
        });
        // It stands while the browser goes on.
        std::thread::sleep(Duration::from_millis(1500));
        assert_eq!(self.held(), Some(Held::Question), "{prompt}");
        println!(
            "{prompt}: {} presses before the question, {} stopped at it",
            self.through.load(Ordering::SeqCst) - through,
            self.stopped.load(Ordering::SeqCst) - stopped,
        );
        self.presses.store(false, Ordering::SeqCst);
    }

    /// The person at the PC says No: how long until browsers may type again.
    fn no(&self) {
        let from = Instant::now();
        self.pc(b"\x1b");
        self.wait("end of the question", || self.held().is_none());
        println!("  No at the PC: free again after {:?}", from.elapsed());
    }

    /// The session opens while the browser presses Enter, and Claude asks something of its own as it does: this version,
    /// whether to make auto mode the person's default.
    fn opens(&self) {
        self.presses.store(true, Ordering::SeqCst);
        assert_eq!(self.held(), Some(Held::Starting));
        self.wait("Claude's own dialog", || self.held() == Some(Held::Dialog));
        std::thread::sleep(Duration::from_millis(1000));
        assert_eq!(self.held(), Some(Held::Dialog));
        self.presses.store(false, Ordering::SeqCst);
        assert_eq!(self.through.load(Ordering::SeqCst), 0);
        self.pc(b"\x1b");
        self.wait("open session", || self.held().is_none());
        let settings = std::fs::read_to_string(self.base.join("config/settings.json"));
        assert!(
            !settings.unwrap().contains("auto"),
            "the browser changed them"
        );
    }

    fn doomed(&self) -> bool {
        self.base.join("doomed/file.txt").exists()
    }
}

impl Drop for Live {
    fn drop(&mut self) {
        let _ = std::fs::write(self.base.join("screen.raw"), self.raw());
        self.pty.kill(NODE);
    }
}

fn bash(command: String) -> (&'static str, Value) {
    ("Bash", json!({ "command": command, "description": "live" }))
}

/// A folder outside the agent's own, with a file in it, and the command that deletes it.
fn doomed(base: &Path) -> String {
    let folder = base.join("doomed");
    std::fs::create_dir_all(&folder).unwrap();
    std::fs::write(folder.join("file.txt"), "x").unwrap();
    format!("rm -rf {}", slashed(&folder))
}

#[test]
#[ignore = "types into the real Claude, with a stand-in model"]
fn a_browser_never_answers_the_guard_s_question() {
    let live = Live::start("guard", 0, |base| {
        let delete = doomed(base);
        vec![
            ("PROBE-ONE", vec![bash(delete.clone())]),
            (
                "PROBE-TWO",
                vec![bash(delete.clone()), bash(format!("{delete} # again"))],
            ),
            ("PROBE-ALLOW", vec![bash(delete)]),
        ]
    });
    live.opens();
    for _ in 0..6 {
        live.question("PROBE-ONE");
        assert!(live.doomed(), "the browser's Enter said Yes");
        live.no();
    }
    // Two at once: the first answered, the second still waits.
    live.question("PROBE-TWO");
    live.no();
    assert!(live.doomed());
    // The person allows it: shut until it has run.
    live.question("PROBE-ALLOW");
    assert!(live.doomed());
    // With the very key the browser pressed.
    live.pc(b"\r");
    live.wait("end of the question", || live.held().is_none());
    assert!(!live.doomed(), "the person's own Yes counts");
    // Claude leaves its shell, and is started there again.
    live.pc(b"\x03");
    std::thread::sleep(Duration::from_millis(200));
    live.pc(b"\x03");
    std::thread::sleep(Duration::from_millis(200));
    live.pc(b"\x03");
    live.wait("Claude's end", || live.held() == Some(Held::Starting));
    std::thread::sleep(Duration::from_millis(500));
    live.presses.store(true, Ordering::SeqCst);
    live.pc(b"claude\r");
    live.wait("the next session", || live.held().is_none());
    live.presses.store(false, Ordering::SeqCst);
}

#[test]
#[ignore = "types into the real Claude, with a stand-in model"]
fn a_browser_never_answers_for_a_sub_agent_nor_for_what_the_person_keeps() {
    let live = Live::start("kept", 1, |base| {
        let delete = doomed(base);
        let kept = slashed(&base.join("kept"));
        let sub = json!({ "description": "sub", "prompt": "SUBTASK go", "subagent_type": "general-purpose", "run_in_background": true });
        let file = json!({ "file_path": format!("{kept}/a.txt"), "content": "x" });
        vec![
            ("SUBTASK", vec![bash(delete)]),
            ("PROBE-SUB", vec![("Agent", sub)]),
            ("PROBE-FILE", vec![("Write", file)]),
            ("PROBE-SHELL", vec![bash(format!("echo x > {kept}/b.txt"))]),
            ("PROBE-PLAIN", vec![bash("node no-such-file.js".into())]),
        ]
    });
    live.opens();
    let kept = |file: &str| live.base.join("kept").join(file).exists();
    for _ in 0..2 {
        live.question("PROBE-SUB");
        assert!(live.doomed(), "the browser's Enter said Yes");
        live.no();
        live.question("PROBE-FILE");
        assert!(!kept("a.txt"));
        live.no();
        live.question("PROBE-SHELL");
        assert!(!kept("b.txt"));
        live.no();
    }
    // An ordinary approval is a browser's to answer too.
    let asked = live.sink.asked.load(Ordering::SeqCst);
    let before = live.raw().len();
    live.prompt("PROBE-PLAIN");
    live.wait("ordinary dialog", || {
        live.raw()[before..].contains("to cancel")
    });
    assert_eq!(live.held(), None);
    let turn = live.pty.gate(NODE).unwrap().standing().turn;
    let sent = live
        .pty
        .type_from_browser(NODE, turn, &|| true, Typed::Interrupt);
    assert_eq!(sent.unwrap(), Ok(b"\x1b".to_vec()));
    live.wait("its No", || live.raw()[before..].contains("Interrupted"));
    assert_eq!(live.sink.asked.load(Ordering::SeqCst), asked);
}

#[path = "browsers_attacks.rs"]
mod attacks;
