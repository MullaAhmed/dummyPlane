//! dummyPlane in the background: with the setting on, closing the window hides it, and the agents, the missions and the
//! paired browsers go on. The same page goes on behind it, told that nobody sees it: it draws nothing, and holds less
//! memory. A mark by the clock opens it again or quits. Off, the default, closing ends the app as before.
//!
//! The setting, its mark and the start at sign-in (`sign_in`) are the person's, at this PC: no browser sets them, and no
//! agent has a tool for them.
//!
//! Rust alone says what a close does (`KeepRunning::close`). The page asks it (`keep_running_close`) for its own part, what
//! to save and to ask; a page that is not there yet, or that failed, keeps nobody from closing.

#[cfg(all(windows, feature = "bridge-check"))]
pub mod check;
pub mod sign_in;

use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering::SeqCst};
use std::time::Duration;

use serde::Serialize;
use serde_json::json;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, Runtime, WebviewWindow, Window, WindowEvent};

use crate::db::{Db, settings};
use crate::sync::lock;

const MAIN: &str = "main";
const MARK: &str = "keep-running";
/// Given by the start-up entry: this start shows no window.
pub const FLAG: &str = "--background";
/// How long the page has to answer a Quit before the app ends without it: hidden, nobody sees that it hangs.
const PAGE_ANSWERS: Duration = Duration::from_secs(10);

/// What WebView2 is started with: wry's own arguments, and a hidden page's timers left as they are, as upstream's desktop app has its
/// window (`backgroundThrottling: false`). Without them they ran once a minute from 90 s after the window was hidden,
/// and the missions, the loops and the alerts run on them (`check`). The main window and the widget share one WebView2,
/// which refuses a second one with other arguments: both take these.
pub const BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,IntensiveWakeUpThrottling --disable-background-timer-throttling --disable-renderer-backgrounding";

/// The settings, in the app's own table.
const ON: &str = "window.keepRunning";
/// The person was told, once, that closing leaves it running.
const TOLD: &str = "window.keepRunningTold";
/// The next start shows the window whatever it is started with: an update starts the app again with this start's arguments.
const SHOW_NEXT: &str = "window.showNext";

/// What a close does.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Close {
    /// Ends the app, with the page's questions first.
    Quit,
    /// The first time: the page says in words that it goes on, and the window stays until they are read.
    Tell,
    Hidden,
}

/// Who can open dummyPlane in a browser now, as the mark by the clock says it: hidden, nothing else does.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Reached {
    /// By other devices too, not this PC's browsers alone.
    pub from_away: bool,
    /// The paired browsers with a page open.
    pub connected: usize,
}

impl Reached {
    fn words(self) -> String {
        let who = if self.from_away {
            "Paired browsers can reach this PC"
        } else {
            "Browsers on this PC can open it"
        };
        match self.connected {
            0 => format!("{who}, none connected"),
            count => format!("{who}, {count} connected"),
        }
    }
}

/// What the mark says when the pointer is on it: Windows shows 127 characters at most.
fn tooltip(name: &str, reached: Option<Reached>) -> String {
    match reached {
        Some(reached) => format!("{name}\n{}", reached.words()),
        None => name.into(),
    }
}

#[derive(Default)]
pub struct KeepRunning {
    /// None: web access is off.
    reached: Mutex<Option<Reached>>,
    on: AtomicBool,
    told: AtomicBool,
    /// The page is there, and shows what it is asked to.
    page: AtomicBool,
    /// The window is hidden.
    away: AtomicBool,
    /// The person chose to quit: the close that follows ends the app.
    quitting: AtomicBool,
    /// The page answered that close.
    heard: AtomicBool,
}

impl KeepRunning {
    fn close(&self) -> Close {
        if !self.on.load(SeqCst) || self.quitting.load(SeqCst) {
            Close::Quit
        } else if self.page.load(SeqCst) && !self.told.load(SeqCst) {
            Close::Tell
        } else {
            Close::Hidden
        }
    }
}

