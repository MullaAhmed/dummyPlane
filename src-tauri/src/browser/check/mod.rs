//! The built-in browser's check (feature `browser-check`, Windows; a dev tool, never in a release).
//!
//! One window of its own (label "main", off screen, never focused) with a host page that plays the canvas, and a control
//! port on 127.0.0.1 (token in `<root>/run/ctl.json`) that speaks the trial's commands (`D:/temp/round-3/native-browser`)
//! on top of the REAL modules: the `browser_native_*` commands, the host's views, the guard proxy and the CDP bridge.
//! Nothing of the trial's program is used. The trial's scripts, adapted, drive it from node.

mod capture;
mod invisible;

use std::{
    collections::HashMap,
    net::{IpAddr, Ipv4Addr},
    path::PathBuf,
    sync::{Arc, Mutex, OnceLock},
    time::Instant,
};

use base64::Engine as _;
use serde_json::{Value, json};
use tauri::{AppHandle, Listener, Manager, WebviewUrl, WebviewWindowBuilder};

use super::{AppPort, commands, host, set_app_port};
use crate::db::Db;

/// A name the check answers in place of DNS: its address, and whether it is on this PC.
type Resolver = Arc<dyn Fn(&str) -> Option<(IpAddr, bool)> + Send + Sync>;

static APP: OnceLock<AppHandle> = OnceLock::new();
static ROOT: OnceLock<String> = OnceLock::new();
static LOG: Mutex<Vec<Value>> = Mutex::new(Vec::new());
/// Every event as the host emitted it ("browser-native" and "browser-native-cdp"), for a client of the real contract.
static RAW: Mutex<Vec<Value>> = Mutex::new(Vec::new());

fn raw_event(channel: &str, payload: &Value) {
    RAW.lock()
        .unwrap_or_else(|e| e.into_inner())
        .push(json!({ "ch": channel, "payload": payload }));
}
static START: OnceLock<Instant> = OnceLock::new();

/// The trial's ids ("a", "b") and the host's tab ids, both ways, and the dialogs and downloads waiting for an answer.
#[derive(Default)]
struct Names {
    tab_of: HashMap<String, String>,
    id_of: HashMap<String, String>,
    dialog_tab: HashMap<String, String>,
    download_tab: HashMap<String, String>,
    /// The last rectangle a view was placed live at (device pixels), for `show`.
    rect: HashMap<String, (i32, i32, i32, i32)>,
    popups: u32,
}
static NAMES: Mutex<Option<Names>> = Mutex::new(None);

fn names<R>(f: impl FnOnce(&mut Names) -> R) -> R {
    let mut guard = NAMES.lock().unwrap_or_else(|e| e.into_inner());
    f(guard.get_or_insert_with(Names::default))
}

/// 100 ns ticks since the start (the trial counted these from the performance counter; the frames' own times are
/// `SystemRelativeTime`, so `record` reports its start in the counter's own ticks).
pub fn qpc100() -> i64 {
    use windows::Win32::System::Performance::{QueryPerformanceCounter, QueryPerformanceFrequency};
    let (mut count, mut frequency) = (0i64, 0i64);
    unsafe {
        let _ = QueryPerformanceCounter(&mut count);
        let _ = QueryPerformanceFrequency(&mut frequency);
    }
    ((count as i128) * 10_000_000 / (frequency as i128)) as i64
}

fn log(kind: &str, v: Value) {
    LOG.lock()
        .unwrap_or_else(|e| e.into_inner())
        .push(json!({ "t": qpc100(), "k": kind, "v": v }));
}

/// The control of the frames' checks: whether a locked tab's frames wait for the host, as in the app. Off (the command
/// `holdframes`), they get the same steps and run at once, so that what the wait costs can be told apart. It is in this
/// program only: the app has no such switch.
static HOLD_FRAMES: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(true);
pub(super) const AUTO_ATTACH_FREE: &str =
    r#"{"autoAttach":true,"waitForDebuggerOnStart":false,"flatten":true}"#;

pub(super) fn frames_held() -> bool {
    HOLD_FRAMES.load(std::sync::atomic::Ordering::Relaxed)
}

/// The steps of an attached target, its own frames held or not as the control says.
pub(super) fn frame_steps(
    steps: Vec<(&'static str, &'static str)>,
) -> Vec<(&'static str, &'static str)> {
    if frames_held() {
        return steps;
    }
    steps
        .into_iter()
        .map(|(method, params)| match method {
            "Target.setAutoAttach" => (method, AUTO_ATTACH_FREE),
            _ => (method, params),
        })
        .collect()
}

/// A load of a tab's own page begins: whether its request goes with the host's token (never which one), and what the
/// browser says it is.
pub(super) fn note_navigation(uri: &str, redirected: bool, kind: i32, token: bool) {
    log(
        "navigation",
        json!({ "uri": uri, "redirected": redirected, "kind": kind, "token": token }),
    );
}

/// A document's request leaves: whether it still had a token of another's, and whether it got its own.
pub(super) fn note_request(uri: &str, stale: bool, token: bool) {
    log(
        "request",
        json!({ "uri": uri, "stale": stale, "token": token }),
    );
}

/// The view tells the app of a key, and whether it is down on the keyboard.
pub(super) fn note_key(key: u32, pressed: bool) {
    log("key", json!({ "key": key, "pressed": pressed }));
}

/// What the next tabs of the check are locked with (the command `locks`), for the controls: `personal`, nothing, as a
/// person's tab in the app (no page of the check asks for a passkey, so none reaches Windows); `script`, the agents' script
/// left out ("none") or read from a file, to compare two of them.
#[derive(Default)]
struct Locks {
    personal: bool,
    script: Option<Option<&'static str>>,
}
static LOCKS: Mutex<Locks> = Mutex::new(Locks {
    personal: false,
    script: None,
});

