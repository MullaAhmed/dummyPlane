//! A terminal's output and who sees it: the desktop's own viewer, and any number of others (`Viewer`).
//!
//! The desktop's viewer (`OutputSink`) is sent each chunk by the thread that reads the terminal; attaching again
//! replaces it. Another viewer (a paired browser: docs/design/web-whole-app.md, stage 4b; nothing opens one yet) is
//! never sent anything: it takes its output from a queue of its own, so one that stalls slows neither the terminal nor
//! the others. For stage 4b:
//!
//! ```ignore
//! let Some(mut viewer) = pty.view(&node_id) else { /* not running: show its saved scrollback */ };
//! loop {
//!     match viewer.next(PING_EVERY) {
//!         Seen::Replay { data, cols, rows } => /* reset the screen, set its size, write `data` */,
//!         Seen::Output(data) => /* write `data` */,
//!         Seen::Size { cols, rows } => /* set the screen's size, and nothing else */,
//!         Seen::Quiet => /* nothing in that time: ping, to find out when the page is gone */,
//!         Seen::Ended => break,
//!     }
//! }
//! // Dropping the viewer detaches it.
//! ```
//!
//! What the caller must hold to:
//! - A replay carries past queries of the program: the answers xterm gives are not to be sent on. Nor are those it
//!   gives to live output, which the desktop's xterm answers already.
//! - A viewer sets no size: the terminal has the desktop's. Whether it may type is the caller's to check
//!   (`PtyManager::write`).
//! - Each viewer may hold `QUEUE_MOST`: how many a page may open is the caller's to limit.

use std::collections::VecDeque;
use std::sync::{Arc, Condvar, Mutex, PoisonError};
use std::time::Duration;

use portable_pty::PtySize;

use super::scrollback::{SCROLLBACK_CAPACITY, Scrollback};
use super::session::OutputSink;
use crate::sync::lock;

/// What waits for one viewer at most. One that falls further behind loses its queue and gets a replay instead.
pub const QUEUE_MOST: usize = 1024 * 1024;
/// Small chunks are joined up to this size: one message each.
const JOINED_MOST: usize = 64 * 1024;
/// What a change of size counts for in the queue, so that many of them fill it too.
const SIZE_COST: usize = 64;

/// The scrollback and the viewers share one lock, so that a replay and what follows it never miss or double a chunk
/// read at the same time.
pub struct Output {
    pub scrollback: Scrollback,
    /// The desktop's viewer.
    sink: Option<Box<dyn OutputSink>>,
    others: Vec<Arc<Queue>>,
    size: PtySize,
    ended: bool,
}

impl Output {
    pub fn new(sink: Box<dyn OutputSink>, size: PtySize, history: &[u8]) -> Self {
        Self {
            scrollback: Scrollback::with_history(SCROLLBACK_CAPACITY, history),
            sink: Some(sink),
            others: Vec::new(),
            size,
            ended: false,
        }
    }

    /// A chunk the terminal printed.
    pub fn push(&mut self, chunk: &[u8]) {
        self.scrollback.push(chunk);
        if self.sink.as_ref().is_some_and(|sink| !sink.send(chunk)) {
            self.sink = None;
        }
        for queue in &self.others {
            queue.push(chunk);
        }
    }

    /// The desktop's viewer, in place of the one before. The replay is always sent, even when empty, so the first
    /// message on a new sink is the replay: the frontend relies on that to ignore the answers xterm gives to terminal
    /// queries replayed from the past.
    pub fn attach(&mut self, sink: Box<dyn OutputSink>) {
        sink.send(&self.scrollback.snapshot());
        self.sink = Some(sink);
    }

    /// The terminal changed size, which cleared its xterm's scroll margins.
    pub fn resized(&mut self, size: PtySize) {
        self.scrollback.resized();
        if (self.size.cols, self.size.rows) != (size.cols, size.rows) {
            for queue in &self.others {
                queue.resized(size);
            }
        }
        self.size = size;
    }

