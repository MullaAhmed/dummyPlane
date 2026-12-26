//! The bridge over real sockets, with a stand-in for the app; and every command of the app, with each right.

use super::*;
use crate::pty::browsers::{Gate, Standing};
use crate::pty::{PtyManager, Typed};
use groups::GROUPS;
use std::collections::HashSet;
use std::io::Read;
use std::net::{Ipv4Addr, TcpListener};
use std::sync::mpsc::{Receiver, Sender, channel};

/// The app's stand-in: says what was run, and answers `ping`, `list_projects` (bytes) and `list_shells` (too much). It
/// keeps every other call waiting, and forgets `list_agents`.
pub struct Stub {
    pub ran: Sender<String>,
    pub told: Sender<Told>,
    held: Mutex<Vec<Asked>>,
    pub pty: Arc<PtyManager>,
}

/// A real terminal of the tests' own.
struct InTest {
    pty: Arc<PtyManager>,
    node: String,
}

impl Terminal for InTest {
    fn view(&self) -> Option<crate::pty::output::Viewer> {
        self.pty.view(&self.node)
    }
    fn gate(&self) -> Option<Arc<Gate>> {
        self.pty.gate(&self.node)
    }
    fn typed(
        &self,
        turn: u32,
        may: &dyn Fn() -> bool,
        typed: Typed,
    ) -> Result<(), Option<Standing>> {
        match self.pty.type_from_browser(&self.node, turn, may, typed) {
            Ok(Ok(_)) => Ok(()),
            Ok(Err(standing)) => Err(Some(standing)),
            Err(_) => Err(None),
        }
    }
}

impl App for Stub {
    fn version(&self) -> String {
        "1.2.3".into()
    }
    fn run(&self, call: Call, asked: Asked) {
        let _ = self.ran.send(format!("{call:?}"));
        match call {
            Call::Ping {} => asked.answer(Ok(Answer::Value(json!("pong")))),
            Call::ListProjects {} => asked.answer(Ok(Answer::Bytes(vec![0, 255, 7]))),
            Call::ListShells {} => {
                asked.answer(Ok(Answer::Value(json!("x".repeat(TO_PAGE)))));
            }
            Call::ListAgents {} => drop(asked),
            _ => lock(&self.held).push(asked),
        }
    }
    fn change(&self, change: Change, browser: Named, asked: Asked) {
        let _ = self.ran.send(format!("{}: {change:?}", browser.id));
        asked.answer(Ok(Answer::Value(json!("changed"))));
    }
    fn told(&self, told: Told) {
        let _ = self.told.send(told);
    }
    fn terminal(&self, node: &str) -> Arc<dyn Terminal> {
        Arc::new(InTest {
            pty: self.pty.clone(),
            node: node.into(),
        })
    }
}

pub fn stub() -> (Arc<Pages>, Receiver<String>, Receiver<Told>) {
    stub_with(Arc::default())
}

/// The stand-in, with terminals of its own.
pub fn stub_with(pty: Arc<PtyManager>) -> (Arc<Pages>, Receiver<String>, Receiver<Told>) {
    let (ran, heard_ran) = channel();
    let (told, heard) = channel();
    let app = Stub {
        ran,
        told,
        held: Mutex::default(),
        pty,
    };
    (Arc::new(Pages::new(Box::new(app))), heard_ran, heard)
}

/// A page's side of the socket.
pub struct Client(pub TcpStream);

impl Client {
    pub fn say(&mut self, frame: &Value) {
        self.raw(ws::TEXT, frame.to_string().as_bytes());
    }
    pub fn raw(&mut self, opcode: u8, payload: &[u8]) {
        let _ = ws::write_frame(&mut self.0, opcode, payload, true);
    }
    pub fn message(&mut self) -> ws::Message {
        loop {
            let message = ws::read_message(&mut self.0).expect("a message");
            if message.opcode != ws::PING {
                return message;
            }
        }
    }
    /// Whether something it was sent waits to be read.
    pub fn has_more(&self) -> bool {
        self.0.set_nonblocking(true).unwrap();
        let waits = self.0.peek(&mut [0]).is_ok();
        self.0.set_nonblocking(false).unwrap();
        waits
    }
    pub fn hear(&mut self) -> Value {
        let message = self.message();
        assert_eq!(message.opcode, ws::TEXT, "{message:?}");
        serde_json::from_slice(&message.payload).unwrap()
    }
    /// The code it is closed with.
    pub fn closed(&mut self) -> u16 {
        loop {
            let message = self.message();
            if message.opcode == ws::CLOSE {
                return u16::from_be_bytes(message.payload[..2].try_into().unwrap());
            }
        }
    }
    pub fn call(&mut self, id: u64, command: &str, args: Value) -> Value {
        self.say(&json!({ "t": "call", "id": id, "command": command, "args": args }));
        self.hear()
    }
}

