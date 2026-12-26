//! The socket a page of the whole app in a browser speaks over (`/dp/app`; its frames are in `src/host/wire.ts`): it reads
//! what the commands of `reads` answer, makes the changes of `changes`, hears the events of `EVENTS`, asks the app's window
//! for the acts of `acts`, and talks with it in words that are carried unread (`doc`).
//!
//! The door (`remote`) lets the page in, and cuts the socket when its browser is taken off. Each call is judged anew: its
//! command's group (`groups`), then what the browser may do as it stands on the list now, then its arguments. Nothing a
//! page sends reaches the app but through `App::run` and `App::change`, with a `Call` or a `Change` that names what it is.

pub mod acts;
pub mod changes;
#[cfg(all(windows, feature = "bridge-check"))]
pub mod check;
mod config_text;
pub mod edits;
pub mod files;
pub mod groups;
pub mod places;
pub mod pty;
pub mod reads;
mod repos;

use std::collections::{HashMap, VecDeque};
use std::io::{self, BufReader, Read, Write};
use std::net::{Shutdown, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Condvar, Mutex, Weak};
use std::time::{Duration, Instant};

use base64::Engine as _;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tauri::{AppHandle, Emitter, EventId, Listener};

use super::proxy::let_go;
use super::remote::Right;
use super::ws;
use crate::error::AppError;
use crate::sync::lock;
use acts::{Act, ActId};
use changes::{Change, Done, LATER};
use edits::Edit;
use groups::{Group, group_of, right_for};
use pty::{TYPED_A_SECOND, TYPED_MOST, Terminal, Watched};
pub use reads::{Answer, Call};

/// As `WIRE_VERSION` of `src/host/wire.ts`.
const WIRE: u32 = 1;
/// The events a page hears, as the window does: `APP_EVENTS` of `src/host/wire.ts`.
pub const EVENTS: [&str; 15] = [
    "agent-activity",
    "agent-background",
    "agent-memory",
    "agent-process",
    "agent-subagent",
    "agent-subagents",
    "agent-unheard",
    "agent-workplace",
    "subagent-output",
    "subagent-session-ended",
    "pty-exit",
    "claude-status",
    "codex-usage",
    "gemini-usage",
    "full-auto",
];

/// A page's message at most, and a word of its for the window.
const FROM_PAGE: usize = 1024 * 1024;
const DOC_FROM_PAGE: usize = 64 * 1024;
/// A message to a page at most, and what may wait for one that reads slowly.
const TO_PAGE: usize = 16 * 1024 * 1024;
const WAITING_MOST: usize = 32 * 1024 * 1024;
/// Calls of one browser under way at once, over all its pages: each counts until its work has ended, its page gone or not.
const CALLS_MOST: usize = 32;
/// A browser's words for the window, over all its pages: so many a second, and so many bytes, with a few seconds' worth at
/// once. One that says more is read more slowly.
const DOCS: Rate = Rate {
    words: 40.0,
    bytes: 512.0 * 1024.0,
    at_once: 4.0,
};
/// What it types into terminals: a hand, a key held down and a mouse that moves stay under it, and an agent that reads it
/// all goes on working.
const TYPED: Rate = Rate {
    words: 200.0,
    bytes: TYPED_A_SECOND as f64,
    at_once: 2.0,
};
/// Terminals it opens: each is a thread and a whole screen. Their bytes are not counted.
const WATCHES: Rate = Rate {
    words: 12.0,
    bytes: 1.0,
    at_once: 5.0,
};
const PING_EVERY: Duration = Duration::from_secs(20);
/// A page answers each ping: one that says nothing for so long is gone.
const SILENT_MOST: Duration = Duration::from_secs(70);
/// How often a read that waits looks whether its socket was cut: on Windows a cut does not wake it.
const LOOK_EVERY: Duration = Duration::from_secs(1);
/// A page that takes nothing for so long is gone.
const WRITE_TIMEOUT: Duration = Duration::from_secs(30);
const PIECE: usize = 64 * 1024;
/// How soon a page that is kept waiting is seen to have ended.
const PAUSE: Duration = Duration::from_millis(100);