pub(super) fn lock_scripts(scripts: Vec<&'static str>) -> Vec<&'static str> {
    let locks = LOCKS.lock().unwrap_or_else(|e| e.into_inner());
    if locks.personal {
        return Vec::new();
    }
    scripts
        .into_iter()
        .filter_map(|script| match locks.script {
            Some(other) if script == super::rules::AGENT_LOCKS => other,
            _ => Some(script),
        })
        .collect()
}

/// A step of a frame's lock whose answer is lost (the command `loseanswer`), to see what the host does then.
static LOST: Mutex<Option<String>> = Mutex::new(None);

pub(super) fn loses_answer(method: &str) -> bool {
    LOST.lock().unwrap_or_else(|e| e.into_inner()).as_deref() == Some(method)
}

/// A frame was attached, a step of its lock is sent (its method), or all of them went ("done").
pub(super) fn note_frame_step(session: &str, step: &str) {
    log("frame-step", json!({ "session": session, "step": step }));
}

fn root() -> &'static str {
    ROOT.get()
        .map(String::as_str)
        .unwrap_or("D:/temp/round-3/native-browser/real")
}

fn app() -> &'static AppHandle {
    APP.get().expect("the check's app")
}

fn err(e: impl ToString) -> Value {
    json!({ "error": e.to_string() })
}

fn block<F: std::future::Future>(f: F) -> F::Output {
    tauri::async_runtime::block_on(f)
}

/// The guard's decisions and the host's warnings, one line each on stderr (`check.log`).
struct Stderr;
impl log::Log for Stderr {
    fn enabled(&self, m: &log::Metadata) -> bool {
        m.target().contains("browser")
    }
    fn log(&self, r: &log::Record) {
        if self.enabled(r.metadata()) {
            eprintln!("[{}] {}", r.level(), r.args());
        }
    }
    fn flush(&self) {}
}

pub fn main() {
    let _ = log::set_logger(&Stderr).map(|()| log::set_max_level(log::LevelFilter::Debug));
    let args: Vec<String> = std::env::args().collect();
    // The rig's own look at the person's desktop (read only; this run makes no window and starts nothing).
    if args.get(1).map(String::as_str) == Some("--list-person-desktop") {
        // Process names only: never a title of the person's windows.
        let listed = invisible::person_desktop_windows().map(|all| {
            all.into_iter()
                .map(|(pid, visible)| json!({ "pid": pid, "visible": visible, "name": invisible::process_name(pid) }))
                .collect::<Vec<_>>()
        });
        println!("{}", json!(listed.unwrap_or_default()));
        std::process::exit(0);
    }
    let num = |i: usize, default: f64| args.get(i).and_then(|a| a.parse().ok()).unwrap_or(default);
    let (x, y, w, h) = (num(1, 3000.0), num(2, 100.0), num(3, 1200.0), num(4, 900.0));
    let root = args
        .get(5)
        .cloned()
        .unwrap_or_else(|| "D:/temp/round-3/native-browser/real".to_string());
    let _ = ROOT.set(root.clone());
    let _ = START.set(Instant::now());
    let _ = std::fs::create_dir_all(format!("{root}/run"));
    // Invisible by construction (`invisible`): no error box, its log file, its starter, a time limit, one job with its
    // browser, and a desktop of its own (started plainly, it is the launcher of the check on that desktop).
    invisible::no_error_boxes();
    invisible::to_log_file(&root);
    let parent = match invisible::parent_pid(std::env::var("DP_CHECK_PARENT").ok().as_deref()) {
        Ok(parent) => parent,
        Err(err) => {
            eprintln!("[invisible] not started: {err}");
            std::process::exit(2);
        }
    };
    let limit = invisible::limit_secs(std::env::var("DP_CHECK_LIMIT_SECS").ok().as_deref());
    if let Err(err) = invisible::join_job()
        .and_then(|()| invisible::end_with(parent, std::time::Duration::from_secs(limit)))
    {
        eprintln!("[invisible] not started: {err}");
        std::process::exit(2);
    }
    if !invisible::on_own_desktop(invisible::desktop_name().as_deref()) {
        if std::env::var_os(invisible::CHILD).is_some() {
            eprintln!("[invisible] not started: not on a desktop of its own");
            std::process::exit(2);
        }
        invisible::launch();
    }
    let watched_root = root.clone();

    // The check's own names, in place of DNS (the proxy resolves them itself, as it does any name): rebind.test is
    // a name that rebinds to this PC; public.test stands for a public site, served by the check's page server.
    // flip.test answers as a public site until the file `<root>/run/flip` exists, then as this PC (a name that is
    // rebound after its page loaded); lan.evil.test answers this PC from the same site as evil.test (a redirect that
    // stays same-site, M8-1); `intranet` is a one-label name for the sign-in check (H), answered with this PC's address
    // but judged public, as an office name the person's browser would meet; any other `.test` name is a public site
    // served by the check's page server. No other name
    // is answered, and the proxy then asks no name server (`proxy::start`): nothing of the check leaves the PC.
    let flip = format!("{root}/run/flip");
    let resolver: Resolver = Arc::new(move |host| match host {
        "rebind.test" | "lan.evil.test" => Some((IpAddr::V4(Ipv4Addr::LOCALHOST), true)),
        "flip.test" => Some((
            IpAddr::V4(Ipv4Addr::LOCALHOST),
            std::path::Path::new(&flip).exists(),
        )),
        "intranet" => Some((IpAddr::V4(Ipv4Addr::LOCALHOST), false)),
        name if name.ends_with(".test") => Some((IpAddr::V4(Ipv4Addr::LOCALHOST), false)),
        _ => None,
    });
    let _ = super::proxy::CHECK_RESOLVER.set(resolver);
    // The stand-in that plays one of the app's own servers (the check's 4632): the guard must never let a page reach it.
    set_app_port(AppPort::Engine, 4632);

    let db =
        Db::open(&PathBuf::from(format!("{root}/run/check.db"))).expect("the check's database");
    tauri::Builder::default()
        .manage(db)
        .invoke_handler(tauri::generate_handler![nat, report])
        .setup(move |app| {
            let _ = APP.set(app.handle().clone());
            super::init(app.handle());
            let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("browser-check")
                .inner_size(w, h)
                .position(x, y)
                .decorations(false)
                .visible(false)
                .focused(false)
                .skip_taskbar(true)
                .additional_browser_args("--mute-audio --disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,CalculateNativeWinOcclusion")
                .build()?;
            // Hidden, a tool window never activated; if it is visible all the same, the check does not go on.
            let hwnd = window.hwnd().map(|h| windows::Win32::Foundation::HWND(h.0 as *mut _));
            if !hwnd.map(invisible::hide).unwrap_or(false) {
                eprintln!("[invisible] the window is not hidden: the check ends");
                std::process::exit(3);
            }
            invisible::watch(watched_root.clone());
            app.listen_any("browser-native", |event| {
                if let Ok(payload) = serde_json::from_str::<Value>(event.payload()) {
                    raw_event("browser-native", &payload);
                    on_browser_event(&payload);
                }
            });
            app.listen_any("browser-native-cdp", |event| {
                if let Ok(payload) = serde_json::from_str::<Value>(event.payload()) {
                    raw_event("browser-native-cdp", &payload);
                    let id = names(|n| n.id_of.get(payload["tabId"].as_str().unwrap_or("")).cloned()).unwrap_or_default();
                    log("cdp-event", json!({ "id": id, "event": payload["method"], "session": payload["session"], "params": payload["params"] }));
                }
            });
            std::thread::spawn(serve);
            Ok(())
        })
        .run(tauri::generate_context!("browser-check/tauri.conf.json"))
        .expect("tauri");
}

