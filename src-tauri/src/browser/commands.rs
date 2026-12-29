//! What the interface and the agents' tools call (`src/ipc/nativeBrowser.ts` is the contract): all `browser_native_*`.
//! Windows only; elsewhere every one answers that the built-in browser is not there.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Manager, State, ipc::Response};

use crate::{
    db::{Db, settings},
    error::{AppError, AppResult},
};

/// Where the setting lives (the settings table, a JSON boolean).
const SETTING_KEY: &str = "builtinBrowser";

/// The setting as it stands: on unless the person turned it off, and only on Windows.
fn read_setting(db: &Db) -> bool {
    let stored = db
        .with(|conn| settings::get(conn, SETTING_KEY))
        .ok()
        .flatten()
        .and_then(|value| value.as_bool());
    stored.unwrap_or(true) && cfg!(windows)
}

/// The setting, for the guard's `native_on` at startup.
pub fn setting_now(app: &AppHandle) -> bool {
    app.try_state::<Db>().is_some_and(|db| read_setting(&db))
}

#[cfg(not(windows))]
fn not_here() -> AppError {
    AppError::ToolsUnavailable("The built-in browser is for Windows".to_string())
}

#[cfg(windows)]
fn failed(message: impl ToString) -> AppError {
    AppError::Io(std::io::Error::other(message.to_string()))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Availability {
    available: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    reason: Option<String>,
}

fn unavailable(reason: &str) -> Availability {
    Availability {
        available: false,
        reason: Some(reason.to_string()),
    }
}

/// Is the built-in browser there: Windows, the WebView2 runtime, and the setting on.
#[tauri::command]
pub async fn browser_native_available(db: State<'_, Db>) -> AppResult<Availability> {
    #[cfg(not(windows))]
    {
        let _ = &db;
        Ok(unavailable("The built-in browser is for Windows"))
    }
    #[cfg(windows)]
    {
        if !read_setting(&db) {
            return Ok(unavailable("The built-in browser is off in Settings"));
        }
        let mut version = windows::core::PWSTR::null();
        let runtime = unsafe {
            webview2_com::Microsoft::Web::WebView2::Win32::GetAvailableCoreWebView2BrowserVersionString(windows::core::PCWSTR::null(), &mut version)
        };
        if runtime.is_err() || version.is_null() {
            return Ok(unavailable("The WebView2 runtime is missing"));
        }
        webview2_com::take_pwstr(version);
        Ok(Availability {
            available: true,
            reason: None,
        })
    }
}

/// What the browser's guard did since the app started: counts only, never an address.
#[tauri::command]
pub async fn browser_native_counters() -> AppResult<Value> {
    #[cfg(windows)]
    {
        let c = super::proxy::counters();
        Ok(
            serde_json::json!({ "allowed": c.allowed, "refused": c.refused, "tunnelsOpen": c.tunnels_open, "failures": c.failures }),
        )
    }
    #[cfg(not(windows))]
    Ok(Value::Null)
}

#[tauri::command]
pub async fn browser_native_setting(db: State<'_, Db>) -> AppResult<bool> {
    Ok(read_setting(&db))
}

/// Turns the built-in browser on or off. Off closes every tab of it.
#[tauri::command]
pub async fn browser_native_set_setting(
    app: AppHandle,
    db: State<'_, Db>,
    on: bool,
) -> AppResult<()> {
    db.with(|conn| settings::set(conn, SETTING_KEY, &Value::Bool(on)).map(|_| ()))?;
    super::set_native_on(on && cfg!(windows));
    #[cfg(windows)]
    if !on {
        super::host::on_ui_sync(&app, || {
            super::host::close_all();
            Ok(())
        })
        .await
        .map_err(failed)?;
    }
    let _ = &app;
    Ok(())
}

/// What the commands need to know of the main window, once: its handle and where its webview stands in it.
#[cfg(windows)]
async fn prepare(app: &AppHandle) -> AppResult<()> {
    use std::{sync::mpsc, time::Duration};
    if super::host::has_context() {
        return Ok(());
    }
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| failed("there is no main window"))?;
    let hwnd = window.hwnd().map_err(failed)?.0 as isize;
    let (tx, rx) = mpsc::channel();
    window
        .with_webview(move |webview| {
            let mut bounds = windows::Win32::Foundation::RECT::default();
            let known = unsafe { webview.controller().Bounds(&mut bounds) }.is_ok();
            let _ = tx.send(if known {
                (bounds.left, bounds.top)
            } else {
                (0, 0)
            });
        })
        .map_err(failed)?;
    let offset =
        tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(Duration::from_secs(10)))
            .await
            .map_err(failed)?
            .map_err(|_| failed("the main window did not answer"))?;
    super::host::context(app, hwnd, offset);
    Ok(())
}

