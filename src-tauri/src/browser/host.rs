//! The browser's views. Every WebView2 object lives on the UI thread alone (a `thread_local` here); the commands reach it
//! with `on_ui`, and the answers come from completion handlers, never from a wait.
//!
//! Rules (each cost a failure in the trial, `docs/design/native-browser.md`): never wait inside a WebView2 handler (a
//! new window is made asynchronously under the event's deferral); a controller made in a hidden window stays not
//! visible, so `SetIsVisible(true)` whenever one is shown; a tab an agent works in is parked, never hidden; and never
//! hold a borrow of the state across a call into COM, whose events may come back at once.

use std::{
    cell::RefCell,
    collections::{HashMap, HashSet, VecDeque},
    mem::ManuallyDrop,
    path::PathBuf,
    rc::Rc,
    sync::{
        Arc, Mutex, Once, OnceLock, RwLock,
        atomic::{AtomicIsize, AtomicU64, Ordering},
        mpsc,
    },
    time::{Duration, Instant},
};

use serde_json::{Value, json};
use std::result::Result; // not webview2_com's one-argument alias, which the glob below brings
use tauri::{AppHandle, Emitter, Manager};
use webview2_com::{Microsoft::Web::WebView2::Win32::*, *};
use windows::{
    Win32::{
        Foundation::*,
        Graphics::Gdi::*,
        Storage::Xps::{PRINT_WINDOW_FLAGS, PrintWindow},
        System::LibraryLoader::GetModuleHandleW,
        UI::{
            HiDpi::GetDpiForWindow,
            Input::KeyboardAndMouse::{GetAsyncKeyState, GetKeyState},
            WindowsAndMessaging::*,
        },
    },
    core::{BOOL, HSTRING, Interface, PCWSTR, PWSTR},
};

use super::{
    TabState, mirror_tab,
    proxy::{
        AGENTS_LOAD, LOAD_HEADER, ProxyConfig, ProxyHandle, REFUSAL_POLICY, Starter, Starts,
        UpstreamStatus, start_key,
    },
    rules::{self, Rect},
};

/// How a command hears from the UI thread: once, from the work itself or from a completion handler.
pub type Reply<T> = mpsc::Sender<Result<T, String>>;

/// The longest a command waits for the UI thread.
const UI_TIMEOUT: Duration = Duration::from_secs(60);
/// A chat's tabs: a page that opens windows without end is stopped here.
const MAX_TABS_PER_CHAT: usize = 30;
/// The size of a tab before the interface places it, in device pixels.
const FIRST_SIZE: (i32, i32) = (1280, 800);

static APP: OnceLock<AppHandle> = OnceLock::new();
static PARENT: AtomicIsize = AtomicIsize::new(0);
static OFFSET: Mutex<(i32, i32)> = Mutex::new((0, 0));
static COUNTER: AtomicU64 = AtomicU64::new(1);
/// The environment's user-data folder (`<app local data>/browser`), where each profile keeps its own folder.
static USER_DATA: OnceLock<PathBuf> = OnceLock::new();

/// What the commands know of the window, said at each call: the app, the main window and where its webview stands.
pub fn context(app: &AppHandle, parent: isize, webview_offset: (i32, i32)) {
    let _ = APP.set(app.clone());
    PARENT.store(parent, Ordering::SeqCst);
    *OFFSET.lock().unwrap_or_else(|e| e.into_inner()) = webview_offset;
}

pub fn has_context() -> bool {
    APP.get().is_some() && PARENT.load(Ordering::SeqCst) != 0
}

fn offset() -> (i32, i32) {
    *OFFSET.lock().unwrap_or_else(|e| e.into_inner())
}

fn parent() -> HWND {
    HWND(PARENT.load(Ordering::SeqCst) as *mut _)
}

fn next(prefix: &str) -> String {
    format!("{prefix}{}", COUNTER.fetch_add(1, Ordering::SeqCst))
}

fn shared<T: Default>(cell: &'static OnceLock<Arc<RwLock<T>>>) -> Arc<RwLock<T>> {
    cell.get_or_init(Default::default).clone()
}

type TlsAllowed = Arc<RwLock<HashSet<(String, u16)>>>;

fn tls_allowed() -> TlsAllowed {
    static CELL: OnceLock<TlsAllowed> = OnceLock::new();
    shared(&CELL)
}

/// What the proxy lets TLS reach on a local address right now (the check reads it).
#[cfg(feature = "browser-check")]
pub(super) fn tls_set() -> Vec<(String, u16)> {
    let mut keys: Vec<_> = tls_allowed()
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .iter()
        .cloned()
        .collect();
    keys.sort();
    keys
}

/// The loads the host started itself, by who started them: the proxy's only proof of a load the person or an agent
/// started (`proxy::Starts`).
static STARTS: OnceLock<Arc<Mutex<Starts>>> = OnceLock::new();

fn starts() -> Arc<Mutex<Starts>> {
    STARTS.get_or_init(Default::default).clone()
}

fn browser_pids() -> Arc<RwLock<HashSet<u32>>> {
    static CELL: OnceLock<Arc<RwLock<HashSet<u32>>>> = OnceLock::new();
    shared(&CELL)
}

fn emit(payload: Value) {
    if let Some(app) = APP.get() {
        let _ = app.emit("browser-native", payload);
    }
}

pub(super) fn emit_cdp(payload: Value) {
    if let Some(app) = APP.get() {
        let _ = app.emit("browser-native-cdp", payload);
    }
}

/// Runs `work` on the UI thread and waits (off it) for what it replies. A panic in `work` is an error, not a crash.
pub async fn on_ui<T: Send + 'static>(
    app: &AppHandle,
    work: impl FnOnce(Reply<T>) + Send + 'static,
) -> Result<T, String> {
    let (tx, rx) = mpsc::channel();
    let failed = tx.clone();
    app.run_on_main_thread(move || {
        if std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| work(tx))).is_err() {
            log::error!("the browser's host panicked");
            let _ = failed.send(Err("the browser's host failed".to_string()));
        }
    })
    .map_err(|err| format!("no UI thread: {err}"))?;
    tauri::async_runtime::spawn_blocking(move || {
        rx.recv_timeout(UI_TIMEOUT)
            .unwrap_or_else(|_| Err("the browser did not answer".to_string()))
    })
    .await
    .map_err(|err| err.to_string())?
}

/// `on_ui` for work that is done when it returns.
pub async fn on_ui_sync<T: Send + 'static>(
    app: &AppHandle,
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    on_ui(app, move |reply| {
        let _ = reply.send(work());
    })
    .await
}

// ---------------------------------------------------------------------------------------------------------------------
// State of the UI thread

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mode {
    Live,
    Parked,
    Hidden,
}

impl Mode {
    pub fn parse(text: &str) -> Option<Mode> {
        match text {
            "live" => Some(Mode::Live),
            "parked" => Some(Mode::Parked),
            "hidden" => Some(Mode::Hidden),
            _ => None,
        }
    }

    fn as_str(self) -> &'static str {
        match self {
            Mode::Live => "live",
            Mode::Parked => "parked",
            Mode::Hidden => "hidden",
        }
    }
}

struct PendingDownload {
    args: ICoreWebView2DownloadStartingEventArgs,
    deferral: ICoreWebView2Deferral,
    operation: ICoreWebView2DownloadOperation,
    name: String,
}

/// A page's sign-in request in the person's tab, waiting for the person under its deferral. What they type goes to this
/// request alone (`answer_auth`): never kept, logged or told to anyone.
struct PendingAuth {
    args: ICoreWebView2BasicAuthenticationRequestedEventArgs,
    deferral: ICoreWebView2Deferral,
    origin: String,
    scheme: &'static str,
    /// The origin of the tab's page when it asked: another than `origin` means a frame or a part of the page from
    /// another site asks.
    page_origin: String,
    /// The address that asked.
    uri: String,
}

impl PendingAuth {
    fn json(&self, id: &str) -> Value {
        json!({
            "authId": id,
            "origin": self.origin,
            "scheme": self.scheme,
            "https": self.origin.starts_with("https://"),
            "pageOrigin": self.page_origin,
        })
    }
}

/// Where a load the host starts goes: an exact address (`start_address`), typed or chosen by its starter; the address
/// shown, once more (`Shown`: a reload, a page opened again in a new tab); or the history step the browser takes (back,
/// forward). The last two are the starter's only where the guard let a page through before (`Starts::passed`).
#[derive(Clone, Debug, PartialEq, Eq)]
enum StartAt {
    Address(String),
    Shown(String),
    Reload(String),
    Step,
}

/// An address as the host asked for it and as its navigation names it, its fragment included. Plain http only.
fn start_address(url: &str) -> Option<String> {
    let key = start_key(url)?;
    let fragment = url.trim().split_once('#').map(|(_, fragment)| fragment);
    Some(match fragment {
        Some(fragment) => format!("{key}#{fragment}"),
        None => key,
    })
}

/// Whether the navigation that starts is the one the host asked for.
fn is_asked(at: &StartAt, uri: &str, kind: Option<COREWEBVIEW2_NAVIGATION_KIND>) -> bool {
    let there = |asked: &str| start_address(uri).as_deref() == Some(asked);
    match at {
        StartAt::Address(asked) | StartAt::Shown(asked) => there(asked),
        StartAt::Reload(asked) => there(asked) && kind == Some(COREWEBVIEW2_NAVIGATION_KIND_RELOAD),
        StartAt::Step => kind == Some(COREWEBVIEW2_NAVIGATION_KIND_BACK_OR_FORWARD),
    }
}

/// A person's tab locked late, before an agent's first act there.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Late {
    Not,
    /// The tab's own lock is going in; or it is in, and the frames that were there still wait for theirs.
    UnderWay {
        own: bool,
    },
}

struct Tab {
    seq: u64,
    thread_id: String,
    profile: String,
    container: HWND,
    controller: ICoreWebView2Controller,
    webview: ICoreWebView2,
    opened_by_agent: bool,
    /// In the agents' profile of its project (`rules::agents_profile_name`), which never holds the person's sign-ins.
    agents: bool,
    /// The person took it over (clicked into it, or sent it somewhere from the app's bar): no longer the agent's own.
    taken: bool,
    /// The https address of this PC or a private network that the person, or a guarded agent call, sent this tab to
    /// (`open`, `navigate`): the only one its TLS may reach, while the tab is on it. A page's own navigation sets none.
    opened_tls: Option<(String, u16)>,
    /// Whether the navigation now under way began at an address of this PC or a private network (so a redirect on it may
    /// stay there): a redirect from a public address to one is cancelled.
    chain_local: bool,
    opener: Option<String>,
    mode: Mode,
    size: (i32, i32),
    /// The width, height and radius of the rounded region now on the container.
    corner: Option<(i32, i32, i32)>,
    url: String,
    title: String,
    loading: bool,
    can_back: bool,
    can_forward: bool,
    dialogs: HashMap<
        String,
        (
            ICoreWebView2ScriptDialogOpeningEventArgs,
            ICoreWebView2Deferral,
        ),
    >,
    downloads: HashMap<String, PendingDownload>,
    /// Locked (`lock_tab`): passkeys, print and payment, in every frame. An agent's tab before its first page; a person's
    /// tab before an agent's first act or move there (`lock_now`).
    locked: bool,
    /// The id of its virtual authenticator: asked for after each navigation and before an agent's act (`verify_lock`).
    authenticator: Option<String>,
    /// Who starts the next load the host sends this tab (`open`, `navigate`, `history`), and where: taken by the
    /// navigation that starts next (`on_navigation_starting`), which marks it for the proxy.
    next_start: Option<(Starter, StartAt, Instant)>,
    /// The navigation under way that the host started, who started it, and the addresses it went to so far: its redirects
    /// are marked as theirs.
    nav_start: Option<(u64, Starter, Vec<String>)>,
    /// The person's own load that starts and whose request gets a token: its address, its navigation, the addresses before.
    vouched: Option<(String, u64, Vec<String>)>,
    vouched_at: Instant,
    /// The loads of frames that began and whose request is still to come, by address (`carry_token`).
    frame_loads: Vec<(String, Instant)>,
    /// When the page last had a window opened: at most `rules::MOST_POPUPS` within `rules::POPUP_WINDOW`.
    popups: VecDeque<Instant>,
    /// The windows the page asked for that were not opened (no click or key first, or too many): the pane says so.
    popups_dropped: u32,
    /// The page's sign-in requests waiting for the person.
    auths: HashMap<String, PendingAuth>,
    /// The sites whose sign-in the person cancelled in this load: not asked again until the tab loads anew.
    auth_cancelled: HashSet<String>,
    /// The CDP events the interface listens to (`cdp::subscribe`).
    pub(super) cdp_events: HashSet<String>,
    /// Its frames (`watch_frames`), whether each new one gets the lock (`lock_frames`), and whether a thread counts the
    /// seconds they wait for it.
    frames: rules::Frames,
    frames_locked: bool,
    held_counted: bool,
    /// Locked before its first page (an agent's tab, its pop-ups): it closes when a frame's lock has no answer. Any other
    /// tab is the person's, and is kept (`undo_lock`).
    locked_at_start: bool,
    /// How far a person's tab is with its late lock (`lock_now`).
    late: Late,
    /// Who waits for the tab's lock to be whole, its frames' too (`lock_now`): told why not, when it cannot be.
    lock_waits: Vec<Reply<()>>,
    /// The lock scripts a late lock added, by the browser's ids: what `undo_lock` takes out again.
    lock_scripts: Vec<String>,
    /// The seconds the tab's own lock waits for an answer so far (`held_tick`), while it goes in.
    own_lock: Option<u32>,
    /// Goes up when a lock is undone: a step of the old one that is answered late goes no further.
    lock_turn: u32,
    /// Agents get nothing of the tab: its lock is under way, or was undone, and no other page was loaded since.
    barred: bool,
    /// What an undone lock may have left in the page shown: the calls not answered yet, and whether a document got a lock
    /// script. The pane says so until the page is loaded anew.
    left: (usize, bool),
    /// The load that began after the lock was undone: its document has nothing of it.
    fresh: Option<u64>,
    /// The person is picking something in the page (`super::pick`).
    pick: Option<Picking>,
}

/// One pick, from the person's press on the button until it is given out or over.
struct Picking {
    turn: u64,
    /// Who waits for the click; taken by the first word that ends the wait.
    tell: Option<tauri::async_runtime::Sender<super::pick::Ended>>,
}

type EnvWaiter = Box<dyn FnOnce(Result<ICoreWebView2Environment, String>)>;

enum EnvState {
    Idle,
    Creating(Vec<EnvWaiter>),
    Ready(ICoreWebView2Environment),
}

struct Ui {
    env: EnvState,
    proxy: Option<ProxyHandle>,
    tabs: HashMap<String, Tab>,
}

thread_local! {
    /// Never dropped: it lives as long as the UI thread, so its drop would run while the process ends. Windows has ended
    /// every other thread by then, and the guard's `stop`, which joins its own, would abort the app. The guard's
    /// listener and the views end with the process.
    static UI: RefCell<ManuallyDrop<Ui>> = RefCell::new(ManuallyDrop::new(Ui {
        env: EnvState::Idle,
        proxy: None,
        tabs: HashMap::new(),
    }));
}

/// A short look at the state. Nothing in `f` may call into COM.
fn ui<R>(f: impl FnOnce(&mut Ui) -> R) -> R {
    UI.with(|ui| f(&mut ui.borrow_mut()))
}

fn with_tab<R>(id: &str, f: impl FnOnce(&mut Tab) -> R) -> Option<R> {
    ui(|ui| ui.tabs.get_mut(id).map(f))
}

/// The next load the host sends the tab is `starter`'s: at an address (plain http only: the proxy reads no other), or the
/// history step the browser takes.
fn start_next(id: &str, starter: Starter, at: StartAt) {
    let at = match at {
        StartAt::Address(url) => start_address(&url).map(StartAt::Address),
        StartAt::Shown(url) => start_address(&url).map(StartAt::Shown),
        StartAt::Reload(url) => start_address(&url).map(StartAt::Reload),
        StartAt::Step => Some(StartAt::Step),
    };
    with_tab(id, |t| {
        t.next_start = at.map(|at| (starter, at, Instant::now()))
    });
}

/// How long a frame's load that began waits for its request, and the most of them told apart.
const FRAME_LOAD_WAIT: Duration = Duration::from_secs(10);
const MOST_FRAME_LOADS: usize = 1024;

/// How long a load the host was asked to start waits for its navigation: past it the call started none (a step with
/// no entry, a move within the page), and the next navigation is not taken for it.
const NEXT_START_WAIT: Duration = Duration::from_secs(2);

fn lock_starts() -> std::sync::MutexGuard<'static, Starts> {
    STARTS
        .get_or_init(Default::default)
        .lock()
        .unwrap_or_else(|e| e.into_inner())
}

/// The COM objects of a tab, cloned out of the state so that a call into them holds no borrow.
#[derive(Clone)]
pub(super) struct Handles {
    pub container: HWND,
    pub controller: ICoreWebView2Controller,
    pub webview: ICoreWebView2,
}

pub(super) fn handles(id: &str) -> Result<Handles, String> {
    with_tab(id, |t| Handles {
        container: t.container,
        controller: t.controller.clone(),
        webview: t.webview.clone(),
    })
    .ok_or_else(|| format!("no tab {id}"))
}

/// Whether the tab was locked before its first page (`lock_tab`).
/// Whether the frames of a tab wait for their lock: from the moment it begins, not only once it is whole.
pub(super) fn frames_wait(id: &str) -> bool {
    with_tab(id, |t| t.locked || t.frames_locked).unwrap_or(false)
}

/// Whether agents get nothing of the tab now (`Tab::barred`).
pub(super) fn is_barred(id: &str) -> bool {
    with_tab(id, |t| t.barred).unwrap_or(false)
}

pub(super) fn thread_of(id: &str) -> Option<String> {
    with_tab(id, |t| t.thread_id.clone())
}

/// Marks the tab as listening to one more CDP event; false when it was.
pub(super) fn note_cdp_event(id: &str, event: &str) -> Option<bool> {
    with_tab(id, |t| t.cdp_events.insert(event.to_string()))
}

fn text(p: PWSTR) -> String {
    if p.is_null() {
        String::new()
    } else {
        take_pwstr(p)
    }
}

