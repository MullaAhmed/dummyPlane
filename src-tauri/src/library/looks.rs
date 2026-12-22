//! How many looks at a folder's setup run at once, and who they are for. A look asks git (twice for each repository) and
//! reads every file of the setup: at the start of the app a dozen terminals starting and the Library page's list of
//! folders did it all together, git slowed to a crawl on the one disk, and most looks ran out of time (305 warnings
//! "git did not say in time" in one start, 2026-12-21).
//!
//! - One look at a folder is shared by those who ask for it, never one made before they asked: a look that has not begun
//!   takes everyone who asks; one that has begun is followed by one more, which takes those who ask meanwhile. So no
//!   caller gets what was read before it asked, and a burst of N calls costs at most two looks.
//! - Only `MOST` looks run at once. The turn is waited for before a look begins, and its time starts then: waiting never
//!   counts as git being slow.
//! - A look for a start (a terminal, a chat, the question asked before one) goes before a look for a list on screen
//!   (`in_background`), which also leaves one place free: a start never waits for a list.

use std::cell::Cell;
use std::collections::HashMap;
use std::hash::Hash;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex};

use crate::sync::lock;

/// How many looks run at once, at most.
const MOST: usize = 3;
/// Of those places, how many a look for a list on screen leaves to the starts.
const FOR_STARTS: usize = 1;

thread_local! {
    static BACKGROUND: Cell<bool> = const { Cell::new(false) };
}

/// Runs `work`, whose looks are for a list on screen or the like: they give way to a start's.
pub fn in_background<T>(work: impl FnOnce() -> T) -> T {
    let before = BACKGROUND.replace(true);
    let done = work();
    BACKGROUND.set(before);
    done
}

/// Whether this thread's looks are for a start.
pub fn for_a_start() -> bool {
    !BACKGROUND.get()
}

/// What a look ended in, for those waiting for it.
enum Ended<T> {
    Waiting,
    Done(T),
    /// The look panicked: whoever waits makes its own.
    Failed,
}

struct Slot<T> {
    ended: Mutex<Ended<T>>,
    ready: Condvar,
    /// The look has its turn, and goes on: what is asked now is for the next.
    begun: AtomicBool,
    /// A start waits for it.
    start: AtomicBool,
}

impl<T: Clone> Slot<T> {
    fn new(start: bool) -> Self {
        Self {
            ended: Mutex::new(Ended::Waiting),
            ready: Condvar::new(),
            begun: AtomicBool::new(false),
            start: AtomicBool::new(start),
        }
    }

    /// What the look gave; none when it failed.
    fn wait(&self) -> Option<T> {
        let mut ended = lock(&self.ended);
        loop {
            match &*ended {
                Ended::Done(value) => return Some(value.clone()),
                Ended::Failed => return None,
                Ended::Waiting => {
                    ended = self
                        .ready
                        .wait(ended)
                        .unwrap_or_else(std::sync::PoisonError::into_inner);
                }
            }
        }
    }

    fn end(&self, ended: Ended<T>) {
        *lock(&self.ended) = ended;
        self.ready.notify_all();
    }
}

struct Entry<T> {
    /// The look that holds the folder: waiting for its turn, or at it.
    current: Option<Arc<Slot<T>>>,
    /// The look after it, for those who asked once `current` had begun.
    next: Option<Arc<Slot<T>>>,
}

struct State<K, T> {
    folders: HashMap<K, Entry<T>>,
    running: usize,
    /// The looks that have their folder and wait for a turn.
    queued: Vec<Arc<Slot<T>>>,
}

/// The looks of one kind of thing, by what they look at.
pub struct Looks<K, T> {
    state: Mutex<State<K, T>>,
    /// Something ended or arrived: the looks that wait look again.
    changed: Condvar,
    most: usize,
    for_starts: usize,
}

impl<K: Hash + Eq + Clone, T: Clone> Looks<K, T> {
    pub fn new() -> Self {
        Self::with(MOST, FOR_STARTS)
    }

    pub fn with(most: usize, for_starts: usize) -> Self {
        Self {
            state: Mutex::new(State {
                folders: HashMap::new(),
                running: 0,
                queued: Vec::new(),
            }),
            changed: Condvar::new(),
            most,
            for_starts,
        }
    }