/// A page let in with `rights`.
pub fn page(pages: &Arc<Pages>, rights: &'static [Right]) -> Client {
    page_of(pages, "phone", rights)
}

fn page_of(pages: &Arc<Pages>, browser: &'static str, rights: &'static [Right]) -> Client {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
    let client = TcpStream::connect(listener.local_addr().unwrap()).unwrap();
    client
        .set_read_timeout(Some(Duration::from_secs(10)))
        .unwrap();
    let (server, _) = listener.accept().unwrap();
    let pages = pages.clone();
    std::thread::spawn(move || {
        let key = "dGhlIHNhbXBsZSBub25jZQ==";
        let browser = Named {
            id: browser.into(),
            name: format!("The {browser}"),
        };
        pages.serve(server, &browser, key, b"", rights, &|right| {
            rights.contains(&right)
        })
    });
    let mut client = Client(client);
    let mut head = Vec::new();
    while !head.ends_with(b"\r\n\r\n") {
        let mut byte = [0];
        client.0.read_exact(&mut byte).unwrap();
        head.push(byte[0]);
    }
    let head = String::from_utf8(head).unwrap();
    assert!(
        head.starts_with("HTTP/1.1 101") && head.contains("s3pPLMBiTxaQ9kYGzzhZRbK+xOo="),
        "{head}"
    );
    client
}

pub const ALL: &[Right] = &[Right::Chats, Right::App, Right::Terminals];

/// The commands `lib.rs` registers.
fn registered() -> Vec<String> {
    let source = include_str!("../../lib.rs").replace("\r\n", "\n");
    let list = source.split("generate_handler![\n").nth(1).unwrap();
    list.split("\n        ])")
        .next()
        .unwrap()
        .lines()
        .map(|line| {
            let line = line.trim().trim_end_matches(',');
            line.rsplit("::").next().unwrap().to_string()
        })
        .collect()
}

#[test]
fn every_command_has_its_group() {
    let commands = registered();
    assert!(commands.len() > 250, "{}", commands.len());
    let grouped: Vec<&str> = GROUPS
        .iter()
        .flat_map(|(_, names)| names.iter().copied())
        .collect();
    let missing: Vec<&String> = commands
        .iter()
        .filter(|c| !grouped.contains(&c.as_str()))
        .collect();
    assert!(
        missing.is_empty(),
        "say in chat_client/app_bridge/groups.rs what a browser may do with {missing:?}"
    );
    let once: HashSet<&str> = grouped.iter().copied().collect();
    assert_eq!(once.len(), grouped.len(), "a command in two groups");
    let gone: Vec<&&str> = grouped
        .iter()
        .filter(|name| !commands.iter().any(|c| c == *name))
        .collect();
    assert!(gone.is_empty(), "no command any more: {gone:?}");
}