fn tab_json(id: &str, t: &Tab) -> Value {
    let mut tab = json!({
        "tabId": id,
        "threadId": t.thread_id,
        "url": t.url,
        "title": t.title,
        "loading": t.loading,
        "canGoBack": t.can_back,
        "canGoForward": t.can_forward,
        "openedByAgent": t.opened_by_agent,
        "agentsProfile": t.agents,
        "locked": t.locked,
        "popupsDropped": t.popups_dropped,
        "lockLeft": t.left != (0, false),
        "frameSilent": t.locked && t.barred,
        "mode": t.mode.as_str(),
    });
    if let Some(opener) = &t.opener {
        tab["openerTabId"] = json!(opener);
    }
    tab
}

/// What the proxy lets TLS reach on a local address: the host and port each tab was sent to by the person or a guarded
/// agent call, while it is still there. One environment serves every project's profile, so the proxy cannot tell which
/// profile a connection is from: while a tab is on such an address, a page of another profile reaches that one host and
/// port too.
fn rebuild_tls() {
    let keys: HashSet<(String, u16)> = ui(|ui| {
        let mut keys = HashSet::new();
        for tab in ui.tabs.values() {
            // While the address is being loaded the tab is still on the page it came from, and the connection that
            // loads it comes first: the key counts from the moment it was sent, and from then on only once the page
            // is committed there (`tls_kept` drops it the moment the tab is elsewhere).
            let reachable =
                rules::tls_reachable_now(&tab.url, tab.opened_tls.as_ref(), tab.loading);
            if let Some((host, port)) = reachable {
                if host.contains(':') {
                    keys.insert((format!("[{host}]"), port));
                }
                keys.insert((host, port));
            }
        }
        keys
    });
    *tls_allowed().write().unwrap_or_else(|e| e.into_inner()) = keys;
}

/// Tells the interface, the guard's mirror and the proxy of a tab as it stands.
fn announce(id: &str) {
    let Some((json, state)) = with_tab(id, |t| {
        (
            tab_json(id, t),
            TabState {
                thread_id: t.thread_id.clone(),
                url: t.url.clone(),
                opened_by_agent: t.opened_by_agent && !t.taken,
                profile: t.profile.clone(),
                agents: t.agents,
            },
        )
    }) else {
        return;
    };
    mirror_tab(id, Some(state));
    rebuild_tls();
    emit(json!({ "kind": "tab", "tab": json }));
}

/// Reads the page's address, title and history from WebView2 into the tab, and announces it.
fn refresh(id: &str, loading: Option<bool>) {
    let Ok(h) = handles(id) else { return };
    let (url, title, back, forward) = unsafe {
        let (mut url, mut title) = (PWSTR::null(), PWSTR::null());
        let _ = h.webview.Source(&mut url);
        let _ = h.webview.DocumentTitle(&mut title);
        let (mut back, mut forward) = (BOOL(0), BOOL(0));
        let _ = h.webview.CanGoBack(&mut back);
        let _ = h.webview.CanGoForward(&mut forward);
        (text(url), text(title), back.as_bool(), forward.as_bool())
    };
    with_tab(id, |t| {
        // Committed somewhere else than the address it was sent to: that address is no longer reachable by TLS.
        // (a title or a history change of the page it came from says nothing of where the tab is going.)
        if loading == Some(false) || (loading.is_none() && url != t.url) {
            t.opened_tls = rules::tls_kept(t.opened_tls.take(), &url);
        }
        t.url = url;
        t.title = title;
        t.can_back = back;
        t.can_forward = forward;
        if let Some(loading) = loading {
            t.loading = loading;
        }
    });
    announce(id);
}

// ---------------------------------------------------------------------------------------------------------------------
// The environment and the proxy

fn ensure_proxy() -> Result<u16, String> {
    if let Some(port) = ui(|ui| ui.proxy.as_ref().map(|p| p.port)) {
        return Ok(port);
    }
    let config = ProxyConfig {
        app_ports: super::app_ports(),
        tls_local_allowed: tls_allowed(),
        browser_pids: browser_pids(),
        starts: starts(),
    };
    match super::proxy::start(config) {
        Ok(handle) => {
            let port = handle.port;
            let health = handle.health();
            let upstream = handle.upstream_status();
            ui(|ui| ui.proxy = Some(handle));
            emit(proxy_event(true, upstream == UpstreamStatus::Unsupported));
            watch_proxy(health, upstream);
            Ok(port)
        }
        Err(err) => {
            log::error!("the browser's guard did not start: {err}");
            emit(json!({ "kind": "proxy", "up": false, "reason": err.to_string() }));
            Err(format!("the browser's guard did not start: {err}"))
        }
    }
}

/// What the UI is told of the guard proxy. Down: every page is cut off (it fails closed) until it listens again.
fn proxy_event(up: bool, pac: bool) -> Value {
    if !up {
        return json!({ "kind": "proxy", "up": false, "reason": "stopped" });
    }
    if pac {
        // The PC's proxy is a PAC script, which the guard cannot follow: public traffic goes direct.
        return json!({ "kind": "proxy", "up": true, "reason": "pac" });
    }
    json!({ "kind": "proxy", "up": true })
}

/// The proxy's state as it changes: the event on each change. `None`: no change.
pub(super) fn proxy_change(was: bool, now: bool, pac: bool) -> Option<Value> {
    (was != now).then(|| proxy_event(now, pac))
}

/// Whether the PC's proxy is a script. Auto-detect alone does not say: `find` looks for one on the network, and is asked
/// only then.
pub(super) fn has_script(upstream: UpstreamStatus, find: impl FnOnce() -> bool) -> bool {
    match upstream {
        UpstreamStatus::Unsupported => true,
        UpstreamStatus::Detects => find(),
        UpstreamStatus::Direct | UpstreamStatus::Chained => false,
    }
}

/// Watches the guard proxy from its own thread: the UI hears when it stops (pages cut off) and when it listens again
/// (its supervisor listens again on the same port by itself). First, that auto-detect found a script, when it did.
fn watch_proxy(health: super::proxy::ProxyHealth, upstream: UpstreamStatus) {
    let spawned = std::thread::Builder::new()
        .name("browser-guard-watch".into())
        .spawn(move || {
            let pac = has_script(upstream, super::proxy::detects_script);
            if pac && upstream == UpstreamStatus::Detects && health.is_up() {
                emit(proxy_event(true, pac));
            }
            let mut was = true;
            while !health.stopped() {
                let now = health.is_up();
                if let Some(event) = proxy_change(was, now, pac) {
                    if !now {
                        log::error!("the browser's guard stopped: pages are cut off");
                    }
                    emit(event);
                }
                was = now;
                std::thread::sleep(std::time::Duration::from_millis(500));
            }
        });
    if let Err(err) = spawned {
        log::error!("the browser's guard is not watched: {err}");
    }
}

/// Calls `waiter` with the browser's environment, made now if there is none (the first view of a run).
fn with_env(waiter: EnvWaiter) {
    let mut waiter = Some(waiter);
    let state = ui(|ui| match &mut ui.env {
        EnvState::Ready(env) => Some(Ok(env.clone())),
        EnvState::Creating(waiters) => {
            waiters.extend(waiter.take());
            None
        }
        EnvState::Idle => {
            ui.env = EnvState::Creating(waiter.take().into_iter().collect());
            Some(Err(()))
        }
    });
    match state {
        Some(Ok(env)) => {
            if let Some(waiter) = waiter {
                waiter(Ok(env));
            }
        }
        Some(Err(())) => {
            if let Err(err) = create_env() {
                finish_env(Err(err));
            }
        }
        None => {}
    }
}

fn finish_env(result: Result<ICoreWebView2Environment, String>) {
    let waiters = ui(|ui| {
        let waiters = match std::mem::replace(&mut ui.env, EnvState::Idle) {
            EnvState::Creating(waiters) => waiters,
            other => {
                ui.env = other;
                return Vec::new();
            }
        };
        if let Ok(env) = &result {
            ui.env = EnvState::Ready(env.clone());
        }
        waiters
    });
    for waiter in waiters {
        waiter(result.clone());
    }
}

/// The browser's own command line: every request goes through the guard proxy (loopback included: without
/// `<-loopback>` Chromium sends it straight), and the two Edge surfaces of the app's own pages stay off. SmartScreen
/// stays on in the app: a page or a download the person accepts is checked as it is in Edge. The browser check alone
/// turns it off, with the browser's background requests: nothing of the check leaves the PC.
fn browser_arguments(proxy_port: u16) -> String {
    #[allow(unused_mut)]
    let mut features = String::from("msWebOOUI,msPdfOOUI");
    #[allow(unused_mut)]
    // The Windows account is sent to no site by itself (NTLM, Negotiate, the intranet zone): only to a name that no
    // address has. A site that asks is asked about like any other sign-in.
    let mut args = format!(
        "--proxy-server=http://127.0.0.1:{proxy_port} --proxy-bypass-list=<-loopback> \
         --auth-server-allowlist={none} --auth-negotiate-delegate-allowlist={none}",
        none = rules::NO_AMBIENT_SIGN_IN
    );
    #[cfg(feature = "browser-check")]
    {
        // The check plays no sound on the person's speakers, and sends nothing out of the PC by itself: no SmartScreen
        // lookup, no background or component update request (its names are its own resolver's; `proxy::start`).
        args.push_str(
            " --mute-audio --disable-background-networking --disable-component-update --no-pings",
        );
        features.push_str(",msSmartScreenProtection");
        // The check measures one layer at a time: extra words for the command line.
        if let Ok(extra) = std::env::var("BROWSER_CHECK_FEATURES") {
            features.push(',');
            features.push_str(&extra);
        }
        if let Ok(extra) = std::env::var("BROWSER_CHECK_ARGS") {
            args.push(' ');
            args.push_str(&extra);
        }
    }
    format!("{args} --disable-features={features}")
}

fn create_env() -> Result<(), String> {
    let app = APP.get().ok_or("the browser has no app")?;
    let folder = app
        .path()
        .app_local_data_dir()
        .map_err(|err| err.to_string())?
        .join("browser");
    std::fs::create_dir_all(&folder).map_err(|err| format!("the browser's folder: {err}"))?;
    let _ = USER_DATA.set(folder.clone());
    let port = ensure_proxy()?;
    let options = CoreWebView2EnvironmentOptions::default();
    unsafe {
        options.set_additional_browser_arguments(browser_arguments(port));
        options.set_scroll_bar_style(COREWEBVIEW2_SCROLLBAR_STYLE_FLUENT_OVERLAY);
        // No sign-in with the Windows account by itself (its default, said here so that it stays so).
        options.set_allow_single_sign_on_using_os_primary_account(false);
    }
    let user_data = HSTRING::from(folder.to_string_lossy().as_ref());
    unsafe {
        CreateCoreWebView2EnvironmentWithOptions(
            PCWSTR::null(),
            &user_data,
            &ICoreWebView2EnvironmentOptions::from(options),
            &CreateCoreWebView2EnvironmentCompletedHandler::create(Box::new(|error, env| {
                finish_env(match (error, env) {
                    (Ok(()), Some(env)) => Ok(env),
                    (Err(err), _) => Err(format!("the browser did not start: {err}")),
                    (Ok(()), None) => Err("the browser did not start".to_string()),
                });
                Ok(())
            })),
        )
    }
    .map_err(|err| format!("the browser did not start: {err}"))
}

/// Ends the environment once its last view is gone: its processes end within 1.5 s.
fn drop_env_if_unused() {
    let dropped = ui(|ui| {
        if ui.tabs.is_empty() && matches!(ui.env, EnvState::Ready(_)) {
            ui.env = EnvState::Idle;
            true
        } else {
            false
        }
    });
    if dropped {
        browser_pids()
            .write()
            .unwrap_or_else(|e| e.into_inner())
            .clear();
    }
}

// ---------------------------------------------------------------------------------------------------------------------
// A tab

/// The profile's WebRTC policy, in its own `Preferences` file (`<user data>/EBWebView/WV2Profile_<name>/`): UDP only
/// by the proxy, which has none, so no candidate leaves the PC. Written before the profile starts, merged into what is
/// there. Without the file's folder yet, it is made.
fn write_profile_prefs(profile: &str) {
    let Some(user_data) = USER_DATA.get() else {
        return;
    };
    let dir = user_data
        .join("EBWebView")
        .join(format!("WV2Profile_{profile}"));
    let path = dir.join("Preferences");
    let existing = std::fs::read_to_string(&path).ok();
    let Some(wanted) = webrtc_prefs() else { return };
    let merged = merge_prefs(existing.as_deref(), &wanted);
    if existing.as_deref() == Some(merged.as_str()) {
        return;
    }
    if let Err(err) = std::fs::create_dir_all(&dir).and_then(|()| std::fs::write(&path, merged)) {
        log::warn!("the browser's profile settings were not written: {err}");
    }
}

/// `wanted` laid over a Preferences file's text (a file that is missing or does not parse starts from nothing): only the
/// keys of `wanted` change, deeply.
fn merge_prefs(existing: Option<&str>, wanted: &Value) -> String {
    fn lay(into: &mut Value, over: &Value) {
        match (into, over) {
            (Value::Object(into), Value::Object(over)) => {
                for (key, value) in over {
                    lay(into.entry(key.clone()).or_insert(Value::Null), value);
                }
            }
            (into, over) => *into = over.clone(),
        }
    }
    let mut prefs = existing
        .and_then(|text| serde_json::from_str::<Value>(text).ok())
        .filter(Value::is_object)
        .unwrap_or_else(|| json!({}));
    lay(&mut prefs, wanted);
    serde_json::to_string(&prefs).unwrap_or_default()
}

fn webrtc_prefs() -> Option<Value> {
    #[cfg(feature = "browser-check")]
    if let Ok(over) = std::env::var("BROWSER_CHECK_PREFS") {
        return if over == "none" {
            None
        } else {
            serde_json::from_str(&over).ok()
        };
    }
    Some(json!({ "webrtc": { "ip_handling_policy": "disable_non_proxied_udp" } }))
}

unsafe extern "system" fn view_proc(window: HWND, message: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    unsafe { DefWindowProcW(window, message, w, l) }
}

/// A child window of the main window, hidden, that holds one controller.
fn make_container(parent: HWND, size: (i32, i32)) -> Result<HWND, String> {
    static CLASS: Once = Once::new();
    let class = windows::core::w!("DummyPlaneBrowserView");
    let instance = unsafe { GetModuleHandleW(None) }.map_err(|err| err.to_string())?;
    CLASS.call_once(|| unsafe {
        let class_info = WNDCLASSW {
            lpfnWndProc: Some(view_proc),
            hInstance: instance.into(),
            lpszClassName: class,
            hbrBackground: HBRUSH(GetStockObject(BLACK_BRUSH).0),
            ..Default::default()
        };
        RegisterClassW(&class_info);
    });
    unsafe {
        CreateWindowExW(
            WINDOW_EX_STYLE(0),
            class,
            windows::core::w!(""),
            WS_CHILD | WS_CLIPCHILDREN | WS_CLIPSIBLINGS,
            rules::PARKED_X,
            0,
            size.0,
            size.1,
            Some(parent),
            None,
            Some(instance.into()),
            None,
        )
    }
    .map_err(|err| format!("no window for the view: {err}"))
}

fn destroy_container(container: HWND) {
    unsafe {
        let _ = DestroyWindow(container);
    }
}

struct Spec {
    thread_id: String,
    profile: String,
    opened_by_agent: bool,
    /// Locked before its first page although no agent opened it (a pop-up of a locked person's tab).
    lock: bool,
    agents: bool,
    opener: Option<String>,
    size: (i32, i32),
}

type TabDone = Box<dyn FnOnce(Result<(String, ICoreWebView2), String>)>;

/// Makes a tab (a container, a controller in the project's profile, the handlers) and parks it. `done` hears of it from
/// the controller's completion handler. Used for a tab the interface asks for and for a window a page opens.
fn make_tab(env: &ICoreWebView2Environment, spec: Spec, done: TabDone) {
    if let Err(why) = rules::browser_off(super::native_on()) {
        return done(Err(why.to_string()));
    }
    if parent().0.is_null() {
        return done(Err("the main window is not known".to_string()));
    }
    if ui(|ui| {
        ui.tabs
            .values()
            .filter(|t| t.thread_id == spec.thread_id)
            .count()
    }) >= MAX_TABS_PER_CHAT
    {
        return done(Err(format!(
            "a chat holds at most {MAX_TABS_PER_CHAT} tabs"
        )));
    }
    let container = match make_container(parent(), spec.size) {
        Ok(container) => container,
        Err(err) => return done(Err(err)),
    };
    // The profile's own settings are written before its first view starts (a profile already running keeps them).
    if !ui(|ui| ui.tabs.values().any(|t| t.profile == spec.profile)) {
        write_profile_prefs(&spec.profile);
    }
    let slot = Rc::new(RefCell::new(Some((spec, done))));
    let in_handler = slot.clone();
    let started = unsafe {
        env.cast::<ICoreWebView2Environment10>().and_then(|env10| {
            let options = env10.CreateCoreWebView2ControllerOptions()?;
            let profile = slot
                .borrow()
                .as_ref()
                .map(|(spec, _)| spec.profile.clone())
                .unwrap_or_default();
            options.SetProfileName(&HSTRING::from(profile.as_str()))?;
            env10.CreateCoreWebView2ControllerWithOptions(
                container,
                &options,
                &CreateCoreWebView2ControllerCompletedHandler::create(Box::new(
                    move |error, controller| {
                        if let Some((spec, done)) = in_handler.borrow_mut().take() {
                            finish_tab(
                                container,
                                spec,
                                error.map_err(|err| err.to_string()),
                                controller,
                                done,
                            );
                        }
                        Ok(())
                    },
                )),
            )
        })
    };
    if let Err(err) = started {
        destroy_container(container);
        if let Some((_, done)) = slot.borrow_mut().take() {
            done(Err(format!("the view did not start: {err}")));
        }
    }
}

