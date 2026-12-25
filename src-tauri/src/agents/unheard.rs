//! A Claude terminal whose delete question cannot work, whatever the reason: its settings file not taken, hooks
//! turned off, or hooks not sent. It is told by what does not arrive, so that its card can say so.
//!
//! Claude writes its session record (`<config>/sessions/<pid>.json`) once it is past its start, its trust question
//! and a settings error: before that nothing is judged. A Claude that is up and was heard in no way has not taken our
//! settings (a status line comes as it starts). One at work whose hooks were never heard runs without them (a prompt
//! sends one).

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::Value;

/// How long a Claude that is up, or at work, may stay unheard.
pub const PATIENCE: Duration = Duration::from_secs(10);

/// What a session record says of a Claude that is up.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Session {
    Idle,
    Busy,
}

/// What is wrong with a terminal's guard, as its card says it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Why {
    /// The person's own settings turn hooks off: the terminal was started without them.
    HooksOff,
    /// Nothing heard: the settings file not taken, hooks off, or not sent.
    Unheard,
    /// The app's own add-on did not load: a project's add-on could stand above the guard.
    NoAddon,
    /// A Codex terminal whose Codex has not yet been seen to take the delete check (`codex_guard`).
    CodexUnchecked,
    /// A Codex terminal started with the check turned off in Settings.
    CodexOff,
    /// A Codex the user started by hand in a shell: dummyPlane gave it no check.
    CodexByHand,
    /// A Codex terminal dummyPlane could not give its check: the local server did not start.
    CodexNotGiven,
}

#[derive(Debug)]
struct Watched {
    session: String,
    config: PathBuf,
    /// Its settings name a status line: without one, a healthy Claude at rest says nothing.
    status_line: bool,
    status_heard: bool,
    hooks_heard: bool,
    /// The mark the app's add-on leaves once loaded, until it is seen.
    loaded: Option<PathBuf>,
    up_since: Option<Instant>,
    busy_since: Option<Instant>,
    said: Option<Why>,
}

/// The Claude terminals not yet heard by a hook, or whose add-on is not yet seen to be loaded.
#[derive(Debug, Default)]
pub struct Unheard(HashMap<String, Watched>);

impl Unheard {
    /// A Claude starts in `node`, under `session` in the folder `config`. True when the start before it was said
    /// to be unheard: that is taken back.
    pub fn watch(
        &mut self,
        node: &str,
        session: &str,
        config: &Path,
        status_line: bool,
        loaded: Option<PathBuf>,
    ) -> bool {
        let watched = Watched {
            session: session.to_string(),
            config: config.to_path_buf(),
            status_line,
            status_heard: false,
            hooks_heard: false,
            loaded,
            up_since: None,
            busy_since: None,
            said: None,
        };
        self.0
            .insert(node.to_string(), watched)
            .is_some_and(|before| before.said.is_some())
    }

    /// The Claude of `node`, just watched, was started with the person's hooks off.
    pub fn off(&mut self, node: &str) {
        if let Some(watched) = self.0.get_mut(node) {
            watched.said = Some(Why::HooksOff);
        }
    }

    /// The terminal is gone. True when it was said to be unheard.
    pub fn forget(&mut self, node: &str) -> bool {
        self.0
            .remove(node)
            .is_some_and(|watched| watched.said.is_some())
    }

    /// `node` was heard, by its status line or by a hook. True when what was said of it is taken back. A hook
    /// shows that hooks reach us: nothing more is judged of them.
    pub fn heard(&mut self, node: &str, status_line: bool) -> bool {
        let Some(watched) = self.0.get_mut(node) else {
            return false;
        };
        let first = if status_line {
            !std::mem::replace(&mut watched.status_heard, true)
        } else {
            !std::mem::replace(&mut watched.hooks_heard, true)
        };
        // A later status line says nothing new of a Claude at work without hooks.
        let taken_back = first && watched.said == Some(Why::Unheard);
        if taken_back {
            watched.said = None;
        }
        if watched.hooks_heard && watched.loaded.is_none() && watched.said.is_none() {
            self.0.remove(node);
        }
        taken_back
    }