/// Each read with the arguments the app's page gives it.
fn samples() -> Vec<(&'static str, Value)> {
    let project = json!({ "projectId": "p1" });
    let path = json!({ "path": "C:/app" });
    let tree = json!({ "project": "C:/app" });
    let file = json!({ "path": "a.rs", "oldPath": null, "status": "modified", "added": 1, "removed": null });
    vec![
        ("ping", json!({})),
        ("diagnostics", json!({})),
        ("token_usage", json!({})),
        ("full_auto_state", json!({})),
        ("engine_on_this_pc", json!({})),
        ("read_background", json!({ "name": "a.png" })),
        ("read_output_image", json!({ "path": "C:/app/a.png" })),
        ("list_projects", json!({})),
        ("list_workspaces", project.clone()),
        ("list_closed_workspaces", project.clone()),
        ("projects_of_nodes", json!({ "nodeIds": ["n1"] })),
        ("agent_nodes", project.clone()),
        ("get_setting", json!({ "key": "ui.theme" })),
        ("agent_activity_snapshot", json!({})),
        ("agent_unheard_snapshot", json!({})),
        ("subagent_snapshot", json!({})),
        ("pty_list", json!({})),
        ("get_scrollback", json!({ "nodeId": "n1" })),
        ("agent_process_snapshot", json!({})),
        ("agent_processes", json!({ "nodeId": "n1" })),
        ("claude_session_live", json!({ "sessionId": "s" })),
        ("claude_session_info", json!({ "sessionId": "s" })),
        (
            "claude_session_turns",
            json!({ "sessionId": "s", "since": "x" }),
        ),
        (
            "claude_sessions_list",
            json!({ "cwd": "C:/app", "words": null }),
        ),
        ("list_agents", json!({})),
        ("list_shells", json!({})),
        ("list_ollama_models", json!({})),
        ("npm_available", json!({})),
        ("agent_models", json!({ "agent": "codex", "cwd": "C:/app" })),
        (
            "claude_extensions",
            json!({ "cwd": "C:/app", "configDir": null }),
        ),
        ("claude_launch_defaults", json!({ "cwd": "C:/app" })),
        ("claude_hooks_off_by", tree.clone()),
        (
            "subagent_extras",
            json!({ "agent": "claude", "cwd": "C:/app" }),
        ),
        ("gemini_extension_linked", json!({})),
        (
            "plugins_list",
            json!({ "cli": "claude", "projectId": "p1" }),
        ),
        ("plugins_search", json!({ "cli": "codex", "query": "lint" })),
        ("studio_tree", project.clone()),
        ("studio_read", json!({ "projectId": "p1", "path": "a.rs" })),
        (
            "studio_version",
            json!({ "projectId": "p1", "path": "a.rs" }),
        ),
        ("git_status", path.clone()),
        ("git_worktree", path.clone()),
        ("repo_state", path.clone()),
        ("repo_history", path.clone()),
        ("repo_branches", path.clone()),
        (
            "review_changes",
            json!({ "path": "C:/app", "base": "main" }),
        ),
        (
            "review_file_diff",
            json!({ "path": "C:/app", "file": file, "base": null }),
        ),
        ("review_files", path.clone()),
        (
            "review_read_file",
            json!({ "path": "C:/app", "file": "a.rs" }),
        ),
        ("review_default_base", path.clone()),
        ("github_detect_repo", path),
        ("memory_instructions", project.clone()),
        ("memory_instructions_version", project.clone()),
        ("memory_learned", project.clone()),
        ("notes_all", project.clone()),
        ("notes_read", json!({ "projectId": "p1", "name": "a" })),
        ("notes_version", json!({ "projectId": "p1", "name": "a" })),
        ("skills_list", project.clone()),
        (
            "skills_read",
            json!({ "projectId": "p1", "source": "dummyplane", "name": "a" }),
        ),
        ("mission_backlog", tree.clone()),
        ("mission_checks", tree.clone()),
        (
            "mission_landing",
            json!({ "project": "C:/app", "worktree": "C:/app/w" }),
        ),
        ("worktree_has_rust", json!({ "folder": "C:/app" })),
        (
            "worktree_warm_states",
            json!({ "project": "C:/app", "worktrees": ["C:/app/w"] }),
        ),
        ("worktrees_folder", tree.clone()),
        (
            "worktrees_space",
            json!({ "project": "C:/app", "fresh": false }),
        ),
        ("worktrees_branches", tree.clone()),
        (
            "worktrees_rebuildable",
            json!({ "project": "C:/app", "worktree": "C:/app/w" }),
        ),
        ("worktrees_project_file", tree.clone()),
        ("worktrees_setup_commands", tree),
        ("worktrees_cleanup_available", json!({})),
        ("worktrees_cleanup_rules", json!({})),
    ]
}

