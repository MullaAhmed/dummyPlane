//! Terminals over a page's socket: a browser watches what a terminal prints, and types into it where it may. The bytes
//! travel in binary frames (`src/host/wire.ts`, "Terminals"), each terminal under a number the page chose.
//!
//! A page is sent output only as fast as it takes it: what it does not take waits in the terminal's own queue
//! (`pty::output`), which gives up what is behind and starts again from the whole screen. A slow page holds up neither
//! the terminal nor the page's other frames. The terminal keeps the PC's size: a page is told of it and sets none.
//!
//! What it types passes the terminal's gate (`pty::browsers`), under the `turn` it was typed in; the page is told of each
//! change of it. It is written as it is read, one after another and in order, so nothing waits here to be typed later.

use std::collections::HashMap;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use tauri::{AppHandle, Manager};

use super::Page;
use crate::agents::activity;
use crate::commands::agents;
use crate::pty::browsers::{Gate, Held, Standing};
use crate::pty::output::{Seen, Viewer};
use crate::pty::{PtyManager, Typed};

/// Terminals one page watches at once: each holds a thread, and up to 1 MB of output.
pub const WATCHED_MOST: usize = 24;
/// And one browser, over all its pages.
pub const VIEWERS_MOST: usize = 2 * WATCHED_MOST;
/// A message a page sends to a terminal at most: longer ones go by a file.
pub const TYPED_MOST: usize = 64 * 1024;
/// Bytes a browser types in a second, over all its terminals. A hand with a mouse that moves types 2 KB. On a busy PC,
/// Claude falls behind on 16 KB of arrows and Enters, and its own question comes many seconds late (`browsers_attacks`).
pub const TYPED_A_SECOND: usize = 8 * 1024;
/// What waits for a page at most before a terminal says more to it.
const AHEAD_MOST: usize = 512 * 1024;
/// How often a terminal that prints nothing looks whether browsers may type, and whether its page is there.
const LOOK_EVERY: Duration = Duration::from_millis(150);

/// Frames to a page: this byte, the terminal's number (`u32`, little endian as all of them), then:
const REPLAY: u8 = 1; // columns and rows (`u16` each), then the whole screen's bytes
const OUTPUT: u8 = 2; // the bytes that follow
const SIZE: u8 = 3; // columns and rows
const ENDED: u8 = 4; // why (`u8`): nothing more comes under this number
const STANDING: u8 = 5; // the turn (`u32`), and why it may not type (`u8`, 0 when it may)

const NOT_RUNNING: u8 = 0;
const TOO_MANY: u8 = 1;

/// Frames from a page: this byte, the terminal's number, the turn (`u32`) it was typed in, then:
const KEYS: u8 = 1; // xterm's bytes
const MESSAGE: u8 = 2; // a text, pasted and sent with Enter
const INTERRUPT: u8 = 3; // nothing: the agent's own interrupt key

/// Why a page may not type, as `STANDING` says it.
fn code_of(held: Option<Held>) -> u8 {
    match held {
        None => 0,
        Some(Held::View) => 1,
        Some(Held::Starting) => 2,
        Some(Held::Question) => 3,
        Some(Held::Dialog) => 5,
    }
}
/// This browser has no right to.
const NO_RIGHT: u8 = 4;

/// A terminal as the bridge reaches it.
pub trait Terminal: Send + Sync {
    fn view(&self) -> Option<Viewer>;
    fn gate(&self) -> Option<Arc<Gate>>;
    /// Types through the gate, `may` asking for the browser's right as it stands: why not, when it was not written.
    fn typed(
        &self,
        turn: u32,
        may: &dyn Fn() -> bool,
        typed: Typed,
    ) -> Result<(), Option<Standing>>;
}

/// One of the app's.
pub struct OfApp {
    pub app: AppHandle,
    pub node: String,
}

impl Terminal for OfApp {
    fn view(&self) -> Option<Viewer> {
        self.app.state::<PtyManager>().view(&self.node)
    }

    fn gate(&self) -> Option<Arc<Gate>> {
        self.app.state::<PtyManager>().gate(&self.node)
    }

    fn typed(
        &self,
        turn: u32,
        may: &dyn Fn() -> bool,
        typed: Typed,
    ) -> Result<(), Option<Standing>> {
        let pty = self.app.state::<PtyManager>();
        match pty.type_from_browser(&self.node, turn, may, typed) {
            Ok(Ok(last)) => {
                // As for the PC's own keys: an answer hands the agent's activity back to its output.
                agents::input(&self.app, &self.node, &last);
                Ok(())
            }
            Ok(Err(standing)) => Err(Some(standing)),
            // It ended meanwhile: its page hears so.
            Err(_) => Err(None),
        }
    }
}

/// The terminals one page watches, by the numbers it gave them.
#[derive(Default)]
pub struct Watched(HashMap<u32, Watch>);

struct Watch {
    terminal: Arc<dyn Terminal>,
    over: Arc<AtomicBool>,
}

impl Drop for Watch {
    fn drop(&mut self) {
        self.over.store(true, Ordering::SeqCst);
    }
}

/// One of the terminals shown to a browser, counted as long as it is.
struct Shown(Arc<Page>);

impl Shown {
    fn to(page: &Arc<Page>) -> Option<Self> {
        let shown = Self(page.clone());
        let before = page.browser.viewers.fetch_add(1, Ordering::SeqCst);
        (before < VIEWERS_MOST).then_some(shown)
    }
}

