use std::io::{self, Read};
use std::process::{Child, Command, Output, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

/// A GUI app on Windows opens a console window for every child process unless it
/// asks not to; git and ollama are run this way.
pub fn hide_window(command: &mut Command) -> &mut Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command
}

/// `Command::output` within `limit`: past it, the command is stopped with every process it
/// started, and the call fails with `TimedOut`. A CLI waiting on a network that never
/// answers must not hold its caller forever.
pub fn output_within(command: &mut Command, limit: Duration) -> io::Result<Output> {
    output_unless(command, limit, &AtomicBool::new(false))
}

/// `output_within`, stopped the same way once `off` is set: the call then fails with `Interrupted`.
pub fn output_unless(
    command: &mut Command,
    limit: Duration,
    off: &AtomicBool,
) -> io::Result<Output> {
    let mut child = command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()?;
    // Read as it comes: a full pipe would block the command before it ends.
    let stdout = read_all(child.stdout.take());
    let stderr = read_all(child.stderr.take());
    let deadline = Instant::now() + limit;
    let status = loop {
        if let Some(status) = child.try_wait()? {
            break status;
        }
        if off.load(Ordering::SeqCst) {
            kill_tree(&mut child);
            return Err(io::Error::new(io::ErrorKind::Interrupted, "called off"));
        }
        if Instant::now() >= deadline {
            kill_tree(&mut child);
            return Err(io::Error::new(
                io::ErrorKind::TimedOut,
                format!("no answer within {} s", limit.as_secs()),
            ));
        }
        thread::sleep(Duration::from_millis(20));
    };
    Ok(Output {
        status,
        stdout: stdout.join().unwrap_or_default(),
        stderr: stderr.join().unwrap_or_default(),
    })
}

fn read_all(pipe: Option<impl Read + Send + 'static>) -> JoinHandle<Vec<u8>> {
    thread::spawn(move || {
        let mut bytes = Vec::new();
        if let Some(mut pipe) = pipe {
            let _ = pipe.read_to_end(&mut bytes);
        }
        bytes
    })
}

/// Stops `child` and, on Windows, the processes under it: `taskkill /T` finds them from
/// their parent, so it runs while the parent still does.
fn kill_tree(child: &mut Child) {
    #[cfg(windows)]
    {
        let pid = child.id().to_string();
        let _ = hide_window(Command::new("taskkill").args(["/F", "/T", "/PID", &pid])).output();
    }
    let _ = child.kill();
    let _ = child.wait();
}

/// Everything a terminal's process starts, down to its children's children, ended with it: an agent's Bash tool,
/// the dev server it ran, its MCP servers, a program started hidden. Closing a terminal's pseudo console ends only
/// the processes attached to it; those in a hidden console of their own lived on.
///
/// On Windows, a job object the process is put in as soon as it is spawned: what it starts joins the job, whatever
/// console it gets, and none may leave it (a job that let them would also let go those an agent's own job lets out,
/// as Node's does). `end` ends it but for the apps with a window on screen it holds (`code .`, a browser a login
/// opened) and what they started: they are the user's now. If dummyPlane crashes, Windows ends the job whole as its
/// handle closes, those apps included: a crash must not leave every dev server and MCP server behind.
/// On macOS and Linux, the process leads a session of its own (portable-pty starts it so) and its process group is
/// hung up: a shell passes that on to its jobs, so a GUI app it started in its own group gets the hang-up too, and
/// most close on it; one started through `open` (macOS) or `xdg-open`, or with `nohup` or `setsid`, is not in it.
///
/// An agent's tree runs at a low priority (`adopt`, `set_low_priority`): twenty agents that build and test leave the
/// processor to the person's own programs. On Windows the job holds its processes at below normal, so what they start
/// follows, a process that asks for another priority is kept at it, and the whole tree changes at once while it runs.
/// `SetPriorityClass` on the first process would be inherited too, by a windowed app it opens (`code .`) as well, but
/// any process could leave it, and a change would have to catch each one that runs. Spared apps go back to normal as
/// the tree ends. On macOS and Linux, the first process is given a nice value as it starts, which what it starts inherits.
///
/// A command run outside a terminal is stopped by `output_within` instead (`kill_tree`), only past its limit: a
/// job closed after each run would also end the helpers it leaves running on purpose (a credential cache).
pub struct ProcessTree {
    #[cfg(windows)]
    job: Option<job::Job>,
    #[cfg(unix)]
    leader: Leader,
}

/// The process that leads a terminal's group (macOS, Linux), hung up once: the first `end` takes it, the exit's or a
/// kill's. A later one, a close or the stop of every terminal while its exit is still reported (its session lives up
/// to `READER_DRAIN_TIMEOUT` past it), signals nothing: its PID, reaped, may lead someone else's group by then.
#[cfg(any(unix, test))]
struct Leader(std::sync::atomic::AtomicU32);

#[cfg(any(unix, test))]
impl Leader {
    fn new(pid: Option<u32>) -> Self {
        // 0 for none: no child process has it.
        Self(std::sync::atomic::AtomicU32::new(pid.unwrap_or(0)))
    }

    /// Hands the leader's PID to `signal`, the first time only.
    fn hang_up(&self, signal: impl FnOnce(u32)) {
        match self.0.swap(0, std::sync::atomic::Ordering::SeqCst) {
            0 => {}
            pid => signal(pid),
        }
    }
}

impl ProcessTree {
    /// The tree of `child`, just spawned. One Windows does not let into a job is still ended alone, by its
    /// `ChildKiller`, as before. `low_priority`: it runs below the user's own programs from its start.
    pub fn adopt(child: &dyn portable_pty::Child, low_priority: bool) -> Self {
        #[cfg(windows)]
        {
            let job = child.as_raw_handle().and_then(|process| {
                job::Job::holding(process)
                    .inspect_err(|err| {
                        log::warn!("a terminal's processes were not put in a job: {err}");
                    })
                    .ok()
            });
            let tree = Self { job };
            if low_priority {
                tree.set_low_priority(true);
            }
            tree
        }
        #[cfg(unix)]
        {
            if low_priority && let Some(pid) = child.process_id() {
                be_nice(pid);
            }
            Self {
                leader: Leader::new(child.process_id()),
            }
        }
    }

    /// The tree of a program dummyPlane started itself (`Command::spawn`), as soon as it is spawned: the engine.
    /// On Windows, the same job as a terminal's; its closing, with the app, ends the program whatever it started.
    /// On macOS and Linux it leads no group of its own: the caller ends the child itself (`Child::kill`).
    pub fn of_child(child: &std::process::Child) -> Self {
        #[cfg(windows)]
        {
            use std::os::windows::io::AsRawHandle;
            let job = job::Job::holding(child.as_raw_handle())
                .inspect_err(|err| log::warn!("a program's processes were not put in a job: {err}"))
                .ok();
            Self { job }
        }
        #[cfg(unix)]
        {
            let _ = child;
            Self {
                leader: Leader::new(None),
            }
        }
    }