#[cfg(windows)]
fn on(db: &Db) -> AppResult<()> {
    if read_setting(db) {
        Ok(())
    } else {
        Err(AppError::ToolsUnavailable(
            "The built-in browser is off in Settings".to_string(),
        ))
    }
}

/// A new tab for a chat, in its project's profile; blank without a url. `shown`: the url is the one another tab stands at,
/// which a page or an agent may have chosen, not one the person typed or was offered.
#[tauri::command]
#[allow(unused_variables, clippy::too_many_arguments)]
pub async fn browser_native_open(
    app: AppHandle,
    db: State<'_, Db>,
    thread_id: String,
    project_folder: String,
    url: Option<String>,
    opened_by_agent: Option<bool>,
    call: Option<String>,
    shown: Option<bool>,
) -> AppResult<Value> {
    #[cfg(not(windows))]
    {
        let _ = call;
        Err(not_here())
    }
    #[cfg(windows)]
    {
        on(&db)?;
        prepare(&app).await?;
        let by_agent = opened_by_agent.unwrap_or(false);
        // An agent's open goes on only with its own hook's ticket, which says the profile: never the person's by default.
        let agents = if by_agent {
            super::spend_open(
                &thread_id,
                call.as_deref(),
                crate::agents::full_auto::is_on().then(crate::agents::full_auto::epoch),
            )
            .map_err(|why| AppError::InvalidInput(why.into()))?
        } else {
            false
        };
        super::host::on_ui(&app, move |reply| {
            super::host::open(
                thread_id,
                project_folder,
                url,
                by_agent,
                agents,
                shown.unwrap_or(false),
                reply,
            )
        })
        .await
        .map_err(failed)
    }
}

#[tauri::command]
#[allow(unused_variables)]
pub async fn browser_native_tabs(app: AppHandle, thread_id: String) -> AppResult<Vec<Value>> {
    #[cfg(not(windows))]
    {
        Ok(Vec::new())
    }
    #[cfg(windows)]
    {
        super::host::on_ui_sync(&app, move || Ok(super::host::tabs(&thread_id)))
            .await
            .map_err(failed)
    }
}

/// A chat's tabs as its agent's `browser_tabs` lists them: under Full auto, only the agents' profile's, and of the
/// person's no more than how many there are (`browser::agent_list`).
#[tauri::command]
#[allow(unused_variables)]
pub async fn browser_native_agent_tabs(app: AppHandle, thread_id: String) -> AppResult<Value> {
    #[cfg(not(windows))]
    {
        Ok(super::agent_list(Vec::new(), false))
    }
    #[cfg(windows)]
    {
        let tabs = super::host::on_ui_sync(&app, move || Ok(super::host::tabs(&thread_id)))
            .await
            .map_err(failed)?;
        Ok(super::agent_list(tabs, crate::agents::full_auto::is_on()))
    }
}

#[tauri::command]
#[allow(unused_variables)]
pub async fn browser_native_close(app: AppHandle, tab_id: String) -> AppResult<()> {
    #[cfg(not(windows))]
    {
        Err(not_here())
    }
    #[cfg(windows)]
    {
        super::host::on_ui_sync(&app, move || super::host::close(&tab_id))
            .await
            .map_err(failed)
    }
}

/// All of a chat's tabs, when the chat goes.
#[tauri::command]
#[allow(unused_variables)]
pub async fn browser_native_close_chat(app: AppHandle, thread_id: String) -> AppResult<()> {
    #[cfg(not(windows))]
    {
        Ok(())
    }
    #[cfg(windows)]
    {
        super::host::on_ui_sync(&app, move || {
            super::host::close_chat(&thread_id);
            Ok(())
        })
        .await
        .map_err(failed)
    }
}