/// Each change with the arguments a browser's page gives it.
fn changes() -> Vec<(&'static str, Value)> {
    let file = json!({ "path": "a.rs", "oldPath": null, "status": "modified", "added": 1, "removed": null });
    let with = |more: Value| {
        let mut args = json!({ "projectId": "p1" });
        args.as_object_mut()
            .unwrap()
            .extend(more.as_object().unwrap().clone());
        args
    };
    let named = with(json!({ "name": "a", "expected": "v" }));
    vec![
        (
            "repo_commit",
            with(json!({ "files": [file], "message": "m", "branch": "main", "stamps": {} })),
        ),
        (
            "repo_push",
            with(json!({ "branch": "main", "target": "origin/main", "head": "a1" })),
        ),
        ("repo_switch", with(json!({ "branch": "main" }))),
        ("repo_discard", with(json!({ "file": file, "stamp": "s" }))),
        (
            "studio_write",
            with(json!({ "path": "a.rs", "content": "x", "expected": "v" })),
        ),
        (
            "notes_write",
            with(json!({ "name": "a", "text": "x", "expected": null })),
        ),
        ("notes_remove", named.clone()),
        (
            "memory_write_fact",
            with(json!({ "name": "a", "about": "b", "text": "x", "expected": "v" })),
        ),
        ("memory_remove_fact", named.clone()),
        (
            "memory_write_instructions",
            with(json!({ "text": "x", "expected": "v" })),
        ),
        (
            "skills_write",
            with(json!({ "name": "a", "description": "d", "body": "x", "expected": null })),
        ),
        ("skills_delete", named),
        ("skills_restore", with(json!({ "name": "a", "kept": "k" }))),
        (
            "skills_copy",
            with(json!({ "name": "a", "from": "claude", "to": "dummyplane" })),
        ),
        ("full_auto_turn_off", json!({})),
    ]
}

fn args_of(command: &str) -> Value {
    samples()
        .into_iter()
        .chain(changes())
        .find(|(name, _)| *name == command)
        .map_or(json!({}), |(_, args)| args)
}

#[test]
fn every_command_answers_by_its_group_and_the_browser_s_rights() {
    let sampled: HashSet<&str> = samples().iter().map(|(name, _)| *name).collect();
    let reads: HashSet<&str> = GROUPS[0].1.iter().copied().collect();
    assert_eq!(sampled, reads, "a sample of each read");
    let made = changes().into_iter().map(|(name, _)| name).chain(LATER);
    let made: HashSet<&str> = made.collect();
    let listed: HashSet<&str> = GROUPS[1].1.iter().copied().collect();
    assert_eq!(made, listed, "a sample of each change, but those of later");
    for rights in [
        &[][..],
        &[Right::Chats],
        &[Right::Unknown],
        &[Right::Terminals],
        &[Right::App],
        ALL,
    ] {
        for command in registered() {
            let may = |right: Right| rights.contains(&right);
            let judged = judge(command.clone(), args_of(&command), &may);
            let said = match &judged {
                Ok(_) => "run",
                Err(error) => error.kind,
            };
            let wanted = match group_of(&command).unwrap() {
                Group::Window | Group::Never | Group::Desktop => "refused",
                _ if !may(right_for(&command)) => "right",
                Group::Adapt => "later",
                Group::Change if LATER.contains(&command.as_str()) => "later",
                Group::Read | Group::Change => "run",
            };
            assert_eq!(said, wanted, "{command} with {rights:?}: {judged:?}");
        }
    }
    let odd = ["", "Ping", "ping ", "plugin:shell|open", "eval"];
    for command in odd {
        let judged = judge(command.into(), json!({}), &|_| true);
        assert_eq!(judged.unwrap_err().kind, "unknown", "{command}");
    }
}

#[test]
fn a_call_takes_its_own_arguments_and_no_other() {
    let kind = |command: &str, args: Value| {
        judge(command.into(), args, &|_| true).map_or_else(|e| e.kind, |_| "run")
    };
    for (command, args) in samples().into_iter().chain(changes()) {
        let mut more = args.clone();
        more["extra"] = json!(1);
        assert_eq!(kind(command, more), "arguments", "{command}");
        assert_eq!(kind(command, json!([1])), "arguments", "{command}");
        if args != json!({}) {
            assert_eq!(kind(command, json!({})), "arguments", "{command}");
        }
    }
    assert_eq!(kind("ping", Value::Null), "run");
    // Another Claude account's folder, an option in a branch's place, a type that is not the command's.
    for (command, args) in [
        (
            "claude_extensions",
            json!({ "cwd": "C:/app", "configDir": "C:/x" }),
        ),
        (
            "review_changes",
            json!({ "path": "C:/app", "base": "--output=C:/x" }),
        ),
        (
            "plugins_search",
            json!({ "cli": "claude", "query": "--help" }),
        ),
        ("git_status", json!({ "path": 5 })),
        ("agent_models", json!({ "agent": "other", "cwd": "C:/app" })),
        ("claude_sessions_list", json!({ "cwd": null })),
        // A folder in the project's place, a branch that is an option, a save of no version, a folder of its own choosing.
        ("repo_switch", json!({ "path": "C:/app", "branch": "main" })),
        (
            "repo_switch",
            json!({ "projectId": "p1", "branch": "--force" }),
        ),
        (
            "studio_write",
            json!({ "projectId": "p1", "path": "a.rs", "content": "x", "expected": null }),
        ),
        (
            "skills_copy",
            json!({ "projectId": "p1", "name": "a", "from": "claude", "to": "C:/x" }),
        ),
    ] {
        assert_eq!(kind(command, args.clone()), "arguments", "{command} {args}");
    }
}

