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

use serde_json::Value;

/// How long a Claude that is up, or at work, may stay unheard.
pub const PATIENCE: Duration = Duration::from_secs(10);

/// What a session record says of a Claude that is up.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Session {
    Idle,
    Busy,
}

#[derive(Debug)]
struct Watched {
    session: String,
    config: PathBuf,
    /// Its settings name a status line: without one, a healthy Claude at rest says nothing.
    status_line: bool,
    status_heard: bool,
    up_since: Option<Instant>,
    busy_since: Option<Instant>,
    said: bool,
}

/// The Claude terminals not yet heard by a hook.
#[derive(Debug, Default)]
pub struct Unheard(HashMap<String, Watched>);

impl Unheard {
    /// A Claude starts in `node`, under `session` in the folder `config`. True when the start before it was said
    /// to be unheard: that is taken back.
    pub fn watch(&mut self, node: &str, session: &str, config: &Path, status_line: bool) -> bool {
        let watched = Watched {
            session: session.to_string(),
            config: config.to_path_buf(),
            status_line,
            status_heard: false,
            up_since: None,
            busy_since: None,
            said: false,
        };
        self.0
            .insert(node.to_string(), watched)
            .is_some_and(|before| before.said)
    }

    /// The terminal is gone. True when it was said to be unheard.
    pub fn forget(&mut self, node: &str) -> bool {
        self.0.remove(node).is_some_and(|watched| watched.said)
    }

    /// `node` was heard, by its status line or by a hook. True when what was said of it is taken back. A hook
    /// settles it for good: hooks reach us.
    pub fn heard(&mut self, node: &str, status_line: bool) -> bool {
        if !status_line {
            return self.forget(node);
        }
        let Some(watched) = self.0.get_mut(node) else {
            return false;
        };
        let first = !std::mem::replace(&mut watched.status_heard, true);
        // A later status line says nothing new of a Claude at work without hooks.
        first && std::mem::replace(&mut watched.said, false)
    }

    /// Looks at each watched Claude's record: the terminals to say so of (true), and to take it back from (false).
    pub fn look(
        &mut self,
        record: impl Fn(&Path, &str) -> Option<Session>,
        now: Instant,
    ) -> Vec<(String, bool)> {
        let mut changes = Vec::new();
        for (node, watched) in &mut self.0 {
            let Some(session) = record(&watched.config, &watched.session) else {
                // Not up yet, or gone: nothing is said of it.
                watched.up_since = None;
                watched.busy_since = None;
                if std::mem::replace(&mut watched.said, false) {
                    changes.push((node.clone(), false));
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
            let silent = watched.status_line && !watched.status_heard && up >= PATIENCE;
            if !watched.said && (silent || busy >= PATIENCE) {
                watched.said = true;
                changes.push((node.clone(), true));
            }
        }
        changes
    }

    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    /// The terminals said to be unheard, for a page that reloads.
    pub fn said(&self) -> Vec<String> {
        self.0
            .iter()
            .filter(|(_, watched)| watched.said)
            .map(|(node, _)| node.clone())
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
    ) -> Vec<(String, bool)> {
        unheard.look(|_, _| session, start + Duration::from_secs(seconds))
    }

    fn watching(status_line: bool) -> (Unheard, Instant) {
        let mut unheard = Unheard::default();
        unheard.watch(NODE, "s", Path::new("/config"), status_line);
        (unheard, Instant::now())
    }

    fn said(yes: bool) -> Vec<(String, bool)> {
        vec![(NODE.to_string(), yes)]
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
            assert_eq!(unheard.said(), [NODE]);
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
        assert!(unheard.watch(NODE, "s", Path::new("/config"), true));
        assert!(unheard.said().is_empty());
        assert!(!unheard.forget(NODE));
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