#[tauri::command]
async fn nat(cmd: Value) -> Value {
    tauri::async_runtime::spawn_blocking(move || dispatch(cmd))
        .await
        .unwrap_or_else(|_| err("join"))
}

#[tauri::command]
fn report(v: Value) {
    log("host", v);
}

fn serve() {
    let server = tiny_http::Server::http("127.0.0.1:0").expect("control port");
    let port = server.server_addr().to_ip().map(|a| a.port()).unwrap_or(0);
    let token = format!("{:x}{:x}", qpc100(), std::process::id());
    std::fs::write(
        format!("{}/run/ctl.json", root()),
        json!({ "port": port, "token": token, "pid": std::process::id() }).to_string(),
    )
    .expect("ctl.json");
    for mut request in server.incoming_requests() {
        let token = token.clone();
        std::thread::spawn(move || {
            let ok = request
                .headers()
                .iter()
                .any(|h| h.field.equiv("x-token") && h.value.as_str() == token);
            if !ok {
                let _ =
                    request.respond(tiny_http::Response::from_string("no").with_status_code(403));
                return;
            }
            let mut body = String::new();
            let _ = std::io::Read::read_to_string(request.as_reader(), &mut body);
            let command: Value = serde_json::from_str(&body).unwrap_or_else(|_| json!({}));
            let answer = dispatch(command);
            let _ = request.respond(tiny_http::Response::from_string(answer.to_string()));
        });
    }
}

// ---------------------------------------------------------------------------------------------------------------------
// What the host tells

fn on_browser_event(e: &Value) {
    let tab_id = e["tabId"].as_str().unwrap_or("");
    match e["kind"].as_str().unwrap_or("") {
        "tab" => {
            let tab = &e["tab"];
            let tab_id = tab["tabId"].as_str().unwrap_or("").to_string();
            let known = names(|n| n.id_of.get(&tab_id).cloned());
            let id = match known {
                Some(id) => id,
                // A tab the check did not open and no window opened it: a client of the raw contract made it.
                None if tab["openerTabId"].is_null() => return,
                None => {
                    // A window a page opened.
                    let id = names(|n| {
                        n.popups += 1;
                        let opener = tab["openerTabId"]
                            .as_str()
                            .and_then(|o| n.id_of.get(o).cloned())
                            .unwrap_or_else(|| tab_id.clone());
                        let id = format!("{opener}-popup{}", n.popups);
                        n.id_of.insert(tab_id.clone(), id.clone());
                        n.tab_of.insert(id.clone(), tab_id.clone());
                        id
                    });
                    log(
                        "new-window-opened",
                        json!({ "id": id, "tabId": tab_id, "opener": tab["openerTabId"] }),
                    );
                    id
                }
            };
            if !tab["loading"].as_bool().unwrap_or(true)
                && !tab["url"].as_str().unwrap_or("").is_empty()
            {
                log(
                    "nav",
                    json!({ "id": id, "url": tab["url"], "ok": true, "mode": tab["mode"] }),
                );
            }
        }
        "dialog" => {
            let d = &e["dialog"];
            let key = d["dialogId"].as_str().unwrap_or("").to_string();
            let id = names(|n| {
                n.dialog_tab.insert(key.clone(), tab_id.to_string());
                n.id_of.get(tab_id).cloned()
            });
            log(
                "dialog",
                json!({ "id": id, "key": key, "kind": d["kind"], "message": d["message"] }),
            );
        }
        "download" => {
            let d = &e["download"];
            let key = d["downloadId"].as_str().unwrap_or("").to_string();
            let id = names(|n| {
                n.download_tab.insert(key.clone(), tab_id.to_string());
                n.id_of.get(tab_id).cloned()
            });
            match d["state"].as_str().unwrap_or("") {
                "asked" => log(
                    "download-asked",
                    json!({ "id": id, "key": key, "url": d["url"] }),
                ),
                "completed" => log(
                    "download-state",
                    json!({ "id": id, "key": key, "state": 2, "path": d["path"] }),
                ),
                other => log(
                    "download-other",
                    json!({ "id": id, "key": key, "state": other, "path": d["path"] }),
                ),
            }
        }
        "focus" => {
            let id = names(|n| n.id_of.get(tab_id).cloned());
            log(
                if e["focused"].as_bool().unwrap_or(false) {
                    "got-focus"
                } else {
                    "lost-focus"
                },
                json!({ "id": id }),
            );
        }
        "shortcut" => log("shortcut", e.clone()),
        "closed" => log("closed", e.clone()),
        other => log(other, e.clone()),
    }
}

