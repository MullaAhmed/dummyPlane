use std::io::{Read, Write};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;

use portable_pty::{Child, ChildKiller, CommandBuilder, MasterPty, PtySize, native_pty_system};

use super::paste::{ImageMarks, PasteMode};
use super::scrollback::{Capture, SCROLLBACK_CAPACITY, Scrollback, capture_time};
use super::shell::SpawnPlan;
use crate::error::{AppError, AppResult};
#[cfg(windows)]
use crate::process::Look;
use crate::process::{ProcessTree, ProcessUse};
use crate::sync::lock;

/// Receives raw PTY output. Implemented by the Tauri channel in production and by
/// an in-memory buffer in tests.
pub trait OutputSink: Send {
    /// Returns false once the receiver is gone, so the reader stops forwarding to it.
    fn send(&self, bytes: &[u8]) -> bool;
}

/// Called after each chunk of output is read: the agent's activity.
pub type OnOutput = Box<dyn Fn() + Send>;

/// Scrollback and sink share one lock so that re-attaching (snapshot + sink swap)
/// can never miss or duplicate a chunk the reader is forwarding at the same time.
struct Output {
    scrollback: Scrollback,
    sink: Option<Box<dyn OutputSink>>,
}

pub struct Session {
    writer: Mutex<Box<dyn Write + Send>>,
    master: Mutex<Option<Box<dyn MasterPty + Send>>>,
    killer: Mutex<Box<dyn ChildKiller + Send + Sync>>,
    /// The process exited (`end_tree`): the killer is left alone from then on.
    exited: Exited,
    /// What the process starts, ended with it (`ProcessTree`).
    tree: ProcessTree,
    output: Mutex<Output>,
    paste: Mutex<PasteMode>,
    images: Mutex<ImageMarks>,
    /// What `interrupt` writes: the agent's key. A Shell has none until an agent runs in it (`set_interrupt`).
    interrupt: Mutex<Option<&'static [u8]>>,
    /// A plain Shell, whose agent started by hand is looked for (`watch`).
    pub watch_agents: bool,
    pub pid: Option<u32>,
}

/// Whether a terminal's process exited, marked by its exit thread before the tree ends. portable-pty's killer sends
/// SIGHUP to the PID it kept (macOS, Linux): a kill in the seconds the exit is still reported would signal a PID
/// already reaped, maybe someone else's by then.
#[derive(Default)]
struct Exited(std::sync::atomic::AtomicBool);

impl Exited {
    fn mark(&self) {
        self.0.store(true, std::sync::atomic::Ordering::SeqCst);
    }

    /// Runs `kill` unless the process exited.
    fn unless(&self, kill: impl FnOnce()) {
        if !self.0.load(std::sync::atomic::Ordering::SeqCst) {
            kill();
        }
    }
}

pub struct Started {
    pub session: Arc<Session>,
    pub child: Box<dyn Child + Send + Sync>,
    pub reader: JoinHandle<()>,
}

pub fn pty_err(err: impl std::fmt::Display) -> AppError {
    AppError::Pty(err.to_string())
}

impl Session {
    pub fn start(
        plan: SpawnPlan,
        size: PtySize,
        sink: Box<dyn OutputSink>,
        on_output: OnOutput,
        history: &[u8],
        low_priority: bool,
    ) -> AppResult<Started> {
        let pair = native_pty_system().openpty(size).map_err(pty_err)?;
        let mut cmd = CommandBuilder::new(&plan.program);
        cmd.args(&plan.args);
        cmd.cwd(&plan.cwd);
        for (key, value) in &plan.env {
            cmd.env(key, value);
        }
        for key in &plan.env_remove {
            cmd.env_remove(key);
        }
        let child = pair.slave.spawn_command(cmd).map_err(pty_err)?;
        // At once, before the process starts others: they join its tree, and take its priority. The user's own Shell
        // runs beside their other programs, until an agent runs in it (`runs_agent`).
        let tree = ProcessTree::adopt(child.as_ref(), low_priority && !plan.watch_agents);
        // The child owns its end now; keeping ours open would delay EOF on exit.
        drop(pair.slave);

        let reader = pair.master.try_clone_reader().map_err(pty_err)?;
        let mut writer = pair.master.take_writer().map_err(pty_err)?;
        if let Some(input) = &plan.initial_input {
            writer.write_all(input.as_bytes())?;
        }

        let session = Arc::new(Session {
            writer: Mutex::new(writer),
            master: Mutex::new(Some(pair.master)),
            killer: Mutex::new(child.clone_killer()),
            exited: Exited::default(),
            tree,
            output: Mutex::new(Output {
                scrollback: Scrollback::with_history(SCROLLBACK_CAPACITY, history),
                sink: Some(sink),
            }),
            paste: Mutex::new(PasteMode::default()),
            images: Mutex::new(ImageMarks::default()),
            interrupt: Mutex::new(plan.interrupt),
            watch_agents: plan.watch_agents,
            pid: child.process_id(),
        });
        let reader = spawn_reader(reader, session.clone(), on_output);
        Ok(Started {
            session,
            child,
            reader,
        })
    }

    pub fn write(&self, data: &[u8]) -> AppResult<()> {
        let mut writer = lock(&self.writer);
        writer.write_all(data)?;
        writer.flush()?;
        Ok(())
    }

