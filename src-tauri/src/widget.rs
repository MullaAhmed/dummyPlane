//! The corner widget: a small window in a corner of the screen while the main
//! window is minimized. It lists the agents waiting for the user and the unread
//! notifications (src/widget), and a click on one brings the main window back
//! on it.
//!
//! The main window's interface is the source of truth: it hands Rust the
//! widget's snapshot (`widget_snapshot`), Rust keeps the last one and passes it
//! on, so the widget reads it whenever it loads (`widget_state`). A click in the
//! widget (`widget_go`) restores and focuses the main window here, where its
//! webview, throttled while minimized, plays no part, then tells the interface
//! where to go (`widget-go`).
//!
//! Whether the main window is minimized is read from its own events: a resize
//! (Windows reports a minimize as one) and a lost focus, read again a moment
//! later for the systems where the minimize lands after the blur.

use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use serde_json::Value;
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, Runtime, WebviewUrl,
    WebviewWindow, WebviewWindowBuilder, Window, WindowEvent,
};

/// The widget window's label; its capability (capabilities/widget.json) names it.
pub const LABEL: &str = "widget";
const MAIN: &str = "main";
/// What the widget is told when the main window hands it a new snapshot.
pub const SNAPSHOT_EVENT: &str = "widget-snapshot";
/// What the main window is told when a row of the widget is clicked.
pub const GO_EVENT: &str = "widget-go";

/// Its size, in logical pixels, until the widget measures its content (`widget_fit`).
const DEFAULT_SIZE: (f64, f64) = (340.0, 132.0);
/// The sizes `widget_fit` accepts: a collapsed bar to a list of a few rows.
const WIDTH_RANGE: (f64, f64) = (120.0, 420.0);
const HEIGHT_RANGE: (f64, f64) = (36.0, 560.0);
/// Its gap to the edges of the work area, in logical pixels.
const MARGIN: f64 = 16.0;
/// How often the main window's state is read while it is not focused: quickly
/// at first (a minimize lands a moment after the focus goes), then slower.
const SETTLE: Duration = Duration::from_millis(300);
const QUICK_READS: u32 = 6;
const SLOW_READ: Duration = Duration::from_millis(1200);

pub struct WidgetState {
    /// The setting "Corner widget while minimized", told by the interface (on by default).
    enabled: AtomicBool,
    /// Closed with its own button: hidden until the main window is minimized again.
    dismissed: AtomicBool,
    /// A thread reads the main window's state while it is not focused.
    watching: AtomicBool,
    /// The last snapshot the main window handed over.
    snapshot: Mutex<Value>,
    /// The size the widget asked for, in logical pixels.
    size: Mutex<(f64, f64)>,
}

impl Default for WidgetState {
    fn default() -> Self {
        Self {
            enabled: AtomicBool::new(true),
            dismissed: AtomicBool::new(false),
            watching: AtomicBool::new(false),
            snapshot: Mutex::new(Value::Null),
            size: Mutex::new(DEFAULT_SIZE),
        }
    }
}

/// Builds the widget's window, hidden: shown only while the main window is
/// minimized. It never takes the focus (it would take it from the app the user
/// went to), stays on top, has no taskbar button of its own and cannot be
/// closed (Alt+F4 hides it like its close button), and a first click on it
/// already counts, though another app is active.
pub fn build<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<WebviewWindow<R>> {
    WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("widget.html".into()))
        .title("dummyPlane")
        .inner_size(DEFAULT_SIZE.0, DEFAULT_SIZE.1)
        .decorations(false)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .visible(false)
        .focused(false)
        .focusable(false)
        .closable(false)
        .accept_first_mouse(true)
        .shadow(true)
        .build()
}

