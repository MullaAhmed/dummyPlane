pub mod browsers;
pub mod env_path;
pub mod modes;
pub mod output;
pub mod paste;
// What lists a terminal's processes does on Windows alone (`process::ProcessTree::processes`).
#[cfg(any(windows, test))]
pub mod process_name;
pub mod scrollback;
pub mod session;
pub mod shell;
pub mod watch;

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

pub use portable_pty::PtySize;

use crate::error::{AppError, AppResult};
#[cfg(windows)]
use crate::process::Look;
use crate::process::{Alive, ProcessTree, ProcessUse};
use crate::sync::lock;
use browsers::{Gate, Standing};
use output::Viewer;
use paste::{ENTER_DELAY, paste_payload};
use session::{OnOutput, OutputSink, Session, Started};
use shell::SpawnPlan;

/// How long an exited terminal's reader may take to reach EOF before the exit
/// is reported anyway.
const READER_DRAIN_TIMEOUT: Duration = Duration::from_secs(2);

/// Reported once a terminal's process has exited and its output is drained.
pub struct ExitInfo {
    /// The process that exited: a relaunched terminal has another one.
    pub pid: Option<u32>,
    pub code: Option<u32>,
    pub scrollback: scrollback::Capture,
}

/// Owns every running terminal, keyed by canvas node id.
#[derive(Default)]
pub struct PtyManager {
    sessions: Arc<Mutex<HashMap<String, Arc<Session>>>>,
    /// Processes whose exit is not fully handled yet (final save included).
    exiting: Arc<AtomicUsize>,
    /// Terminals being started: a second start of the same one is refused
    /// before it can touch the first one's token and files.
    starting: Arc<Mutex<HashSet<String>>>,
    /// What the database holds of a terminal about to be relaunched; taken by its `spawn`.
    histories: Arc<Mutex<HashMap<String, Vec<u8>>>>,
    /// The agents the user started by hand in the Shell terminals that run (`watch`).
    pub watch: Arc<Mutex<watch::Watch>>,
    /// The setting "Run agents at low priority", read and changed with `sessions` held: a terminal that starts while
    /// it changes gets the new one.
    normal_priority: AtomicBool,
}

/// Where the Claude of process `pid` keeps its record of its session.
fn record_file(config: &Path, pid: u32) -> PathBuf {
    config.join("sessions").join(format!("{pid}.json"))
}

