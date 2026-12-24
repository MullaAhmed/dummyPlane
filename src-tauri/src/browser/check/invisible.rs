//! The check never shows itself, by construction (it runs on the person's PC, beside their work):
//!
//! - a desktop of its own: the program started plainly is only a launcher (`launch`), which makes a desktop
//!   `dp-check-<pid>` and starts the real check on it, in its job; the check refuses to run on any other desktop
//!   (`on_own_desktop`). Its windows, and those of the browser's processes it starts (which inherit the desktop), are
//!   on no screen the person sees. Nothing in the check switches to, opens or takes the person's desktop, but the
//!   watchdog's read-only look at it;
//! - no system error box: `SetErrorMode` before anything starts;
//! - no console: the program is a Windows-subsystem one (`src/bin/browser-check.rs`), and what it writes goes to
//!   `<root>/run/check.log` (`to_log_file`), whoever started it and however;
//! - its window is made hidden and never shown: not visible, not activated, no taskbar button, not in Alt+Tab
//!   (`hidden_ex_style`), off every monitor as a second wall;
//! - a watchdog (`watch`) ends the check at once, closing every process of its job, if a window of a process of its job
//!   is ever on the person's desktop, visible or not;
//!
//! Not covered: what Windows itself draws on the person's desktop for a page (passkeys and Windows Hello, the credential
//! broker, toasts, UAC, the default-app chooser of an external link). Those cases are never run live.
//! - it ends by itself: when the process that started it ends (`DP_CHECK_PARENT`, required), after a time limit
//!   (`DP_CHECK_LIMIT_SECS`, at most an hour), and on `quit`; and its job object closes the browser's processes with it.

use std::collections::HashSet;
use std::time::Duration;

use windows::Win32::System::{
    Diagnostics::Debug::{
        SEM_FAILCRITICALERRORS, SEM_NOGPFAULTERRORBOX, SEM_NOOPENFILEERRORBOX, SetErrorMode,
    },
    JobObjects::{
        JOBOBJECT_BASIC_PROCESS_ID_LIST, JobObjectBasicProcessIdList, QueryInformationJobObject,
    },
    StationsAndDesktops::{
        CloseDesktop, CreateDesktopW, DESKTOP_CONTROL_FLAGS, DESKTOP_ENUMERATE,
        DESKTOP_READOBJECTS, EnumDesktopWindows, GetThreadDesktop, GetUserObjectInformationW,
        OpenDesktopW, UOI_NAME,
    },
    Threading::{
        CREATE_NO_WINDOW, CreateProcessW, GetCurrentThreadId, GetExitCodeProcess,
        PROCESS_INFORMATION, STARTUPINFOW,
    },
};
use windows::core::{HSTRING, PWSTR};

/// Set by the launcher for the check it starts.
pub const CHILD: &str = "DP_CHECK_ON_ITS_DESKTOP";

/// The start of the name of every check's desktop.
pub const DESKTOP_PREFIX: &str = "dp-check-";

/// A crash or a missing file opens no system box.
pub fn no_error_boxes() {
    unsafe {
        SetErrorMode(SEM_FAILCRITICALERRORS | SEM_NOGPFAULTERRORBOX | SEM_NOOPENFILEERRORBOX);
    }
}

/// The name of the desktop this thread is on.
pub fn desktop_name() -> Option<String> {
    unsafe {
        let desk = GetThreadDesktop(GetCurrentThreadId()).ok()?;
        let mut buf = [0u16; 256];
        let mut needed = 0u32;
        GetUserObjectInformationW(
            HANDLE(desk.0),
            UOI_NAME,
            Some(buf.as_mut_ptr().cast()),
            (buf.len() * 2) as u32,
            Some(&mut needed),
        )
        .ok()?;
        let len = buf.iter().position(|c| *c == 0).unwrap_or(buf.len());
        Some(String::from_utf16_lossy(&buf[..len]))
    }
}

/// Whether a desktop is a check's own: only there does the check run.
pub fn on_own_desktop(name: Option<&str>) -> bool {
    name.is_some_and(|name| name.starts_with(DESKTOP_PREFIX) && name.len() > DESKTOP_PREFIX.len())
}