/// Whether this start shows no window: asked by its arguments, the setting on, and no update just before.
fn starts_hidden(args: &[String], on: bool, show_next: bool) -> bool {
    on && !show_next && args.iter().skip(1).any(|arg| arg == FLAG)
}

fn is_on(db: &Db, key: &str) -> bool {
    match db.with(|conn| settings::get(conn, key)) {
        Ok(value) => value == Some(json!(true)),
        Err(error) => {
            log::warn!("{key} could not be read: {error}");
            false
        }
    }
}

fn save(db: &Db, key: &str, on: bool) -> Result<(), String> {
    db.with(|conn| settings::set(conn, key, &json!(on)))
        .map(|_| ())
        .map_err(|error| error.to_string())
}

/// Once the database is open: takes the setting up, puts the mark by the clock, and shows the window, unless this start is
/// one without. A mark Windows refuses turns the setting off for this run: a hidden window would have no way back.
pub fn start<R: Runtime>(app: &AppHandle<R>, db: &Db) {
    let keep = app.state::<KeepRunning>();
    let show_next = is_on(db, SHOW_NEXT);
    if show_next && let Err(error) = save(db, SHOW_NEXT, false) {
        log::warn!("the next start may show the window: {error}");
    }
    keep.told.store(is_on(db, TOLD), SeqCst);
    if is_on(db, ON) {
        match put_mark(app) {
            Ok(()) => keep.on.store(true, SeqCst),
            Err(error) => {
                log::error!("no mark by the clock: closing the window quits. {error}");
            }
        }
    }
    let args: Vec<String> = std::env::args().collect();
    if starts_hidden(&args, keep.on.load(SeqCst), show_next) {
        log::info!("started in the background");
        hide(app);
    } else if let Some(main) = app.get_webview_window(MAIN)
        && let Err(error) = main.show().and_then(|()| main.set_focus())
    {
        log::error!("the window was not shown: {error}");
    }
}

/// Before an update installs: the person at this window finds one again after it, however this start was made.
pub fn show_after_update(db: &Db) {
    if let Err(error) = save(db, SHOW_NEXT, true) {
        log::warn!("the window may start hidden after the update: {error}");
    }
}

/// The main window's close.
pub fn on_window_event<R: Runtime>(window: &Window<R>, event: &WindowEvent) {
    if window.label() != MAIN {
        return;
    }
    if let WindowEvent::CloseRequested { api, .. } = event {
        let next = window.state::<KeepRunning>().close();
        if next != Close::Quit {
            api.prevent_close();
        }
        if next == Close::Hidden {
            hide(window.app_handle());
        }
    }
}

/// Hides the window and tells its page: only then does it stop drawing (a window that is minimized, or only hidden, went on
/// drawing 57 times a second). What it holds is asked back of WebView2 apart, once it draws nothing.
fn hide<R: Runtime>(app: &AppHandle<R>) {
    let Some(main) = app.get_webview_window(MAIN) else {
        return;
    };
    if let Err(error) = main.hide().and_then(|()| main.as_ref().hide()) {
        log::warn!("the window was not hidden whole: {error}");
    }
    use_less_memory(&main, true);
    app.state::<KeepRunning>().away.store(true, SeqCst);
}

/// Asks WebView2 to keep in memory only what the page uses, or no longer. Its scripts go on either way.
#[cfg(windows)]
fn use_less_memory<R: Runtime>(main: &WebviewWindow<R>, less: bool) {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
        ICoreWebView2_19,
    };
    use windows::core::Interface;
    let level = if less {
        COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW
    } else {
        COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL
    };
    let asked = main.with_webview(move |webview| {
        // SAFETY: on the window's own thread, as `with_webview` runs it, with a webview that is there.
        let done = unsafe {
            (webview.controller().CoreWebView2())
                .and_then(|webview| webview.cast::<ICoreWebView2_19>())
                .and_then(|webview| webview.SetMemoryUsageTargetLevel(level))
        };
        if let Err(error) = done {
            log::warn!("the page's memory level was not set: {error}");
        }
    });
    if let Err(error) = asked {
        log::warn!("the page's memory level was not asked: {error}");
    }
}