fn finish_tab(
    container: HWND,
    spec: Spec,
    error: Result<(), String>,
    controller: Option<ICoreWebView2Controller>,
    done: TabDone,
) {
    let controller = match (error, controller) {
        (Ok(()), Some(controller)) => controller,
        (Err(err), _) => {
            destroy_container(container);
            return done(Err(format!("the view did not start: {err}")));
        }
        (Ok(()), None) => {
            destroy_container(container);
            return done(Err("the view did not start".to_string()));
        }
    };
    // Born after the switch went off (the controller was on its way when it did): closed at once, never listed.
    if let Err(why) = rules::browser_off(super::native_on()) {
        unsafe {
            let _ = controller.Close();
        }
        destroy_container(container);
        return done(Err(why.to_string()));
    }
    let webview = match unsafe { controller.CoreWebView2() } {
        Ok(webview) => webview,
        Err(err) => {
            unsafe {
                let _ = controller.Close();
            }
            destroy_container(container);
            return done(Err(format!("the view has no page: {err}")));
        }
    };
    let id = format!("nb-{}", uuid::Uuid::new_v4().simple());
    let seq = COUNTER.fetch_add(1, Ordering::SeqCst);
    ui(|ui| {
        ui.tabs.insert(
            id.clone(),
            Tab {
                seq,
                thread_id: spec.thread_id.clone(),
                profile: spec.profile.clone(),
                container,
                controller: controller.clone(),
                webview: webview.clone(),
                opened_by_agent: spec.opened_by_agent,
                agents: spec.agents,
                taken: false,
                opened_tls: None,
                chain_local: false,
                opener: spec.opener.clone(),
                mode: Mode::Parked,
                size: spec.size,
                corner: None,
                url: String::new(),
                title: String::new(),
                loading: false,
                can_back: false,
                can_forward: false,
                dialogs: HashMap::new(),
                downloads: HashMap::new(),
                auths: HashMap::new(),
                auth_cancelled: HashSet::new(),
                locked: false,
                authenticator: None,
                next_start: None,
                nav_start: None,
                vouched: None,
                vouched_at: Instant::now(),
                frame_loads: Vec::new(),
                popups: VecDeque::new(),
                popups_dropped: 0,
                cdp_events: HashSet::new(),
                frames: rules::Frames::default(),
                frames_locked: false,
                locked_at_start: false,
                late: Late::Not,
                lock_waits: Vec::new(),
                lock_scripts: Vec::new(),
                own_lock: None,
                lock_turn: 0,
                barred: false,
                left: (0, false),
                fresh: None,
                pick: None,
                held_counted: false,
            },
        );
    });
    if let Err(err) = wire(&id, &webview, &controller) {
        ui(|ui| ui.tabs.remove(&id));
        unsafe {
            let _ = controller.Close();
        }
        destroy_container(container);
        return done(Err(format!("the view could not be set up: {err}")));
    }
    let mut pid = 0u32;
    if unsafe { webview.BrowserProcessId(&mut pid) }.is_ok() && pid != 0 {
        browser_pids()
            .write()
            .unwrap_or_else(|e| e.into_inner())
            .insert(pid);
    }
    let webview_for_locks = webview.clone();
    let _ = apply_mode(
        &id,
        Mode::Parked,
        Some(Rect {
            x: 0,
            y: 0,
            w: spec.size.0,
            h: spec.size.1,
        }),
        None,
    );
    // An agent's tab (and every tab of the check) is locked before its first page: the scripts in every document, then
    // the virtual authenticator. If they cannot be put in place, the tab does not open.
    let locks = rules::locks_for(
        spec.opened_by_agent || spec.lock,
        cfg!(feature = "browser-check"),
    );
    #[cfg(feature = "browser-check")]
    let locks = super::check::lock_scripts(locks);
    let locked_id = id.clone();
    let id_for_locks = id.clone();
    let finish: LockDone = Box::new(move |locked| match locked {
        Ok(authenticator) => {
            with_tab(&locked_id, |t| {
                t.own_lock = None;
                t.locked = !authenticator.is_empty();
                t.authenticator = Some(authenticator).filter(|a| !a.is_empty());
            });
            announce(&id);
            done(Ok((id, webview)));
        }
        Err(why) => {
            log::warn!("browser host: a tab was not locked ({why}): it does not open");
            let _ = close(&id);
            done(Err(format!(
                "the tab did not open: dummyPlane could not keep passkeys and print away from it ({why})"
            )));
        }
    });
    with_tab(&id_for_locks, |t| {
        t.locked_at_start = !locks.is_empty();
        t.own_lock = t.locked_at_start.then_some(0);
    });
    if locks.is_empty() {
        finish(Ok(String::new()));
    } else {
        count_held(&id_for_locks);
        lock_tab(id_for_locks, webview_for_locks, locks, finish);
    }
}

/// Hears whether a tab's locks are in place: the virtual authenticator's id, or why not.
type LockDone = Box<dyn FnOnce(Result<String, String>)>;
/// Hears whether a chain of CDP calls went through.
type StepsDone = Box<dyn FnOnce(Result<(), String>)>;

/// Adds `scripts` to every future document of the tab, in order, then turns on CDP WebAuthn with a virtual authenticator
/// (no passkey request of the tab reaches Windows); `then` hears whether all of it is in place.
fn lock_tab(tab: String, webview: ICoreWebView2, mut scripts: Vec<&'static str>, then: LockDone) {
    let turn = with_tab(&tab, |t| t.lock_turn);
    // Whichever step fails to start, `then` hears it once: the step's own handler holds it until then.
    let slot = Rc::new(RefCell::new(Some(then)));
    let fail = |slot: &Rc<RefCell<Option<LockDone>>>, why: String| {
        if let Some(then) = slot.borrow_mut().take() {
            then(Err(why));
        }
    };
    if scripts.is_empty() {
        let next = webview.clone();
        let held = slot.clone();
        let started = unsafe {
            webview.CallDevToolsProtocolMethod(
                &HSTRING::from("WebAuthn.enable"),
                &HSTRING::from(rules::WEBAUTHN_ENABLE),
                &CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |error, _| {
                    // Answered after the lock was undone: nothing more goes in.
                    if with_tab(&tab, |t| t.lock_turn) != turn {
                        return Ok(());
                    }
                    let Some(then) = held.borrow_mut().take() else {
                        return Ok(());
                    };
                    if let Err(err) = error {
                        then(Err(format!("WebAuthn.enable: {err}")));
                        return Ok(());
                    }
                    let last = Rc::new(RefCell::new(Some(then)));
                    let held = last.clone();
                    let frames = next.clone();
                    let started = next.CallDevToolsProtocolMethod(
                        &HSTRING::from("WebAuthn.addVirtualAuthenticator"),
                        &HSTRING::from(rules::VIRTUAL_AUTHENTICATOR),
                        &CallDevToolsProtocolMethodCompletedHandler::create(Box::new(
                            move |error, result: String| {
                                // Answered after the lock was undone: its frames are not locked either.
                                if with_tab(&tab, |t| t.lock_turn) != turn {
                                    return Ok(());
                                }
                                if let Some(then) = held.borrow_mut().take() {
                                    let id = serde_json::from_str::<Value>(&result)
                                        .ok()
                                        .and_then(|r| {
                                            r["authenticatorId"].as_str().map(String::from)
                                        })
                                        .filter(|id| !id.is_empty());
                                    match (error, id) {
                                        (Ok(()), Some(id)) => lock_frames(tab, frames, id, then),
                                        (Ok(()), None) => then(Err(
                                            "the virtual authenticator gave no id".to_string(),
                                        )),
                                        (Err(err), _) => {
                                            then(Err(format!("the virtual authenticator: {err}")))
                                        }
                                    }
                                }
                                Ok(())
                            },
                        )),
                    );
                    if let Err(err) = started
                        && let Some(then) = last.borrow_mut().take()
                    {
                        then(Err(format!("the virtual authenticator: {err}")));
                    }
                    Ok(())
                })),
            )
        };
        if let Err(err) = started {
            fail(&slot, format!("WebAuthn.enable: {err}"));
        }
        return;
    }
    let script = scripts.remove(0);
    let next = webview.clone();
    let held = slot.clone();
    let started = unsafe {
        webview.AddScriptToExecuteOnDocumentCreated(
            &HSTRING::from(script),
            &AddScriptToExecuteOnDocumentCreatedCompletedHandler::create(Box::new(
                move |error, script: String| {
                    if with_tab(&tab, |t| t.lock_turn) != turn {
                        // Answered after the lock was undone: this script goes too.
                        return next.RemoveScriptToExecuteOnDocumentCreated(&HSTRING::from(script));
                    }
                    if let Some(then) = held.borrow_mut().take() {
                        with_tab(&tab, |t| t.lock_scripts.push(script));
                        match error {
                            Ok(()) => lock_tab(tab, next, scripts, then),
                            Err(err) => then(Err(format!("a lock script: {err}"))),
                        }
                    }
                    Ok(())
                },
            )),
        )
    };
    if let Err(err) = started {
        fail(&slot, format!("a lock script: {err}"));
    }
}

/// Follows the frames and workers attached in a tab, from its start (`rules::Frames`): in a tab whose frames are locked
/// (`lock_frames`), each new one gets its lock.
fn watch_frames(tab: &str, webview: &ICoreWebView2) -> windows::core::Result<()> {
    let (id, on_frame) = (tab.to_string(), webview.clone());
    let mut token = Default::default();
    unsafe {
        webview
            .GetDevToolsProtocolEventReceiver(&HSTRING::from("Target.attachedToTarget"))?
            .add_DevToolsProtocolEventReceived(
                &DevToolsProtocolEventReceivedEventHandler::create(Box::new(move |_, args| {
                    let Some(args) = args else { return Ok(()) };
                    let mut parameters = PWSTR::null();
                    args.ParameterObjectAsJson(&mut parameters)?;
                    let parameters: Value =
                        serde_json::from_str(&text(parameters)).unwrap_or(Value::Null);
                    let Some(session) = parameters["sessionId"].as_str() else {
                        return Ok(());
                    };
                    let kind = parameters["targetInfo"]["type"]
                        .as_str()
                        .unwrap_or_default();
                    let parent = args
                        .cast::<ICoreWebView2DevToolsProtocolEventReceivedEventArgs2>()
                        .ok()
                        .and_then(|args| {
                            let mut parent = PWSTR::null();
                            args.SessionId(&mut parent).ok()?;
                            Some(text(parent)).filter(|parent| !parent.is_empty())
                        });
                    let locked = with_tab(&id, |t| {
                        t.frames.attached(session, parent, kind);
                        // Its document gets the lock's script: an undone lock cannot take that out.
                        t.left.1 |= t.late != Late::Not;
                        t.frames_locked
                    });
                    if locked == Some(true) {
                        lock_frame(&id, &on_frame, session, kind);
                    }
                    Ok(())
                })),
                &mut token,
            )?;
    }
    let id = tab.to_string();
    unsafe {
        webview
            .GetDevToolsProtocolEventReceiver(&HSTRING::from("Target.detachedFromTarget"))?
            .add_DevToolsProtocolEventReceived(
                &DevToolsProtocolEventReceivedEventHandler::create(Box::new(move |_, args| {
                    let Some(args) = args else { return Ok(()) };
                    let mut parameters = PWSTR::null();
                    args.ParameterObjectAsJson(&mut parameters)?;
                    let parameters: Value =
                        serde_json::from_str(&text(parameters)).unwrap_or(Value::Null);
                    if let Some(session) = parameters["sessionId"].as_str() {
                        with_tab(&id, |t| t.frames.gone(session));
                        tell_lock_waits(&id);
                    }
                    Ok(())
                })),
                &mut token,
            )
    }
}

/// From now on every frame and worker of the tab waits before its first script (`Target.setAutoAttach`, waiting) until
/// the host has put the passkey layer on it (`rules::frame_steps`), then runs. Those there already (a person's tab the
/// agent tools read before its lock) get the layer now, on the session they have: the browser does not tell them again.
/// `then` hears whether the wait is in place.
fn lock_frames(tab: String, webview: ICoreWebView2, authenticator: String, then: LockDone) {
    let there = with_tab(&tab, |t| {
        t.frames_locked = true;
        // Kept from now on: an undone lock takes it out with its domain.
        t.authenticator = Some(authenticator.clone());
        t.frames.known()
    });
    for (session, kind) in there.unwrap_or_default() {
        lock_frame(&tab, &webview, &session, &kind);
    }
    #[cfg(feature = "browser-check")]
    if super::check::loses_answer("tab:Target.setAutoAttach") {
        return;
    }
    let slot = Rc::new(RefCell::new(Some(then)));
    let held = slot.clone();
    let started = unsafe {
        webview.CallDevToolsProtocolMethod(
            &HSTRING::from("Target.setAutoAttach"),
            &HSTRING::from(tab_auto_attach()),
            &CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |error, _| {
                if let Some(then) = held.borrow_mut().take() {
                    then(
                        error
                            .map(|()| authenticator)
                            .map_err(|err| format!("Target.setAutoAttach: {err}")),
                    );
                }
                Ok(())
            })),
        )
    };
    if let Err(err) = started
        && let Some(then) = slot.borrow_mut().take()
    {
        then(Err(format!("Target.setAutoAttach: {err}")));
    }
}

/// Puts the passkey layer on one frame or worker, then lets it run. A frame whose layer fails, or has no answer, stays
/// waiting: it never runs a script, and its tab is closed if it is still there after a while (`count_held`).
fn lock_frame(tab: &str, webview: &ICoreWebView2, session: &str, kind: &str) {
    let (steps, resume) = rules::frame_steps(kind);
    #[cfg(feature = "browser-check")]
    let steps = super::check::frame_steps(steps);
    frame_step(tab, session, "attached");
    count_held(tab);
    let turn = with_tab(tab, |t| t.lock_turn).unwrap_or(0);
    let (id, again, target) = (tab.to_string(), webview.clone(), session.to_string());
    session_chain(
        (id.clone(), turn),
        webview.clone(),
        target.clone(),
        steps,
        Box::new(move |done| match done {
            Ok(()) => frame_released(&id, &target),
            Err(_) if resume => {
                // No frame: it runs all the same, so that it holds no page back.
                let released = (id.clone(), target.clone());
                session_chain(
                    (id, turn),
                    again,
                    target,
                    vec![("Runtime.runIfWaitingForDebugger", "{}")],
                    Box::new(move |_| frame_released(&released.0, &released.1)),
                );
            }
            Err(why) => {
                log::warn!("browser host: a frame's passkey layer failed ({why}): it stays waiting")
            }
        }),
    );
}

fn frame_released(tab: &str, session: &str) {
    with_tab(tab, |t| t.frames.released(session));
    tell_lock_waits(tab);
}

/// The tab's lock is whole once its own is in and no frame waits for one: a late lock then counts, and who waited is told.
fn tell_lock_waits(tab: &str) {
    let whole = with_tab(tab, |t| {
        if !t.frames.none_waits() || t.late == (Late::UnderWay { own: false }) {
            return None;
        }
        let began = std::mem::replace(&mut t.late, Late::Not) != Late::Not;
        if began {
            t.locked = true;
            t.barred = false;
            t.left = (0, false);
        }
        Some((
            began.then(|| t.webview.clone()),
            std::mem::take(&mut t.lock_waits),
        ))
    });
    let Some((began, waits)) = whole.flatten() else {
        return;
    };
    if let Some(shown) = began {
        // The document shown now gets the script layer too.
        unsafe {
            let _ = shown.ExecuteScript(
                &HSTRING::from(rules::AGENT_LOCKS),
                &ExecuteScriptCompletedHandler::create(Box::new(|_, _| Ok(()))),
            );
        }
        announce(tab);
    }
    for reply in waits {
        let _ = reply.send(Ok(()));
    }
}

/// A frame that came to a person's tab whose lock is whole does not answer. An agent worked there under that lock, and a
/// script of its may still be in the page: the lock stays, and the frame is held on. Agents get nothing more of the page
/// (`barred`), and the pane says so, until another is loaded there.
fn keep_lock(tab: &str) {
    let waits = with_tab(tab, |t| {
        t.frames.give_up();
        t.barred = true;
        std::mem::take(&mut t.lock_waits)
    });
    announce(tab);
    for reply in waits.unwrap_or_default() {
        let _ = reply.send(Err(BARRED.to_string()));
    }
}

/// A person's tab that cannot be locked whole goes back to being theirs, with what they typed in it: the act that asked is
/// refused, the lock is taken out of the tab and of every frame, and those that waited run. Agents get nothing of the page
/// shown (`barred`). What may be left in it, the pane says (`left`): a lock script in a document, or a frame that has not
/// answered yet.
fn undo_lock(tab: &str, why: &str) {
    let undone = with_tab(tab, |t| {
        t.lock_turn += 1;
        t.own_lock = None;
        t.late = Late::Not;
        t.frames_locked = false;
        t.barred = true;
        t.authenticator = None;
        let sessions: Vec<String> = t.frames.known().into_iter().map(|(s, _)| s).collect();
        for session in &sessions {
            t.frames.released(session);
        }
        (
            t.webview.clone(),
            sessions,
            std::mem::take(&mut t.lock_scripts),
            std::mem::take(&mut t.lock_waits),
        )
    });
    let Some((webview, sessions, scripts, waits)) = undone else {
        return;
    };
    for script in scripts {
        let gone =
            unsafe { webview.RemoveScriptToExecuteOnDocumentCreated(&HSTRING::from(script)) };
        if gone.is_err() {
            with_tab(tab, |t| t.left.1 = true);
        }
    }
    // New frames wait no more, then each target gives its authenticator back and runs.
    for (method, params) in rules::UNLOCK {
        undo_call(tab, &webview, None, method, params);
        for session in &sessions {
            undo_call(tab, &webview, Some(session), method, params);
        }
    }
    announce(tab);
    for reply in waits {
        let _ = reply.send(Err(why.to_string()));
    }
}

/// One call that takes a lock back. Not answered, it counts as left in the page (`Tab::left`); answered late, no more.
fn undo_call(
    tab: &str,
    webview: &ICoreWebView2,
    session: Option<&String>,
    method: &str,
    params: &str,
) {
    #[cfg(feature = "browser-check")]
    if session.is_some() && super::check::loses_answer(method) {
        with_tab(tab, |t| t.left.0 += 1);
        return;
    }
    let turn = with_tab(tab, |t| {
        t.left.0 += 1;
        t.lock_turn
    });
    let (id, of_frame) = (tab.to_string(), session.is_some());
    let done = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |error, _| {
        let settled = with_tab(&id, |t| {
            if Some(t.lock_turn) != turn {
                return false;
            }
            t.left.0 = t.left.0.saturating_sub(1);
            // A frame that is gone has nothing left; the tab itself has.
            t.left.1 |= error.is_err() && !of_frame;
            t.left.0 == 0
        });
        if settled == Some(true) {
            announce(&id);
        }
        Ok(())
    }));
    let (method, params) = (HSTRING::from(method), HSTRING::from(params));
    let started = unsafe {
        match session {
            Some(session) => webview.cast::<ICoreWebView2_11>().and_then(|webview| {
                webview.CallDevToolsProtocolMethodForSession(
                    &HSTRING::from(session.as_str()),
                    &method,
                    &params,
                    &done,
                )
            }),
            None => webview.CallDevToolsProtocolMethod(&method, &params, &done),
        }
    };
    if started.is_err() {
        with_tab(tab, |t| {
            t.left.0 = t.left.0.saturating_sub(1);
            t.left.1 = true;
        });
    }
}

