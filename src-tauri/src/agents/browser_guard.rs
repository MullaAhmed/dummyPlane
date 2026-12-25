//! What the browser tools of the engine's chats are asked about (`hooks_server`, `/chat-guard`).
//!
//! Off until the app says a project has the browser on (`engine_browser_projects`): until then, for a chat nobody bound
//! and for one that still holds the tools after the switch went off, every call is refused. The app's own servers are
//! never a site.
//!
//! A site is a host and a port. Opening or moving to one is asked about once for each chat; reading or acting on a page
//! follows the site its tab is on; sending a file, using a browser profile and running a script are asked about every
//! time. Where a tab is comes from the engine's replies (`PostToolUse`), never from what the agent asked for, and a site
//! is allowed only once a call on it really ran. Nothing is written down: what was allowed dies with the app.
//!
//! A question about a site alone is one a Decider may answer. A file, a profile, a script, a tab or a call that cannot
//! be read is the person's alone (`GUARD_MARKER`).

use std::collections::{HashMap, HashSet};
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::path::{Component, Path, PathBuf};
use std::sync::{LazyLock, Mutex};

use reqwest::Url;
use serde_json::{Value, json};

use super::delete_guard::GUARD_MARKER;
use super::engine_tools::given;
use super::full_auto::{self, Judged};
use crate::sync::lock;

/// The matcher of the hooks that post the browser tools of the engine's own server.
pub const MATCHER: &str =
    "mcp__t3-code__preview_.*|mcp__t3-code__t3_preview_close|mcp__dummyplane__browser_.*";
/// The built-in browser's tools (`crate::browser`, the dummyplane server's `browser_*`), asked about before they run.
pub const NATIVE_MATCHER: &str = "mcp__dummyplane__browser_.*";
const SERVER: &str = "mcp__t3-code__";
/// The built-in browser's tools, by the dummyplane server.
const NATIVE: &str = "mcp__dummyplane__browser_";
const NOT_ITS_TAB: &str =
    "This browser tab is another chat's. Open a tab of your own with browser_open.";
const NOT_ITS_OWN: &str = "An agent closes only the browser tabs it opened.";
/// A built-in browser's call naming no tab dummyPlane has, exactly as written.
const NO_SUCH_TAB: &str =
    "No tab of dummyPlane's browser has this id, exactly as written. Use an id browser_tabs gives.";
/// The engine's own browser tools, while dummyPlane's is on.
const ENGINE_BROWSER_OFF: &str = "dummyPlane's own browser is on: the engine's preview tools are refused. Use the dummyplane browser_* tools: browser_open, browser_navigate, browser_snapshot, browser_act, browser_evaluate, browser_wait_for, browser_screenshot, browser_dialog, browser_tabs, browser_resize, browser_close.";
/// Under Full auto, a tab of the person's profile.
const PERSONS_PROFILE: &str = "Under Full auto, agents work only in their own browser, apart from the person's sign-ins, and this tab is in the person's browser: it was not used. Open a new tab with browser_open: under Full auto it opens in the agents' own browser.";
/// A built-in browser's call that carries no id of its own.
const NO_CALL_ID: &str = "dummyPlane cannot tie this browser call to its approval (it carries no call id), so it did not run.";
/// A built-in browser's tab the person opened or took over: their sign-ins, their page.
const PERSON: &str = "\u{1}person";
/// Where a built-in browser's tab an agent opened is: the project's browser, with the person's sign-ins.
const NATIVE_PLACE: &str = "the project's browser, which holds the person's sign-ins";
/// The engine's two tools about tabs that are not named as the others are.
const CLOSE: &str = "t3_preview_close";
const LIST: &str = "t3_preview_list";

const OFF: &str = "The browser is off in this project. Only the user turns it on. Do not work around it with another browser.";
const WEB_ONLY: &str = "dummyPlane's browser opens only http and https addresses.";
const OURS: &str = "dummyPlane's own servers are not a site to open.";

/// The profile of the agent's own throwaway context, and of a tab nothing told the profile of.
const OWN: &str = "";
const UNKNOWN: &str = "?";

/// The schemes the engine refuses by name (`KNOWN_NON_WEB_SCHEMES`).
const NOT_WEB: [&str; 14] = [
    "about",
    "blob",
    "chrome",
    "data",
    "file",
    "ftp",
    "javascript",
    "mailto",
    "sms",
    "ssh",
    "tel",
    "view-source",
    "ws",
    "wss",
];

const MOST_CALLS: usize = 64;
const MOST_TABS: usize = 256;

static CHATS: LazyLock<Mutex<HashMap<String, Chat>>> = LazyLock::new(Default::default);
static APP: LazyLock<Mutex<App>> = LazyLock::new(Default::default);

/// What the app told of itself.
#[derive(Default)]
struct App {
    /// The folders (`folder_key`) of the projects the browser is on in.
    on: Vec<String>,
    /// The ports the engine and dummyPlane's own server listen on.
    ports: Vec<u16>,
}

#[derive(Default)]
struct Chat {
    /// (profile, site) a call really ran on.
    allowed: HashSet<(String, String)>,
    /// What each asked call still out was asked about, by its `tool_use_id`.
    asked: HashMap<String, (String, String)>,
    tabs: HashMap<String, Tab>,
    /// The tab a call that names none acts on, as the engine keeps it.
    current: Option<String>,
}

#[derive(Clone)]
struct Tab {
    /// An agent's `open` made it, or a popup of such a tab: its own to close.
    opened: bool,
    profile: String,
    /// Nothing: where it is, is not known.
    site: Option<String>,
}

