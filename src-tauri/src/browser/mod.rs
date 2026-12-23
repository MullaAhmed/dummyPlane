//! The built-in browser (Windows): each chat's tabs are native WebView2 views the app makes itself, on child windows of
//! the main window, driven over CDP. Design: `docs/design/native-browser.md`; contract: `src/ipc/nativeBrowser.ts`.
//!
//! `host` holds every view and runs on the UI thread alone; `cdp` is its Chrome DevTools Protocol side; `commands` is
//! what the interface calls; `rules` is what needs no window and is tested on its own; `proxy` is the guard every page's
//! traffic runs through.

#[cfg(windows)]
mod cdp;
#[cfg(all(windows, feature = "browser-check"))]
pub(crate) mod check;
pub mod commands;
#[cfg(windows)]
mod host;
#[cfg(windows)]
pub mod proxy;
#[cfg(any(windows, test))]
mod rules;

use std::{
    collections::{HashMap, HashSet},
    sync::{
        Arc, Mutex, OnceLock, RwLock,
        atomic::{AtomicBool, Ordering},
    },
};

/// The app's own servers: a page of the browser never reaches them, whatever it asks for.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum AppPort {
    /// The hook server (`agents::hooks_server`).
    Hooks,
    /// The Chat view's proxy (`chat_client::proxy`).
    ChatClient,
    /// The engine (`agents::engine`).
    Engine,
}

static KNOWN_PORTS: Mutex<Option<HashMap<AppPort, u16>>> = Mutex::new(None);

/// What the guard proxy reads: the set of the app's ports as they stand now.
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) fn app_ports() -> Arc<RwLock<HashSet<u16>>> {
    static PORTS: OnceLock<Arc<RwLock<HashSet<u16>>>> = OnceLock::new();
    PORTS.get_or_init(Default::default).clone()
}

/// One of the app's servers listens on `port` (now, or again on another port after a restart): the browser's guard
/// refuses it from then on.
pub fn set_app_port(which: AppPort, port: u16) {
    let mut known = KNOWN_PORTS.lock().unwrap_or_else(|e| e.into_inner());
    let known = known.get_or_insert_with(HashMap::new);
    known.insert(which, port);
    let all: HashSet<u16> = known.values().copied().collect();
    *app_ports().write().unwrap_or_else(|e| e.into_inner()) = all;
}

/// What the guard (`agents::browser_guard`) may read of a tab from any thread: the host keeps it current at each tab event.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TabState {
    pub thread_id: String,
    pub url: String,
    pub opened_by_agent: bool,
}

static TABS: Mutex<Option<HashMap<String, TabState>>> = Mutex::new(None);

/// The tab's chat, address and origin, as of its last event; None for a tab that is not open (always None off Windows).
pub fn tab_state(tab_id: &str) -> Option<TabState> {
    let tabs = TABS.lock().unwrap_or_else(|e| e.into_inner());
    tabs.as_ref()?.get(tab_id).cloned()
}

/// Sets (Some) or removes (None) what the guard reads of a tab.
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) fn mirror_tab(tab_id: &str, state: Option<TabState>) {
    let mut tabs = TABS.lock().unwrap_or_else(|e| e.into_inner());
    match state {
        Some(state) => {
            tabs.get_or_insert_with(HashMap::new)
                .insert(tab_id.to_string(), state);
        }
        None => {
            if let Some(tabs) = tabs.as_mut() {
                tabs.remove(tab_id);
            }
        }
    }
}

static JUDGED: Mutex<Option<HashMap<String, String>>> = Mutex::new(None);

/// The origin the guard judged a tab's call on (its page's `location.origin` then): the act is tied to it, and refused
/// on a page that changed since (`browser_native_judged`, the tools' own check).
pub(crate) fn set_judged(tab_id: &str, origin: Option<String>) {
    let mut judged = JUDGED.lock().unwrap_or_else(|e| e.into_inner());
    let judged = judged.get_or_insert_with(HashMap::new);
    match origin {
        Some(origin) => judged.insert(tab_id.to_string(), origin),
        None => judged.remove(tab_id),
    };
}

/// A page's `location.origin`; none for one that has none (`about:blank`, `data:`).
pub(crate) fn origin_of(url: &str) -> Option<String> {
    reqwest::Url::parse(url)
        .ok()
        .map(|url| url.origin().ascii_serialization())
        .filter(|origin| origin != "null")
}

/// What `set_judged` keeps of a tab.
pub fn judged(tab_id: &str) -> Option<String> {
    JUDGED.lock().unwrap_or_else(|e| e.into_inner()).as_ref()?.get(tab_id).cloned()
}

static NATIVE_ON: AtomicBool = AtomicBool::new(false);

/// Is the built-in browser there and on: Windows, and the setting (kept current by `init` and the setting's command).
pub fn native_on() -> bool {
    NATIVE_ON.load(Ordering::SeqCst)
}

pub(crate) fn set_native_on(on: bool) {
    NATIVE_ON.store(on, Ordering::SeqCst);
}

/// At startup, once the database is managed: reads the setting, for `native_on`.
pub fn init(app: &tauri::AppHandle) {
    set_native_on(cfg!(windows) && commands::setting_now(app));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_mirror_follows_a_tab_to_its_close() {
        assert_eq!(tab_state("t-mirror"), None);
        let state = TabState {
            thread_id: "chat".into(),
            url: "https://a.b/".into(),
            opened_by_agent: true,
        };
        mirror_tab("t-mirror", Some(state.clone()));
        assert_eq!(tab_state("t-mirror"), Some(state));
        mirror_tab("t-mirror", None);
        assert_eq!(tab_state("t-mirror"), None);
    }

    #[test]
    fn native_on_follows_its_setter() {
        set_native_on(true);
        assert!(native_on());
        set_native_on(false);
        assert!(!native_on());
    }

    #[test]
    fn a_server_that_restarts_on_another_port_leaves_only_its_new_one() {
        set_app_port(AppPort::Engine, 41001);
        set_app_port(AppPort::Hooks, 41002);
        set_app_port(AppPort::Engine, 41003);
        let ports = app_ports();
        let ports = ports.read().unwrap();
        assert!(ports.contains(&41003) && ports.contains(&41002));
        assert!(!ports.contains(&41001));
    }
    #[test]
    fn a_call_on_a_page_runs_only_on_the_origin_its_guard_judged() {
        let state = |url: &str| TabState { thread_id: "t".into(), url: url.into(), opened_by_agent: true };
        mirror_tab("t-tied", Some(state("https://example.com/a")));
        // Never judged: refused.
        assert!(commands::tied("t-tied", "Runtime.evaluate").is_err());
        // Setting a tab up needs no judging.
        assert!(commands::tied("t-tied", "Page.enable").is_ok());
        set_judged("t-tied", Some("https://example.com".into()));
        for method in ["Runtime.evaluate", "Input.dispatchMouseEvent", "Accessibility.getFullAXTree", "Page.captureScreenshot"] {
            assert!(commands::tied("t-tied", method).is_ok(), "{method}");
        }
        // The page moved to another site since: refused.
        mirror_tab("t-tied", Some(state("https://mail.example/inbox")));
        assert!(commands::tied("t-tied", "Runtime.evaluate").is_err());
        assert!(commands::tied("t-tied", "Input.insertText").is_err());
        mirror_tab("t-tied", None);
        set_judged("t-tied", None);
    }
}