/// The tab's own `Target.setAutoAttach`: its frames wait for the host. Only the check's control has them not wait.
fn tab_auto_attach() -> &'static str {
    #[cfg(feature = "browser-check")]
    if !super::check::frames_held() {
        return super::check::AUTO_ATTACH_FREE;
    }
    rules::AUTO_ATTACH_WAITING
}

/// The step of its lock a frame is at.
fn frame_step(tab: &str, session: &str, step: &'static str) {
    with_tab(tab, |t| t.frames.at(session, step));
    #[cfg(feature = "browser-check")]
    super::check::note_frame_step(session, step);
}

/// Counts the seconds the tab's frames wait for their lock, while one does. One that waited its time
/// (`rules::FRAME_LOCK_SECONDS`) ends an agent's tab: it is never let run without the lock, nor its page left loading for
/// good. A person's tab is kept, and is theirs alone again (`undo_lock`).
fn count_held(tab: &str) {
    let Some(app) = APP.get() else { return };
    if with_tab(tab, |t| std::mem::replace(&mut t.held_counted, true)) != Some(false) {
        return;
    }
    let (app, id) = (app.clone(), tab.to_string());
    let counts = std::thread::Builder::new()
        .name("browser-frames".into())
        .spawn(move || {
            loop {
                std::thread::sleep(Duration::from_secs(1));
                let (tell, told) = mpsc::channel();
                let tab = id.clone();
                let asked = app.run_on_main_thread(move || {
                    let _ = tell.send(held_tick(&tab));
                });
                if asked.is_err() || !told.recv().unwrap_or(false) {
                    return;
                }
            }
        });
    if counts.is_err() {
        with_tab(tab, |t| t.held_counted = false);
    }
}

/// One second more for the tab's waiting frames: whether to go on counting.
fn held_tick(tab: &str) -> bool {
    let held = with_tab(tab, |t| {
        let own = t.own_lock.as_mut().map(|waited| {
            *waited += 1;
            *waited
        });
        match (t.frames.tick(), own) {
            (_, Some(waited)) if waited >= rules::FRAME_LOCK_SECONDS => {
                rules::Held::TooLong("the tab's own")
            }
            (rules::Held::Nobody, Some(_)) => rules::Held::Waiting,
            (held, _) => held,
        }
    });
    match held {
        Some(rules::Held::Waiting) => true,
        Some(rules::Held::TooLong(step)) => {
            let what = with_tab(tab, |t| {
                t.held_counted = false;
                rules::silent(t.locked_at_start, t.locked)
            })
            .unwrap_or(rules::Silent::Close);
            log::warn!(
                "browser host: a passkey lock had no answer for {} s ({step}): {what:?}",
                rules::FRAME_LOCK_SECONDS
            );
            match what {
                rules::Silent::Close => close_later(tab, "frameHeld"),
                rules::Silent::Undo => undo_lock(tab, FRAME_SILENT),
                rules::Silent::Keep => {
                    keep_lock(tab);
                    // Others may still wait.
                    count_held(tab);
                }
            }
            false
        }
        Some(rules::Held::Nobody) => {
            with_tab(tab, |t| t.held_counted = false);
            false
        }
        None => false,
    }
}

/// CDP calls for one attached target, in order; `then` hears the first failure, or that all went.
fn session_chain(
    (tab, turn): (String, u32),
    webview: ICoreWebView2,
    session: String,
    mut steps: Vec<(&'static str, &'static str)>,
    then: StepsDone,
) {
    // The lock this was a part of was undone, or its tab is gone.
    if with_tab(&tab, |t| t.lock_turn) != Some(turn) {
        return;
    }
    if steps.is_empty() {
        return then(Ok(()));
    }
    let (method, params) = steps.remove(0);
    let webview11 = match webview.cast::<ICoreWebView2_11>() {
        Ok(webview11) => webview11,
        Err(err) => return then(Err(format!("{method}: {err}"))),
    };
    let slot = Rc::new(RefCell::new(Some(then)));
    let held = slot.clone();
    let next = (webview.clone(), session.clone());
    frame_step(&tab, &session, method);
    #[cfg(feature = "browser-check")]
    if super::check::loses_answer(method) {
        return;
    }
    let started = unsafe {
        webview11.CallDevToolsProtocolMethodForSession(
            &HSTRING::from(session.as_str()),
            &HSTRING::from(method),
            &HSTRING::from(params),
            &CallDevToolsProtocolMethodCompletedHandler::create(Box::new(
                move |error, _result: String| {
                    if let Some(then) = held.borrow_mut().take() {
                        #[cfg(feature = "browser-check")]
                        if error.is_ok() && method == "WebAuthn.addVirtualAuthenticator" {
                            note_frame_authenticator(&next.1, &_result);
                        }
                        #[cfg(feature = "browser-check")]
                        if error.is_ok() && steps.is_empty() {
                            super::check::note_frame_step(&next.1, "done");
                        }
                        match error {
                            Ok(()) => session_chain((tab, turn), next.0, next.1, steps, then),
                            Err(err) => then(Err(format!("{method}: {err}"))),
                        }
                    }
                    Ok(())
                },
            )),
        )
    };
    if let Err(err) = started
        && let Some(then) = slot.borrow_mut().take()
    {
        then(Err(format!("{method}: {err}")));
    }
}

// The check reads which virtual authenticator each frame and worker got (by its CDP session), to ask CDP whether it
// is still there (`authenticators`). The app keeps none: a frame's own goes with it.
#[cfg(feature = "browser-check")]
thread_local! {
    static FRAME_AUTHENTICATORS: RefCell<HashMap<String, String>> = RefCell::new(HashMap::new());
}

#[cfg(feature = "browser-check")]
fn note_frame_authenticator(session: &str, result: &str) {
    if let Some(id) = serde_json::from_str::<Value>(result)
        .ok()
        .and_then(|r| r["authenticatorId"].as_str().map(String::from))
    {
        FRAME_AUTHENTICATORS.with(|m| {
            let mut m = m.borrow_mut();
            if m.len() < 4096 {
                m.insert(session.to_string(), id);
            }
        });
    }
}

/// The check's own script in a page, by the host.
#[cfg(feature = "browser-check")]
pub(super) fn peek(tab: &str, js: &str, reply: Reply<String>) {
    let Some(webview) = with_tab(tab, |t| t.webview.clone()) else {
        let _ = reply.send(Err(format!("no tab {tab}")));
        return;
    };
    unsafe {
        let _ = webview.ExecuteScript(
            &HSTRING::from(js),
            &ExecuteScriptCompletedHandler::create(Box::new(move |_, result| {
                let _ = reply.send(Ok(result));
                Ok(())
            })),
        );
    }
}

/// The check's view of a tab's virtual authenticators: its own, and those of the frames and workers attached so far.
#[cfg(feature = "browser-check")]
pub(super) fn authenticators(tab: &str) -> Value {
    let main = with_tab(tab, |t| t.authenticator.clone()).flatten();
    let frames = FRAME_AUTHENTICATORS.with(|m| m.borrow().clone());
    json!({ "main": main, "frames": frames })
}

/// The check's list of the browser's processes, by id and kind (`COREWEBVIEW2_PROCESS_KIND`: 0 browser, 1 page, 2 utility,
/// 3 sandbox helper, 4 GPU): what it ends, by id, to see what a tab does when one of them goes.
#[cfg(feature = "browser-check")]
pub(super) fn processes() -> Result<Vec<(i32, i32)>, String> {
    let env = ui(|ui| match &ui.env {
        EnvState::Ready(env) => Some(env.clone()),
        _ => None,
    })
    .ok_or("no environment")?;
    unsafe {
        let infos = env
            .cast::<ICoreWebView2Environment8>()
            .and_then(|e| e.GetProcessInfos())
            .map_err(|e| e.to_string())?;
        let mut count = 0u32;
        infos.Count(&mut count).map_err(|e| e.to_string())?;
        let mut out = Vec::new();
        for i in 0..count {
            let info = infos.GetValueAtIndex(i).map_err(|e| e.to_string())?;
            let (mut pid, mut kind) = (0i32, COREWEBVIEW2_PROCESS_KIND::default());
            info.ProcessId(&mut pid).map_err(|e| e.to_string())?;
            info.Kind(&mut kind).map_err(|e| e.to_string())?;
            out.push((pid, kind.0));
        }
        Ok(out)
    }
}

/// Closes a tab later on the UI thread (never from inside one of its own handlers), after the event in hand, saying why in the `closed` event (`"lockGone"`, `"pageFailed"`, `"frameHeld"`): the pane tells
/// the person.
fn close_later(tab: &str, why: &'static str) {
    let Some(app) = APP.get() else { return };
    let tab = tab.to_string();
    let _ = app.run_on_main_thread(move || {
        let _ = close_with(&tab, Some(why));
    });
}

/// `verify_lock`, asked once more when the first answer is no (a navigation being swapped can fail one call).
fn verify_twice(tab: &str, then: Box<dyn FnOnce(bool)>) {
    let id = tab.to_string();
    verify_lock(
        tab,
        Box::new(move |holds| {
            if holds {
                then(true)
            } else {
                verify_lock(&id, then)
            }
        }),
    );
}

/// Whether a locked tab's virtual authenticator still answers (`WebAuthn.getCredentials` with its id): `then` hears it.
/// A tab with none, or whose view is gone, does not.
fn verify_lock(tab: &str, then: Box<dyn FnOnce(bool)>) {
    let Some((webview, Some(authenticator))) =
        with_tab(tab, |t| (t.webview.clone(), t.authenticator.clone()))
    else {
        return then(false);
    };
    let slot = Rc::new(RefCell::new(Some(then)));
    let held = slot.clone();
    let params = json!({ "authenticatorId": authenticator }).to_string();
    let started = unsafe {
        webview.CallDevToolsProtocolMethod(
            &HSTRING::from("WebAuthn.getCredentials"),
            &HSTRING::from(params),
            &CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |error, _| {
                if let Some(then) = held.borrow_mut().take() {
                    then(error.is_ok());
                }
                Ok(())
            })),
        )
    };
    if started.is_err()
        && let Some(then) = slot.borrow_mut().take()
    {
        then(false);
    }
}

/// Before an agent's act or move in a tab: a locked tab's virtual authenticator must still answer, else the tab is closed
/// and the act refused; a tab not yet locked (a person's) is locked now, in every document from now on, in the one
/// shown, and in each frame, and the person is told by the pane (`locked` in its state). One lock at a time: a call that
/// comes while it goes in waits for it, and none is answered yes while a frame still waits for its own. A person's tab
/// that cannot be locked whole is theirs again as before, and the act refused (`undo_lock`).
pub fn lock_now(tab: &str, reply: Reply<()>) {
    let Some((webview, locked, late)) = with_tab(tab, |t| (t.webview.clone(), t.locked, t.late))
    else {
        let _ = reply.send(Err(format!("no tab {tab}")));
        return;
    };
    let id = tab.to_string();
    if locked {
        return verify_twice(
            tab,
            Box::new(move |holds| {
                // The bar may have come down while it was asked.
                let whole = with_tab(&id, |t| t.locked && !t.barred).unwrap_or(false);
                if holds && !whole {
                    let _ = reply.send(Err(BARRED.to_string()));
                } else if holds {
                    with_tab(&id, |t| t.lock_waits.push(reply));
                    tell_lock_waits(&id);
                } else {
                    log::warn!(
                        "browser host: a locked tab's virtual authenticator is gone: the tab is closed"
                    );
                    close_later(&id, "lockGone");
                    let _ = reply.send(Err(LOCK_GONE.to_string()));
                }
            }),
        );
    }
    with_tab(tab, |t| t.lock_waits.push(reply));
    if late != Late::Not {
        return;
    }
    // The tab is an agent's to work in from here: nothing is picked in it any more.
    stop_pick(tab);
    let turn = with_tab(tab, |t| {
        t.late = Late::UnderWay { own: false };
        t.own_lock = Some(0);
        t.barred = true;
        t.lock_turn
    });
    count_held(tab);
    lock_tab(
        id.clone(),
        webview,
        vec![rules::AGENT_LOCKS],
        Box::new(move |own| {
            // Answered after the lock was undone: nothing of it counts any more.
            if with_tab(&id, |t| t.lock_turn) != turn {
                return;
            }
            match own {
                Ok(authenticator) => {
                    with_tab(&id, |t| {
                        t.authenticator = Some(authenticator);
                        t.own_lock = None;
                        t.late = Late::UnderWay { own: true };
                    });
                    // The act waits for the frames that were there: each has its lock first.
                    tell_lock_waits(&id);
                }
                Err(why) => {
                    log::warn!("browser host: a person's tab could not be locked ({why})");
                    undo_lock(&id, &format!("{NOT_LOCKED} ({why})"));
                }
            }
        }),
    );
}

/// Why an agent's act did not run in a tab whose locks are gone or could not go in.
pub const LOCK_GONE: &str = "dummyPlane closed this tab: its passkey lock no longer answered. Open a new tab with browser_open.";
pub const FRAME_SILENT: &str = "dummyPlane did not do this: a part of the page did not answer in time, so passkeys and Windows Hello could not be kept away from it first. The tab is the person's alone again, as it was. Try once more later, or open the page in a tab of your own with browser_open.";
/// Why an agent gets nothing of a person's tab while its lock goes in, or after it was undone.
pub const BARRED: &str = "dummyPlane did not do this: this tab is not locked against passkeys and Windows Hello for you, so nothing of it is yours to read or use now. Open the page in a tab of your own with browser_open, or try again once it has loaded anew.";
pub const NOT_LOCKED: &str = "dummyPlane did not do this: it could not keep passkeys, Windows Hello, print and payment away from this tab first.";

/// A window a locked tab's page opens: refused as a window (`window.open` answers null), and its public address opened
/// in a fresh tab of the chat, locked before its first page, with no link back to the opener. The address is the page's
/// choice, so the load is the page's: the proxy's own resolver is asked first, off the UI thread, and a name that
/// answers on this PC or a private network opens nothing; the load then goes with the opener's page as its Referer and
/// is not marked as anyone's start, so the proxy judges it as the opener's page.
fn open_fresh_popup(spec: Spec, uri: &str, referer: String) {
    let Some(url) = rules::popup_target(uri) else {
        return;
    };
    let Some((host, port)) = reqwest::Url::parse(&url)
        .ok()
        .and_then(|u| Some((u.host_str()?.to_string(), u.port_or_known_default()?)))
    else {
        return;
    };
    let (Some(health), Some(app)) = (ui(|ui| ui.proxy.as_ref().map(|p| p.health())), APP.get())
    else {
        return;
    };
    let app = app.clone();
    let _ = std::thread::Builder::new()
        .name("browser-popup-verdict".into())
        .spawn(move || {
            if health.local_verdict(&host, port) != Some(false) {
                log::debug!("browser host: a pop-up to this PC, a private network or no address opened nothing");
                return;
            }
            let _ = app.run_on_main_thread(move || {
                let Some(env) = ui(|ui| match &ui.env {
                    EnvState::Ready(env) => Some(env.clone()),
                    _ => None,
                }) else {
                    return;
                };
                make_tab(
                    &env,
                    spec,
                    Box::new(move |result| {
                        if let Ok((id, webview)) = result {
                            with_tab(&id, |t| t.loading = true);
                            navigate_from(&webview, &url, &referer);
                        }
                    }),
                );
            });
        });
}

/// Loads `url` in a view as a page's load would go: with `referer` (the opener's page) as its Referer. Where the view
/// cannot send it so, a plain load; neither is marked as the person's or an agent's start.
fn navigate_from(webview: &ICoreWebView2, url: &str, referer: &str) {
    let referer: String = referer.chars().filter(|c| !c.is_control()).collect();
    let headers = if referer.is_empty() {
        String::new()
    } else {
        format!("Referer: {referer}")
    };
    let sent = unsafe {
        webview.cast::<ICoreWebView2_2>().and_then(|w2| {
            let env: ICoreWebView2Environment2 = w2.Environment()?.cast()?;
            let request = env.CreateWebResourceRequest(
                &HSTRING::from(url),
                &HSTRING::from("GET"),
                None,
                &HSTRING::from(headers),
            )?;
            w2.NavigateWithWebResourceRequest(&request)
        })
    };
    if sent.is_err() {
        unsafe {
            let _ = webview.Navigate(&HSTRING::from(url));
        }
    }
}

