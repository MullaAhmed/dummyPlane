//! The pure rules of the built-in browser's host: no window, no COM, so that they are tested on their own.

use sha2::{Digest, Sha256};

/// A folder as two spellings of it are told to be one: Windows folders do not care for case, slashes or a last slash.
fn folder_key(folder: &str) -> String {
    let slashed = folder.trim().replace('\\', "/");
    slashed.trim_end_matches('/').to_lowercase()
}

/// The WebView2 profile of a project: `p` and 16 hex of a hash of its folder. The same folder gives the same profile,
/// whatever its spelling, so that the sign-ins of a project are kept (a profile name holds letters, digits and `_` only).
pub fn profile_name(project_folder: &str) -> String {
    let digest = Sha256::digest(folder_key(project_folder).as_bytes());
    let mut name = String::from("p");
    for byte in &digest[..8] {
        name.push_str(&format!("{byte:02x}"));
    }
    name
}

/// The WebView2 profile of a project's agents: `a` and the same 16 hex as the project's own (`profile_name`), so the two
/// are told apart and tied to one project. It never holds the person's sign-ins, and nothing is copied between the two.
pub fn agents_profile_name(project_folder: &str) -> String {
    let own = profile_name(project_folder);
    format!("a{}", &own[1..])
}

/// What `browser_native_picture` answers: the width (u32 LE), the height (u32 LE), then the BGRA rows, top first.
pub fn pack_picture(width: u32, height: u32, bgra: &[u8]) -> Result<Vec<u8>, String> {
    let expected = (width as usize)
        .checked_mul(height as usize)
        .and_then(|pixels| pixels.checked_mul(4))
        .ok_or("the picture is too large")?;
    if bgra.len() != expected {
        return Err(format!(
            "a {width}x{height} picture holds {expected} bytes, not {}",
            bgra.len()
        ));
    }
    let mut out = Vec::with_capacity(8 + bgra.len());
    out.extend_from_slice(&width.to_le_bytes());
    out.extend_from_slice(&height.to_le_bytes());
    out.extend_from_slice(bgra);
    Ok(out)
}

/// A rectangle as the page gives it: device pixels of the main webview.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Rect {
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
}

/// Where a live view's container goes in the window: the webview's own place in the window is added, and a view is at
/// least one pixel wide and high (a zero-sized window cannot be shown).
pub fn window_rect(rect: Rect, webview_offset: (i32, i32)) -> Rect {
    Rect {
        x: rect.x.saturating_add(webview_offset.0),
        y: rect.y.saturating_add(webview_offset.1),
        w: rect.w.max(1),
        h: rect.h.max(1),
    }
}

/// Where a parked view stands: shown, but far outside the window's client area.
pub const PARKED_X: i32 = -20000;

/// The corner of a live view (CSS px), and what it is in device pixels at `dpi` (96 is 100 %).
pub const LIVE_CORNER_CSS_PX: f64 = 10.0;

pub fn corner_radius(css_px: f64, dpi: u32) -> i32 {
    (css_px * f64::from(dpi.max(96)) / 96.0).round() as i32
}

/// The keys the app keeps for itself while a page has the keyboard: everything with Ctrl, except what a page uses to
/// edit (copy, paste, cut, select all, undo, redo, find) and what moves or erases by word. Ctrl with Alt is AltGr on
/// many keyboards: it types characters, so it is the page's. The modifier keys alone are the page's as well.
pub fn is_app_shortcut(virtual_key: u32, ctrl: bool, alt: bool) -> bool {
    if !ctrl || alt {
        return false;
    }
    // Shift, Ctrl, Alt, then the left and right ones.
    if matches!(virtual_key, 0x10..=0x12 | 0xA0..=0xA5) {
        return false;
    }
    // C V X A Z Y F
    const EDITING: [u32; 7] = [0x43, 0x56, 0x58, 0x41, 0x5A, 0x59, 0x46];
    // Backspace, Delete, Left, Right, Home, End, Insert: word-wise editing and Ctrl+Insert.
    const MOVING: [u32; 7] = [0x08, 0x2E, 0x25, 0x27, 0x24, 0x23, 0x2D];
    !EDITING.contains(&virtual_key) && !MOVING.contains(&virtual_key)
}

/// A virtual key as the app's key handlers name it (what `KeyboardEvent.key` says for it, letters in lower case).
pub fn key_name(virtual_key: u32) -> String {
    let name = match virtual_key {
        0x30..=0x39 | 0x41..=0x5A => {
            return char::from_u32(virtual_key)
                .unwrap_or('?')
                .to_ascii_lowercase()
                .to_string();
        }
        0x60..=0x69 => {
            return char::from_u32(virtual_key - 0x60 + 0x30)
                .unwrap_or('?')
                .to_string();
        }
        0x70..=0x87 => return format!("F{}", virtual_key - 0x6F),
        0x08 => "Backspace",
        0x09 => "Tab",
        0x0D => "Enter",
        0x1B => "Escape",
        0x20 => " ",
        0x21 => "PageUp",
        0x22 => "PageDown",
        0x23 => "End",
        0x24 => "Home",
        0x25 => "ArrowLeft",
        0x26 => "ArrowUp",
        0x27 => "ArrowRight",
        0x28 => "ArrowDown",
        0x2D => "Insert",
        0x2E => "Delete",
        0x6B => "+",
        0xBB => "=",
        0x6D | 0xBD => "-",
        0xBA => ";",
        0xBC => ",",
        0xBE => ".",
        0xBF => "/",
        0xC0 => "`",
        0xDB => "[",
        0xDC => "\\",
        0xDD => "]",
        0xDE => "'",
        other => return format!("vk{other:02X}"),
    };
    name.to_string()
}

/// A page the commands may open: the web and the blank page. Nothing that reads the PC's files or runs script.
pub fn is_allowed_url(url: &str) -> bool {
    let lower = url.trim().to_ascii_lowercase();
    lower == "about:blank" || lower.starts_with("http://") || lower.starts_with("https://")
}