#[test]
fn a_page_is_greeted_then_calls_and_hears() {
    let (pages, _, told) = stub();
    let mut one = page(&pages, ALL);
    let hello = one.hear();
    let id = hello["page"].as_u64().unwrap();
    assert_eq!(
        hello,
        json!({ "t": "hello", "wire": 1, "page": id, "version": "1.2.3", "rights": ["chats", "app", "terminals"] })
    );
    let wait = Duration::from_secs(5);
    assert_eq!(told.recv_timeout(wait).unwrap(), Told::Arrived { page: id });
    assert_eq!(
        one.call(7, "ping", json!({})),
        json!({ "t": "answer", "id": 7, "ok": true, "value": "pong" })
    );
    assert_eq!(
        one.call(8, "list_projects", json!({})),
        json!({ "t": "answer", "id": 8, "ok": true, "bytes": "AP8H" })
    );
    let refused = one.call(9, "save_scene", json!({}));
    assert_eq!(
        (&refused["ok"], &refused["error"]["kind"]),
        (&json!(false), &json!("refused"))
    );
    let large = one.call(10, "list_shells", json!({}));
    assert_eq!(large["error"]["kind"], "tooLarge");
    // Whoever ran it forgot it: the page is not left waiting.
    let forgotten = one.call(11, "list_agents", json!({}));
    assert_eq!(
        (&forgotten["id"], &forgotten["error"]["kind"]),
        (&json!(11), &json!("text"))
    );

    let mut two = page(&pages, ALL);
    let second = two.hear()["page"].as_u64().unwrap();
    assert_eq!(
        told.recv_timeout(wait).unwrap(),
        Told::Arrived { page: second }
    );
    pages.event("agent-activity", r#"{"nodeId":"n1"}"#);
    pages.event("full-auto", "");
    for hears in [&mut one, &mut two] {
        assert_eq!(
            hears.hear(),
            json!({ "t": "event", "name": "agent-activity", "payload": { "nodeId": "n1" } })
        );
        assert_eq!(hears.hear()["payload"], Value::Null);
    }
    for n in 0..50 {
        pages.say(Some(second), &json!(n)).unwrap();
    }
    pages.say(None, &json!("all")).unwrap();
    assert_eq!(one.hear(), json!({ "t": "doc", "body": "all" }));
    for n in 0..50 {
        assert_eq!(two.hear()["body"], n);
    }
    two.say(&json!({ "t": "doc", "body": { "seq": 4 } }));
    let body = json!({ "seq": 4 });
    assert_eq!(
        told.recv_timeout(wait).unwrap(),
        Told::Doc { page: second, body }
    );
    drop(two);
    assert_eq!(
        told.recv_timeout(wait).unwrap(),
        Told::Left { page: second }
    );
    pages.say(Some(second), &json!("gone")).unwrap();
    assert!(pages.say(None, &json!("x".repeat(TO_PAGE))).is_err());
}

#[test]
fn what_the_window_hears_is_as_its_page_reads_it() {
    let said = |told: Told| serde_json::to_value(told).unwrap();
    assert_eq!(
        said(Told::Arrived { page: 3 }),
        json!({ "kind": "arrived", "page": 3 })
    );
    assert_eq!(
        said(Told::Doc {
            page: 3,
            body: json!([1])
        }),
        json!({ "kind": "doc", "page": 3, "body": [1] })
    );
}

#[test]
fn what_is_no_frame_of_these_ends_the_socket() {
    let doc = |size: usize| json!({ "t": "doc", "body": "x".repeat(size) }).to_string();
    for (opcode, payload, code) in [
        (0x3, b"{}".to_vec(), NOT_TEXT),
        (ws::BINARY, b"{}".to_vec(), NOT_A_FRAME),
        (ws::BINARY, vec![1; TYPED_MOST + 1], TOO_LONG),
        (ws::TEXT, b"{".to_vec(), NOT_A_FRAME),
        (ws::TEXT, br#"{"t":"act"}"#.to_vec(), NOT_A_FRAME),
        (
            ws::TEXT,
            br#"{"t":"call","id":-1,"command":"ping"}"#.to_vec(),
            NOT_A_FRAME,
        ),
        (ws::TEXT, doc(DOC_FROM_PAGE).into_bytes(), TOO_LONG),
        (ws::TEXT, vec![b' '; FROM_PAGE + 1], TOO_LONG),
        (ws::CLOSE, 1000u16.to_be_bytes().to_vec(), 1000),
    ] {
        let (pages, _, _told) = stub();
        let mut client = page(&pages, ALL);
        client.hear();
        client.raw(opcode, &payload);
        assert_eq!(client.closed(), code, "{opcode} {}", payload.len());
        assert!(lock(&pages.open).is_empty());
    }
    // A long word under the limit goes through.
    let (pages, _, told) = stub();
    let mut client = page(&pages, ALL);
    client.hear();
    client.raw(ws::TEXT, doc(DOC_FROM_PAGE - 100).as_bytes());
    told.recv().unwrap();
    assert!(matches!(told.recv().unwrap(), Told::Doc { .. }));
}

/// A page that leaves and comes back while its work goes on has no more of it.
#[test]
fn a_browser_s_calls_count_until_their_work_ends() {
    let (pages, ran, told) = stub();
    let pending = json!({ "t": "call", "id": 1, "command": "pty_list", "args": {} });
    for _ in 0..4 {
        let mut client = page(&pages, ALL);
        client.hear();
        for _ in 0..CALLS_MOST {
            client.say(&pending);
        }
        // Read by now: the busy ones are answered.
        client.call(99, "ping", json!({}));
        drop(client);
        while !matches!(told.recv().unwrap(), Told::Left { .. }) {}
    }
    assert_eq!(ran.try_iter().count(), CALLS_MOST);
    let mut other = page_of(&pages, "tablet", ALL);
    other.hear();
    assert_eq!(other.call(1, "ping", json!({}))["value"], "pong");
}

#[test]
fn a_browser_s_words_are_passed_on_at_a_measured_rate() {
    let start = Instant::now();
    let after = |seconds: f64| start + Duration::from_secs_f64(seconds);
    let mut few = Allowance::new(DOCS, start);
    let burst = (DOCS.words * DOCS.at_once) as usize;
    assert!((0..burst).all(|_| few.take(10, start).is_zero()));
    assert!(few.take(10, start) > Duration::ZERO);
    assert!(few.take(10, after(1.0)).is_zero());
    let mut long = Allowance::new(DOCS, start);
    let waits: Vec<Duration> = (0..64).map(|_| long.take(DOC_FROM_PAGE, start)).collect();
    // 4 MB at once, of which 2 are given: the last waits for the other two.
    assert!(waits[0].is_zero() && (3.9..4.1).contains(&waits[63].as_secs_f64()));

    let (pages, _, told) = stub();
    let mut client = page(&pages, ALL);
    client.hear();
    for n in 0..burst + 20 {
        client.say(&json!({ "t": "doc", "body": n }));
    }
    let from = Instant::now();
    told.recv().unwrap();
    // None is lost, and they keep their order.
    for n in 0..burst + 20 {
        assert!(matches!(told.recv().unwrap(), Told::Doc { body, .. } if body == n));
    }
    assert!(from.elapsed() > Duration::from_millis(300));
}

#[test]
fn a_page_has_so_many_calls_under_way_and_no_more() {
    let (pages, ran, _told) = stub();
    let mut client = page(&pages, ALL);
    client.hear();
    for id in 0..CALLS_MOST as u64 {
        client.say(&json!({ "t": "call", "id": id, "command": "pty_list", "args": {} }));
    }
    let busy = client.call(99, "ping", json!({}));
    assert_eq!(
        (&busy["id"], &busy["error"]["kind"]),
        (&json!(99), &json!("busy"))
    );
    assert_eq!(ran.try_iter().count(), CALLS_MOST);
}

#[test]
fn a_page_that_reads_too_slowly_is_let_go_and_holds_up_no_other() {
    let (pages, _, told) = stub();
    let slow = page(&pages, ALL);
    let mut quick = page(&pages, ALL);
    quick.hear();
    let word = json!("x".repeat(4 * 1024 * 1024));
    let from = Instant::now();
    for _ in 0..12 {
        pages.say(None, &word).unwrap();
        assert_eq!(quick.hear()["t"], "doc");
    }
    assert!(from.elapsed() < Duration::from_secs(20));
    // What it had not read is gone, and it is told why once it reads again.
    let mut slow = Client(slow.0);
    assert_eq!(slow.closed(), TOO_SLOW);
    let left = told
        .iter()
        .find(|told| matches!(told, Told::Left { .. }))
        .unwrap();
    assert!(matches!(left, Told::Left { .. }));
}

#[test]
fn an_act_goes_to_the_window_with_the_browser_it_is_from() {
    let (pages, _ran, told) = stub();
    let mut page = page(&pages, ALL);
    page.hear();
    told.recv().unwrap();
    let id = "0b9a5c1e-3f61-4c0e-9d51-6b7a0e2f4c11";
    let args = json!({ "nodeId": "n", "text": "Go on" });
    page.say(&json!({ "t": "act", "id": id, "act": "message", "args": args }));
    let heard = serde_json::to_value(told.recv().unwrap()).unwrap();
    assert_eq!(
        heard,
        json!({ "kind": "act", "page": 1, "browser": { "id": "phone", "name": "The phone" }, "id": id, "act": "message", "args": args })
    );
    // One that is none is answered at once, and the window hears nothing of it.
    page.say(&json!({ "t": "act", "id": id, "act": "turnFullAutoOn", "args": {} }));
    let refused = page.hear();
    assert_eq!(
        (&refused["t"], &refused["id"], &refused["error"]["kind"]),
        (&json!("acted"), &json!(id), &json!("arguments"))
    );
    assert!(told.try_recv().is_err());
    // What is no frame of ours ends the page.
    page.say(&json!({ "t": "act", "id": "1", "act": "message", "args": args }));
    assert_eq!(page.closed(), NOT_A_FRAME);
}

#[test]
fn an_edit_goes_to_the_window_with_the_browser_it_is_from() {
    let (pages, ran, told) = stub();
    let mut page = page(&pages, ALL);
    page.hear();
    told.recv().unwrap();
    let id = "0b9a5c1e-3f61-4c0e-9d51-6b7a0e2f4c11";
    let args = json!({ "nodeId": "n", "cardId": "k", "columnId": "done", "before": null });
    page.say(&json!({ "t": "edit", "id": id, "edit": "cardMove", "args": args }));
    let heard = serde_json::to_value(told.recv().unwrap()).unwrap();
    assert_eq!(
        heard,
        json!({ "kind": "edit", "page": 1, "browser": { "id": "phone", "name": "The phone" }, "id": id, "edit": "cardMove", "args": args })
    );
    // One that is none is answered at once, and neither the window nor a command hears of it.
    page.say(&json!({ "t": "edit", "id": id, "edit": "deleteNode", "args": { "nodeId": "n" } }));
    let refused = page.hear();
    assert_eq!(
        (&refused["t"], &refused["id"], &refused["error"]["kind"]),
        (&json!("acted"), &json!(id), &json!("arguments"))
    );
    assert!(told.try_recv().is_err());
    assert!(ran.try_recv().is_err());
    page.say(&json!({ "t": "edit", "id": "1", "edit": "cardMove", "args": args }));
    assert_eq!(page.closed(), NOT_A_FRAME);
}

#[test]
fn a_change_goes_with_the_browser_it_is_from_and_none_without_the_right() {
    let (pages, ran, _) = stub();
    let mut one = page_of(&pages, "tablet", ALL);
    one.hear();
    let (command, args) = changes().remove(2);
    assert_eq!(one.call(1, command, args.clone())["value"], "changed");
    let wait = Duration::from_secs(5);
    let made = ran.recv_timeout(wait).unwrap();
    assert!(made.starts_with("tablet: RepoSwitch"), "{made}");
    let mut chats = page(&pages, &[Right::Chats]);
    chats.hear();
    assert_eq!(chats.call(1, command, args)["error"]["kind"], "right");
    assert!(ran.try_recv().is_err());
    // As `BridgeTold` of `src/host/wire.ts`.
    let told = Told::Changed {
        browser: Named {
            id: "d".into(),
            name: "Safari".into(),
        },
        change: Done::Switched {
            project_id: "p".into(),
            branch: "fix".into(),
        },
    };
    assert_eq!(
        serde_json::to_value(told).unwrap(),
        json!({ "kind": "changed", "browser": { "id": "d", "name": "Safari" }, "change": { "did": "switched", "projectId": "p", "branch": "fix" } })
    );
}

#[test]
fn a_browser_that_lost_the_app_asks_for_nothing_more() {
    let (pages, _ran, told) = stub();
    let mut page = page(&pages, &[Right::Chats]);
    page.hear();
    told.recv().unwrap();
    let id = "0b9a5c1e-3f61-4c0e-9d51-6b7a0e2f4c11";
    let args = json!({ "nodeId": "n", "text": "Go on" });
    page.say(&json!({ "t": "act", "id": id, "act": "message", "args": args }));
    assert_eq!(page.hear()["error"]["kind"], "right");
    assert!(told.try_recv().is_err());
}

const EDIT: &str = "0b9a5c1e-3f61-4c0e-9d51-6b7a0e2f4c11";

#[test]
fn an_edit_is_no_longer_than_a_word() {
    let of = |size: usize| {
        let args = json!({ "nodeId": "n", "cardId": "k", "set": { "notes": "x".repeat(size) }, "was": { "notes": "" } });
        json!({ "t": "edit", "id": EDIT, "edit": "cardEdit", "args": args }).to_string()
    };
    let around = of(0).len();
    for (size, taken) in [
        (DOC_FROM_PAGE - around, true),
        (DOC_FROM_PAGE - around + 1, false),
        (FROM_PAGE, false),
    ] {
        let (pages, _ran, told) = stub();
        let mut client = page(&pages, ALL);
        client.hear();
        told.recv().unwrap();
        client.raw(ws::TEXT, of(size).as_bytes());
        if taken {
            assert!(matches!(told.recv().unwrap(), Told::Edit { .. }), "{size}");
        } else {
            assert_eq!(client.closed(), TOO_LONG, "{size}");
            assert!(matches!(told.recv().unwrap(), Told::Left { .. }), "{size}");
        }
    }
}

/// Counted with its words and its acts, over all its pages, one that is refused too: more pages say no more.
#[test]
fn a_browser_s_edits_are_passed_on_at_a_measured_rate() {
    let (pages, _ran, told) = stub();
    let mut clients: Vec<Client> = (0..2).map(|_| page(&pages, ALL)).collect();
    for client in &mut clients {
        client.hear();
        told.recv().unwrap();
    }
    let burst = (DOCS.words * DOCS.at_once) as usize;
    let args = json!({ "nodeId": "n", "text": "a", "was": "" });
    let from = Instant::now();
    for n in 0..burst + 40 {
        let edit = match n % 4 {
            0 => json!({ "t": "doc", "body": n }),
            1 => json!({ "t": "edit", "id": EDIT, "edit": "deleteNode", "args": {} }),
            _ => json!({ "t": "edit", "id": EDIT, "edit": "noteText", "args": args }),
        };
        clients[n % 2].say(&edit);
    }
    let passed = (burst + 40) * 3 / 4;
    for _ in 0..passed {
        let one = told.recv_timeout(Duration::from_secs(10)).unwrap();
        assert!(
            matches!(one, Told::Doc { .. } | Told::Edit { .. }),
            "{one:?}"
        );
    }
    // 40 more than at once, at 40 a second.
    let took = from.elapsed();
    assert!(took > Duration::from_millis(700), "{took:?}");
    let mut other = page_of(&pages, "tablet", ALL);
    other.hear();
    let from = Instant::now();
    other.call(1, "ping", json!({}));
    assert!(from.elapsed() < Duration::from_millis(500), "held up by it");
}

/// Whether it keeps running, and starts at sign-in, is set at the PC alone.
#[test]
fn a_page_does_not_say_whether_dummyplane_keeps_running() {
    let (pages, ran, _told) = stub();
    let mut client = page(&pages, ALL);
    client.hear();
    let commands = [
        "keep_running_state",
        "keep_running_set",
        "keep_running_close",
        "keep_running_hide",
        "keep_running_show",
        "keep_running_quit",
        "sign_in_set",
    ];
    // None of them is forgotten here.
    let there = registered();
    let named = there
        .iter()
        .filter(|name| name.starts_with("keep_running") || name.starts_with("sign_in"));
    assert_eq!(named.count(), commands.len());
    for (id, command) in commands.into_iter().enumerate() {
        for args in [
            json!({}),
            json!({ "on": true }),
            json!({ "onlyIfAway": false }),
        ] {
            let answer = client.call(id as u64, command, args);
            assert_eq!(answer["error"]["kind"], "refused", "{command}: {answer}");
        }
    }
    assert!(ran.try_recv().is_err());
}