/// What a browser typed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Typed<'a> {
    /// Keys, as xterm gives them.
    Keys(&'a [u8]),
    /// A message: pasted, then Enter.
    Text(&'a str),
    /// The agent's interrupt key.
    Interrupt,
}

/// The right to start one terminal; released when dropped.
pub struct StartClaim {
    starting: Arc<Mutex<HashSet<String>>>,
    node_id: String,
}

impl Drop for StartClaim {
    fn drop(&mut self) {
        lock(&self.starting).remove(&self.node_id);
    }
}

pub fn pty_size(cols: u16, rows: u16) -> PtySize {
    PtySize {
        rows: rows.max(1),
        cols: cols.max(1),
        pixel_width: 0,
        pixel_height: 0,
    }
}

impl PtyManager {
    pub fn spawn(
        &self,
        node_id: &str,
        plan: SpawnPlan,
        size: PtySize,
        sink: Box<dyn OutputSink>,
        on_output: OnOutput,
        on_exit: impl FnOnce(ExitInfo) + Send + 'static,
    ) -> AppResult<Option<u32>> {
        let history = lock(&self.histories).remove(node_id).unwrap_or_default();
        let mut sessions = lock(&self.sessions);
        if sessions.contains_key(node_id) {
            return Err(AppError::InvalidInput(format!(
                "terminal {node_id} is already running"
            )));
        }
        let Started {
            session,
            mut child,
            reader,
        } = Session::start(plan, size, sink, on_output, &history, self.low_priority())?;
        sessions.insert(node_id.to_string(), session.clone());
        drop(sessions);

        let pid = session.pid;
        let sessions = self.sessions.clone();
        let exiting = self.exiting.clone();
        exiting.fetch_add(1, Ordering::SeqCst);
        let node_id = node_id.to_string();
        std::thread::spawn(move || {
            let code = child.wait().ok().map(|status| status.exit_code());
            session.end_tree();
            session.close();
            // Wait for the reader so every byte reaches the sink before the exit
            // is reported, but not for ever: on Windows its pipe only reaches EOF
            // once no other process holds the write end, and one spawned at the
            // same moment can inherit it. The exit is reported all the same.
            let deadline = Instant::now() + READER_DRAIN_TIMEOUT;
            while !reader.is_finished() && Instant::now() < deadline {
                std::thread::sleep(Duration::from_millis(5));
            }
            if reader.is_finished() {
                let _ = reader.join();
            } else {
                log::warn!(
                    "terminal {node_id}: its output did not reach EOF in {READER_DRAIN_TIMEOUT:?}; reporting the exit anyway"
                );
            }
            lock(&sessions).remove(&node_id);
            // Once it is off the list: a viewer told of the end finds no terminal to view again.
            session.end_output();
            on_exit(ExitInfo {
                pid,
                code,
                scrollback: session.capture(),
            });
            exiting.fetch_sub(1, Ordering::SeqCst);
        });
        Ok(pid)
    }

    /// The desktop's viewer: sends the current scrollback to `sink`, then streams new output to it, in place of the
    /// sink before. Returns false when no session is running for `node_id`.
    pub fn attach(&self, node_id: &str, sink: Box<dyn OutputSink>) -> bool {
        match self.get(node_id) {
            Some(session) => {
                session.attach(sink);
                true
            }
            None => false,
        }
    }

    /// One more viewer of a terminal that runs, beside the desktop's and without its size to set (`output`).
    pub fn view(&self, node_id: &str) -> Option<Viewer> {
        self.get(node_id).map(|session| session.view())
    }

    pub fn write(&self, node_id: &str, data: &[u8]) -> AppResult<()> {
        self.require(node_id)?.write(data)
    }

    /// Types each of `images` (an image's path) as a paste of its own, each
    /// waited for until the agent shows it attached, then `text` as a paste,
    /// then Enter after `ENTER_DELAY`. Blocks meanwhile: call it
    /// off the async runtime.
    pub fn send_text(&self, node_id: &str, text: &str, images: &[String]) -> AppResult<()> {
        let session = self.require(node_id)?;
        send_text_with(
            images,
            text,
            session.pastes_bracketed(),
            |bytes| session.write(bytes),
            |paste| {
                let shown = paste_image_with(
                    paste,
                    IMAGE_WAIT,
                    |bytes| session.write(bytes),
                    || session.images_shown(),
                )?;
                if !shown {
                    log::warn!(
                        "pasted image not shown attached in {node_id} after {IMAGE_WAIT:?}: sent anyway"
                    );
                }
                Ok(())
            },
        )
    }

    /// How many viewers it has beside the desktop's.
    #[cfg(test)]
    pub fn viewers(&self, node_id: &str) -> usize {
        self.get(node_id).map_or(0, |session| session.viewers())
    }

    /// What stands between a paired browser and this terminal (`browsers`).
    pub fn gate(&self, node_id: &str) -> Option<Arc<Gate>> {
        self.get(node_id).map(|session| session.gate.clone())
    }

    /// The agent of this terminal says its session is open (`browsers::Gate::opened`). `config`: a Claude's folder, where it
    /// keeps its record of the session; without that record its dialogs cannot be told.
    pub fn agent_opened(&self, node_id: &str, agent: shell::Agent, config: Option<&Path>) {
        let Some(session) = self.get(node_id) else {
            return;
        };
        let under = session
            .pid
            .map(|root| browsers::agent_under(&watch::processes(), root, agent))
            .unwrap_or_default();
        // One that cannot be held cannot be told to have left: none is.
        let record = config.and_then(|config| {
            let records = under.iter().map(|pid| record_file(config, *pid));
            records.into_iter().find(|record| record.is_file())
        });
        let held: Option<Vec<Alive>> = under.into_iter().map(Alive::of).collect();
        let held = held.filter(|_| agent != shell::Agent::Claude || record.is_some());
        session.gate.opened(held.unwrap_or_default(), record);
    }

    /// The one way a paired browser types: each part of it through the terminal's gate, under the `turn` it was typed in.
    /// The last bytes written, or why nothing more was. It may wait for `ENTER_DELAY`.
    pub fn type_from_browser(
        &self,
        node_id: &str,
        turn: u32,
        may: &dyn Fn() -> bool,
        typed: Typed,
    ) -> AppResult<Result<Vec<u8>, Standing>> {
        let session = self.require(node_id)?;
        let through = |bytes: &[u8]| {
            let written = session.gate.write(turn, may, || session.write(bytes))?;
            Ok::<_, AppError>(written.map(|()| bytes.to_vec()))
        };
        match typed {
            Typed::Keys(bytes) => through(bytes),
            Typed::Interrupt => match session.interrupt_key() {
                Some(key) => through(key),
                None => Ok(Ok(Vec::new())),
            },
            Typed::Text(text) => {
                if !text.is_empty() {
                    let paste = paste_payload(text, session.pastes_bracketed());
                    if let Err(held) = through(&paste)? {
                        return Ok(Err(held));
                    }
                }
                std::thread::sleep(ENTER_DELAY);
                through(b"\r")
            }
        }
    }

    /// Stops the agent's turn with its own key; `None` for a plain
    /// shell, which has none.
    pub fn interrupt(&self, node_id: &str) -> AppResult<Option<&'static [u8]>> {
        self.require(node_id)?.interrupt()
    }

    #[cfg(all(test, windows))]
    fn pastes_bracketed(&self, node_id: &str) -> bool {
        self.get(node_id)
            .is_some_and(|session| session.pastes_bracketed())
    }

    pub fn resize(&self, node_id: &str, size: PtySize) -> AppResult<()> {
        self.require(node_id)?.resize(size)
    }

    /// Idempotent: killing a terminal that already exited is not an error.
    pub fn kill(&self, node_id: &str) {
        if let Some(session) = self.get(node_id) {
            session.kill();
        }
    }

    /// Stops every terminal and waits until each exit was handled, its final
    /// output saved: an update's installer closes dummyPlane right after. False if some were still exiting at `timeout`.
    pub fn stop_all(&self, timeout: Duration) -> bool {
        self.kill_all();
        let deadline = Instant::now() + timeout;
        while self.exiting.load(Ordering::SeqCst) > 0 {
            if Instant::now() >= deadline {
                return false;
            }
            std::thread::sleep(Duration::from_millis(25));
        }
        true
    }

    pub fn kill_all(&self) {
        for session in lock(&self.sessions).values() {
            session.kill();
        }
    }

    /// Claims the start of `node_id`: refused while it runs or another start
    /// is under way. Held until the start has succeeded or failed.
    pub fn claim_start(&self, node_id: &str) -> AppResult<StartClaim> {
        let mut starting = lock(&self.starting);
        if self.is_running(node_id) || !starting.insert(node_id.to_string()) {
            return Err(AppError::InvalidInput(format!(
                "terminal {node_id} is already running"
            )));
        }
        Ok(StartClaim {
            starting: self.starting.clone(),
            node_id: node_id.to_string(),
        })
    }

    /// The previous run's saved output, for the next `spawn` of `node_id` to start from.
    pub fn seed_history(&self, node_id: &str, history: Vec<u8>) {
        lock(&self.histories).insert(node_id.to_string(), history);
    }

    pub fn is_running(&self, node_id: &str) -> bool {
        lock(&self.sessions).contains_key(node_id)
    }

    /// The running Shell terminals and their shells' processes: where an agent started by hand is looked for.
    pub fn watched_roots(&self) -> Vec<(String, u32)> {
        lock(&self.sessions)
            .iter()
            .filter(|(_, session)| session.watch_agents)
            .filter_map(|(id, session)| Some((id.clone(), session.pid?)))
            .collect()
    }

    /// The shells' processes of those of `nodes` that run.
    pub fn roots_of(&self, nodes: &[String]) -> Vec<(String, u32)> {
        let sessions = lock(&self.sessions);
        nodes
            .iter()
            .filter_map(|id| Some((id.clone(), sessions.get(id)?.pid?)))
            .collect()
    }

    /// The interrupt key of a running terminal: an agent started in its shell, or its end. Its priority follows: a
    /// Shell is an agent's terminal as long as one runs in it.
    pub fn set_interrupt(&self, node_id: &str, key: Option<&'static [u8]>) {
        let sessions = lock(&self.sessions);
        if let Some(session) = sessions.get(node_id) {
            session.set_interrupt(key);
            session.follow_priority(self.low_priority());
        }
    }

    /// What each agent that runs holds in memory, with all it started, in bytes: one look at the PC for all of them,
    /// none when no agent runs.
    #[cfg(windows)]
    pub fn memory(&self) -> Vec<(String, u64)> {
        let mut agents = self.snapshot_sessions();
        agents.retain(|(_, session)| session.runs_agent());
        if agents.is_empty() {
            return Vec::new();
        }
        let look = Look::take();
        agents
            .into_iter()
            .filter_map(|(id, session)| Some((id, session.memory(&look)?)))
            .collect()
    }

    /// The processes a terminal's memory is made of, the biggest first.
    pub fn processes(&self, node_id: &str) -> AppResult<Vec<ProcessUse>> {
        Ok(self.require(node_id)?.processes())
    }

    /// Ends one of them and what it started: false when it is no longer there, or not one to stop.
    pub fn stop_process(&self, node_id: &str, pid: u32, created: u64) -> AppResult<bool> {
        Ok(self.require(node_id)?.stop_process(pid, created))
    }

    /// Whether the agents' terminals run below the user's own programs. On until the setting says otherwise.
    fn low_priority(&self) -> bool {
        !self.normal_priority.load(Ordering::SeqCst)
    }

    /// The setting "Run agents at low priority": for the terminals that start from now on, and for those that run
    /// where the system allows it. Answers whether it does.
    pub fn set_low_priority(&self, on: bool) -> bool {
        let sessions = lock(&self.sessions);
        self.normal_priority.store(!on, Ordering::SeqCst);
        for session in sessions.values() {
            session.follow_priority(on);
        }
        ProcessTree::PRIORITY_IS_LIVE
    }

    pub fn list(&self) -> Vec<String> {
        lock(&self.sessions).keys().cloned().collect()
    }

    pub fn scrollback(&self, node_id: &str) -> Option<Vec<u8>> {
        self.get(node_id).map(|session| session.scrollback())
    }

    /// Scrollbacks that changed since the previous call.
    pub fn dirty_scrollbacks(&self) -> Vec<(String, scrollback::Capture)> {
        self.snapshot_sessions()
            .into_iter()
            .filter_map(|(id, session)| session.take_dirty_capture().map(|capture| (id, capture)))
            .collect()
    }

    /// Every live scrollback, for the final flush when the app exits.
    pub fn all_scrollbacks(&self) -> Vec<(String, scrollback::Capture)> {
        self.snapshot_sessions()
            .into_iter()
            .map(|(id, session)| (id, session.capture()))
            .collect()
    }

    /// Copies the session list so no output lock is taken while holding the map lock.
    fn snapshot_sessions(&self) -> Vec<(String, Arc<Session>)> {
        let sessions = lock(&self.sessions);
        sessions
            .iter()
            .map(|(id, s)| (id.clone(), s.clone()))
            .collect()
    }

    fn get(&self, node_id: &str) -> Option<Arc<Session>> {
        lock(&self.sessions).get(node_id).cloned()
    }

    fn require(&self, node_id: &str) -> AppResult<Arc<Session>> {
        self.get(node_id)
            .ok_or_else(|| AppError::NotFound(format!("no active terminal for {node_id}")))
    }
}

/// How long a pasted image may take to show attached. Claude Code reads (and
/// may resize) the file before it attaches it, and meanwhile drops an Enter
/// and puts a pasted text before it; past this, the rest is sent anyway.
const IMAGE_WAIT: Duration = Duration::from_secs(3);
const IMAGE_POLL: Duration = Duration::from_millis(10);

/// The writes of `send_text`: each image's paste through `paste_image`, the
/// text's paste, then Enter after `ENTER_DELAY`. No empty paste: Claude Code
/// reads one as a paste of the clipboard's image.
fn send_text_with(
    images: &[String],
    text: &str,
    bracketed: bool,
    mut write: impl FnMut(&[u8]) -> AppResult<()>,
    mut paste_image: impl FnMut(&[u8]) -> AppResult<()>,
) -> AppResult<()> {
    for path in images {
        paste_image(&paste_payload(path, bracketed))?;
    }
    if !text.is_empty() {
        write(&paste_payload(text, bracketed))?;
    }
    std::thread::sleep(ENTER_DELAY);
    write(b"\r")
}