#[tauri::command]
#[allow(unused_variables)]
pub async fn browser_native_navigate(
    app: AppHandle,
    tab_id: String,
    url: String,
    by_agent: Option<bool>,
    call: Option<String>,
) -> AppResult<()> {
    #[cfg(not(windows))]
    {
        let _ = call;
        Err(not_here())
    }
    #[cfg(windows)]
    {
        let by_agent = by_agent.unwrap_or(false);
        if by_agent {
            super::spend_move(
                &tab_id,
                call.as_deref(),
                crate::agents::full_auto::is_on().then(crate::agents::full_auto::epoch),
            )
            .map_err(|why| AppError::InvalidInput(why.into()))?;
        }
        super::host::on_ui_sync(&app, move || super::host::navigate(&tab_id, &url, by_agent))
            .await
            .map_err(failed)
    }
}

/// `action`: back, forward, reload or stop.
#[tauri::command]
#[allow(unused_variables)]
pub async fn browser_native_history(
    app: AppHandle,
    tab_id: String,
    action: String,
    by_agent: Option<bool>,
    call: Option<String>,
) -> AppResult<()> {
    #[cfg(not(windows))]
    {
        let _ = call;
        Err(not_here())
    }
    #[cfg(windows)]
    {
        let by_agent = by_agent.unwrap_or(false);
        if by_agent {
            super::spend_move(
                &tab_id,
                call.as_deref(),
                crate::agents::full_auto::is_on().then(crate::agents::full_auto::epoch),
            )
            .map_err(|why| AppError::InvalidInput(why.into()))?;
        }
        super::host::on_ui_sync(&app, move || {
            super::host::history(&tab_id, &action, by_agent)
        })
        .await
        .map_err(failed)
    }
}

/// A rectangle in device pixels of the main webview, as the page gives it (whole numbers: it snaps first).
#[derive(Deserialize, Clone, Copy)]
pub struct DeviceRect {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
}

#[cfg(feature = "browser-check")]
impl DeviceRect {
    pub fn new(x: f64, y: f64, w: f64, h: f64) -> Self {
        Self { x, y, w, h }
    }
}

/// Where the view is and how: `rect` is needed for live. `radius` (optional, device pixels) rounds a live view's bottom
/// corners; without it they have the app's usual corner at the screen's scale.
#[tauri::command]
#[allow(unused_variables)]
pub async fn browser_native_place(
    app: AppHandle,
    tab_id: String,
    mode: String,
    rect: Option<DeviceRect>,
    radius: Option<i32>,
) -> AppResult<()> {
    #[cfg(not(windows))]
    {
        Err(not_here())
    }
    #[cfg(windows)]
    {
        let mode = super::host::Mode::parse(&mode)
            .ok_or_else(|| AppError::InvalidInput(format!("no view mode {mode}")))?;
        let rect = rect.map(|r| super::rules::Rect {
            x: r.x.round() as i32,
            y: r.y.round() as i32,
            w: r.w.round() as i32,
            h: r.h.round() as i32,
        });
        super::host::on_ui_sync(&app, move || {
            super::host::place(&tab_id, mode, rect, radius)
        })
        .await
        .map_err(failed)
    }
}

/// Gives the page the keyboard (after a click into a live view).
#[tauri::command]
#[allow(unused_variables)]
pub async fn browser_native_focus(app: AppHandle, tab_id: String) -> AppResult<()> {
    #[cfg(not(windows))]
    {
        Err(not_here())
    }
    #[cfg(windows)]
    {
        super::host::on_ui_sync(&app, move || super::host::focus(&tab_id))
            .await
            .map_err(failed)
    }
}

/// The view's pixels as raw bytes: width (u32 LE), height (u32 LE), then BGRA rows, top first.
#[tauri::command]
#[allow(unused_variables)]
pub async fn browser_native_picture(app: AppHandle, tab_id: String) -> AppResult<Response> {
    #[cfg(not(windows))]
    {
        Err(not_here())
    }
    #[cfg(windows)]
    {
        let bytes = super::host::on_ui_sync(&app, move || super::host::picture(&tab_id))
            .await
            .map_err(failed)?;
        Ok(Response::new(bytes))
    }
}