/// The host and port of an https address: the key under which the guard proxy lets TLS reach a local server when a
/// view's top-level page is that very address.
/// The address a tab's TLS may reach on this PC or a private network: the https host and port it was sent to by the
/// person or a guarded agent call (`opened`), while its page is still there. A page's own navigation or pop-up opens none.
pub fn tls_reachable(url: &str, opened: Option<&(String, u16)>) -> Option<(String, u16)> {
    https_key(url).filter(|key| opened == Some(key))
}

/// The address a tab's TLS may reach now: while the address it was sent to is still loading the tab is on the page it came
/// from and the connection that loads the address comes first, so the key counts at once; once loaded, the committed page
/// must be there (`tls_reachable`).
pub fn tls_reachable_now(
    url: &str,
    opened: Option<&(String, u16)>,
    loading: bool,
) -> Option<(String, u16)> {
    if loading {
        opened.cloned()
    } else {
        tls_reachable(url, opened)
    }
}

/// What a tab keeps of the address it was sent to, once a page is committed at `url`: nothing once it is elsewhere.
pub fn tls_kept(opened: Option<(String, u16)>, url: &str) -> Option<(String, u16)> {
    opened.filter(|key| https_key(url).as_ref() == Some(key))
}

pub fn https_key(url: &str) -> Option<(String, u16)> {
    let rest = url
        .trim()
        .get(..8)
        .filter(|scheme| scheme.eq_ignore_ascii_case("https://"))?;
    let rest = &url.trim()[rest.len()..];
    let authority = rest.split(['/', '?', '#']).next()?;
    let authority = authority.rsplit('@').next()?;
    let (host, port) = if let Some(inner) = authority.strip_prefix('[') {
        let (host, after) = inner.split_once(']')?;
        (host, after.strip_prefix(':'))
    } else {
        match authority.rsplit_once(':') {
            Some((host, port)) => (host, Some(port)),
            None => (authority, None),
        }
    };
    if host.is_empty() {
        return None;
    }
    let port = match port {
        Some(port) if !port.is_empty() => port.parse::<u16>().ok()?,
        _ => 443,
    };
    Some((host.to_ascii_lowercase(), port))
}

/// Is this address on this PC or a private network, as the address itself says (an IP literal in any form the URL
/// parser knows, `localhost`, `*.localhost`)? A name that only resolves there is the guard proxy's to judge.
pub fn is_local_url(url: &str) -> bool {
    use reqwest::Url;
    use std::net::{Ipv4Addr, Ipv6Addr};
    fn v4(a: Ipv4Addr) -> bool {
        let [x, y, ..] = a.octets();
        a.is_loopback()
            || a.is_unspecified()
            || x == 10
            || (x == 172 && (16..=31).contains(&y))
            || (x == 192 && y == 168)
            || (x == 169 && y == 254)
            || (x == 100 && (64..=127).contains(&y))
    }
    fn v6(a: Ipv6Addr) -> bool {
        let first = a.segments()[0];
        a.is_loopback()
            || a.is_unspecified()
            || (first & 0xfe00) == 0xfc00
            || (first & 0xffc0) == 0xfe80
            || a.to_ipv4_mapped().is_some_and(v4)
    }
    let Ok(url) = Url::parse(url.trim()) else {
        return false;
    };
    // The parser has written any numeric form of an address as dotted decimal (or bracketed IPv6) by now.
    let Some(host) = url.host_str() else {
        return false;
    };
    let host = host
        .trim_matches(['[', ']'])
        .trim_end_matches('.')
        .to_ascii_lowercase();
    if let Ok(a) = host.parse::<Ipv4Addr>() {
        v4(a)
    } else if let Ok(a) = host.parse::<Ipv6Addr>() {
        v6(a)
    } else {
        host == "localhost" || host.ends_with(".localhost")
    }
}

/// A CDP method name: `Domain.method`, one dot, letters and digits, the domain starting upper case.
pub fn valid_cdp_method(method: &str) -> bool {
    let Some((domain, name)) = method.split_once('.') else {
        return false;
    };
    method.len() <= 120
        && domain
            .chars()
            .next()
            .is_some_and(|c| c.is_ascii_uppercase())
        && !name.is_empty()
        && !name.contains('.')
        && domain
            .chars()
            .chain(name.chars())
            .all(|c| c.is_ascii_alphanumeric())
}

/// Why a command that starts or drives a tab is refused while the built-in browser is off.
pub fn browser_off(on: bool) -> Result<(), &'static str> {
    if on {
        Ok(())
    } else {
        Err("the built-in browser is off in Settings")
    }
}

/// What a key of the person's in a page does to its history: F5 and Ctrl+R (with Shift too) load it again, Alt+Left and
/// Alt+Right step.
pub fn history_key(key: u32, ctrl: bool, alt: bool) -> Option<&'static str> {
    match (key, ctrl, alt) {
        (0x74, _, false) | (0x52, true, false) => Some("reload"),
        (0x25, false, true) => Some("back"),
        (0x27, false, true) => Some("forward"),
        _ => None,
    }
}

/// Whether a load of the person's needs the host's own word for the proxy (`proxy::LOAD_HEADER`): plain http to anything but
/// this PC as written (`localhost`, a loopback IP), where the browser says itself that no page asked.
pub fn needs_token(url: &str) -> bool {
    let Ok(url) = reqwest::Url::parse(url.trim()) else {
        return false;
    };
    let Some(host) = url
        .host_str()
        .map(|h| h.trim_matches(['[', ']']).to_string())
    else {
        return false;
    };
    let loopback = host == "localhost"
        || host.ends_with(".localhost")
        || host
            .parse::<std::net::IpAddr>()
            .is_ok_and(|ip| ip.is_loopback());
    url.scheme() == "http" && !loopback
}

/// Whether a navigation that is redirected may go on: one that began at a public address is never taken to a local or
/// private one; only the very address named (by the person or a guarded call, a non-redirected start) may be local.
pub fn redirect_allowed(chain_started_local: bool, target_local: bool) -> bool {
    !target_local || chain_started_local
}