/// Writes an image path's `paste`, then waits until the program shows a new
/// `[Image #N]` (`ImageMarks`, through `shown`) or `timeout` runs out. True
/// when it showed one.
fn paste_image_with(
    paste: &[u8],
    timeout: Duration,
    write: impl FnOnce(&[u8]) -> AppResult<()>,
    shown: impl Fn() -> u32,
) -> AppResult<bool> {
    let before = shown();
    write(paste)?;
    let deadline = Instant::now() + timeout;
    while shown() <= before {
        if Instant::now() >= deadline {
            return Ok(false);
        }
        std::thread::sleep(IMAGE_POLL);
    }
    Ok(true)
}

#[cfg(test)]
mod send_tests {
    use super::*;

    /// A send with no image: an image paste would be a mistake.
    fn no_image(_: &[u8]) -> AppResult<()> {
        panic!("no image to paste")
    }

    #[test]
    fn writes_the_paste_then_a_separate_enter() {
        let mut writes: Vec<Vec<u8>> = vec![];
        send_text_with(
            &[],
            "lance\nles tests",
            true,
            |bytes| {
                writes.push(bytes.to_vec());
                Ok(())
            },
            no_image,
        )
        .unwrap();
        assert_eq!(
            writes,
            vec![
                b"\x1b[200~lance\rles tests\x1b[201~".to_vec(),
                b"\r".to_vec()
            ]
        );
        writes.clear();
        send_text_with(
            &[],
            "continue",
            false,
            |bytes| {
                writes.push(bytes.to_vec());
                Ok(())
            },
            no_image,
        )
        .unwrap();
        assert_eq!(writes, vec![b"continue".to_vec(), b"\r".to_vec()]);
    }

    #[test]
    fn stops_before_enter_when_the_paste_fails() {
        let mut writes = 0;
        let result = send_text_with(
            &[],
            "x",
            false,
            |_| {
                writes += 1;
                Err(AppError::Io(std::io::Error::other("closed")))
            },
            no_image,
        );
        assert!(result.is_err());
        assert_eq!(writes, 1);
    }

    #[test]
    fn pastes_each_image_alone_before_the_text_then_enter() {
        // (what wrote it, the bytes): an image's paste waits until it shows attached, the text's does not.
        let writes: std::cell::RefCell<Vec<(&str, Vec<u8>)>> = Default::default();
        let images = [
            r"C:\cache\paste-1.png".to_string(),
            r#""C:\Users\Jane Doe\paste-2.png""#.to_string(),
        ];
        send_text_with(
            &images,
            "what is wrong here?",
            true,
            |bytes| {
                writes.borrow_mut().push(("text", bytes.to_vec()));
                Ok(())
            },
            |bytes| {
                writes.borrow_mut().push(("image", bytes.to_vec()));
                Ok(())
            },
        )
        .unwrap();
        assert_eq!(
            writes.into_inner(),
            vec![
                (
                    "image",
                    b"\x1b[200~C:\\cache\\paste-1.png\x1b[201~".to_vec()
                ),
                (
                    "image",
                    b"\x1b[200~\"C:\\Users\\Jane Doe\\paste-2.png\"\x1b[201~".to_vec()
                ),
                ("text", b"\x1b[200~what is wrong here?\x1b[201~".to_vec()),
                ("text", b"\r".to_vec()),
            ]
        );
    }

    #[test]
    fn writes_no_empty_paste() {
        let mut writes: Vec<Vec<u8>> = vec![];
        send_text_with(
            &[],
            "",
            true,
            |bytes| {
                writes.push(bytes.to_vec());
                Ok(())
            },
            no_image,
        )
        .unwrap();
        assert_eq!(writes, vec![b"\r".to_vec()]);
    }

    #[test]
    fn waits_for_the_pasted_image_to_show_attached() {
        // Already showing #4: only a higher number is this image.
        let shown = std::cell::Cell::new(4);
        let polls = std::cell::Cell::new(0);
        let written = std::cell::Cell::new(false);
        let attached = paste_image_with(
            b"paste",
            Duration::from_secs(5),
            |bytes| {
                assert_eq!(bytes, b"paste");
                written.set(true);
                Ok(())
            },
            || {
                polls.set(polls.get() + 1);
                // The agent attaches it a few polls after the paste, never before it.
                if written.get() && polls.get() >= 4 {
                    shown.set(5);
                }
                shown.get()
            },
        )
        .unwrap();
        assert!(attached);
        assert!(polls.get() >= 4);
    }

    #[test]
    fn sends_on_when_the_image_never_shows() {
        let started = Instant::now();
        let attached =
            paste_image_with(b"paste", Duration::from_millis(60), |_| Ok(()), || 7).unwrap();
        assert!(!attached);
        assert!(started.elapsed() >= Duration::from_millis(60));
        // A failed write is no wait at all.
        let failed = paste_image_with(
            b"paste",
            Duration::from_secs(5),
            |_| Err(AppError::Io(std::io::Error::other("closed"))),
            || 0,
        );
        assert!(failed.is_err());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn size_is_clamped_to_one_cell_when_the_host_is_hidden() {
        // fit() reports 0x0 for a collapsed or not-yet-laid-out container.
        let size = pty_size(0, 0);
        assert_eq!((size.cols, size.rows), (1, 1));
    }

    #[test]
    fn a_second_start_of_the_same_terminal_is_refused_until_the_first_is_over() {
        let pty = PtyManager::default();
        let first = pty.claim_start("n1").unwrap();
        assert!(pty.claim_start("n1").is_err());
        assert!(pty.claim_start("n2").is_ok(), "another terminal is free");
        drop(first);
        assert!(pty.claim_start("n1").is_ok());
    }
}

#[cfg(all(test, windows))]
mod windows_tests {
    use std::sync::mpsc;
    use std::time::{Duration, Instant};

    use super::*;

    #[derive(Clone, Default)]
    struct VecSink(Arc<Mutex<Vec<u8>>>);

    impl OutputSink for VecSink {
        fn send(&self, bytes: &[u8]) -> bool {
            self.0.lock().unwrap().extend_from_slice(bytes);
            true
        }
    }

    impl VecSink {
        fn text(&self) -> String {
            String::from_utf8_lossy(&self.0.lock().unwrap()).into_owned()
        }
    }

    fn cmd_plan(args: &[&str], initial_input: Option<&str>) -> SpawnPlan {
        SpawnPlan {
            program: "cmd.exe".into(),
            args: args.iter().map(|a| a.to_string()).collect(),
            cwd: std::env::temp_dir(),
            env: vec![],
            env_remove: vec![],
            initial_input: initial_input.map(str::to_string),
            interrupt: None,
            watch_agents: false,
            browsers: browsers::Kind::Free,
        }
    }

    fn wait_until(what: &str, mut cond: impl FnMut() -> bool) {
        let deadline = Instant::now() + Duration::from_secs(20);
        while !cond() {
            assert!(Instant::now() < deadline, "timed out waiting for {what}");
            std::thread::sleep(Duration::from_millis(50));
        }
    }

    /// ConPTY is created with PSEUDOCONSOLE_INHERIT_CURSOR, so it asks for the cursor
    /// position (`ESC[6n`) and blocks until it gets an answer. xterm.js answers in the
    /// app; tests have to play that role.
    fn spawn_answering(
        mgr: &PtyManager,
        id: &str,
        plan: SpawnPlan,
        sink: VecSink,
    ) -> mpsc::Receiver<ExitInfo> {
        let (tx, rx) = mpsc::channel();
        mgr.spawn(
            id,
            plan,
            pty_size(80, 24),
            Box::new(sink.clone()),
            Box::new(|| {}),
            move |info| {
                let _ = tx.send(info);
            },
        )
        .unwrap();
        wait_until("cursor position query", || sink.text().contains("\x1b[6n"));
        mgr.write(id, b"\x1b[1;1R").unwrap();
        rx
    }

    fn wait_exit(exited: &mpsc::Receiver<ExitInfo>) -> ExitInfo {
        exited
            .recv_timeout(Duration::from_secs(20))
            .expect("process should exit")
    }