    /// Whether `set_low_priority` reaches a tree that runs. Not on macOS and Linux, where a process needs rights of
    /// its own to take a lower nice value back: there the priority is the one the tree started with.
    pub const PRIORITY_IS_LIVE: bool = cfg!(windows);

    /// Runs the tree below the user's own programs, or beside them again: at once, what it starts later included.
    pub fn set_low_priority(&self, on: bool) {
        #[cfg(windows)]
        if let Some(job) = &self.job
            && let Err(err) = job.set_low_priority(on)
        {
            log::warn!("a terminal's priority was not changed: {err}");
        }
        #[cfg(unix)]
        let _ = on;
    }

    /// The memory the tree uses, in bytes, from one `look` shared by every terminal of a sweep: the sum of its processes'
    /// private working sets, the RAM each holds for itself alone, as Task Manager's Memory column counts it (pages
    /// shared between processes would be counted once for each, and pages on disk are not in RAM). The windowed apps
    /// it opened and their helpers are left out: `code .` is the user's, not the agent's (`spared`, as at its end).
    /// Whose a process is comes from the job, never from its parent: a server started hidden whose parent ended counts.
    #[cfg(windows)]
    pub fn memory(&self, look: &Look) -> Option<u64> {
        Some(self.job.as_ref()?.memory(look))
    }

    /// The processes `memory` counts, the biggest first. `first` is the terminal's own process.
    #[cfg(windows)]
    pub fn processes(&self, first: u32) -> Vec<ProcessUse> {
        self.job
            .as_ref()
            .map(|job| job.uses(&Look::take(), first))
            .unwrap_or_default()
    }

    /// Ends the process `pid` created at `created` and those it started, but the windowed apps among them. False,
    /// and nothing ended, when that process is no longer in this tree (its pid may be another's by now) or is one that
    /// is not offered a stop (`ProcessUse::stoppable`).
    #[cfg(windows)]
    pub fn stop(&self, first: u32, pid: u32, created: u64) -> bool {
        self.job
            .as_ref()
            .is_some_and(|job| job.stop(first, pid, created))
    }

    /// The Claude sessions the tree runs (the engine's chats), each with what its Claude and all it started hold, in
    /// bytes, as `memory` counts them. A Claude whose command line names no session is in none.
    #[cfg(windows)]
    pub fn sessions(&self, look: &Look) -> Vec<(String, u64)> {
        self.job
            .as_ref()
            .map(|job| job.sessions(look))
            .unwrap_or_default()
    }

    /// The processes `sessions` counts for `session`, the biggest first; its Claude is not stoppable.
    #[cfg(windows)]
    pub fn session_processes(&self, session: &str) -> Vec<ProcessUse> {
        self.job
            .as_ref()
            .map(|job| job.session_uses(&Look::take(), session))
            .unwrap_or_default()
    }

    /// `stop`, for a process of `session` alone.
    #[cfg(windows)]
    pub fn stop_in_session(&self, session: &str, pid: u32, created: u64) -> bool {
        self.job
            .as_ref()
            .is_some_and(|job| job.stop_in_session(session, pid, created))
    }

    /// Ends every process of the tree. Idempotent: a tree already ended has none, and its group is hung up once.
    pub fn end(&self) {
        #[cfg(windows)]
        if let Some(job) = &self.job {
            job.end();
        }
        #[cfg(unix)]
        self.leader.hang_up(|leader| {
            unsafe extern "C" {
                fn killpg(pgrp: i32, sig: i32) -> i32;
            }
            const SIGHUP: i32 = 1;
            // SAFETY: signals the process group the terminal's process leads, and nothing else.
            unsafe { killpg(leader as i32, SIGHUP) };
        });
    }
}

/// The session a Claude runs, from its command line: `--session-id`, or the one `--resume` takes up. None when it does
/// not say, or says it as no id, or forks the session it resumes (`--fork-session`: its own id is made inside).
#[cfg_attr(not(windows), allow(dead_code))]
fn session_of(command_line: &str) -> Option<String> {
    let words = crate::pty::watch::words(command_line);
    if words.iter().any(|word| word == "--fork-session") {
        return None;
    }
    let mut found = None;
    for (at, word) in words.iter().enumerate().skip(1) {
        let (flag, glued) = word
            .split_once('=')
            .map_or((word.as_str(), None), |(flag, value)| (flag, Some(value)));
        if !matches!(flag, "--session-id" | "--resume" | "-r") {
            continue;
        }
        let value = glued.or_else(|| words.get(at + 1).map(String::as_str))?;
        let id = uuid::Uuid::parse_str(value).ok()?.hyphenated().to_string();
        // Two that differ say nothing sure.
        if found.as_ref().is_some_and(|before| before != &id) {
            return None;
        }
        found = Some(id);
    }
    found
}

/// A process, held so that it is told apart from a later one with its number.
pub struct Alive {
    #[cfg(windows)]
    handle: std::os::windows::io::OwnedHandle,
    #[cfg(unix)]
    pid: u32,
}

impl Alive {
    /// None when there is no such process, or it may not be looked at.
    #[cfg(windows)]
    pub fn of(pid: u32) -> Option<Self> {
        use std::os::windows::io::{FromRawHandle, OwnedHandle};
        use windows_sys::Win32::System::Threading::{OpenProcess, PROCESS_SYNCHRONIZE};
        // SAFETY: the handle opened is owned at once, and closed with this.
        let handle = unsafe {
            let raw = OpenProcess(PROCESS_SYNCHRONIZE, 0, pid);
            (!raw.is_null()).then(|| OwnedHandle::from_raw_handle(raw))?
        };
        Some(Self { handle }).filter(Self::runs)
    }

    #[cfg(windows)]
    pub fn runs(&self) -> bool {
        use std::os::windows::io::AsRawHandle;
        use windows_sys::Win32::Foundation::WAIT_TIMEOUT;
        use windows_sys::Win32::System::Threading::WaitForSingleObject;
        // SAFETY: the handle is this one's own; asked without waiting.
        unsafe { WaitForSingleObject(self.handle.as_raw_handle(), 0) == WAIT_TIMEOUT }
    }

    #[cfg(unix)]
    pub fn of(pid: u32) -> Option<Self> {
        Some(Self { pid }).filter(Self::runs)
    }

    #[cfg(unix)]
    pub fn runs(&self) -> bool {
        unsafe extern "C" {
            fn kill(pid: i32, signal: i32) -> i32;
        }
        // SAFETY: signal 0 reaches no process, it only says whether there is one.
        i32::try_from(self.pid).is_ok_and(|pid| pid > 0 && unsafe { kill(pid, 0) } == 0)
    }
}