const NOT_TEXT: u16 = 1003;
const NOT_A_FRAME: u16 = 1007;
const TOO_LONG: u16 = 1009;
const TOO_SLOW: u16 = 1013;

/// Why a call failed: the command's own error, or the door's (`DOOR_ERRORS` of `src/host/wire.ts`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct CallError {
    pub kind: &'static str,
    pub message: String,
}

impl CallError {
    pub fn door(kind: &'static str, message: &str) -> Self {
        Self {
            kind,
            message: message.to_string(),
        }
    }

    /// Of a command whose error is words alone.
    pub fn text(message: String) -> Self {
        Self {
            kind: "text",
            message,
        }
    }
}

impl From<AppError> for CallError {
    fn from(err: AppError) -> Self {
        Self {
            kind: err.kind(),
            message: err.to_string(),
        }
    }
}

/// What the window hears of a page.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum Told {
    Arrived {
        page: u64,
    },
    Left {
        page: u64,
    },
    Doc {
        page: u64,
        body: Value,
    },
    /// `browser` is the paired one the page is in, by its cookie: a page cannot say which it is.
    Act {
        page: u64,
        browser: Named,
        id: ActId,
        #[serde(flatten)]
        act: Act,
    },
    /// A change to a canvas or a board, for the window to make.
    Edit {
        page: u64,
        browser: Named,
        id: ActId,
        #[serde(flatten)]
        edit: Edit,
    },
    /// A change this browser made without the window (`changes`).
    Changed {
        browser: Named,
        change: Done,
    },
}

/// A paired browser, as the list has it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Named {
    pub id: String,
    pub name: String,
}

/// The app behind the socket.
pub trait App: Send + Sync {
    fn version(&self) -> String;
    /// Runs `call` and answers it by `asked`, whatever the time it takes; the caller does not wait.
    fn run(&self, call: Call, asked: Asked);
    /// As `run`, for a change `browser` makes: the window is told of it.
    fn change(&self, change: Change, browser: Named, asked: Asked);
    fn told(&self, told: Told);
    /// The terminal `node`, whether it runs or not.
    fn terminal(&self, node: &str) -> Arc<dyn Terminal>;
}

/// The browsers' pages of the whole app.
pub struct Pages {
    app: Box<dyn App>,
    open: Mutex<HashMap<u64, Arc<Page>>>,
    /// The browsers that have a page, or work under way, by their id on the list.
    browsers: Mutex<HashMap<String, Weak<Browser>>>,
    next: AtomicU64,
}

/// What a browser has asked for, whatever its pages.
struct Browser {
    calls: AtomicUsize,
    docs: Mutex<Allowance>,
    typed: Mutex<Allowance>,
    watches: Mutex<Allowance>,
    /// Terminals shown to it, over all its pages: each counts until its thread has ended.
    viewers: AtomicUsize,
}

/// So many words and bytes a second, with some seconds' worth at once.
#[derive(Clone, Copy)]
struct Rate {
    words: f64,
    bytes: f64,
    at_once: f64,
}

/// Words and bytes left to say, as time gives them back.
struct Allowance {
    rate: Rate,
    words: f64,
    bytes: f64,
    at: Instant,
}

impl Allowance {
    fn new(rate: Rate, at: Instant) -> Self {
        Self {
            rate,
            words: rate.words * rate.at_once,
            bytes: rate.bytes * rate.at_once,
            at,
        }
    }

    /// Counts a word of `size` bytes said at `now`: how long to wait before it is passed on.
    fn take(&mut self, size: usize, now: Instant) -> Duration {
        let past = now.saturating_duration_since(self.at).as_secs_f64();
        self.at = now;
        let Rate {
            words,
            bytes,
            at_once,
        } = self.rate;
        let back = |left: f64, rate: f64| (left + past * rate).min(rate * at_once);
        self.words = back(self.words, words) - 1.0;
        self.bytes = back(self.bytes, bytes) - size as f64;
        let owed = (-self.words / words).max(-self.bytes / bytes);
        Duration::from_secs_f64(owed.max(0.0))
    }
}