// ---------------------------------------------------------------------------------------------------------------------
// The trial's commands, on the real modules

fn tab_of(id: &str) -> Result<String, Value> {
    names(|n| n.tab_of.get(id).cloned()).ok_or_else(|| err(format!("no view {id}")))
}

fn dialog_tab(key: &str) -> Option<String> {
    names(|n| n.dialog_tab.get(key).cloned())
}

fn place_live(id: &str, rect: (i32, i32, i32, i32), radius: i32) -> Value {
    let tab = match tab_of(id) {
        Ok(tab) => tab,
        Err(e) => return e,
    };
    names(|n| n.rect.insert(id.to_string(), rect));
    let (x, y, w, h) = rect;
    log(
        "place",
        json!({ "id": id, "x": x, "y": y, "w": w, "h": h, "show": true }),
    );
    let result = block(commands::browser_native_place(
        app().clone(),
        tab,
        "live".into(),
        Some(commands::DeviceRect::new(
            x as f64, y as f64, w as f64, h as f64,
        )),
        Some(radius),
    ));
    match result {
        Ok(()) => json!({ "ok": true }),
        Err(e) => err(e),
    }
}

fn set_mode(id: &str, mode: &str) -> Value {
    let tab = match tab_of(id) {
        Ok(tab) => tab,
        Err(e) => return e,
    };
    log("mode", json!({ "id": id, "mode": mode }));
    match block(commands::browser_native_place(
        app().clone(),
        tab,
        mode.into(),
        None,
        None,
    )) {
        Ok(()) => json!({ "ok": true }),
        Err(e) => err(e),
    }
}