    #[cfg(test)]
    pub fn viewers(&self) -> usize {
        self.others.len()
    }

    /// No more output comes: the other viewers read what is left, then hear the end.
    pub fn end(&mut self) {
        self.ended = true;
        for queue in self.others.drain(..) {
            queue.end();
        }
    }
}

/// What a viewer reads next.
#[derive(Debug, PartialEq, Eq)]
pub enum Seen {
    /// The whole screen anew, in place of all that was read before: the first thing a viewer reads, and again each time
    /// it fell too far behind.
    Replay { data: Vec<u8>, cols: u16, rows: u16 },
    /// Output that follows what was read last.
    Output(Vec<u8>),
    /// The size of the terminal from here on.
    Size { cols: u16, rows: u16 },
    /// Nothing came in the time given.
    Quiet,
    /// The terminal's process ended and all its output was read.
    Ended,
}

/// One more viewer of a terminal, detached when dropped. It keeps the output it reads, never the process.
pub struct Viewer {
    output: Arc<Mutex<Output>>,
    queue: Arc<Queue>,
}

impl Viewer {
    pub fn new(output: &Arc<Mutex<Output>>) -> Self {
        let queue = Arc::new(Queue::default());
        let mut held = lock(output);
        if held.ended {
            queue.end();
        } else {
            held.others.push(queue.clone());
        }
        drop(held);
        Self {
            output: output.clone(),
            queue,
        }
    }

    /// Waits up to `wait` for what comes next.
    pub fn next(&mut self, wait: Duration) -> Seen {
        if let Some(seen) = self.queue.take(wait) {
            return seen;
        }
        // Taken when it is read, not when the viewer fell behind: it costs nothing while it stalls. Under the output's
        // lock, so what is queued from here on follows it.
        let output = lock(&self.output);
        let data = output.scrollback.snapshot();
        lock(&self.queue.state).behind = false;
        Seen::Replay {
            data,
            cols: output.size.cols,
            rows: output.size.rows,
        }
    }
}

impl Drop for Viewer {
    fn drop(&mut self) {
        lock(&self.output)
            .others
            .retain(|queue| !Arc::ptr_eq(queue, &self.queue));
    }
}

/// What waits for one viewer. Its lock is held for moments only, never while the viewer sends: the thread that reads
/// the terminal takes it. It is taken after the output's, never before.
struct Queue {
    state: Mutex<Waiting>,
    came: Condvar,
}

struct Waiting {
    items: VecDeque<Item>,
    /// What `items` counts for, `QUEUE_MOST` at most.
    held: usize,
    /// The next thing to read is a replay: nothing is queued until it was taken.
    behind: bool,
    ended: bool,
}

enum Item {
    Output(Vec<u8>),
    Size(PtySize),
}

impl Default for Queue {
    fn default() -> Self {
        Self {
            state: Mutex::new(Waiting {
                items: VecDeque::new(),
                held: 0,
                behind: true,
                ended: false,
            }),
            came: Condvar::new(),
        }
    }
}

impl Queue {
    fn push(&self, chunk: &[u8]) {
        let mut state = lock(&self.state);
        if !state.room_for(chunk.len()) {
            return;
        }
        match state.items.back_mut() {
            Some(Item::Output(last)) if last.len() + chunk.len() <= JOINED_MOST => {
                last.extend_from_slice(chunk);
            }
            _ => state.items.push_back(Item::Output(chunk.to_vec())),
        }
        self.came.notify_one();
    }

    fn resized(&self, size: PtySize) {
        let mut state = lock(&self.state);
        if state.room_for(SIZE_COST) {
            state.items.push_back(Item::Size(size));
            self.came.notify_one();
        }
    }

    fn end(&self) {
        lock(&self.state).ended = true;
        self.came.notify_one();
    }