    /// Looks at each watched Claude's record: the terminals to say something of, or to take it back from (none).
    pub fn look(
        &mut self,
        record: impl Fn(&Path, &str) -> Option<Session>,
        now: Instant,
    ) -> Vec<(String, Option<Why>)> {
        let mut changes = Vec::new();
        for (node, watched) in &mut self.0 {
            // Said as it started, and so for its whole life.
            if watched.said == Some(Why::HooksOff) {
                continue;
            }
            let Some(session) = record(&watched.config, &watched.session) else {
                // Not up yet, or gone: nothing is said of it.
                watched.up_since = None;
                watched.busy_since = None;
                if watched.said.take().is_some() {
                    changes.push((node.clone(), None));
                }
                continue;
            };
            let up = now.saturating_duration_since(*watched.up_since.get_or_insert(now));
            let busy = match session {
                Session::Busy => {
                    now.saturating_duration_since(*watched.busy_since.get_or_insert(now))
                }
                Session::Idle => {
                    watched.busy_since = None;
                    Duration::ZERO
                }
            };
            if watched.loaded.as_ref().is_some_and(|mark| mark.exists()) {
                watched.loaded = None;
            }
            let silent = watched.status_line && !watched.status_heard && up >= PATIENCE;
            let unheard = !watched.hooks_heard && (silent || busy >= PATIENCE);
            let why = if unheard {
                Some(Why::Unheard)
            } else {
                (watched.loaded.is_some() && up >= PATIENCE).then_some(Why::NoAddon)
            };
            // Once said, only a hook or a status line takes "unheard" back, not a turn that ends.
            let why = why.or(watched.said.filter(|said| *said == Why::Unheard));
            if why != watched.said {
                watched.said = why;
                changes.push((node.clone(), why));
            }
        }
        self.0.retain(|_, watched| {
            !watched.hooks_heard || watched.loaded.is_some() || watched.said.is_some()
        });
        changes
    }

    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    /// What was said of which terminal, for a page that reloads.
    pub fn said(&self) -> Vec<(String, Why)> {
        self.0
            .iter()
            .filter_map(|(node, watched)| Some((node.clone(), watched.said?)))
            .collect()
    }
}