impl Drop for Shown {
    fn drop(&mut self) {
        self.0.browser.viewers.fetch_sub(1, Ordering::SeqCst);
    }
}

impl Watched {
    /// Shows `terminal` to `page` under `stream`, in place of what that number showed before.
    pub(super) fn watch(&mut self, page: &Arc<Page>, stream: u32, terminal: Arc<dyn Terminal>) {
        self.0.remove(&stream);
        // Those that ended are not counted.
        self.0.retain(|_, watch| !watch.over.load(Ordering::SeqCst));
        let shown = Shown::to(page).filter(|_| self.0.len() < WATCHED_MOST);
        let Some(shown) = shown else {
            return page.bytes(framed(ENDED, stream, &[TOO_MANY]));
        };
        let Some(viewer) = terminal.view() else {
            return page.bytes(framed(ENDED, stream, &[NOT_RUNNING]));
        };
        let over = Arc::new(AtomicBool::new(false));
        let showing = std::thread::Builder::new()
            .name("app-bridge-terminal".into())
            .spawn({
                let (page, terminal, over) = (page.clone(), terminal.clone(), over.clone());
                move || {
                    let _shown = shown;
                    show(&page, stream, viewer, &*terminal, &over);
                    over.store(true, Ordering::SeqCst);
                }
            });
        if let Err(err) = showing {
            log::error!("the app in a browser: a terminal is not shown: {err}");
            return page.bytes(framed(ENDED, stream, &[NOT_RUNNING]));
        }
        self.0.insert(stream, Watch { terminal, over });
    }

    pub(super) fn unwatch(&mut self, stream: u32) {
        self.0.remove(&stream);
    }

    /// Types what a page's frame says. False when it is no such frame.
    pub(super) fn typed(&self, page: &Page, frame: &[u8], may: &dyn Fn() -> bool) -> bool {
        let Some((head, rest)) = frame.split_at_checked(9) else {
            return false;
        };
        let number =
            |at: usize| u32::from_le_bytes([head[at], head[at + 1], head[at + 2], head[at + 3]]);
        let typed = match head[0] {
            KEYS => Typed::Keys(rest),
            MESSAGE => match std::str::from_utf8(rest) {
                Ok(text) => Typed::Text(text),
                Err(_) => return false,
            },
            INTERRUPT if rest.is_empty() => Typed::Interrupt,
            _ => return false,
        };
        let (stream, turn) = (number(1), number(5));
        // One that ended, or that the page left, while this was on its way.
        let Some(watch) = self.0.get(&stream) else {
            return true;
        };
        if watch.over.load(Ordering::SeqCst) {
            return true;
        }
        // What xterm answers to a program's queries is the PC's to say: a second answer would be read as keys.
        if matches!(typed, Typed::Keys(keys) if keys.is_empty() || activity::is_terminal_reply(keys))
        {
            return true;
        }
        if !may() {
            page.bytes(standing(stream, turn, NO_RIGHT));
            return true;
        }
        if let Err(Some(now)) = watch.terminal.typed(turn, may, typed) {
            // Told at once: the page typed on what it still showed.
            page.bytes(standing(stream, now.turn, code_of(now.held)));
        }
        true
    }
}

/// Sends what `viewer` sees until it, or the page, is over.
fn show(page: &Page, stream: u32, mut viewer: Viewer, terminal: &dyn Terminal, over: &AtomicBool) {
    let mut said = None;
    let mut look = Instant::now();
    while !over.load(Ordering::SeqCst) && !page.is_ended() {
        if said.is_none() || Instant::now() >= look {
            look = Instant::now() + LOOK_EVERY;
            let now = terminal.gate().map(|gate| gate.standing());
            if let Some(now) = now
                && said != Some(now)
            {
                said = Some(now);
                page.bytes(standing(stream, now.turn, code_of(now.held)));
            }
        }
        if !page.has_room(AHEAD_MOST, LOOK_EVERY) {
            continue;
        }
        match viewer.next(LOOK_EVERY) {
            Seen::Replay { data, cols, rows } => {
                let mut whole = sized(cols, rows);
                whole.extend_from_slice(&data);
                page.bytes(framed(REPLAY, stream, &whole));
            }
            Seen::Output(data) => page.bytes(framed(OUTPUT, stream, &data)),
            Seen::Size { cols, rows } => page.bytes(framed(SIZE, stream, &sized(cols, rows))),
            Seen::Quiet => {}
            Seen::Ended => return page.bytes(framed(ENDED, stream, &[NOT_RUNNING])),
        }
    }
}

fn framed(kind: u8, stream: u32, rest: &[u8]) -> Vec<u8> {
    let mut frame = Vec::with_capacity(rest.len() + 5);
    frame.push(kind);
    frame.extend_from_slice(&stream.to_le_bytes());
    frame.extend_from_slice(rest);
    frame
}

fn standing(stream: u32, turn: u32, code: u8) -> Vec<u8> {
    let mut rest = turn.to_le_bytes().to_vec();
    rest.push(code);
    framed(STANDING, stream, &rest)
}

fn sized(cols: u16, rows: u16) -> Vec<u8> {
    [cols.to_le_bytes(), rows.to_le_bytes()].concat()
}

#[cfg(all(test, windows))]
#[path = "pty_tests.rs"]
mod tests;