#[cfg(not(windows))]
fn use_less_memory<R: Runtime>(_main: &WebviewWindow<R>, _less: bool) {}

/// Brings the window back, in front, from wherever it is.
pub fn show<R: Runtime>(app: &AppHandle<R>) {
    app.state::<KeepRunning>().quitting.store(false, SeqCst);
    bring(app);
    if let Some(main) = app.get_webview_window(MAIN)
        && let Err(error) = main.set_focus()
    {
        log::warn!("the window did not come to the front: {error}");
    }
}

fn bring<R: Runtime>(app: &AppHandle<R>) {
    app.state::<KeepRunning>().away.store(false, SeqCst);
    let Some(main) = app.get_webview_window(MAIN) else {
        return;
    };
    use_less_memory(&main, false);
    // The page first: it draws before its window is seen. Each on its own, as one that fails must not keep the rest back.
    for (what, done) in [
        ("page", main.as_ref().show()),
        ("window", main.show()),
        ("size", main.unminimize()),
    ] {
        if let Err(error) = done {
            log::warn!("the window did not come back ({what}): {error}");
        }
    }
}

/// A second start of the app: the window comes back, but for a start at sign-in, which finds the app already open.
pub fn second_start<R: Runtime>(app: &AppHandle<R>, args: &[String]) {
    if args.iter().skip(1).any(|arg| arg == FLAG) {
        log::info!("started at sign-in while it runs: left as it is");
        return;
    }
    log::info!("second launch: back to the running window");
    show(app);
}

/// Quits as a close with the setting off does, the page's questions about unsaved work included. A page that does not
/// answer is not waited for.
fn quit<R: Runtime>(app: &AppHandle<R>) {
    let keep = app.state::<KeepRunning>();
    let main = app.get_webview_window(MAIN);
    let (Some(main), true) = (main, keep.page.load(SeqCst)) else {
        return app.exit(0);
    };
    keep.heard.store(false, SeqCst);
    keep.quitting.store(true, SeqCst);
    if let Err(error) = main.close() {
        log::warn!("the window was not asked to close: {error}");
    }
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(PAGE_ANSWERS);
        let keep = app.state::<KeepRunning>();
        if keep.quitting.load(SeqCst) && !keep.heard.load(SeqCst) {
            log::warn!("the page did not answer Quit: ended without it");
            app.exit(0);
        }
    });
}

fn name<R: Runtime>(app: &AppHandle<R>) -> String {
    app.config()
        .product_name
        .clone()
        .unwrap_or_else(|| "dummyPlane".into())
}

fn menu<R: Runtime>(app: &AppHandle<R>, reached: Option<Reached>) -> tauri::Result<Menu<R>> {
    let open = MenuItem::with_id(
        app,
        "open",
        format!("Open {}", name(app)),
        true,
        None::<&str>,
    )?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let Some(reached) = reached else {
        return Menu::with_items(app, &[&open, &quit]);
    };
    // Words, not a press: where it is turned off is in the window.
    let says = MenuItem::with_id(app, "reached", reached.words(), false, None::<&str>)?;
    let line = PredefinedMenuItem::separator(app)?;
    Menu::with_items(app, &[&says, &line, &open, &quit])
}

/// Who can open dummyPlane in a browser now; none once web access is off. Said by the mark when it is another than before.
pub fn reached<R: Runtime>(app: &AppHandle<R>, now: Option<Reached>) {
    let keep = app.state::<KeepRunning>();
    let before = std::mem::replace(&mut *lock(&keep.reached), now);
    let Some(mark) = app.tray_by_id(MARK).filter(|_| before != now) else {
        return;
    };
    let said = mark
        .set_tooltip(Some(tooltip(&name(app), now)))
        .and_then(|()| mark.set_menu(Some(menu(app, now)?)));
    if let Err(error) = said {
        log::warn!("the mark by the clock does not say who can reach this PC: {error}");
    }
}