/// The launcher: makes the check's desktop and starts this program again on it, with no console, in the launcher's job
/// (so it ends with it); waits for it and ends with its exit code. Never returns.
pub fn launch() -> ! {
    let code = (|| -> Result<u32, String> {
        let name = format!("{DESKTOP_PREFIX}{}", std::process::id());
        let desk = unsafe {
            CreateDesktopW(
                &HSTRING::from(name.as_str()),
                None,
                None,
                DESKTOP_CONTROL_FLAGS(0),
                0x1000_0000, // GENERIC_ALL, on its own desktop
                None,
            )
        }
        .map_err(|e| format!("its desktop: {e}"))?;
        let mut desktop: Vec<u16> = format!("WinSta0\\{name}")
            .encode_utf16()
            .chain([0])
            .collect();
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        // The check started on its desktop says so: one that is not on it then refuses to run.
        unsafe { std::env::set_var(CHILD, "1") };
        let mut line: Vec<u16> = command_line(
            &exe.to_string_lossy(),
            &std::env::args().skip(1).collect::<Vec<_>>(),
        )
        .encode_utf16()
        .chain([0])
        .collect();
        let startup = STARTUPINFOW {
            cb: std::mem::size_of::<STARTUPINFOW>() as u32,
            lpDesktop: PWSTR(desktop.as_mut_ptr()),
            ..Default::default()
        };
        let mut info = PROCESS_INFORMATION::default();
        unsafe {
            CreateProcessW(
                None,
                Some(PWSTR(line.as_mut_ptr())),
                None,
                None,
                false,
                CREATE_NO_WINDOW,
                None,
                None,
                &startup,
                &mut info,
            )
        }
        .map_err(|e| format!("the check did not start: {e}"))?;
        let mut code = 1u32;
        unsafe {
            WaitForSingleObject(info.hProcess, INFINITE);
            let _ = GetExitCodeProcess(info.hProcess, &mut code);
            let _ = CloseHandle(info.hProcess);
            let _ = CloseHandle(info.hThread);
            let _ = CloseDesktop(desk);
        }
        Ok(code)
    })();
    match code {
        Ok(code) => std::process::exit(code as i32),
        Err(err) => {
            eprintln!("[invisible] not started: {err}");
            std::process::exit(2);
        }
    }
}

/// A command line of `exe` and `args`, each quoted as Windows reads it back.
pub fn command_line(exe: &str, args: &[String]) -> String {
    let quote = |arg: &str| {
        if !arg.is_empty() && !arg.contains([' ', '\t', '"']) {
            return arg.to_string();
        }
        let mut out = String::from("\"");
        let mut slashes = 0;
        for c in arg.chars() {
            match c {
                '\\' => slashes += 1,
                '"' => {
                    out.push_str(&"\\".repeat(slashes * 2 + 1));
                    out.push('"');
                    slashes = 0;
                }
                c => {
                    out.push_str(&"\\".repeat(slashes));
                    out.push(c);
                    slashes = 0;
                }
            }
        }
        out.push_str(&"\\".repeat(slashes * 2));
        out.push('"');
        out
    };
    std::iter::once(quote(exe))
        .chain(args.iter().map(|a| quote(a)))
        .collect::<Vec<_>>()
        .join(" ")
}

/// A process's program name (no path), for the rig's look at the person's desktop.
pub fn process_name(pid: u32) -> String {
    use windows::Win32::System::Threading::{
        PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION, QueryFullProcessImageNameW,
    };
    unsafe {
        let Ok(process) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else {
            return String::new();
        };
        let mut buf = [0u16; 512];
        let mut len = buf.len() as u32;
        let named = QueryFullProcessImageNameW(
            process,
            PROCESS_NAME_WIN32,
            PWSTR(buf.as_mut_ptr()),
            &mut len,
        );
        let _ = CloseHandle(process);
        if named.is_err() {
            return String::new();
        }
        let path = String::from_utf16_lossy(&buf[..len as usize]);
        path.rsplit(['\\', '/'])
            .next()
            .unwrap_or_default()
            .to_string()
    }
}

/// The processes of the job this process is in (the innermost: the check and the browser's processes).
fn job_pids() -> HashSet<u32> {
    #[repr(C)]
    struct List {
        head: JOBOBJECT_BASIC_PROCESS_ID_LIST,
        more: [usize; 1023],
    }
    let mut list: List = unsafe { std::mem::zeroed() };
    let size = std::mem::size_of::<List>() as u32;
    let read = unsafe {
        QueryInformationJobObject(
            None,
            JobObjectBasicProcessIdList,
            &mut list as *mut _ as *mut _,
            size,
            None,
        )
    };
    if read.is_err() {
        return HashSet::new();
    }
    let count = (list.head.NumberOfProcessIdsInList as usize).min(1024);
    let ids = unsafe { std::slice::from_raw_parts(list.head.ProcessIdList.as_ptr(), count) };
    ids.iter().map(|id| *id as u32).collect()
}