/// Gives `pid`, a process just spawned, the nice value the `nice` command gives: what it starts inherits it.
#[cfg(unix)]
fn be_nice(pid: u32) {
    const PRIO_PROCESS: i32 = 0;
    const NICE: i32 = 10;
    unsafe extern "C" {
        fn setpriority(which: i32, who: u32, prio: i32) -> i32;
    }
    // SAFETY: takes three numbers; the process is this one's child, not waited for yet, so the pid is still its own.
    if unsafe { setpriority(PRIO_PROCESS, pid, NICE) } != 0 {
        log::warn!(
            "a terminal's priority was not lowered: {}",
            io::Error::last_os_error()
        );
    }
    // Linux weighs the terminals' sessions against each other first, where the kernel groups them (autogroup), and a nice
    // value counts inside its session alone: the session's own is set too. A kernel without it has no such file.
    #[cfg(target_os = "linux")]
    let _ = std::fs::write(format!("/proc/{pid}/autogroup"), NICE.to_string());
}

/// A process of a terminal's tree, as its menu lists it.
#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(not(windows), allow(dead_code))]
pub struct ProcessUse {
    pub pid: u32,
    /// When it was created, as Windows counts it: with `pid`, it is this process and no later one.
    pub created: u64,
    /// `process_name::short_name`, never its command line.
    pub name: String,
    /// The memory it uses, in bytes (`ProcessTree::memory`).
    pub bytes: u64,
    /// False for the terminal's shell and the agent's own CLI: the header's Stop and Close are for those.
    pub stoppable: bool,
}

#[cfg(windows)]
pub use job::Look;