/// The page never reaches the app: no messages, no host objects, no DevTools, no native dialogs, every permission
/// denied. What the page does is told through events.
fn wire(
    id: &str,
    webview: &ICoreWebView2,
    controller: &ICoreWebView2Controller,
) -> windows::core::Result<()> {
    let mut token = Default::default();
    watch_frames(id, webview)?;
    super::pick::listen(id, webview)?;
    unsafe {
        let settings = webview.Settings()?;
        settings.SetIsWebMessageEnabled(false)?;
        settings.SetAreHostObjectsAllowed(false)?;
        settings.SetAreDevToolsEnabled(false)?;
        settings.SetAreDefaultScriptDialogsEnabled(false)?;
        settings.SetIsStatusBarEnabled(false)?;
        // Nothing typed into a page is kept or offered by the browser: no "save password", no autofill.
        let settings4 = settings.cast::<ICoreWebView2Settings4>()?;
        settings4.SetIsPasswordAutosaveEnabled(false)?;
        settings4.SetIsGeneralAutofillEnabled(false)?;
        // The check's pages are its own: no reputation lookup sends their addresses out of the PC.
        #[cfg(feature = "browser-check")]
        settings
            .cast::<ICoreWebView2Settings8>()?
            .SetIsReputationCheckingRequired(false)?;

        // WebRTC sends UDP straight to any address, past the proxy: off on every page that is not itself local.
        if let Some(script) = webrtc_script() {
            webview.AddScriptToExecuteOnDocumentCreated(
                &HSTRING::from(script),
                &AddScriptToExecuteOnDocumentCreatedCompletedHandler::create(Box::new(|_, _| {
                    Ok(())
                })),
            )?;
        }
        webview.AddScriptToExecuteOnDocumentCreated(
            &HSTRING::from(DOC_MARK),
            &AddScriptToExecuteOnDocumentCreatedCompletedHandler::create(Box::new(|_, _| Ok(()))),
        )?;

        let tab = id.to_string();
        webview.add_NavigationStarting(
            &NavigationStartingEventHandler::create(Box::new(move |_, args| {
                if let Some(args) = args
                    && guarded("a navigation", || on_navigation_starting(&tab, &args)).is_err()
                {
                    // Not judged: not taken.
                    args.SetCancel(true)?;
                }
                refresh(&tab, Some(true));
                Ok(())
            })),
            &mut token,
        )?;
        // The documents a tab asks for, each hop of a redirect included, are looked at before the request is made: one for
        // this PC or a private network, from a chain that began at a public address, is answered here and never sent.
        // (Cancelling the navigation alone stops the page from committing, not the request.)
        match webview.cast::<ICoreWebView2_22>() {
            Ok(w22) => w22.AddWebResourceRequestedFilterWithRequestSourceKinds(
                &HSTRING::from("*"),
                COREWEBVIEW2_WEB_RESOURCE_CONTEXT_DOCUMENT,
                COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_DOCUMENT,
            )?,
            Err(_) => webview.AddWebResourceRequestedFilter(
                &HSTRING::from("*"),
                COREWEBVIEW2_WEB_RESOURCE_CONTEXT_DOCUMENT,
            )?,
        }
        let tab = id.to_string();
        webview.add_WebResourceRequested(
            &WebResourceRequestedEventHandler::create(Box::new(move |sender, args| {
                let (Some(sender), Some(args)) = (sender, args) else {
                    return Ok(());
                };
                // Fail closed: whatever fails or panics in the filter stops the tab's navigation.
                if guarded("a document request", || {
                    on_document_request(&tab, &sender, &args)
                })
                .is_err()
                {
                    log::warn!(
                        "browser host: the document filter failed; the navigation is stopped"
                    );
                    sender.Stop()?;
                }
                Ok(())
            })),
            &mut token,
        )?;
        let frames_tab = id.to_string();
        webview.add_FrameNavigationStarting(
            &NavigationStartingEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                let mut uri = PWSTR::null();
                args.Uri(&mut uri)?;
                if let Some(key) = start_key(&text(uri)) {
                    with_tab(&frames_tab, |t| {
                        t.frame_loads
                            .retain(|(_, at)| at.elapsed() < FRAME_LOAD_WAIT);
                        if t.frame_loads.len() < MOST_FRAME_LOADS {
                            t.frame_loads.push((key, Instant::now()));
                        } else {
                            // Too many to tell apart: none of the tab's next loads is vouched for.
                            t.vouched = None;
                        }
                    });
                }
                Ok(())
            })),
            &mut token,
        )?;
        let loading_tab = id.to_string();
        let tab = id.to_string();
        webview.add_ContentLoading(
            &ContentLoadingEventHandler::create(Box::new(move |_, args| {
                // Another document than the one a lock was taken out of (a move within a page raises none): nothing is left
                // of it, and agents may ask again.
                let Some(args) = args else { return Ok(()) };
                let mut navigation = 0u64;
                args.NavigationId(&mut navigation)?;
                stop_pick(&loading_tab);
                with_tab(&loading_tab, |t| {
                    // The frames of the document before are gone, with their loads.
                    t.frame_loads.clear();
                    if t.barred && t.late == Late::Not && t.fresh == Some(navigation) {
                        t.barred = false;
                        t.left = (0, false);
                    }
                });
                Ok(())
            })),
            &mut token,
        )?;
        webview.add_NavigationCompleted(
            &NavigationCompletedEventHandler::create(Box::new(move |_, args| {
                // The navigation is over: its marks for the proxy go.
                if let Some(args) = args {
                    let mut navigation = 0u64;
                    if args.NavigationId(&mut navigation).is_ok() {
                        lock_starts().end(&tab, navigation);
                        with_tab(&tab, |t| {
                            if t.nav_start.as_ref().is_some_and(|(n, _, _)| *n == navigation) {
                                t.nav_start = None;
                            }
                            // A step to a page kept in memory asks for nothing.
                            t.vouched.take_if(|(_, n, _)| *n == navigation);
                        });
                    }
                }
                refresh(&tab, Some(false));
                // A locked tab's virtual authenticator must have followed the page (another process included).
                if with_tab(&tab, |t| t.locked).unwrap_or(false) {
                    let id = tab.clone();
                    verify_twice(
                        &tab,
                        Box::new(move |holds| {
                            if !holds {
                                log::warn!("browser host: a locked tab lost its virtual authenticator: it is closed");
                                close_later(&id, "lockGone");
                            }
                        }),
                    );
                }
                Ok(())
            })),
            &mut token,
        )?;
        // A locked tab whose own page or browser process ended is closed: its locks are not shown to come back with a new
        // one. A GPU or utility restart, or a page that is only slow to answer, closes nothing.
        let tab = id.to_string();
        webview.add_ProcessFailed(
            &ProcessFailedEventHandler::create(Box::new(move |_, args| {
                let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND::default();
                let read = args.is_some_and(|args| args.ProcessFailedKind(&mut kind).is_ok());
                if read
                    && rules::closes_locked_tab(kind.0)
                    && with_tab(&tab, |t| t.locked).unwrap_or(false)
                {
                    log::warn!(
                        "browser host: a locked tab's page process failed: the tab is closed"
                    );
                    close_later(&tab, "pageFailed");
                }
                Ok(())
            })),
            &mut token,
        )?;
        let tab = id.to_string();
        webview.add_SourceChanged(
            &SourceChangedEventHandler::create(Box::new(move |_, _| {
                refresh(&tab, None);
                Ok(())
            })),
            &mut token,
        )?;
        let tab = id.to_string();
        webview.add_DocumentTitleChanged(
            &DocumentTitleChangedEventHandler::create(Box::new(move |_, _| {
                refresh(&tab, None);
                Ok(())
            })),
            &mut token,
        )?;
        let tab = id.to_string();
        webview.add_HistoryChanged(
            &HistoryChangedEventHandler::create(Box::new(move |_, _| {
                refresh(&tab, None);
                Ok(())
            })),
            &mut token,
        )?;
        // window.close(): the tab goes, once the page's own event has returned.
        let tab = id.to_string();
        webview.add_WindowCloseRequested(
            &WindowCloseRequestedEventHandler::create(Box::new(move |_, _| {
                let tab = tab.clone();
                if let Some(app) = APP.get() {
                    let _ = app.run_on_main_thread(move || {
                        let _ = close(&tab);
                    });
                }
                Ok(())
            })),
            &mut token,
        )?;

        let tab = id.to_string();
        webview.add_PermissionRequested(
            &PermissionRequestedEventHandler::create(Box::new(move |_, args| {
                let _ = &tab;
                if let Some(args) = args {
                    args.SetState(COREWEBVIEW2_PERMISSION_STATE_DENY)?;
                }
                Ok(())
            })),
            &mut token,
        )?;

        let tab = id.to_string();
        webview.add_ScriptDialogOpening(
            &ScriptDialogOpeningEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                guarded("a page's dialog", || on_dialog(&tab, args))
            })),
            &mut token,
        )?;

        // A page's HTTP sign-in (Basic, Digest, NTLM, Negotiate, a proxy's) never opens the system's bare prompt: it is
        // refused in a tab an agent works in and asked inside the app in the person's (`on_auth`). Without this event
        // the tab does not open.
        let tab = id.to_string();
        webview
            .cast::<ICoreWebView2_10>()?
            .add_BasicAuthenticationRequested(
                &BasicAuthenticationRequestedEventHandler::create(Box::new(move |_, args| {
                    let Some(args) = args else { return Ok(()) };
                    let answered = guarded("a sign-in request", || on_auth(&tab, &args));
                    if answered.is_err() {
                        // Whatever failed, the request is not let through bare.
                        args.SetCancel(true)?;
                    }
                    Ok(())
                })),
                &mut token,
            )?;

        // A client certificate asked in a tab an agent works in: cancelled, so no system list of the person's
        // certificates opens for it. In the person's tab the browser's own choice stays.
        let tab = id.to_string();
        webview
            .cast::<ICoreWebView2_5>()?
            .add_ClientCertificateRequested(
                &ClientCertificateRequestedEventHandler::create(Box::new(move |_, args| {
                    let Some(args) = args else { return Ok(()) };
                    let agents_tab =
                        with_tab(&tab, |t| t.opened_by_agent && !t.taken).unwrap_or(true);
                    if agents_tab {
                        args.SetCancel(true)?;
                        #[cfg(feature = "browser-check")]
                        eprintln!("[cert] cancelled in an agent's tab");
                    }
                    Ok(())
                })),
                &mut token,
            )?;

        // A page's screen share (getDisplayMedia) in a tab an agent works in: cancelled, so no picker of the person's
        // screens and windows opens for it. In the person's tab the browser's own picker stays.
        let tab = id.to_string();
        webview
            .cast::<ICoreWebView2_27>()?
            .add_ScreenCaptureStarting(
                &ScreenCaptureStartingEventHandler::create(Box::new(move |_, args| {
                    let Some(args) = args else { return Ok(()) };
                    let agents_tab =
                        with_tab(&tab, |t| t.opened_by_agent && !t.taken).unwrap_or(true);
                    if agents_tab {
                        args.SetCancel(true)?;
                    }
                    Ok(())
                })),
                &mut token,
            )?;

        let tab = id.to_string();
        webview.add_NewWindowRequested(
            &NewWindowRequestedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                guarded("a new window", || on_new_window(&tab, args))
            })),
            &mut token,
        )?;

        // A page cannot start another program: a link to `mailto:`, `ms-settings:`, `steam:`... is cancelled, and
        // nothing is asked.
        if let Ok(webview18) = webview.cast::<ICoreWebView2_18>() {
            let mut external = Default::default();
            webview18.add_LaunchingExternalUriScheme(
                &LaunchingExternalUriSchemeEventHandler::create(Box::new(|_, args| {
                    if let Some(args) = args {
                        args.SetCancel(true)?;
                        #[cfg(feature = "browser-check")]
                        {
                            let mut uri = PWSTR::null();
                            args.Uri(&mut uri)?;
                            eprintln!("[external] cancelled {}", text(uri));
                        }
                    }
                    Ok(())
                })),
                &mut external,
            )?;
        }

        if let Ok(webview4) = webview.cast::<ICoreWebView2_4>() {
            let tab = id.to_string();
            webview4.add_DownloadStarting(
                &DownloadStartingEventHandler::create(Box::new(move |_, args| {
                    let Some(args) = args else { return Ok(()) };
                    guarded("a download", || on_download(&tab, args))
                })),
                &mut token,
            )?;
        }

        // The keys the app keeps for itself are taken from the page.
        let tab = id.to_string();
        controller.add_AcceleratorKeyPressed(
            &AcceleratorKeyPressedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                let mut kind = COREWEBVIEW2_KEY_EVENT_KIND::default();
                args.KeyEventKind(&mut kind)?;
                let mut key = 0u32;
                args.VirtualKey(&mut key)?;
                let held = |vk: i32| GetKeyState(vk) < 0;
                let (ctrl, shift, alt) = (held(0x11), held(0x10), held(0x12));
                // Down on the keyboard itself: a key an agent's call sends the page (`Input.dispatchKeyEvent`) is not.
                let pressed = GetAsyncKeyState(key as i32) < 0;
                #[cfg(feature = "browser-check")]
                super::check::note_key(key, pressed);
                if key == VK_ESCAPE && is_picking(&tab) {
                    // The page does not hear of it.
                    args.SetHandled(true)?;
                    if kind == COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN {
                        end_pick(&tab, super::pick::Ended::Cancelled);
                    }
                } else if let Some(action) = rules::history_key(key, ctrl, alt).filter(|_| pressed)
                {
                    // The person's own key, which no page can press: the same as the toolbar's button.
                    args.SetHandled(true)?;
                    if (kind == COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN
                        || kind == COREWEBVIEW2_KEY_EVENT_KIND_SYSTEM_KEY_DOWN)
                        && let Some(app) = APP.get()
                    {
                        let tab = tab.clone();
                        let _ = app.run_on_main_thread(move || {
                            let _ = history(&tab, action, false);
                        });
                    }
                } else if rules::is_app_shortcut(key, ctrl, alt) {
                    args.SetHandled(true)?;
                    let down = kind == COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN
                        || kind == COREWEBVIEW2_KEY_EVENT_KIND_SYSTEM_KEY_DOWN;
                    if down && let Some(thread_id) = thread_of(&tab) {
                        emit(json!({
                            "kind": "shortcut", "tabId": tab, "threadId": thread_id,
                            "key": rules::key_name(key), "ctrl": ctrl, "shift": shift, "alt": alt,
                        }));
                    }
                }
                Ok(())
            })),
            &mut token,
        )?;
        for focused in [true, false] {
            let tab = id.to_string();
            let handler = FocusChangedEventHandler::create(Box::new(move |_, _| {
                if let Some(thread_id) = thread_of(&tab) {
                    emit(
                        json!({ "kind": "focus", "tabId": tab, "threadId": thread_id, "focused": focused }),
                    );
                }
                Ok(())
            }));
            if focused {
                controller.add_GotFocus(&handler, &mut token)?;
            } else {
                controller.add_LostFocus(&handler, &mut token)?;
            }
        }
        // Tab at the page's last control would move focus out of the view, into nothing: it stays in the page.
        controller.add_MoveFocusRequested(
            &MoveFocusRequestedEventHandler::create(Box::new(|_, args| {
                if let Some(args) = args {
                    args.SetHandled(true)?;
                }
                Ok(())
            })),
            &mut token,
        )?;
    }
    Ok(())
}

/// Each document's own mark, set before any of its scripts: an agent's act checks it in the same step as it acts, so a
/// page that changed since it was judged makes the act fail (src/mcp/browserTools.ts).
const DOC_MARK: &str = r#"(()=>{try{const b=new Uint8Array(16);crypto.getRandomValues(b);Object.defineProperty(window,'__dpDoc',{value:Array.from(b,x=>x.toString(16).padStart(2,'0')).join(''),configurable:false,writable:false,enumerable:false})}catch(e){}})()"#;

/// Second layer after the profile's own WebRTC policy (`write_profile_prefs`): WebRTC sends UDP straight to any
/// address, past the proxy, so it is stripped from every document except a top page (no opener) whose host is exactly
/// `localhost`, `127.0.0.1` or `[::1]`. A window the page opens is handed back stripped (`window.open` is wrapped,
/// non-configurable and non-writable), whatever its document is until it loads; in a locked tab it is handed back
/// locked too (`__dpLock`, agent-locks.js), though a locked tab's pop-up opens as a fresh tab and `open` gives null.
const NO_RTC: &str = r#"(()=>{
const names=['RTCPeerConnection','webkitRTCPeerConnection','RTCDataChannel','RTCIceCandidate','RTCSessionDescription','RTCRtpSender','RTCRtpReceiver','RTCRtpTransceiver','RTCDtlsTransport','RTCIceTransport','RTCSctpTransport','RTCSessionDescription','RTCPeerConnectionIceEvent','RTCDataChannelEvent'];
const strip=(w)=>{try{for(const k of names){try{Object.defineProperty(w,k,{value:undefined,configurable:false,writable:false})}catch(e){}}}catch(e){}};
let top=false;try{top=(window.top===window&&!window.opener)}catch(e){}
const h=location.hostname;
const here=top&&(location.protocol==='http:'||location.protocol==='https:')&&(h==='localhost'||h==='127.0.0.1'||h==='[::1]');
if(here)return;
strip(window);
const open=window.open;
const wrapped={open(){const w=open.apply(this,arguments);if(w){strip(w);try{const l=window.__dpLock;if(typeof l==='function')l(w)}catch(e){}}return w}}.open;
try{Object.defineProperty(window,'open',{value:wrapped,configurable:false,writable:false})}catch(e){}
})()"#;

/// The script that strips WebRTC, or nothing (the check measures the profile's policy alone).
fn webrtc_script() -> Option<&'static str> {
    #[cfg(feature = "browser-check")]
    if std::env::var("BROWSER_CHECK_NO_SCRIPT").is_ok_and(|v| v == "1") {
        return None;
    }
    Some(NO_RTC)
}

fn on_dialog(
    tab: &str,
    args: ICoreWebView2ScriptDialogOpeningEventArgs,
) -> windows::core::Result<()> {
    let (message, default_text, kind) = unsafe {
        let (mut message, mut default_text) = (PWSTR::null(), PWSTR::null());
        args.Message(&mut message)?;
        args.DefaultText(&mut default_text)?;
        let mut kind = COREWEBVIEW2_SCRIPT_DIALOG_KIND::default();
        args.Kind(&mut kind)?;
        (text(message), text(default_text), kind)
    };
    // Kept open until the person answers: the page waits under the deferral.
    let deferral = unsafe { args.GetDeferral()? };
    let kind_name = match kind {
        COREWEBVIEW2_SCRIPT_DIALOG_KIND_CONFIRM => "confirm",
        COREWEBVIEW2_SCRIPT_DIALOG_KIND_PROMPT => "prompt",
        COREWEBVIEW2_SCRIPT_DIALOG_KIND_BEFOREUNLOAD => "beforeunload",
        _ => "alert",
    };
    let dialog_id = next("d");
    stop_pick(tab);
    let thread_id = with_tab(tab, |t| {
        t.dialogs
            .insert(dialog_id.clone(), (args.clone(), deferral.clone()));
        t.thread_id.clone()
    });
    match thread_id {
        Some(thread_id) => emit(json!({
            "kind": "dialog", "tabId": tab, "threadId": thread_id,
            "dialog": { "dialogId": dialog_id, "kind": kind_name, "message": message, "defaultText": default_text },
        })),
        None => unsafe { deferral.Complete()? },
    }
    Ok(())
}

pub fn answer_dialog(
    tab: &str,
    dialog_id: &str,
    accept: bool,
    text: Option<String>,
) -> Result<(), String> {
    let (args, deferral, thread_id) = with_tab(tab, |t| {
        t.dialogs
            .remove(dialog_id)
            .map(|(a, d)| (a, d, t.thread_id.clone()))
    })
    .ok_or_else(|| format!("no tab {tab}"))?
    .ok_or_else(|| format!("no dialog {dialog_id}"))?;
    unsafe {
        if let Some(text) = text {
            let _ = args.SetResultText(&HSTRING::from(text));
        }
        if accept {
            let _ = args.Accept();
        }
        let _ = deferral.Complete();
    }
    emit(
        json!({ "kind": "dialogClosed", "tabId": tab, "threadId": thread_id, "dialogId": dialog_id }),
    );
    Ok(())
}