/// A file name a download may be written under: the last part of what the site suggested, without what Windows does
/// not allow in a name, and never a device's name.
pub fn safe_file_name(suggested: &str) -> String {
    let last = suggested.rsplit(['/', '\\']).next().unwrap_or_default();
    let cleaned: String = last
        .chars()
        .map(|c| {
            if c.is_control() || "<>:\"|?*".contains(c) {
                '_'
            } else {
                c
            }
        })
        .collect();
    let trimmed = cleaned.trim_matches(|c: char| c == ' ' || c == '.');
    let stem = trimmed
        .split('.')
        .next()
        .unwrap_or_default()
        .to_ascii_uppercase();
    let reserved = matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || ["COM", "LPT"].iter().any(|device| {
            stem.strip_prefix(device)
                .is_some_and(|n| n.len() == 1 && n != "0" && n.chars().all(|c| c.is_ascii_digit()))
        });
    let name: String = trimmed.chars().take(150).collect();
    if name.is_empty() {
        "download".to_string()
    } else if reserved {
        format!("_{name}")
    } else {
        name
    }
}

/// `name`, or `name (1).ext`, `name (2).ext`... for the first that `taken` does not claim.
pub fn free_name(name: &str, taken: impl Fn(&str) -> bool) -> String {
    if !taken(name) {
        return name.to_string();
    }
    let (stem, extension) = match name.rfind('.') {
        Some(dot) if dot > 0 => (&name[..dot], &name[dot..]),
        _ => (name, ""),
    };
    (1..)
        .map(|n| format!("{stem} ({n}){extension}"))
        .find(|candidate| !taken(candidate))
        .unwrap_or_else(|| name.to_string())
}

/// What the host does with a page's HTTP sign-in request (Basic, Digest, NTLM, Negotiate, or a proxy's).
#[derive(Debug, PartialEq, Eq)]
pub enum SignIn {
    /// Cancelled at once: nothing is shown and nothing is sent.
    Refuse,
    /// The person is asked inside dummyPlane, naming the site, the project and the chat.
    Ask,
}

/// A sign-in request in a tab an agent works in (`agents_tab`, either profile) is refused: no prompt opens and the agent
/// is told. In the person's own tab it is asked inside the app, once per site and load: a site the person cancelled in
/// this load (`cancelled`) is not asked again. A request whose site cannot be read is refused.
pub fn sign_in(
    agents_tab: bool,
    origin: Option<&str>,
    cancelled: &std::collections::HashSet<String>,
    waiting: usize,
) -> SignIn {
    match origin {
        _ if agents_tab || waiting >= MOST_AUTHS => SignIn::Refuse,
        Some(origin) if !origin.is_empty() && !cancelled.contains(origin) => SignIn::Ask,
        _ => SignIn::Refuse,
    }
}

/// The scheme of a sign-in challenge, named by the app (never the page's own words, which go to agents and the person).
pub fn auth_scheme(challenge: &str) -> &'static str {
    let first = challenge
        .trim_start()
        .split(|c: char| c.is_whitespace() || c == ',')
        .next()
        .unwrap_or_default();
    match first.to_ascii_lowercase().as_str() {
        "basic" => "Basic",
        "digest" => "Digest",
        "ntlm" => "NTLM",
        "negotiate" | "kerberos" => "Negotiate",
        _ => "another scheme",
    }
}

/// What a page may not do in a tab an agent works in: no passkey or Windows Hello request, no print dialog, no payment
/// sheet (`agent-locks.js`, every document and frame, before the page's scripts).
pub const AGENT_LOCKS: &str = include_str!("agent-locks.js");
/// The browser-check's tabs also keep off the person's clipboard (`check-locks.js`).
pub const CHECK_LOCKS: &str = include_str!("check-locks.js");
/// CDP `WebAuthn.enable` with no UI of the browser's own, and the virtual authenticator that then takes every passkey
/// request of the tab's target, so that none reaches Windows (it verifies no one, so nothing is signed in).
pub const WEBAUTHN_ENABLE: &str = r#"{"enableUI":false}"#;
pub const VIRTUAL_AUTHENTICATOR: &str = r#"{"options":{"protocol":"ctap2","transport":"internal","hasResidentKey":true,"hasUserVerification":true,"isUserVerified":false,"automaticPresenceSimulation":false}}"#;

/// The scripts a tab is locked with before its first page: an agent's tab (`agents_tab`: opened by an agent, either
/// profile, pop-ups of it included) gets the agents' locks, and every tab of the browser-check (`check`) gets them and the
/// clipboard's. A person's tab gets none: their passkeys and print are theirs.
pub fn locks_for(agents_tab: bool, check: bool) -> Vec<&'static str> {
    match (agents_tab, check) {
        (_, true) => vec![AGENT_LOCKS, CHECK_LOCKS],
        (true, false) => vec![AGENT_LOCKS],
        (false, false) => Vec::new(),
    }
}

/// A tab's frames and workers wait for the host before their first script (`Target.setAutoAttach`,
/// `waitForDebuggerOnStart`): in a locked tab the host puts the passkey layer on each one, then lets it run. A call of the
/// agent tools to the same method cannot turn the wait off there (it is the same DevTools client).
pub const AUTO_ATTACH_WAITING: &str =
    r#"{"autoAttach":true,"waitForDebuggerOnStart":true,"flatten":true}"#;

/// What takes the lock out of a tab and of each of its frames again, in this order: new frames wait no more, the virtual
/// authenticator goes with its domain, and one that waited runs.
pub const UNLOCK: [(&str, &str); 3] = [
    (
        "Target.setAutoAttach",
        r#"{"autoAttach":true,"waitForDebuggerOnStart":false,"flatten":true}"#,
    ),
    ("WebAuthn.disable", "{}"),
    ("Runtime.runIfWaitingForDebugger", "{}"),
];

/// The parameters of a CDP call as the host sends them: in a locked tab, `Target.setAutoAttach` always waits.
pub fn cdp_params(method: &str, params: &str, locked: bool) -> String {
    if !(locked && method == "Target.setAutoAttach") {
        return params.to_string();
    }
    let mut value: serde_json::Value =
        serde_json::from_str(params).unwrap_or_else(|_| serde_json::json!({}));
    if !value.is_object() {
        value = serde_json::json!({});
    }
    value["waitForDebuggerOnStart"] = serde_json::Value::Bool(true);
    value.to_string()
}