/// The main window's events: a minimize shows the widget, a restore or the focus back hides it.
pub fn on_window_event<R: Runtime>(window: &Window<R>, event: &WindowEvent) {
    let app = window.app_handle();
    if window.label() == LABEL {
        // Built once and never again: a close only hides it until the next minimize.
        if let WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
            app.state::<WidgetState>()
                .dismissed
                .store(true, Ordering::SeqCst);
            hide(app);
        }
        return;
    }
    if window.label() != MAIN {
        return;
    }
    match event {
        WindowEvent::Focused(true) => {
            // Back in the main window: a later minimize shows the widget again.
            app.state::<WidgetState>()
                .dismissed
                .store(false, Ordering::SeqCst);
            hide(app);
        }
        WindowEvent::Resized(_) => follow_main(app),
        WindowEvent::Focused(false) => {
            follow_main(app);
            watch_while_away(app);
        }
        // dummyPlane closes with its main window: a hidden widget left open
        // would keep the process, and its agents, running with no window.
        WindowEvent::Destroyed => {
            if let Some(widget) = app.get_webview_window(LABEL)
                && let Err(error) = widget.destroy()
            {
                log::warn!("corner widget not closed with the main window: {error}");
            }
        }
        _ => {}
    }
}

/// Whether the main window is there and not focused.
fn main_away<R: Runtime>(app: &AppHandle<R>) -> bool {
    app.get_webview_window(MAIN)
        .is_some_and(|main| !main.is_focused().unwrap_or(true))
}

/// Reads the main window's state again and again while it is not focused, on
/// the main thread, where window events are handled too, so a read and what
/// follows it never straddle a restore. On macOS a minimize sends no event of
/// its own and lands after the focus is lost, a long animation later. One
/// reader at a time; it stops once the main window has the focus again, or is gone.
fn watch_while_away<R: Runtime>(app: &AppHandle<R>) {
    if app
        .state::<WidgetState>()
        .watching
        .swap(true, Ordering::SeqCst)
    {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        loop {
            let mut round = 0;
            while main_away(&app) {
                std::thread::sleep(if round < QUICK_READS {
                    SETTLE
                } else {
                    SLOW_READ
                });
                round += 1;
                let handle = app.clone();
                if app
                    .run_on_main_thread(move || follow_main(&handle))
                    .is_err()
                {
                    break;
                }
            }
            let state = app.state::<WidgetState>();
            state.watching.store(false, Ordering::SeqCst);
            // The focus may have left again between the last read and now: its
            // event found this reader still running, so this reader goes on.
            if !main_away(&app) || state.watching.swap(true, Ordering::SeqCst) {
                break;
            }
        }
    });
}

/// Shown while the main window is minimized, the setting on and the widget not closed; hidden otherwise.
fn follow_main<R: Runtime>(app: &AppHandle<R>) {
    let Some(main) = app.get_webview_window(MAIN) else {
        return;
    };
    let state = app.state::<WidgetState>();
    match main.is_minimized() {
        Ok(true) => {
            if state.enabled.load(Ordering::SeqCst) && !state.dismissed.load(Ordering::SeqCst) {
                show(app);
            }
        }
        Ok(false) => {
            state.dismissed.store(false, Ordering::SeqCst);
            hide(app);
        }
        Err(error) => log::warn!("corner widget: the main window's state is unknown: {error}"),
    }
}

fn show<R: Runtime>(app: &AppHandle<R>) {
    let Some(widget) = app.get_webview_window(LABEL) else {
        return;
    };
    if widget.is_visible().unwrap_or(false) {
        return;
    }
    place(app, &widget);
    if let Err(error) = show_quietly(&widget) {
        log::warn!("corner widget not shown: {error}");
    }
}

fn hide<R: Runtime>(app: &AppHandle<R>) {
    let Some(widget) = app.get_webview_window(LABEL) else {
        return;
    };
    if widget.is_visible().unwrap_or(true)
        && let Err(error) = hide_quietly(&widget)
    {
        log::warn!("corner widget not hidden: {error}");
    }
}