/// Every top-level window of the person's desktop ("Default"), read only: its process and whether it is visible. Never
/// its title: what the person has open is theirs.
pub fn person_desktop_windows() -> Result<Vec<(u32, bool)>, String> {
    unsafe extern "system" fn each(hwnd: HWND, list: LPARAM) -> BOOL {
        let list = unsafe { &mut *(list.0 as *mut Vec<(u32, bool)>) };
        let mut pid = 0u32;
        unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
        list.push((pid, unsafe { IsWindowVisible(hwnd) }.as_bool()));
        BOOL(1)
    }
    let mut list: Vec<(u32, bool)> = Vec::new();
    unsafe {
        let desk = OpenDesktopW(
            &HSTRING::from("Default"),
            DESKTOP_CONTROL_FLAGS(0),
            false,
            DESKTOP_READOBJECTS.0 | DESKTOP_ENUMERATE.0,
        )
        .map_err(|e| format!("the person's desktop: {e}"))?;
        let _ = EnumDesktopWindows(Some(desk), Some(each), LPARAM(&mut list as *mut _ as isize));
        let _ = CloseDesktop(desk);
    }
    Ok(list)
}
use windows::Win32::{
    Foundation::{CloseHandle, HANDLE, HWND, LPARAM, WAIT_OBJECT_0},
    System::{
        Console::{STD_ERROR_HANDLE, STD_OUTPUT_HANDLE, SetStdHandle},
        JobObjects::{
            AssignProcessToJobObject, CreateJobObjectW,
            JOB_OBJECT_LIMIT_DIE_ON_UNHANDLED_EXCEPTION, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
            JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JobObjectExtendedLimitInformation,
            SetInformationJobObject,
        },
        Threading::{
            GetCurrentProcess, INFINITE, OpenProcess, PROCESS_SYNCHRONIZE, WaitForSingleObject,
        },
    },
    UI::WindowsAndMessaging::{
        GWL_EXSTYLE, GetWindowLongPtrW, GetWindowThreadProcessId, IsWindowVisible,
        SetWindowLongPtrW, WS_EX_APPWINDOW, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
    },
};
use windows::core::BOOL;

/// The longest a check may run, whatever it is asked.
pub const MOST_SECS: u64 = 3600;
/// When it is not said.
pub const DEFAULT_SECS: u64 = 900;
/// How often the watchdog looks.
const WATCH_EVERY: Duration = Duration::from_millis(100);

/// The process that started the check, from `DP_CHECK_PARENT`: without it the check does not start (it would outlive a
/// rig that died).
pub fn parent_pid(value: Option<&str>) -> Result<u32, String> {
    value
        .and_then(|v| v.trim().parse::<u32>().ok())
        .filter(|pid| *pid != 0)
        .ok_or_else(|| {
            "DP_CHECK_PARENT (the pid of the process that waits for the check) is required"
                .to_string()
        })
}

/// The time limit, from `DP_CHECK_LIMIT_SECS`: the default when not said or unreadable, never past `MOST_SECS`.
pub fn limit_secs(value: Option<&str>) -> u64 {
    value
        .and_then(|v| v.trim().parse::<u64>().ok())
        .filter(|secs| *secs > 0)
        .unwrap_or(DEFAULT_SECS)
        .min(MOST_SECS)
}

/// A window's extended style as the check's must be: a tool window that is never activated and has no taskbar button,
/// so it is in neither the taskbar nor Alt+Tab even if something showed it.
pub fn hidden_ex_style(style: isize) -> isize {
    (style | WS_EX_TOOLWINDOW.0 as isize | WS_EX_NOACTIVATE.0 as isize)
        & !(WS_EX_APPWINDOW.0 as isize)
}

/// Whether any window seen (its process, and whether it counts) belongs to one of `ours`.
pub fn stray(windows: &[(u32, bool)], ours: &HashSet<u32>) -> Option<u32> {
    windows
        .iter()
        .find(|(pid, visible)| *visible && ours.contains(pid))
        .map(|(pid, _)| *pid)
}

/// What the check writes goes to `<root>/run/check.log`, appended, whatever handles it was started with.
pub fn to_log_file(root: &str) {
    use std::os::windows::io::IntoRawHandle;
    let file = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(format!("{root}/run/check.log"));
    if let Ok(file) = file {
        // The handle stays open for the process's life.
        let handle = HANDLE(file.into_raw_handle());
        unsafe {
            let _ = SetStdHandle(STD_OUTPUT_HANDLE, handle);
            let _ = SetStdHandle(STD_ERROR_HANDLE, handle);
        }
    }
}