    /// The look at `key`, made by `work` once it has its turn, or the one it shares with those who ask at the same time.
    /// `start`: a start waits for it.
    pub fn get(&self, key: K, start: bool, work: impl FnOnce() -> T) -> T {
        let mut state = lock(&self.state);
        let entry = state.folders.entry(key.clone()).or_insert(Entry {
            current: None,
            next: None,
        });
        // One that has not begun, or is to come, reads what is there after this call.
        let shared = match (&entry.current, &entry.next) {
            (Some(current), _) if !current.begun.load(Ordering::SeqCst) => Some(current.clone()),
            (_, Some(next)) => Some(next.clone()),
            _ => None,
        };
        if let Some(slot) = shared {
            if start && !slot.start.swap(true, Ordering::SeqCst) {
                self.changed.notify_all();
            }
            drop(state);
            return slot.wait().unwrap_or_else(work);
        }
        let slot = Arc::new(Slot::new(start));
        if entry.current.is_some() {
            entry.next = Some(slot.clone());
        } else {
            entry.current = Some(slot.clone());
        }
        // Its folder first, then its turn.
        loop {
            let holds = state
                .folders
                .get(&key)
                .and_then(|entry| entry.current.as_ref())
                .is_some_and(|current| Arc::ptr_eq(current, &slot));
            if holds {
                break;
            }
            state = self.wait(state);
        }
        state.queued.push(slot.clone());
        while !self.may_run(&state, &slot) {
            state = self.wait(state);
        }
        state.queued.retain(|queued| !Arc::ptr_eq(queued, &slot));
        state.running += 1;
        slot.begun.store(true, Ordering::SeqCst);
        drop(state);
        // A start that left the queue no longer holds the lists back.
        self.changed.notify_all();

        let mut finish = Finish {
            looks: self,
            key,
            slot: &slot,
            result: None,
        };
        let value = work();
        finish.result = Some(value.clone());
        value
    }

    fn wait<'a>(
        &self,
        state: std::sync::MutexGuard<'a, State<K, T>>,
    ) -> std::sync::MutexGuard<'a, State<K, T>> {
        self.changed
            .wait(state)
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// Whether `slot` may go on: a place is free; for a list, one beyond those left to the starts, and no start waits.
    fn may_run(&self, state: &State<K, T>, slot: &Arc<Slot<T>>) -> bool {
        if slot.start.load(Ordering::SeqCst) {
            return state.running < self.most;
        }
        state.running < self.most.saturating_sub(self.for_starts)
            && !state
                .queued
                .iter()
                .any(|queued| queued.start.load(Ordering::SeqCst))
    }
}

impl<K: Hash + Eq + Clone, T: Clone> Default for Looks<K, T> {
    fn default() -> Self {
        Self::new()
    }
}

/// Ends a look whatever becomes of it: its turn is given back, its folder goes to the next look, and those who wait for
/// it are told.
struct Finish<'a, K: Hash + Eq + Clone, T: Clone> {
    looks: &'a Looks<K, T>,
    key: K,
    slot: &'a Arc<Slot<T>>,
    result: Option<T>,
}