enum Verdict {
    Run,
    Refuse(&'static str),
    Ask {
        sentence: String,
        /// Only the user may say yes.
        yours: bool,
        /// It is about the agent's own browser, no profile of the user's: what Full auto lets through.
        own: bool,
        /// (profile, site) a yes allows, once the call ran.
        allows: Option<(String, String)>,
    },
}

/// Whether a hook's body is of one of the browser tools.
pub fn reads(json: &Value) -> bool {
    !tool_of(json).is_empty()
}

/// The engine starts (again): its tabs are new ones. What the user allowed stays.
pub fn engine_started() {
    for chat in lock(&CHATS).values_mut() {
        chat.asked.clear();
        chat.tabs.clear();
        chat.current = None;
    }
}

/// The projects the browser is on in, by their folders: the app says the whole set, at each connection and each change.
#[tauri::command]
pub fn engine_browser_projects(folders: Vec<String>) {
    lock(&APP).on = folders
        .iter()
        .map(|folder| folder_key(Path::new(folder)))
        .collect();
}

/// The engine is about to listen on `engine`; `guard_url` is dummyPlane's own server.
pub fn own_servers(engine: u16, guard_url: &str) {
    let hooks = Url::parse(guard_url).ok().and_then(|url| url.port());
    let ports: Vec<u16> = [Some(engine), hooks].into_iter().flatten().collect();
    // A port may be one a site was allowed on before the engine took it.
    for chat in lock(&CHATS).values_mut() {
        chat.allowed.retain(|(_, site)| !is_ours(site, &ports));
    }
    lock(&APP).ports = ports;
}

/// A folder as two of them are compared (`folderKey`, `src/engine/engine.ts`).
fn folder_key(path: &Path) -> String {
    let slashed = path.to_string_lossy().trim().replace('\\', "/");
    let key = slashed.trim_end_matches('/');
    if cfg!(windows) {
        key.to_lowercase()
    } else {
        key.to_string()
    }
}

/// The main checkout of the linked worktree whose top is `folder`, on a branch: read from its files, as a hook has no
/// time for git. A worktree on no branch is a project of its own (`workplaceOf`).
fn main_checkout(folder: &Path) -> Option<PathBuf> {
    let pointer = std::fs::read_to_string(folder.join(".git")).ok()?;
    let mut git_dir = PathBuf::new();
    for part in folder
        .join(pointer.strip_prefix("gitdir:")?.trim())
        .components()
    {
        match part {
            Component::ParentDir => {
                git_dir.pop();
            }
            part => git_dir.push(part),
        }
    }
    let head = std::fs::read_to_string(git_dir.join("HEAD")).ok()?;
    let worktrees = git_dir.parent()?;
    let common = worktrees.parent()?;
    let linked = head.starts_with("ref:")
        && worktrees.file_name()? == "worktrees"
        && common.file_name()? == ".git";
    linked.then(|| common.parent().map(Path::to_path_buf))?
}

/// Whether the browser is on for a chat that works in `folder`: in the project of that folder, or of its main checkout.
fn is_on(folder: &Path) -> bool {
    let project = main_checkout(folder).unwrap_or_else(|| folder.to_path_buf());
    lock(&APP).on.contains(&folder_key(&project))
}

/// The answer to a hook of a browser tool; `None` lets the call go on. `id` is the chat's, and `folder` the one it was
/// bound with: without a folder the browser counts as off. `cut`: the body was too long to be read whole.
pub fn hook(id: Option<&str>, folder: Option<&Path>, json: &Value, cut: bool) -> Option<Value> {
    let after = matches!(
        json["hook_event_name"].as_str(),
        Some("PostToolUse" | "PostToolUseFailure")
    );
    if !after && !folder.is_some_and(is_on) {
        return answer(&Verdict::Refuse(OFF), name_of(json), &json["tool_input"]);
    }
    // An act is tied to its own call: one with no id is refused, never matched to another call's approval.
    if !after && is_native(json) && json["tool_use_id"].as_str().is_none_or(str::is_empty) {
        return answer(
            &Verdict::Refuse(NO_CALL_ID),
            name_of(json),
            &json["tool_input"],
        );
    }
    if !after && refuses_engine(json, crate::browser::native_on()) {
        return answer(
            &Verdict::Refuse(ENGINE_BROWSER_OFF),
            name_of(json),
            &json["tool_input"],
        );
    }
    let ports = lock(&APP).ports.clone();
    catch_unwind(AssertUnwindSafe(|| {
        let mut chats = lock(&CHATS);
        match id.filter(|id| !id.is_empty()) {
            Some(id) if is_native(json) => judge_native(
                chats.entry(id.to_string()).or_default(),
                Some(id),
                json,
                cut,
                &ports,
            ),
            Some(id) => judge(chats.entry(id.to_string()).or_default(), json, cut, &ports),
            None if is_native(json) => judge_native(&mut Chat::default(), None, json, cut, &ports),
            None => judge(&mut Chat::default(), json, cut, &ports),
        }
    }))
    .unwrap_or_else(|_| {
        log::error!("the browser guard failed on a call: it asks instead of letting it run");
        answer(
            &unreadable(tool_of(json)),
            name_of(json),
            &json["tool_input"],
        )
    })
}

/// The answer to a hook of a browser tool while Full auto applies to its chat (`full_auto`): what is about the agent's own
/// browser goes on and is written down; what would ask about a profile of the user's, a tab whose site is not known or
/// a call that cannot be read is refused.
pub fn hook_full_auto(id: Option<&str>, folder: Option<&Path>, json: &Value, cut: bool) -> Judged {
    let name = name_of(json).to_string();
    let input = &json["tool_input"];
    if !folder.is_some_and(is_on) {
        return Judged::Decide(full_auto::deny(OFF));
    }
    let before = json["hook_event_name"].as_str() == Some("PreToolUse");
    if before && refuses_engine(json, crate::browser::native_on()) {
        return Judged::Decide(full_auto::deny(ENGINE_BROWSER_OFF));
    }
    if before
        && is_native(json)
        && let Some(refused) = native_full_auto(id, json)
    {
        return Judged::Decide(full_auto::deny(&refused));
    }
    let ports = lock(&APP).ports.clone();
    let verdict = catch_unwind(AssertUnwindSafe(|| {
        let mut chats = lock(&CHATS);
        let mut alone = Chat::default();
        let chat = match id.filter(|id| !id.is_empty()) {
            Some(id) => chats.entry(id.to_string()).or_default(),
            None => &mut alone,
        };
        // A built-in browser's call is judged by its tab as the app's browser has it: another chat's tab stays refused.
        let verdict = if is_native(json) {
            native_judged(chat, id, json, cut, &ports, true)
        } else {
            judged(chat, json, cut, &ports)
        };
        // What Full auto let through is no yes of the person's: once it is off, the site is asked about again.
        if let Some(call) = json["tool_use_id"].as_str() {
            chat.asked.remove(call);
        }
        verdict
    }))
    .unwrap_or_else(|_| Some(unreadable(tool_of(json))));
    let judged = match verdict {
        None | Some(Verdict::Run) => Judged::Go,
        Some(Verdict::Refuse(why)) => Judged::Decide(full_auto::deny(why)),
        // The agents' own browser (checked above): no sign-in of the person's is there, whatever the site.
        Some(Verdict::Ask {
            sentence,
            allows: Some(_),
            ..
        }) if is_native(json) => Judged::Passed(format!(
            "its own browser: {} ({})",
            done(&sentence),
            given(&name, input)
        )),
        Some(Verdict::Ask {
            sentence,
            own: true,
            ..
        }) => {
            // "An agent wants to open x in the browser." reads, in the chat's line, "its own browser: open x".
            let did = sentence
                .strip_prefix("An agent wants to ")
                .unwrap_or(&sentence);
            let did = did
                .trim_end_matches('.')
                .replace(&format!(" in {NATIVE_PLACE}"), "")
                .replace(" in the browser", "");
            Judged::Passed(format!("its own browser: {did} ({})", given(&name, input)))
        }
        Some(Verdict::Ask { sentence, .. }) => Judged::Decide(full_auto::deny(&format!(
            "In dummyPlane, this browser call was refused: {sentence} Full auto lets the agent's own browser go on, never a profile of the user's, a tab dummyPlane cannot place or a call it cannot read. Do not retry it or go round it: work in your own browser, or do the rest and say what you left out."
        ))),
    };
    // A refused call's ticket is dropped: nothing can spend it.
    if let (Judged::Decide(_), Some(call)) = (&judged, json["tool_use_id"].as_str()) {
        crate::browser::drop_ticket(call);
    }
    judged
}

/// Whether a frame of another site than its tab's page may be read or acted on by a chat's agent: only a site the
/// person allowed, for this chat or for the project. The tool leaves out, and says so, a frame of any other site.
pub fn frame_allowed(thread: &str, profile: &str, page: &str) -> bool {
    let Some(site) = page_of(page) else {
        return false;
    };
    if crate::browser::allowed_by_person(profile, &site) {
        return true;
    }
    lock(&CHATS)
        .get(thread)
        .is_some_and(|chat| chat.allowed.iter().any(|(_, allowed)| *allowed == site))
}

/// Under Full auto, agents work in a browser profile of their own (one per project) that never holds the person's
/// sign-ins: a new tab opens there (the host is told by this call's id), and a tab in the person's profile is refused
/// for every call but listing and closing. A call with no id of its own is refused: its act could not be tied to it.
/// `Some`: why it is refused.
fn native_full_auto(thread: Option<&str>, json: &Value) -> Option<String> {
    let input = &json["tool_input"];
    let tool = tool_of(json);
    let Some(call) = json["tool_use_id"].as_str().filter(|call| !call.is_empty()) else {
        return Some(NO_CALL_ID.to_string());
    };
    if tool == "open" {
        // Its ticket, for the agents' profile, is issued with the verdict (`native_judged`).
        let _ = (thread, call);
        return None;
    }
    // Listing says nothing of the person's tabs (`agent_list`); closing one of theirs is refused like any other call.
    if tool == "list" || input["tabId"].is_null() {
        return None;
    }
    match input["tabId"].as_str().and_then(crate::browser::tab_state) {
        Some(state) if !state.agents => Some(PERSONS_PROFILE.to_string()),
        _ => None,
    }
}

/// "An agent wants to open x in the browser." as the chat's line says it: "open x".
fn done(sentence: &str) -> String {
    sentence
        .strip_prefix("An agent wants to ")
        .unwrap_or(sentence)
        .trim_end_matches('.')
        .replace(&format!(" in {NATIVE_PLACE}"), "")
        .replace(" in the browser", "")
}

/// A tool's name, without the engine's server's.
fn name_of(json: &Value) -> &str {
    let name = json["tool_name"].as_str().unwrap_or_default();
    name.strip_prefix(SERVER)
        .or_else(|| {
            name.strip_prefix("mcp__dummyplane__")
                .filter(|_| is_native(json))
        })
        .unwrap_or_default()
}

/// Whether a hook is of one of the built-in browser's tools.
fn is_native(json: &Value) -> bool {
    json["tool_name"]
        .as_str()
        .is_some_and(|name| name.starts_with(NATIVE))
}

/// A built-in browser's tool as the engine's tool it stands for.
fn native_tool(name: &str) -> &str {
    match name {
        "browser_open" => "open",
        "browser_navigate" => "navigate",
        "browser_act" => "act",
        "browser_evaluate" => "evaluate",
        "browser_snapshot" | "browser_screenshot" | "browser_wait_for" | "browser_dialog" => {
            "snapshot"
        }
        "browser_tabs" => "list",
        "browser_close" => "close",
        "browser_resize" => "resize",
        // One added later: judged here, so refused while off, and asked as unreadable.
        name => name,
    }
}

/// The browser tool a hook is of, without its prefix; empty for any other.
fn tool_of(json: &Value) -> &str {
    if is_native(json) {
        return native_tool(name_of(json));
    }
    match name_of(json) {
        CLOSE => "close",
        LIST => "list",
        // One a later engine adds: judged here, so refused while off, and asked as unreadable.
        name if name.starts_with("t3_preview_") => name,
        name => name.strip_prefix("preview_").unwrap_or_default(),
    }
}

fn judge(chat: &mut Chat, json: &Value, cut: bool, ports: &[u16]) -> Option<Value> {
    let verdict = judged(chat, json, cut, ports)?;
    answer(&verdict, name_of(json), &json["tool_input"])
}

/// The verdict on a call before it runs; none after it ran, which only updates what is known of the chat's tabs.
fn judged(chat: &mut Chat, json: &Value, cut: bool, ports: &[u16]) -> Option<Verdict> {
    let tool = tool_of(json);
    let input = &json["tool_input"];
    let call = json["tool_use_id"].as_str();
    match json["hook_event_name"].as_str() {
        Some("PostToolUse") => {
            ran(chat, tool, json, cut);
            None
        }
        Some("PostToolUseFailure") => {
            if let Some(call) = call {
                chat.asked.remove(call);
            }
            lose(chat, tool, input);
            None
        }
        _ => {
            let verdict = if cut {
                unreadable(tool)
            } else {
                verdict(chat, tool, input)
            };
            // Every way to a page ends at its site: an address, a redirect, a click.
            let verdict = match verdict {
                Verdict::Ask {
                    allows: Some((_, ref site)),
                    ..
                } if is_ours(site, ports) => Verdict::Refuse(OURS),
                verdict => verdict,
            };
            match &verdict {
                // Where it ends up is for its reply to say: unknown until then.
                Verdict::Run => lose(chat, tool, input),
                Verdict::Ask {
                    allows: Some(allows),
                    ..
                } => {
                    if let Some(call) = call {
                        if chat.asked.len() >= MOST_CALLS {
                            chat.asked.clear();
                        }
                        chat.asked.insert(call.to_string(), allows.clone());
                    }
                }
                _ => {}
            }
            Some(verdict)
        }
    }
}

/// A built-in browser's call. Where its tab is comes from the app's own browser (`crate::browser::tab_state`), never from
/// a reply: the app runs these tools itself. Its tabs are in the project's profile, the agents' browser of that project:
/// a site is asked once for each chat, a script every time.
fn judge_native(
    chat: &mut Chat,
    thread: Option<&str>,
    json: &Value,
    cut: bool,
    ports: &[u16],
) -> Option<Value> {
    let verdict = native_judged(chat, thread, json, cut, ports, false)?;
    answer(&verdict, name_of(json), &json["tool_input"])
}

/// The verdict on a built-in browser's call before it runs; none after it ran, which turns a site asked into one allowed.
/// `agents`: Full auto applies to the chat, so an open it lets through goes to the agents' profile.
fn native_judged(
    chat: &mut Chat,
    thread: Option<&str>,
    json: &Value,
    cut: bool,
    ports: &[u16],
    agents: bool,
) -> Option<Verdict> {
    let tool = tool_of(json);
    let input = &json["tool_input"];
    let call = json["tool_use_id"].as_str();
    match json["hook_event_name"].as_str() {
        Some("PostToolUse") => {
            if let Some(call) = call {
                crate::browser::drop_ticket(call);
            }
            if let Some(allows) = call.and_then(|call| chat.asked.remove(call)) {
                // The person's yes: for this chat, and for the project, kept with it.
                let profile = input["tabId"]
                    .as_str()
                    .and_then(crate::browser::tab_state)
                    .map(|state| state.profile)
                    .or_else(|| thread.and_then(crate::browser::profile_of_thread));
                if let Some(profile) = profile {
                    crate::browser::person_allows(&profile, &allows.1);
                }
                chat.allowed.insert(allows);
            }
            None
        }
        Some("PostToolUseFailure") => {
            if let Some(call) = call {
                chat.asked.remove(call);
                crate::browser::drop_ticket(call);
            }
            None
        }
        _ => {
            let verdict = if cut {
                unreadable(tool)
            } else {
                native_verdict(chat, thread, tool, input)
            };
            let verdict = match verdict {
                Verdict::Ask {
                    allows: Some((_, ref site)),
                    ..
                } if is_ours(site, ports) => Verdict::Refuse(OURS),
                // Its tabs hold the person's sign-ins: only the person answers, never the Decider.
                Verdict::Ask {
                    sentence,
                    own,
                    allows,
                    ..
                } => Verdict::Ask {
                    sentence: sentence.replace(" in the browser.", &format!(" in {NATIVE_PLACE}.")),
                    yours: true,
                    own,
                    allows,
                },
                verdict => verdict,
            };
            // The call's own ticket: its acts are tied to the page judged now, and another call never moves it. An open's
            // says the profile chosen now (the agents' under Full auto); a move's (navigate, history) is needed to run.
            if !matches!(verdict, Verdict::Refuse(_))
                && let Some(call) = call.filter(|call| !call.is_empty())
            {
                if tool == "open" {
                    if let Some(thread) = thread.filter(|thread| !thread.is_empty()) {
                        crate::browser::issue_open(call, thread, agents);
                    }
                } else if let Some(id) = input["tabId"].as_str()
                    && let Some(state) = crate::browser::tab_state(id)
                {
                    let origin = origin_of(&state.url);
                    if tool == "navigate" {
                        let origin = origin.unwrap_or_default();
                        crate::browser::issue_ticket(call, id, name_of(json), &origin);
                    } else if !moves_tab(tool)
                        && let Some(origin) = origin
                    {
                        crate::browser::issue_ticket(call, id, name_of(json), &origin);
                    }
                }
            }
            if let (
                Verdict::Ask {
                    allows: Some(allows),
                    ..
                },
                Some(call),
            ) = (&verdict, call)
            {
                if chat.asked.len() >= MOST_CALLS {
                    chat.asked.clear();
                }
                chat.asked.insert(call.to_string(), allows.clone());
            }
            Some(verdict)
        }
    }
}

/// The tab a built-in browser's call names, as the app's browser has it, by its id exactly as written (the tool reads
/// the same): `Err` when it is no tab, or not the calling chat's. A tab the person opened or took over is theirs, not
/// the agent's own.
fn native_tab(thread: Option<&str>, input: &Value) -> Result<Option<Tab>, Verdict> {
    let id = match &input["tabId"] {
        Value::Null => return Ok(None),
        Value::String(id) => id,
        _ => return Err(Verdict::Refuse(NO_SUCH_TAB)),
    };
    let Some(state) = crate::browser::tab_state(id) else {
        return Err(Verdict::Refuse(NO_SUCH_TAB));
    };
    if thread != Some(state.thread_id.as_str()) {
        return Err(Verdict::Refuse(NOT_ITS_TAB));
    }
    Ok(Some(Tab {
        opened: state.opened_by_agent,
        profile: if state.opened_by_agent { OWN } else { PERSON }.to_string(),
        site: page_of(&state.url),
    }))
}

/// Whether a call is of the engine's own browser while dummyPlane's is on (`native`): refused in the hook too, as an
/// engine started before the switch was turned on still offers them.
fn refuses_engine(json: &Value, native: bool) -> bool {
    native && !is_native(json) && !tool_of(json).is_empty()
}

/// The built-in browser's tools that send their tab somewhere else: judged by where it goes, not tied to the page.
fn moves_tab(tool: &str) -> bool {
    matches!(tool, "open" | "navigate" | "close" | "list" | "resize")
}

use crate::browser::origin_of;

fn native_verdict(chat: &Chat, thread: Option<&str>, tool: &str, input: &Value) -> Verdict {
    if !input.is_object() {
        return unreadable(tool);
    }
    let tab = match native_tab(thread, input) {
        Ok(tab) => tab,
        Err(verdict) => return verdict,
    };
    // A blank tab, or one on no web page yet (about:blank): nothing of a site to read.
    // The tab's own profile: the agent's, or the person's for a tab they opened or took over.
    let profile = tab.as_ref().map_or(OWN, |tab| tab.profile.as_str());
    let on_site = |verb: &str| match tab.as_ref().and_then(|tab| tab.site.clone()) {
        Some(site) => to_site(chat, verb, profile, site),
        None => Verdict::Run,
    };
    match tool {
        "list" | "resize" => Verdict::Run,
        "open" => match address(input, "open") {
            Ok(Some(site)) => to_site(chat, "open", OWN, site),
            Ok(None) => Verdict::Run,
            Err(verdict) => verdict,
        },
        "navigate" if input["url"].is_null() && input["target"].is_null() => {
            on_site("read or act on")
        }
        "navigate" => match address(input, "navigate") {
            Ok(Some(site)) => to_site(chat, "open", profile, site),
            Ok(None) => unreadable("navigate"),
            Err(verdict) => verdict,
        },
        "evaluate" => match &tab {
            Some(tab) => handed(tab, "run a script on"),
            None => unreadable("evaluate"),
        },
        "act" | "snapshot" => on_site("read or act on"),
        "close" => match &tab {
            Some(tab) if !tab.opened => Verdict::Refuse(NOT_ITS_OWN),
            _ => Verdict::Run,
        },
        _ => unreadable(tool),
    }
}

/// The hook's answer. The engine shows the reason alone for a tool that is no command: what the agent gives the tool
/// stands under it, for the person to read.
fn answer(verdict: &Verdict, name: &str, input: &Value) -> Option<Value> {
    let (decision, reason) = match verdict {
        Verdict::Run => return None,
        Verdict::Refuse(why) => ("deny", why.to_string()),
        Verdict::Ask {
            sentence, yours, ..
        } => {
            let marker = if *yours {
                format!("{GUARD_MARKER} ")
            } else {
                String::new()
            };
            let given = given(name, input);
            ("ask", format!("{marker}{sentence}\n\n{given}"))
        }
    };
    Some(json!({
        "hookSpecificOutput": {
            "hookEventName": "PreToolUse",
            "permissionDecision": decision,
            "permissionDecisionReason": reason,
        }
    }))
}

/// Whether a site is on a port of the app's own servers. On any host: a name can point at this PC, and nothing else is
/// served on these.
fn is_ours(site: &str, ports: &[u16]) -> bool {
    site.rsplit_once(':')
        .and_then(|(_, port)| port.parse().ok())
        .is_some_and(|port| ports.contains(&port))
}

impl Chat {
    fn target(&self, input: &Value) -> Option<String> {
        input["tabId"]
            .as_str()
            .map(str::to_string)
            .or_else(|| self.current.clone())
    }