    /// What waits, or comes within `wait`; none when a replay is due.
    fn take(&self, wait: Duration) -> Option<Seen> {
        let (mut state, _) = self
            .came
            .wait_timeout_while(lock(&self.state), wait, |state| {
                state.items.is_empty() && !state.behind && !state.ended
            })
            .unwrap_or_else(PoisonError::into_inner);
        if state.behind {
            return None;
        }
        Some(match state.items.pop_front() {
            Some(Item::Output(data)) => {
                state.held -= data.len();
                Seen::Output(data)
            }
            Some(Item::Size(size)) => {
                state.held -= SIZE_COST;
                Seen::Size {
                    cols: size.cols,
                    rows: size.rows,
                }
            }
            None if state.ended => Seen::Ended,
            None => Seen::Quiet,
        })
    }
}

impl Waiting {
    /// Counts `more` in, or empties the queue for a replay when it is full. False when nothing is to be queued.
    fn room_for(&mut self, more: usize) -> bool {
        if self.behind {
            return false;
        }
        if self.held + more > QUEUE_MOST {
            self.items = VecDeque::new();
            self.held = 0;
            self.behind = true;
            return false;
        }
        self.held += more;
        true
    }
}

#[cfg(test)]
mod tests {
    use std::sync::mpsc;

    use super::*;

    const SOON: Duration = Duration::from_secs(10);
    const NOW: Duration = Duration::ZERO;

    fn size(cols: u16, rows: u16) -> PtySize {
        crate::pty::pty_size(cols, rows)
    }

    #[derive(Clone, Default)]
    struct Desktop(Arc<Mutex<Vec<Vec<u8>>>>);

    impl OutputSink for Desktop {
        fn send(&self, bytes: &[u8]) -> bool {
            lock(&self.0).push(bytes.to_vec());
            true
        }
    }

    impl Desktop {
        fn all(&self) -> Vec<u8> {
            lock(&self.0).concat()
        }
    }

    fn output(history: &[u8]) -> (Arc<Mutex<Output>>, Desktop) {
        let desktop = Desktop::default();
        let output = Output::new(Box::new(desktop.clone()), size(80, 24), history);
        (Arc::new(Mutex::new(output)), desktop)
    }

    fn replay(data: &[u8]) -> Seen {
        Seen::Replay {
            data: data.to_vec(),
            cols: 80,
            rows: 24,
        }
    }

    #[test]
    fn a_viewer_reads_the_replay_then_what_follows() {
        let (output, desktop) = output(b"old ");
        lock(&output).push(b"before ");
        let mut viewer = Viewer::new(&output);
        // Printed before the viewer read anything: in the replay, and not again after it.
        lock(&output).push(b"between ");
        assert_eq!(viewer.next(NOW), replay(b"old before between "));
        assert_eq!(viewer.next(NOW), Seen::Quiet);
        lock(&output).push(b"one ");
        lock(&output).push(b"two");
        assert_eq!(viewer.next(NOW), Seen::Output(b"one two".to_vec()));
        assert_eq!(viewer.next(NOW), Seen::Quiet);
        assert_eq!(desktop.all(), b"before between one two");
    }

    #[test]
    fn an_empty_terminal_still_replays_first() {
        let (output, _) = output(b"");
        assert_eq!(Viewer::new(&output).next(NOW), replay(b""));
    }

    #[test]
    fn the_desktop_attaches_again_alone_and_the_others_go_on() {
        let (output, first) = output(b"");
        let mut viewer = Viewer::new(&output);
        assert_eq!(viewer.next(NOW), replay(b""));
        lock(&output).push(b"a");
        let second = Desktop::default();
        lock(&output).attach(Box::new(second.clone()));
        lock(&output).push(b"b");
        assert_eq!(first.all(), b"a");
        assert_eq!(*lock(&second.0), [b"a".to_vec(), b"b".to_vec()]);
        assert_eq!(viewer.next(NOW), Seen::Output(b"ab".to_vec()));
    }