/// Shows the widget without activating it. On Windows tao's own `show` runs
/// `ShowWindow(SW_SHOW)`, which activates even a window that cannot take the
/// focus: `SW_SHOWNA` shows it as it is. Elsewhere `show` leaves a window that
/// cannot become key where it is.
#[cfg(windows)]
fn show_quietly<R: Runtime>(widget: &WebviewWindow<R>) -> tauri::Result<()> {
    use windows_sys::Win32::UI::WindowsAndMessaging::{SW_SHOWNA, ShowWindow};
    let hwnd = widget.hwnd()?;
    // SAFETY: the handle is the widget's own window, alive while it is looked up by its label.
    unsafe { ShowWindow(hwnd.0, SW_SHOWNA) };
    Ok(())
}

#[cfg(not(windows))]
fn show_quietly<R: Runtime>(widget: &WebviewWindow<R>) -> tauri::Result<()> {
    widget.show()
}

/// Hides the widget the way it was shown: after a native show, tao's own
/// `hide` would do nothing, its flags still saying the window is hidden.
#[cfg(windows)]
fn hide_quietly<R: Runtime>(widget: &WebviewWindow<R>) -> tauri::Result<()> {
    use windows_sys::Win32::UI::WindowsAndMessaging::{SW_HIDE, ShowWindow};
    let hwnd = widget.hwnd()?;
    // SAFETY: as in `show_quietly`.
    unsafe { ShowWindow(hwnd.0, SW_HIDE) };
    Ok(())
}

#[cfg(not(windows))]
fn hide_quietly<R: Runtime>(widget: &WebviewWindow<R>) -> tauri::Result<()> {
    widget.hide()
}

/// A rectangle in physical pixels: its top-left corner and its size.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Area {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

/// The top-left corner of a window of `size` in the bottom-right corner of
/// `area`, `margin` from its edges; never left of nor above the area.
pub fn corner(area: Area, size: (u32, u32), margin: u32) -> (i32, i32) {
    let right = i64::from(area.x) + i64::from(area.width);
    let bottom = i64::from(area.y) + i64::from(area.height);
    let x = (right - i64::from(size.0) - i64::from(margin)).max(i64::from(area.x));
    let y = (bottom - i64::from(size.1) - i64::from(margin)).max(i64::from(area.y));
    (
        i32::try_from(x).unwrap_or(area.x),
        i32::try_from(y).unwrap_or(area.y),
    )
}

/// A size the widget asked for, kept within what a corner holds.
pub fn bounded(width: f64, height: f64) -> (f64, f64) {
    let clamp = |value: f64, (low, high): (f64, f64)| {
        if value.is_finite() {
            value.clamp(low, high)
        } else {
            low
        }
    };
    (clamp(width, WIDTH_RANGE), clamp(height, HEIGHT_RANGE))
}

/// Sizes and moves the widget into the bottom-right corner of the work area
/// (the screen less its taskbar or dock) of the monitor the main window is on.
fn place<R: Runtime>(app: &AppHandle<R>, widget: &WebviewWindow<R>) {
    let monitor = app
        .get_webview_window(MAIN)
        .and_then(|main| main.current_monitor().ok().flatten())
        .or_else(|| app.primary_monitor().ok().flatten());
    let Some(monitor) = monitor else {
        return;
    };
    let scale = monitor.scale_factor();
    let (width, height) = *app
        .state::<WidgetState>()
        .size
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let physical = |logical: f64| (logical * scale).round() as u32;
    let size = (physical(width), physical(height));
    let work = monitor.work_area();
    let area = Area {
        x: work.position.x,
        y: work.position.y,
        width: work.size.width,
        height: work.size.height,
    };
    let (x, y) = corner(area, size, physical(MARGIN));
    // Moved onto the monitor first, then sized: a move to a monitor of another
    // scale rescales the window, and would undo a size set before it.
    let position = PhysicalPosition::new(x, y);
    let placed = widget
        .set_position(position)
        .and_then(|()| widget.set_size(PhysicalSize::new(size.0, size.1)))
        .and_then(|()| widget.set_position(position));
    if let Err(error) = placed {
        log::warn!("corner widget not placed: {error}");
    }
}

/// The main window hands over what the widget shows; the widget is told at once.
#[tauri::command]
pub fn widget_snapshot(app: AppHandle, snapshot: Value) {
    *app.state::<WidgetState>()
        .snapshot
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner()) = snapshot.clone();
    if let Err(error) = app.emit_to(LABEL, SNAPSHOT_EVENT, snapshot) {
        log::warn!("corner widget not told: {error}");
    }
}