/// What a page is sent, in the order it is said.
#[derive(Default)]
struct Outbox {
    /// Each with its opcode.
    frames: VecDeque<(u8, Vec<u8>)>,
    size: usize,
    /// Nothing more goes in; the code it ends with, once what is before has gone. None when it is gone already.
    ended: Option<Option<u16>>,
}

struct Page {
    out: Mutex<Outbox>,
    more: Condvar,
    /// Something of it was taken: a terminal that waits to say more looks again.
    room: Condvar,
    browser: Arc<Browser>,
}

impl Page {
    fn send(&self, text: String) {
        self.push(ws::TEXT, text.into_bytes());
    }

    /// A terminal's frame (`pty`).
    fn bytes(&self, frame: Vec<u8>) {
        self.push(ws::BINARY, frame);
    }

    /// Waits up to `wait` until less than `most` waits for the page. False when more does, or it ended.
    fn has_room(&self, most: usize, wait: Duration) -> bool {
        let (out, _) = self
            .room
            .wait_timeout_while(lock(&self.out), wait, |out| {
                out.ended.is_none() && out.size >= most
            })
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        out.ended.is_none() && out.size < most
    }

    fn push(&self, opcode: u8, frame: Vec<u8>) {
        let mut out = lock(&self.out);
        if out.ended.is_some() {
            return;
        }
        if out.size + frame.len() > WAITING_MOST {
            // It could never catch up: it starts again from a snapshot.
            out.frames.clear();
            out.ended = Some(Some(TOO_SLOW));
        } else {
            out.size += frame.len();
            out.frames.push_back((opcode, frame));
        }
        self.more.notify_all();
    }

    fn is_ended(&self) -> bool {
        lock(&self.out).ended.is_some()
    }

    /// Reads on once `allowance` has room for what it just read.
    fn keep_to(&self, allowance: &Mutex<Allowance>, size: usize) {
        let wait = lock(allowance).take(size, Instant::now());
        self.pause(wait);
    }

    /// Waits before it reads on; not once the page has ended.
    fn pause(&self, wait: Duration) {
        let until = Instant::now() + wait;
        while !self.is_ended() {
            let left = until.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return;
            }
            std::thread::sleep(left.min(PAUSE));
        }
    }

    fn end(&self, code: Option<u16>) {
        lock(&self.out).ended.get_or_insert(code);
        self.more.notify_all();
        self.room.notify_all();
    }

    /// Writes what is said to the page until it ends.
    fn write(&self, to: &mut TcpStream) -> io::Result<()> {
        let mut ping = Instant::now() + PING_EVERY;
        loop {
            let next = {
                let mut out = lock(&self.out);
                loop {
                    if let Some((opcode, frame)) = out.frames.pop_front() {
                        out.size -= frame.len();
                        self.room.notify_all();
                        break Some((opcode, frame));
                    }
                    if let Some(code) = out.ended {
                        drop(out);
                        return match code {
                            Some(code) => frame(to, ws::CLOSE, &code.to_be_bytes()),
                            None => Ok(()),
                        };
                    }
                    let left = ping.saturating_duration_since(Instant::now());
                    if left.is_zero() {
                        break None;
                    }
                    out = self
                        .more
                        .wait_timeout(out, left)
                        .unwrap_or_else(std::sync::PoisonError::into_inner)
                        .0;
                }
            };
            if let Some((opcode, said)) = next {
                frame(to, opcode, &said)?;
            }
            if Instant::now() >= ping {
                frame(to, ws::PING, b"")?;
                ping = Instant::now() + PING_EVERY;
            }
        }
    }
}

/// Written in pieces, each within `WRITE_TIMEOUT`.
fn frame(to: &mut TcpStream, opcode: u8, payload: &[u8]) -> io::Result<()> {
    let mut whole = Vec::with_capacity(payload.len() + 14);
    ws::write_frame(&mut whole, opcode, payload, false)?;
    whole
        .chunks(PIECE)
        .try_for_each(|piece| to.write_all(piece))
}

