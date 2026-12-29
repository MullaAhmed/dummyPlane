//! The commands of Full auto (`agents::full_auto`). Turning it on takes the person's click in the app's main window and
//! then their yes in a native dialog of Rust's own, which no page can answer: a script that reached this command would
//! only put the question before them. Turning it off takes nothing. No MCP tool, hook or page of the chat page leads here.

use std::collections::HashMap;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Runtime, WebviewWindow};

use crate::db::{Db, projects};

use crate::agents::full_auto::{self, Passed};
use crate::worktrees::scratch_files::AtWork;

/// The only window whose click may turn it on.
const MAIN: &str = "main";
/// The event the window hears when it turns on or off.
pub const CHANGED: &str = "full-auto";
/// The event the window hears for each call let through.
pub const PASSED: &str = "full-auto-passed";

pub const TITLE: &str = "Turn on Full auto?";
/// What the native dialog says, plainly.
pub const QUESTION: &str = "Agents in auto will no longer ask you before they act.\n\n\
They can delete folders outside their own folder without asking, and post, merge and run workflows on GitHub and Linear in your name.\n\n\
Under Full auto, a delete outside an agent's own folder goes on only in the system's temp folder, in the agents' scratch files and in leftover worktree folders whose git worktree is gone: anything else is refused, such as the rest of your projects, their live worktrees, your home folder, a drive's root and dummyPlane's own data. What a build made in a worktree the agent made counts as its own.\n\n\
Pushes go only plainly on a branch: force pushes, remote branch deletes, deletes and forced changes on GitHub, and git or gh commands that run something else are refused, as is the use of your own browser profiles in dummyPlane's browser. Claude's own Chrome add-on is not covered.\n\n\
dummyPlane reads the commands agents run. It cannot see what a script or program does once it runs: that can still delete anything you can, with or without Full auto. Full auto guards against an agent's mistakes and the plain ways of a misled one, not against one that sets out to cheat, which a script can do anyway. Only folders are judged: a single file is not.\n\n\
An agent that another agent asks to do something acts by Full auto's rules. An agent's own questions still reach you, and it waits for your answer.\n\n\
Full auto turns off when you close dummyPlane.";

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FullAutoState {
    pub on: bool,
    pub since: Option<u64>,
    pub passed: Vec<Passed>,
}

fn current() -> FullAutoState {
    FullAutoState {
        on: full_auto::is_on(),
        since: full_auto::since(),
        // Kept to be read after it is turned off, until it is turned on again.
        passed: full_auto::passed(),
    }
}

fn told<R: Runtime>(app: &AppHandle<R>) -> FullAutoState {
    let state = current();
    let _ = app.emit(CHANGED, &state);
    state
}

/// Hands each call let through to the window, at the start, and tells Full auto which folders are dummyPlane's own data.
pub fn listen<R: Runtime>(app: AppHandle<R>) {
    let paths = app.path();
    let dirs = [
        paths.app_data_dir(),
        paths.app_local_data_dir(),
        paths.app_config_dir(),
    ]
    .into_iter()
    .flatten()
    .map(|dir| dir.to_string_lossy().to_string())
    .collect();
    full_auto::set_app_dirs(dirs);
    full_auto::listen(move |passed| {
        let _ = app.emit(PASSED, passed);
    });
}

#[tauri::command]
pub fn full_auto_state() -> FullAutoState {
    current()
}

/// The person's click on the setting: the native dialog, then on if they said yes. Refused from any other window.
#[tauri::command]
pub async fn full_auto_turn_on(
    app: AppHandle,
    window: WebviewWindow,
) -> Result<FullAutoState, String> {
    if window.label() != MAIN {
        return Err("Full auto is turned on only from dummyPlane's own window".into());
    }
    if full_auto::is_on() {
        return Ok(current());
    }
    let yes = tauri::async_runtime::spawn_blocking(move || confirmed(&window))
        .await
        .unwrap_or(false);
    if yes {
        // The projects dummyPlane knows, as they stand now: a delete under Full auto never holds one.
        let known = app
            .try_state::<Db>()
            .and_then(|db| db.with(|conn| projects::list(conn)).ok())
            .unwrap_or_default();
        full_auto::set_projects(known.into_iter().map(|project| project.path).collect());
        full_auto::set(true);
    }
    Ok(told(&app))
}

/// What the app sees of its agents: each chat's thread mode as the engine reports it (`chats`, thread -> auto), and the
/// nodes whose whole line of parents runs in auto and that are no Decider, Fleet nor Manager (`lines`), and the folders
/// agents are at work in (`busy`) with those agents (`at_work`). Each list replaces the last. From the main window alone.
#[tauri::command]
pub fn full_auto_scopes(
    window: WebviewWindow,
    chats: HashMap<String, bool>,
    lines: HashMap<String, bool>,
    busy: Vec<String>,
    at_work: Vec<AtWork>,
) -> Result<(), String> {
    if window.label() != MAIN {
        return Err("only dummyPlane's own window says this".into());
    }
    full_auto::set_chats(chats);
    full_auto::set_lines(lines);
    full_auto::set_busy(busy);
    full_auto::set_at_work(at_work);
    Ok(())
}

#[tauri::command]
pub fn full_auto_turn_off(app: AppHandle) -> FullAutoState {
    full_auto::set(false);
    told(&app)
}

/// The native question, Cancel by default. Anything but OK is a no.
#[cfg(windows)]
fn confirmed(window: &WebviewWindow) -> bool {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        IDOK, MB_DEFBUTTON2, MB_ICONWARNING, MB_OKCANCEL, MB_SETFOREGROUND, MessageBoxW,
    };
    let wide = |text: &str| text.encode_utf16().chain(Some(0)).collect::<Vec<u16>>();
    let (title, text) = (wide(TITLE), wide(QUESTION));
    let owner = window
        .hwnd()
        .map_or(std::ptr::null_mut(), |hwnd| hwnd.0 as _);
    // SAFETY: both texts end with a 0 and outlive the call; a null owner is allowed.
    let answer = unsafe {
        MessageBoxW(
            owner,
            text.as_ptr(),
            title.as_ptr(),
            MB_OKCANCEL | MB_ICONWARNING | MB_DEFBUTTON2 | MB_SETFOREGROUND,
        )
    };
    answer == IDOK
}

#[cfg(not(windows))]
fn confirmed(window: &WebviewWindow) -> bool {
    use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
    window
        .dialog()
        .message(QUESTION)
        .title(TITLE)
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancelCustom(
            "Turn on Full auto".into(),
            "Cancel".into(),
        ))
        .blocking_show()
}