pub fn dispatch(c: Value) -> Value {
    let m = c["m"].as_str().unwrap_or("").to_string();
    let id = c["id"].as_str().unwrap_or("a").to_string();
    let app = app().clone();
    match m.as_str() {
        "ping" => json!({ "ok": true, "t": qpc100() }),
        "log" => {
            let since = c["since"].as_u64().unwrap_or(0) as usize;
            let l = LOG.lock().unwrap_or_else(|e| e.into_inner());
            json!({ "n": l.len(), "items": l[since.min(l.len())..].to_vec() })
        }
        // A script in a page for the check's own eyes, as the host runs one: no agent's call, so it is not refused in a tab
        // agents get nothing of.
        "peek" => {
            let tab = match tab_of(&id) {
                Ok(tab) => tab,
                Err(e) => return e,
            };
            let js = c["js"].as_str().unwrap_or("").to_string();
            match block(host::on_ui(&app, move |reply| host::peek(&tab, &js, reply))) {
                Ok(v) => json!({ "ok": true, "result": v }),
                Err(e) => err(e),
            }
        }
        "holdframes" => {
            HOLD_FRAMES.store(
                c["on"].as_bool().unwrap_or(true),
                std::sync::atomic::Ordering::Relaxed,
            );
            json!({ "ok": true, "held": frames_held() })
        }
        "locks" => {
            let script = match c["script"].as_str() {
                None => None,
                Some("none") => Some(None),
                Some(path) => match std::fs::read_to_string(path) {
                    Ok(text) => Some(Some(&*text.leak())),
                    Err(e) => return err(e),
                },
            };
            *LOCKS.lock().unwrap_or_else(|e| e.into_inner()) = Locks {
                personal: c["personal"].as_bool().unwrap_or(false),
                script,
            };
            json!({ "ok": true })
        }
        "loseanswer" => {
            *LOST.lock().unwrap_or_else(|e| e.into_inner()) =
                c["method"].as_str().map(String::from);
            json!({ "ok": true })
        }
        "mark" => {
            log("mark", c["v"].clone());
            json!({ "ok": true })
        }
        // The environment is the host's own, made at the first view: nothing to make here.
        "env" | "dropenv" => json!({ "ok": true }),
        "appports" => {
            if let Some(port) = c["engine"].as_u64() {
                set_app_port(AppPort::Engine, port as u16);
            }
            json!({ "ok": true })
        }
        "open" => {
            let profile = c["profile"].as_str().unwrap_or("default");
            let url = c["url"].as_str().unwrap_or("about:blank").to_string();
            let folder = format!("{}/projects/{profile}", root());
            let by_agent = c["agent"].as_bool().unwrap_or(false);
            // The host's own `open`, with the project's profile or its agents' (`"agents": true`): the check stands in for
            // the guard, which decides that under Full auto.
            let agents = c["agents"].as_bool().unwrap_or(false);
            let shown = c["shown"].as_bool().unwrap_or(false);
            if let Err(e) = ensure_context(&app) {
                return err(e);
            }
            match block(host::on_ui(&app, move |reply| {
                host::open(
                    "check".into(),
                    folder,
                    Some(url),
                    by_agent,
                    agents,
                    shown,
                    reply,
                )
            })) {
                Ok(tab) => {
                    let tab_id = tab["tabId"].as_str().unwrap_or("").to_string();
                    names(|n| {
                        n.tab_of.insert(id.clone(), tab_id.clone());
                        n.id_of.insert(tab_id.clone(), id.clone());
                    });
                    json!({ "ok": true, "tabId": tab_id, "tab": tab })
                }
                Err(e) => err(e),
            }
        }
        "navigate" => {
            let url = c["url"].as_str().unwrap_or("about:blank").to_string();
            let tab = match tab_of(&id) {
                Ok(tab) => tab,
                Err(e) => return e,
            };
            let by_agent = c["byAgent"].as_bool().unwrap_or(false);
            let call = by_agent.then(|| move_ticket(&tab));
            match block(commands::browser_native_navigate(
                app,
                tab,
                url,
                Some(by_agent),
                call,
            )) {
                Ok(()) => json!({ "ok": true }),
                Err(e) => err(e),
            }
        }
        // Live at x, y, w, h (device pixels of the host page) with `show`; hidden otherwise. No corner unless "r".
        "place" => {
            let g = |k: &str| c[k].as_i64().unwrap_or(0) as i32;
            let radius = c["r"].as_i64().unwrap_or(0) as i32;
            if c["show"].as_bool() == Some(false) {
                return set_mode(&id, "hidden");
            }
            place_live(&id, (g("x"), g("y"), g("w"), g("h")), radius)
        }
        "show" => {
            if c["v"].as_bool().unwrap_or(true) {
                match names(|n| n.rect.get(&id).copied()) {
                    Some(rect) => place_live(&id, rect, 0),
                    None => err("never placed"),
                }
            } else {
                set_mode(&id, "hidden")
            }
        }
        "park" => set_mode(&id, "parked"),
        "hide" => set_mode(&id, "hidden"),
        "round" => match names(|n| n.rect.get(&id).copied()) {
            Some(rect) => place_live(&id, rect, c["r"].as_i64().unwrap_or(18) as i32),
            None => err("never placed"),
        },
        "scale" => {
            let scale = c["s"].as_f64().unwrap_or(1.0);
            let tab = match tab_of(&id) {
                Ok(tab) => tab,
                Err(e) => return e,
            };
            // Emulates a screen of another scale: the real host follows the monitor's own.
            let r = block(host::on_ui_sync(&app, move || {
                use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Controller3;
                use windows::core::Interface;
                let h = host::handles(&tab)?;
                let c3: ICoreWebView2Controller3 =
                    h.controller.cast().map_err(|e| e.to_string())?;
                unsafe {
                    c3.SetShouldDetectMonitorScaleChanges(false)
                        .map_err(|e| e.to_string())?;
                    c3.SetRasterizationScale(scale).map_err(|e| e.to_string())
                }
            }));
            match r {
                Ok(()) => json!({ "ok": true }),
                Err(e) => err(e),
            }
        }
        "focus" => {
            let tab = match tab_of(&id) {
                Ok(tab) => tab,
                Err(e) => return e,
            };
            match block(commands::browser_native_focus(app, tab)) {
                Ok(()) => json!({ "ok": true }),
                Err(e) => err(e),
            }
        }
        "history" => {
            let tab = match tab_of(&id) {
                Ok(tab) => tab,
                Err(e) => return e,
            };
            match block(commands::browser_native_history(
                app,
                tab,
                c["action"].as_str().unwrap_or("reload").into(),
                Some(false),
                None,
            )) {
                Ok(()) => json!({ "ok": true }),
                Err(e) => err(e),
            }
        }
        "cdp" => {
            let tab = match tab_of(&id) {
                Ok(tab) => tab,
                Err(e) => return e,
            };
            let method = c["method"].as_str().unwrap_or("").to_string();
            let session = c["session"].as_str().map(String::from);
            let ticket = own_ticket(&tab);
            let t0 = qpc100();
            let r = block(commands::browser_native_cdp(
                app,
                tab,
                method,
                c.get("params").cloned(),
                session,
                ticket,
            ));
            let ms = (qpc100() - t0) as f64 / 10_000.0;
            match r {
                Ok(result) => json!({ "ok": true, "ms": ms, "result": result }),
                Err(e) => json!({ "error": e.to_string(), "ms": ms }),
            }
        }
        "sub" => {
            let tab = match tab_of(&id) {
                Ok(tab) => tab,
                Err(e) => return e,
            };
            let event = c["event"].as_str().unwrap_or("").to_string();
            match block(commands::browser_native_cdp_subscribe(
                app,
                tab,
                vec![event],
            )) {
                Ok(()) => json!({ "ok": true }),
                Err(e) => err(e),
            }
        }
        "dialog" => {
            let key = c["key"].as_str().unwrap_or("").to_string();
            let Some(tab) = dialog_tab(&key) else {
                return err("no dialog");
            };
            let text = c["text"].as_str().map(String::from);
            match block(commands::browser_native_dialog(
                app,
                tab,
                key,
                c["accept"].as_bool().unwrap_or(true),
                text,
            )) {
                Ok(()) => json!({ "ok": true }),
                Err(e) => err(e),
            }
        }
        "download" => {
            let key = c["key"].as_str().unwrap_or("").to_string();
            let Some(tab) = names(|n| n.download_tab.get(&key).cloned()) else {
                return err("no download");
            };
            match block(commands::browser_native_download(
                app,
                tab,
                key,
                c["allow"].as_bool().unwrap_or(true),
            )) {
                Ok(()) => json!({ "ok": true }),
                Err(e) => err(e),
            }
        }
        "close" => {
            let tab = match tab_of(&id) {
                Ok(tab) => tab,
                Err(e) => return e,
            };
            match block(commands::browser_native_close(app, tab.clone())) {
                Ok(()) => {
                    names(|n| {
                        n.tab_of.remove(&id);
                        n.id_of.remove(&tab);
                    });
                    json!({ "ok": true })
                }
                Err(e) => err(e),
            }
        }
        "tabs" => match block(commands::browser_native_tabs(app, "check".into())) {
            Ok(tabs) => json!({ "ok": true, "tabs": tabs }),
            Err(e) => err(e),
        },
        // The picture, as the app asks for it (`PrintWindow`): width, height and BGRA rows; base64, or a file.
        "pw" => {
            let tab = match tab_of(&id) {
                Ok(tab) => tab,
                Err(e) => return e,
            };
            let t0 = qpc100();
            let bytes = match block(host::on_ui_sync(&app, move || host::picture(&tab))) {
                Ok(bytes) => bytes,
                Err(e) => return err(e),
            };
            let ms = (qpc100() - t0) as f64 / 10_000.0;
            let (w, h) = (
                u32::from_le_bytes(bytes[0..4].try_into().unwrap()),
                u32::from_le_bytes(bytes[4..8].try_into().unwrap()),
            );
            match c["path"].as_str() {
                Some(path) => {
                    let _ = std::fs::write(path, &bytes[8..]);
                    json!({ "ok": true, "w": w, "h": h, "ms": ms })
                }
                None => {
                    json!({ "ok": true, "w": w, "h": h, "ms": ms, "bgra": base64::engine::general_purpose::STANDARD.encode(&bytes[8..]) })
                }
            }
        }
        "procinfo" => {
            let tab = match tab_of(&id) {
                Ok(tab) => tab,
                Err(e) => return e,
            };
            let pid = block(host::on_ui_sync(&app, move || {
                let h = host::handles(&tab)?;
                let mut pid = 0u32;
                unsafe { h.webview.BrowserProcessId(&mut pid) }.map_err(|e| e.to_string())?;
                Ok(pid)
            }));
            match pid {
                Ok(pid) => json!({ "browserPid": pid }),
                Err(e) => err(e),
            }
        }
        // The browser's processes, by id and kind (0 browser, 1 page, 2 utility, 3 sandbox helper, 4 GPU).
        "processes" => match block(host::on_ui_sync(&app, host::processes)) {
            Ok(list) => {
                json!({ "ok": true, "result": list.iter().map(|(pid, kind)| json!({ "pid": pid, "kind": kind })).collect::<Vec<_>>() })
            }
            Err(e) => err(e),
        },
        // The tab's virtual authenticators, its own and its frames' (by CDP session), for `WebAuthn.getCredentials`.
        "authenticators" => {
            let tab = match tab_of(&id) {
                Ok(tab) => tab,
                Err(e) => return e,
            };
            match block(host::on_ui_sync(&app, move || {
                Ok::<_, String>(host::authenticators(&tab))
            })) {
                Ok(v) => json!({ "ok": true, "result": v }),
                Err(e) => err(e),
            }
        }
        "hosteval" => {
            let js = c["js"].as_str().unwrap_or("").to_string();
            match app.get_webview_window("main") {
                Some(window) => json!({ "ok": window.eval(js).is_ok() }),
                None => err("no window"),
            }
        }
        "record" => {
            let ms = c["ms"].as_u64().unwrap_or(1000);
            let crop = (
                c["x"].as_i64().unwrap_or(0) as i32,
                c["y"].as_i64().unwrap_or(0) as i32,
                c["w"].as_i64().unwrap_or(0) as i32,
                c["h"].as_i64().unwrap_or(0) as i32,
            );
            let out = c["out"]
                .as_str()
                .unwrap_or("D:/temp/round-3/native-browser/real/run/rec")
                .to_string();
            let Some(hwnd) = app.get_webview_window("main").and_then(|w| w.hwnd().ok()) else {
                return err("no window");
            };
            match capture::record(hwnd, ms, crop, &out) {
                Ok(v) => v,
                Err(e) => err(e),
            }
        }
        "hostinfo" => {
            use windows::Win32::{
                Foundation::RECT,
                UI::{HiDpi::GetDpiForWindow, WindowsAndMessaging::GetClientRect},
            };
            let Some(hwnd) = app.get_webview_window("main").and_then(|w| w.hwnd().ok()) else {
                return err("no window");
            };
            let mut r = RECT::default();
            unsafe {
                let _ = GetClientRect(hwnd, &mut r);
                json!({ "client": [r.right, r.bottom], "dpi": GetDpiForWindow(hwnd), "hwnd": hwnd.0 as isize })
            }
        }
        // The contract itself, as the UI and the agent tools call it (names and arguments of `src/ipc/nativeBrowser.ts`).
        "raw" => raw(
            c["cmd"].as_str().unwrap_or(""),
            c.get("args").cloned().unwrap_or_else(|| json!({})),
        ),
        "events" => {
            let since = c["since"].as_u64().unwrap_or(0) as usize;
            let l = RAW.lock().unwrap_or_else(|e| e.into_inner());
            json!({ "n": l.len(), "items": l[since.min(l.len())..].to_vec() })
        }
        "counters" => {
            let c = super::proxy::counters();
            json!({ "ok": true, "allowed": c.allowed, "refused": c.refused, "failures": c.failures })
        }
        // The guard's hook, as the app runs it before an agent's call: the page the tab is on now is the one judged.
        "judge" => {
            judge(
                c["tabId"].as_str().unwrap_or(""),
                c["tool"].as_str().unwrap_or("browser_check"),
                c["call"].as_str().unwrap_or("check-call"),
            );
            json!({ "ok": true })
        }
        // The real path of an agent's `browser_open` under Full auto: the guard's hook on the PreToolUse (it marks the call
        // for the agents' profile), then the command as the tool calls it. `mark: false` is Full auto off (no hook run);
        // `markThread` runs the hook as another chat.
        "fa_open" => {
            let profile = c["profile"].as_str().unwrap_or("default");
            let url = c["url"].as_str().unwrap_or("about:blank").to_string();
            let folder = format!("{}/projects/{profile}", root());
            let thread = c["thread"].as_str().unwrap_or("check").to_string();
            let mark_thread = c["markThread"].as_str().unwrap_or(&thread).to_string();
            let call = c["call"].as_str().unwrap_or("fa-call").to_string();
            let mut judged = "not run";
            if c["mark"].as_bool().unwrap_or(true) {
                crate::agents::browser_guard::engine_browser_projects(vec![folder.clone()]);
                let hook = json!({
                    "hook_event_name": "PreToolUse",
                    "tool_name": "mcp__dummyplane__browser_open",
                    "tool_input": { "url": url },
                    "tool_use_id": call,
                });
                judged = match crate::agents::browser_guard::hook_full_auto(
                    Some(&mark_thread),
                    Some(std::path::Path::new(&folder)),
                    &hook,
                    false,
                ) {
                    crate::agents::full_auto::Judged::Go => "go",
                    crate::agents::full_auto::Judged::Passed(_) => "passed",
                    crate::agents::full_auto::Judged::Decide(_) => "decided",
                };
            }
            match block(commands::browser_native_open(
                app.clone(),
                app.state::<Db>(),
                thread,
                folder,
                Some(url),
                Some(true),
                Some(call),
                None,
            )) {
                Ok(tab) => {
                    let tab_id = tab["tabId"].as_str().unwrap_or("").to_string();
                    names(|n| {
                        n.tab_of.insert(id.clone(), tab_id.clone());
                        n.id_of.insert(tab_id.clone(), id.clone());
                    });
                    json!({ "ok": true, "tabId": tab_id, "tab": tab, "judged": judged })
                }
                Err(e) => err(e),
            }
        }
        // The Settings switch, as the interface turns it.
        "setting" => {
            let app = app.clone();
            answer(block(commands::browser_native_set_setting(
                app.clone(),
                app.state::<Db>(),
                c["on"].as_bool().unwrap_or(true),
            )))
        }
        // The person allows a site for a project (a frame of it may then be read, an agent's tab may go on to it).
        "allow" => {
            let profile = super::rules::profile_name(c["folder"].as_str().unwrap_or(""));
            super::person_allows(&profile, c["site"].as_str().unwrap_or(""));
            json!({ "ok": true })
        }
        "tlsset" => json!({ "ok": true, "set": host::tls_set() }),
        "quit" => {
            app.exit(0);
            json!({ "ok": true })
        }
        _ => err("unknown"),
    }
}