/// What a page sends, `early` being what came with its request.
struct Incoming<'a> {
    early: &'a [u8],
    stream: BufReader<TcpStream>,
}

impl Read for Incoming<'_> {
    fn read(&mut self, into: &mut [u8]) -> io::Result<usize> {
        if self.early.is_empty() {
            self.stream.read(into)
        } else {
            self.early.read(into)
        }
    }
}

impl Incoming<'_> {
    /// Waits for the start of a message; false when none comes any more.
    fn wait(&self) -> io::Result<bool> {
        if !self.early.is_empty() || !self.stream.buffer().is_empty() {
            return Ok(true);
        }
        let until = Instant::now() + SILENT_MOST;
        let stream = self.stream.get_ref();
        stream.set_read_timeout(Some(LOOK_EVERY))?;
        let comes = loop {
            match stream.peek(&mut [0]) {
                Ok(n) => break n > 0,
                Err(err)
                    if matches!(
                        err.kind(),
                        io::ErrorKind::WouldBlock | io::ErrorKind::TimedOut
                    ) && Instant::now() < until => {}
                Err(err) => return Err(err),
            }
        };
        // The rest of a message that has begun.
        stream.set_read_timeout(Some(SILENT_MOST))?;
        Ok(comes)
    }
}

/// A call under way: answered once, and with an error when whoever ran it never did.
pub struct Asked {
    page: Arc<Page>,
    id: u64,
    answered: bool,
}

impl Asked {
    /// The page has left: nobody hears the answer.
    pub fn gone(&self) -> bool {
        self.page.is_ended()
    }

    pub fn answer(mut self, answer: Result<Answer, CallError>) {
        self.say(answer);
    }

    fn say(&mut self, answer: Result<Answer, CallError>) {
        if std::mem::replace(&mut self.answered, true) {
            return;
        }
        let id = self.id;
        let text = match answer {
            Ok(Answer::Value(value)) => {
                json!({ "t": "answer", "id": id, "ok": true, "value": value })
            }
            Ok(Answer::Bytes(bytes)) => {
                let bytes = base64::engine::general_purpose::STANDARD.encode(bytes);
                json!({ "t": "answer", "id": id, "ok": true, "bytes": bytes })
            }
            Err(error) => failure(id, &error),
        }
        .to_string();
        self.page.browser.calls.fetch_sub(1, Ordering::SeqCst);
        if text.len() <= TO_PAGE {
            return self.page.send(text);
        }
        let error = CallError::door("tooLarge", "The answer is too large to send to a browser.");
        self.page.send(failure(id, &error).to_string());
    }
}

impl Drop for Asked {
    fn drop(&mut self) {
        self.say(Err(CallError::text(
            "The call ended with no answer.".into(),
        )));
    }
}

fn failure(id: u64, error: &CallError) -> Value {
    json!({ "t": "answer", "id": id, "ok": false, "error": error })
}

#[derive(Deserialize)]
#[serde(tag = "t", rename_all = "camelCase")]
enum FromPage {
    Call {
        id: u64,
        command: String,
        #[serde(default)]
        args: Value,
    },
    Doc {
        body: Value,
    },
    Act {
        id: String,
        act: String,
        #[serde(default)]
        args: Value,
    },
    Edit {
        id: String,
        edit: String,
        #[serde(default)]
        args: Value,
    },
    /// Shows the terminal `node_id` under the number `stream` from here on (`pty`).
    #[serde(rename_all = "camelCase")]
    Watch {
        stream: u32,
        node_id: String,
    },
    Unwatch {
        stream: u32,
    },
}

/// What a page's call is, once judged.
#[derive(Debug)]
enum Judged {
    Read(Call),
    Change(Change),
}