/// The document filter (`WebResourceRequested`): a document of this PC or a private network, asked from a chain that
/// began at a public address, is answered here (403) and never sent. The person's own load gets its token (`carry_token`).
fn on_document_request(
    tab: &str,
    sender: &ICoreWebView2,
    args: &ICoreWebView2WebResourceRequestedEventArgs,
) -> windows::core::Result<()> {
    carry_token(tab, args)?;
    unsafe {
        let mut uri = PWSTR::null();
        args.Request()?.Uri(&mut uri)?;
        let uri = text(uri);
        let started_local = with_tab(tab, |t| t.chain_local).unwrap_or(true);
        if rules::redirect_allowed(started_local, rules::is_local_url(&uri)) {
            return Ok(());
        }
        log::debug!(
            "browser host: a document request to this PC from a public chain was answered here"
        );
        #[cfg(feature = "browser-check")]
        eprintln!("[refused-here] {uri}");
        let environment = sender.cast::<ICoreWebView2_2>()?.Environment()?;
        let response = environment.CreateWebResourceResponse(
            None,
            403,
            &HSTRING::from("Refused"),
            &HSTRING::from(format!(
                "Content-Type: text/html\r\n{REFUSAL_POLICY}\r\nCache-Control: no-store"
            )),
        )?;
        args.SetResponse(&response)?;
        Ok(())
    }
}

/// A handler's work kept from unwinding into WebView2: a panic across its callback would end the app. A panic is logged
/// and answered as an error, which the handler turns into a refusal.
fn guarded(
    what: &str,
    work: impl FnOnce() -> windows::core::Result<()>,
) -> windows::core::Result<()> {
    std::panic::catch_unwind(std::panic::AssertUnwindSafe(work)).unwrap_or_else(|_| {
        log::error!("browser host: handling {what} failed; it is refused");
        Err(windows::core::Error::from(E_FAIL))
    })
}

/// A page asks for a sign-in by HTTP. In a tab an agent works in, either profile, it is cancelled and the agent's tools
/// are told (`authRefused`); in the person's tab the person is asked inside the app (`auth`), naming the site, under the
/// event's deferral, until `answer_auth`, a new load or the tab's close.
fn on_auth(
    tab: &str,
    args: &ICoreWebView2BasicAuthenticationRequestedEventArgs,
) -> windows::core::Result<()> {
    let (uri, challenge) = unsafe {
        let (mut uri, mut challenge) = (PWSTR::null(), PWSTR::null());
        args.Uri(&mut uri)?;
        args.Challenge(&mut challenge)?;
        (text(uri), text(challenge))
    };
    let origin = super::origin_of(&uri);
    let scheme = rules::auth_scheme(&challenge);
    let judged = with_tab(tab, |t| {
        let agents_tab = t.opened_by_agent && !t.taken;
        let page_origin = super::origin_of(&t.url).unwrap_or_default();
        let answer = rules::sign_in(
            agents_tab,
            origin.as_deref(),
            &t.auth_cancelled,
            t.auths.len(),
        );
        (agents_tab, t.thread_id.clone(), answer, page_origin)
    });
    let Some((agents_tab, thread_id, answer, page_origin)) = judged else {
        unsafe { args.SetCancel(true)? };
        return Ok(());
    };
    let origin = origin.unwrap_or_default();
    if answer == rules::SignIn::Refuse {
        unsafe { args.SetCancel(true)? };
        #[cfg(feature = "browser-check")]
        eprintln!("[auth] cancelled {origin} {scheme} agents_tab={agents_tab}");
        if agents_tab {
            emit(
                json!({ "kind": "authRefused", "tabId": tab, "threadId": thread_id, "origin": origin, "scheme": scheme }),
            );
        }
        return Ok(());
    }
    let deferral = unsafe { args.GetDeferral()? };
    let auth_id = next("a");
    let pending = PendingAuth {
        args: args.clone(),
        deferral,
        origin,
        scheme,
        page_origin,
        uri,
    };
    let asked = pending.json(&auth_id);
    let kept = with_tab(tab, |t| t.auths.insert(auth_id.clone(), pending));
    stop_pick(tab);
    if kept.is_none() {
        // The tab went meanwhile: the request ends refused.
        unsafe { args.SetCancel(true)? };
        return Ok(());
    }
    #[cfg(feature = "browser-check")]
    eprintln!(
        "[auth] asked {} {scheme}",
        asked["origin"].as_str().unwrap_or_default()
    );
    emit(json!({ "kind": "auth", "tabId": tab, "threadId": thread_id, "auth": asked }));
    Ok(())
}

/// The sign-in requests of a tab waiting for the person, as the `auth` event said them (no answer is in them).
pub fn auth_pending(tab: &str) -> Vec<Value> {
    with_tab(tab, |t| {
        let mut asked: Vec<_> = t.auths.iter().map(|(id, auth)| auth.json(id)).collect();
        asked.sort_by(|a, b| a["authId"].as_str().cmp(&b["authId"].as_str()));
        asked
    })
    .unwrap_or_default()
}

/// The person's answer to a sign-in request: a user name and password for this request alone, or `None` to cancel it
/// (and the site is not asked again in this load). Nothing of the answer is kept or logged.
pub fn answer_auth(
    tab: &str,
    auth_id: &str,
    credentials: Option<(String, String)>,
) -> Result<(), String> {
    let cancel = credentials.is_none();
    let (pending, thread_id) = with_tab(tab, |t| {
        let pending = t.auths.remove(auth_id)?;
        if cancel {
            t.auth_cancelled.insert(pending.origin.clone());
        }
        Some((pending, t.thread_id.clone()))
    })
    .ok_or_else(|| format!("no tab {tab}"))?
    .ok_or_else(|| format!("no sign-in request {auth_id}"))?;
    let given = match credentials {
        Some((user, password)) => unsafe {
            pending.args.Response().and_then(|response| {
                response.SetUserName(&HSTRING::from(user))?;
                response.SetPassword(&HSTRING::from(password))
            })
        },
        None => Err(windows::core::Error::from(E_ABORT)),
    };
    // The browser then loads the page that asked once more: the person's own reload, by their sign-in.
    let page = with_tab(tab, |t| t.url.clone()).unwrap_or_default();
    if given.is_ok()
        && start_address(&page).is_some()
        && start_key(&page) == start_key(&pending.uri)
    {
        start_next(tab, Starter::Person, StartAt::Reload(page));
    }
    unsafe {
        if given.is_err() {
            let _ = pending.args.SetCancel(true);
        }
        let _ = pending.deferral.Complete();
    }
    emit(json!({ "kind": "authClosed", "tabId": tab, "threadId": thread_id, "authId": auth_id }));
    Ok(())
}

/// Ends a tab's sign-in requests, each cancelled: the tab loads anew (`new_load`, which also forgets the sites the person
/// cancelled) or closes.
fn end_auths(tab: &str, new_load: bool) {
    let Some((pending, thread_id)) = with_tab(tab, |t| {
        if new_load {
            t.auth_cancelled.clear();
        }
        (t.auths.drain().collect::<Vec<_>>(), t.thread_id.clone())
    }) else {
        return;
    };
    for (auth_id, auth) in pending {
        unsafe {
            let _ = auth.args.SetCancel(true);
            let _ = auth.deferral.Complete();
        }
        emit(
            json!({ "kind": "authClosed", "tabId": tab, "threadId": thread_id, "authId": auth_id }),
        );
    }
}

/// A navigation of a tab is about to start (a first one, or a redirect of one under way): a chain that began at a public
/// address is never taken, by a redirect, to this PC or a private network. Cancelling stops the page committing; the
/// request itself is stopped by the document filter (`wire`), which answers before anything is sent.
fn on_navigation_starting(
    tab: &str,
    args: &ICoreWebView2NavigationStartingEventArgs,
) -> windows::core::Result<()> {
    let (uri, redirected, navigation) = unsafe {
        let mut uri = PWSTR::null();
        args.Uri(&mut uri)?;
        let mut redirected = BOOL(0);
        args.IsRedirected(&mut redirected)?;
        let mut navigation = 0u64;
        args.NavigationId(&mut navigation)?;
        (text(uri), redirected.as_bool(), navigation)
    };
    let local = rules::is_local_url(&uri);
    let mut vouch = None;
    stop_pick(tab);
    if !redirected {
        with_tab(tab, |t| {
            t.chain_local = local;
            // The next document gets the script of a lock under way; and none of one that was undone.
            t.left.1 |= t.late != Late::Not;
            t.fresh = (t.barred && t.late == Late::Not).then_some(navigation);
        });
        let kind = args
            .cast::<ICoreWebView2NavigationStartingEventArgs3>()
            .and_then(|args| {
                let mut kind = COREWEBVIEW2_NAVIGATION_KIND::default();
                unsafe { args.NavigationKind(&mut kind) }?;
                Ok(kind)
            })
            .ok();
        if mark_start(tab, &uri, navigation, kind) == Some(Starter::Person) {
            vouch = Some(Vec::new());
        }
        // A new load: what the page asked of the person before is over, and a site cancelled may ask again.
        end_auths(tab, true);
    } else {
        let started_local = with_tab(tab, |t| t.chain_local).unwrap_or(false);
        if !rules::redirect_allowed(started_local, local) {
            log::debug!("browser host: a redirect to this PC from a public address was cancelled");
            unsafe { args.SetCancel(true)? };
        } else if let Some((starter, chain)) = with_tab(tab, |t| t.nav_start.clone())
            .flatten()
            .filter(|(n, _, _)| *n == navigation)
            .map(|(_, starter, chain)| (starter, chain))
        {
            // A hop of a load the person or an agent started: marked with the address before it that is not known to be
            // local, else with the first, which the proxy weighs (a chain that met the internet never reaches this PC
            // by a hop).
            let health = ui(|ui| ui.proxy.as_ref().map(|p| p.health()));
            let met = chain
                .iter()
                .find(|before| !health.as_ref().is_some_and(|h| h.known_local(before)))
                .or(chain.first())
                .cloned();
            lock_starts().mark(&uri, starter, tab, navigation, met.as_deref());
            with_tab(tab, |t| {
                if let Some((_, _, chain)) = &mut t.nav_start {
                    chain.push(uri.clone());
                }
            });
            if starter == Starter::Person {
                vouch = Some(chain);
            }
        }
    }
    // The person's own load of an address where the browser does not say that no page asked: the host says it, on the
    // request that comes next (`carry_token`).
    let health = ui(|ui| ui.proxy.as_ref().map(|p| p.health()));
    let vouched = vouch
        .filter(|_| rules::needs_token(&uri) && !health.is_some_and(|h| h.known_public(&uri)))
        .and_then(|chain| Some((start_key(&uri)?, navigation, chain)));
    #[cfg(feature = "browser-check")]
    {
        let mut kind = COREWEBVIEW2_NAVIGATION_KIND::default();
        if let Ok(args) = args.cast::<ICoreWebView2NavigationStartingEventArgs3>() {
            let _ = unsafe { args.NavigationKind(&mut kind) };
        }
        super::check::note_navigation(&uri, redirected, kind.0, vouched.is_some());
    }
    with_tab(tab, |t| {
        t.vouched = vouched;
        t.vouched_at = Instant::now();
    });
    Ok(())
}

/// The request of a document leaves (the top page's or a frame's; a redirect's next one too): a token on it is taken off,
/// and the load the host vouched for a moment ago gets its own, once, on the request of its exact address.
fn carry_token(
    tab: &str,
    args: &ICoreWebView2WebResourceRequestedEventArgs,
) -> windows::core::Result<()> {
    let (uri, headers) = unsafe {
        let request = args.Request()?;
        let mut uri = PWSTR::null();
        request.Uri(&mut uri)?;
        (text(uri), request.Headers()?)
    };
    let name = HSTRING::from(LOAD_HEADER);
    let mut there = BOOL(0);
    unsafe {
        headers.Contains(&name, &mut there)?;
        if there.as_bool() {
            headers.RemoveHeader(&name)?;
        }
    }
    let key = start_key(&uri);
    let mine = with_tab(tab, |t| {
        let mine = t
            .vouched
            .take_if(|(asked, _, _)| key.as_deref() == Some(asked.as_str()))
            .filter(|_| t.vouched_at.elapsed() < NEXT_START_WAIT);
        // A frame asks for the same address at the same time: this request may be the frame's, so neither gets a token.
        let frames = t.frame_loads.iter().position(|(asked, at)| {
            key.as_deref() == Some(asked.as_str()) && at.elapsed() < FRAME_LOAD_WAIT
        });
        if let Some(frames) = frames {
            t.frame_loads.remove(frames);
            return None;
        }
        // More frames began to load than can be told apart.
        mine.filter(|_| t.frame_loads.len() < MOST_FRAME_LOADS)
    });
    let token = mine
        .flatten()
        .and_then(|(_, navigation, chain)| lock_starts().issue(&uri, tab, navigation, chain))
        .or_else(|| {
            // The guard's refusal stands at the address refused: a script of an agent's in it could name that address as its
            // page. What leaves it is said to be an agent's.
            let (agents, page) = with_tab(tab, |t| (t.opened_by_agent || t.locked, t.url.clone()))?;
            (agents && rules::needs_token(&uri) && lock_starts().refused_last(&page))
                .then(|| AGENTS_LOAD.to_string())
        });
    #[cfg(feature = "browser-check")]
    super::check::note_request(
        &uri,
        there.as_bool(),
        token.as_deref().is_some_and(|token| token != AGENTS_LOAD),
    );
    if let Some(token) = token {
        unsafe { headers.SetHeader(&name, &HSTRING::from(token))? };
    }
    Ok(())
}

/// A navigation starts: when it is the load the host was asked to start (`next_start`: that address, a reload, or a
/// history step), the proxy is told who started it, before its request leaves, and so is the caller. Any other one (a
/// page's, a pop-up's) is not marked, and the proxy judges it as its page's.
fn mark_start(
    tab: &str,
    uri: &str,
    navigation: u64,
    kind: Option<COREWEBVIEW2_NAVIGATION_KIND>,
) -> Option<Starter> {
    let (previous, next) = with_tab(tab, |t| (t.nav_start.take(), t.next_start.take()))?;
    if let Some((previous, _, _)) = previous {
        lock_starts().end(tab, previous);
    }
    let starter = match next {
        // Waited too long: the call started no navigation, and this one is not its.
        Some((_, _, asked)) if asked.elapsed() > NEXT_START_WAIT => None,
        Some((starter, at, _)) if is_asked(&at, uri, kind) => {
            // An address shown again is its starter's only where the guard let a page through: a page may have sent the
            // tab there, been refused, and wait for the person's Reload.
            (matches!(at, StartAt::Address(_)) || lock_starts().passed(uri)).then_some(starter)
        }
        // Another load came first: the host's own is still to come, within its wait.
        Some(other) => {
            with_tab(tab, |t| t.next_start = Some(other));
            None
        }
        None => None,
    };
    if let Some(starter) = starter {
        lock_starts().mark(uri, starter, tab, navigation, None);
        with_tab(tab, |t| {
            t.nav_start = Some((navigation, starter, vec![uri.to_string()]))
        });
    }
    starter
}

/// A window the page opens (window.open, target=_blank): a new tab of the same chat and profile. Made asynchronously
/// under the event's deferral: waiting here would block the opener, which the new window needs to start.
fn on_new_window(
    opener: &str,
    args: ICoreWebView2NewWindowRequestedEventArgs,
) -> windows::core::Result<()> {
    let deferral = unsafe { args.GetDeferral()? };
    let env = ui(|ui| match &ui.env {
        EnvState::Ready(env) => Some(env.clone()),
        _ => None,
    })
    .filter(|_| super::native_on());
    let spec = with_tab(opener, |t| Spec {
        thread_id: t.thread_id.clone(),
        profile: t.profile.clone(),
        agents: t.agents,
        opened_by_agent: t.opened_by_agent && !t.taken,
        lock: t.locked,
        opener: Some(opener.to_string()),
        size: t.size,
    });
    let (Some(env), Some(spec)) = (env, spec) else {
        unsafe {
            args.SetHandled(true)?;
            deferral.Complete()?;
        }
        return Ok(());
    };
    // A locked tab (an agent's, or a person's an agent acted in) hands no view to a pop-up: the virtual authenticator
    // could not be shown to follow it. Its address opens in a fresh locked tab instead, with no opener.
    if spec.opened_by_agent || spec.lock || cfg!(feature = "browser-check") {
        let (uri, user) = unsafe {
            let mut uri = PWSTR::null();
            args.Uri(&mut uri)?;
            let mut user = BOOL(0);
            args.IsUserInitiated(&mut user)?;
            (text(uri), user.as_bool())
        };
        unsafe {
            args.SetHandled(true)?;
            deferral.Complete()?;
        }
        // Only after a click or a key in the page, and a few at a time: the rest are dropped, and the pane says so.
        let allowed = with_tab(opener, |t| {
            let allowed = rules::popup_allowed(user, &mut t.popups, Instant::now());
            if !allowed {
                t.popups_dropped = t.popups_dropped.saturating_add(1);
            }
            allowed
        })
        .unwrap_or(false);
        if !allowed {
            announce(opener);
            return Ok(());
        }
        let referer = with_tab(opener, |t| t.url.clone()).unwrap_or_default();
        let fresh = Spec { lock: true, ..spec };
        open_fresh_popup(fresh, &uri, referer);
        return Ok(());
    }
    let args_done = args.clone();
    let deferral_done = deferral.clone();
    make_tab(
        &env,
        spec,
        Box::new(move |result| unsafe {
            if let Ok((_, webview)) = result {
                let _ = args_done.SetNewWindow(&webview);
            }
            let _ = args_done.SetHandled(true);
            let _ = deferral_done.Complete();
        }),
    );
    Ok(())
}

/// A download waits, under the event's deferral, for the person's answer (`answer_download`).
fn on_download(
    tab: &str,
    args: ICoreWebView2DownloadStartingEventArgs,
) -> windows::core::Result<()> {
    let (operation, url, suggested) = unsafe {
        let operation = args.DownloadOperation()?;
        let (mut url, mut path) = (PWSTR::null(), PWSTR::null());
        operation.Uri(&mut url)?;
        args.ResultFilePath(&mut path)?;
        (operation, text(url), text(path))
    };
    let deferral = unsafe { args.GetDeferral()? };
    let download_id = next("dl");
    let pending = PendingDownload {
        args: args.clone(),
        deferral: deferral.clone(),
        operation,
        name: rules::safe_file_name(&suggested),
    };
    let thread_id = with_tab(tab, |t| {
        t.downloads.insert(download_id.clone(), pending);
        t.thread_id.clone()
    });
    match thread_id {
        Some(thread_id) => emit(json!({
            "kind": "download", "tabId": tab, "threadId": thread_id,
            "download": { "downloadId": download_id, "url": url, "state": "asked" },
        })),
        None => unsafe {
            args.SetCancel(true)?;
            deferral.Complete()?;
        },
    }
    Ok(())
}