    #[test]
    fn streams_output_and_reports_exit_code_with_the_final_scrollback() {
        let mgr = PtyManager::default();
        let sink = VecSink::default();
        let exited = spawn_answering(
            &mgr,
            "a",
            cmd_plan(&["/c", "echo dummyplane-hello"], None),
            sink.clone(),
        );
        let info = wait_exit(&exited);
        assert_eq!(info.code, Some(0));
        assert!(info.pid.is_some(), "the exit names its process");
        assert!(
            sink.text().contains("dummyplane-hello"),
            "output: {:?}",
            sink.text()
        );
        assert!(String::from_utf8_lossy(&info.scrollback.data).contains("dummyplane-hello"));
        assert!(mgr.list().is_empty());
        assert!(mgr.scrollback("a").is_none());
    }

    #[test]
    fn a_relaunch_keeps_the_saved_output_in_its_scrollback() {
        let mgr = PtyManager::default();
        mgr.seed_history("h", b"previous run\r\n".to_vec());
        let sink = VecSink::default();
        let exited = spawn_answering(
            &mgr,
            "h",
            cmd_plan(&["/c", "echo second-run"], None),
            sink.clone(),
        );
        let info = wait_exit(&exited);
        let saved = String::from_utf8_lossy(&info.scrollback.data).into_owned();
        assert!(saved.contains("previous run"), "{saved:?}");
        assert!(saved.contains("second-run"), "{saved:?}");
    }

    #[test]
    fn types_initial_input_before_the_cursor_query_is_answered() {
        let mgr = PtyManager::default();
        let sink = VecSink::default();
        let exited = spawn_answering(
            &mgr,
            "b",
            cmd_plan(&[], Some("echo from-initial\r")),
            sink.clone(),
        );
        wait_until("initial input output", || {
            sink.text().contains("from-initial")
        });
        mgr.write("b", b"echo from-write\rexit\r").unwrap();
        wait_exit(&exited);
        assert!(
            sink.text().contains("from-write"),
            "output: {:?}",
            sink.text()
        );
    }

    #[test]
    fn runs_in_a_folder_with_spaces_and_accents() {
        let root = tempfile::tempdir().unwrap();
        let folder = root.path().join("Mes projets é");
        std::fs::create_dir(&folder).unwrap();
        let mut plan = cmd_plan(&["/c", "cd"], None);
        plan.cwd = folder.clone();
        let sink = VecSink::default();
        let exited = spawn_answering(&PtyManager::default(), "e", plan, sink.clone());
        assert_eq!(wait_exit(&exited).code, Some(0));
        assert!(
            sink.text().contains("Mes projets é"),
            "output: {:?}",
            sink.text()
        );
    }

    /// Keeps each chunk apart, to check what the first message on a sink is.
    #[derive(Clone, Default)]
    struct ChunkSink(Arc<Mutex<Vec<Vec<u8>>>>);

    impl OutputSink for ChunkSink {
        fn send(&self, bytes: &[u8]) -> bool {
            self.0.lock().unwrap().push(bytes.to_vec());
            true
        }
    }

    #[test]
    fn attach_sends_the_replay_as_the_first_message() {
        let mgr = PtyManager::default();
        let first = VecSink::default();
        let exited = spawn_answering(
            &mgr,
            "c",
            cmd_plan(&[], Some("echo before-attach\r")),
            first.clone(),
        );
        wait_until("first output", || first.text().contains("before-attach"));
        let second = ChunkSink::default();
        assert!(mgr.attach("c", Box::new(second.clone())));
        let replay = second.0.lock().unwrap()[0].clone();
        assert!(String::from_utf8_lossy(&replay).contains("before-attach"));
        mgr.kill("c");
        wait_exit(&exited);
        assert!(!mgr.attach("c", Box::new(VecSink::default())));
    }

    /// Reads `viewer` until the end: what its screen was given since the last replay.
    fn read_to_end(mut viewer: Viewer) -> Vec<u8> {
        let mut shown = Vec::new();
        loop {
            match viewer.next(Duration::from_secs(20)) {
                output::Seen::Replay { data, .. } => shown = data,
                output::Seen::Output(data) => shown.extend(data),
                output::Seen::Size { .. } => {}
                output::Seen::Ended => return shown,
                output::Seen::Quiet => panic!("no end came"),
            }
        }
    }

    #[test]
    fn two_viewers_beside_the_desktop_see_what_it_sees_until_the_exit() {
        let mgr = PtyManager::default();
        let desktop = VecSink::default();
        let exited = spawn_answering(&mgr, "v", cmd_plan(&[], None), desktop.clone());
        let early = mgr.view("v").unwrap();
        let early = std::thread::spawn(move || read_to_end(early));
        mgr.write("v", b"echo one-%OS%\r").unwrap();
        wait_until("first line", || desktop.text().contains("one-Windows_NT"));
        let late = mgr.view("v").unwrap();
        let gone = mgr.view("v").unwrap();
        mgr.resize("v", pty_size(100, 30)).unwrap();
        drop(gone);
        mgr.write("v", b"echo two-%OS%\rexit\r").unwrap();
        wait_exit(&exited);
        let seen = desktop.0.lock().unwrap().clone();
        assert!(String::from_utf8_lossy(&seen).contains("two-Windows_NT"));
        assert_eq!(early.join().unwrap(), seen);
        assert_eq!(read_to_end(late), seen);
        assert!(mgr.view("v").is_none());
    }

    /// Prints about 1.5 MB, past a viewer's queue.
    fn printing_plan() -> SpawnPlan {
        let line = "x".repeat(70);
        cmd_plan(
            &[
                "/q",
                "/c",
                &format!("for /l %i in (1,1,20000) do @echo %i-{line}"),
            ],
            None,
        )
    }

    /// Runs `printing_plan` with `stalled` viewers that never read: how long it took, and what the desktop got.
    fn print_beside(stalled: usize) -> (Duration, String) {
        let mgr = PtyManager::default();
        let desktop = VecSink::default();
        let started = Instant::now();
        let exited = spawn_answering(&mgr, "p", printing_plan(), desktop.clone());
        let mut viewers: Vec<Viewer> = (0..stalled).map(|_| mgr.view("p").unwrap()).collect();
        // Past its first replay, so that its queue fills.
        for viewer in &mut viewers {
            viewer.next(Duration::ZERO);
        }
        exited
            .recv_timeout(Duration::from_secs(120))
            .expect("the terminal is not held back");
        (started.elapsed(), desktop.text())
    }

    #[test]
    fn a_viewer_that_never_reads_holds_no_terminal_back() {
        let (_, text) = print_beside(1);
        assert!(text.contains("20000-xxx"), "the desktop got it all");
    }

    /// The figures, for a minute: `cargo test --lib stalled_viewers_cost -- --ignored --nocapture`. A terminal's own
    /// time varies with the PC's load far more than with this; `output` measures what a chunk costs.
    #[test]
    #[ignore = "a measure, on a quiet PC"]
    fn stalled_viewers_cost() {
        let mut took = [Vec::new(), Vec::new()];
        let started = Instant::now();
        while started.elapsed() < Duration::from_secs(45) {
            for (times, stalled) in took.iter_mut().zip([0, 8]) {
                times.push(print_beside(stalled).0);
            }
        }
        for (times, stalled) in took.iter_mut().zip([0, 8]) {
            times.sort();
            println!(
                "{stalled} stalled: {} runs, median {:?}, {:?} to {:?}",
                times.len(),
                times[times.len() / 2],
                times[0],
                times[times.len() - 1]
            );
        }
    }

    #[test]
    fn stop_all_returns_once_every_exit_was_handled() {
        let mgr = PtyManager::default();
        let (tx, rx) = mpsc::channel();
        for id in ["a", "b"] {
            let sink = VecSink::default();
            let tx = tx.clone();
            mgr.spawn(
                id,
                cmd_plan(&[], None),
                pty_size(80, 24),
                Box::new(sink.clone()),
                Box::new(|| {}),
                move |_| {
                    // A slow final save, as SQLite can be.
                    std::thread::sleep(Duration::from_millis(300));
                    let _ = tx.send(());
                },
            )
            .unwrap();
            wait_until("cursor position query", || sink.text().contains("\x1b[6n"));
            mgr.write(id, b"\x1b[1;1R").unwrap();
        }
        assert!(mgr.stop_all(Duration::from_secs(10)));
        assert!(mgr.list().is_empty());
        assert!(
            rx.try_recv().is_ok() && rx.try_recv().is_ok(),
            "both exits were handled"
        );
    }

