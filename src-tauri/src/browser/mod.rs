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
    path::PathBuf,
    sync::{
        Arc, Mutex, OnceLock, RwLock,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant},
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
    /// The project's profile the tab is in (`rules::profile_name`, or `rules::agents_profile_name`).
    pub profile: String,
    /// The tab is in the project's agents' profile, which never holds the person's sign-ins (Full auto works only there).
    pub agents: bool,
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

/// A call's own ticket: the guard issues it when it judges a call on a tab's page (its origin then), the tool spends
/// it once, and each act of that call is tied to it. Another call never moves it.
#[derive(Clone, Debug)]
struct Ticket {
    /// The agent's call (`tool_use_id`), when the hook had it.
    call: Option<String>,
    tab: String,
    tool: String,
    origin: String,
    at: Instant,
}

/// What a ticket is good for once the tool spent it: the tab and the origin of its acts.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Spent {
    pub tab: String,
    pub origin: String,
}

/// How long an issued ticket waits for its tool (a question to the person included), and a spent one for its acts.
const TICKET_LIFE: Duration = Duration::from_secs(30 * 60);
const SPENT_LIFE: Duration = Duration::from_secs(10 * 60);
const MOST_TICKETS: usize = 512;

#[derive(Default)]
struct Tickets {
    issued: Vec<Ticket>,
    spent: HashMap<String, (Spent, Instant)>,
    next: u64,
}

static TICKETS: Mutex<Option<Tickets>> = Mutex::new(None);

fn tickets<R>(f: impl FnOnce(&mut Tickets) -> R) -> R {
    let mut all = TICKETS.lock().unwrap_or_else(|e| e.into_inner());
    let all = all.get_or_insert_with(Tickets::default);
    all.issued.retain(|t| t.at.elapsed() < TICKET_LIFE);
    all.spent.retain(|_, (_, at)| at.elapsed() < SPENT_LIFE);
    f(all)
}

/// The guard judged `call` (`tool` on `tab`, whose page was at `origin`): its ticket.
pub(crate) fn issue_ticket(call: &str, tab: &str, tool: &str, origin: &str) {
    tickets(|all| {
        if all.issued.len() >= MOST_TICKETS {
            all.issued.remove(0);
        }
        all.issued.push(Ticket {
            call: Some(call.to_string()),
            tab: tab.to_string(),
            tool: tool.to_string(),
            origin: origin.to_string(),
            at: Instant::now(),
        });
    });
}

/// A call that ended, or was refused, has no ticket left.
pub(crate) fn drop_ticket(call: &str) {
    tickets(|all| all.issued.retain(|t| t.call.as_deref() != Some(call)));
}

/// The tool spends its call's own ticket, by the call's id: none without an id, and none for a call the guard did not
/// let through (a refused call never reaches the tool, and no other call has its id). Answers the spent ticket's id and
/// its origin.
pub fn spend_ticket(tab: &str, tool: &str, call: Option<&str>) -> Option<(String, String)> {
    let call = call.filter(|call| !call.is_empty())?;
    tickets(|all| {
        let at = all
            .issued
            .iter()
            .position(|t| t.call.as_deref() == Some(call) && t.tab == tab && t.tool == tool)?;
        let ticket = all.issued.remove(at);
        all.next += 1;
        let id = format!("k{}", all.next);
        all.spent.insert(
            id.clone(),
            (
                Spent {
                    tab: ticket.tab,
                    origin: ticket.origin.clone(),
                },
                Instant::now(),
            ),
        );
        Some((id, ticket.origin))
    })
}

/// What a spent ticket is good for.
pub fn spent(id: &str) -> Option<Spent> {
    tickets(|all| all.spent.get(id).map(|(spent, _)| spent.clone()))
}

/// The sites the person allowed in a project, kept with the project across starts.
#[derive(Default, serde::Serialize, serde::Deserialize)]
struct ProfileSites {
    #[serde(default)]
    person: HashSet<String>,
}

