//! Terminals over real sockets, in real Windows terminals.

use std::net::Shutdown;

use super::super::super::remote::Right;
use super::super::super::ws;
use super::super::tests::{ALL, Client, page, stub_with};
use super::*;
use crate::pty::browsers::{Kind, Question};
use crate::pty::output::QUEUE_MOST;
use crate::pty::pty_size;
use crate::pty::session::OutputSink;
use crate::pty::shell::SpawnPlan;
use crate::sync::lock;
use serde_json::json;
use std::sync::Mutex;

const SOON: Duration = Duration::from_secs(10);

/// The PC's own view of a terminal.
#[derive(Clone, Default)]
struct Desktop(Arc<Mutex<Vec<u8>>>);

impl OutputSink for Desktop {
    fn send(&self, bytes: &[u8]) -> bool {
        lock(&self.0).extend_from_slice(bytes);
        true
    }
}

impl Desktop {
    fn holds(&self, text: &str) -> bool {
        String::from_utf8_lossy(&lock(&self.0)).contains(text)
    }
}

fn until(what: &str, mut is: impl FnMut() -> bool) {
    let end = Instant::now() + SOON;
    while !is() {
        assert!(Instant::now() < end, "no {what}");
        std::thread::sleep(Duration::from_millis(10));
    }
}

/// A cmd that says nothing of its own but what it echoes, and what the PC sees of it.
fn terminal(pty: &PtyManager, node: &str, browsers: Kind) -> Desktop {
    let desktop = Desktop::default();
    let plan = SpawnPlan {
        program: "cmd.exe".into(),
        args: ["/d", "/q", "/k", "prompt $g"].map(String::from).to_vec(),
        cwd: std::env::temp_dir(),
        env: vec![],
        env_remove: vec![],
        initial_input: None,
        interrupt: Some(b"\x1b"),
        watch_agents: false,
        browsers,
    };
    pty.spawn(
        node,
        plan,
        pty_size(80, 24),
        Box::new(desktop.clone()),
        Box::new(|| {}),
        |_| {},
    )
    .unwrap();
    until("cursor query", || desktop.holds("\x1b[6n"));
    pty.write(node, b"\x1b[1;1R").unwrap();
    until("prompt", || desktop.holds(">"));
    desktop
}

#[derive(Debug, PartialEq)]
enum Frame {
    Replay(u16, u16, Vec<u8>),
    Output(Vec<u8>),
    Size(u16, u16),
    Ended(u8),
    Standing(u32, u8),
}

/// The next terminal frame of `stream`.
fn next(page: &mut Client, stream: u32) -> Frame {
    loop {
        let message = page.message();
        assert_eq!(message.opcode, ws::BINARY, "{message:?}");
        let (head, rest) = message.payload.split_at(5);
        if head[1..] != stream.to_le_bytes() {
            continue;
        }
        let two = |at: usize| u16::from_le_bytes([rest[at], rest[at + 1]]);
        return match head[0] {
            REPLAY => Frame::Replay(two(0), two(2), rest[4..].to_vec()),
            OUTPUT => Frame::Output(rest.to_vec()),
            SIZE => Frame::Size(two(0), two(2)),
            ENDED => Frame::Ended(rest[0]),
            STANDING => Frame::Standing(
                u32::from_le_bytes([rest[0], rest[1], rest[2], rest[3]]),
                rest[4],
            ),
            other => panic!("kind {other}"),
        };
    }
}

/// Reads until the terminal has printed `text`; the last standing heard on the way.
fn read_until(page: &mut Client, stream: u32, text: &str) -> Option<(u32, u8)> {
    let mut all = Vec::new();
    let mut standing = None;
    while !String::from_utf8_lossy(&all).contains(text) {
        match next(page, stream) {
            Frame::Replay(_, _, data) => all = data,
            Frame::Output(data) => all.extend(data),
            Frame::Standing(turn, code) => standing = Some((turn, code)),
            Frame::Size(..) => {}
            Frame::Ended(why) => panic!("ended ({why}) before {text}"),
        }
    }
    standing
}

fn standing_of(page: &mut Client, stream: u32) -> (u32, u8) {
    loop {
        if let Frame::Standing(turn, code) = next(page, stream) {
            return (turn, code);
        }
    }
}

fn watch(page: &mut Client, stream: u32, node: &str) {
    page.say(&json!({ "t": "watch", "stream": stream, "nodeId": node }));
}

fn types(page: &mut Client, kind: u8, stream: u32, turn: u32, rest: &[u8]) {
    let head = [
        &[kind][..],
        &stream.to_le_bytes(),
        &turn.to_le_bytes(),
        rest,
    ];
    page.raw(ws::BINARY, &head.concat());
}