    /// The program asked for bracketed paste (`ESC[?2004h`) and did not take it back.
    pub fn pastes_bracketed(&self) -> bool {
        lock(&self.paste).is_on()
    }

    /// The highest `[Image #N]` the program printed (`ImageMarks`).
    pub fn images_shown(&self) -> u32 {
        lock(&self.images).highest()
    }

    /// Writes the agent's interrupt key; `None` for a plain shell.
    pub fn interrupt(&self) -> AppResult<Option<&'static [u8]>> {
        let key = *lock(&self.interrupt);
        if let Some(key) = key {
            self.write(key)?;
        }
        Ok(key)
    }

    /// The key an agent started by hand in this shell is interrupted with; none once it has left.
    pub fn set_interrupt(&self, key: Option<&'static [u8]>) {
        *lock(&self.interrupt) = key;
    }

    /// An agent runs in it: an agent's terminal, or a Shell while the agent started by hand in it is there.
    pub fn runs_agent(&self) -> bool {
        !self.watch_agents || lock(&self.interrupt).is_some()
    }

    /// The setting `low_priority` ("Run agents at low priority") as this terminal takes it, at once where the system allows it.
    pub fn follow_priority(&self, low_priority: bool) {
        self.tree
            .set_low_priority(low_priority && self.runs_agent());
    }

    /// What its processes hold in memory; none when they are in no job.
    #[cfg(windows)]
    pub fn memory(&self, look: &Look) -> Option<u64> {
        self.tree.memory(look)
    }

    /// The processes `memory` counts, the biggest first. None listed where the system has no job to ask.
    pub fn processes(&self) -> Vec<ProcessUse> {
        #[cfg(windows)]
        return self
            .pid
            .map(|first| self.tree.processes(first))
            .unwrap_or_default();
        #[cfg(not(windows))]
        Vec::new()
    }

    /// Ends one of `processes` and what it started: false when it is no longer there, or not one to stop.
    pub fn stop_process(&self, pid: u32, created: u64) -> bool {
        #[cfg(windows)]
        return self
            .pid
            .is_some_and(|first| self.tree.stop(first, pid, created));
        #[cfg(not(windows))]
        {
            let _ = (pid, created);
            false
        }
    }

    pub fn resize(&self, size: PtySize) -> AppResult<()> {
        if let Some(master) = lock(&self.master).as_ref() {
            master.resize(size).map_err(pty_err)?;
        }
        // The front resized its xterm, which cleared its scroll margins.
        lock(&self.output).scrollback.resized();
        Ok(())
    }

    /// Best effort: the process may already be gone. What it started goes with it, hidden or not. Once it exited
    /// (`end_tree`), its killer is left alone: its PID is reaped.
    pub fn kill(&self) {
        self.tree.end();
        self.exited.unless(|| {
            let _ = lock(&self.killer).kill();
        });
    }

    /// The process exited: marked so first, then what it started and left running ends too.
    pub fn end_tree(&self) {
        self.exited.mark();
        self.tree.end();
    }

    /// Closing the pseudo console is what lets the reader reach EOF on Windows.
    pub fn close(&self) {
        lock(&self.master).take();
    }

    /// The replay is always sent, even when empty, so the first message on a new
    /// sink is the replay: the frontend relies on that to ignore the answers xterm
    /// gives to terminal queries replayed from the past.
    pub fn attach(&self, sink: Box<dyn OutputSink>) {
        let mut output = lock(&self.output);
        sink.send(&output.scrollback.snapshot());
        output.sink = Some(sink);
    }

    pub fn scrollback(&self) -> Vec<u8> {
        lock(&self.output).scrollback.snapshot()
    }

    /// The scrollback and its capture time, both under the output lock.
    pub fn capture(&self) -> Capture {
        let output = lock(&self.output);
        Capture {
            at: capture_time(),
            data: output.scrollback.snapshot(),
        }
    }

    /// The capture if the scrollback changed since the last call, for the periodic flusher.
    pub fn take_dirty_capture(&self) -> Option<Capture> {
        let mut output = lock(&self.output);
        output.scrollback.take_dirty().then(|| Capture {
            at: capture_time(),
            data: output.scrollback.snapshot(),
        })
    }
}

fn spawn_reader(
    mut reader: Box<dyn Read + Send>,
    session: Arc<Session>,
    on_output: OnOutput,
) -> JoinHandle<()> {
    std::thread::spawn(move || {
        let mut buf = [0u8; 16 * 1024];
        loop {
            match reader.read(&mut buf) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    let chunk = &buf[..n];
                    // Before the front sees it: a visible chunk's mode is known.
                    lock(&session.paste).feed(chunk);
                    lock(&session.images).feed(chunk);
                    {
                        let mut output = lock(&session.output);
                        output.scrollback.push(chunk);
                        if output.sink.as_ref().is_some_and(|sink| !sink.send(chunk)) {
                            output.sink = None;
                        }
                    }
                    on_output();
                }
            }
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_kill_after_the_exit_leaves_the_killer_alone() {
        let killed = std::cell::Cell::new(0);
        let exited = Exited::default();
        // While it runs, a kill reaches its process.
        exited.unless(|| killed.set(killed.get() + 1));
        assert_eq!(killed.get(), 1);
        // The exit thread marks it before it ends the tree: a close in the seconds the exit is reported signals
        // no PID, reaped by then.
        exited.mark();
        exited.unless(|| killed.set(killed.get() + 1));
        assert_eq!(killed.get(), 1);
    }
}