/// The check and everything it starts (the browser's processes) are one job that ends with it: when the check ends,
/// however, its job's last handle closes and every process in it is ended.
pub fn join_job() -> Result<(), String> {
    unsafe {
        let job = CreateJobObjectW(None, None).map_err(|e| format!("job: {e}"))?;
        let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        limits.BasicLimitInformation.LimitFlags =
            JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_DIE_ON_UNHANDLED_EXCEPTION;
        SetInformationJobObject(
            job,
            JobObjectExtendedLimitInformation,
            &limits as *const _ as *const _,
            std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
        )
        .map_err(|e| format!("job limits: {e}"))?;
        AssignProcessToJobObject(job, GetCurrentProcess()).map_err(|e| format!("job: {e}"))?;
        // Kept open: it closes when the process ends, and the job's processes with it.
        Ok(())
    }
}

/// Ends the check when its starter ends, and after `limit`.
pub fn end_with(parent: u32, limit: Duration) -> Result<(), String> {
    let process = unsafe { OpenProcess(PROCESS_SYNCHRONIZE, false, parent) }
        .map_err(|e| format!("the starting process {parent} is not there: {e}"))?;
    let raw = process.0 as isize;
    std::thread::spawn(move || {
        let process = HANDLE(raw as *mut _);
        if unsafe { WaitForSingleObject(process, INFINITE) } == WAIT_OBJECT_0 {
            eprintln!("[invisible] the starting process ended: the check ends");
        }
        unsafe {
            let _ = CloseHandle(process);
        }
        std::process::exit(0);
    });
    std::thread::spawn(move || {
        std::thread::sleep(limit);
        eprintln!(
            "[invisible] the time limit ({} s) is over: the check ends",
            limit.as_secs()
        );
        std::process::exit(4);
    });
    Ok(())
}

/// Makes the check's window a hidden tool window; false when it is visible all the same.
pub fn hide(hwnd: HWND) -> bool {
    unsafe {
        let style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, hidden_ex_style(style));
        !IsWindowVisible(hwnd).as_bool()
    }
}

