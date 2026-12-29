//! The built-in browser (Windows): each chat's tabs are native WebView2 views the app makes itself, on child windows of
//! the main window, driven over CDP. Design: `docs/design/native-browser.md`; contract: `src/ipc/nativeBrowser.ts`.
//!
//! `host` holds every view and runs on the UI thread alone; `cdp` is its Chrome DevTools Protocol side; `commands` is
//! what the interface calls; `pick` is the person's own pick of an element for the chat; `rules` is what needs no window and is tested on its own; `proxy` is the guard every page's
//! traffic runs through.

#[cfg(windows)]
mod cdp;
#[cfg(all(windows, feature = "browser-check"))]
pub(crate) mod check;
pub mod commands;
#[cfg(windows)]
mod host;
#[cfg(windows)]
mod pick;
#[cfg(any(windows, test))]
mod picked;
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
    /// The same, for the person's browsers (`chat_client::web_access`).
    WebAccess,
    /// The same on the local network, and the one Tailscale calls.
    WebAccessWifi,
    WebAccessTailscale,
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

/// The port one of the app's servers listens on, or last did.
pub fn app_port(which: AppPort) -> Option<u16> {
    let known = KNOWN_PORTS.lock().unwrap_or_else(|e| e.into_inner());
    known.as_ref()?.get(&which).copied()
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
    /// The chat of its tab: each chat holds at most `MOST_PER_CHAT` tickets, so none can push out another's.
    thread: String,
    /// Full auto's switch count when its hook began (`stamp_epoch`): a switch on since then is seen, whatever the clock.
    epoch: u64,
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
const MOST_TICKETS: usize = 8_192;
/// The most tickets one chat holds waiting: past them its own oldest goes, never another chat's.
const MOST_PER_CHAT: usize = 64;

thread_local! {
    /// Full auto's switch count, read as the hook's request began, before anything decided on Full auto.
    static STAMP: std::cell::Cell<Option<u64>> = const { std::cell::Cell::new(None) };
}

/// The hook's request begins: Full auto's switch count now, for the ticket it may issue (`issue_epoch`).
pub(crate) fn stamp_epoch(epoch: u64) {
    STAMP.with(|stamp| stamp.set(Some(epoch)));
}

/// The switch count the ticket is issued with: the stamp of its hook's request, else now.
fn issue_epoch() -> u64 {
    STAMP
        .with(|stamp| stamp.take())
        .unwrap_or_else(crate::agents::full_auto::epoch)
}

/// Drops `thread`'s oldest entries until it holds fewer than `MOST_PER_CHAT`; another chat's stay.
fn cap_chat<T>(list: &mut Vec<T>, thread_of: impl Fn(&T) -> &str, thread: &str) {
    while list.iter().filter(|t| thread_of(t) == thread).count() >= MOST_PER_CHAT {
        match list.iter().position(|t| thread_of(t) == thread) {
            Some(at) => {
                list.remove(at);
            }
            None => break,
        }
    }
}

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
    let thread = tab_state(tab)
        .map(|state| state.thread_id)
        .unwrap_or_default();
    let epoch = issue_epoch();
    tickets(|all| {
        cap_chat(&mut all.issued, |t| t.thread.as_str(), &thread);
        if all.issued.len() >= MOST_TICKETS {
            all.issued.remove(0);
        }
        all.issued.push(Ticket {
            call: Some(call.to_string()),
            tab: tab.to_string(),
            tool: tool.to_string(),
            origin: origin.to_string(),
            at: Instant::now(),
            thread,
            epoch,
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

/// An agent's `browser_open`, let through by its own PreToolUse: the profile chosen then (the agents' under Full auto),
/// for that chat and that call alone, spent once. An agent's open never goes on without one: a hook that was late,
/// failed or never heard leaves none, and the open is refused, never put in the person's profile by default.
struct OpenTicket {
    call: String,
    thread: String,
    agents: bool,
    epoch: u64,
    at: Instant,
}

static OPENS: Mutex<Vec<OpenTicket>> = Mutex::new(Vec::new());

/// Why an agent's open or move of a tab did not run: the agent may call again, which asks its hook again.
pub const NO_TOKEN: &str = "dummyPlane did not run this: its approval was not found (the check before the call was late, failed, or was used already). Call the tool again.";
pub const SWITCHED: &str = "dummyPlane did not run this: Full auto was switched on after the call was approved, and it would have used the person's browser. Call the tool again: under Full auto it works in the agents' own browser.";

/// The guard let `call` of `thread` open a tab, in the agents' profile (`agents`) or the person's.
pub(crate) fn issue_open(call: &str, thread: &str, agents: bool) {
    let epoch = issue_epoch();
    let mut all = OPENS.lock().unwrap_or_else(|e| e.into_inner());
    all.retain(|ticket| ticket.at.elapsed() < TICKET_LIFE && ticket.call != call);
    cap_chat(&mut all, |t| t.thread.as_str(), thread);
    if all.len() >= MOST_TICKETS {
        all.remove(0);
    }
    all.push(OpenTicket {
        call: call.to_string(),
        thread: thread.to_string(),
        agents,
        epoch,
        at: Instant::now(),
    });
}

/// Whether a ticket for the person's profile is refused: Full auto is on now (`full_auto_now`, its switch count) and was
/// switched on since the ticket's hook began.
fn switched(agents: bool, epoch: u64, full_auto_now: Option<u64>) -> bool {
    !agents && full_auto_now.is_some_and(|now| now != epoch)
}

/// An agent's open spends its call's ticket: whether it opens in the agents' profile. Refused with no id, no ticket,
/// another chat's, and a ticket for the person's profile once Full auto was switched on since its hook began.
pub fn spend_open(
    thread: &str,
    call: Option<&str>,
    full_auto_now: Option<u64>,
) -> Result<bool, &'static str> {
    let call = call.filter(|call| !call.is_empty()).ok_or(NO_TOKEN)?;
    let mut all = OPENS.lock().unwrap_or_else(|e| e.into_inner());
    all.retain(|ticket| ticket.at.elapsed() < TICKET_LIFE);
    // Another chat's call is not its to spend: it stays for its own.
    let at = all
        .iter()
        .position(|ticket| ticket.call == call && ticket.thread == thread)
        .ok_or(NO_TOKEN)?;
    let ticket = all.remove(at);
    if switched(ticket.agents, ticket.epoch, full_auto_now) {
        return Err(SWITCHED);
    }
    Ok(ticket.agents)
}

/// An agent's move of a tab (`browser_navigate`, its address or back, forward, reload) spends its call's ticket.
/// Refused with none, and on a tab of the person's profile once Full auto went on after the ticket was issued.
pub fn spend_move(
    tab: &str,
    call: Option<&str>,
    full_auto_now: Option<u64>,
) -> Result<(), &'static str> {
    let call = call.filter(|call| !call.is_empty()).ok_or(NO_TOKEN)?;
    let issued = tickets(|all| {
        let at = all.issued.iter().position(|t| {
            t.call.as_deref() == Some(call) && t.tab == tab && t.tool == "browser_navigate"
        })?;
        Some(all.issued.remove(at).epoch)
    })
    .ok_or(NO_TOKEN)?;
    let agents = tab_state(tab).is_some_and(|state| state.agents);
    if switched(agents, issued, full_auto_now) {
        return Err(SWITCHED);
    }
    Ok(())
}

/// A chat's tabs (as `host::tabs` gives them) for its agent's list: under Full auto the person's tabs are left out, their
/// number alone said, with no address, title or id.
pub fn agent_list(tabs: Vec<serde_json::Value>, full_auto: bool) -> serde_json::Value {
    let (shown, persons): (Vec<_>, Vec<_>) = tabs
        .into_iter()
        .partition(|tab| !full_auto || tab["agentsProfile"].as_bool() == Some(true));
    serde_json::json!({ "tabs": shown, "personsHidden": persons.len() })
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

    /// H-open: an agent's open runs only with its own hook's ticket, which says the profile. Hook absent, late, failed
    /// or its server reopened (no ticket), twice, another chat's: refused; two at once each spend their own; a ticket for
    /// the person's profile is refused once Full auto went on after it, and one for the agents' still opens there.
    #[test]
    fn an_agents_open_runs_only_with_its_own_hooks_ticket() {
        // Absent, failed, or the hook came only after the call (late): nothing to spend.
        assert_eq!(spend_open("ho-chat", None, None), Err(NO_TOKEN));
        assert_eq!(spend_open("ho-chat", Some(""), None), Err(NO_TOKEN));
        assert_eq!(spend_open("ho-chat", Some("ho-late"), None), Err(NO_TOKEN));
        issue_open("ho-late", "ho-chat", true);
        // The server reopened and lost what it had: no ticket.
        OPENS.lock().unwrap().retain(|t| t.call != "ho-late");
        assert_eq!(spend_open("ho-chat", Some("ho-late"), None), Err(NO_TOKEN));
        // Two at once, each its own; another chat (or a sub-agent's other call) cannot take either.
        issue_open("ho-a", "ho-chat", true);
        issue_open("ho-b", "ho-chat", false);
        assert_eq!(spend_open("ho-other", Some("ho-a"), None), Err(NO_TOKEN));
        assert_eq!(spend_open("ho-chat", Some("ho-sub"), None), Err(NO_TOKEN));
        assert_eq!(spend_open("ho-chat", Some("ho-b"), None), Ok(false));
        assert_eq!(spend_open("ho-chat", Some("ho-a"), None), Ok(true));
        assert_eq!(
            spend_open("ho-chat", Some("ho-a"), None),
            Err(NO_TOKEN),
            "twice"
        );
        // L5-2: Full auto switched on after the hook began (switch count 5 then, 6 now), even if the ticket was written
        // after the switch: the person's profile is refused. No clock is read.
        stamp_epoch(5);
        issue_open("ho-c", "ho-chat", false);
        assert_eq!(spend_open("ho-chat", Some("ho-c"), Some(6)), Err(SWITCHED));
        // On before the hook (the chat held to a stricter mode, so asked of the person): its yes stands.
        stamp_epoch(5);
        issue_open("ho-d", "ho-chat", false);
        assert_eq!(spend_open("ho-chat", Some("ho-d"), Some(5)), Ok(false));
        // Switched off between the hook and the call: the agents' profile still.
        issue_open("ho-e", "ho-chat", true);
        assert_eq!(spend_open("ho-chat", Some("ho-e"), None), Ok(true));
    }

    /// H-open: an agent's navigate or history runs only with its own hook's ticket.
    #[test]
    fn an_agents_move_of_a_tab_runs_only_with_its_own_hooks_ticket() {
        let tab = "ho-tab";
        mirror_tab(
            tab,
            Some(TabState {
                thread_id: "ho-chat".into(),
                url: "https://a.test/".into(),
                opened_by_agent: true,
                profile: "p0".into(),
                agents: false,
            }),
        );
        assert_eq!(spend_move(tab, None, None), Err(NO_TOKEN));
        assert_eq!(spend_move(tab, Some("ho-n0"), None), Err(NO_TOKEN));
        issue_ticket("ho-n1", tab, "browser_snapshot", "https://a.test");
        assert_eq!(
            spend_move(tab, Some("ho-n1"), None),
            Err(NO_TOKEN),
            "another tool's ticket"
        );
        issue_ticket("ho-n2", tab, "browser_navigate", "https://a.test");
        assert_eq!(
            spend_move("ho-elsewhere", Some("ho-n2"), None),
            Err(NO_TOKEN)
        );
        assert_eq!(spend_move(tab, Some("ho-n2"), None), Ok(()));
        assert_eq!(spend_move(tab, Some("ho-n2"), None), Err(NO_TOKEN), "twice");
        // Full auto went on after the hook: the person's tab is not moved.
        stamp_epoch(7);
        issue_ticket("ho-n3", tab, "browser_navigate", "https://a.test");
        assert_eq!(spend_move(tab, Some("ho-n3"), Some(8)), Err(SWITCHED));
        // A tab of the agents' profile is.
        mirror_tab(
            tab,
            Some(TabState {
                thread_id: "ho-chat".into(),
                url: "https://a.test/".into(),
                opened_by_agent: true,
                profile: "a0".into(),
                agents: true,
            }),
        );
        stamp_epoch(7);
        issue_ticket("ho-n4", tab, "browser_navigate", "https://a.test");
        assert_eq!(spend_move(tab, Some("ho-n4"), Some(8)), Ok(()));
        mirror_tab(tab, None);
    }

    /// L5-1: one chat floods tickets (opens and moves judged and never spent): another chat's honest calls still run.
    #[test]
    fn a_chat_that_floods_tickets_pushes_out_only_its_own() {
        mirror_tab(
            "fl-a",
            Some(TabState {
                thread_id: "fl-chat-a".into(),
                url: "https://a.test/".into(),
                opened_by_agent: true,
                profile: "p0".into(),
                agents: false,
            }),
        );
        mirror_tab(
            "fl-b",
            Some(TabState {
                thread_id: "fl-chat-b".into(),
                url: "https://b.test/".into(),
                opened_by_agent: true,
                profile: "p0".into(),
                agents: false,
            }),
        );
        issue_open("fl-a-open", "fl-chat-a", true);
        issue_ticket("fl-a-move", "fl-a", "browser_navigate", "https://a.test");
        for i in 0..10_000 {
            issue_open(&format!("fl-b-open-{i}"), "fl-chat-b", true);
            issue_ticket(
                &format!("fl-b-move-{i}"),
                "fl-b",
                "browser_navigate",
                "https://b.test",
            );
        }
        assert_eq!(spend_open("fl-chat-a", Some("fl-a-open"), None), Ok(true));
        assert_eq!(spend_move("fl-a", Some("fl-a-move"), None), Ok(()));
        // The flooder keeps its newest only.
        assert_eq!(
            spend_open("fl-chat-b", Some("fl-b-open-9999"), None),
            Ok(true)
        );
        assert_eq!(
            spend_open("fl-chat-b", Some("fl-b-open-0"), None),
            Err(NO_TOKEN)
        );
        mirror_tab("fl-a", None);
        mirror_tab("fl-b", None);
    }

    /// B-1: under Full auto an agent's list holds the agents' tabs alone, and the person's only as a number.
    #[test]
    fn under_full_auto_an_agents_list_only_counts_the_persons_tabs() {
        let tabs = vec![
            serde_json::json!({ "tabId": "a1", "url": "https://x.test/", "title": "x", "agentsProfile": true }),
            serde_json::json!({ "tabId": "p1", "url": "https://mail.test/", "title": "Inbox (3) - name@mail", "agentsProfile": false }),
            serde_json::json!({ "tabId": "p2", "url": "https://bank.test/", "title": "Bank", "agentsProfile": false }),
        ];
        let listed = agent_list(tabs.clone(), true);
        assert_eq!(listed["personsHidden"], 2);
        assert_eq!(listed["tabs"].as_array().unwrap().len(), 1);
        let text = listed.to_string();
        assert!(
            !text.contains("mail.test") && !text.contains("Inbox") && !text.contains("p1"),
            "{text}"
        );
        let all = agent_list(tabs, false);
        assert_eq!(all["personsHidden"], 0);
        assert_eq!(all["tabs"].as_array().unwrap().len(), 3);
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