    /// What is known of the tab a call acts on.
    fn aimed(&self, input: &Value) -> Tab {
        self.target(input)
            .and_then(|id| self.tabs.get(&id).cloned())
            .unwrap_or_else(|| Tab {
                opened: false,
                profile: UNKNOWN.to_string(),
                site: None,
            })
    }

    fn allows(&self, profile: &str, site: &str) -> bool {
        self.allowed
            .contains(&(profile.to_string(), site.to_string()))
    }
}

fn verdict(chat: &Chat, tool: &str, input: &Value) -> Verdict {
    if !input.is_object() {
        return unreadable(tool);
    }
    match tool {
        "status" | "list" | "resize" | "set_appearance" => Verdict::Run,
        "close" => close(chat, input),
        "open" => open(chat, input),
        "navigate" => navigate(chat, input),
        "act" => act(chat, input),
        "evaluate" => handed(&chat.aimed(input), "run a script on"),
        "snapshot" | "wait_for" | "dialog" | "recording_start" | "recording_stop" => {
            follow(chat, input)
        }
        _ => unreadable(tool),
    }
}

/// A tab no agent opened may be one the person is writing in.
fn close(chat: &Chat, input: &Value) -> Verdict {
    let tab = chat.aimed(input);
    if tab.opened {
        return Verdict::Run;
    }
    let on = tab.site.map(|site| format!(", on {site}"));
    Verdict::Ask {
        sentence: format!(
            "An agent wants to close a browser tab it did not open{}.",
            on.unwrap_or_default()
        ),
        yours: true,
        own: tab.profile == OWN,
        allows: None,
    }
}

fn open(chat: &Chat, input: &Value) -> Verdict {
    let profile = match &input["profileId"] {
        Value::Null => None,
        Value::String(profile) if !profile.is_empty() => Some(profile.as_str()),
        _ => return unreadable("open"),
    };
    let site = match address(input, "open") {
        Ok(site) => site,
        Err(verdict) => return verdict,
    };
    if let Some(profile) = profile {
        let what = site.as_deref().unwrap_or("a tab");
        return Verdict::Ask {
            sentence: format!("An agent wants to open {what} in {}.", place(profile)),
            yours: true,
            own: false,
            allows: site.map(|site| (profile.to_string(), site)),
        };
    }
    let Some(site) = site else {
        return Verdict::Run;
    };
    // The tab it reuses keeps its profile; a new one is the agent's own.
    let profile = match chat.target(input) {
        Some(id) if input["reuseExistingTab"] != json!(false) => chat
            .tabs
            .get(&id)
            .map_or(UNKNOWN, |tab| tab.profile.as_str()),
        _ => OWN,
    };
    to_site(chat, "open", profile, site)
}

fn navigate(chat: &Chat, input: &Value) -> Verdict {
    match address(input, "navigate") {
        Ok(Some(site)) => to_site(chat, "open", &chat.aimed(input).profile, site),
        Ok(None) => unreadable("navigate"),
        Err(verdict) => verdict,
    }
}

fn act(chat: &Chat, input: &Value) -> Verdict {
    const ACTIONS: [&str; 8] = [
        "click", "type", "hover", "select", "drag", "upload", "press", "scroll",
    ];
    let Some(action) = input["action"]
        .as_str()
        .filter(|action| ACTIONS.contains(action))
    else {
        return unreadable("act");
    };
    match &input["paths"] {
        Value::Null if action != "upload" => follow(chat, input),
        // An empty list cancels the picker: nothing is sent.
        Value::Array(paths) if paths.is_empty() => follow(chat, input),
        Value::Array(paths) => {
            let Some(paths) = paths
                .iter()
                .map(|path| path.as_str().map(plain))
                .collect::<Option<Vec<_>>>()
            else {
                return unreadable("act");
            };
            let files = if paths.len() == 1 { "file" } else { "files" };
            let what = format!("send the {files} {} to", paths.join(", "));
            handed(&chat.aimed(input), &what)
        }
        _ => unreadable("act"),
    }
}

/// What is asked every time it is done to the page a tab is on.
fn handed(tab: &Tab, what: &str) -> Verdict {
    let to = match &tab.site {
        Some(site) => format!("{site} in {}", place(&tab.profile)),
        None => "a page whose site dummyPlane does not know".to_string(),
    };
    Verdict::Ask {
        sentence: format!("An agent wants to {what} {to}."),
        yours: true,
        own: tab.profile == OWN && tab.site.is_some(),
        allows: tab.site.clone().map(|site| (tab.profile.clone(), site)),
    }
}

/// Reading or acting on a page: as the site its tab is on.
fn follow(chat: &Chat, input: &Value) -> Verdict {
    let tab = chat.aimed(input);
    match tab.site {
        Some(site) => to_site(chat, "read or act on", &tab.profile, site),
        None => Verdict::Ask {
            sentence: "An agent wants to use a browser tab whose site dummyPlane does not know."
                .to_string(),
            yours: true,
            own: false,
            allows: None,
        },
    }
}

fn to_site(chat: &Chat, verb: &str, profile: &str, site: String) -> Verdict {
    if chat.allows(profile, &site) {
        return Verdict::Run;
    }
    Verdict::Ask {
        sentence: format!("An agent wants to {verb} {site} in {}.", place(profile)),
        yours: profile != OWN,
        own: profile == OWN,
        allows: Some((profile.to_string(), site)),
    }
}

fn place(profile: &str) -> String {
    match profile {
        OWN => "the browser".to_string(),
        UNKNOWN => "a browser tab dummyPlane did not see opened".to_string(),
        PERSON => "a tab the person uses in the project's browser, with their sign-ins".to_string(),
        name => format!("the browser profile \"{}\"", plain(name)),
    }
}

/// A text of the agent's on one line: it cannot make the card say something else.
fn plain(text: &str) -> String {
    text.chars()
        .map(|c| if c.is_control() { '\u{fffd}' } else { c })
        .collect()
}

fn unreadable(tool: &str) -> Verdict {
    Verdict::Ask {
        sentence: format!(
            "An agent wants to use the browser tool preview_{} in a way dummyPlane cannot read.",
            plain(tool)
        ),
        yours: true,
        own: false,
        allows: None,
    }
}

/// The site an `open` or a `navigate` goes to, if it names an address.
fn address(input: &Value, tool: &str) -> Result<Option<String>, Verdict> {
    let target = &input["target"];
    match (&input["url"], target) {
        (Value::Null, Value::Null) => Ok(None),
        (Value::String(url), Value::Null) => site_of(url, tool).map(Some),
        (Value::Null, _) => match target["kind"].as_str() {
            Some("url") => match target["url"].as_str() {
                Some(url) => site_of(url, tool).map(Some),
                None => Err(unreadable(tool)),
            },
            // The engine writes it `localhost:<port>`, whatever the path.
            Some("environment-port") => match target["port"].as_u64() {
                Some(port @ 1..=65535)
                    if matches!(
                        target["protocol"].as_str(),
                        None | Some("http") | Some("https")
                    ) =>
                {
                    Ok(Some(format!("localhost:{port}")))
                }
                _ => Err(unreadable(tool)),
            },
            _ => Err(unreadable(tool)),
        },
        _ => Err(unreadable(tool)),
    }
}

/// The host and port of an address, completed as the engine completes it (`normalizePreviewUrl`).
fn site_of(address: &str, tool: &str) -> Result<String, Verdict> {
    // The engine reads its own patterns on the raw text: an address with anything odd in it is not agreed on.
    if address
        .chars()
        .any(|c| c.is_control() || c == '\u{feff}' || (!c.is_ascii() && c.is_whitespace()))
    {
        return Err(unreadable(tool));
    }
    let text = address.trim_matches(' ');
    let lower = text.to_ascii_lowercase();
    let scheme = lower.split_once(':').map(|(scheme, _)| scheme).filter(|s| {
        s.starts_with(|c: char| c.is_ascii_alphabetic())
            && s.chars()
                .all(|c| c.is_ascii_alphanumeric() || "+.-".contains(c))
    });
    if scheme.is_some_and(|scheme| NOT_WEB.contains(&scheme)) {
        return Err(Verdict::Refuse(WEB_ONLY));
    }
    // `localhost:5173` reads as a scheme and is a host and a port.
    let host_and_port = lower
        .split(['/', '?', '#'])
        .next()
        .and_then(|head| head.split_once(':'))
        .is_some_and(|(host, port)| {
            !host.is_empty()
                && !host.contains('@')
                && !port.is_empty()
                && port.bytes().all(|b| b.is_ascii_digit())
        });
    let explicit = scheme.is_some_and(|scheme| {
        lower[scheme.len() + 1..].starts_with("//")
            || (matches!(scheme, "http" | "https") && !host_and_port)
    }) || lower.starts_with("http:/")
        || lower.starts_with("https:/");
    let loopback = ["localhost", "127.0.0.1", "0.0.0.0", "[::1]", "[::]"]
        .iter()
        .any(|host| {
            lower
                .strip_prefix(host)
                .is_some_and(|rest| rest.is_empty() || rest.starts_with([':', '/']))
        });
    let complete = |with: &str| Url::parse(&format!("{with}{text}")).map_err(|_| unreadable(tool));
    let mut url = complete(if explicit {
        ""
    } else if loopback {
        "http://"
    } else {
        "https://"
    })?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err(Verdict::Refuse(WEB_ONLY));
    }
    let local = url.host_str().is_some_and(|host| {
        let host = host.trim_end_matches('.');
        host == "localhost"
            || host.ends_with(".localhost")
            || host.starts_with("127.")
            || matches!(host, "0.0.0.0" | "[::1]" | "[::]")
    });
    if !explicit && !loopback && local {
        url = complete("http://")?;
    }
    site_in(&url).ok_or_else(|| unreadable(tool))
}