/// Where the notes are kept, and the notes of each project's profile.
type Sites = (Option<PathBuf>, HashMap<String, ProfileSites>);

static SITES: Mutex<Option<Sites>> = Mutex::new(None);

fn sites<R>(f: impl FnOnce(&mut HashMap<String, ProfileSites>) -> (R, bool)) -> R {
    let mut all = SITES.lock().unwrap_or_else(|e| e.into_inner());
    let (file, map) = all.get_or_insert_with(|| (None, HashMap::new()));
    let (answer, changed) = f(map);
    if changed
        && let Some(file) = file
        && let Ok(text) = serde_json::to_string(map)
    {
        let _ = std::fs::create_dir_all(file.parent().unwrap_or(file));
        if let Err(err) = std::fs::write(file, text) {
            log::warn!("the browser's site notes could not be kept: {err}");
        }
    }
    answer
}

/// Where the site notes are kept, read once at start.
pub(crate) fn keep_sites_in(file: PathBuf) {
    let read: HashMap<String, ProfileSites> = std::fs::read_to_string(&file)
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default();
    *SITES.lock().unwrap_or_else(|e| e.into_inner()) = Some((Some(file), read));
}

/// The person said yes to a site in a project: kept with the project.
pub(crate) fn person_allows(profile: &str, site: &str) {
    sites(|map| {
        (
            map.entry(profile.to_string())
                .or_default()
                .person
                .insert(site.to_string()),
            true,
        )
    });
}

/// Whether the person allowed a site in a project before.
pub fn allowed_by_person(profile: &str, site: &str) -> bool {
    sites(|map| {
        (
            map.get(profile)
                .is_some_and(|notes| notes.person.contains(site)),
            false,
        )
    })
}

/// Under Full auto, a chat's `browser_open` call opens its tab in the project's agents' profile: the guard says so
/// here by the call's id, and the host's open takes it (`take_open_for_agents`).
static FOR_AGENTS: Mutex<Option<HashMap<String, (String, Instant)>>> = Mutex::new(None);

pub(crate) fn open_for_agents(thread: &str, call: &str) {
    let mut all = FOR_AGENTS.lock().unwrap_or_else(|e| e.into_inner());
    let all = all.get_or_insert_with(HashMap::new);
    all.retain(|_, (_, at)| at.elapsed() < TICKET_LIFE);
    all.insert(call.to_string(), (thread.to_string(), Instant::now()));
}

/// Whether the open of `call` in `thread` goes to the agents' profile; spent once.
pub fn take_open_for_agents(thread: &str, call: Option<&str>) -> bool {
    let Some(call) = call else {
        return false;
    };
    let mut all = FOR_AGENTS.lock().unwrap_or_else(|e| e.into_inner());
    match all.as_mut().and_then(|all| all.remove(call)) {
        Some((owner, _)) => owner == thread,
        None => false,
    }
}

/// The project profile of a chat's tabs, from one of them.
pub fn profile_of_thread(thread: &str) -> Option<String> {
    let tabs = TABS.lock().unwrap_or_else(|e| e.into_inner());
    tabs.as_ref()?
        .values()
        .find(|tab| tab.thread_id == thread)
        .map(|tab| tab.profile.clone())
}