/// Ends the check at once (and its job with it) if a window of a process of its job is on the person's desktop, visible
/// or not; the processes of the job are written to `<root>/run/job-pids.json` for the rig's own look.
pub fn watch(root: String) {
    std::thread::spawn(move || {
        let mut written = HashSet::new();
        loop {
            let ours = job_pids();
            if ours != written {
                let mut sorted: Vec<_> = ours.iter().copied().collect();
                sorted.sort_unstable();
                let _ = std::fs::write(format!("{root}/run/job-pids.json"), format!("{sorted:?}"));
                written = ours.clone();
            }
            let seen = match person_desktop_windows() {
                Ok(seen) => seen,
                Err(err) => {
                    eprintln!("[invisible] {err}: the check ends");
                    std::process::exit(3);
                }
            };
            let windows: Vec<(u32, bool)> = seen.iter().map(|(pid, _)| (*pid, true)).collect();
            if let Some(pid) = stray(&windows, &ours) {
                eprintln!(
                    "[invisible] a window of process {pid} is on the person's desktop: the check ends at once"
                );
                std::process::exit(3);
            }
            std::thread::sleep(WATCH_EVERY);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_check_needs_its_starter_and_a_bounded_time() {
        assert!(parent_pid(None).is_err());
        assert!(parent_pid(Some("")).is_err());
        assert!(parent_pid(Some("0")).is_err());
        assert!(parent_pid(Some("x")).is_err());
        assert_eq!(parent_pid(Some(" 4242 ")), Ok(4242));
        assert_eq!(limit_secs(None), DEFAULT_SECS);
        assert_eq!(limit_secs(Some("nope")), DEFAULT_SECS);
        assert_eq!(limit_secs(Some("0")), DEFAULT_SECS);
        assert_eq!(limit_secs(Some("60")), 60);
        assert_eq!(limit_secs(Some("999999")), MOST_SECS);
    }

    #[test]
    fn its_window_is_a_tool_window_never_activated_and_never_on_the_taskbar() {
        let app = WS_EX_APPWINDOW.0 as isize;
        let style = hidden_ex_style(app | 0x100);
        assert_eq!(style & app, 0);
        assert_ne!(style & WS_EX_TOOLWINDOW.0 as isize, 0);
        assert_ne!(style & WS_EX_NOACTIVATE.0 as isize, 0);
        assert_ne!(style & 0x100, 0, "other bits stay");
    }

    #[test]
    fn it_runs_only_on_a_desktop_of_its_own() {
        assert!(on_own_desktop(Some("dp-check-4242")));
        assert!(!on_own_desktop(Some("dp-check-")));
        assert!(!on_own_desktop(Some("Default")));
        assert!(!on_own_desktop(Some("Winlogon")));
        assert!(!on_own_desktop(None));
        // The test runner itself is on the person's desktop: the check would refuse to run here.
        assert!(!on_own_desktop(desktop_name().as_deref()));
    }

    #[test]
    fn the_check_is_started_again_with_its_arguments_as_given() {
        let args = vec![
            "-32000".to_string(),
            "D:/temp/a b/real".to_string(),
            "say \"hi\"".to_string(),
            "end\\".to_string(),
        ];
        assert_eq!(
            command_line("C:/x/browser-check.exe", &args),
            r#"C:/x/browser-check.exe -32000 "D:/temp/a b/real" "say \"hi\"" end\"#
        );
        assert_eq!(command_line("C:/a b/c.exe", &[]), r#""C:/a b/c.exe""#);
    }

    /// The check never reads the titles of the person's windows, never touches the clipboard, mutes the browser, and locks
    /// every one of its tabs (passkeys, print, payment, clipboard).
    #[test]
    fn the_check_reads_no_title_touches_no_clipboard_and_plays_no_sound() {
        let own = include_str!("invisible.rs");
        let own = own.split("#[cfg(test)]").next().unwrap();
        for code in [include_str!("mod.rs"), include_str!("capture.rs"), own] {
            for call in ["GetWindowText", "clipboard", "Clipboard", "execCommand"] {
                assert!(!code.contains(call), "{call}");
            }
        }
        let host = include_str!("../host.rs");
        assert!(host.contains("--mute-audio"), "the browser is muted");
        assert!(
            include_str!("mod.rs").contains("--mute-audio"),
            "the check's own window too"
        );
        assert_eq!(
            crate::browser::rules::locks_for(false, true),
            vec![
                crate::browser::rules::AGENT_LOCKS,
                crate::browser::rules::CHECK_LOCKS
            ]
        );
    }

    /// Nothing in the check switches to, opens or takes the person's desktop (the watchdog only reads it).
    #[test]
    fn nothing_in_the_check_takes_the_persons_desktop() {
        let own = include_str!("invisible.rs");
        let own = own.split("#[cfg(test)]").next().unwrap();
        for code in [include_str!("mod.rs"), include_str!("capture.rs"), own] {
            for call in ["SwitchDesktop", "OpenInputDesktop", "SetThreadDesktop"] {
                assert!(!code.contains(call), "{call}");
            }
        }
        assert_eq!(
            own.matches("OpenDesktopW(").count(),
            1,
            "one read-only look"
        );
        assert!(own.contains("DESKTOP_READOBJECTS.0 | DESKTOP_ENUMERATE.0,"));
    }

    #[test]
    fn a_visible_window_of_its_own_or_of_its_browser_ends_it_and_others_do_not() {
        let ours: HashSet<u32> = [10, 20].into();
        assert_eq!(stray(&[(10, false), (20, false), (30, true)], &ours), None);
        assert_eq!(stray(&[(30, true), (20, true)], &ours), Some(20));
        assert_eq!(stray(&[], &ours), None);
    }

    /// Reads the window's builder in the check's code: hidden, unfocused, no taskbar, never shown.
    #[test]
    fn the_checks_window_is_built_hidden_and_never_shown() {
        let code = include_str!("mod.rs");
        let builder = code
            .split("WebviewWindowBuilder::new(")
            .nth(1)
            .and_then(|rest| rest.split(".build()").next())
            .expect("the window's builder");
        assert!(builder.contains(".visible(false)"), "{builder}");
        assert!(builder.contains(".focused(false)"), "{builder}");
        assert!(builder.contains(".skip_taskbar(true)"), "{builder}");
        for shown in [
            ".show()",
            ".set_focus()",
            "set_visible(true)",
            "SW_SHOW",
            "SetForegroundWindow",
        ] {
            assert!(!code.contains(shown), "{shown}");
        }
        let bin = include_str!("../../bin/browser-check.rs");
        assert!(
            bin.contains("#![windows_subsystem = \"windows\"]"),
            "no console"
        );
    }
}