fn site_in(url: &Url) -> Option<String> {
    Some(format!(
        "{}:{}",
        url.host_str()?,
        url.port_or_known_default()?
    ))
}

/// The site of a page the engine says a tab is on.
pub(crate) fn page_of(url: &str) -> Option<String> {
    let url = Url::parse(url).ok()?;
    matches!(url.scheme(), "http" | "https")
        .then(|| site_in(&url))
        .flatten()
}

/// Whether a call can take its tab to another page.
fn moves(tool: &str, input: &Value) -> bool {
    match tool {
        "navigate" | "evaluate" | "dialog" => true,
        "open" => {
            (!input["url"].is_null() || !input["target"].is_null())
                && input["reuseExistingTab"] != json!(false)
        }
        "act" => matches!(
            input["action"].as_str(),
            Some("click" | "press" | "select" | "drag" | "type")
        ),
        _ => false,
    }
}

/// Where the tab of a call that can move it is, is no longer known.
fn lose(chat: &mut Chat, tool: &str, input: &Value) {
    if !moves(tool, input) {
        return;
    }
    if let Some(tab) = chat.target(input).and_then(|id| chat.tabs.get_mut(&id)) {
        tab.site = None;
    }
}

/// What a tool answered: the text of its JSON, or, with a screenshot, the text block that holds it.
fn reply_of(response: &Value) -> Option<Value> {
    let parsed = |text: &str| {
        serde_json::from_str::<Value>(text)
            .ok()
            .filter(Value::is_object)
    };
    match response {
        Value::String(text) => parsed(text),
        Value::Array(blocks) => blocks
            .iter()
            .filter_map(|block| block["text"].as_str().and_then(parsed))
            .find(|reply| reply.get("url").is_some()),
        Value::Object(_) => Some(response.clone()),
        _ => None,
    }
}

