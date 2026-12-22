//! Links from outside the app (the user, 2026-12-22): `dummyplane://open?url=<T3 thread link>` handed over by Windows,
//! from the browser extension or anywhere else, to the one running instance. Rust only keeps what starts with
//! `dummyplane:`, short and without control characters; the page reads it strictly (`src/links/t3Link.ts`) and a link
//! only ever opens or shows a thread.
//!
//! Also the environment id of the person's own T3 Code on this PC, from its one file `userdata/environment-id`: nothing
//! else of that install is read here (its database and its secrets are not ours).
//!
//! On Windows, `dummyplane://` is registered for this Windows user (HKCU), never T3 Desktop's own `t3code://`.

use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

/// The scheme, as Windows keys it.
const SCHEME: &str = "dummyplane";
/// Longer than any link of ours.
const MAX_LINK: usize = 4096;
/// Links kept from one launch's arguments.
const MAX_PER_LAUNCH: usize = 4;
/// Links waiting for the page at most: older ones are dropped.
const MAX_PENDING: usize = 16;
/// The event the page hears when a link waits (`src/ipc/links.ts`).
pub const LINKS_EVENT: &str = "dummyplane-links";

/// The links handed over that the page has not taken yet.
#[derive(Default)]
pub struct PendingLinks(Mutex<Vec<String>>);

impl PendingLinks {
    fn push(&self, links: Vec<String>) {
        let mut pending = self
            .0
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        pending.extend(links);
        let over = pending.len().saturating_sub(MAX_PENDING);
        pending.drain(..over);
    }

    fn take(&self) -> Vec<String> {
        std::mem::take(
            &mut *self
                .0
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner()),
        )
    }
}

/// The arguments of a launch that are `dummyplane:` links (see the module), a few at most.
pub fn links_from_args(args: &[String]) -> Vec<String> {
    args.iter()
        .filter(|arg| {
            arg.len() <= MAX_LINK
                && arg
                    .get(..SCHEME.len() + 1)
                    .is_some_and(|head| head.eq_ignore_ascii_case("dummyplane:"))
                && !arg.chars().any(char::is_control)
        })
        .take(MAX_PER_LAUNCH)
        .cloned()
        .collect()
}

/// Keeps the links of a launch's arguments and tells the page, if any: the first launch's at setup (the page takes them
/// once it loads), a second launch's from the single-instance plugin.
pub fn hand_over(app: &AppHandle, args: &[String]) {
    let links = links_from_args(args);
    if links.is_empty() {
        return;
    }
    log::info!("{} dummyplane link(s) handed over", links.len());
    if let Some(pending) = app.try_state::<PendingLinks>() {
        pending.push(links);
    }
    if let Err(error) = app.emit(LINKS_EVENT, ()) {
        log::warn!("the page was not told of a link: {error}");
    }
}

#[tauri::command]
pub fn links_take(pending: tauri::State<'_, PendingLinks>) -> Vec<String> {
    pending.take()
}

fn home_dir() -> Option<PathBuf> {
    let var = if cfg!(windows) { "USERPROFILE" } else { "HOME" };
    std::env::var_os(var)
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
}

/// Where the person's own T3 Code keeps its data: `T3CODE_HOME`, else `~/.t3`, as T3 itself reads it.
fn t3_home() -> Option<PathBuf> {
    std::env::var_os("T3CODE_HOME")
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .or_else(|| home_dir().map(|home| home.join(".t3")))
}

/// The environment id in T3 home `home`: its one file `userdata/environment-id`, a short id, or none.
pub fn environment_id_in(home: &Path) -> Option<String> {
    let file = std::fs::File::open(home.join("userdata").join("environment-id")).ok()?;
    let mut bytes = Vec::new();
    file.take(256).read_to_end(&mut bytes).ok()?;
    let text = String::from_utf8(bytes).ok()?;
    let id = text.trim();
    let valid = !id.is_empty()
        && id.len() <= 64
        && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
    valid.then(|| id.to_string())
}

#[tauri::command]
pub fn t3_home_environment_id() -> Option<String> {
    environment_id_in(&t3_home()?)
}