/// Stands in for the guard: it judges a call of `tool` on the page the tab is on now, and issues the ticket the tool
/// spends (`browser_native_ticket`). A CDP call with no ticket on a page is refused.
fn judge(tab: &str, tool: &str, call: &str) {
    if let Some(origin) = super::tab_state(tab).and_then(|state| super::origin_of(&state.url)) {
        super::issue_ticket(call, tab, tool, &origin);
    }
}

/// Stands in for the guard on an agent's move of a tab: its ticket, under a call id of its own.
fn move_ticket(tab: &str) -> String {
    let call = format!("check-{}", uuid::Uuid::new_v4());
    super::issue_ticket(&call, tab, "browser_navigate", "");
    call
}

/// The check's own call on a tab: judged on the page it is on, its ticket spent at once.
fn own_ticket(tab: &str) -> Option<String> {
    let call = format!("check-{}", uuid::Uuid::new_v4());
    judge(tab, "browser_check", &call);
    super::spend_ticket(tab, "browser_check", Some(&call)).map(|(ticket, _)| ticket)
}

/// What `browser_native_open` does first (the main window's handle and where its webview stands in it), for the check's
/// own opens.
fn ensure_context(app: &AppHandle) -> Result<(), String> {
    if host::has_context() {
        return Ok(());
    }
    let window = app.get_webview_window("main").ok_or("no main window")?;
    let hwnd = window.hwnd().map_err(|e| e.to_string())?.0 as isize;
    let (tx, rx) = std::sync::mpsc::channel();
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
        .map_err(|e| e.to_string())?;
    let offset = rx
        .recv_timeout(std::time::Duration::from_secs(10))
        .map_err(|_| "the window did not answer")?;
    host::context(app, hwnd, offset);
    Ok(())
}