/// The mark by the clock: a click opens the window, its menu opens it or quits. Put back by itself when Explorer restarts.
fn put_mark<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    if app.tray_by_id(MARK).is_some() {
        return Ok(());
    }
    let reached = *lock(&app.state::<KeepRunning>().reached);
    let mut mark = TrayIconBuilder::with_id(MARK)
        .tooltip(tooltip(&name(app), reached))
        .menu(&menu(app, reached)?)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open" => show(app),
            "quit" => quit(app),
            _ => {}
        })
        .on_tray_icon_event(|mark, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show(mark.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        mark = mark.icon(icon.clone());
    }
    mark.build(app).map(|_| ())
}

/// What Settings shows.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct State {
    on: bool,
    sign_in: sign_in::SignIn,
}

fn state<R: Runtime>(app: &AppHandle<R>) -> State {
    State {
        on: app.state::<KeepRunning>().on.load(SeqCst),
        sign_in: sign_in::state(&sign_in::registry(), &name(app), &sign_in::this_exe()),
    }
}

/// Asked by the page as it starts too: from then on it is there to say and to ask.
#[tauri::command]
pub fn keep_running_state(app: AppHandle) -> State {
    app.state::<KeepRunning>().page.store(true, SeqCst);
    state(&app)
}

/// The setting. Off takes the start at sign-in back as well: a start without a window needs the mark.
#[tauri::command]
pub fn keep_running_set(app: AppHandle, on: bool) -> Result<State, String> {
    let (keep, db) = (app.state::<KeepRunning>(), app.state::<Db>());
    if on {
        put_mark(&app).map_err(|error| error.to_string())?;
        if let Err(error) = save(&db, ON, true) {
            app.remove_tray_by_id(MARK);
            return Err(error);
        }
    } else {
        sign_in::take_back(&sign_in::registry(), &name(&app), &sign_in::this_exe())?;
        save(&db, ON, false)?;
        app.remove_tray_by_id(MARK);
    }
    keep.on.store(on, SeqCst);
    Ok(state(&app))
}

/// The start at sign-in: the person's press alone writes or removes it.
#[tauri::command]
pub fn sign_in_set(app: AppHandle, on: bool) -> Result<State, String> {
    let (entries, name, exe) = (sign_in::registry(), name(&app), sign_in::this_exe());
    if on {
        if !app.state::<KeepRunning>().on.load(SeqCst) {
            return Err("dummyPlane does not keep running when its window is closed".into());
        }
        sign_in::put(&entries, &name, &exe)?;
    } else {
        sign_in::take_back(&entries, &name, &exe)?;
    }
    Ok(state(&app))
}

/// What the close under way does, for the page's part of it.
#[tauri::command]
pub fn keep_running_close(app: AppHandle) -> Close {
    let keep = app.state::<KeepRunning>();
    keep.heard.store(true, SeqCst);
    keep.close()
}

/// The person read that it goes on, and closes the window: not said again.
#[tauri::command]
pub fn keep_running_hide(app: AppHandle) -> Result<(), String> {
    let keep = app.state::<KeepRunning>();
    if !keep.on.load(SeqCst) {
        return Err("dummyPlane does not keep running when its window is closed".into());
    }
    if let Err(error) = save(&app.state::<Db>(), TOLD, true) {
        log::warn!("it will be said again that dummyPlane goes on: {error}");
    }
    keep.told.store(true, SeqCst);
    hide(&app);
    Ok(())
}

/// Something is asked in the window. `only_if_away`: a window that is there, behind another or minimized, is left so.
#[tauri::command]
pub fn keep_running_show(app: AppHandle, only_if_away: bool) {
    if !only_if_away || app.state::<KeepRunning>().away.load(SeqCst) {
        show(&app);
    }
}