/// What the host does for a target attached in a locked tab, by its type, and whether the target may run when a step
/// fails. A frame or a page gets the passkey layer, then waits for its own frames too, and never runs without it. A
/// worker (it has no `navigator.credentials`) is only let run. Any other kind (a worklet…) gets the same steps, and runs
/// even when they fail: it is no frame, so it cannot ask for a passkey, and it must not hold its page back for good.
pub fn frame_steps(kind: &str) -> (Vec<(&'static str, &'static str)>, bool) {
    let resume = ("Runtime.runIfWaitingForDebugger", "{}");
    let layer = vec![
        ("WebAuthn.enable", WEBAUTHN_ENABLE),
        ("WebAuthn.addVirtualAuthenticator", VIRTUAL_AUTHENTICATOR),
        ("Target.setAutoAttach", AUTO_ATTACH_WAITING),
        resume,
    ];
    match kind {
        "iframe" | "page" | "tab" => (layer, false),
        "worker" | "shared_worker" | "service_worker" => (vec![resume], true),
        _ => (layer, true),
    }
}

/// How long a frame may wait for its lock, in seconds the UI thread was there to hear the answers (`Frames::tick`): a PC
/// that slept, or a window that hung, is not held against it. A lock takes milliseconds.
pub const FRAME_LOCK_SECONDS: u32 = 15;

/// The frames and workers attached in a tab, by their CDP session, and those of them that wait for their lock. One is
/// never let run without it: when an answer does not come, or a step failed and the frame is still there, its tab is
/// closed (`frameHeld`). They are known from the tab's start: one attached is not told again to a tab locked later.
#[derive(Default)]
pub struct Frames(std::collections::HashMap<String, Frame>);