    /// The `ping`s under `root`, whatever stands between: those this test started, and only those.
    fn pings_under(root: u32) -> Vec<u32> {
        let procs = watch::processes();
        let mut tree = vec![root];
        let mut pings = Vec::new();
        while let Some(parent) = tree.pop() {
            for proc in procs
                .iter()
                .filter(|p| p.parent == parent && p.pid != parent)
            {
                tree.push(proc.pid);
                if proc.name == "ping" {
                    pings.push(proc.pid);
                }
            }
        }
        pings
    }

    fn alive(pid: u32, name: &str) -> bool {
        watch::processes()
            .iter()
            .any(|p| p.pid == pid && p.name == name)
    }

    /// The priority class of `pid`.
    fn priority(pid: u32) -> u32 {
        use windows_sys::Win32::Foundation::CloseHandle;
        use windows_sys::Win32::System::Threading::{
            GetPriorityClass, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION,
        };
        // SAFETY: the handle opened is closed at once.
        unsafe {
            let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            assert!(!handle.is_null(), "process {pid} is not there");
            let class = GetPriorityClass(handle);
            CloseHandle(handle);
            class
        }
    }

    const BELOW_NORMAL: u32 = windows_sys::Win32::System::Threading::BELOW_NORMAL_PRIORITY_CLASS;

    /// The class of a process no terminal lowered: this test's own, which it inherits.
    fn usual_priority() -> u32 {
        priority(std::process::id())
    }

    /// The class of a process brought back to normal: what one that asks for normal gets here. Normal, even where this
    /// test itself was started below it (GitHub's runner), but in an agent's terminal, whose job holds all it runs below.
    fn released_priority() -> u32 {
        use std::os::windows::process::CommandExt;
        let mut asks = std::process::Command::new("ping")
            .args(["-n", "60", "127.0.0.1"])
            .stdout(std::process::Stdio::null())
            .creation_flags(windows_sys::Win32::System::Threading::NORMAL_PRIORITY_CLASS)
            .spawn()
            .unwrap();
        let class = priority(asks.id());
        asks.kill().unwrap();
        asks.wait().unwrap();
        class
    }

    /// Starts a terminal whose shell runs a ping under another shell, and gives that ping: its grandchild.
    fn spawn_with_grandchild(
        mgr: &PtyManager,
        id: &str,
        shell: bool,
    ) -> (mpsc::Receiver<ExitInfo>, u32) {
        let mut plan = cmd_plan(&[], Some("cmd /c ping -n 60 127.0.0.1 >nul\r"));
        plan.watch_agents = shell;
        let exited = spawn_answering(mgr, id, plan, VecSink::default());
        let root = mgr.get(id).and_then(|session| session.pid).unwrap();
        let mut ping = 0;
        wait_until("the ping under the shell's shell", || {
            ping = pings_under(root).first().copied().unwrap_or(0);
            ping != 0
        });
        (exited, ping)
    }

    #[test]
    fn what_an_agent_starts_runs_below_normal_and_what_the_user_s_shell_starts_does_not() {
        let mgr = PtyManager::default();
        let (agent, agent_ping) = spawn_with_grandchild(&mgr, "agent", false);
        let (shell, shell_ping) = spawn_with_grandchild(&mgr, "shell", true);
        assert_eq!(priority(agent_ping), BELOW_NORMAL);
        assert_eq!(priority(shell_ping), usual_priority());
        // An agent started by hand in the Shell makes it an agent's terminal, until it leaves.
        mgr.set_interrupt("shell", Some(b"\x1b"));
        assert_eq!(priority(shell_ping), BELOW_NORMAL);
        mgr.set_interrupt("shell", None);
        assert_eq!(priority(shell_ping), released_priority());
        mgr.kill_all();
        wait_exit(&agent);
        wait_exit(&shell);
    }