/// Whether Windows opens `dummyplane://` links with an app, and whether with this one.
#[derive(Serialize, Debug, PartialEq, Eq)]
pub struct LinkScheme {
    pub registered: bool,
    pub ours: bool,
}

/// The open command Windows runs for a link: `"<exe>" "%1"`.
pub fn open_command(exe: &Path) -> String {
    format!("\"{}\" \"%1\"", exe.display())
}

/// The program of an open command (`"<exe>" …` or `<exe> …`).
pub fn exe_of_command(command: &str) -> Option<String> {
    let command = command.trim();
    let exe = match command.strip_prefix('"') {
        Some(rest) => rest.split('"').next()?,
        None => command.split_whitespace().next()?,
    };
    (!exe.is_empty()).then(|| exe.to_string())
}

/// Two paths of a program, as Windows compares them.
pub fn same_exe(a: &str, b: &str) -> bool {
    let norm = |path: &str| {
        path.replace('/', "\\")
            .trim_end_matches('\\')
            .to_lowercase()
    };
    norm(a) == norm(b)
}

#[cfg(windows)]
mod scheme {
    use super::{LinkScheme, SCHEME, exe_of_command, open_command, same_exe};
    use winreg::RegKey;
    use winreg::enums::{HKEY_CURRENT_USER, KEY_READ};

    fn key_path() -> String {
        format!(r"Software\Classes\{SCHEME}")
    }

    /// The program Windows opens links with now, if any.
    fn registered_exe() -> Option<String> {
        let command: String = RegKey::predef(HKEY_CURRENT_USER)
            .open_subkey_with_flags(format!(r"{}\shell\open\command", key_path()), KEY_READ)
            .ok()?
            .get_value("")
            .ok()?;
        exe_of_command(&command)
    }

    fn current_exe() -> Result<String, String> {
        std::env::current_exe()
            .map(|exe| exe.display().to_string())
            .map_err(|error| error.to_string())
    }

    pub fn state() -> LinkScheme {
        match registered_exe() {
            None => LinkScheme {
                registered: false,
                ours: false,
            },
            Some(exe) => LinkScheme {
                registered: true,
                ours: current_exe().is_ok_and(|ours| same_exe(&exe, &ours)),
            },
        }
    }

    pub fn register() -> Result<(), String> {
        let exe = std::env::current_exe().map_err(|error| error.to_string())?;
        let classes = RegKey::predef(HKEY_CURRENT_USER);
        let (key, _) = classes
            .create_subkey(key_path())
            .map_err(|error| error.to_string())?;
        key.set_value("", &"URL:dummyPlane link")
            .map_err(|error| error.to_string())?;
        key.set_value("URL Protocol", &"")
            .map_err(|error| error.to_string())?;
        let (command, _) = key
            .create_subkey(r"shell\open\command")
            .map_err(|error| error.to_string())?;
        command
            .set_value("", &open_command(&exe))
            .map_err(|error| error.to_string())?;
        log::info!("dummyplane:// links open with {}", exe.display());
        Ok(())
    }

    pub fn unregister() -> Result<(), String> {
        let LinkScheme { registered, ours } = state();
        if !registered {
            return Ok(());
        }
        if !ours {
            return Err("Another copy of dummyPlane opens these links: it is left as it is".into());
        }
        RegKey::predef(HKEY_CURRENT_USER)
            .delete_subkey_all(key_path())
            .map_err(|error| error.to_string())
    }

    /// At the start of an installed build: registers when no app opens these links, or the one that did is gone. Never
    /// takes them from another copy that is still there.
    pub fn claim_if_free() {
        let free = match registered_exe() {
            None => true,
            Some(exe) => !std::path::Path::new(&exe).exists(),
        };
        if free && let Err(error) = register() {
            log::warn!("dummyplane:// links not registered: {error}");
        }
    }
}

#[cfg(not(windows))]
mod scheme {
    use super::LinkScheme;

    pub fn state() -> LinkScheme {
        LinkScheme {
            registered: false,
            ours: false,
        }
    }
    pub fn register() -> Result<(), String> {
        Err("Only on Windows".into())
    }
    pub fn unregister() -> Result<(), String> {
        Err("Only on Windows".into())
    }
    pub fn claim_if_free() {}
}