fn downloads_folder() -> PathBuf {
    // The browser check writes into a folder of its own, never the person's Downloads.
    #[cfg(feature = "browser-check")]
    if let Some(dir) = std::env::var_os("BROWSER_CHECK_DOWNLOADS") {
        return PathBuf::from(dir);
    }
    let app = APP.get();
    app.and_then(|app| app.path().download_dir().ok())
        .or_else(|| {
            app.and_then(|app| app.path().app_local_data_dir().ok())
                .map(|dir| dir.join("browser").join("downloads"))
        })
        .unwrap_or_else(std::env::temp_dir)
}

/// Written to the person's Downloads folder once they said yes; refused is cancelled.
pub fn answer_download(tab: &str, download_id: &str, allow: bool) -> Result<(), String> {
    let (pending, thread_id) = with_tab(tab, |t| {
        t.downloads
            .remove(download_id)
            .map(|d| (d, t.thread_id.clone()))
    })
    .ok_or_else(|| format!("no tab {tab}"))?
    .ok_or_else(|| format!("no download {download_id}"))?;
    let url = unsafe {
        let mut url = PWSTR::null();
        let _ = pending.operation.Uri(&mut url);
        text(url)
    };
    let report = |state: &str, path: Option<&str>| {
        let mut download = json!({ "downloadId": download_id, "url": url, "state": state });
        if let Some(path) = path {
            download["path"] = json!(path);
        }
        emit(
            json!({ "kind": "download", "tabId": tab, "threadId": thread_id, "download": download }),
        );
    };
    if !allow {
        unsafe {
            let _ = pending.args.SetCancel(true);
            let _ = pending.args.SetHandled(true);
            let _ = pending.deferral.Complete();
        }
        report("refused", None);
        return Ok(());
    }
    let folder = downloads_folder();
    std::fs::create_dir_all(&folder).map_err(|err| format!("the downloads folder: {err}"))?;
    let name = rules::free_name(&pending.name, |candidate| folder.join(candidate).exists());
    let path = folder.join(name).to_string_lossy().replace('/', "\\");
    unsafe {
        pending
            .args
            .SetResultFilePath(&HSTRING::from(path.as_str()))
            .map_err(|err| err.to_string())?;
        let _ = pending.args.SetHandled(true);
        let _ = pending.deferral.Complete();
    }
    report("inProgress", Some(&path));
    let (tab_id, report_path, report_url, download) =
        (tab.to_string(), path, url, download_id.to_string());
    let mut token = Default::default();
    let result = unsafe {
        pending.operation.add_StateChanged(
            &StateChangedEventHandler::create(Box::new(move |operation, _| {
                let Some(operation) = operation else { return Ok(()) };
                let mut state = COREWEBVIEW2_DOWNLOAD_STATE::default();
                operation.State(&mut state)?;
                let name = match state {
                    COREWEBVIEW2_DOWNLOAD_STATE_COMPLETED => "completed",
                    COREWEBVIEW2_DOWNLOAD_STATE_INTERRUPTED => "interrupted",
                    _ => return Ok(()),
                };
                if let Some(thread_id) = thread_of(&tab_id) {
                    emit(json!({
                        "kind": "download", "tabId": tab_id, "threadId": thread_id,
                        "download": { "downloadId": download, "url": report_url, "path": report_path, "state": name },
                    }));
                }
                Ok(())
            })),
            &mut token,
        )
    };
    result.map_err(|err| err.to_string())
}

// ---------------------------------------------------------------------------------------------------------------------
// What the commands do

/// A new tab for a chat, in its project's profile. `shown`: the address is one another tab stands at (`StartAt::Shown`).
pub fn open(
    thread_id: String,
    project_folder: String,
    url: Option<String>,
    opened_by_agent: bool,
    agents: bool,
    shown: bool,
    reply: Reply<Value>,
) {
    if url
        .as_deref()
        .is_some_and(|url| !url.is_empty() && !rules::is_allowed_url(url))
    {
        let _ = reply.send(Err("only web addresses open in the browser".to_string()));
        return;
    }
    let spec = Spec {
        thread_id,
        // An agent's own tab under Full auto runs in a profile of its own: the person's sign-ins are not in it, and
        // nothing is ever copied between the two.
        profile: if agents {
            rules::agents_profile_name(&project_folder)
        } else {
            rules::profile_name(&project_folder)
        },
        agents,
        opened_by_agent,
        lock: false,
        opener: None,
        size: FIRST_SIZE,
    };
    with_env(Box::new(move |env| match env {
        Err(err) => {
            let _ = reply.send(Err(err));
        }
        Ok(env) => make_tab(
            &env,
            spec,
            Box::new(move |made| {
                // The person's own open (an address typed, an offer or a tab they asked for), or an agent's guarded one.
                let starter = if opened_by_agent {
                    Starter::Agent
                } else {
                    Starter::Person
                };
                let _ = reply.send(made.map(|(id, webview)| {
                    if let Some(url) = url.filter(|url| !url.is_empty()) {
                        with_tab(&id, |t| {
                            t.opened_tls = rules::https_key(&url);
                            t.loading = true;
                        });
                        let at = if shown {
                            StartAt::Shown(url.clone())
                        } else {
                            StartAt::Address(url.clone())
                        };
                        start_next(&id, starter, at);
                        rebuild_tls();
                        unsafe {
                            let _ = webview.Navigate(&HSTRING::from(url));
                        }
                    }
                    with_tab(&id, |t| tab_json(&id, t)).unwrap_or(Value::Null)
                }));
            }),
        ),
    }));
}

pub fn tabs(thread_id: &str) -> Vec<Value> {
    ui(|ui| {
        let mut mine: Vec<(u64, Value)> = ui
            .tabs
            .iter()
            .filter(|(_, t)| t.thread_id == thread_id)
            .map(|(id, t)| (t.seq, tab_json(id, t)))
            .collect();
        mine.sort_by_key(|(seq, _)| *seq);
        mine.into_iter().map(|(_, tab)| tab).collect()
    })
}

/// Closes a tab: the controller, then its window. The last one ends the environment.
pub fn close(id: &str) -> Result<(), String> {
    close_with(id, None)
}

/// Closes a tab; `why`, when a check closed it, goes with the `closed` event.
fn close_with(id: &str, why: Option<&str>) -> Result<(), String> {
    end_auths(id, false);
    lock_starts().end_tab(id);
    let tab = ui(|ui| ui.tabs.remove(id)).ok_or_else(|| format!("no tab {id}"))?;
    unsafe {
        let _ = tab.controller.Close();
    }
    destroy_container(tab.container);
    let thread_id = tab.thread_id.clone();
    drop(tab);
    mirror_tab(id, None);
    rebuild_tls();
    let mut closed = json!({ "kind": "closed", "tabId": id, "threadId": thread_id });
    if let Some(why) = why {
        closed["reason"] = json!(why);
    }
    emit(closed);
    drop_env_if_unused();
    Ok(())
}

pub fn close_chat(thread_id: &str) {
    let ids: Vec<String> = ui(|ui| {
        ui.tabs
            .iter()
            .filter(|(_, t)| t.thread_id == thread_id)
            .map(|(id, _)| id.clone())
            .collect()
    });
    for id in ids {
        let _ = close(&id);
    }
}

pub fn close_all() {
    let ids: Vec<String> = ui(|ui| ui.tabs.keys().cloned().collect());
    for id in ids {
        let _ = close(&id);
    }
}

fn starter_of(by_agent: bool) -> Starter {
    if by_agent {
        Starter::Agent
    } else {
        Starter::Person
    }
}

/// `by_agent`: a guarded agent call; else the person, who takes the tab over.
pub fn navigate(id: &str, url: &str, by_agent: bool) -> Result<(), String> {
    rules::browser_off(super::native_on())?;
    if !rules::is_allowed_url(url) {
        return Err("only web addresses open in the browser".to_string());
    }
    let h = handles(id)?;
    with_tab(id, |t| {
        t.opened_tls = rules::https_key(url.trim());
        t.loading = true;
        t.taken |= !by_agent;
    });
    start_next(
        id,
        starter_of(by_agent),
        StartAt::Address(url.trim().to_string()),
    );
    announce(id);
    unsafe { h.webview.Navigate(&HSTRING::from(url.trim())) }.map_err(|err| err.to_string())
}

/// `by_agent`: a guarded agent call; else the person, who takes the tab over by going back or forward.
pub fn history(id: &str, action: &str, by_agent: bool) -> Result<(), String> {
    rules::browser_off(super::native_on())?;
    let h = handles(id)?;
    if !by_agent && matches!(action, "back" | "forward") {
        with_tab(id, |t| t.taken = true);
        announce(id);
    }
    // The load it starts is the person's or the agent's: a reload, of the address shown; a step, wherever it goes.
    match action {
        "reload" => {
            let shown = with_tab(id, |t| t.url.clone()).unwrap_or_default();
            start_next(id, starter_of(by_agent), StartAt::Reload(shown));
        }
        "back" | "forward" => start_next(id, starter_of(by_agent), StartAt::Step),
        _ => {}
    }
    unsafe {
        match action {
            "back" => h.webview.GoBack(),
            "forward" => h.webview.GoForward(),
            "reload" => h.webview.Reload(),
            "stop" => h.webview.Stop(),
            other => return Err(format!("no history action {other}")),
        }
    }
    .map_err(|err| err.to_string())
}

/// The person clicked into the page: it is theirs from now on.
pub fn focus(id: &str) -> Result<(), String> {
    let h = handles(id)?;
    with_tab(id, |t| t.taken = true);
    announce(id);
    unsafe {
        h.controller
            .MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC)
    }
    .map_err(|err| err.to_string())
}

/// The Escape key (`VK_ESCAPE`).
const VK_ESCAPE: u32 = 0x1B;

fn standing(t: &Tab) -> super::picked::Standing {
    super::picked::Standing {
        agents: t.agents || (t.opened_by_agent && !t.taken),
        locked: t.locked || t.frames_locked || t.late != Late::Not,
        barred: t.barred,
        asks: !t.dialogs.is_empty() || !t.auths.is_empty(),
        page: t.url.starts_with("http://") || t.url.starts_with("https://"),
    }
}

/// The person asks to pick something in the tab: the pick's number, or why not (`picked::refusal`). One under way in it is
/// over.
pub(super) fn begin_pick(
    id: &str,
    tell: tauri::async_runtime::Sender<super::pick::Ended>,
) -> Result<u64, String> {
    rules::browser_off(super::native_on())?;
    let stands = with_tab(id, |t| standing(t)).ok_or_else(|| format!("no tab {id}"))?;
    if let Some(why) = super::picked::refusal(stands) {
        return Err(why.to_string());
    }
    stop_pick(id);
    let turn = COUNTER.fetch_add(1, Ordering::SeqCst);
    with_tab(id, |t| {
        t.pick = Some(Picking {
            turn,
            tell: Some(tell),
        })
    });
    Ok(turn)
}

/// The wait for the person's click is over: with an element, or not. With no pick under way it says nothing to anyone.
pub(super) fn end_pick(id: &str, how: super::pick::Ended) {
    let tell = with_tab(id, |t| t.pick.as_mut().and_then(|pick| pick.tell.take())).flatten();
    if let Some(tell) = tell {
        let _ = tell.try_send(how);
    }
}

/// The page goes, asks something, or an agent begins to work in it: a pick is over, one already clicked too.
pub(super) fn stop_pick(id: &str) {
    end_pick(id, super::pick::Ended::Cancelled);
    with_tab(id, |t| t.pick = None);
}

/// The frames of other sites attached in the tab, each with the session it hangs from.
pub(super) fn attached_pages(id: &str) -> Vec<(String, Option<String>)> {
    with_tab(id, |t| t.frames.pages()).unwrap_or_default()
}

/// Whether the agents' tools follow the tab's frames: attached once, those are not told to them again.
pub(super) fn frames_followed(id: &str) -> bool {
    with_tab(id, |t| t.cdp_events.contains("Target.attachedToTarget")).unwrap_or(false)
}

fn is_picking(id: &str) -> bool {
    with_tab(id, |t| t.pick.as_ref().is_some_and(|p| p.tell.is_some())).unwrap_or(false)
}

/// Whether pick `turn` is still the tab's own, or was the last one there.
pub(super) fn pick_is(id: &str, turn: u64) -> bool {
    with_tab(id, |t| t.pick.as_ref().is_none_or(|p| p.turn == turn)).unwrap_or(false)
}

/// The page's address and title, when pick `turn` may still be given out: nothing stopped it and nothing refuses it now.
pub(super) fn pick_stands(id: &str, turn: u64) -> Result<(String, String), String> {
    with_tab(id, |t| {
        if t.pick.as_ref().is_none_or(|pick| pick.turn != turn) {
            return Err("the page changed".to_string());
        }
        match super::picked::refusal(standing(t)) {
            Some(why) => Err(why.to_string()),
            None => Ok((t.url.clone(), t.title.clone())),
        }
    })
    .ok_or_else(|| format!("no tab {id}"))?
}

/// Pick `turn` is over. The page had the keyboard for its Escape: the app has it again.
pub(super) fn finish_pick(id: &str, turn: u64) {
    if with_tab(id, |t| t.pick.take_if(|pick| pick.turn == turn).is_some()) != Some(true) {
        return;
    }
    if let Some(window) = APP.get().and_then(|app| app.get_webview_window("main")) {
        let _ = window.with_webview(|webview| unsafe {
            let _ = webview
                .controller()
                .MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
        });
    }
}

/// Where a view is and how (see `Mode`). `radius`: the live view's bottom corners, in device pixels.
pub fn place(id: &str, mode: Mode, rect: Option<Rect>, radius: Option<i32>) -> Result<(), String> {
    apply_mode(id, mode, rect, radius)?;
    announce(id);
    Ok(())
}

/// Low for a hidden page, which then gives back 12 to 108 MB (measured 2026-12-25); normal for one that is seen or that
/// an agent works in. A WebView2 too old to have it goes on without.
fn set_memory_target(webview: &ICoreWebView2, low: bool) {
    let level = if low {
        COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW
    } else {
        COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL
    };
    if let Ok(webview) = webview.cast::<ICoreWebView2_19>()
        && let Err(err) = unsafe { webview.SetMemoryUsageTargetLevel(level) }
    {
        log::warn!("a browser page's memory target was not set: {err}");
    }
}

fn apply_mode(id: &str, mode: Mode, rect: Option<Rect>, radius: Option<i32>) -> Result<(), String> {
    let h = handles(id)?;
    let (size, corner) =
        with_tab(id, |t| (t.size, t.corner)).ok_or_else(|| format!("no tab {id}"))?;
    let mut new_size = size;
    let mut new_corner = corner;
    if mode != Mode::Hidden {
        set_memory_target(&h.webview, false);
    }
    unsafe {
        match mode {
            Mode::Live => {
                let rect = rect.ok_or("a live view needs its rectangle")?;
                let at = rules::window_rect(rect, offset());
                SetWindowPos(
                    h.container,
                    Some(HWND_TOP),
                    at.x,
                    at.y,
                    at.w,
                    at.h,
                    SWP_NOACTIVATE | SWP_SHOWWINDOW,
                )
                .map_err(|err| err.to_string())?;
                let _ = h.controller.SetBounds(RECT {
                    left: 0,
                    top: 0,
                    right: at.w,
                    bottom: at.h,
                });
                // A controller made in a hidden window stays not visible until told.
                let _ = h.controller.SetIsVisible(true);
                new_size = (at.w, at.h);
                let radius = radius.unwrap_or_else(|| {
                    rules::corner_radius(rules::LIVE_CORNER_CSS_PX, GetDpiForWindow(parent()))
                });
                let wanted = (radius > 0).then_some((at.w, at.h, radius));
                if wanted != corner {
                    match wanted {
                        // The top is cut off the region, so that only the bottom corners are round.
                        Some((w, h2, r)) => {
                            let region = CreateRoundRectRgn(0, -2 * r, w + 1, h2 + 1, 2 * r, 2 * r);
                            SetWindowRgn(h.container, Some(region), true);
                        }
                        None => {
                            SetWindowRgn(h.container, None, true);
                        }
                    }
                    new_corner = wanted;
                }
            }
            Mode::Parked => {
                // Shown and visible, far outside the client area: it renders and takes CDP input.
                if let Some(rect) = rect {
                    new_size = (rect.w.max(1), rect.h.max(1));
                }
                SetWindowPos(
                    h.container,
                    Some(HWND_TOP),
                    rules::PARKED_X,
                    0,
                    new_size.0,
                    new_size.1,
                    SWP_NOACTIVATE | SWP_SHOWWINDOW,
                )
                .map_err(|err| err.to_string())?;
                let _ = h.controller.SetBounds(RECT {
                    left: 0,
                    top: 0,
                    right: new_size.0,
                    bottom: new_size.1,
                });
                let _ = h.controller.SetIsVisible(true);
                if corner.is_some() {
                    SetWindowRgn(h.container, None, true);
                    new_corner = None;
                }
            }
            Mode::Hidden => {
                let _ = ShowWindow(h.container, SW_HIDE);
                let _ = h.controller.SetIsVisible(false);
                set_memory_target(&h.webview, true);
            }
        }
    }
    with_tab(id, |t| {
        t.mode = mode;
        t.size = new_size;
        t.corner = new_corner;
    });
    Ok(())
}

/// The view's pixels as the screen has them: PrintWindow of its container into a 32-bit DIB (7-9 ms, exact).
pub fn picture(id: &str) -> Result<Vec<u8>, String> {
    let (container, mode) =
        with_tab(id, |t| (t.container, t.mode)).ok_or_else(|| format!("no tab {id}"))?;
    if mode == Mode::Hidden {
        return Err("a hidden view has no picture".to_string());
    }
    unsafe {
        let mut client = RECT::default();
        GetClientRect(container, &mut client).map_err(|err| err.to_string())?;
        let (width, height) = (client.right, client.bottom);
        if width <= 0 || height <= 0 {
            return Err("the view has no size".to_string());
        }
        let screen = GetDC(None);
        let memory = CreateCompatibleDC(Some(screen));
        let info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: width,
                biHeight: -height,
                biPlanes: 1,
                biBitCount: 32,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut bits: *mut std::ffi::c_void = std::ptr::null_mut();
        let bitmap = CreateDIBSection(Some(memory), &info, DIB_RGB_COLORS, &mut bits, None, 0);
        let result = match bitmap {
            Ok(bitmap) if !bits.is_null() => {
                let previous = SelectObject(memory, bitmap.into());
                // PW_RENDERFULLCONTENT (2): the page as composed, not only what the window itself paints.
                let drawn = PrintWindow(container, memory, PRINT_WINDOW_FLAGS(2)).as_bool();
                let pixels = std::slice::from_raw_parts(
                    bits as *const u8,
                    width as usize * height as usize * 4,
                )
                .to_vec();
                SelectObject(memory, previous);
                let _ = DeleteObject(bitmap.into());
                if drawn {
                    rules::pack_picture(width as u32, height as u32, &pixels)
                } else {
                    Err("the view did not draw".to_string())
                }
            }
            Ok(bitmap) => {
                let _ = DeleteObject(bitmap.into());
                Err("no memory for the picture".to_string())
            }
            Err(err) => Err(err.to_string()),
        };
        let _ = DeleteDC(memory);
        ReleaseDC(None, screen);
        result
    }
}