#[test]
fn a_page_watches_and_types_beside_the_pc() {
    let pty = Arc::new(PtyManager::default());
    let desktop = terminal(&pty, "n1", Kind::Free);
    let (pages, _, _told) = stub_with(pty.clone());
    let mut one = page(&pages, ALL);
    let mut two = page(&pages, ALL);
    let turn = pty.gate("n1").unwrap().standing().turn;
    for page in [&mut one, &mut two] {
        page.hear();
        watch(page, 7, "n1");
        assert_eq!(standing_of(page, 7), (turn, 0));
        let Frame::Replay(80, 24, screen) = next(page, 7) else {
            panic!("the screen first");
        };
        assert!(String::from_utf8_lossy(&screen).contains('>'));
    }
    types(&mut one, KEYS, 7, turn, b"echo from-%OS%\r");
    // What xterm answers to a query is dropped: the PC's answered already.
    types(&mut one, KEYS, 7, turn, b"\x1b[1;1R");
    read_until(&mut one, 7, "from-Windows_NT");
    read_until(&mut two, 7, "from-Windows_NT");
    until("the PC's own view", || desktop.holds("from-Windows_NT"));
    assert!(!desktop.holds("[1;1R"));
    types(&mut two, MESSAGE, 7, turn, "echo é-%OS%".as_bytes());
    read_until(&mut one, 7, "é-Windows_NT");
    // The PC changes the size: the page is told.
    pty.resize("n1", pty_size(100, 30)).unwrap();
    while next(&mut two, 7) != Frame::Size(100, 30) {}
    // The number is taken over by another terminal, then let go of.
    terminal(&pty, "n2", Kind::View);
    watch(&mut two, 7, "n2");
    while standing_of(&mut two, 7).1 != 1 {}
    two.say(&json!({ "t": "unwatch", "stream": 7 }));
    watch(&mut two, 8, "gone");
    assert_eq!(next(&mut two, 8), Frame::Ended(NOT_RUNNING));
    // Its end is said.
    pty.kill("n1");
    while next(&mut one, 7) != Frame::Ended(NOT_RUNNING) {}
    types(&mut one, KEYS, 7, turn, b"x");
    one.say(&json!({ "t": "call", "id": 1, "command": "ping", "args": {} }));
    assert_eq!(one.hear()["value"], "pong");
    pty.kill("n2");
}

#[test]
fn a_page_without_the_right_watches_alone() {
    let pty = Arc::new(PtyManager::default());
    let desktop = terminal(&pty, "n1", Kind::Free);
    let (pages, _, _told) = stub_with(pty.clone());
    let mut page = page(&pages, &[Right::App]);
    page.hear();
    watch(&mut page, 1, "n1");
    let (turn, code) = standing_of(&mut page, 1);
    assert_eq!(code, 0);
    for (kind, rest) in [
        (KEYS, &b"echo no\r"[..]),
        (MESSAGE, b"echo no"),
        (INTERRUPT, b""),
    ] {
        types(&mut page, kind, 1, turn, rest);
        assert_eq!(standing_of(&mut page, 1), (turn, NO_RIGHT));
    }
    pty.write("n1", b"echo pc-%OS%\r").unwrap();
    read_until(&mut page, 1, "pc-Windows_NT");
    assert!(!desktop.holds("echo no"));
    pty.kill("n1");
}

/// This test's own process stands for the terminal's agent, its session open.
fn opens(gate: &Gate) -> String {
    let key = gate.hello(std::process::id(), None).unwrap();
    assert!(gate.heard(&key));
    key
}

/// A question comes between a message's text and its Enter: a browser may answer an ordinary one, but not with that.
#[test]
fn a_message_s_enter_is_dropped_when_a_question_came_since_its_text() {
    let pty = Arc::new(PtyManager::default());
    let desktop = terminal(&pty, "n1", Kind::Agent);
    let gate = pty.gate("n1").unwrap();
    let key = opens(&gate);
    let send = |text: &str, meanwhile: &dyn Fn()| {
        let turn = gate.standing().turn;
        std::thread::scope(|threads| {
            let sent = threads.spawn(|| {
                pty.type_from_browser("n1", turn, &|| true, Typed::Text(text))
                    .unwrap()
            });
            until("the text", || desktop.holds(text));
            meanwhile();
            sent.join().unwrap()
        })
    };
    let ordinary = send("echo one-%OS%", &|| {
        gate.ask_plainly();
    });
    assert_eq!(ordinary.unwrap_err().held, None);
    let kept = send("&echo two-%OS%", &|| {
        gate.ask(Question {
            id: Some("t1".into()),
            by: None,
        });
    });
    assert!(kept.unwrap_err().held.is_some());
    std::thread::sleep(Duration::from_millis(300));
    assert!(!desktop.holds("one-Windows_NT") && !desktop.holds("two-Windows_NT"));
    gate.over("t1", &key);
    assert!(send("&echo three-%OS%", &|| {}).is_ok());
    until("all of it, sent at last", || {
        desktop.holds("three-Windows_NT")
    });
    pty.kill("n1");
}