/// What the record of `session` under `config` says, of a process still running (`alive`).
pub fn record_of(config: &Path, session: &str, alive: &HashSet<u32>) -> Option<Session> {
    let records = std::fs::read_dir(config.join("sessions")).ok()?;
    records.flatten().find_map(|entry| {
        let file = entry.path();
        if file.extension().is_none_or(|ext| ext != "json") {
            return None;
        }
        let record: Value = serde_json::from_slice(&std::fs::read(file).ok()?).ok()?;
        let pid = u32::try_from(record["pid"].as_u64()?).ok()?;
        (record["sessionId"] == session && alive.contains(&pid)).then(|| {
            if record["status"] == "busy" {
                Session::Busy
            } else {
                Session::Idle
            }
        })
    })
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    const NODE: &str = "n1";

    /// `look` after `seconds`, the record saying `session`.
    fn after(
        unheard: &mut Unheard,
        start: Instant,
        seconds: u64,
        session: Option<Session>,
    ) -> Vec<(String, Option<Why>)> {
        unheard.look(|_, _| session, start + Duration::from_secs(seconds))
    }

    fn watching(status_line: bool) -> (Unheard, Instant) {
        let mut unheard = Unheard::default();
        unheard.watch(NODE, "s", Path::new("/config"), status_line, None);
        (unheard, Instant::now())
    }

    fn said(yes: bool) -> Vec<(String, Option<Why>)> {
        vec![(NODE.to_string(), yes.then_some(Why::Unheard))]
    }

    /// A slow start, a resume, a trust question and a settings error all come before the record.
    #[test]
    fn nothing_is_said_before_claude_is_up() {
        let (mut unheard, start) = watching(true);
        for seconds in [0, 30, 3600] {
            assert!(after(&mut unheard, start, seconds, None).is_empty());
        }
        // The patience starts when it is up, not when it was launched.
        assert!(after(&mut unheard, start, 3601, Some(Session::Idle)).is_empty());
        assert!(after(&mut unheard, start, 3610, Some(Session::Idle)).is_empty());
        assert_eq!(
            after(&mut unheard, start, 3611, Some(Session::Idle)),
            said(true)
        );
    }

    /// Our settings file not taken, `disableAllHooks`, safe mode: no status line either (tried on 2.1.353).
    #[test]
    fn a_claude_up_and_silent_is_said_so_until_it_is_heard() {
        for by_hook in [true, false] {
            let (mut unheard, start) = watching(true);
            assert!(after(&mut unheard, start, 0, Some(Session::Idle)).is_empty());
            assert_eq!(
                after(&mut unheard, start, 10, Some(Session::Idle)),
                said(true)
            );
            assert!(after(&mut unheard, start, 11, Some(Session::Idle)).is_empty());
            assert_eq!(unheard.said(), [(NODE.to_string(), Why::Unheard)]);
            assert!(unheard.heard(NODE, !by_hook));
            assert!(unheard.said().is_empty());
        }
    }

    /// HTTP hooks that are not sent while the status line, a command, still is.
    #[test]
    fn a_claude_at_work_whose_hooks_never_came_is_said_so() {
        for status_line in [true, false] {
            let (mut unheard, start) = watching(status_line);
            unheard.heard(NODE, true);
            assert!(after(&mut unheard, start, 60, Some(Session::Idle)).is_empty());
            assert!(after(&mut unheard, start, 61, Some(Session::Busy)).is_empty());
            assert_eq!(
                after(&mut unheard, start, 71, Some(Session::Busy)),
                said(true)
            );
            // Its next status line changes nothing; a hook does, for good.
            assert!(!unheard.heard(NODE, true));
            assert!(unheard.heard(NODE, false));
            assert!(unheard.is_empty());
        }
    }

    #[test]
    fn a_healthy_claude_is_never_said_to_be_unheard() {
        let (mut unheard, start) = watching(true);
        unheard.heard(NODE, true);
        assert!(!unheard.heard(NODE, false));
        assert!(after(&mut unheard, start, 3600, Some(Session::Busy)).is_empty());
        // Without a status line, one at rest says nothing and is not judged.
        let (mut unheard, start) = watching(false);
        after(&mut unheard, start, 0, Some(Session::Idle));
        assert!(after(&mut unheard, start, 3600, Some(Session::Idle)).is_empty());
    }

    #[test]
    fn a_claude_that_ends_or_starts_again_takes_it_back() {
        let (mut unheard, start) = watching(true);
        after(&mut unheard, start, 0, Some(Session::Idle));
        after(&mut unheard, start, 10, Some(Session::Idle));
        assert_eq!(after(&mut unheard, start, 11, None), said(false));
        after(&mut unheard, start, 12, Some(Session::Idle));
        after(&mut unheard, start, 22, Some(Session::Idle));
        assert!(unheard.watch(NODE, "s", Path::new("/config"), true, None));
        assert!(unheard.said().is_empty());
        assert!(!unheard.forget(NODE));
    }

    #[test]
    fn a_terminal_started_with_hooks_off_is_said_so_for_its_whole_life() {
        let (mut unheard, start) = watching(true);
        unheard.off(NODE);
        assert_eq!(unheard.said(), [(NODE.to_string(), Why::HooksOff)]);
        assert!(!unheard.heard(NODE, true));
        for seconds in [0, 60] {
            assert!(after(&mut unheard, start, seconds, Some(Session::Busy)).is_empty());
        }
        assert!(after(&mut unheard, start, 90, None).is_empty());
        assert!(unheard.forget(NODE));
    }

    #[test]
    fn a_claude_whose_add_on_did_not_load_is_said_so() {
        let dir = tempfile::tempdir().unwrap();
        let mark = dir.path().join("loaded");
        let mut unheard = Unheard::default();
        unheard.watch(NODE, "s", Path::new("/config"), true, Some(mark.clone()));
        let start = Instant::now();
        unheard.heard(NODE, true);
        unheard.heard(NODE, false);
        assert!(after(&mut unheard, start, 0, Some(Session::Idle)).is_empty());
        let changes = after(&mut unheard, start, 10, Some(Session::Idle));
        assert_eq!(changes, [(NODE.to_string(), Some(Why::NoAddon))]);
        // It loaded late: taken back, and nothing is left to watch.
        std::fs::write(&mark, "loaded").unwrap();
        let changes = after(&mut unheard, start, 12, Some(Session::Idle));
        assert_eq!(changes, [(NODE.to_string(), None)]);
        assert!(unheard.is_empty());
    }

    #[test]
    fn reads_the_record_of_its_session_from_a_running_process() {
        let dir = tempfile::tempdir().unwrap();
        let sessions = dir.path().join("sessions");
        std::fs::create_dir_all(&sessions).unwrap();
        let write = |file: &str, record: Value| {
            std::fs::write(sessions.join(file), record.to_string()).unwrap();
        };
        write(
            "1.json",
            json!({ "pid": 1, "sessionId": "s", "status": "busy" }),
        );
        write(
            "2.json",
            json!({ "pid": 2, "sessionId": "other", "status": "busy" }),
        );
        write("3.key", json!({}));
        let running = |pid| record_of(dir.path(), "s", &HashSet::from([pid]));
        assert_eq!(running(1), Some(Session::Busy));
        // Left by a process that is gone.
        assert_eq!(running(2), None);
        write(
            "4.json",
            json!({ "pid": 4, "sessionId": "s", "status": "idle" }),
        );
        assert_eq!(running(4), Some(Session::Idle));
        assert_eq!(record_of(Path::new("/nowhere"), "s", &HashSet::new()), None);
    }
}