#[cfg(test)]
mod watch_tests {
    use super::*;

    /// Set for the child of the test below: it starts the guard, then ends as the app does.
    const ENDS_WITH_THE_GUARD: &str = "DUMMYPLANE_TEST_ENDS_WITH_THE_GUARD";

    #[test]
    fn the_app_ends_cleanly_while_the_guard_still_runs() {
        if std::env::var_os(ENDS_WITH_THE_GUARD).is_some() {
            ensure_proxy().unwrap();
            std::process::exit(0);
        }
        let ended = std::process::Command::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                "browser::host::watch_tests::the_app_ends_cleanly_while_the_guard_still_runs",
                "--nocapture",
            ])
            .env(ENDS_WITH_THE_GUARD, "1")
            .output()
            .unwrap();
        let said = String::from_utf8_lossy(&ended.stderr);
        assert_eq!(ended.status.code(), Some(0), "{said}");
        // The child did run the test: the harness's own summary comes only when nothing ended it first.
        let out = String::from_utf8_lossy(&ended.stdout);
        assert!(
            out.contains("running 1 test") && !out.contains("test result"),
            "{out}"
        );
    }

    #[test]
    fn the_profiles_webrtc_policy_is_laid_over_what_its_file_holds() {
        let wanted = json!({ "webrtc": { "ip_handling_policy": "disable_non_proxied_udp" } });
        let fresh: Value = serde_json::from_str(&merge_prefs(None, &wanted)).unwrap();
        assert_eq!(fresh, wanted);
        let had = r#"{"profile":{"name":"x"},"webrtc":{"udp_port_range":"1-2","ip_handling_policy":"default"}}"#;
        let merged: Value = serde_json::from_str(&merge_prefs(Some(had), &wanted)).unwrap();
        assert_eq!(merged["profile"]["name"], "x");
        assert_eq!(merged["webrtc"]["udp_port_range"], "1-2");
        assert_eq!(
            merged["webrtc"]["ip_handling_policy"],
            "disable_non_proxied_udp"
        );
        // A file that does not parse, or is not an object, starts again.
        for bad in ["{not json", "[1]", ""] {
            let again: Value = serde_json::from_str(&merge_prefs(Some(bad), &wanted)).unwrap();
            assert_eq!(again, wanted);
        }
    }

    #[test]
    fn the_command_line_sends_everything_through_the_guard_and_keeps_smartscreen_on() {
        let args = browser_arguments(4321);
        assert!(args.contains("--proxy-server=http://127.0.0.1:4321"));
        assert!(args.contains("--proxy-bypass-list=<-loopback>"));
        assert!(args.contains("--disable-features=msWebOOUI,msPdfOOUI"));
        // SmartScreen stays on in the app; the browser check alone turns it off, with the browser's background requests.
        #[cfg(not(feature = "browser-check"))]
        assert!(!args.contains("SmartScreen"), "{args}");
        #[cfg(feature = "browser-check")]
        {
            assert!(args.contains("msSmartScreenProtection"), "{args}");
            for quiet in [
                "--disable-background-networking",
                "--disable-component-update",
                "--no-pings",
            ] {
                assert!(args.contains(quiet), "{quiet}: {args}");
            }
        }
        // The Windows account goes to no site by itself: only to a name no address has.
        assert!(
            args.contains("--auth-server-allowlist=dummyplane.invalid"),
            "{args}"
        );
        assert!(
            args.contains("--auth-negotiate-delegate-allowlist=dummyplane.invalid"),
            "{args}"
        );
        assert!(!args.contains("  "), "{args}");
    }

    /// L5-5: the document filter runs under the panic guard, and a failure stops the navigation (fail closed).
    #[test]
    fn the_document_filter_fails_closed() {
        let code = include_str!("host.rs");
        let wired = code
            .split("webview.add_WebResourceRequested(")
            .nth(1)
            .and_then(|rest| rest.split("&mut token").next())
            .expect("the filter");
        assert!(wired.contains("guarded(\"a document request\""), "{wired}");
        assert!(wired.contains("sender.Stop()"), "{wired}");
    }

    /// Round 6 (1.6): a locked tab's pop-up is never handed the opener's view; a locked tab is closed when its page
    /// process fails and checked after each navigation; the window `window.open` hands back is locked too.
    #[test]
    fn a_locked_tab_hands_no_view_to_a_popup_and_is_closed_when_its_lock_is_gone() {
        let code = include_str!("host.rs");
        let new_window = code
            .split("fn on_new_window(")
            .nth(1)
            .and_then(|rest| rest.split("\nfn ").next())
            .expect("on_new_window");
        let (fresh, handed) = new_window
            .split_once("open_fresh_popup(fresh, &uri, referer);")
            .expect("a locked opener's pop-up opens fresh");
        let locked_path = fresh
            .split("if spec.opened_by_agent || spec.lock")
            .nth(1)
            .expect("the locked opener's path");
        assert!(!locked_path.contains("SetNewWindow"), "{locked_path}");
        assert!(locked_path.contains("SetHandled(true)"), "{locked_path}");
        assert!(locked_path.contains("lock: true"), "{locked_path}");
        assert!(
            handed.contains("SetNewWindow"),
            "a person's own pop-up keeps its opener"
        );
        let process_failed = code
            .split("webview.add_ProcessFailed(")
            .nth(1)
            .and_then(|rest| rest.split("&mut token").next())
            .expect("a ProcessFailed handler");
        assert!(process_failed.contains("t.locked"), "{process_failed}");
        assert!(process_failed.contains("close_later("), "{process_failed}");
        let completed = code
            .split("webview.add_NavigationCompleted(")
            .nth(1)
            .and_then(|rest| rest.split("&mut token").next())
            .expect("the NavigationCompleted handler");
        assert!(completed.contains("verify_twice("), "{completed}");
        assert!(completed.contains("close_later("), "{completed}");
        assert!(NO_RTC.contains("window.__dpLock"), "{NO_RTC}");
    }

    /// Round 7 (H7-1): the proxy hears who started a load from the host alone. The host marks the loads it starts for
    /// the person or an agent, each at its NavigationStarting (redirects included) and only then; a locked tab's
    /// pop-up is never marked, goes with its opener as Referer, is asked of the proxy's resolver first, needs a gesture
    /// and is capped; a locked tab closes only when its own page or browser process ends, and says why.
    #[test]
    fn only_the_host_says_who_started_a_load_and_a_popup_is_its_pages() {
        let code = include_str!("host.rs");
        let body = |start: &str| {
            code.split(start)
                .nth(1)
                .and_then(|rest| rest.split("\nfn ").next())
                .unwrap_or_else(|| panic!("{start}"))
                .to_string()
        };
        let starting = body("fn on_navigation_starting(");
        assert!(
            starting.contains("mark_start(tab, &uri, navigation, kind)"),
            "{starting}"
        );
        assert!(
            starting.contains("lock_starts().mark(&uri, starter, tab, navigation, met.as_deref())"),
            "a redirect hop of the host's own load"
        );
        let open = body("pub fn open(");
        assert!(
            open.contains("start_next(&id, starter, at)")
                && open.contains("StartAt::Shown(url.clone())"),
            "{open}"
        );
        let navigate = body("pub fn navigate(");
        assert!(
            navigate.contains("StartAt::Address(url.trim().to_string())"),
            "{navigate}"
        );
        let history = body("pub fn history(");
        assert!(
            history.contains("start_next(id, starter_of(by_agent), StartAt::Step)")
                && history.contains("StartAt::Reload(shown)"),
            "{history}"
        );
        let popup = body("fn open_fresh_popup(");
        assert!(
            popup.contains("local_verdict(&host, port) != Some(false)"),
            "{popup}"
        );
        assert!(
            popup.contains("navigate_from(&webview, &url, &referer)"),
            "{popup}"
        );
        assert!(
            !popup.contains("start_next") && !popup.contains("lock_starts"),
            "a pop-up's load is never marked"
        );
        let from = body("fn navigate_from(");
        assert!(
            from.contains("Referer: {referer}") && from.contains("NavigateWithWebResourceRequest"),
            "{from}"
        );
        let new_window = body("fn on_new_window(");
        assert!(
            new_window.contains("IsUserInitiated") && new_window.contains("rules::popup_allowed("),
            "{new_window}"
        );
        assert!(new_window.contains("popups_dropped"), "{new_window}");
        let failed = code
            .split("webview.add_ProcessFailed(")
            .nth(1)
            .and_then(|rest| rest.split("&mut token").next())
            .expect("the ProcessFailed handler");
        assert!(
            failed.contains("rules::closes_locked_tab(kind.0)"),
            "{failed}"
        );
        assert!(
            failed.contains("close_later(&tab, \"pageFailed\")"),
            "{failed}"
        );
        let close_with = body("fn close_with(");
        assert!(close_with.contains("closed[\"reason\"]"), "{close_with}");
    }

    /// Round 8: a hop is marked with the address its chain began at (M8-1); marks are a tab's own and end with its
    /// navigation or its close (M8-2); a load the host was asked to start waits two seconds for its navigation, no more.
    #[test]
    fn a_hop_carries_its_chain_marks_are_a_tabs_own_and_a_start_does_not_wait_long() {
        let code = include_str!("host.rs");
        let body = |start: &str| {
            code.split(start)
                .nth(1)
                .and_then(|rest| rest.split("\nfn ").next())
                .unwrap_or_else(|| panic!("{start}"))
                .to_string()
        };
        let mark_start = body("fn mark_start(");
        assert!(
            mark_start.contains("asked.elapsed() > NEXT_START_WAIT"),
            "{mark_start}"
        );
        assert!(
            mark_start.contains("lock_starts().mark(uri, starter, tab, navigation, None)"),
            "{mark_start}"
        );
        assert!(
            mark_start.contains("t.nav_start = Some((navigation, starter, vec![uri.to_string()]))"),
            "{mark_start}"
        );
        assert!(
            mark_start.contains("lock_starts().end(tab, previous)"),
            "{mark_start}"
        );
        let close_with = body("fn close_with(");
        assert!(
            close_with.contains("lock_starts().end_tab(id)"),
            "{close_with}"
        );
        let completed = code
            .split("webview.add_NavigationCompleted(")
            .nth(1)
            .and_then(|rest| rest.split("&mut token").next())
            .expect("the NavigationCompleted handler");
        assert!(
            completed.contains("lock_starts().end(&tab, navigation)"),
            "{completed}"
        );
        assert_eq!(NEXT_START_WAIT, Duration::from_secs(2));
    }

    /// The load the host asked for is told from any other that starts first: its address with its fragment, and for a
    /// reload or a step the browser's own word for what it does.
    #[test]
    fn a_navigation_is_the_asked_one_by_its_address_and_its_kind() {
        let (new, reload, step) = (
            Some(COREWEBVIEW2_NAVIGATION_KIND_NEW_DOCUMENT),
            Some(COREWEBVIEW2_NAVIGATION_KIND_RELOAD),
            Some(COREWEBVIEW2_NAVIGATION_KIND_BACK_OR_FORWARD),
        );
        let at = |url: &str| start_address(url).unwrap();
        let typed = StartAt::Address(at("http://192.168.77.7/a?b#c"));
        assert!(is_asked(&typed, "http://192.168.77.7/a?b#c", new));
        assert!(is_asked(&typed, "http://192.168.77.7/a?b#c", reload));
        for other in [
            "http://192.168.77.7/a?b",
            "http://192.168.77.7/a?b#d",
            "http://192.168.77.7/a#c",
            "https://192.168.77.7/a?b#c",
        ] {
            assert!(!is_asked(&typed, other, new), "{other}");
        }
        assert_eq!(at("http://me:pw@nas.test"), "http://nas.test/");
        let again = StartAt::Reload(at("http://nas.test/"));
        assert!(is_asked(&again, "http://nas.test/", reload));
        assert!(
            !is_asked(&again, "http://nas.test/", new)
                && !is_asked(&again, "http://nas.test/", None)
        );
        assert!(is_asked(&StartAt::Step, "http://nas.test/x", step));
        assert!(!is_asked(&StartAt::Step, "http://nas.test/x", new));
        assert!(!is_asked(&StartAt::Step, "http://nas.test/x", None));
        assert!(start_address("https://nas.test/").is_none());
    }

    /// One lock at a time: a call that comes while a person's tab is being locked waits for it, none is answered yes while a
    /// frame waits, and from the lock's first moment no call of the tools turns the frames' wait off or reads the tab.
    #[test]
    fn a_late_lock_is_one_for_all_who_ask_and_holds_from_its_start() {
        // A checkout on Windows may hold the lines with CRLF.
        let code = include_str!("host.rs").replace("\r\n", "\n");
        let body = |start: &str| {
            code.split(start)
                .nth(1)
                .and_then(|rest| rest.split("\nfn ").next())
                .unwrap_or_else(|| panic!("{start}"))
                .to_string()
        };
        let asked = body("pub fn lock_now(");
        let (joins, starts) = (
            asked.find("if late != Late::Not {"),
            asked.find("lock_tab(\n"),
        );
        assert!(joins.is_some() && joins < starts, "{asked}");
        assert!(
            !asked.contains("reply.send(Ok"),
            "only a whole lock says yes: {asked}"
        );
        let whole = body("fn tell_lock_waits(");
        assert!(
            whole.contains("!t.frames.none_waits() || t.late == (Late::UnderWay { own: false })"),
            "{whole}"
        );
        assert!(
            body("fn frames_wait(").contains("t.locked || t.frames_locked"),
            "from the start of the lock"
        );
        let calls = include_str!("cdp.rs");
        assert!(calls.contains("cdp_params(&method, &params, host::frames_wait(tab))"));
        assert!(calls.contains("host::is_barred(tab) && !super::commands::SETUP"));
    }

    /// Every step of a lock has the same time to answer, the tab's own too, and none of an undone lock goes on. A key counts
    /// as the person's only when it is down on the keyboard.
    #[test]
    fn a_lock_with_no_answer_ends_and_an_agents_key_is_not_the_persons() {
        let code = include_str!("host.rs");
        let body = |start: &str| {
            code.split(start)
                .nth(1)
                .and_then(|rest| rest.split("\nfn ").next())
                .unwrap_or_else(|| panic!("{start}"))
                .to_string()
        };
        let asked = body("pub fn lock_now(");
        assert!(
            asked.contains("t.own_lock = Some(0)") && asked.contains("count_held(tab)"),
            "{asked}"
        );
        let steps = body("fn lock_tab(");
        assert_eq!(steps.matches("t.lock_turn) != turn").count(), 3, "{steps}");
        assert!(body("fn on_document_request(").contains("{REFUSAL_POLICY}"));
        assert!(body("fn held_tick(").contains("t.own_lock.as_mut()"));
        assert!(body("fn undo_lock(").contains("t.own_lock = None"));
        let kept = body("fn keep_lock(");
        assert!(
            kept.contains("t.barred = true") && !kept.contains("undo"),
            "{kept}"
        );
        let keys = code
            .split("controller.add_AcceleratorKeyPressed(")
            .nth(1)
            .and_then(|rest| rest.split("&mut token").next())
            .expect("the keys");
        assert!(keys.contains("GetAsyncKeyState(key as i32) < 0"), "{keys}");
        assert!(
            keys.contains("rules::history_key(key, ctrl, alt).filter(|_| pressed)"),
            "{keys}"
        );
    }

    /// The host's own word goes on the person's loads alone, is taken off before anything else, and only an address typed or
    /// chosen is taken as the person's without the guard having let a page through there.
    #[test]
    fn a_token_is_set_for_the_persons_own_load_only() {
        // A checkout on Windows may hold the lines with CRLF.
        let code = include_str!("host.rs").replace("\r\n", "\n");
        let body = |start: &str| {
            code.split(start)
                .nth(1)
                .and_then(|rest| rest.split("\nfn ").next())
                .unwrap_or_else(|| panic!("{start}"))
                .to_string()
        };
        let request = body("fn carry_token(");
        let (removed, set) = (
            request.find("headers.RemoveHeader(&name)"),
            request.find("headers.SetHeader(&name"),
        );
        assert!(removed.is_some() && removed < set, "{request}");
        let starting = body("fn on_navigation_starting(");
        assert!(
            starting.contains("== Some(Starter::Person) {\n            vouch = Some(Vec::new())"),
            "{starting}"
        );
        assert!(
            starting
                .contains("if starter == Starter::Person {\n                vouch = Some(chain)"),
            "{starting}"
        );
        assert_eq!(
            code.matches(".issue(&uri").count(),
            2,
            "one call, and this line"
        );
        assert!(
            body("fn mark_start(")
                .contains("matches!(at, StartAt::Address(_)) || lock_starts().passed(uri)")
        );
    }

    #[test]
    fn auto_detect_alone_is_a_script_only_when_the_network_has_one() {
        let never = || -> bool { panic!("the network is asked for auto-detect alone") };
        assert!(has_script(UpstreamStatus::Unsupported, never));
        assert!(!has_script(UpstreamStatus::Direct, never));
        assert!(!has_script(UpstreamStatus::Chained, never));
        assert!(has_script(UpstreamStatus::Detects, || true));
        assert!(!has_script(UpstreamStatus::Detects, || false));
    }

    #[test]
    fn the_ui_hears_each_change_of_the_guard_and_nothing_else() {
        assert_eq!(proxy_change(true, true, false), None);
        assert_eq!(proxy_change(false, false, false), None);
        assert_eq!(
            proxy_change(true, false, false),
            Some(json!({ "kind": "proxy", "up": false, "reason": "stopped" }))
        );
        assert_eq!(
            proxy_change(false, true, false),
            Some(json!({ "kind": "proxy", "up": true }))
        );
        assert_eq!(
            proxy_change(false, true, true),
            Some(json!({ "kind": "proxy", "up": true, "reason": "pac" }))
        );
    }
}