/// A page's `location.origin`; none for one that has none (`about:blank`, `data:`).
pub(crate) fn origin_of(url: &str) -> Option<String> {
    reqwest::Url::parse(url)
        .ok()
        .map(|url| url.origin().ascii_serialization())
        .filter(|origin| origin != "null")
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
    use tauri::Manager;
    if let Ok(dir) = app.path().app_local_data_dir() {
        keep_sites_in(dir.join("browser").join("sites.json"));
    }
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
            profile: "p0".into(),
            agents: false,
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
    fn a_call_spends_its_own_ticket_and_acts_only_on_the_origin_it_was_judged_on() {
        static RUN: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
        let run = RUN.fetch_add(1, Ordering::SeqCst);
        let (tk, other, c1, c2) = (
            format!("t-tk{run}"),
            format!("t-other{run}"),
            format!("call-1-{run}"),
            format!("call-2-{run}"),
        );
        let state = |url: &str| TabState {
            thread_id: "t".into(),
            url: url.into(),
            opened_by_agent: true,
            profile: "p0".into(),
            agents: false,
        };
        mirror_tab(&tk, Some(state("https://a.test/x")));
        // No ticket: refused. Setting a tab up needs none. A malformed method is refused.
        assert!(commands::tied(&tk, "Runtime.evaluate", None).is_err());
        assert!(commands::tied(&tk, "Page.enable", None).is_ok());
        assert!(commands::tied(&tk, "", None).is_err());
        assert!(commands::tied(&tk, "Runtime..evaluate", None).is_err());
        // Two calls judged on the same tab: the first on a.test, then the page moves and the second is judged on b.test.
        issue_ticket(&c1, &tk, "browser_evaluate", "https://a.test");
        mirror_tab(&tk, Some(state("https://b.test/y")));
        issue_ticket(&c2, &tk, "browser_snapshot", "https://b.test");
        // The first spends its own ticket: a.test, which the page is no longer on.
        let (first, origin) = spend_ticket(&tk, "browser_evaluate", Some(c1.as_str())).unwrap();
        assert_eq!(origin, "https://a.test");
        assert!(commands::tied(&tk, "Runtime.evaluate", Some(&first)).is_err());
        // A ticket is spent once, and a ticket of one call is never another's.
        assert!(spend_ticket(&tk, "browser_evaluate", Some(c1.as_str())).is_none());
        assert!(spend_ticket(&tk, "browser_evaluate", Some(c2.as_str())).is_none());
        let (second, _) = spend_ticket(&tk, "browser_snapshot", Some(c2.as_str())).unwrap();
        assert!(commands::tied(&tk, "Accessibility.getFullAXTree", Some(&second)).is_ok());
        // Another tab with this ticket: refused.
        mirror_tab(&other, Some(state("https://b.test/y")));
        assert!(commands::tied(&other, "Accessibility.getFullAXTree", Some(&second)).is_err());
        mirror_tab(&tk, None);
        mirror_tab(&other, None);
    }

    /// T-1: no call id, no ticket; a refused call's ticket is dropped and cannot be spent.
    #[test]
    fn a_ticket_is_spent_only_by_its_own_call_and_never_after_a_refusal() {
        let tk = "t1-tab";
        issue_ticket("t1-a", tk, "browser_snapshot", "https://a.test");
        assert!(
            spend_ticket(tk, "browser_snapshot", None).is_none(),
            "no call id: no ticket"
        );
        assert!(spend_ticket(tk, "browser_snapshot", Some("")).is_none());
        assert!(
            spend_ticket(tk, "browser_snapshot", Some("t1-other")).is_none(),
            "another call's id"
        );
        drop_ticket("t1-a");
        assert!(
            spend_ticket(tk, "browser_snapshot", Some("t1-a")).is_none(),
            "refused: dropped"
        );
        issue_ticket("t1-b", tk, "browser_snapshot", "https://a.test");
        assert!(spend_ticket(tk, "browser_snapshot", Some("t1-b")).is_some());
        assert!(
            spend_ticket(tk, "browser_snapshot", Some("t1-b")).is_none(),
            "spent once"
        );
    }

    #[test]
    fn the_persons_yes_to_a_site_is_kept_with_its_project() {
        assert!(!allowed_by_person("p-notes", "mail.test:443"));
        person_allows("p-notes", "mail.test:443");
        assert!(allowed_by_person("p-notes", "mail.test:443"));
        assert!(!allowed_by_person("p-other", "mail.test:443"));
    }
}