/// A watch that ended takes no keys for the terminal started since under the same name, nor does the one of before's turn.
#[test]
fn a_watch_that_is_over_types_into_no_later_terminal() {
    let pty = Arc::new(PtyManager::default());
    terminal(&pty, "n1", Kind::Free);
    let (pages, _, _told) = stub_with(pty.clone());
    let mut page = page(&pages, ALL);
    page.hear();
    watch(&mut page, 1, "n1");
    let (old, _) = standing_of(&mut page, 1);
    pty.kill("n1");
    while next(&mut page, 1) != Frame::Ended(NOT_RUNNING) {}
    until("the end", || !pty.is_running("n1"));
    let desktop = terminal(&pty, "n1", Kind::Free);
    let now = pty.gate("n1").unwrap().standing().turn;
    assert_ne!(old, now);
    // Even with the turn of the new one, which this page was never told.
    for turn in [old, now] {
        types(&mut page, KEYS, 1, turn, b"echo stale\r");
        types(&mut page, MESSAGE, 1, turn, b"echo stale");
    }
    watch(&mut page, 2, "n1");
    let (turn, _) = standing_of(&mut page, 2);
    types(&mut page, KEYS, 2, old, b"echo stale\r");
    types(&mut page, KEYS, 2, turn, b"echo fresh-%OS%\r");
    read_until(&mut page, 2, "fresh-Windows_NT");
    assert!(!desktop.holds("stale"));
    pty.kill("n1");
}

/// A page that floods its terminal is read at the browser's rate, and a question is taken at once meanwhile.
#[test]
fn a_flood_of_keys_is_read_slowly_and_holds_up_no_question() {
    let pty = Arc::new(PtyManager::default());
    terminal(&pty, "n1", Kind::Agent);
    let gate = pty.gate("n1").unwrap();
    opens(&gate);
    let (pages, _, _told) = stub_with(pty.clone());
    let mut page = page(&pages, ALL);
    page.hear();
    watch(&mut page, 1, "n1");
    let turn = gate.standing().turn;
    let from = Instant::now();
    let frame = vec![b'\x1b'; 60 * 1024];
    for _ in 0..5 {
        types(&mut page, KEYS, 1, turn, &frame);
    }
    std::thread::sleep(Duration::from_millis(300));
    let asked = Instant::now();
    gate.ask(Question {
        id: Some("t1".into()),
        by: None,
    });
    assert!(
        asked.elapsed() < Duration::from_millis(200),
        "{:?}",
        asked.elapsed()
    );
    page.say(&json!({ "t": "call", "id": 1, "command": "ping", "args": {} }));
    // 300 KB, of which 128 are given at once.
    while page.message().opcode == ws::BINARY {}
    assert!(
        from.elapsed() > Duration::from_millis(2000),
        "{:?}",
        from.elapsed()
    );
    pty.kill("n1");
}

/// Over all its pages, and however often it opens the same number again.
#[test]
fn a_browser_is_shown_so_many_terminals_over_all_its_pages() {
    let pty = Arc::new(PtyManager::default());
    terminal(&pty, "n1", Kind::Free);
    let (pages, _, _told) = stub_with(pty.clone());
    let mut open: Vec<Client> = (0..3).map(|_| page(&pages, ALL)).collect();
    for page in &mut open[..2] {
        page.hear();
        for stream in 0..WATCHED_MOST as u32 {
            watch(page, stream, "n1");
        }
    }
    until("viewers", || pty.viewers("n1") == VIEWERS_MOST);
    let third = &mut open[2];
    third.hear();
    watch(third, 1, "n1");
    assert_eq!(next(third, 1), Frame::Ended(TOO_MANY));
    drop(open.remove(0));
    until("the first page's end", || pty.viewers("n1") <= WATCHED_MOST);
    let third = &mut open[1];
    let mut most = 0;
    for _ in 0..90 {
        watch(third, 1, "n1");
        most = most.max(pty.viewers("n1"));
    }
    assert!(most <= VIEWERS_MOST, "{most}");
    pty.kill("n1");
}