#[cfg(windows)]
mod job {
    use std::collections::{HashMap, HashSet};
    use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle, RawHandle};
    use std::sync::Mutex;

    use windows_sys::Win32::Foundation::{CloseHandle, FILETIME, HANDLE, HWND, LPARAM};
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, IsProcessInJob, JOB_OBJECT_LIMIT,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE, JOB_OBJECT_LIMIT_PRIORITY_CLASS,
        JOBOBJECT_BASIC_PROCESS_ID_LIST, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JobObjectBasicProcessIdList, JobObjectExtendedLimitInformation, QueryInformationJobObject,
        SetInformationJobObject, TerminateJobObject,
    };
    use windows_sys::Win32::System::ProcessStatus::{
        K32GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS_EX, PROCESS_MEMORY_COUNTERS_EX2,
    };
    use windows_sys::Win32::System::Threading::{
        BELOW_NORMAL_PRIORITY_CLASS, GetExitCodeProcess, GetProcessTimes, NORMAL_PRIORITY_CLASS,
        OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_TERMINATE, TerminateProcess,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetClassNameW, GetWindowThreadProcessId, IsWindowVisible,
    };
    use windows_sys::core::BOOL;

    use super::ProcessUse;
    use crate::pty::process_name::short_name;
    use crate::pty::watch::{self, Probe, Proc, SystemProbe};

    /// How many times the job is looked at again while it ends: a process may have started another meanwhile.
    const ROUNDS: usize = 5;
    /// `GetExitCodeProcess`'s answer for a process that runs.
    const STILL_ACTIVE: u32 = 259;

    /// A job whose processes end when it is ended, but for the windowed apps it holds (`spared`); and all of them
    /// when its handle closes while it was never ended (a crash).
    pub struct Job {
        handle: HANDLE,
        /// Held while the job's limits are read, changed and written back: a change of priority must not give back
        /// the kill on close that the job's end just took away.
        limits: Mutex<()>,
    }

    /// A process of the job, as `spared` reads it.
    #[derive(Debug, Clone, Copy)]
    pub struct Info {
        pub pid: u32,
        pub parent: u32,
        /// When it was created (`GetProcessTimes`): a child is created after its parent.
        pub created: u64,
    }

    /// A process of the job, held open: its pid cannot go to another process while it is.
    struct Member {
        info: Info,
        handle: OwnedHandle,
    }

    impl Member {
        /// The memory it uses (`in_use`); 0 when Windows does not say.
        fn in_use_bytes(&self) -> u64 {
            if let Some(counters) = self.counters::<PROCESS_MEMORY_COUNTERS_EX2>() {
                return in_use(&counters);
            }
            // A Windows before 10 1809, which has no private working set to give.
            self.counters::<PROCESS_MEMORY_COUNTERS_EX>()
                .map_or(0, |counters| counters.PrivateUsage as u64)
        }

        /// Its memory counters, in the shape `T` (one of the PROCESS_MEMORY_COUNTERS structures).
        fn counters<T: Default>(&self) -> Option<T> {
            let mut counters = T::default();
            // SAFETY: the handle is `self`'s; the counters are as long as the call is told, and start with their size.
            let read = unsafe {
                K32GetProcessMemoryInfo(
                    self.handle.as_raw_handle() as HANDLE,
                    (&raw mut counters).cast(),
                    size_of::<T>() as u32,
                )
            };
            (read != 0).then_some(counters)
        }

        fn terminate(&self) {
            // SAFETY: a handle opened with PROCESS_TERMINATE, held by `self`.
            unsafe { TerminateProcess(self.handle.as_raw_handle() as HANDLE, 1) };
        }
    }

    /// The figure of a process whose counters Windows filled: its private working set. A Windows that took the longer
    /// structure but left it empty, while the process has pages in memory, gets what it holds for itself alone instead,
    /// RAM and disk together: every process in memory has private pages.
    fn in_use(counters: &PROCESS_MEMORY_COUNTERS_EX2) -> u64 {
        if counters.PrivateWorkingSetSize > 0 || counters.WorkingSetSize == 0 {
            counters.PrivateWorkingSetSize as u64
        } else {
            counters.PrivateUsage as u64
        }
    }

    /// One look at the PC: its processes and the windows on its screen, for every job of a sweep.
    pub struct Look {
        procs: HashMap<u32, Proc>,
        windowed: HashSet<u32>,
    }

    impl Look {
        pub fn take() -> Self {
            Self {
                procs: by_pid(watch::processes()),
                windowed: windowed(),
            }
        }
    }

    fn by_pid(procs: Vec<Proc>) -> HashMap<u32, Proc> {
        procs.into_iter().map(|proc| (proc.pid, proc)).collect()
    }

    // SAFETY: a job's handle may be used and closed from any thread.
    unsafe impl Send for Job {}
    unsafe impl Sync for Job {}

    impl Job {
        /// A new job holding `process`, the handle its spawn returned.
        pub fn holding(process: RawHandle) -> std::io::Result<Self> {
            // SAFETY: the handle made here is the `Job`'s, closed when it drops, a failure below included; the
            // limits are as long as the call is told.
            unsafe {
                let handle = CreateJobObjectW(std::ptr::null(), std::ptr::null());
                if handle.is_null() {
                    return Err(std::io::Error::last_os_error());
                }
                let job = Job {
                    handle,
                    limits: Mutex::new(()),
                };
                job.write_limits(JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE, 0)?;
                if AssignProcessToJobObject(job.handle, process as HANDLE) == 0 {
                    return Err(std::io::Error::last_os_error());
                }
                Ok(job)
            }
        }

        /// The job's limits: their flags and its priority class, the only ones it ever has.
        fn read_limits(&self) -> std::io::Result<(JOB_OBJECT_LIMIT, u32)> {
            let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
            // SAFETY: the handle is this job's; the limits are as long as the call is told.
            let read = unsafe {
                QueryInformationJobObject(
                    self.handle,
                    JobObjectExtendedLimitInformation,
                    (&raw mut limits).cast(),
                    size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
                    std::ptr::null_mut(),
                )
            };
            if read == 0 {
                return Err(std::io::Error::last_os_error());
            }
            let basic = limits.BasicLimitInformation;
            Ok((basic.LimitFlags, basic.PriorityClass))
        }

        fn write_limits(&self, flags: JOB_OBJECT_LIMIT, priority: u32) -> std::io::Result<()> {
            let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
            limits.BasicLimitInformation.LimitFlags = flags;
            limits.BasicLimitInformation.PriorityClass = priority;
            // SAFETY: the handle is this job's; the limits are as long as the call is told.
            let set = unsafe {
                SetInformationJobObject(
                    self.handle,
                    JobObjectExtendedLimitInformation,
                    (&raw const limits).cast(),
                    size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
                )
            };
            if set == 0 {
                return Err(std::io::Error::last_os_error());
            }
            Ok(())
        }

        /// Holds the job's processes at below normal, those they start included, or lets them go back to normal. A job
        /// that already ended is left alone: what it spared is the user's, and no longer the terminal's to slow down.
        pub fn set_low_priority(&self, on: bool) -> std::io::Result<()> {
            let _held = crate::sync::lock(&self.limits);
            let (flags, _) = self.read_limits()?;
            if flags & JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE == 0 {
                return Ok(());
            }
            if on {
                self.write_limits(
                    flags | JOB_OBJECT_LIMIT_PRIORITY_CLASS,
                    BELOW_NORMAL_PRIORITY_CLASS,
                )
            } else {
                self.back_to_normal(flags).map(|_| ())
            }
        }

        /// Takes the priority off the job whose limits are `flags`, and answers the flags left. A limit taken away
        /// leaves its processes at the class it gave them, and theirs after them: they are brought back to normal first.
        fn back_to_normal(&self, flags: JOB_OBJECT_LIMIT) -> std::io::Result<JOB_OBJECT_LIMIT> {
            let without = flags & !JOB_OBJECT_LIMIT_PRIORITY_CLASS;
            if without != flags {
                self.write_limits(flags, NORMAL_PRIORITY_CLASS)?;
                self.write_limits(without, 0)?;
            }
            Ok(without)
        }

        /// Ends the job's processes, its first one with exit code 1 as `TerminateProcess` did, but the apps with a
        /// window on screen and what they started (`spared`). Those spared live on: the job no longer ends them
        /// when its handle closes. A window that appears while the job ends is seen at the next round.
        pub fn end(&self) {
            let mut kept = false;
            for _ in 0..ROUNDS {
                let members = self.members(&by_pid(watch::processes()));
                let infos: Vec<Info> = members.iter().map(|member| member.info).collect();
                let spared = spared(&infos, &windowed());
                if spared.is_empty() {
                    // SAFETY: the handle is this job's, open until it drops.
                    unsafe { TerminateJobObject(self.handle, 1) };
                    return;
                }
                kept = true;
                let doomed: Vec<&Member> = members
                    .iter()
                    .filter(|member| !spared.contains(&member.info.pid))
                    .collect();
                if doomed.is_empty() {
                    break;
                }
                for member in doomed {
                    member.terminate();
                }
            }
            if kept {
                self.spare_on_close();
            }
        }

        /// The job's processes but the windowed apps and what they started: the agent's own.
        fn own(&self, look: &Look) -> Vec<Member> {
            let mut members = self.members(&look.procs);
            let infos: Vec<Info> = members.iter().map(|member| member.info).collect();
            let spared = spared(&infos, &look.windowed);
            members.retain(|member| !spared.contains(&member.info.pid));
            members
        }

        pub fn memory(&self, look: &Look) -> u64 {
            self.own(look).iter().map(Member::in_use_bytes).sum()
        }

        /// What `own` finds, each with its name; `first`, the terminal's process, and the agent's are not stoppable.
        pub fn uses(&self, look: &Look, first: u32) -> Vec<ProcessUse> {
            uses_of(self.own(look), look, |named| kept_from_stop(named, first))
        }

        /// The Claude sessions the job runs, each with what its Claude and all it started hold, in bytes: a session
        /// is told by the Claude's own command line (`session_of`). A Claude another one started is its starter's.
        pub fn sessions(&self, look: &Look) -> Vec<(String, u64)> {
            let members = self.own(look);
            sessions_in(&members, look)
                .into_iter()
                .map(|(session, family)| {
                    let bytes = members
                        .iter()
                        .filter(|m| family.get(&m.info.pid) == Some(&m.info.created))
                        .map(Member::in_use_bytes)
                        .sum();
                    (session, bytes)
                })
                .collect()
        }

        /// What `sessions` counts for `session`, each with its name; its Claude is not stoppable.
        pub fn session_uses(&self, look: &Look, session: &str) -> Vec<ProcessUse> {
            let members = self.own(look);
            let Some((first, family)) = sessions_in(&members, look)
                .into_iter()
                .find(|(one, _)| one == session)
                .and_then(|(_, family)| {
                    // The Claude is the family's first: none of it was created before it.
                    let first = family.iter().min_by_key(|(_, created)| **created)?.0;
                    Some((*first, family))
                })
            else {
                return Vec::new();
            };
            let members = members
                .into_iter()
                .filter(|m| family.get(&m.info.pid) == Some(&m.info.created))
                .collect();
            // The chat's Claude is its agent, and stands where a terminal's shell would: neither is offered a stop.
            uses_of(members, look, |named| {
                let mut kept: HashSet<u32> = named
                    .iter()
                    .filter(|member| CONSOLE_HOSTS.contains(&member.program.as_str()))
                    .map(|member| member.info.pid)
                    .collect();
                kept.insert(first);
                kept
            })
        }

        /// `stop`, for a process of `session` alone.
        pub fn stop_in_session(&self, session: &str, pid: u32, created: u64) -> bool {
            let offered = self
                .session_uses(&Look::take(), session)
                .iter()
                .any(|one| one.pid == pid && one.created == created && one.stoppable);
            offered && self.end_family(pid, created)
        }
    }

    /// `members` as the menu lists them, the biggest first; those `kept` picks are not stoppable.
    fn uses_of(
        members: Vec<Member>,
        look: &Look,
        kept: impl FnOnce(&[Named]) -> HashSet<u32>,
    ) -> Vec<ProcessUse> {
        let named: Vec<Named> = members.iter().map(|m| Named::of(m.info, look)).collect();
        let kept = kept(&named);
        let mut uses: Vec<ProcessUse> = members
            .iter()
            .zip(named)
            .map(|(member, named)| ProcessUse {
                pid: member.info.pid,
                created: member.info.created,
                stoppable: !kept.contains(&member.info.pid),
                name: named.name,
                bytes: member.in_use_bytes(),
            })
            .collect();
        uses.sort_by(|a, b| b.bytes.cmp(&a.bytes).then(a.pid.cmp(&b.pid)));
        uses
    }

    /// The Claudes among `members` that run a session of their own, by session, each with the processes it started
    /// (pid -> creation). A Claude whose parent is a Claude is left to its parent's family.
    fn sessions_in(members: &[Member], look: &Look) -> Vec<(String, HashMap<u32, u64>)> {
        let infos: Vec<Info> = members.iter().map(|member| member.info).collect();
        let is_claude = |pid: u32| {
            look.procs
                .get(&pid)
                .is_some_and(|proc| proc.name == "claude")
        };
        infos
            .iter()
            .filter(|info| is_claude(info.pid) && !is_claude(info.parent))
            .filter_map(|info| {
                let session = super::session_of(&SystemProbe.command_line(info.pid)?)?;
                let family = with_started(&infos, HashMap::from([(info.pid, info.created)]));
                Some((session, family))
            })
            .collect()
    }

    impl Job {
        /// Ends one process and those it started, looked for again after each round: one may have started another
        /// meanwhile. Each is told by its pid and its creation, and is this job's while it is held open.
        pub fn stop(&self, first: u32, pid: u32, created: u64) -> bool {
            let offered = self
                .uses(&Look::take(), first)
                .iter()
                .any(|one| one.pid == pid && one.created == created && one.stoppable);
            offered && self.end_family(pid, created)
        }

        /// Ends `pid` created at `created` and what it started; true.
        fn end_family(&self, pid: u32, created: u64) -> bool {
            let mut doomed = HashMap::from([(pid, created)]);
            for _ in 0..ROUNDS {
                let members = self.own(&Look::take());
                let infos: Vec<Info> = members.iter().map(|member| member.info).collect();
                doomed = with_started(&infos, doomed);
                let mut left = false;
                for member in &members {
                    if doomed.get(&member.info.pid) == Some(&member.info.created) {
                        member.terminate();
                        left = true;
                    }
                }
                if !left {
                    break;
                }
            }
            true
        }

        /// What runs in the job, each held open and checked to be the job's (its pid may have gone to another
        /// process since the list was read). Those already ending are left out. `procs`, the PC's processes, say who
        /// started whom.
        fn members(&self, procs: &HashMap<u32, Proc>) -> Vec<Member> {
            self.pids()
                .into_iter()
                .filter_map(|pid| {
                    // SAFETY: the handle opened is owned at once; the calls are given room for what they write.
                    unsafe {
                        let raw = OpenProcess(
                            PROCESS_TERMINATE | PROCESS_QUERY_LIMITED_INFORMATION,
                            0,
                            pid,
                        );
                        if raw.is_null() {
                            return None;
                        }
                        let handle = OwnedHandle::from_raw_handle(raw as RawHandle);
                        let mut inside: BOOL = 0;
                        if IsProcessInJob(raw, self.handle, &mut inside) == 0 || inside == 0 {
                            return None;
                        }
                        let mut code = 0u32;
                        if GetExitCodeProcess(raw, &mut code) == 0 || code != STILL_ACTIVE {
                            return None;
                        }
                        let mut times = [FILETIME::default(); 4];
                        let [created, exited, kernel, user] = &mut times;
                        if GetProcessTimes(raw, created, exited, kernel, user) == 0 {
                            return None;
                        }
                        let created = (u64::from(created.dwHighDateTime) << 32)
                            | u64::from(created.dwLowDateTime);
                        let parent = procs.get(&pid).map_or(0, |proc| proc.parent);
                        Some(Member {
                            info: Info {
                                pid,
                                parent,
                                created,
                            },
                            handle,
                        })
                    }
                })
                .collect()
        }

        /// The pids of the job's processes, as Windows lists them.
        fn pids(&self) -> Vec<u32> {
            let header = std::mem::offset_of!(JOBOBJECT_BASIC_PROCESS_ID_LIST, ProcessIdList)
                / size_of::<usize>();
            let mut room = 64;
            loop {
                let mut buffer = vec![0usize; header + room];
                // SAFETY: the buffer is as long as the call is told, and aligned for the list it fills.
                let read = unsafe {
                    QueryInformationJobObject(
                        self.handle,
                        JobObjectBasicProcessIdList,
                        buffer.as_mut_ptr().cast(),
                        (buffer.len() * size_of::<usize>()) as u32,
                        std::ptr::null_mut(),
                    )
                };
                // SAFETY: the buffer starts with the list's header, whether the call filled it whole or not.
                let list = unsafe { &*buffer.as_ptr().cast::<JOBOBJECT_BASIC_PROCESS_ID_LIST>() };
                let assigned = list.NumberOfAssignedProcesses as usize;
                let listed = (list.NumberOfProcessIdsInList as usize).min(room);
                if (read == 0 || listed < assigned) && room < 65_536 {
                    room = (assigned + 16).max(room * 2);
                    continue;
                }
                return buffer[header..header + listed]
                    .iter()
                    .map(|&pid| pid as u32)
                    .collect();
            }
        }

        /// Its handle's closing no longer ends what it holds: the apps it spared stay open once the terminal is gone,
        /// at the normal priority they would have had without it.
        fn spare_on_close(&self) {
            let _held = crate::sync::lock(&self.limits);
            let raised = self
                .read_limits()
                .and_then(|(flags, _)| self.back_to_normal(flags));
            if let Err(err) = raised {
                log::warn!("apps a terminal opened keep its low priority: {err}");
            }
            if let Err(err) = self.write_limits(0, 0) {
                log::warn!("apps a terminal opened will close with it: {err}");
            }
        }
    }

    /// The class of the window Windows gives a console program of its own console: Windows names that program
    /// its owner, but it is a console process (`start` in cmd, an agent's `Start-Process` server), not an app.
    const CONSOLE_WINDOW: &str = "ConsoleWindowClass";

    /// Whether `window` is a console's.
    ///
    /// # Safety
    /// `window` is a window `EnumWindows` handed.
    unsafe fn is_console(window: HWND) -> bool {
        let mut class = [0u16; 64];
        // SAFETY: the buffer is as long as the call is told.
        let len = unsafe { GetClassNameW(window, class.as_mut_ptr(), class.len() as i32) };
        len > 0 && String::from_utf16_lossy(&class[..len as usize]) == CONSOLE_WINDOW
    }

    /// The processes that own a visible top-level window, on the whole desktop, a console's window left out.
    pub fn windowed() -> HashSet<u32> {
        unsafe extern "system" fn each(window: HWND, found: LPARAM) -> BOOL {
            // SAFETY: `found` is the set `windowed` lends for the time of `EnumWindows`.
            unsafe {
                if IsWindowVisible(window) != 0 && !is_console(window) {
                    let mut pid = 0u32;
                    GetWindowThreadProcessId(window, &mut pid);
                    if pid != 0 {
                        (*(found as *mut HashSet<u32>)).insert(pid);
                    }
                }
            }
            1
        }
        let mut found = HashSet::new();
        // SAFETY: the callback only adds to `found`, which outlives the call.
        unsafe { EnumWindows(Some(each), &raw mut found as LPARAM) };
        found
    }

    /// Which of a job's processes stay when it ends: those with a window on screen (`windowed`), and what they
    /// started, down to the last child (Chrome's and VS Code's windowless helpers). A parent is known by its pid,
    /// which goes to another process once it ended: a process is the child only of one created before it.
    pub fn spared(members: &[Info], windowed: &HashSet<u32>) -> HashSet<u32> {
        let apps = members
            .iter()
            .filter(|member| windowed.contains(&member.pid))
            .map(|member| (member.pid, member.created))
            .collect();
        with_started(members, apps).into_keys().collect()
    }

    /// `family`, processes by their pid with their creation (some may have ended), and those of `members` they started.
    fn with_started(members: &[Info], mut family: HashMap<u32, u64>) -> HashMap<u32, u64> {
        loop {
            let more: Vec<(u32, u64)> = members
                .iter()
                .filter(|member| {
                    !family.contains_key(&member.pid)
                        && family
                            .get(&member.parent)
                            .is_some_and(|&parent| parent <= member.created)
                })
                .map(|member| (member.pid, member.created))
                .collect();
            if more.is_empty() {
                return family;
            }
            family.extend(more);
        }
    }

    /// A process of the job and what it is called.
    struct Named {
        info: Info,
        /// Its program (`watch::program_name`).
        program: String,
        /// What a person knows it by (`short_name`).
        name: String,
    }

    impl Named {
        fn of(info: Info, look: &Look) -> Self {
            let program = look
                .procs
                .get(&info.pid)
                .map_or_else(String::new, |proc| proc.name.clone());
            let name = short_name(&program, SystemProbe.command_line(info.pid).as_deref());
            Self {
                info,
                program,
                name,
            }
        }

        fn is_agent(&self) -> bool {
            watch::agent_named(&self.program).is_some() || watch::agent_named(&self.name).is_some()
        }
    }

    /// The console a program runs in, a window or not: ending it is ending that program's way to write, not the program.
    const CONSOLE_HOSTS: [&str; 2] = ["conhost", "openconsole"];

    /// How many shells may stand between the terminal's and the agent's CLI: `cmd` for a `.cmd`, Git Bash's second one.
    const SHELLS_BETWEEN: usize = 3;

    /// The processes the menu offers no stop for: `first`, the terminal's shell, the agent's own CLI, the shells
    /// between, and the consoles programs run in (`CONSOLE_HOSTS`): their programs are stopped instead. The CLI is what the shell runs, known by its name or its package's (`codex` under its `node` too); a
    /// command nobody knows the name of is the agent's as well, when it is all the shell runs.
    fn kept_from_stop(members: &[Named], first: u32) -> HashSet<u32> {
        let mut kept = HashSet::from([first]);
        kept.extend(
            members
                .iter()
                .filter(|member| CONSOLE_HOSTS.contains(&member.program.as_str()))
                .map(|member| member.info.pid),
        );
        let children = |of: &Named| {
            let parent = of.info;
            members.iter().filter(move |member| {
                member.info.parent == parent.pid
                    && member.info.pid != parent.pid
                    && member.info.created >= parent.created
            })
        };
        let Some(shell) = members.iter().find(|member| member.info.pid == first) else {
            return kept;
        };
        // What the shells run, each with the shells above it.
        let mut run: Vec<(&Named, Vec<u32>)> = Vec::new();
        let mut shells = vec![(shell, Vec::new())];
        for _ in 0..=SHELLS_BETWEEN {
            let mut below = Vec::new();
            for (shell, above) in &shells {
                for child in children(shell) {
                    if watch::is_shell(&child.program) {
                        let above = above.iter().copied().chain([child.info.pid]).collect();
                        below.push((child, above));
                    } else {
                        run.push((child, above.clone()));
                    }
                }
            }
            shells = below;
        }
        let agent_under = |one: &Named| children(one).find(|child| child.is_agent());
        let known = |one: &Named| one.is_agent() || agent_under(one).is_some();
        let any_known = run.iter().any(|(one, _)| known(one));
        for (one, above) in run {
            if any_known && !known(one) {
                continue;
            }
            kept.insert(one.info.pid);
            kept.extend(above);
            // A launcher's child is the CLI too; an agent's own child of that name is a run of its own.
            if watch::agent_named(&one.program).is_none()
                && let Some(agent) = agent_under(one)
            {
                kept.insert(agent.info.pid);
            }
        }
        kept
    }

    impl Drop for Job {
        fn drop(&mut self) {
            // SAFETY: closed once, here. What still runs in a job never ended ends with it (KILL_ON_JOB_CLOSE).
            unsafe { CloseHandle(self.handle) };
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        fn info(pid: u32, parent: u32, created: u64) -> Info {
            Info {
                pid,
                parent,
                created,
            }
        }

        #[test]
        fn counts_the_private_working_set_and_what_is_held_where_windows_gives_none() {
            let counters = |working: usize, private_working: usize, private: usize| {
                in_use(&PROCESS_MEMORY_COUNTERS_EX2 {
                    WorkingSetSize: working,
                    PrivateWorkingSetSize: private_working,
                    PrivateUsage: private,
                    ..Default::default()
                })
            };
            assert_eq!(counters(300, 180, 450), 180);
            // Its pages all on disk: nothing in RAM.
            assert_eq!(counters(0, 0, 450), 0);
            // Pages in memory and no private working set said: an older Windows.
            assert_eq!(counters(300, 0, 450), 450);
        }

        fn named(pid: u32, parent: u32, program: &str, name: &str) -> Named {
            Named {
                info: info(pid, parent, u64::from(pid)),
                program: program.into(),
                name: name.into(),
            }
        }

        fn kept(members: &[Named]) -> Vec<u32> {
            let mut kept: Vec<u32> = kept_from_stop(members, 10).into_iter().collect();
            kept.sort_unstable();
            kept
        }

        #[test]
        fn offers_no_stop_for_the_shell_and_the_agent_and_does_for_what_it_started() {
            // Claude under PowerShell, its Bash tool, the tests it runs, an MCP server, a Claude of its own.
            let claude = [
                named(10, 1, "powershell", "powershell"),
                named(11, 10, "claude", "claude"),
                named(12, 11, "bash", "bash"),
                named(13, 12, "node", "vitest run"),
                named(14, 11, "node", "server-github"),
                named(15, 11, "claude", "claude"),
                named(16, 13, "conhost", "conhost"),
            ];
            assert_eq!(kept(&claude), [10, 11, 16]);
            // Codex from npm: cmd, then node, then codex's own program.
            let codex = [
                named(10, 1, "powershell", "powershell"),
                named(11, 10, "cmd", "cmd"),
                named(12, 11, "node", "codex"),
                named(13, 12, "codex", "codex"),
                named(14, 13, "cargo", "cargo test"),
            ];
            assert_eq!(kept(&codex), [10, 11, 12, 13]);
        }

        #[test]
        fn the_agent_is_told_from_what_else_its_shell_runs() {
            // A server the user left in their Shell before they started Claude in it.
            let by_hand = [
                named(10, 1, "bash", "bash"),
                named(11, 10, "node", "vite"),
                named(12, 10, "claude", "claude"),
            ];
            assert_eq!(kept(&by_hand), [10, 12]);
            // A command nobody knows: it is the agent. What it started is not.
            let custom = [
                named(10, 1, "cmd", "cmd"),
                named(11, 10, "mytool", "mytool"),
                named(12, 11, "node", "vite"),
            ];
            assert_eq!(kept(&custom), [10, 11]);
            // Its shell alone, the agent gone; and a server whose starter ended, which is nobody's child any more.
            let left = [
                named(10, 1, "powershell", "powershell"),
                named(13, 12, "node", "vite"),
            ];
            assert_eq!(kept(&left), [10]);
        }

        /// The kill on close survives every change of priority, and no change gives it back once the job let its apps go.
        #[test]
        fn a_change_of_priority_leaves_the_kill_on_close_as_it_is() {
            let mut command = std::process::Command::new("ping");
            crate::process::hide_window(&mut command)
                .args(["-n", "30", "127.0.0.1"])
                .stdout(std::process::Stdio::null());
            let mut ping = command.spawn().unwrap();
            let job = Job::holding(ping.as_raw_handle()).unwrap();
            let flags = || job.read_limits().unwrap().0;
            let mut seen = vec![flags()];
            for on in [true, false, true, true] {
                job.set_low_priority(on).unwrap();
                seen.push(flags());
            }
            job.spare_on_close();
            seen.push(flags());
            job.set_low_priority(true).unwrap();
            seen.push(flags());
            let _ = ping.kill();
            let _ = ping.wait();
            let (kill, low) = (
                JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
                JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_PRIORITY_CLASS,
            );
            assert_eq!(seen, [kill, low, kill, low, low, 0, 0]);
        }

        #[test]
        fn spares_the_windowed_apps_and_what_they_started_and_nothing_else() {
            let members = [
                // The terminal's shell, an agent under it, its dev server: no window.
                info(10, 1, 100),
                info(11, 10, 110),
                info(12, 11, 120),
                // A browser the agent opened (its window), a helper of the browser, and the helper's own child.
                info(20, 11, 200),
                info(21, 20, 210),
                info(22, 21, 220),
            ];
            let windowed = HashSet::from([20, 999]);
            assert_eq!(spared(&members, &windowed), HashSet::from([20, 21, 22]));
            // No window: nothing stays.
            assert!(spared(&members, &HashSet::new()).is_empty());
        }

        #[test]
        fn a_parent_pid_given_back_to_a_windowed_app_spares_no_older_process() {
            // 30's parent ended, and its pid went to a browser created later: 30 is not the browser's.
            let members = [info(30, 40, 100), info(40, 1, 500), info(41, 40, 600)];
            assert_eq!(
                spared(&members, &HashSet::from([40])),
                HashSet::from([40, 41])
            );
        }
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    const SESSION: &str = "4751ef19-58c9-4d77-ab65-da0f761b32b3";

    /// Held by a test while a Claude of its own runs: another that looks for a Claude among this program's children
    /// would find it (`pty::watch`).
    pub(crate) static CLAUDE_CHILD: std::sync::Mutex<()> = std::sync::Mutex::new(());

    #[test]
    fn a_claude_s_session_is_the_one_its_command_line_names() {
        let line = |args: &str| {
            format!(
                r#""C:\Program Files\claude\claude.exe" --output-format stream-json {args} --model x"#
            )
        };
        for args in [
            format!("--session-id={SESSION}"),
            format!("--session-id {SESSION}"),
            format!("--resume {SESSION}"),
            format!("-r={SESSION}"),
        ] {
            assert_eq!(session_of(&line(&args)).as_deref(), Some(SESSION), "{args}");
        }
        // Written in capitals, it is the same id.
        assert_eq!(
            session_of(&line(&format!("--session-id {}", SESSION.to_uppercase()))).as_deref(),
            Some(SESSION)
        );
        // None said, no id, two that differ, a fork whose id is made inside: no session is sure.
        for args in [
            String::new(),
            "--session-id".into(),
            "--session-id not-an-id".into(),
            format!("--resume {SESSION} --fork-session"),
            format!("--session-id {SESSION} --resume 387d4bfe-2cb3-4efa-8f29-9205e1ced113"),
        ] {
            assert_eq!(session_of(&line(&args)), None, "{args}");
        }
        // The program's own name is never read as a flag.
        assert_eq!(session_of(&format!("--session-id {SESSION}")), None);
    }

    /// A stand-in Claude: this test program, copied as claude.exe, run as `stand_in_claude` with its session on its
    /// command line. It starts a ping and waits half a minute. Its job's first process, as the engine is.
    #[cfg(windows)]
    fn stand_in_claude(dir: &std::path::Path, session: &str) -> (std::process::Child, job::Job) {
        use std::os::windows::io::AsRawHandle;
        let claude = dir.join("claude.exe");
        std::fs::copy(std::env::current_exe().unwrap(), &claude).unwrap();
        let mut command = Command::new(&claude);
        hide_window(&mut command)
            .args([
                "--exact",
                "process::tests::stand_in_claude_runs",
                "--ignored",
                "--nocapture",
                "--",
            ])
            .arg(format!("--session-id={session}"))
            .stdout(Stdio::null());
        let child = command.spawn().unwrap();
        let job = job::Job::holding(child.as_raw_handle()).unwrap();
        (child, job)
    }

    /// The stand-in's body: run by `stand_in_claude` alone.
    #[cfg(windows)]
    #[test]
    #[ignore = "a stand-in another test runs"]
    fn stand_in_claude_runs() {
        if !std::env::args().any(|arg| arg.starts_with("--session-id=")) {
            return;
        }
        // Its own start goes first: the job holds it before the ping is made.
        std::thread::sleep(Duration::from_millis(300));
        let mut ping = Command::new("ping");
        hide_window(&mut ping)
            .args(["-n", "30", "127.0.0.1"])
            .stdout(Stdio::null());
        let mut ping = ping.spawn().unwrap();
        let _ = ping.wait();
    }

    #[cfg(windows)]
    #[test]
    fn a_session_counts_its_claude_and_what_it_started_and_offers_only_those_to_stop() {
        let _alone = CLAUDE_CHILD
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let dir = tempfile::tempdir().unwrap();
        let (mut claude, job) = stand_in_claude(dir.path(), SESSION);
        // Its ping, once it runs.
        let deadline = Instant::now() + Duration::from_secs(10);
        let listed = loop {
            let listed = job.session_uses(&Look::take(), SESSION);
            if listed.iter().any(|one| one.stoppable) || Instant::now() >= deadline {
                break listed;
            }
            std::thread::sleep(Duration::from_millis(50));
        };
        let sessions = job.sessions(&Look::take());
        let _ = claude.kill();
        job.end();
        assert_eq!(sessions.len(), 1, "{sessions:?}");
        assert_eq!(sessions[0].0, SESSION);
        assert!(sessions[0].1 > 0);
        let claude_row = listed
            .iter()
            .find(|one| one.pid == claude.id())
            .expect("its Claude is listed");
        assert!(!claude_row.stoppable, "its Claude is not offered a stop");
        assert!(
            listed
                .iter()
                .any(|one| one.pid != claude.id() && one.stoppable),
            "{listed:?}"
        );
        assert!(
            job.session_uses(&Look::take(), "387d4bfe-2cb3-4efa-8f29-9205e1ced113")
                .is_empty()
        );
    }

    #[cfg(windows)]
    #[test]
    fn a_process_is_stopped_for_its_own_session_only() {
        let _alone = CLAUDE_CHILD
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let dir = tempfile::tempdir().unwrap();
        let (mut claude, job) = stand_in_claude(dir.path(), SESSION);
        let deadline = Instant::now() + Duration::from_secs(10);
        let ping = loop {
            let ping = job
                .session_uses(&Look::take(), SESSION)
                .into_iter()
                .find(|one| one.stoppable);
            if ping.is_some() || Instant::now() >= deadline {
                break ping.expect("the stand-in's ping runs");
            }
            std::thread::sleep(Duration::from_millis(50));
        };
        let other = job.stop_in_session(
            "387d4bfe-2cb3-4efa-8f29-9205e1ced113",
            ping.pid,
            ping.created,
        );
        let own_claude = job.stop_in_session(
            SESSION,
            claude.id(),
            job.session_uses(&Look::take(), SESSION)
                .iter()
                .find(|one| one.pid == claude.id())
                .map_or(0, |one| one.created),
        );
        let stopped = job.stop_in_session(SESSION, ping.pid, ping.created);
        let left = job.session_uses(&Look::take(), SESSION);
        let _ = claude.kill();
        job.end();
        assert!(!other, "another session's stop reached it");
        assert!(!own_claude, "the Claude itself was stopped");
        assert!(stopped);
        assert!(left.iter().all(|one| one.pid != ping.pid), "{left:?}");
    }

    #[test]
    fn stops_a_command_past_its_limit() {
        let mut command = if cfg!(windows) {
            let mut ping = Command::new("ping");
            ping.args(["-n", "30", "127.0.0.1"]);
            ping
        } else {
            let mut sleep = Command::new("sleep");
            sleep.arg("30");
            sleep
        };
        let started = Instant::now();
        let error = output_within(&mut command, Duration::from_millis(500)).unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::TimedOut);
        assert!(started.elapsed() < Duration::from_secs(10));
    }

    #[test]
    fn hangs_a_terminal_s_group_up_once_and_never_after_its_end() {
        let sent = std::cell::RefCell::new(Vec::new());
        let leader = Leader::new(Some(4242));
        // The exit's end, then a close while the exit is still reported: 4242, reaped, may lead someone else's group.
        leader.hang_up(|pid| sent.borrow_mut().push(pid));
        leader.hang_up(|pid| sent.borrow_mut().push(pid));
        assert_eq!(*sent.borrow(), vec![4242]);
        // A child with no PID has no group to hang up.
        Leader::new(None).hang_up(|pid| sent.borrow_mut().push(pid));
        assert_eq!(*sent.borrow(), vec![4242]);
    }

    #[test]
    fn gives_the_output_of_a_command_that_ends_in_time() {
        let output = output_within(
            Command::new("git").arg("--version"),
            Duration::from_secs(30),
        )
        .unwrap();
        assert!(output.status.success());
        assert!(String::from_utf8_lossy(&output.stdout).starts_with("git version"));
    }

    #[cfg(windows)]
    #[test]
    fn stops_the_processes_the_command_started_too() {
        use std::os::windows::process::CommandExt;
        let dir = tempfile::tempdir().unwrap();
        let beats = dir.path().join("beats.txt");
        // A shell under the shell, writing a line a second for a minute: stopping only
        // its parent would leave it writing.
        let mut command = Command::new("cmd");
        command.current_dir(dir.path()).raw_arg(
            r#"/C cmd /C "for /L %i in (1,1,60) do @(echo %i>>beats.txt & ping -n 2 127.0.0.1 >nul)""#,
        );
        let error = output_within(&mut command, Duration::from_millis(2500)).unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::TimedOut);
        let written = std::fs::read_to_string(&beats).unwrap();
        assert!(!written.is_empty(), "the inner shell never started");
        thread::sleep(Duration::from_millis(2500));
        assert_eq!(std::fs::read_to_string(&beats).unwrap(), written);
    }

    /// dummyPlane's exit, the installer's after an update or a crash closes the job's handle without ending it:
    /// Windows ends what it holds, a terminal still being started when its tree was ended included.
    #[cfg(windows)]
    #[test]
    fn a_job_ends_its_processes_when_its_handle_closes() {
        use std::os::windows::io::AsRawHandle;
        let mut command = Command::new("ping");
        hide_window(&mut command)
            .args(["-n", "30", "127.0.0.1"])
            .stdout(Stdio::null());
        let mut ping = command.spawn().unwrap();
        let job = job::Job::holding(ping.as_raw_handle()).unwrap();
        assert!(ping.try_wait().unwrap().is_none());
        drop(job);
        let deadline = Instant::now() + Duration::from_secs(5);
        let ended = loop {
            if ping.try_wait().unwrap().is_some() {
                break true;
            }
            if Instant::now() >= deadline {
                break false;
            }
            std::thread::sleep(Duration::from_millis(20));
        };
        // This test's own, if Windows left it.
        let _ = ping.kill();
        assert!(ended, "the ping outlived its job's handle");
    }
}