/// Whether `command` may be called by a browser with these rights, and what it is then.
fn judge(command: String, args: Value, may: &dyn Fn(Right) -> bool) -> Result<Judged, CallError> {
    let group = group_of(&command)
        .ok_or_else(|| CallError::door("unknown", "dummyPlane has no such command."))?;
    if matches!(group, Group::Window | Group::Never | Group::Desktop) {
        log::info!("the app in a browser: refused {command}");
        return Err(CallError::door(
            "refused",
            "This is not done from a browser.",
        ));
    }
    if !may(right_for(&command)) {
        return Err(CallError::door("right", "This browser may not do this."));
    }
    if group == Group::Adapt || LATER.contains(&command.as_str()) {
        return Err(CallError::door(
            "later",
            "This cannot be done from a browser yet.",
        ));
    }
    let args = if args.is_null() { json!({}) } else { args };
    let named = json!({ "command": command, "args": args });
    match group {
        Group::Change => serde_json::from_value(named).map(Judged::Change),
        _ => serde_json::from_value(named).map(Judged::Read),
    }
    .map_err(|err| CallError {
        kind: "arguments",
        message: err.to_string(),
    })
}

impl Pages {
    pub fn new(app: Box<dyn App>) -> Self {
        Self {
            app,
            open: Mutex::default(),
            browsers: Mutex::default(),
            next: AtomicU64::new(1),
        }
    }

    fn browser(&self, id: &str) -> Arc<Browser> {
        let mut browsers = lock(&self.browsers);
        if let Some(there) = browsers.get(id).and_then(Weak::upgrade) {
            return there;
        }
        browsers.retain(|_, browser| browser.strong_count() > 0);
        let new = Arc::new(Browser {
            calls: AtomicUsize::new(0),
            docs: Mutex::new(Allowance::new(DOCS, Instant::now())),
            typed: Mutex::new(Allowance::new(TYPED, Instant::now())),
            watches: Mutex::new(Allowance::new(WATCHES, Instant::now())),
            viewers: AtomicUsize::new(0),
        });
        browsers.insert(id.to_string(), Arc::downgrade(&new));
        new
    }

    /// Serves one page's socket until it ends. `browser`: the paired browser it is of; `key`: its `Sec-WebSocket-Key`;
    /// `early`: what it sent already; `may`: what its browser may do, asked at each call.
    pub fn serve(
        &self,
        stream: TcpStream,
        browser: &Named,
        key: &str,
        early: &[u8],
        rights: &[Right],
        may: &dyn Fn(Right) -> bool,
    ) -> io::Result<()> {
        stream.set_write_timeout(Some(WRITE_TIMEOUT))?;
        let mut to = stream.try_clone()?;
        write!(
            to,
            "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: {}\r\n\r\n",
            ws::accept_key(key)
        )?;
        let id = self.next.fetch_add(1, Ordering::SeqCst);
        let page = Arc::new(Page {
            out: Mutex::default(),
            more: Condvar::new(),
            room: Condvar::new(),
            browser: self.browser(&browser.id),
        });
        page.send(
            json!({ "t": "hello", "wire": WIRE, "page": id, "version": self.app.version(), "rights": rights })
                .to_string(),
        );
        let mut whole = stream.try_clone()?;
        let read_ended = Arc::new(AtomicBool::new(false));
        let writing = {
            let (page, read_ended) = (page.clone(), read_ended.clone());
            std::thread::Builder::new()
                .name("app-bridge-write".into())
                .spawn(move || {
                    let _ = page.write(&mut to);
                    page.end(None);
                    // Its reader, when it still waits, hears of it.
                    if !read_ended.load(Ordering::SeqCst) {
                        let _ = to.shutdown(Shutdown::Both);
                    }
                })?
        };
        lock(&self.open).insert(id, page.clone());
        self.app.told(Told::Arrived { page: id });
        let from = Incoming {
            early,
            stream: BufReader::new(stream),
        };
        let code = self.read(id, browser, &page, from, may);
        lock(&self.open).remove(&id);
        self.app.told(Told::Left { page: id });
        read_ended.store(true, Ordering::SeqCst);
        page.end(code);
        let _ = writing.join();
        let_go(&mut whole);
        Ok(())
    }