/// Keys sent before a question, and read by the PC after it was asked, or after it was answered.
#[test]
fn keys_on_their_way_never_reach_what_came_since() {
    let pty = Arc::new(PtyManager::default());
    let desktop = terminal(&pty, "n1", Kind::Agent);
    let (pages, _, _told) = stub_with(pty.clone());
    let mut page = page(&pages, ALL);
    page.hear();
    watch(&mut page, 1, "n1");
    assert_eq!(standing_of(&mut page, 1).1, 2);
    let gate = pty.gate("n1").unwrap();
    let key = opens(&gate);
    let (free, code) = standing_of(&mut page, 1);
    assert_eq!(code, 0);
    let question = Question {
        id: Some("t1".into()),
        by: None,
    };
    gate.ask(question);
    types(&mut page, KEYS, 1, free, b"echo early\r");
    types(&mut page, MESSAGE, 1, free, b"echo early");
    types(&mut page, INTERRUPT, 1, free, b"");
    let held = standing_of(&mut page, 1);
    assert_eq!(held.1, 3);
    types(&mut page, KEYS, 1, held.0, b"echo early\r");
    assert!(gate.over("t1", &key));
    types(&mut page, KEYS, 1, free, b"echo early\r");
    types(&mut page, KEYS, 1, held.0, b"echo early\r");
    let mut now = held;
    while now.1 != 0 {
        now = standing_of(&mut page, 1);
    }
    types(&mut page, KEYS, 1, now.0, b"echo late-%OS%\r");
    read_until(&mut page, 1, "late-Windows_NT");
    assert!(!desktop.holds("early"));
    pty.kill("n1");
}

#[test]
fn a_page_that_reads_slowly_gets_the_screen_again_and_holds_up_nobody() {
    let pty = Arc::new(PtyManager::default());
    let desktop = terminal(&pty, "n1", Kind::Free);
    let (pages, _, _told) = stub_with(pty.clone());
    let mut slow = page(&pages, ALL);
    slow.hear();
    watch(&mut slow, 1, "n1");
    let Frame::Standing(turn, 0) = next(&mut slow, 1) else {
        panic!("how it may be typed into first");
    };
    let (mut replays, mut read, mut last) = (0, 0, Vec::new());
    let mut take = |slow: &mut Client, last: &mut Vec<u8>| {
        let taken = match next(slow, 1) {
            Frame::Replay(_, _, data) => {
                replays += 1;
                last.clear();
                data
            }
            Frame::Output(data) => data,
            _ => return 0,
        };
        read += taken.len();
        last.extend_from_slice(&taken);
        taken.len()
    };
    // More than its queue, what waits for the page and the sockets hold together. The page takes 128 KB
    // each ten seconds meanwhile and says it is there: one that takes less than `PIECE` in `WRITE_TIMEOUT` is cut off.
    let from = Instant::now();
    pty.write("n1", b"for /l %i in (1,1,20000) do @echo line-%i-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx\r")
        .unwrap();
    pty.write("n1", b"echo over-%OS%\r").unwrap();
    let end = Instant::now() + Duration::from_secs(180);
    let mut heard = Instant::now();
    while !desktop.holds("over-Windows_NT") {
        assert!(Instant::now() < end, "the terminal was held up");
        std::thread::sleep(Duration::from_millis(50));
        if heard.elapsed() > Duration::from_secs(10) {
            heard = Instant::now();
            slow.raw(ws::PONG, b"");
            let mut taken = 0;
            while taken < 128 * 1024 && slow.has_more() {
                taken += take(&mut slow, &mut last);
            }
        }
    }
    println!("printed in {:?}", from.elapsed());
    let printed = lock(&desktop.0).len();
    while !String::from_utf8_lossy(&last).contains("over-Windows_NT") {
        take(&mut slow, &mut last);
    }
    println!("{replays} screens, {read} bytes read of {printed} printed");
    assert!(printed > QUEUE_MOST && replays >= 2 && read < printed);
    types(&mut slow, KEYS, 1, turn, b"echo still-%OS%\r");
    read_until(&mut slow, 1, "still-Windows_NT");
    pty.kill("n1");
}

#[test]
fn a_page_cut_off_lets_its_terminals_go_at_once() {
    let pty = Arc::new(PtyManager::default());
    terminal(&pty, "n1", Kind::Free);
    let (pages, _, _told) = stub_with(pty.clone());
    let mut cut = page(&pages, ALL);
    cut.hear();
    for stream in 0..WATCHED_MOST as u32 {
        watch(&mut cut, stream, "n1");
    }
    watch(&mut cut, 99, "n1");
    assert_eq!(next(&mut cut, 99), Frame::Ended(TOO_MANY));
    // One more fits once another was let go of.
    cut.say(&json!({ "t": "unwatch", "stream": 3 }));
    watch(&mut cut, 99, "n1");
    assert!(matches!(next(&mut cut, 99), Frame::Standing(..)));
    until("viewers", || pty.viewers("n1") == WATCHED_MOST);
    let from = Instant::now();
    cut.0.shutdown(Shutdown::Both).unwrap();
    until("the viewers' end", || pty.viewers("n1") == 0);
    println!("let go after {:?}", from.elapsed());
    assert!(from.elapsed() < Duration::from_secs(2));
    pty.kill("n1");
}