/// What the widget shows, read when it loads: the last snapshot, or null before the first.
#[tauri::command]
pub fn widget_state(app: AppHandle) -> Value {
    app.state::<WidgetState>()
        .snapshot
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .clone()
}

/// The setting, from the interface: off hides the widget at once.
#[tauri::command]
pub fn widget_set_enabled(app: AppHandle, enabled: bool) {
    app.state::<WidgetState>()
        .enabled
        .store(enabled, Ordering::SeqCst);
    if enabled {
        follow_main(&app);
    } else {
        hide(&app);
    }
}

/// A click in the widget: the main window comes back, focused, and is told
/// where to go (`target`, from the widget's row); with no target it only comes back.
#[tauri::command]
pub fn widget_go(app: AppHandle, target: Option<Value>) {
    let Some(main) = app.get_webview_window(MAIN) else {
        return;
    };
    if let Err(error) = main
        .unminimize()
        .and_then(|()| main.show())
        .and_then(|()| main.set_focus())
    {
        log::warn!("the main window did not come back from the corner widget: {error}");
    }
    // After the main window has the focus: nothing else is handed it meanwhile.
    hide(&app);
    if let Some(target) = target
        && let Err(error) = app.emit_to(MAIN, GO_EVENT, target)
    {
        log::warn!("the main window was not told where to go: {error}");
    }
}

/// The widget's close button: hidden until the main window is minimized again.
#[tauri::command]
pub fn widget_dismiss(app: AppHandle) {
    app.state::<WidgetState>()
        .dismissed
        .store(true, Ordering::SeqCst);
    hide(&app);
}

/// The widget's measured content, in logical pixels: the window takes that
/// size, still in its corner.
#[tauri::command]
pub fn widget_fit(app: AppHandle, width: f64, height: f64) {
    *app.state::<WidgetState>()
        .size
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner()) = bounded(width, height);
    if let Some(widget) = app.get_webview_window(LABEL) {
        place(&app, &widget);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SCREEN: Area = Area {
        x: 0,
        y: 0,
        width: 1920,
        height: 1040,
    };

    #[test]
    fn the_widget_sits_in_the_bottom_right_corner_of_the_work_area_at_its_margin() {
        assert_eq!(
            corner(SCREEN, (340, 132), 16),
            (1920 - 340 - 16, 1040 - 132 - 16)
        );
    }

    #[test]
    fn on_a_second_monitor_it_keeps_to_that_monitor() {
        let left = Area {
            x: -2560,
            y: 200,
            width: 2560,
            height: 1400,
        };
        assert_eq!(
            corner(left, (680, 264), 32),
            (-680 - 32, 200 + 1400 - 264 - 32)
        );
    }

    #[test]
    fn a_widget_larger_than_the_area_stays_inside_its_top_left_corner() {
        let small = Area {
            x: 100,
            y: 50,
            width: 200,
            height: 100,
        };
        assert_eq!(corner(small, (340, 132), 16), (100, 50));
    }

    #[test]
    fn the_size_it_asks_for_is_kept_within_a_corner() {
        assert_eq!(bounded(340.0, 132.0), (340.0, 132.0));
        assert_eq!(bounded(10.0, 5000.0), (WIDTH_RANGE.0, HEIGHT_RANGE.1));
        assert_eq!(
            bounded(f64::NAN, f64::INFINITY),
            (WIDTH_RANGE.0, HEIGHT_RANGE.0)
        );
    }

    #[test]
    fn the_capability_of_the_widget_names_its_window_and_lets_it_hear_events() {
        let capability: serde_json::Value =
            serde_json::from_str(include_str!("../capabilities/widget.json")).unwrap();
        assert_eq!(capability["windows"], serde_json::json!([LABEL]));
        let permissions = capability["permissions"].as_array().unwrap();
        assert!(permissions.iter().any(|p| p == "core:event:default"));
    }
}