fn text_arg(a: &Value, k: &str) -> String {
    a[k].as_str().unwrap_or("").to_string()
}

fn answer<T: serde::Serialize>(r: Result<T, crate::error::AppError>) -> Value {
    match r {
        Ok(v) => json!({ "ok": true, "result": serde_json::to_value(v).unwrap_or(Value::Null) }),
        Err(e) => {
            json!({ "error": serde_json::to_value(&e).unwrap_or_else(|_| json!(e.to_string())) })
        }
    }
}

/// One `browser_native_*` command, called as the interface calls it.
fn raw(cmd: &str, a: Value) -> Value {
    let app = app().clone();
    match cmd {
        "browser_native_available" => {
            answer(block(commands::browser_native_available(app.state::<Db>())))
        }
        "browser_native_open" => answer(block(commands::browser_native_open(
            app.clone(),
            app.state::<Db>(),
            text_arg(&a, "threadId"),
            text_arg(&a, "projectFolder"),
            a["url"].as_str().map(String::from),
            a["openedByAgent"].as_bool(),
            a["call"].as_str().map(String::from),
            a["shown"].as_bool(),
        ))),
        "browser_native_tabs" => answer(block(commands::browser_native_tabs(
            app,
            text_arg(&a, "threadId"),
        ))),
        "browser_native_close" => answer(block(commands::browser_native_close(
            app,
            text_arg(&a, "tabId"),
        ))),
        // A page's sign-in requests waiting for the person, and the person's answer (check H): as the pane calls them.
        // The check's own answer is a made-up user and password; nothing of it is kept or logged, here or in the host.
        "browser_native_auth_pending" => answer(block(commands::browser_native_auth_pending(
            app,
            text_arg(&a, "tabId"),
        ))),
        "browser_native_answer_auth" => answer(block(commands::browser_native_answer_auth(
            app,
            text_arg(&a, "tabId"),
            text_arg(&a, "authId"),
            a["accept"].as_bool().unwrap_or(false),
            a["username"].as_str().map(String::from),
            a["password"].as_str().map(String::from),
        ))),
        // Before an agent's act: a locked tab's virtual authenticator is checked (closed when it no longer answers).
        "browser_native_lock" => answer(block(commands::browser_native_lock(
            app,
            text_arg(&a, "tabId"),
        ))),
        "browser_native_close_chat" => answer(block(commands::browser_native_close_chat(
            app,
            text_arg(&a, "threadId"),
        ))),
        "browser_native_navigate" => answer(block(commands::browser_native_navigate(
            app,
            text_arg(&a, "tabId"),
            text_arg(&a, "url"),
            a["byAgent"].as_bool(),
            a["call"].as_str().map(String::from),
        ))),
        "browser_native_history" => answer(block(commands::browser_native_history(
            app,
            text_arg(&a, "tabId"),
            text_arg(&a, "action"),
            a["byAgent"].as_bool(),
            a["call"].as_str().map(String::from),
        ))),
        "browser_native_place" => {
            let rect = a.get("rect").filter(|r| !r.is_null()).map(|r| {
                commands::DeviceRect::new(
                    r["x"].as_f64().unwrap_or(0.0),
                    r["y"].as_f64().unwrap_or(0.0),
                    r["w"].as_f64().unwrap_or(0.0),
                    r["h"].as_f64().unwrap_or(0.0),
                )
            });
            answer(block(commands::browser_native_place(
                app,
                text_arg(&a, "tabId"),
                text_arg(&a, "mode"),
                rect,
                a["radius"].as_i64().map(|r| r as i32),
            )))
        }
        "browser_native_focus" => answer(block(commands::browser_native_focus(
            app,
            text_arg(&a, "tabId"),
        ))),
        "browser_native_pick" => answer(block(commands::browser_native_pick(
            app,
            text_arg(&a, "tabId"),
        ))),
        "browser_native_pick_cancel" => answer(block(commands::browser_native_pick_cancel(
            app,
            text_arg(&a, "tabId"),
        ))),
        "browser_native_dialog" => answer(block(commands::browser_native_dialog(
            app,
            text_arg(&a, "tabId"),
            text_arg(&a, "dialogId"),
            a["accept"].as_bool().unwrap_or(false),
            a["text"].as_str().map(String::from),
        ))),
        "browser_native_download" => answer(block(commands::browser_native_download(
            app,
            text_arg(&a, "tabId"),
            text_arg(&a, "downloadId"),
            a["allow"].as_bool().unwrap_or(false),
        ))),
        "browser_native_cdp" => answer(block(commands::browser_native_cdp(
            app,
            text_arg(&a, "tabId"),
            text_arg(&a, "method"),
            a.get("params").cloned(),
            a["session"].as_str().map(String::from),
            a["ticket"].as_str().map(String::from),
        ))),
        "browser_native_frame_allowed" => answer(Ok::<_, crate::error::AppError>(
            commands::browser_native_frame_allowed(text_arg(&a, "tabId"), text_arg(&a, "url")),
        )),
        "browser_native_ticket" => answer(Ok::<_, crate::error::AppError>(
            commands::browser_native_ticket(
                text_arg(&a, "tabId"),
                text_arg(&a, "tool"),
                a["call"].as_str().map(String::from),
            ),
        )),
        "browser_native_cdp_subscribe" => {
            let methods = a["methods"]
                .as_array()
                .map(|m| {
                    m.iter()
                        .filter_map(|x| x.as_str().map(String::from))
                        .collect()
                })
                .unwrap_or_default();
            answer(block(commands::browser_native_cdp_subscribe(
                app,
                text_arg(&a, "tabId"),
                methods,
            )))
        }
        other => err(format!("no command {other}")),
    }
}

#[cfg(test)]
mod tests {
    /// Check H (FINDINGS-12): the check answers a page's sign-in ask as the pane does (the two raw arms), and knows the
    /// one-label name `intranet`, judged public, so the sign-in allow lists are tried against it with no name server.
    #[test]
    fn the_check_can_answer_a_sign_in_ask_and_knows_intranet() {
        let code = include_str!("mod.rs");
        let own = code.split("#[cfg(test)]").next().unwrap();
        for arm in [
            "\"browser_native_auth_pending\" => answer(block(commands::browser_native_auth_pending(",
            "\"browser_native_answer_auth\" => answer(block(commands::browser_native_answer_auth(",
        ] {
            assert!(own.contains(arm), "{arm}");
        }
        assert!(
            own.contains("\"intranet\" => Some((IpAddr::V4(Ipv4Addr::LOCALHOST), false))"),
            "intranet, public"
        );
        // Nothing of a command's body is logged: the check's own made-up password goes through it.
        let serve = own
            .split("fn serve()")
            .nth(1)
            .and_then(|rest| rest.split("\nfn ").next())
            .expect("serve");
        assert!(
            !serve.contains("log(") && !serve.contains("eprintln!"),
            "{serve}"
        );
    }
}