impl<K: Hash + Eq + Clone, T: Clone> Drop for Finish<'_, K, T> {
    fn drop(&mut self) {
        {
            let mut state = lock(&self.looks.state);
            state.running -= 1;
            if let Some(entry) = state.folders.get_mut(&self.key) {
                entry.current = entry.next.take();
                if entry.current.is_none() {
                    state.folders.remove(&self.key);
                }
            }
        }
        self.slot.end(match self.result.take() {
            Some(value) => Ended::Done(value),
            None => Ended::Failed,
        });
        self.looks.changed.notify_all();
    }
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::AtomicUsize;
    use std::time::Duration;

    use super::*;

    /// A look that lasts `time`, and counts how many run at once.
    struct Work {
        made: AtomicUsize,
        active: AtomicUsize,
        peak: AtomicUsize,
    }

    impl Work {
        fn new() -> Self {
            Self {
                made: AtomicUsize::new(0),
                active: AtomicUsize::new(0),
                peak: AtomicUsize::new(0),
            }
        }

        fn look(&self, time: Duration) -> usize {
            let made = self.made.fetch_add(1, Ordering::SeqCst) + 1;
            let now = self.active.fetch_add(1, Ordering::SeqCst) + 1;
            self.peak.fetch_max(now, Ordering::SeqCst);
            std::thread::sleep(time);
            self.active.fetch_sub(1, Ordering::SeqCst);
            made
        }
    }

    const SHORT: Duration = Duration::from_millis(80);

    #[test]
    fn those_who_ask_for_one_folder_together_share_one_look() {
        let looks: Looks<&str, usize> = Looks::new();
        let work = Work::new();
        let answers: Vec<usize> = std::thread::scope(|scope| {
            let asked: Vec<_> = (0..10)
                .map(|_| scope.spawn(|| looks.get("a", true, || work.look(SHORT))))
                .collect();
            asked.into_iter().map(|one| one.join().unwrap()).collect()
        });
        // The first begins; the rest come at once, and share the one that follows it, at most.
        assert!(work.made.load(Ordering::SeqCst) <= 2, "{answers:?}");
        assert!(answers.iter().all(|made| *made >= 1));
    }

    #[test]
    fn nobody_gets_a_look_made_before_it_asked() {
        let looks: Looks<&str, usize> = Looks::new();
        let work = Work::new();
        std::thread::scope(|scope| {
            let first =
                scope.spawn(|| looks.get("a", true, || work.look(Duration::from_millis(300))));
            // The first has begun when this asks: it is answered by the look after it.
            while work.made.load(Ordering::SeqCst) == 0 {
                std::thread::sleep(Duration::from_millis(5));
            }
            let second = looks.get("a", true, || work.look(SHORT));
            assert_eq!(first.join().unwrap(), 1);
            assert_eq!(second, 2);
        });
    }

    #[test]
    fn only_so_many_looks_run_at_once() {
        let looks: Looks<usize, usize> = Looks::with(3, 1);
        let work = Work::new();
        std::thread::scope(|scope| {
            for at in 0..12 {
                let (looks, work) = (&looks, &work);
                scope.spawn(move || looks.get(at, true, || work.look(SHORT)));
            }
        });
        assert_eq!(work.made.load(Ordering::SeqCst), 12);
        assert!(work.peak.load(Ordering::SeqCst) <= 3);
    }

    #[test]
    fn a_list_leaves_a_place_to_the_starts_and_gives_way_to_them() {
        let looks: Looks<usize, usize> = Looks::with(3, 1);
        let work = Work::new();
        std::thread::scope(|scope| {
            for at in 0..8 {
                let (looks, work) = (&looks, &work);
                scope.spawn(move || looks.get(at, false, || work.look(SHORT)));
            }
        });
        // Eight folders of a list, and never more than two of them at once.
        assert_eq!(work.made.load(Ordering::SeqCst), 8);
        assert!(work.peak.load(Ordering::SeqCst) <= 2);

        // A start that comes in the middle of a list waits for no more than one look.
        let work = Work::new();
        let waited = std::thread::scope(|scope| {
            for at in 0..8 {
                let (looks, work) = (&looks, &work);
                scope.spawn(move || looks.get(at, false, || work.look(Duration::from_millis(150))));
            }
            while work.made.load(Ordering::SeqCst) < 2 {
                std::thread::sleep(Duration::from_millis(5));
            }
            let began = std::time::Instant::now();
            looks.get(100, true, || work.look(SHORT));
            began.elapsed()
        });
        assert!(waited < Duration::from_millis(400), "{waited:?}");
    }

    #[test]
    fn a_start_that_asks_for_what_a_list_waits_for_is_served_as_a_start() {
        let looks: Looks<&str, usize> = Looks::with(1, 1);
        let work = Work::new();
        // With one place and none left to a list, a list's look never begins before a start asks for it.
        std::thread::scope(|scope| {
            let list = scope.spawn(|| looks.get("a", false, || work.look(SHORT)));
            std::thread::sleep(Duration::from_millis(50));
            assert_eq!(work.made.load(Ordering::SeqCst), 0);
            looks.get("a", true, || work.look(SHORT));
            list.join().unwrap();
        });
    }

    #[test]
    fn a_look_that_fails_leaves_the_others_to_make_their_own() {
        let looks: Looks<&str, usize> = Looks::new();
        let work = Work::new();
        std::thread::scope(|scope| {
            let failing = scope.spawn(|| {
                looks.get("a", true, || {
                    std::thread::sleep(Duration::from_millis(100));
                    panic!("git is gone")
                })
            });
            std::thread::sleep(Duration::from_millis(20));
            // This one asked while the failing one had begun: it waits for its own.
            let made = looks.get("a", true, || work.look(SHORT));
            assert_eq!(made, 1);
            assert!(failing.join().is_err());
        });
        // Nothing is left held: the folder is free again.
        assert_eq!(looks.get("a", true, || work.look(SHORT)), 2);
    }

    #[test]
    fn a_thread_is_for_a_start_unless_told_otherwise() {
        assert!(for_a_start());
        in_background(|| {
            assert!(!for_a_start());
            in_background(|| assert!(!for_a_start()));
            assert!(!for_a_start());
        });
        assert!(for_a_start());
    }
}