    /// Takes what the page says until it ends; the code it is told then.
    fn read(
        &self,
        id: u64,
        browser: &Named,
        page: &Arc<Page>,
        mut from: Incoming,
        may: &dyn Fn(Right) -> bool,
    ) -> Option<u16> {
        // Dropped with the page: each terminal it watched is let go of.
        let mut watched = Watched::default();
        loop {
            if !from.wait().unwrap_or(false) {
                return None;
            }
            let message = match ws::read_message_within(&mut from, FROM_PAGE) {
                Ok(message) => message,
                Err(err) if err.kind() == io::ErrorKind::FileTooLarge => return Some(TOO_LONG),
                Err(_) => return None,
            };
            match message.opcode {
                ws::TEXT => {}
                // It answers each ping: an open page is a use of the browser's, and one that is off the list ends.
                ws::PING | ws::PONG if may(Right::App) => continue,
                ws::PING | ws::PONG => return None,
                ws::CLOSE => return Some(1000),
                ws::BINARY if message.payload.len() > TYPED_MOST => return Some(TOO_LONG),
                ws::BINARY => {
                    // Before it is written, and before the gate's lock: a question never waits for a browser's keys.
                    page.keep_to(&page.browser.typed, message.payload.len());
                    if !watched.typed(page, &message.payload, &|| may(Right::Terminals)) {
                        return Some(NOT_A_FRAME);
                    }
                    continue;
                }
                _ => return Some(NOT_TEXT),
            }
            match serde_json::from_slice(&message.payload) {
                Ok(FromPage::Call { id, command, args }) => {
                    // Counted before it is judged: a refusal is an answer too.
                    let busy = page.browser.calls.fetch_add(1, Ordering::SeqCst) >= CALLS_MOST;
                    let asked = Asked {
                        page: page.clone(),
                        id,
                        answered: false,
                    };
                    if busy {
                        let words = "Too many calls are under way.";
                        asked.answer(Err(CallError::door("busy", words)));
                        continue;
                    }
                    let name = command.clone();
                    match judge(command, args, may) {
                        Ok(Judged::Read(call)) => self.app.run(call, asked),
                        Ok(Judged::Change(change)) => {
                            // A file it saved is found again here, once its line has left the notifications.
                            log::info!(
                                "the app in a browser: {} asks: {name} {:?}",
                                browser.name,
                                change.about()
                            );
                            self.app.change(change, browser.clone(), asked);
                        }
                        Err(error) => asked.answer(Err(error)),
                    }
                }
                Ok(FromPage::Watch { stream, node_id }) => {
                    page.keep_to(&page.browser.watches, 0);
                    if !may(Right::App) {
                        return None;
                    }
                    watched.watch(page, stream, self.app.terminal(&node_id));
                }
                Ok(FromPage::Unwatch { stream }) => watched.unwatch(stream),
                Ok(FromPage::Doc { .. } | FromPage::Act { .. } | FromPage::Edit { .. })
                    if message.payload.len() > DOC_FROM_PAGE =>
                {
                    return Some(TOO_LONG);
                }
                Ok(FromPage::Doc { body }) => {
                    page.keep_to(&page.browser.docs, message.payload.len());
                    self.app.told(Told::Doc { page: id, body });
                }
                Ok(FromPage::Act {
                    id: act_id,
                    act,
                    args,
                }) => {
                    // Counted as a word: the window has as much to do for one.
                    let size = message.payload.len();
                    let wait = lock(&page.browser.docs).take(size, Instant::now());
                    page.pause(wait);
                    let Some(asked) = ActId::of(&act_id) else {
                        return Some(NOT_A_FRAME);
                    };
                    // Never its words: a message is between the person and their agent.
                    match acts::judge(&act, args, may) {
                        Ok(read) => {
                            if !matches!(read, Act::Became { .. }) {
                                log::info!("the app in a browser: {} asks: {act}", browser.name);
                            }
                            self.app.told(Told::Act {
                                page: id,
                                browser: browser.clone(),
                                id: asked,
                                act: read,
                            });
                        }
                        Err(error) => {
                            log::info!("the app in a browser: {} refused an act", browser.name);
                            page.send(
                                json!({ "t": "acted", "id": act_id, "error": error }).to_string(),
                            );
                        }
                    }
                }
                Ok(FromPage::Edit {
                    id: edit_id,
                    edit,
                    args,
                }) => {
                    let size = message.payload.len();
                    let wait = lock(&page.browser.docs).take(size, Instant::now());
                    page.pause(wait);
                    let Some(made) = ActId::of(&edit_id) else {
                        return Some(NOT_A_FRAME);
                    };
                    // Its name alone in the log: a card and a note are the person's words.
                    match edits::judge(&edit, args, may) {
                        Ok(read) => {
                            if !matches!(read, Edit::Points { .. }) {
                                log::info!("the app in a browser: {} edits: {edit}", browser.name);
                            }
                            self.app.told(Told::Edit {
                                page: id,
                                browser: browser.clone(),
                                id: made,
                                edit: read,
                            });
                        }
                        Err(error) => {
                            log::info!("the app in a browser: {} refused an edit", browser.name);
                            page.send(
                                json!({ "t": "acted", "id": edit_id, "error": error }).to_string(),
                            );
                        }
                    }
                }
                Err(_) => return Some(NOT_A_FRAME),
            }
        }
    }