    /// Off leaves an agent's processes alone, and a change reaches those that run, both ways. Whatever was changed,
    /// closing the terminal ends them all.
    #[test]
    fn the_priority_setting_reaches_the_agents_that_run_and_the_tree_still_ends_with_its_terminal()
    {
        let mgr = PtyManager::default();
        assert!(
            mgr.set_low_priority(false),
            "it changes what runs on Windows"
        );
        let (exited, ping) = spawn_with_grandchild(&mgr, "n", false);
        assert_eq!(priority(ping), usual_priority());
        mgr.set_low_priority(true);
        assert_eq!(priority(ping), BELOW_NORMAL);
        mgr.set_low_priority(false);
        assert_eq!(priority(ping), released_priority());
        mgr.set_low_priority(true);
        mgr.kill("n");
        wait_exit(&exited);
        let deadline = Instant::now() + Duration::from_secs(5);
        while alive(ping, "ping") && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(50));
        }
        let left = alive(ping, "ping");
        // This test's own, if the terminal left it.
        if left {
            let _ = std::process::Command::new("taskkill")
                .args(["/F", "/PID", &ping.to_string()])
                .output();
        }
        assert!(!left, "ping {ping} outlived its terminal");
    }

    /// Starts an agent's terminal: a program named as Claude's (a copy of cmd.exe) that runs a ping under a cmd, and
    /// another ping once that one ends. Gives what its menu lists, once both are there.
    fn spawn_fake_agent(
        mgr: &PtyManager,
        id: &str,
        dir: &std::path::Path,
    ) -> (mpsc::Receiver<ExitInfo>, Vec<ProcessUse>) {
        let fake = dir.join("Claude.exe");
        if !fake.exists() {
            let comspec = std::env::var_os("ComSpec")
                .unwrap_or_else(|| r"C:\Windows\System32\cmd.exe".into());
            std::fs::copy(comspec, &fake).unwrap();
        }
        let line = format!(
            "\"{}\" /c \"cmd /c ping -n 60 127.0.0.1 >nul & ping -n 60 127.0.0.1 >nul\"\r",
            fake.display()
        );
        let exited = spawn_answering(mgr, id, cmd_plan(&[], Some(&line)), VecSink::default());
        let mut listed = Vec::new();
        wait_until("the agent and its ping", || {
            listed = mgr.processes(id).unwrap();
            listed.iter().any(|one| one.name == "ping")
        });
        (exited, listed)
    }

    #[test]
    fn lists_what_an_agent_holds_and_stops_one_process_with_what_it_started() {
        let dir = tempfile::tempdir().unwrap();
        let mgr = PtyManager::default();
        let (exited, listed) = spawn_fake_agent(&mgr, "m", dir.path());
        let root = mgr.get("m").and_then(|session| session.pid).unwrap();
        let named = |name: &str| {
            listed
                .iter()
                .filter(|one| one.name == name && one.pid != root)
                .collect::<Vec<_>>()
        };
        let (claude, cmd, ping) = (named("claude")[0], named("cmd")[0], named("ping")[0]);
        assert!(listed.is_sorted_by(|a, b| a.bytes >= b.bytes) && ping.bytes > 0);
        // No stop for the terminal's shell nor the agent, whatever the interface asks.
        let shell = listed.iter().find(|one| one.pid == root).unwrap();
        for held in [shell, claude] {
            assert!(!held.stoppable, "{}", held.name);
            assert!(!mgr.stop_process("m", held.pid, held.created).unwrap());
        }
        assert!(cmd.stoppable && ping.stoppable);
        // The same pid created at another time is another process; a process of no terminal is not this one's.
        assert!(!mgr.stop_process("m", cmd.pid, cmd.created + 1).unwrap());
        assert!(!mgr.stop_process("m", std::process::id(), 0).unwrap());
        assert!(alive(ping.pid, "ping"));
        assert!(mgr.stop_process("m", cmd.pid, cmd.created).unwrap());
        wait_until("the stopped processes' end", || {
            !alive(cmd.pid, "cmd") && !alive(ping.pid, "ping")
        });
        assert!(alive(claude.pid, "claude"), "the agent goes on");
        assert!(!mgr.stop_process("m", cmd.pid, cmd.created).unwrap());
        mgr.kill_all();
        wait_exit(&exited);
    }

    #[test]
    fn reads_the_memory_of_the_terminals_an_agent_runs_in_and_of_no_shell() {
        let dir = tempfile::tempdir().unwrap();
        let mgr = PtyManager::default();
        assert!(mgr.memory().is_empty());
        let mut plan = cmd_plan(&[], None);
        plan.watch_agents = true;
        let shell = spawn_answering(&mgr, "shell", plan, VecSink::default());
        assert!(mgr.memory().is_empty());
        let (agent, _) = spawn_fake_agent(&mgr, "agent", dir.path());
        let read = mgr.memory();
        assert_eq!(read.len(), 1);
        assert_eq!(read[0].0, "agent");
        // Four small programs at least: the shell, the agent, its cmd and its ping.
        assert!(read[0].1 > 500_000, "{} bytes", read[0].1);
        // Its menu's rows are the same processes, by the same figure: they add up to the chip's, but for what changed
        // between the two reads.
        let rows: u64 = mgr
            .processes("agent")
            .unwrap()
            .iter()
            .map(|one| one.bytes)
            .sum();
        let (low, high) = (read[0].1.min(rows), read[0].1.max(rows));
        assert!(
            high - low <= high / 4,
            "chip {} bytes, rows {rows}",
            read[0].1
        );
        mgr.kill_all();
        wait_exit(&shell);
        wait_exit(&agent);
    }

    /// What a sweep costs with twenty agents, each with eight processes. Run by hand:
    /// `cargo test --lib -- --ignored --nocapture cost_of_a_memory_sweep`.
    #[test]
    #[ignore = "a measure, not a check"]
    fn cost_of_a_memory_sweep_with_twenty_agents() {
        let mgr = PtyManager::default();
        let line = "start /b ping -n 120 127.0.0.1 >nul & ".repeat(6);
        let mut exits = Vec::new();
        for n in 0..20 {
            let input = format!("{line}ping -n 120 127.0.0.1 >nul\r");
            exits.push(spawn_answering(
                &mgr,
                &format!("n{n}"),
                cmd_plan(&[], Some(&input)),
                VecSink::default(),
            ));
        }
        let count = || -> usize {
            (0..20)
                .map(|n| mgr.processes(&format!("n{n}")).unwrap().len())
                .sum()
        };
        wait_until("the pings", || count() >= 160);
        let timed = |what: &str, work: &dyn Fn()| {
            let mut took: Vec<Duration> = (0..200)
                .map(|_| {
                    let started = Instant::now();
                    work();
                    started.elapsed()
                })
                .collect();
            took.sort();
            eprintln!("{what}: median {:?}, 95th {:?}", took[100], took[190]);
        };
        eprintln!(
            "{} processes in 20 jobs, {} on the PC",
            count(),
            watch::processes().len()
        );
        timed("one sweep", &|| drop(mgr.memory()));
        timed("its look alone", &|| drop(Look::take()));
        timed("one menu", &|| drop(mgr.processes("n0")));
        mgr.kill_all();
        for exited in &exits {
            wait_exit(exited);
        }
    }

    /// A chat's terminal view starts its CLI from PowerShell's `-Command` (`shell::ran_by_shell`), not typed: killing
    /// the terminal still ends it, here a ping in its place.
    #[test]
    fn killing_a_terminal_ends_what_powershell_s_command_started() {
        let plan = SpawnPlan {
            program: "powershell.exe".into(),
            args: ["-NoLogo", "-NoExit", "-Command", "& ping -n 60 127.0.0.1"]
                .map(String::from)
                .to_vec(),
            ..cmd_plan(&[], None)
        };
        let mgr = PtyManager::default();
        let exited = spawn_answering(&mgr, "command", plan, VecSink::default());
        let root = mgr.get("command").and_then(|session| session.pid).unwrap();
        let mut pings = Vec::new();
        wait_until("the ping", || {
            pings = pings_under(root);
            !pings.is_empty()
        });
        mgr.kill("command");
        wait_exit(&exited);
        let deadline = Instant::now() + Duration::from_secs(5);
        while pings.iter().any(|&pid| alive(pid, "ping")) && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(50));
        }
        let left: Vec<u32> = pings
            .iter()
            .copied()
            .filter(|&pid| alive(pid, "ping"))
            .collect();
        for pid in &left {
            let _ = std::process::Command::new("taskkill")
                .args(["/F", "/PID", &pid.to_string()])
                .output();
        }
        assert!(left.is_empty(), "left running: {left:?}");
    }

    /// What a terminal starts in a hidden console of its own lives outside its pseudo console, which closing it
    /// ends: a process PowerShell starts hidden, and the grandchild of a Node program (an agent's Bash tool, its
    /// dev server, an MCP server) that it starts with `windowsHide`. They stop with the terminal all the same.
    #[test]
    fn killing_a_terminal_stops_what_it_started_in_hidden_consoles() {
        let node = std::process::Command::new("node")
            .arg("--version")
            .output()
            .is_ok_and(|out| out.status.success());
        let mut input = String::new();
        if node {
            // Node puts its child in a job of its own that lets that child's children leave it: as Claude's Bash tool.
            input.push_str("start /b node -e \"require('child_process').spawn('cmd',['/c','ping','-n','60','127.0.0.1'],{windowsHide:true,stdio:'ignore'});setInterval(()=>{},1000)\"\r");
        }
        input.push_str("powershell -NoProfile -Command \"$p = Start-Process ping -ArgumentList '-n','60','127.0.0.1' -WindowStyle Hidden -PassThru; Wait-Process -Id $p.Id\"\r");
        let mgr = PtyManager::default();
        let exited = spawn_answering(
            &mgr,
            "tree",
            cmd_plan(&[], Some(&input)),
            VecSink::default(),
        );
        let root = mgr.get("tree").and_then(|session| session.pid).unwrap();
        let expected = if node { 2 } else { 1 };
        let mut pings = Vec::new();
        wait_until("the hidden pings", || {
            pings = pings_under(root);
            pings.len() >= expected
        });
        mgr.kill("tree");
        wait_exit(&exited);
        let deadline = Instant::now() + Duration::from_secs(5);
        while pings.iter().any(|&pid| alive(pid, "ping")) && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(50));
        }
        let left: Vec<u32> = pings
            .iter()
            .copied()
            .filter(|&pid| alive(pid, "ping"))
            .collect();
        // Stopped here if the terminal left them: they are this test's.
        for pid in &left {
            let _ = std::process::Command::new("taskkill")
                .args(["/F", "/PID", &pid.to_string()])
                .output();
        }
        assert!(
            left.is_empty(),
            "left running after the terminal's kill: {left:?} of {pings:?}"
        );
        eprintln!("pings stopped with their terminal: {pings:?} (node: {node})");
    }

    /// A terminal whose process ends by itself (`exit` typed in its shell, an agent quitting) takes what it left
    /// running with it, as a closed one does.
    #[test]
    fn a_terminal_that_ends_by_itself_stops_what_it_left_running() {
        let input = "powershell -NoProfile -Command \"$p = Start-Process ping -ArgumentList '-n','60','127.0.0.1' -WindowStyle Hidden -PassThru; Write-Output ('left=' + $p.Id + '.')\"\rexit\r";
        let sink = VecSink::default();
        let exited = spawn_answering(
            &PtyManager::default(),
            "ends",
            cmd_plan(&[], Some(input)),
            sink.clone(),
        );
        // Its shell ends after it said which ping it left: cmd echoes the line typed, whose `left=` is not followed by a number.
        let mut ping = None;
        wait_until("the ping it left", || {
            ping = sink
                .text()
                .split("left=")
                .skip(1)
                .find_map(|rest| rest.split('.').next()?.trim().parse::<u32>().ok());
            ping.is_some()
        });
        let ping = ping.unwrap();
        wait_exit(&exited);
        let deadline = Instant::now() + Duration::from_secs(5);
        while alive(ping, "ping") && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(50));
        }
        let left = alive(ping, "ping");
        // This test's own, if the terminal left it.
        if left {
            let _ = std::process::Command::new("taskkill")
                .args(["/F", "/PID", &ping.to_string()])
                .output();
        }
        assert!(!left, "ping {ping} outlived its terminal's end");
    }

    /// A program the terminal started that shows a window of its own (`code .`, a browser a login opened) stays open
    /// when the terminal closes, and so do the helpers it started; what has no window still stops, a Node program's
    /// grandchild included (an agent's dev server beside the browser it opened). The window here is a form PowerShell
    /// shows, off the screen, from a hidden console of its own, as a GUI app has none of the terminal's.
    #[test]
    fn killing_a_terminal_spares_what_it_started_with_a_window_and_its_helpers() {
        let dir = tempfile::tempdir().unwrap();
        let shown = dir.path().join("shown.txt");
        let script = dir.path().join("app.ps1");
        let app_script = [
            "Start-Process ping -ArgumentList '-n','60','127.0.0.1' -WindowStyle Hidden"
                .to_string(),
            "Add-Type -AssemblyName System.Windows.Forms".to_string(),
            "$f = New-Object System.Windows.Forms.Form".to_string(),
            "$f.Text = 'dummyPlane test window'".to_string(),
            "$f.ShowInTaskbar = $false".to_string(),
            "$f.StartPosition = 'Manual'".to_string(),
            "$f.Location = New-Object System.Drawing.Point(-20000, -20000)".to_string(),
            format!(
                "$f.Add_Shown({{ Set-Content -LiteralPath '{}' -Value $PID }})",
                shown.display()
            ),
            "[System.Windows.Forms.Application]::Run($f)".to_string(),
        ]
        .join("\r\n");
        std::fs::write(&script, app_script).unwrap();
        let node = std::process::Command::new("node")
            .arg("--version")
            .output()
            .is_ok_and(|out| out.status.success());
        let mut input = String::new();
        if node {
            // Node puts its child in a job of its own that lets that child's children leave it: as Claude's Bash tool.
            input.push_str("start /b node -e \"require('child_process').spawn('cmd',['/c','ping','-n','60','127.0.0.1'],{windowsHide:true,stdio:'ignore'});setInterval(()=>{},1000)\"\r");
        }
        input.push_str(&format!(
            "powershell -NoProfile -Command \"Start-Process powershell -WindowStyle Hidden -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-File','{}'; $p = Start-Process ping -ArgumentList '-n','60','127.0.0.1' -WindowStyle Hidden -PassThru; Wait-Process -Id $p.Id\"\r",
            script.display()
        ));
        let mgr = PtyManager::default();
        let exited = spawn_answering(&mgr, "win", cmd_plan(&[], Some(&input)), VecSink::default());
        let root = mgr.get("win").and_then(|session| session.pid).unwrap();
        // The pings with no window above them: PowerShell's hidden one, and Node's grandchild.
        let windowless = if node { 2 } else { 1 };
        let (mut app, mut helper, mut background) = (0, 0, Vec::new());
        wait_until("the window, its helper and the hidden pings", || {
            app = std::fs::read_to_string(&shown)
                .ok()
                .and_then(|pid| pid.trim().parse().ok())
                .unwrap_or(0);
            let procs = watch::processes();
            let pings = pings_under(root);
            helper = pings
                .iter()
                .copied()
                .find(|&pid| procs.iter().any(|p| p.pid == pid && p.parent == app))
                .unwrap_or(0);
            background = pings.into_iter().filter(|&pid| pid != helper).collect();
            app != 0 && helper != 0 && background.len() >= windowless
        });
        let held = (priority(app), priority(helper));
        // Nor is it the agent's memory: the window and its helper are not listed, the rest is.
        let listed: Vec<u32> = mgr
            .processes("win")
            .unwrap()
            .iter()
            .map(|one| one.pid)
            .collect();
        mgr.kill("win");
        wait_exit(&exited);
        let deadline = Instant::now() + Duration::from_secs(5);
        while background.iter().any(|&pid| alive(pid, "ping")) && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(50));
        }
        // Long enough for the terminal's session, and its job's handle, to be gone.
        std::thread::sleep(Duration::from_millis(1500));
        let states = (
            background.iter().any(|&pid| alive(pid, "ping")),
            alive(app, "powershell"),
            alive(helper, "ping"),
        );
        // The user's now: no longer slowed down with the agent's work.
        let spared = (states.1 && states.2).then(|| (priority(app), priority(helper)));
        // This test's own: stopped here, whatever the terminal did.
        for pid in background.iter().copied().chain([app, helper]) {
            let _ = std::process::Command::new("taskkill")
                .args(["/F", "/PID", &pid.to_string()])
                .output();
        }
        assert_eq!(
            states,
            (false, true, true),
            "(a hidden ping alive, window alive, its helper alive), node: {node}"
        );
        assert_eq!(held, (BELOW_NORMAL, BELOW_NORMAL));
        assert!(!listed.contains(&app) && !listed.contains(&helper));
        assert!(background.iter().all(|pid| listed.contains(pid)));
        assert_eq!(spared, Some((released_priority(), released_priority())));
    }

    /// Whether `pid` owns a visible top-level window, of whatever kind: what a test waits for before the kill.
    fn has_visible_window(pid: u32) -> bool {
        use windows_sys::Win32::Foundation::{HWND, LPARAM};
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            EnumWindows, GetWindowThreadProcessId, IsWindowVisible,
        };
        unsafe extern "system" fn each(window: HWND, wanted: LPARAM) -> windows_sys::core::BOOL {
            // SAFETY: `wanted` is the pair `has_visible_window` lends for the time of `EnumWindows`.
            unsafe {
                let wanted = &mut *(wanted as *mut (u32, bool));
                let mut owner = 0u32;
                GetWindowThreadProcessId(window, &mut owner);
                if owner == wanted.0 && IsWindowVisible(window) != 0 {
                    wanted.1 = true;
                    return 0;
                }
            }
            1
        }
        let mut wanted = (pid, false);
        // SAFETY: the callback only writes to `wanted`, which outlives the call.
        unsafe { EnumWindows(Some(each), &raw mut wanted as LPARAM) };
        wanted.1
    }

    /// A program in a console window of its own (`start` in cmd, `Start-Process` in PowerShell: how an agent keeps a
    /// server running) is no app of the user's, though Windows names it its window's owner: it stops with the
    /// terminal, its window with it.
    #[test]
    fn killing_a_terminal_stops_a_program_it_started_in_a_console_window_of_its_own() {
        let mgr = PtyManager::default();
        let exited = spawn_answering(
            &mgr,
            "console",
            cmd_plan(
                &[],
                Some("start \"dummyPlane test console\" /min ping -n 60 127.0.0.1\r"),
            ),
            VecSink::default(),
        );
        let root = mgr.get("console").and_then(|session| session.pid).unwrap();
        let mut ping = 0;
        wait_until("the ping in its console window", || {
            ping = pings_under(root).first().copied().unwrap_or(0);
            ping != 0 && has_visible_window(ping)
        });
        mgr.kill("console");
        wait_exit(&exited);
        let deadline = Instant::now() + Duration::from_secs(5);
        while alive(ping, "ping") && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(50));
        }
        let left = alive(ping, "ping");
        // This test's own, if the terminal left it.
        if left {
            let _ = std::process::Command::new("taskkill")
                .args(["/F", "/PID", &ping.to_string()])
                .output();
        }
        assert!(
            !left,
            "ping {ping}, in its console window, outlived the terminal"
        );
    }

    #[test]
    fn reports_each_changed_scrollback_once() {
        let mgr = PtyManager::default();
        let sink = VecSink::default();
        let exited = spawn_answering(
            &mgr,
            "f",
            cmd_plan(&[], Some("echo flushed\r")),
            sink.clone(),
        );
        wait_until("output", || sink.text().contains("flushed"));
        let dirty = mgr.dirty_scrollbacks();
        assert_eq!(dirty.len(), 1);
        assert_eq!(dirty[0].0, "f");
        assert!(String::from_utf8_lossy(&dirty[0].1.data).contains("flushed"));
        assert!(mgr.dirty_scrollbacks().is_empty());
        assert_eq!(mgr.all_scrollbacks().len(), 1);
        mgr.kill_all();
        wait_exit(&exited);
    }

    #[test]
    fn removes_inherited_variables_from_the_terminal() {
        // SAFETY: no other test reads or writes this variable.
        unsafe { std::env::set_var("DUMMYPLANE_TEST_MARKER", "leaked") };
        let mut plan = cmd_plan(&["/c", "echo [%DUMMYPLANE_TEST_MARKER%]"], None);
        plan.env_remove = vec!["DUMMYPLANE_TEST_MARKER".into()];
        let sink = VecSink::default();
        let exited = spawn_answering(&PtyManager::default(), "g", plan, sink.clone());
        wait_exit(&exited);
        assert!(
            sink.text().contains("[%DUMMYPLANE_TEST_MARKER%]"),
            "output: {:?}",
            sink.text()
        );
        assert!(!sink.text().contains("leaked"));
    }

    #[test]
    fn reports_each_chunk_of_output_to_the_activity_callback() {
        let mgr = PtyManager::default();
        let sink = VecSink::default();
        let chunks = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let counted = chunks.clone();
        let (tx, rx) = mpsc::channel();
        mgr.spawn(
            "h",
            cmd_plan(&["/c", "echo activity"], None),
            pty_size(80, 24),
            Box::new(sink.clone()),
            Box::new(move || {
                counted.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            }),
            move |info| {
                let _ = tx.send(info);
            },
        )
        .unwrap();
        wait_until("cursor position query", || sink.text().contains("\x1b[6n"));
        mgr.write("h", b"\x1b[1;1R").unwrap();
        wait_exit(&rx);
        assert!(chunks.load(std::sync::atomic::Ordering::SeqCst) > 0);
    }

    #[test]
    fn rejects_a_second_spawn_for_the_same_node_and_resizes() {
        let mgr = PtyManager::default();
        let exited = spawn_answering(&mgr, "d", cmd_plan(&[], None), VecSink::default());
        let again = mgr.spawn(
            "d",
            cmd_plan(&[], None),
            pty_size(80, 24),
            Box::new(VecSink::default()),
            Box::new(|| {}),
            |_| {},
        );
        assert_eq!(again.unwrap_err().kind(), "invalidInput");
        // pty_spawn asks first, before it touches the live session's token and files (H3 check).
        assert!(mgr.is_running("d"));
        assert!(!mgr.is_running("x"));
        mgr.resize("d", pty_size(120, 40)).unwrap();
        assert_eq!(mgr.list(), vec!["d".to_string()]);
        mgr.kill_all();
        wait_exit(&exited);
    }

    #[test]
    fn follows_the_paste_mode_the_program_asks_for() {
        let mgr = PtyManager::default();
        let sink = VecSink::default();
        let exited = spawn_answering(
            &mgr,
            "i",
            cmd_plan(&["/k", "echo \x1b[?2004hpaste-mode-on"], None),
            sink.clone(),
        );
        // cmd echoes the command line (with the text but not the switch) before it runs it:
        // the text appearing says nothing yet. Wait for the switch itself, then for its output.
        wait_until("mode switch", || mgr.pastes_bracketed("i"));
        wait_until("its output", || sink.text().contains("paste-mode-on"));
        assert!(mgr.pastes_bracketed("i"));
        mgr.kill("i");
        wait_exit(&exited);
    }

    #[test]
    fn types_a_command_then_validates_it_with_enter() {
        let mgr = PtyManager::default();
        let sink = VecSink::default();
        let exited = spawn_answering(&mgr, "j", cmd_plan(&[], None), sink.clone());
        wait_until("prompt", || sink.text().contains('>'));
        mgr.send_text("j", "echo sent-by-dummyplane", &[]).unwrap();
        // The typed line, then what the command printed.
        wait_until("command output", || {
            sink.text().matches("sent-by-dummyplane").count() >= 2
        });
        mgr.write("j", b"exit\r").unwrap();
        wait_exit(&exited);
    }

    #[test]
    fn interrupts_with_the_agent_key_and_not_a_plain_shell() {
        let mgr = PtyManager::default();
        let mut plan = cmd_plan(&[], None);
        plan.interrupt = Some(b"\x03");
        let agent = spawn_answering(&mgr, "k", plan, VecSink::default());
        let shell = spawn_answering(&mgr, "l", cmd_plan(&[], None), VecSink::default());
        assert_eq!(mgr.interrupt("k").unwrap(), Some(&b"\x03"[..]));
        assert_eq!(mgr.interrupt("l").unwrap(), None);
        assert_eq!(mgr.interrupt("nope").unwrap_err().kind(), "notFound");
        assert_eq!(
            mgr.send_text("nope", "x", &[]).unwrap_err().kind(),
            "notFound"
        );
        mgr.kill_all();
        wait_exit(&agent);
        wait_exit(&shell);
    }

    #[test]
    fn only_the_shell_terminals_that_run_are_watched_for_an_agent_started_by_hand() {
        let mgr = PtyManager::default();
        let mut shell_plan = cmd_plan(&[], None);
        shell_plan.watch_agents = true;
        let shell = spawn_answering(&mgr, "s", shell_plan, VecSink::default());
        let agent = spawn_answering(&mgr, "a", cmd_plan(&[], None), VecSink::default());
        let roots = mgr.watched_roots();
        assert_eq!(roots.len(), 1, "{roots:?}");
        assert_eq!(roots[0].0, "s");
        assert!(
            roots[0].1 > 0,
            "the shell's process is the root of the search"
        );
        mgr.kill_all();
        wait_exit(&shell);
        wait_exit(&agent);
        wait_until("the stopped terminal is no longer watched", || {
            mgr.watched_roots().is_empty()
        });
    }

    /// The shells the app starts, a program named like an agent typed into each, as a user would: the agent is
    /// found under the shell's process, whatever stands between them (Git Bash's launcher and its forked bash).
    #[test]
    fn an_agent_typed_in_each_windows_shell_is_found_under_that_shell() {
        use super::watch::{find_agent, processes};
        let system = std::env::var_os("SystemRoot").map(std::path::PathBuf::from);
        let ping = system.unwrap_or_default().join("System32").join("ping.exe");
        let dir = tempfile::tempdir().unwrap();
        let fake = dir.path().join("Claude.exe");
        std::fs::copy(&ping, &fake).unwrap();
        let fake = fake.to_string_lossy().replace('\\', "/");
        let mut tried = Vec::new();
        for kind in [
            shell::ShellKind::Cmd,
            shell::ShellKind::PowerShell,
            shell::ShellKind::GitBash,
        ] {
            let Ok(program) = shell::resolve_shell(kind, &shell::which_locate) else {
                continue;
            };
            let line = match program.syntax {
                shell::ShellSyntax::Cmd => format!("\"{fake}\" -n 25 127.0.0.1 >nul\r"),
                shell::ShellSyntax::PowerShell => format!("& '{fake}' -n 25 127.0.0.1 > $null\r"),
                shell::ShellSyntax::Posix => format!("'{fake}' -n 25 127.0.0.1 > /dev/null\r"),
            };
            let mgr = PtyManager::default();
            let plan = SpawnPlan {
                program: program.program,
                args: program.args,
                cwd: std::env::temp_dir(),
                env: vec![],
                env_remove: vec![],
                initial_input: Some(line),
                interrupt: None,
                watch_agents: true,
                browsers: browsers::Kind::Free,
            };
            let exited = spawn_answering(&mgr, "n", plan, VecSink::default());
            let root = mgr.watched_roots()[0].1;
            let mut found = None;
            wait_until(&format!("an agent under {kind:?}"), || {
                found = find_agent(&processes(), root);
                found.is_some()
            });
            let (agent, pid) = found.unwrap();
            assert_eq!(agent, shell::Agent::Claude, "{kind:?}");
            // Left running by the shell's end: stopped here.
            let _ = std::process::Command::new("taskkill")
                .args(["/F", "/PID", &pid.to_string()])
                .output();
            mgr.kill_all();
            wait_exit(&exited);
            tried.push(kind);
        }
        assert!(
            tried.contains(&shell::ShellKind::Cmd),
            "cmd.exe is on every Windows"
        );
        assert!(tried.contains(&shell::ShellKind::PowerShell));
        eprintln!("agent found under: {tried:?}");
    }

    #[test]
    fn an_agent_started_in_a_shell_gives_it_the_agents_interrupt_key_until_it_leaves() {
        let mgr = PtyManager::default();
        let mut plan = cmd_plan(&[], None);
        plan.watch_agents = true;
        let shell = spawn_answering(&mgr, "s", plan, VecSink::default());
        assert_eq!(mgr.interrupt("s").unwrap(), None);
        mgr.set_interrupt("s", Some(b"\x1b"));
        assert_eq!(mgr.interrupt("s").unwrap(), Some(&b"\x1b"[..]));
        mgr.set_interrupt("s", None);
        assert_eq!(mgr.interrupt("s").unwrap(), None);
        // A terminal that is not there is not an error: its agent may outlive it by a scan.
        mgr.set_interrupt("nope", Some(b"\x1b"));
        mgr.kill_all();
        wait_exit(&shell);
    }

    #[test]
    fn unknown_terminals_are_not_found_and_kill_is_idempotent() {
        let mgr = PtyManager::default();
        assert_eq!(mgr.write("nope", b"x").unwrap_err().kind(), "notFound");
        assert_eq!(
            mgr.resize("nope", pty_size(80, 24)).unwrap_err().kind(),
            "notFound"
        );
        mgr.kill("nope");
    }
}