/// The person's button: waits for the element they click in the tab's page, and answers it (`pick::pick`), or
/// `{ "cancelled": true }`. Theirs alone: no agent's tool calls it.
#[tauri::command]
#[allow(unused_variables)]
pub async fn browser_native_pick(app: AppHandle, tab_id: String) -> AppResult<Value> {
    #[cfg(not(windows))]
    {
        Err(not_here())
    }
    #[cfg(windows)]
    {
        super::pick::pick(&app, tab_id).await.map_err(failed)
    }
}

/// The person changed their mind, or the page is no longer in front of them.
#[tauri::command]
#[allow(unused_variables)]
pub async fn browser_native_pick_cancel(app: AppHandle, tab_id: String) -> AppResult<()> {
    #[cfg(not(windows))]
    {
        Err(not_here())
    }
    #[cfg(windows)]
    {
        super::host::on_ui_sync(&app, move || {
            super::host::stop_pick(&tab_id);
            Ok(())
        })
        .await
        .map_err(failed)
    }
}

/// Answers a page's alert, confirm or prompt.
#[tauri::command]
#[allow(unused_variables)]
pub async fn browser_native_dialog(
    app: AppHandle,
    tab_id: String,
    dialog_id: String,
    accept: bool,
    text: Option<String>,
) -> AppResult<()> {
    #[cfg(not(windows))]
    {
        Err(not_here())
    }
    #[cfg(windows)]
    {
        super::host::on_ui_sync(&app, move || {
            super::host::answer_dialog(&tab_id, &dialog_id, accept, text)
        })
        .await
        .map_err(failed)
    }
}

/// Before an agent's act or move in a tab: its passkey lock is checked, or put in place in a person's tab
/// (`host::lock_now`). An error: the act does not run (and a locked tab whose lock is gone is closed).
#[tauri::command]
#[allow(unused_variables)]
pub async fn browser_native_lock(app: AppHandle, tab_id: String) -> AppResult<()> {
    #[cfg(not(windows))]
    {
        Err(not_here())
    }
    #[cfg(windows)]
    {
        super::host::on_ui(&app, move |reply| super::host::lock_now(&tab_id, reply))
            .await
            .map_err(failed)
    }
}

/// The page's sign-in requests waiting for the person in a tab (no answer is in them).
#[tauri::command]
#[allow(unused_variables)]
pub async fn browser_native_auth_pending(app: AppHandle, tab_id: String) -> AppResult<Vec<Value>> {
    #[cfg(not(windows))]
    {
        Err(not_here())
    }
    #[cfg(windows)]
    {
        super::host::on_ui_sync(&app, move || Ok(super::host::auth_pending(&tab_id)))
            .await
            .map_err(failed)
    }
}

/// The person's answer to a page's sign-in request: `accept` with a user name and password, for this request alone, or
/// cancel. Nothing of it is kept or logged, here or in the host.
#[tauri::command]
#[allow(unused_variables)]
pub async fn browser_native_answer_auth(
    app: AppHandle,
    tab_id: String,
    auth_id: String,
    accept: bool,
    username: Option<String>,
    password: Option<String>,
) -> AppResult<()> {
    #[cfg(not(windows))]
    {
        Err(not_here())
    }
    #[cfg(windows)]
    {
        let credentials =
            accept.then(|| (username.unwrap_or_default(), password.unwrap_or_default()));
        super::host::on_ui_sync(&app, move || {
            super::host::answer_auth(&tab_id, &auth_id, credentials)
        })
        .await
        .map_err(failed)
    }
}

/// Answers a download's question: yes writes it to the Downloads folder, no cancels it.
#[tauri::command]
#[allow(unused_variables)]
pub async fn browser_native_download(
    app: AppHandle,
    tab_id: String,
    download_id: String,
    allow: bool,
) -> AppResult<()> {
    #[cfg(not(windows))]
    {
        Err(not_here())
    }
    #[cfg(windows)]
    {
        super::host::on_ui_sync(&app, move || {
            super::host::answer_download(&tab_id, &download_id, allow)
        })
        .await
        .map_err(failed)
    }
}