/// At setup: an installed build takes `dummyplane://` when it is free (a build run from source never does).
pub fn claim_scheme() {
    if cfg!(not(debug_assertions)) {
        scheme::claim_if_free();
    }
}

#[tauri::command]
pub fn link_scheme_state() -> LinkScheme {
    scheme::state()
}

#[tauri::command]
pub fn link_scheme_register() -> Result<(), String> {
    scheme::register()
}

#[tauri::command]
pub fn link_scheme_unregister() -> Result<(), String> {
    scheme::unregister()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn strings(items: &[&str]) -> Vec<String> {
        items.iter().map(|item| item.to_string()).collect()
    }

    #[test]
    fn keeps_only_short_clean_dummyplane_links() {
        let long = format!("dummyplane://open?url={}", "a".repeat(MAX_LINK));
        let args = strings(&[
            r"C:\Program Files\dummyPlane\dummyPlane.exe",
            "dummyplane://open?url=x",
            "DUMMYPLANE:open?url=y",
            "t3code://threads/a/b",
            "https://app.t3.codes/threads/a/b",
            "dummyplane://open?url=z\nrm",
            "dummyplane://open?url=\u{1b}[2J",
            &long,
            "dummy",
            "--flag",
        ]);
        assert_eq!(
            links_from_args(&args),
            strings(&["dummyplane://open?url=x", "DUMMYPLANE:open?url=y"])
        );
    }

    #[test]
    fn keeps_a_few_links_at_most() {
        let args: Vec<String> = (0..10)
            .map(|n| format!("dummyplane://open?url={n}"))
            .collect();
        assert_eq!(links_from_args(&args).len(), MAX_PER_LAUNCH);
        let pending = PendingLinks::default();
        for _ in 0..10 {
            pending.push(links_from_args(&args));
        }
        assert_eq!(pending.take().len(), MAX_PENDING);
        assert!(pending.take().is_empty());
    }

    #[test]
    fn a_multibyte_argument_does_not_panic() {
        assert!(links_from_args(&strings(&["ééééééééééé", "é"])).is_empty());
    }

    #[test]
    fn reads_the_environment_id_file_only_when_it_holds_an_id() {
        let home = tempfile::tempdir().unwrap();
        assert_eq!(environment_id_in(home.path()), None);
        let userdata = home.path().join("userdata");
        std::fs::create_dir_all(&userdata).unwrap();
        let file = userdata.join("environment-id");
        std::fs::write(&file, "42918a75-1b2c-4d3e-8f90-0123456789ab\r\n").unwrap();
        assert_eq!(
            environment_id_in(home.path()).as_deref(),
            Some("42918a75-1b2c-4d3e-8f90-0123456789ab")
        );
        std::fs::write(&file, "../../etc").unwrap();
        assert_eq!(environment_id_in(home.path()), None);
        std::fs::write(&file, "a".repeat(65)).unwrap();
        assert_eq!(environment_id_in(home.path()), None);
        std::fs::write(&file, "a".repeat(1000)).unwrap();
        assert_eq!(environment_id_in(home.path()), None);
        std::fs::write(&file, "").unwrap();
        assert_eq!(environment_id_in(home.path()), None);
    }

    #[test]
    fn writes_and_reads_back_the_open_command() {
        let exe = Path::new(r"C:\Users\me\AppData\Local\dummyPlane\dummyPlane.exe");
        let command = open_command(exe);
        assert_eq!(
            command,
            r#""C:\Users\me\AppData\Local\dummyPlane\dummyPlane.exe" "%1""#
        );
        assert_eq!(
            exe_of_command(&command).as_deref(),
            Some(r"C:\Users\me\AppData\Local\dummyPlane\dummyPlane.exe")
        );
        assert_eq!(
            exe_of_command(r"C:\x\app.exe %1").as_deref(),
            Some(r"C:\x\app.exe")
        );
        assert_eq!(exe_of_command("  "), None);
        assert_eq!(exe_of_command("\"\" \"%1\""), None);
        assert!(same_exe(r"C:\X\App.exe", "c:/x/app.exe"));
        assert!(!same_exe(r"C:\X\App.exe", r"C:\Y\App.exe"));
    }
}