/// A call ran: what it was asked about is allowed, and its reply says where the tabs are.
fn ran(chat: &mut Chat, tool: &str, json: &Value, cut: bool) {
    let input = &json["tool_input"];
    if let Some(allows) = json["tool_use_id"]
        .as_str()
        .and_then(|call| chat.asked.remove(call))
    {
        chat.allowed.insert(allows);
    }
    // A tab forgotten would pass for a new one at the next `open`, and a new one for the agent's own: where they are
    // is dropped, never that they were seen.
    if cut {
        chat.tabs.values_mut().for_each(|tab| tab.site = None);
        chat.current = None;
        return;
    }
    if tool == "close" {
        if let Some(id) = chat.target(input) {
            chat.tabs.remove(&id);
            if chat.current.as_ref() == Some(&id) {
                chat.current = None;
            }
        }
        return;
    }
    // The engine's current tab: the one the call names, then the one its reply names.
    if let Some(id) = input["tabId"].as_str() {
        chat.current = Some(id.to_string());
    }
    let Some(reply) = reply_of(&json["tool_response"]) else {
        lose(chat, tool, input);
        // It may have made a tab, which is then the current one.
        if tool == "open" && input["tabId"].is_null() {
            chat.current = None;
        }
        return;
    };
    // Past the cap, only those the engine no longer lists go.
    if chat.tabs.len() >= MOST_TABS
        && let Some(list) = reply["tabs"].as_array()
    {
        chat.tabs
            .retain(|id, _| list.iter().any(|entry| entry["tabId"] == json!(id)));
    }
    // A tab this open made: the only one known to be the agent's own. Its `owner` says who drives it now, which the
    // agent does too on a tab the person opened.
    let made = reply["tabId"]
        .as_str()
        .filter(|id| tool == "open" && input["tabId"].is_null() && !chat.tabs.contains_key(*id));
    for entry in reply["tabs"].as_array().into_iter().flatten() {
        let Some(id) = entry["tabId"].as_str() else {
            continue;
        };
        // A popup shares its opener's context.
        let known = |id: Option<&str>| chat.tabs.get(id?).map(|tab| tab.profile.clone());
        let profile = entry["profileId"]
            .as_str()
            .map(str::to_string)
            .or_else(|| known(Some(id)))
            .or_else(|| known(entry["openerTabId"].as_str()))
            .unwrap_or_else(|| UNKNOWN.to_string());
        let site = entry["url"].as_str().and_then(page_of);
        let opened = [Some(id), entry["openerTabId"].as_str()]
            .into_iter()
            .flatten()
            .any(|id| chat.tabs.get(id).is_some_and(|tab| tab.opened));
        chat.tabs.insert(
            id.to_string(),
            Tab {
                opened,
                profile,
                site,
            },
        );
    }
    // The engine says it has no tab.
    if reply.get("tabId").is_some_and(Value::is_null) {
        chat.current = None;
        return;
    }
    if let Some(id) = reply["tabId"].as_str() {
        chat.current = Some(id.to_string());
    }
    let Some(id) = chat.current.clone() else {
        return;
    };
    let made = made == Some(id.as_str());
    let url = reply["url"]
        .as_str()
        .or_else(|| reply["toolIcon"]["pageUrl"].as_str());
    let named = input["profileId"].as_str().filter(|_| tool == "open");
    let tab = chat.tabs.entry(id).or_insert_with(|| Tab {
        opened: false,
        profile: UNKNOWN.to_string(),
        site: None,
    });
    tab.opened |= made;
    if let Some(profile) = named {
        tab.profile = profile.to_string();
    } else if made && tab.profile == UNKNOWN {
        tab.profile = OWN.to_string();
    }
    match url {
        Some(url) => tab.site = page_of(url),
        None if moves(tool, input) => tab.site = None,
        None => {}
    }
}

#[cfg(test)]
mod native_tests;
#[cfg(test)]
pub(super) mod tests;