/// One Chrome DevTools Protocol call on a tab, for the agents' tools after their guard said yes.
#[tauri::command]
#[allow(unused_variables)]
pub async fn browser_native_cdp(
    app: AppHandle,
    tab_id: String,
    method: String,
    params: Option<Value>,
    session: Option<String>,
    ticket: Option<String>,
) -> AppResult<Value> {
    #[cfg(not(windows))]
    {
        Err(not_here())
    }
    #[cfg(windows)]
    {
        tied(&tab_id, &method, ticket.as_deref())?;
        let params = params
            .unwrap_or_else(|| Value::Object(Default::default()))
            .to_string();
        super::host::on_ui(&app, move |reply| {
            super::cdp::call(&tab_id, method, params, session, reply)
        })
        .await
        .map_err(failed)
    }
}

/// The CDP methods that only set a tab up: they read and do nothing on its page.
pub(super) const SETUP: [&str; 7] = [
    "Target.setAutoAttach",
    "Page.enable",
    "Page.setInterceptFileChooserDialog",
    "Runtime.enable",
    "Runtime.runIfWaitingForDebugger",
    "Emulation.setDeviceMetricsOverride",
    "Emulation.clearDeviceMetricsOverride",
];

/// A call that reads or acts on a tab's page is tied to its own call's ticket (`browser::spend_ticket`): refused with no
/// ticket, a ticket of another tab, or a tab now on another origin than the one judged. A method with no domain and
/// name is refused.
pub(crate) fn tied(tab_id: &str, method: &str, ticket: Option<&str>) -> AppResult<()> {
    if !well_formed(method) {
        return Err(failed("no such CDP method"));
    }
    if SETUP.contains(&method) {
        return Ok(());
    }
    let now = super::tab_state(tab_id).and_then(|state| super::origin_of(&state.url));
    match (ticket.and_then(super::spent), now) {
        (Some(spent), Some(now)) if spent.tab == tab_id && spent.origin == now => Ok(()),
        _ => Err(failed(CHANGED)),
    }
}

/// `Domain.name`, letters and digits.
fn well_formed(method: &str) -> bool {
    method.split_once('.').is_some_and(|(domain, name)| {
        !domain.is_empty()
            && !name.is_empty()
            && method.chars().filter(|c| *c == '.').count() == 1
            && method
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '.')
    })
}

/// Why `tied` refuses.
pub const CHANGED: &str = "dummyPlane did not run this: the page is not the one its guard judged (it moved to another site, or was never judged). Call the tool again.";

/// The tool spends its call's ticket (`browser::spend_ticket`): the ticket's id, for its CDP calls, and the origin the
/// guard judged the call on, which the tool checks in the page in the same step as it acts. Null with no ticket.
#[tauri::command]
pub fn browser_native_ticket(tab_id: String, tool: String, call: Option<String>) -> Option<Value> {
    super::spend_ticket(&tab_id, &tool, call.as_deref())
        .map(|(ticket, origin)| serde_json::json!({ "ticket": ticket, "origin": origin }))
}

/// Whether a frame at `url` in the tab may be read or acted on by the tab's chat (`browser_guard::frame_allowed`).
#[tauri::command]
pub fn browser_native_frame_allowed(tab_id: String, url: String) -> bool {
    super::tab_state(&tab_id).is_some_and(|state| {
        crate::agents::browser_guard::frame_allowed(&state.thread_id, &state.profile, &url)
    })
}

/// The tab's CDP events of these methods, from now on, on the event "browser-native-cdp".
#[tauri::command]
#[allow(unused_variables)]
pub async fn browser_native_cdp_subscribe(
    app: AppHandle,
    tab_id: String,
    methods: Vec<String>,
) -> AppResult<()> {
    #[cfg(not(windows))]
    {
        Err(not_here())
    }
    #[cfg(windows)]
    {
        super::host::on_ui_sync(&app, move || super::cdp::subscribe(&tab_id, methods))
            .await
            .map_err(failed)
    }
}