#[tauri::command]
pub fn keep_running_quit(app: AppHandle) {
    quit(&app);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn keep(on: bool, page: bool, told: bool) -> KeepRunning {
        let keep = KeepRunning::default();
        keep.on.store(on, SeqCst);
        keep.page.store(page, SeqCst);
        keep.told.store(told, SeqCst);
        keep
    }

    #[test]
    fn a_close_ends_the_app_unless_the_person_turned_it_on() {
        assert_eq!(KeepRunning::default().close(), Close::Quit);
        assert_eq!(keep(false, true, true).close(), Close::Quit);
        assert_eq!(keep(true, true, true).close(), Close::Hidden);
    }

    #[test]
    fn the_mark_says_who_can_reach_this_pc_and_how_many_are_connected() {
        let reached = |from_away, connected| {
            Some(Reached {
                from_away,
                connected,
            })
        };
        assert_eq!(tooltip("dummyPlane", None), "dummyPlane");
        assert_eq!(
            tooltip("dummyPlane", reached(true, 2)),
            "dummyPlane\nPaired browsers can reach this PC, 2 connected"
        );
        assert_eq!(
            tooltip("dummyPlane", reached(false, 0)),
            "dummyPlane\nBrowsers on this PC can open it, none connected"
        );
        assert!(tooltip("dummyPlane", reached(true, 9999)).len() < 128);
    }

    #[test]
    fn it_is_said_in_words_the_first_time_by_a_page_that_is_there_to_say_it() {
        assert_eq!(keep(true, true, false).close(), Close::Tell);
        assert_eq!(keep(true, false, false).close(), Close::Hidden);
    }

    #[test]
    fn quit_ends_it_with_the_setting_on_too() {
        for told in [true, false] {
            let keep = keep(true, true, told);
            keep.quitting.store(true, SeqCst);
            assert_eq!(keep.close(), Close::Quit);
        }
    }

    #[test]
    fn it_starts_without_a_window_only_when_asked_to_and_with_a_way_back() {
        let args = |list: &[&str]| list.iter().map(|arg| arg.to_string()).collect::<Vec<_>>();
        let asked = args(&["dummyPlane.exe", FLAG]);
        assert!(starts_hidden(&asked, true, false));
        assert!(!starts_hidden(&asked, false, false), "the setting is off");
        assert!(!starts_hidden(&asked, true, true), "just updated");
        assert!(!starts_hidden(&args(&["dummyPlane.exe"]), true, false));
        assert!(!starts_hidden(&args(&[FLAG]), true, false), "its own name");
        assert!(!starts_hidden(
            &args(&["dummyPlane.exe", "dummyplane://open?url=--background"]),
            true,
            false
        ));
    }

    #[test]
    fn the_settings_are_kept_and_an_unread_one_is_off() {
        let dir = tempfile::tempdir().unwrap();
        let db = Db::open(&dir.path().join("a.db")).unwrap();
        assert!(!is_on(&db, ON));
        save(&db, ON, true).unwrap();
        assert!(is_on(&db, ON));
        db.with(|conn| settings::set(conn, ON, &json!("yes")))
            .unwrap();
        assert!(!is_on(&db, ON));
        show_after_update(&db);
        assert!(is_on(&db, SHOW_NEXT));
    }

    /// wry replaces its own arguments by the ones given: what it turned off must stay off.
    #[test]
    fn the_browser_keeps_what_wry_turns_off() {
        for kept in [
            "msWebOOUI",
            "msPdfOOUI",
            "msSmartScreenProtection",
            "IntensiveWakeUpThrottling",
        ] {
            assert!(BROWSER_ARGS.contains(kept), "{kept}");
        }
        assert_eq!(BROWSER_ARGS.matches("--disable-features").count(), 1);
    }
}