struct Frame {
    /// The session it hangs from (none: the top page).
    parent: Option<String>,
    kind: String,
    /// The step of its lock it waits for, and for how long. None: it waits for nothing.
    waits: Option<(&'static str, u32)>,
}

/// What becomes of a tab whose lock had no answer in its time.
#[derive(Debug, PartialEq, Eq)]
pub enum Silent {
    /// An agent's tab: closed.
    Close,
    /// A person's tab that was never locked whole: no agent did anything there, it is theirs as before.
    Undo,
    /// A person's tab that was locked whole: an agent's script may be in its page, so the lock stays.
    Keep,
}

pub fn silent(locked_at_start: bool, whole: bool) -> Silent {
    match (locked_at_start, whole) {
        (true, _) => Silent::Close,
        (false, false) => Silent::Undo,
        (false, true) => Silent::Keep,
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum Held {
    Nobody,
    Waiting,
    /// One has waited its time: the step whose answer did not come.
    TooLong(&'static str),
}

impl Frames {
    pub fn attached(&mut self, session: &str, parent: Option<String>, kind: &str) {
        let frame = Frame {
            parent,
            kind: kind.to_string(),
            waits: None,
        };
        self.0.insert(session.to_string(), frame);
    }

    /// Every frame there is now: its session and its type.
    pub fn known(&self) -> Vec<(String, String)> {
        self.0
            .iter()
            .map(|(session, frame)| (session.clone(), frame.kind.clone()))
            .collect()
    }

    /// The page's own frames among them, each with the session it hangs from.
    pub fn pages(&self) -> Vec<(String, Option<String>)> {
        self.0
            .iter()
            .filter(|(_, frame)| frame.kind == "iframe")
            .map(|(session, frame)| (session.clone(), frame.parent.clone()))
            .collect()
    }

    /// Its lock is at `step`: it waits from the first one on.
    pub fn at(&mut self, session: &str, step: &'static str) {
        if let Some(frame) = self.0.get_mut(session) {
            let waited = frame.waits.map_or(0, |(_, waited)| waited);
            frame.waits = Some((step, waited));
        }
    }

    pub fn released(&mut self, session: &str) {
        if let Some(frame) = self.0.get_mut(session) {
            frame.waits = None;
        }
    }

    /// A frame left the page: it waits no more, nor do the frames in it, which nothing else tells.
    pub fn gone(&mut self, session: &str) {
        self.0.remove(session);
        let inside: Vec<String> = self
            .0
            .iter()
            .filter(|(_, frame)| frame.parent.as_deref() == Some(session))
            .map(|(inside, _)| inside.clone())
            .collect();
        for inside in inside {
            self.gone(&inside);
        }
    }

    /// Those that waited their time are waited for no more; they are not let run.
    pub fn give_up(&mut self) {
        for frame in self.0.values_mut() {
            frame.waits = frame
                .waits
                .filter(|(_, waited)| *waited < FRAME_LOCK_SECONDS);
        }
    }

    pub fn none_waits(&self) -> bool {
        self.0.values().all(|frame| frame.waits.is_none())
    }

    /// A second has passed on the UI thread.
    pub fn tick(&mut self) -> Held {
        let mut held = Held::Nobody;
        for (step, waited) in self.0.values_mut().filter_map(|frame| frame.waits.as_mut()) {
            *waited += 1;
            if *waited >= FRAME_LOCK_SECONDS {
                return Held::TooLong(step);
            }
            held = Held::Waiting;
        }
        held
    }
}

/// A window a locked tab's page opens (`window.open`, a link to a new window): never handed the opener's view. Its
/// address opens in a fresh tab of the same chat, locked before its first page, with no link back to the opener
/// (`window.open` answers null). Only a public web address opens; a blank one, another scheme or this PC: nothing.
pub fn popup_target(uri: &str) -> Option<String> {
    let uri = uri.trim();
    (is_allowed_url(uri)
        && !is_local_url(uri)
        && (uri.starts_with("http://") || uri.starts_with("https://")))
    .then(|| uri.to_string())
}

/// The most windows a locked tab's page has opened within `POPUP_WINDOW`; past them a window is dropped.
pub const MOST_POPUPS: usize = 3;
pub const POPUP_WINDOW: std::time::Duration = std::time::Duration::from_secs(60);

/// Whether a locked tab's page may have a window opened now: only right after a click or a key in the page
/// (`user_initiated`), and at most `MOST_POPUPS` within `POPUP_WINDOW` (`recent`, kept here). A window refused counts
/// for nothing.
pub fn popup_allowed(
    user_initiated: bool,
    recent: &mut std::collections::VecDeque<std::time::Instant>,
    now: std::time::Instant,
) -> bool {
    while recent
        .front()
        .is_some_and(|at| now.saturating_duration_since(*at) >= POPUP_WINDOW)
    {
        recent.pop_front();
    }
    if !user_initiated || recent.len() >= MOST_POPUPS {
        return false;
    }
    recent.push_back(now);
    true
}

/// Whether a failed process ends a locked tab (`COREWEBVIEW2_PROCESS_FAILED_KIND`): only the tab's own browser (0),
/// page (1) or frame (3) process that exited. A page slow to answer (2), a utility (4), sandbox helper (5), GPU (6) or
/// plug-in (7, 8) process, or one not known (9), closes nothing: its passkey locks are where they were.
pub fn closes_locked_tab(kind: i32) -> bool {
    matches!(kind, 0 | 1 | 3)
}

/// The most sign-in requests of a tab waiting for the person at once: past them a request is cancelled.
pub const MOST_AUTHS: usize = 4;

/// A server name no address has (`.invalid` is reserved): the only one the browser may send the Windows account to by
/// itself. With an allow list set, Chromium stops sending it to intranet sites of its own accord.
pub const NO_AMBIENT_SIGN_IN: &str = "dummyplane.invalid";

#[cfg(test)]
mod tests {
    use std::collections::HashSet;

    /// A sign-in asked by a page: refused in a tab an agent works in, whatever the site; asked in the person's tab once
    /// per site and load; refused when its site cannot be read.
    #[test]
    fn a_sign_in_request_is_refused_in_an_agents_tab_and_asked_once_per_site_in_the_persons() {
        let none = HashSet::new();
        assert_eq!(
            sign_in(true, Some("https://intranet.example"), &none, 0),
            SignIn::Refuse
        );
        assert_eq!(sign_in(true, None, &none, 0), SignIn::Refuse);
        assert_eq!(
            sign_in(false, Some("https://intranet.example"), &none, 0),
            SignIn::Ask
        );
        assert_eq!(
            sign_in(false, Some("http://intranet.example:8080"), &none, 0),
            SignIn::Ask
        );
        assert_eq!(sign_in(false, None, &none, 0), SignIn::Refuse);
        assert_eq!(sign_in(false, Some(""), &none, 0), SignIn::Refuse);
        let cancelled: HashSet<String> = ["https://intranet.example".to_string()].into();
        assert_eq!(
            sign_in(false, Some("https://intranet.example"), &cancelled, 0),
            SignIn::Refuse
        );
        assert_eq!(
            sign_in(false, Some("https://other.example"), &cancelled, 0),
            SignIn::Ask
        );
    }

    #[test]
    fn the_persons_reload_and_step_keys_are_the_toolbars_own() {
        for (key, ctrl, alt, what) in [
            (0x74, false, false, Some("reload")),
            (0x74, true, false, Some("reload")),
            (0x52, true, false, Some("reload")),
            (0x52, false, false, None),
            (0x25, false, true, Some("back")),
            (0x27, false, true, Some("forward")),
            (0x25, false, false, None),
            (0x25, true, false, None),
        ] {
            assert_eq!(history_key(key, ctrl, alt), what, "{key:#x} {ctrl} {alt}");
        }
    }

    #[test]
    fn a_token_is_for_plain_http_away_from_this_pc() {
        for url in [
            "http://192.168.1.10/",
            "http://nas.lan/x",
            "http://public.test:8080",
            "http://[fd00::1]/",
        ] {
            assert!(needs_token(url), "{url}");
        }
        for url in [
            "http://localhost:3000/",
            "http://app.localhost/",
            "http://127.0.0.1/",
            "http://127.9.9.9/",
            "http://[::1]:5173/",
            "https://192.168.1.10/",
            "about:blank",
            "",
        ] {
            assert!(!needs_token(url), "{url}");
        }
    }

    /// Every frame of a locked tab waits until the passkey layer is on it; the agent tools cannot turn the wait off.
    #[test]
    fn a_locked_tabs_frames_get_the_passkey_layer_before_they_run() {
        let (steps, resume) = frame_steps("iframe");
        let steps: Vec<&str> = steps.into_iter().map(|(m, _)| m).collect();
        assert_eq!(
            steps,
            [
                "WebAuthn.enable",
                "WebAuthn.addVirtualAuthenticator",
                "Target.setAutoAttach",
                "Runtime.runIfWaitingForDebugger"
            ]
        );
        // A frame never runs without its layer; a page target neither.
        assert!(!resume);
        assert!(!frame_steps("page").1);
        assert_eq!(
            frame_steps("worker"),
            (vec![("Runtime.runIfWaitingForDebugger", "{}")], true)
        );
        // A worklet or another kind gets the layer and runs even if it fails: no hang of the tab.
        let (other, resumes) = frame_steps("worklet");
        assert_eq!(other.len(), 4);
        assert!(resumes);
        let asked = r#"{"autoAttach":true,"waitForDebuggerOnStart":false,"flatten":true}"#;
        let sent: serde_json::Value =
            serde_json::from_str(&cdp_params("Target.setAutoAttach", asked, true)).unwrap();
        assert_eq!(sent["waitForDebuggerOnStart"], true);
        assert_eq!(sent["flatten"], true);
        assert_eq!(cdp_params("Target.setAutoAttach", asked, false), asked);
        assert_eq!(cdp_params("DOM.getDocument", "{}", true), "{}");
        let waiting: serde_json::Value = serde_json::from_str(AUTO_ATTACH_WAITING).unwrap();
        assert_eq!(waiting["waitForDebuggerOnStart"], true);
    }

    /// A frame whose lock has no answer is waited for, then its tab ends; one released, or gone from the page, is not.
    #[test]
    fn a_frame_is_held_for_its_time_and_never_let_go_unlocked() {
        let mut frames = Frames::default();
        assert_eq!(frames.tick(), Held::Nobody);
        for name in ["slow", "quick", "late", "idle"] {
            frames.attached(name, None, "iframe");
        }
        // One that is only known (a person's tab, not locked) waits for nothing.
        assert!(frames.none_waits());
        assert_eq!(frames.tick(), Held::Nobody);
        frames.at("slow", "WebAuthn.enable");
        frames.at("quick", "WebAuthn.enable");
        assert!(!frames.none_waits());
        frames.released("quick");
        for _ in 1..FRAME_LOCK_SECONDS {
            // The next step does not start its time again.
            frames.at("slow", "Target.setAutoAttach");
            assert_eq!(frames.tick(), Held::Waiting);
        }
        // One that began late has its own time.
        frames.at("late", "WebAuthn.enable");
        assert_eq!(frames.tick(), Held::TooLong("Target.setAutoAttach"));
        frames.give_up();
        assert!(!frames.none_waits(), "the late one still waits");
        assert_eq!(frames.tick(), Held::Waiting);
        assert_eq!(silent(true, true), Silent::Close);
        assert_eq!(silent(true, false), Silent::Close);
        assert_eq!(silent(false, false), Silent::Undo);
        assert_eq!(silent(false, true), Silent::Keep);
        // A frame that leaves the page takes the frames in it along, at any depth.
        frames.attached("in", Some("late".to_string()), "iframe");
        frames.attached("deep", Some("in".to_string()), "iframe");
        frames.at("deep", "WebAuthn.enable");
        frames.gone("late");
        assert!(frames.none_waits());
        assert_eq!(frames.tick(), Held::Nobody);
        assert_eq!(frames.known().len(), 3);
    }

    /// A pop-up of a locked tab opens as a fresh, locked tab with no opener, and only for a public web address.
    #[test]
    fn a_locked_tabs_popup_is_a_fresh_tab_for_a_public_address_only() {
        assert_eq!(
            popup_target("https://accounts.example/oauth?x=1"),
            Some("https://accounts.example/oauth?x=1".to_string())
        );
        assert_eq!(
            popup_target(" http://example.com/ "),
            Some("http://example.com/".to_string())
        );
        for nothing in [
            "",
            "about:blank",
            "javascript:alert(1)",
            "data:text/html,x",
            "http://127.0.0.1:4620/",
            "http://localhost/",
            "file:///C:/x",
            "blob:https://a/b",
        ] {
            assert_eq!(popup_target(nothing), None, "{nothing}");
        }
    }

    /// A locked tab's page has windows opened only right after a click or a key, and a few a minute.
    #[test]
    fn a_locked_tabs_popups_need_a_gesture_and_are_few() {
        use std::time::{Duration, Instant};
        let mut recent = std::collections::VecDeque::new();
        let t0 = Instant::now();
        assert!(!popup_allowed(false, &mut recent, t0), "no gesture");
        for i in 0..MOST_POPUPS {
            assert!(popup_allowed(
                true,
                &mut recent,
                t0 + Duration::from_secs(i as u64)
            ));
        }
        assert!(
            !popup_allowed(true, &mut recent, t0 + Duration::from_secs(10)),
            "past the cap"
        );
        assert!(popup_allowed(
            true,
            &mut recent,
            t0 + POPUP_WINDOW + Duration::from_secs(1)
        ));
    }

    /// A GPU or utility restart, or a page slow to answer, closes no locked tab; its own page or browser ending does.
    #[test]
    fn only_the_tabs_own_page_or_browser_ending_closes_a_locked_tab() {
        for closes in [0, 1, 3] {
            assert!(closes_locked_tab(closes), "{closes}");
        }
        for stays in [2, 4, 5, 6, 7, 8, 9, 42] {
            assert!(!closes_locked_tab(stays), "{stays}");
        }
    }

    /// L5-3: a page asks from any number of sites: past a few waiting at once, a request is cancelled.
    #[test]
    fn the_sign_in_requests_waiting_in_a_tab_are_bounded() {
        let none = HashSet::new();
        assert_eq!(
            sign_in(false, Some("https://a1.example"), &none, MOST_AUTHS - 1),
            SignIn::Ask
        );
        assert_eq!(
            sign_in(false, Some("https://a9.example"), &none, MOST_AUTHS),
            SignIn::Refuse
        );
    }

    /// Passkeys, print and payment are locked in an agent's tab, and the check's tabs keep off the clipboard too; a
    /// person's tab is left as it is.
    #[test]
    fn an_agents_tab_is_locked_against_passkeys_and_print_and_the_check_against_the_clipboard() {
        assert_eq!(locks_for(false, false), Vec::<&str>::new());
        assert_eq!(locks_for(true, false), vec![AGENT_LOCKS]);
        assert_eq!(locks_for(false, true), vec![AGENT_LOCKS, CHECK_LOCKS]);
        for needed in [
            "credentials",
            "PublicKeyCredential",
            "PaymentRequest",
            "print",
            "contentWindow",
        ] {
            assert!(AGENT_LOCKS.contains(needed), "{needed}");
        }
        for needed in ["clipboard", "execCommand", "copy"] {
            assert!(CHECK_LOCKS.contains(needed), "{needed}");
        }
        let enable: serde_json::Value = serde_json::from_str(WEBAUTHN_ENABLE).unwrap();
        assert_eq!(enable["enableUI"], false);
        let auth: serde_json::Value = serde_json::from_str(VIRTUAL_AUTHENTICATOR).unwrap();
        assert_eq!(auth["options"]["transport"], "internal");
        assert_eq!(auth["options"]["isUserVerified"], false);
        assert_eq!(auth["options"]["automaticPresenceSimulation"], false);
    }

    #[test]
    fn a_challenge_is_named_by_its_scheme_alone() {
        assert_eq!(auth_scheme("Basic realm=\"dummyPlane asks you\""), "Basic");
        assert_eq!(auth_scheme("Digest realm=\"x\", nonce=\"y\""), "Digest");
        assert_eq!(auth_scheme("NTLM"), "NTLM");
        assert_eq!(auth_scheme("negotiate abc"), "Negotiate");
        assert_eq!(auth_scheme("Bearer realm=\"x\""), "another scheme");
        assert_eq!(auth_scheme(""), "another scheme");
    }
    /// A page cannot open TLS to a local address by sending itself or a pop-up there: only the address the person or a
    /// guarded agent call opened is reachable, while the tab is on it.
    #[test]
    fn tls_to_a_local_address_follows_what_the_person_or_a_guarded_call_opened() {
        let opened = https_key("https://127.0.0.1:47814/selfallow");
        // A pop-up or a navigation the page started: nothing was opened for it.
        assert_eq!(
            tls_reachable("https://127.0.0.1:47814/selfallow", None),
            None
        );
        assert_eq!(tls_reachable("https://192.168.1.1/", None), None);
        // Opened by the person: reachable while the tab is on it.
        assert_eq!(
            tls_reachable("https://127.0.0.1:47814/x", opened.as_ref()),
            opened
        );
        assert_eq!(
            tls_reachable("https://127.0.0.1:47815/x", opened.as_ref()),
            None
        );
        // The tab commits elsewhere: the address is dropped, and coming back by the page's doing does not bring it back.
        let kept = tls_kept(opened.clone(), "https://127.0.0.1:47814/next");
        assert_eq!(kept, opened);
        let gone = tls_kept(kept, "https://public.example/");
        assert_eq!(gone, None);
        assert_eq!(
            tls_reachable("https://127.0.0.1:47814/x", gone.as_ref()),
            None
        );
        // The address is loading: the tab is still on the page it came from, and its own connection must pass.
        let key = Some(("127.0.0.1".to_string(), 47814));
        assert_eq!(
            tls_reachable_now("https://public.example/", key.as_ref(), true),
            key
        );
        assert_eq!(
            tls_reachable_now("https://public.example/", key.as_ref(), false),
            None
        );
        assert_eq!(
            tls_reachable_now("https://127.0.0.1:47814/x", key.as_ref(), false),
            key
        );
        assert_eq!(
            tls_reachable_now("https://public.example/", None, true),
            None
        );
    }

    use super::*;

    #[test]
    fn an_address_is_local_as_it_is_written() {
        for url in [
            "http://127.0.0.1:1/",
            "http://localhost/",
            "http://a.localhost:3000/",
            "http://LOCALHOST./",
            "http://[::1]/",
            "http://2130706433/",
            "http://0x7f000001/",
            "http://127.1/",
            "http://0.0.0.0/",
            "http://10.1.2.3/",
            "http://172.16.0.1/",
            "http://172.31.255.255/",
            "http://192.168.1.1/",
            "http://169.254.1.1/",
            "http://100.64.0.1/",
            "http://[::ffff:127.0.0.1]/",
            "http://[fc00::1]/",
            "http://[fe80::1]/",
            "https://127.0.0.1:47814/x",
        ] {
            assert!(is_local_url(url), "{url}");
        }
        for url in [
            "http://example.com/",
            "https://8.8.8.8/",
            "http://172.32.0.1/",
            "http://100.128.0.1/",
            "http://[2001:db8::1]/",
            "http://rebind.test/",
            "nonsense",
            "",
        ] {
            assert!(!is_local_url(url), "{url}");
        }
    }

    #[test]
    fn a_cdp_method_is_a_domain_dot_a_name() {
        for ok in [
            "Page.enable",
            "Target.attachedToTarget",
            "DOM.getBoxModel",
            "Input.dispatchMouseEvent",
        ] {
            assert!(valid_cdp_method(ok), "{ok}");
        }
        for bad in [
            "",
            ".",
            "Page.",
            ".enable",
            "page.enable",
            "Page",
            "Page.a.b",
            "Page.en able",
            "Page.enable\u{0}",
            "Pa-ge.enable",
            &"A".repeat(200),
        ] {
            assert!(!valid_cdp_method(bad), "{bad:?}");
        }
    }

    #[test]
    fn nothing_starts_or_drives_a_tab_while_the_browser_is_off() {
        assert_eq!(browser_off(true), Ok(()));
        assert!(browser_off(false).is_err());
    }

    #[test]
    fn a_redirect_from_a_public_address_never_goes_local() {
        assert!(!redirect_allowed(false, true));
        assert!(redirect_allowed(false, false));
        // A local address the person named may send you on to another local one, or out.
        assert!(redirect_allowed(true, true));
        assert!(redirect_allowed(true, false));
    }

    #[test]
    fn a_downloads_name_is_safe() {
        assert_eq!(
            safe_file_name("C:\\Users\\a\\Downloads\\report.pdf"),
            "report.pdf"
        );
        assert_eq!(safe_file_name("../../evil.exe"), "evil.exe");
        assert_eq!(safe_file_name("a<b>c:d?.txt"), "a_b_c_d_.txt");
        assert_eq!(safe_file_name(""), "download");
        assert_eq!(safe_file_name(" .. "), "download");
        assert_eq!(safe_file_name("CON.txt"), "_CON.txt");
        assert_eq!(safe_file_name("com1"), "_com1");
        assert_eq!(safe_file_name("com0.txt"), "com0.txt");
        assert_eq!(safe_file_name("console.log"), "console.log");
    }

    #[test]
    fn a_taken_name_gets_a_number() {
        let taken = |n: &str| ["a.txt", "a (1).txt", "b"].contains(&n);
        assert_eq!(free_name("c.txt", taken), "c.txt");
        assert_eq!(free_name("a.txt", taken), "a (2).txt");
        assert_eq!(free_name("b", taken), "b (1)");
    }

    #[test]
    fn a_profile_name_is_p_and_sixteen_hex() {
        let name = profile_name("D:/Projects/example");
        assert_eq!(name.len(), 17);
        assert!(name.starts_with('p'));
        assert!(
            name[1..]
                .chars()
                .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
        );
    }

    #[test]
    fn a_projects_agents_have_a_profile_of_their_own() {
        let own = profile_name("D:/Projects/example");
        let agents = agents_profile_name("D:/Projects/example");
        assert_ne!(own, agents);
        assert_eq!(agents.len(), 17);
        assert!(agents.starts_with('a'));
        assert_eq!(&agents[1..], &own[1..]);
        // The same folder in another spelling: the same agents' profile; another project: another.
        assert_eq!(agents, agents_profile_name("d:\\projects\\EXAMPLE\\"));
        assert_ne!(agents, agents_profile_name("D:/Projects/other"));
    }

    #[test]
    fn a_folder_has_one_profile_whatever_its_spelling() {
        let a = profile_name("D:\\Projects\\Example\\");
        assert_eq!(a, profile_name("d:/projects/example"));
        assert_eq!(a, profile_name("  D:/Projects/Example/  "));
        assert_ne!(a, profile_name("D:/Projects/other"));
    }

    #[test]
    fn a_profile_name_is_stable() {
        // Sign-ins are kept under this name: it must never change with a version of the app.
        assert_eq!(
            profile_name("d:/projects/example"),
            profile_name("d:/projects/example")
        );
        let digest = Sha256::digest(b"d:/projects/example");
        let hex: String = digest[..8].iter().map(|b| format!("{b:02x}")).collect();
        assert_eq!(profile_name("D:\\Projects\\example\\"), format!("p{hex}"));
    }

    #[test]
    fn a_picture_is_its_size_then_its_rows() {
        let pixels: Vec<u8> = (0..24).collect();
        let packed = pack_picture(3, 2, &pixels).unwrap();
        assert_eq!(&packed[..4], &3u32.to_le_bytes());
        assert_eq!(&packed[4..8], &2u32.to_le_bytes());
        assert_eq!(&packed[8..], &pixels[..]);
        assert_eq!(packed.len(), 8 + 24);
    }

    #[test]
    fn a_picture_of_the_wrong_length_is_refused() {
        assert!(pack_picture(3, 2, &[0; 23]).is_err());
        assert!(pack_picture(u32::MAX, u32::MAX, &[]).is_err());
        assert_eq!(pack_picture(0, 0, &[]).unwrap(), vec![0; 8]);
    }

    #[test]
    fn a_live_view_is_placed_by_the_webviews_own_offset() {
        let at = window_rect(
            Rect {
                x: 100,
                y: 50,
                w: 640,
                h: 480,
            },
            (0, 0),
        );
        assert_eq!(
            at,
            Rect {
                x: 100,
                y: 50,
                w: 640,
                h: 480
            }
        );
        let shifted = window_rect(
            Rect {
                x: 100,
                y: 50,
                w: 640,
                h: 480,
            },
            (8, 31),
        );
        assert_eq!(
            shifted,
            Rect {
                x: 108,
                y: 81,
                w: 640,
                h: 480
            }
        );
        let negative = window_rect(
            Rect {
                x: -30,
                y: 0,
                w: 0,
                h: -4,
            },
            (0, 10),
        );
        assert_eq!(
            negative,
            Rect {
                x: -30,
                y: 10,
                w: 1,
                h: 1
            }
        );
        assert_eq!(
            window_rect(
                Rect {
                    x: i32::MAX,
                    y: 0,
                    w: 1,
                    h: 1
                },
                (5, 0)
            )
            .x,
            i32::MAX
        );
    }

    #[test]
    fn the_corner_follows_the_screen_scale() {
        assert_eq!(corner_radius(10.0, 96), 10);
        assert_eq!(corner_radius(10.0, 168), 18);
        assert_eq!(corner_radius(10.0, 0), 10);
    }

    #[test]
    fn ctrl_keys_are_the_apps_except_editing() {
        assert!(is_app_shortcut(0x4B, true, false)); // Ctrl+K
        assert!(is_app_shortcut(0x09, true, false)); // Ctrl+Tab
        assert!(is_app_shortcut(0x52, true, false)); // Ctrl+R
        assert!(is_app_shortcut(0xBB, true, false)); // Ctrl+plus
        for key in *b"CVXAZYF" {
            assert!(
                !is_app_shortcut(u32::from(key), true, false),
                "Ctrl+{}",
                key as char
            );
        }
        assert!(!is_app_shortcut(0x08, true, false)); // Ctrl+Backspace erases a word
        assert!(!is_app_shortcut(0x25, true, false)); // Ctrl+Left moves by word
    }

    #[test]
    fn keys_without_ctrl_or_with_altgr_are_the_pages() {
        assert!(!is_app_shortcut(0x4B, false, false));
        assert!(!is_app_shortcut(0x4B, true, true));
        assert!(!is_app_shortcut(0x11, true, false)); // Ctrl pressed alone
        assert!(!is_app_shortcut(0xA2, true, false));
    }

    #[test]
    fn keys_are_named_as_a_page_names_them() {
        assert_eq!(key_name(0x4B), "k");
        assert_eq!(key_name(0x35), "5");
        assert_eq!(key_name(0x65), "5");
        assert_eq!(key_name(0x70), "F1");
        assert_eq!(key_name(0x7B), "F12");
        assert_eq!(key_name(0x09), "Tab");
        assert_eq!(key_name(0xBD), "-");
        assert_eq!(key_name(0xFF), "vkFF");
    }

    #[test]
    fn only_the_web_and_the_blank_page_open() {
        assert!(is_allowed_url("https://example.com/a?b=1"));
        assert!(is_allowed_url(" HTTP://localhost:3000"));
        assert!(is_allowed_url("about:blank"));
        for url in [
            "file:///C:/Windows/win.ini",
            "javascript:alert(1)",
            "data:text/html,x",
            "edge://settings",
            "view-source:https://a.b",
            "ftp://a.b",
            "",
        ] {
            assert!(!is_allowed_url(url), "{url}");
        }
    }

    #[test]
    fn an_https_address_has_its_host_and_port() {
        assert_eq!(
            https_key("https://localhost:8443/x"),
            Some(("localhost".into(), 8443))
        );
        assert_eq!(https_key("https://[::1]/"), Some(("::1".into(), 443)));
        assert_eq!(
            https_key("https://[::1]:9000/p"),
            Some(("::1".into(), 9000))
        );
        assert_eq!(
            https_key("HTTPS://user:pw@Example.com:444?q=1"),
            Some(("example.com".into(), 444))
        );
        assert_eq!(
            https_key("https://192.168.1.5"),
            Some(("192.168.1.5".into(), 443))
        );
        assert_eq!(https_key("http://localhost:3000"), None);
        assert_eq!(https_key("https://"), None);
        assert_eq!(https_key("https://host:notaport/"), None);
        assert_eq!(https_key("about:blank"), None);
    }
}