    #[test]
    fn a_viewer_that_never_reads_holds_no_more_than_its_queue_and_starts_again_from_a_replay() {
        let (output, desktop) = output(b"");
        let mut stalled = Viewer::new(&output);
        let mut other = Viewer::new(&output);
        assert_eq!(stalled.next(NOW), replay(b""));
        assert_eq!(other.next(NOW), replay(b""));
        let chunk = [b'x'; 16 * 1024];
        let (mut sent, mut read) = (0, 0);
        while sent <= QUEUE_MOST * 3 {
            lock(&output).push(&chunk);
            sent += chunk.len();
            let state = lock(&stalled.queue.state);
            assert!(state.held <= QUEUE_MOST);
            let held: usize = state
                .items
                .iter()
                .map(|item| match item {
                    Item::Output(data) => data.len(),
                    Item::Size(_) => SIZE_COST,
                })
                .sum();
            assert_eq!(held, state.held);
            drop(state);
            // The one beside it is not touched by it.
            let Seen::Output(data) = other.next(NOW) else {
                panic!("the other viewer reads on");
            };
            read += data.len();
        }
        assert_eq!(read, sent);
        assert_eq!(desktop.all().len(), sent);
        assert!(lock(&stalled.queue.state).items.is_empty(), "let go of");
        lock(&output).push(b"\nnext to last\nlast");
        let Seen::Replay { data, .. } = stalled.next(NOW) else {
            panic!("a replay, once behind");
        };
        assert!(data.ends_with(b"next to last\nlast"));
        lock(&output).push(b" live");
        assert_eq!(stalled.next(NOW), Seen::Output(b" live".to_vec()));
    }

    /// Lines of growing numbers read by a viewer slower than they come: whatever it lost to a replay, what it shows is
    /// whole from there on, each line once.
    #[test]
    fn nothing_is_lost_or_doubled_while_the_terminal_prints() {
        const LINES: usize = 400_000;
        let (output, _) = output(b"");
        let mut viewer = Viewer::new(&output);
        let printing = output.clone();
        let printer = std::thread::spawn(move || {
            let text: Vec<u8> = (0..LINES)
                .flat_map(|n| format!("{n}\n").into_bytes())
                .collect();
            // Cut anywhere, as a terminal's reads are.
            for chunk in text.chunks(1009) {
                lock(&printing).push(chunk);
            }
            lock(&printing).end();
        });
        let (mut shown, mut replays, mut reads) = (Vec::new(), 0, 0);
        loop {
            match viewer.next(SOON) {
                Seen::Replay { data, .. } => {
                    check_lines(&shown, None);
                    shown = data;
                    replays += 1;
                }
                Seen::Output(data) => shown.extend(data),
                Seen::Ended => break,
                other => panic!("{other:?}"),
            }
            reads += 1;
            if reads % 4 == 0 {
                std::thread::sleep(Duration::from_millis(1));
            }
        }
        printer.join().unwrap();
        assert!(replays >= 1);
        check_lines(&shown, Some(LINES - 1));
    }

    /// Each whole line of `shown` is the one before plus one, and the last is `last`.
    fn check_lines(shown: &[u8], last: Option<usize>) {
        let text = std::str::from_utf8(shown).unwrap();
        let text = text.strip_prefix("\x1b[0m").unwrap_or(text);
        let whole = text.rfind('\n').map_or("", |end| &text[..end]);
        let numbers: Vec<usize> = whole.lines().map(|line| line.parse().unwrap()).collect();
        assert!(numbers.windows(2).all(|pair| pair[1] == pair[0] + 1));
        if last.is_some() {
            assert_eq!(numbers.last().copied(), last);
        }
    }