    /// A word of the window's to `to`, or to every page.
    pub fn say(&self, to: Option<u64>, body: &Value) -> Result<(), String> {
        let text = json!({ "t": "doc", "body": body }).to_string();
        if text.len() > TO_PAGE {
            return Err("app-bridge-too-large: a word to a page has 16 MB at most".into());
        }
        let open = lock(&self.open);
        match to {
            Some(id) => {
                if let Some(page) = open.get(&id) {
                    page.send(text);
                }
            }
            None => open.values().for_each(|page| page.send(text.clone())),
        }
        Ok(())
    }

    /// Passes on an event of the app's, its payload as the app wrote it.
    pub fn event(&self, name: &str, payload: &str) {
        let open = lock(&self.open);
        if open.is_empty() {
            return;
        }
        let payload = if payload.is_empty() { "null" } else { payload };
        let text = format!(r#"{{"t":"event","name":"{name}","payload":{payload}}}"#);
        open.values().for_each(|page| page.send(text.clone()));
    }
}

/// dummyPlane itself.
pub struct Running(pub AppHandle);

impl App for Running {
    fn version(&self) -> String {
        self.0.package_info().version.to_string()
    }

    fn run(&self, call: Call, asked: Asked) {
        let app = self.0.clone();
        tauri::async_runtime::spawn(async move { reads::answer(&app, call, asked).await });
    }

    fn change(&self, change: Change, browser: Named, asked: Asked) {
        let app = self.0.clone();
        tauri::async_runtime::spawn(
            async move { changes::answer(&app, change, browser, asked).await },
        );
    }

    fn told(&self, told: Told) {
        let _ = self.0.emit_to("main", "app-bridge-told", told);
    }

    fn terminal(&self, node: &str) -> Arc<dyn Terminal> {
        Arc::new(pty::OfApp {
            app: self.0.clone(),
            node: node.to_string(),
        })
    }
}

/// The app's events passed on to the pages, for as long as this is held.
pub struct Hearing {
    app: AppHandle,
    heard: Vec<EventId>,
}

impl Hearing {
    pub fn start(app: &AppHandle, pages: &Arc<Pages>) -> Self {
        let heard = EVENTS
            .iter()
            .map(|name| {
                let pages = pages.clone();
                app.listen_any(*name, move |event| pages.event(name, event.payload()))
            })
            .collect();
        Self {
            app: app.clone(),
            heard,
        }
    }
}

impl Drop for Hearing {
    fn drop(&mut self) {
        for id in self.heard.drain(..) {
            self.app.unlisten(id);
        }
    }
}

#[cfg(test)]
pub mod tests;