    #[test]
    fn a_change_of_size_is_told_in_its_place() {
        let (output, _) = output(b"");
        let mut viewer = Viewer::new(&output);
        assert_eq!(viewer.next(NOW), replay(b""));
        lock(&output).push(b"wide");
        lock(&output).resized(size(40, 10));
        // The same size again says nothing.
        lock(&output).resized(size(40, 10));
        lock(&output).push(b"narrow");
        assert_eq!(viewer.next(NOW), Seen::Output(b"wide".to_vec()));
        assert_eq!(viewer.next(NOW), Seen::Size { cols: 40, rows: 10 });
        assert_eq!(viewer.next(NOW), Seen::Output(b"narrow".to_vec()));
        assert_eq!(viewer.next(NOW), Seen::Quiet);
        // One that comes later has it in its replay.
        assert_eq!(
            Viewer::new(&output).next(NOW),
            Seen::Replay {
                data: b"widenarrow".to_vec(),
                cols: 40,
                rows: 10
            }
        );
    }

    #[test]
    fn a_detached_viewer_is_let_go_of() {
        let (output, desktop) = output(b"");
        let (kept, gone) = (Viewer::new(&output), Viewer::new(&output));
        let queue = Arc::downgrade(&gone.queue);
        drop(gone);
        assert!(queue.upgrade().is_none());
        assert_eq!(lock(&output).others.len(), 1);
        lock(&output).push(b"on");
        assert_eq!(desktop.all(), b"on");
        drop(kept);
        assert!(lock(&output).others.is_empty());
    }

    #[test]
    fn the_end_comes_after_what_is_left() {
        let (output, _) = output(b"");
        let mut viewer = Viewer::new(&output);
        assert_eq!(viewer.next(NOW), replay(b""));
        let mut unread = Viewer::new(&output);
        lock(&output).push(b"bye");
        lock(&output).end();
        assert_eq!(viewer.next(NOW), Seen::Output(b"bye".to_vec()));
        assert_eq!(viewer.next(NOW), Seen::Ended);
        assert_eq!(viewer.next(NOW), Seen::Ended);
        // One that had read nothing, and one that comes too late, still see the screen.
        assert_eq!(unread.next(NOW), replay(b"bye"));
        assert_eq!(unread.next(NOW), Seen::Ended);
        let mut late = Viewer::new(&output);
        assert_eq!(late.next(NOW), replay(b"bye"));
        assert_eq!(late.next(NOW), Seen::Ended);
    }

    #[test]
    fn a_waiting_viewer_wakes_for_output_and_for_the_end() {
        let (output, _) = output(b"");
        let mut viewer = Viewer::new(&output);
        assert_eq!(viewer.next(NOW), replay(b""));
        let (tx, rx) = mpsc::channel();
        let waiting = std::thread::spawn(move || {
            for _ in 0..2 {
                tx.send(viewer.next(Duration::from_secs(60))).unwrap();
            }
        });
        std::thread::sleep(Duration::from_millis(50));
        lock(&output).push(b"now");
        assert_eq!(
            rx.recv_timeout(SOON).unwrap(),
            Seen::Output(b"now".to_vec())
        );
        lock(&output).end();
        assert_eq!(rx.recv_timeout(SOON).unwrap(), Seen::Ended);
        waiting.join().unwrap();
    }

    /// What a 16 KB chunk costs the thread that reads the terminal:
    /// `cargo test --lib a_chunk_costs -- --ignored --nocapture`.
    #[test]
    #[ignore = "a measure"]
    fn what_a_chunk_costs() {
        let chunk = [b'x'; 16 * 1024];
        let mut took = [Vec::new(), Vec::new(), Vec::new()];
        for _ in 0..15 {
            for (times, stalled) in took.iter_mut().zip([0, 1, 8]) {
                let (output, _) = output(b"");
                let mut viewers: Vec<Viewer> = (0..stalled).map(|_| Viewer::new(&output)).collect();
                for viewer in &mut viewers {
                    viewer.next(NOW);
                }
                let started = std::time::Instant::now();
                for _ in 0..1000 {
                    lock(&output).push(&chunk);
                }
                times.push(started.elapsed() / 1000);
            }
        }
        for (times, stalled) in took.iter_mut().zip([0, 1, 8]) {
            times.sort();
            println!("{stalled} stalled: median {:?} a chunk", times[7]);
        }
    }
}
