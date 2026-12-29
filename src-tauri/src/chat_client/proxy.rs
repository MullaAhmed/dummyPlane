//! The Chat view's server: one loopback origin (`http://dp-<random>.localhost:<port>/`, a name of this run's) that
//! serves the client's bundle and passes its calls on to the engine, through the gate.
//!
//! Loopback is reachable by any web page and any program of this PC, so nothing is served without the per-run secret:
//! the app frames `/?dpk=<secret>`, which is traded for a cookie of this port. The Host must be this server's (no DNS
//! rebinding), the engine's API answers same-origin calls only (another site's page sends its own Origin and
//! `Sec-Fetch-Site`), and only the app may frame the page (`frame-ancestors`). The page never sees the engine's
//! token: every call it makes is sent on with the proxy's own, scoped session (`Authorization: Bearer`), its cookies
//! (an upstream app of the person's own on another port shares them) taken off.
//!
//! A connection is kept for the next request (`Conn`), and gives it nothing: each request is looked at as if it were the
//! first, its Host, its Origin, its cookie and what its browser may do. It must be so: Tailscale sends the requests of
//! several devices down one connection. Only an answer whose length is said here keeps it; a request with a body, the
//! engine's answers and the sockets end it. The client's files are compressed (`bundle`), and nothing else is.

use std::collections::{HashMap, HashSet};
use std::io::{self, Read, Write};
use std::net::{Ipv4Addr, Shutdown, SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use base64::Engine as _;
use serde_json::Value;
use sha2::{Digest, Sha256};

use super::app_bridge::files::Built;
use super::bundle;
use super::gate::{self, Decision};
use super::remote::{Admitted, Entrance, Live, Right, Waiting, Way};
use super::ws;
use crate::sync::lock;

/// The paths the engine answers (`DEV_PROXIED_PATH_PREFIXES` of the pinned client); the rest is the bundle.
const API_PREFIXES: [&str; 5] = ["/api", "/oauth", "/.well-known", "/ws", "/mcp"];
const HEAD_LIMIT: usize = 64 * 1024;
/// For a whole head, or a small body, from its first byte: one sent a byte at a time holds nothing for longer.
pub(super) const HEAD_TIMEOUT: Duration = Duration::from_secs(10);
/// How long a connection waits for its next request. A page asks for its files at once, then for little.
const KEEP_IDLE: Duration = Duration::from_secs(15);
/// What is still read of a client once its last answer is written, so that it gets the whole of it (`let_go`).
const LET_GO_WITHIN: Duration = Duration::from_secs(2);
const LET_GO_MOST: usize = 4 * 1024 * 1024;
/// A client that takes nothing for so long is gone.
const WRITE_TIMEOUT: Duration = Duration::from_secs(30);
/// An answer is written in pieces of this size, each within `WRITE_TIMEOUT`.
const PIECE: usize = 64 * 1024;
/// Requests of one socket waiting for the app at once; one more is refused (a page looping launches would fill the
/// canvas with cards, each holding a thread).
pub const HELD_LIMIT: usize = 8;
/// Connections served at once.
const CONNECTION_LIMIT: usize = 64;
/// From so many on, none is kept: those that wait for nothing leave room for those that ask.
const KEEP_UNDER: usize = 48;
/// How often the server of the local network looks whether it was stopped. An address the PC lost cannot be called to
/// wake its loop, as loopback is.
const ACCEPT_EVERY: Duration = Duration::from_millis(100);

/// Where the engine answers and the session the proxy calls it with; none while it does not run.
pub trait Engine: Send + Sync {
    fn target(&self) -> Option<(u16, String)>;
}

/// The app's side of the gate.
pub trait Judge: Send + Sync + gate::Chats {
    /// Blocks until the app answers, or refuses once it took too long.
    fn ask(&self, ask: gate::Ask, payload: Value) -> Verdict;
}

#[derive(Debug, Clone, PartialEq)]
pub enum Verdict {
    Pass,
    /// The request goes on with this payload instead (a launch put on its kit, a mode capped).
    Payload(Value),
    Refuse(String),
}

pub struct Settings {
    /// The built client (its `index.html` and `assets/`).
    pub bundle: PathBuf,
    /// The whole app's page, for the person's browsers.
    pub app: Option<Built>,
    pub door: Door,
}

/// Who the server is for, and what lets them in.
pub enum Door {
    /// The app's own window, which frames the page.
    App(AppDoor),
    /// The person's browsers, each paired (`super::remote`).
    Remote(Arc<Entrance>),
}

pub struct AppDoor {
    /// Who may frame the page: the app's own origins.
    pub frame_ancestors: String,
    pub secret: String,
    /// The page's host name (`dp-<random>.localhost`): the Host every request must name, the cookie's host.
    pub host: String,
}

pub struct Proxy {
    pub port: u16,
    /// Empty for a server of the person's browsers, whose address is its door's.
    host: String,
    stopped: Arc<AtomicBool>,
    /// The accept loop of a server that looks up from its wait by itself (`ACCEPT_EVERY`).
    polled: Mutex<Option<std::thread::JoinHandle<()>>>,
    open: Arc<Connections>,
}

impl Proxy {
    pub fn url(&self, secret: &str) -> String {
        format!("http://{}:{}/?dpk={secret}", self.host, self.port)
    }

    pub fn stop(&self) {
        self.stopped.store(true, Ordering::SeqCst);
        self.open.cut();
        // Waited for: its port is free again once this returns.
        if let Some(polled) = lock(&self.polled).take() {
            let _ = polled.join();
            return;
        }
        // Wakes the accept loop.
        let _ = TcpStream::connect_timeout(
            &SocketAddr::from((Ipv4Addr::LOCALHOST, self.port)),
            Duration::from_millis(200),
        );
    }
}

/// The connections being served, a kept one that waits included.
#[derive(Default)]
struct Connections {
    all: Mutex<HashMap<u64, TcpStream>>,
    next: AtomicU64,
    count: AtomicUsize,
}

impl Connections {
    fn cut(&self) {
        for conn in lock(&self.all).values() {
            let _ = conn.shutdown(Shutdown::Both);
        }
    }
}

/// A connection's place among them, given back when it ends.
struct Place {
    open: Arc<Connections>,
    id: u64,
}

impl Place {
    /// None when there are too many.
    fn take(open: &Arc<Connections>) -> Option<Self> {
        if open.count.fetch_add(1, Ordering::SeqCst) >= CONNECTION_LIMIT {
            open.count.fetch_sub(1, Ordering::SeqCst);
            return None;
        }
        Some(Self {
            open: open.clone(),
            id: open.next.fetch_add(1, Ordering::SeqCst),
        })
    }
}

impl Drop for Place {
    fn drop(&mut self) {
        lock(&self.open.all).remove(&self.id);
        self.open.count.fetch_sub(1, Ordering::SeqCst);
    }
}

struct Shared {
    settings: Settings,
    files: bundle::Files,
    stopped: Arc<AtomicBool>,
    open: Arc<Connections>,
    port: u16,
    engine: Arc<dyn Engine>,
    judge: Arc<dyn Judge>,
}

pub fn start(
    settings: Settings,
    engine: Arc<dyn Engine>,
    judge: Arc<dyn Judge>,
) -> io::Result<Proxy> {
    start_on(
        TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?,
        settings,
        engine,
        judge,
    )
}

/// As `start`, on a port already taken: a loopback one, or the local network's for its own door.
pub fn start_on(
    listener: TcpListener,
    settings: Settings,
    engine: Arc<dyn Engine>,
    judge: Arc<dyn Judge>,
) -> io::Result<Proxy> {
    let port = listener.local_addr()?.port();
    let stopped = Arc::new(AtomicBool::new(false));
    let host = match &settings.door {
        Door::App(door) => door.host.clone(),
        Door::Remote(_) => String::new(),
    };
    let open: Arc<Connections> = Arc::default();
    let shared = Arc::new(Shared {
        files: bundle::Files::of(&settings.bundle),
        settings,
        stopped: stopped.clone(),
        open: open.clone(),
        port,
        engine,
        judge,
    });
    let polls = matches!(&shared.settings.door, Door::Remote(e) if e.way() == Way::Wifi);
    listener.set_nonblocking(polls)?;
    let stop = stopped.clone();
    let places = open.clone();
    let accepting = std::thread::Builder::new()
        .name("chat-client-proxy".into())
        .spawn(move || {
            for conn in listener.incoming() {
                if stop.load(Ordering::SeqCst) {
                    break;
                }
                let conn = match conn {
                    // An accepted socket is as its listener is on Windows.
                    Ok(conn) if polls && conn.set_nonblocking(false).is_err() => continue,
                    Ok(conn) => conn,
                    Err(_) => {
                        if polls {
                            std::thread::sleep(ACCEPT_EVERY);
                        }
                        continue;
                    }
                };
                let waiting = match (&shared.settings.door, conn.peer_addr()) {
                    (Door::Remote(entrance), Ok(from)) => match entrance.arrives(from.ip()) {
                        Ok(waiting) => waiting,
                        Err(()) => continue,
                    },
                    _ => None,
                };
                let Some(place) = Place::take(&places) else {
                    continue;
                };
                let shared = shared.clone();
                // Not started, the place it was given is given back with the rest of it.
                let _ = std::thread::Builder::new()
                    .name("chat-client-conn".into())
                    .spawn(move || {
                        if let Err(err) = serve(&shared, conn, &place, waiting) {
                            log::debug!("chat client: {err}");
                        }
                    });
            }
        })?;
    log::info!("chat client served on port {port}");
    Ok(Proxy {
        port,
        host,
        stopped,
        polled: Mutex::new(polls.then_some(accepting)),
        open,
    })
}

/// A request's head, as read.
#[derive(Debug, Clone)]
pub struct Head {
    pub method: String,
    pub target: String,
    pub headers: Vec<(String, String)>,
}

impl Head {
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|(n, _)| n.eq_ignore_ascii_case(name))
            .map(|(_, v)| v.as_str())
    }

    pub(super) fn path(&self) -> &str {
        self.target.split(['?', '#']).next().unwrap_or("/")
    }

    pub(super) fn query(&self) -> &str {
        self.target
            .split_once('?')
            .map_or("", |(_, q)| q.split('#').next().unwrap_or(""))
    }

    pub(super) fn upgrade(&self) -> bool {
        self.header("upgrade")
            .is_some_and(|u| u.eq_ignore_ascii_case("websocket"))
    }
}

/// A client's connection while a request of it is served.
pub struct Conn {
    stream: TcpStream,
    /// Whether it waits for another request after this answer.
    keep: bool,
    /// Its place among its address's connections that are nobody's, kept or not, until a paired browser is behind it.
    waiting: Option<Waiting>,
}

impl Conn {
    pub(super) fn stream(&self) -> &TcpStream {
        &self.stream
    }

    /// A paired browser is behind it: it is no longer counted among nobody's.
    pub(super) fn paired(&mut self) {
        self.waiting = None;
    }

    /// The connection for an answer that ends with it: no request comes after.
    pub(super) fn taken(&mut self) -> io::Result<TcpStream> {
        self.keep = false;
        self.stream.try_clone()
    }

    /// Fills `into`, the whole of it within `HEAD_TIMEOUT`.
    pub(super) fn read_whole(&mut self, into: &mut [u8]) -> io::Result<()> {
        let until = Instant::now() + HEAD_TIMEOUT;
        let mut have = 0;
        while have < into.len() {
            match read_by(&mut self.stream, &mut into[have..], until)? {
                0 => return Err(io::ErrorKind::UnexpectedEof.into()),
                n => have += n,
            }
        }
        Ok(())
    }
}

/// Ends a connection. Closed at once, Windows may reset it (it does with something of the client's unread, as after a
/// refusal), and the answer may be lost on its way: the client is told that no more comes and is left to close, and what
/// it still sends is read and thrown away for a moment.
pub(crate) fn let_go(stream: &mut TcpStream) {
    let until = Instant::now() + LET_GO_WITHIN;
    let mut chunk = [0u8; 16 * 1024];
    let mut left = LET_GO_MOST;
    if stream.shutdown(Shutdown::Write).is_err() {
        return;
    }
    while left > 0 {
        match read_by(stream, &mut chunk, until) {
            Ok(n) if n > 0 => left = left.saturating_sub(n),
            _ => return,
        }
    }
}

fn read_by(from: &mut TcpStream, into: &mut [u8], until: Instant) -> io::Result<usize> {
    let left = until.saturating_duration_since(Instant::now());
    if left.is_zero() {
        return Err(io::ErrorKind::TimedOut.into());
    }
    from.set_read_timeout(Some(left))?;
    from.read(into)
}

/// The next request's head and what came after it, `early` being what came with the one before. None when the client
/// is done. It may `wait` before its first byte, and has `whole` from there to its last.
fn next_head(
    from: &mut TcpStream,
    early: Vec<u8>,
    wait: Duration,
    whole: Duration,
) -> io::Result<Option<(String, Vec<u8>)>> {
    let mut buf = early;
    let mut until = Instant::now() + if buf.is_empty() { wait } else { whole };
    let mut chunk = [0u8; 4096];
    loop {
        if let Some(end) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            let rest = buf.split_off(end + 4);
            return Ok(Some((String::from_utf8_lossy(&buf).into_owned(), rest)));
        }
        if buf.len() > HEAD_LIMIT {
            return Err(io::Error::new(io::ErrorKind::InvalidData, "head too large"));
        }
        match read_by(from, &mut chunk, until)? {
            0 if buf.is_empty() => return Ok(None),
            0 => return Err(io::ErrorKind::UnexpectedEof.into()),
            n => {
                if buf.is_empty() {
                    until = Instant::now() + whole;
                }
                buf.extend_from_slice(&chunk[..n]);
            }
        }
    }
}

/// Said twice, one of them would be believed here and the other by the engine or the browser.
const ONCE: [&str; 4] = ["host", "content-length", "origin", "sec-fetch-site"];

/// A client's request, read strictly, and whether its connection may be kept after it. Where one ends and the next
/// begins is decided here: a head that can be read two ways is none. Its body's length is a plain number said once, and
/// never in chunks, which no browser sends.
fn parse_request(text: &str) -> Option<(Head, bool)> {
    let mut lines = text.strip_suffix("\r\n\r\n")?.split("\r\n");
    let mut first = lines.next()?.split(' ');
    let (method, target, version) = (first.next()?, first.next()?, first.next()?);
    let named = |name: &str| {
        !name.is_empty()
            && name
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"!#$%&'*+-.^_`|~".contains(&b))
    };
    if first.next().is_some() || !named(method) || !target.starts_with('/') {
        return None;
    }
    if version != "HTTP/1.1" && version != "HTTP/1.0" {
        return None;
    }
    // A line end alone, or a NUL, in what is left is no part of a line.
    let plain = |text: &str| !text.chars().any(|c| c.is_control() && c != '\t');
    if !plain(target) {
        return None;
    }
    for line in lines {
        let (name, value) = line.split_once(':')?;
        if !named(name) || !plain(value) || name.eq_ignore_ascii_case("transfer-encoding") {
            return None;
        }
    }
    let head = parse_head(text)?;
    let said = |name: &str| {
        head.headers
            .iter()
            .filter(|(n, _)| n.eq_ignore_ascii_case(name))
            .count()
    };
    if ONCE.iter().any(|name| said(name) > 1) {
        return None;
    }
    let length = body_length(&head)?;
    let closes = head.headers.iter().any(|(name, value)| {
        name.eq_ignore_ascii_case("connection")
            && value
                .split(',')
                .any(|v| v.trim().eq_ignore_ascii_case("close"))
    });
    let keeps = version == "HTTP/1.1" && length == 0 && !closes && !head.upgrade();
    Some((head, keeps))
}

/// The length of a request's body, 0 when it says none; None for one that is no plain number.
pub(super) fn body_length(head: &Head) -> Option<u64> {
    match head.header("content-length") {
        None => Some(0),
        Some(said) if !said.is_empty() && said.bytes().all(|b| b.is_ascii_digit()) => {
            said.parse().ok()
        }
        Some(_) => None,
    }
}

/// Reads a head up to its blank line; what came after it is returned too (the start of a body).
fn read_head(from: &mut impl Read) -> io::Result<(String, Vec<u8>)> {
    let mut buf = Vec::with_capacity(2048);
    let mut chunk = [0u8; 4096];
    loop {
        let n = from.read(&mut chunk)?;
        if n == 0 {
            return Err(io::Error::new(
                io::ErrorKind::UnexpectedEof,
                "closed before its head",
            ));
        }
        buf.extend_from_slice(&chunk[..n]);
        if let Some(end) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            let rest = buf.split_off(end + 4);
            return Ok((String::from_utf8_lossy(&buf).into_owned(), rest));
        }
        if buf.len() > HEAD_LIMIT {
            return Err(io::Error::new(io::ErrorKind::InvalidData, "head too large"));
        }
    }
}

pub fn parse_head(text: &str) -> Option<Head> {
    let mut lines = text.split("\r\n");
    let mut first = lines.next()?.split(' ');
    let method = first.next()?.to_string();
    let target = first.next()?.to_string();
    let headers = lines
        .filter(|l| !l.is_empty())
        .filter_map(|l| {
            l.split_once(':')
                .map(|(n, v)| (n.trim().to_string(), v.trim().to_string()))
        })
        .collect();
    Some(Head {
        method,
        target,
        headers,
    })
}

fn cookie_name(port: u16) -> String {
    format!("dp_chat_{port}")
}

/// Every value the request carries for a cookie of this name.
pub(super) fn cookies<'a>(head: &'a Head, name: &'a str) -> impl Iterator<Item = &'a str> {
    head.headers
        .iter()
        .filter(|(n, _)| n.eq_ignore_ascii_case("cookie"))
        .flat_map(|(_, v)| v.split(';'))
        .filter_map(|c| c.trim().split_once('='))
        .filter(move |(n, _)| *n == name)
        .map(|(_, v)| v)
}

fn has_secret(head: &Head, port: u16, secret: &str) -> bool {
    cookies(head, &cookie_name(port)).any(|v| constant_eq(v, secret))
}

pub(super) fn constant_eq(a: &str, b: &str) -> bool {
    a.len() == b.len()
        && a.bytes()
            .zip(b.bytes())
            .fold(0u8, |acc, (x, y)| acc | (x ^ y))
            == 0
}

pub(super) fn query_value<'a>(query: &'a str, key: &str) -> Option<&'a str> {
    query
        .split('&')
        .filter_map(|p| p.split_once('='))
        .find(|(k, _)| *k == key)
        .map(|(_, v)| v)
}

fn without_query_key(target: &str, key: &str) -> String {
    let (path, query) = target.split_once('?').unwrap_or((target, ""));
    let kept: Vec<&str> = query
        .split('&')
        .filter(|p| !p.is_empty() && p.split('=').next() != Some(key))
        .collect();
    if kept.is_empty() {
        path.to_string()
    } else {
        format!("{path}?{}", kept.join("&"))
    }
}

pub fn is_api(path: &str) -> bool {
    API_PREFIXES
        .iter()
        .any(|p| path == *p || path.starts_with(&format!("{p}/")))
}

/// What the page may reach of the engine's HTTP routes; any other is refused.
#[derive(Debug, PartialEq, Eq)]
pub enum Route {
    Forward,
    /// The RPC socket, through the gate.
    Rpc,
    /// Answered here with no content: the client's telemetry.
    Swallow,
    Refuse,
}

pub fn route(method: &str, path: &str) -> Route {
    // No dot segment and no encoded one: the engine does not undo them today, and is not left to.
    let lower = path.to_ascii_lowercase();
    if path.split('/').any(|part| part == ".." || part == ".")
        || lower.contains("%2e")
        || lower.contains("%2f")
        || lower.contains("%5c")
        || path.contains('\\')
    {
        return Route::Refuse;
    }
    let get = method == "GET" || method == "HEAD";
    let under = |prefix: &str| path == prefix.trim_end_matches('/') || path.starts_with(prefix);
    if path == "/ws" {
        return Route::Rpc;
    }
    if path == "/api/observability/v1/traces" {
        return Route::Swallow;
    }
    let forward = (get && path == "/api/auth/session")
        || (get && path == "/.well-known/t3/environment")
        || (get && under("/api/orchestration/"))
        || (get && path == "/api/projects")
        || (get && under("/api/assets/"))
        || (method == "POST" && path == "/api/pull-requests/diff")
        // Media sockets (the browser's picture, a preview's tunnel) are opened with a ticket of their own.
        || (method == "POST" && path == "/api/auth/websocket-ticket/media")
        || under("/api/attachments/upload/")
        || under("/api/preview/tunnel")
        || under("/api/preview-stream/")
        // Reading a reply aloud with the PC's own voices: a formula's words. No microphone, no speech model to download,
        // link or choose, no key of a speech service.
        || (method == "POST" && path == "/api/voice/synthesis/math");
    if forward {
        Route::Forward
    } else {
        Route::Refuse
    }
}

/// The engine's sockets beside the RPC one: the browser's picture, a preview's tunnel.
fn takes_socket(path: &str) -> bool {
    ["/api/preview/tunnel", "/api/preview-stream"]
        .iter()
        .any(|p| path == *p || path.strip_prefix(p).is_some_and(|r| r.starts_with('/')))
}

/// A same-origin call of the page: another site's page sends its own Origin, or `Sec-Fetch-Site` other than ours.
fn same_origin(head: &Head, host: &str, port: u16) -> bool {
    let own = format!("http://{host}:{port}");
    let site_ok = head
        .header("sec-fetch-site")
        .is_none_or(|s| s == "same-origin");
    let origin_ok = head.header("origin").is_none_or(|o| o == own);
    site_ok && origin_ok
}

pub(super) fn respond(
    to: &mut Conn,
    status: &str,
    headers: &[(&str, String)],
    body: &[u8],
) -> io::Result<()> {
    let mut out = format!("HTTP/1.1 {status}\r\n");
    // An answer with no content says no length.
    if !status.starts_with("204") {
        out.push_str(&format!("Content-Length: {}\r\n", body.len()));
    }
    out.push_str(if to.keep {
        "Connection: keep-alive\r\n"
    } else {
        "Connection: close\r\n"
    });
    for (name, value) in headers {
        out.push_str(&format!("{name}: {value}\r\n"));
    }
    out.push_str("\r\n");
    // The head goes with the start of the body.
    let mut out = out.into_bytes();
    let with = body.len().min(PIECE);
    out.extend_from_slice(&body[..with]);
    to.stream.write_all(&out)?;
    for piece in body[with..].chunks(PIECE) {
        to.stream.write_all(piece)?;
    }
    to.stream.flush()
}

/// A refusal ends the connection.
pub(super) fn refuse(to: &mut Conn, status: &str, words: &str) -> io::Result<()> {
    to.keep = false;
    let body = serde_json::json!({ "error": words }).to_string();
    respond(
        to,
        status,
        &[
            ("Content-Type", "application/json".into()),
            ("Cache-Control", "no-store".into()),
        ],
        body.as_bytes(),
    )
}

fn serve(
    shared: &Shared,
    stream: TcpStream,
    place: &Place,
    waiting: Option<Waiting>,
) -> io::Result<()> {
    lock(&shared.open.all).insert(place.id, stream.try_clone()?);
    // Kept, an answer would wait for the client's word on the one before.
    stream.set_nodelay(true)?;
    let mut conn = Conn {
        stream,
        keep: false,
        waiting,
    };
    let served = requests(shared, &mut conn);
    let_go(&mut conn.stream);
    served
}

/// Serves the requests of one connection, one after another.
fn requests(shared: &Shared, conn: &mut Conn) -> io::Result<()> {
    let mut early = Vec::new();
    let mut wait = HEAD_TIMEOUT;
    // The device the last request was of, so that Remove cuts the connection while it waits too: until the next one.
    let mut _last: Option<Live> = None;
    loop {
        // Stopped before this connection was among those to cut.
        if shared.stopped.load(Ordering::SeqCst) {
            return Ok(());
        }
        let Some((text, rest)) = next_head(&mut conn.stream, early, wait, HEAD_TIMEOUT)? else {
            return Ok(());
        };
        // This one may be another device's.
        _last = None;
        conn.stream.set_write_timeout(Some(WRITE_TIMEOUT))?;
        let Some((head, keeps)) = parse_request(&text) else {
            return refuse(conn, "400 Bad Request", "bad request");
        };
        conn.keep = keeps && shared.open.count.load(Ordering::SeqCst) < KEEP_UNDER;
        _last = one(shared, conn, &head, &rest)?;
        if !conn.keep {
            return Ok(());
        }
        (early, wait) = (rest, KEEP_IDLE);
    }
}

/// Serves one request, whatever the connection carried before. The device it was of, when it is a paired one's.
fn one(shared: &Shared, conn: &mut Conn, head: &Head, rest: &[u8]) -> io::Result<Option<Live>> {
    let door = match &shared.settings.door {
        Door::App(door) => door,
        Door::Remote(entrance) => {
            // `live` is held for as long as the call is served: a browser taken off the list has it cut.
            return match entrance.admit(conn, head, rest)? {
                Admitted::Done(live) => Ok(live),
                Admitted::File(live) => {
                    serve_file(shared, conn, head)?;
                    Ok(live)
                }
                Admitted::Api(live) => {
                    if live.may(Right::Chats) {
                        api(shared, conn, head, rest)?;
                    } else {
                        refuse(conn, "403 Forbidden", "not allowed")?;
                    }
                    Ok(Some(live))
                }
            };
        }
    };
    app_page(shared, door, conn, head, rest).map(|()| None)
}

/// A request to the app's own door.
fn app_page(
    shared: &Shared,
    door: &AppDoor,
    conn: &mut Conn,
    head: &Head,
    rest: &[u8],
) -> io::Result<()> {
    let port = shared.port;
    let host = &door.host;
    if !head
        .header("host")
        .is_some_and(|h| h.eq_ignore_ascii_case(&format!("{host}:{port}")))
    {
        return refuse(conn, "421 Misdirected Request", "wrong host");
    }
    let secret = &door.secret;
    if let Some(given) = query_value(head.query(), "dpk") {
        if !constant_eq(given, secret) {
            return refuse(conn, "403 Forbidden", "not allowed");
        }
        let cookie = format!(
            "{}={secret}; Path=/; HttpOnly; SameSite=None; Secure; Partitioned",
            cookie_name(port)
        );
        return respond(
            conn,
            "303 See Other",
            &[
                ("Location", without_query_key(&head.target, "dpk")),
                ("Set-Cookie", cookie),
                ("Cache-Control", "no-store".into()),
            ],
            b"",
        );
    }
    // The bundle is the same for anyone (a manifest or a worker is fetched without cookies): only the engine's API
    // needs the secret, and only the app may frame the page.
    if !is_api(head.path()) {
        return serve_file(shared, conn, head);
    }
    if !has_secret(head, port, secret) {
        return refuse(conn, "403 Forbidden", "not allowed");
    }
    if !same_origin(head, host, port) {
        return refuse(conn, "403 Forbidden", "not allowed");
    }
    api(shared, conn, head, rest)
}

/// A call of a page that was let in, passed on to the engine.
fn api(shared: &Shared, conn: &mut Conn, head: &Head, rest: &[u8]) -> io::Result<()> {
    match route(&head.method, head.path()) {
        Route::Refuse => refuse(conn, "403 Forbidden", &gate::words("route")),
        Route::Swallow => respond(conn, "204 No Content", &[], b""),
        Route::Forward
            if head.upgrade() && (!takes_socket(head.path()) || body_length(head) != Some(0)) =>
        {
            refuse(conn, "400 Bad Request", "bad request")
        }
        Route::Forward => {
            let Some((engine_port, token)) = shared.engine.target() else {
                return refuse(conn, "503 Service Unavailable", "the engine is starting");
            };
            forward(untimed(conn)?, head, rest, engine_port, &token)
        }
        Route::Rpc if head.upgrade() => {
            let Some(key) = head.header("sec-websocket-key") else {
                return refuse(conn, "400 Bad Request", "not a WebSocket");
            };
            let Some((engine_port, token)) = shared.engine.target() else {
                return refuse(conn, "503 Service Unavailable", "the engine is starting");
            };
            rpc(shared, untimed(conn)?, head, key, engine_port, &token)
        }
        Route::Rpc => refuse(conn, "400 Bad Request", "not a WebSocket"),
    }
}

/// The connection for what lasts: an answer of the engine's, a socket.
fn untimed(conn: &mut Conn) -> io::Result<TcpStream> {
    let stream = conn.taken()?;
    stream.set_read_timeout(None)?;
    stream.set_write_timeout(None)?;
    Ok(stream)
}

// ---- the bundle ----

fn content_type(path: &Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()).unwrap_or("") {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" | "map" => "application/json",
        "webmanifest" => "application/manifest+json",
        "wasm" => "application/wasm",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "ico" => "image/x-icon",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        "txt" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

fn percent_decode(text: &str) -> Option<String> {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = std::str::from_utf8(bytes.get(i + 1..i + 3)?).ok()?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// A path's parts, decoded; none for one with a step in it.
fn parts_of(path: &str) -> Option<Vec<String>> {
    let decoded = percent_decode(path)?;
    let parts: Vec<String> = decoded
        .split('/')
        .filter(|p| !p.is_empty())
        .map(String::from)
        .collect();
    let steps = |p: &String| p == ".." || p == "." || p.contains('\\');
    (!parts.iter().any(steps)).then_some(parts)
}

/// The file a path names in the bundle: none outside it. A path with no file and no extension is the app's own
/// route, answered with `index.html`. A part with a colon (a brought-back chat's thread, `import:...`; on Windows a
/// drive, or a file's hidden stream) is never looked for on disk: it can only be a route.
fn file_for(files: &bundle::Files, path: &str) -> Option<PathBuf> {
    let parts = parts_of(path)?;
    let parts: Vec<&str> = parts.iter().map(String::as_str).collect();
    if !parts.iter().any(|p| p.contains(':'))
        && let Some(file) = files.file(&parts)
    {
        return Some(file);
    }
    let last = parts.last().copied().unwrap_or("");
    (!last.contains('.')).then(|| files.page())
}

/// The whole app's page: whatever follows is its own, a project and a tab.
pub(super) fn is_app(path: &str) -> bool {
    path == "/app" || path.starts_with("/app/")
}

fn serve_file(shared: &Shared, to: &mut Conn, head: &Head) -> io::Result<()> {
    if head.method != "GET" && head.method != "HEAD" {
        return refuse(to, "405 Method Not Allowed", "not allowed");
    }
    let settings = &shared.settings;
    let zips = bundle::takes_gzip(head.header("accept-encoding"));
    if let Some(app) = &settings.app {
        if is_app(head.path()) {
            let Some(page) = app.page() else {
                return refuse(to, "404 Not Found", "not found");
            };
            let policy = page_policy(&page, "'none'");
            return send_file(to, head, Path::new("app.html"), Ok(&page), Some(policy));
        }
        // The client's own files come first; one of the two builds has a name with its hash in it.
        let name = parts_of(head.path()).map(|parts| parts.join("/"));
        if let Some(name) = name.filter(|name| app.has(name))
            && shared.files.file(&[&name]).is_none()
        {
            let file = Path::new(&name);
            if let Some(small) = zips.then(|| app.small(&name)).flatten() {
                return send_file(to, head, file, Err(&small), None);
            }
            return match app.plain(&name) {
                Some(plain) => send_file(to, head, file, Ok(&plain), None),
                None => refuse(to, "404 Not Found", "not found"),
            };
        }
    }
    let Some(file) = file_for(&shared.files, head.path()) else {
        return refuse(to, "404 Not Found", "not found");
    };
    if let Some(small) = zips.then(|| bundle::gzipped(&file)).flatten() {
        return send_file(to, head, &file, Err(&small), None);
    }
    let Ok(plain) = std::fs::read(&file) else {
        return refuse(to, "404 Not Found", "not found");
    };
    if file.extension().is_none_or(|e| e != "html") {
        return send_file(to, head, &file, Ok(&plain), None);
    }
    // The page learns who may talk to it from what its own server wrote, never from its framer (`t3/bridge.ts`).
    let (page, framed_by) = match &settings.door {
        Door::App(door) => (
            with_app_origins(&plain, &door.frame_ancestors),
            door.frame_ancestors.as_str(),
        ),
        // The whole app's page shows the chats in a frame of its own.
        Door::Remote(_) => (
            in_head(&plain, "<meta name=\"dp-remote\" content=\"1\">"),
            "'self'",
        ),
    };
    let policy = page_policy(&page, framed_by);
    send_file(to, head, &file, Ok(&page), Some(policy))
}

/// Answers a file of a build: `Ok` as it is, `Err` gzipped. `policy`: a page's.
fn send_file(
    to: &mut Conn,
    head: &Head,
    file: &Path,
    body: Result<&[u8], &[u8]>,
    policy: Option<String>,
) -> io::Result<()> {
    let mut headers = vec![
        ("Content-Type", content_type(file).to_string()),
        ("X-Content-Type-Options", "nosniff".to_string()),
        ("Referrer-Policy", "no-referrer".to_string()),
        ("Cross-Origin-Resource-Policy", "same-origin".to_string()),
    ];
    if let Some(policy) = policy {
        headers.push(("Content-Security-Policy", policy));
        headers.push(("Cache-Control", "no-store".into()));
    } else if head.path().starts_with("/assets/") {
        headers.push((
            "Cache-Control",
            "public, max-age=31536000, immutable".into(),
        ));
    }
    if bundle::packs(file) {
        headers.push(("Vary", "Accept-Encoding".into()));
    }
    if body.is_err() {
        headers.push(("Content-Encoding", "gzip".into()));
    }
    let (Ok(bytes) | Err(bytes)) = body;
    let bytes = if head.method == "HEAD" { &[] } else { bytes };
    respond(to, "200 OK", &headers, bytes)
}

/// The app's origins written into the page's head (`<meta name="dp-app-origins">`), which its bridge takes a word
/// from and no other (`t3/bridge.ts`): the same list its frame-ancestors names. Only characters an origin has go in.
pub fn with_app_origins(document: &[u8], origins: &str) -> Vec<u8> {
    let safe: String = origins
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || ":/.-* ".contains(*c))
        .collect();
    in_head(
        document,
        &format!("<meta name=\"dp-app-origins\" content=\"{safe}\">"),
    )
}

fn in_head(document: &[u8], meta: &str) -> Vec<u8> {
    let html = String::from_utf8_lossy(document);
    match html.find("<head>") {
        Some(at) => {
            let after = at + "<head>".len();
            format!("{}{meta}{}", &html[..after], &html[after..]).into_bytes()
        }
        None => format!("{meta}{html}").into_bytes(),
    }
}

/// The page's rules: its own scripts only (the inline ones by their hashes), its own server only (no image, font or
/// call to anywhere else: a thread's text cannot send the page's data away nor load what attacks it), no plugin, no
/// base, framed only by the app.
pub fn page_policy(document: &[u8], frame_ancestors: &str) -> String {
    // A browser reads a page's line ends as `\n` before it hashes a script: one of a Windows checkout has `\r\n`.
    let html = String::from_utf8_lossy(document).replace("\r\n", "\n");
    let mut hashes = String::new();
    let mut rest = html.as_str();
    while let Some(start) = rest.find("<script") {
        let after = &rest[start..];
        let Some(open_end) = after.find('>') else {
            break;
        };
        let tag = &after[..open_end];
        let body_start = open_end + 1;
        let Some(close) = after[body_start..].find("</script>") else {
            break;
        };
        if !tag.contains(" src=") {
            let digest = Sha256::digest(&after.as_bytes()[body_start..body_start + close]);
            hashes.push_str(&format!(
                " 'sha256-{}'",
                base64::engine::general_purpose::STANDARD.encode(digest)
            ));
        }
        rest = &after[body_start + close..];
    }
    format!(
        "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'{hashes}; style-src 'self' 'unsafe-inline'; \
         img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' data: blob:; connect-src 'self'; \
         worker-src 'self' blob:; frame-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'self'; \
         frame-ancestors {frame_ancestors}"
    )
}

// ---- the engine's HTTP ----

/// The client's headers that never reach the engine.
fn dropped_request_header(name: &str, upgrade: bool) -> bool {
    let name = name.to_ascii_lowercase();
    matches!(
        name.as_str(),
        "host"
            | "cookie"
            | "origin"
            | "authorization"
            | "referer"
            | "connection"
            | "keep-alive"
            | "dpop"
            | "forwarded"
            | "sec-websocket-extensions"
    ) || name.starts_with("proxy-")
        || name.starts_with("x-forwarded-")
        || name.starts_with("sec-fetch-")
        || (!upgrade && name == "upgrade")
}

/// The engine's headers that never reach the page: its cookies, its CORS and framing rules (the page is ours). Its
/// content policy stays, but for `frame-ancestors` (`engine_policy`): it is what sandboxes an agent's HTML.
fn dropped_response_header(name: &str) -> bool {
    let name = name.to_ascii_lowercase();
    matches!(
        name.as_str(),
        "set-cookie"
            | "connection"
            | "keep-alive"
            | "x-frame-options"
            | "x-content-type-options"
            | "sec-websocket-extensions"
    ) || name.starts_with("access-control-")
}

/// What every answer of the engine's carries on the page's origin. Files an agent wrote (an asset, an attachment, an
/// HTML page, an SVG) are served from here: opened as a page they would run as ours, with the cookie and the API. In a
/// sandbox their origin is opaque, so the API refuses them (`same_origin`). The engine's own sandbox (t3 0.1.16, HTML
/// assets) stays beside it; the two are both enforced.
const ENGINE_ANSWER_POLICY: &str = "sandbox allow-scripts allow-forms allow-popups allow-downloads";

/// The engine's content policy without its `frame-ancestors`, or nothing when that was all of it.
fn engine_policy(value: &str) -> Option<String> {
    let kept: Vec<&str> = value
        .split(';')
        .map(str::trim)
        .filter(|d| !d.is_empty() && !d.to_ascii_lowercase().starts_with("frame-ancestors"))
        .collect();
    (!kept.is_empty()).then(|| kept.join("; "))
}

fn engine_head(head: &Head, target: &str, engine_port: u16, token: &str, upgrade: bool) -> String {
    let mut out = format!(
        "{} {target} HTTP/1.1\r\nHost: 127.0.0.1:{engine_port}\r\nAuthorization: Bearer {token}\r\n",
        head.method
    );
    out.push_str(if upgrade {
        "Connection: Upgrade\r\n"
    } else {
        "Connection: close\r\n"
    });
    for (name, value) in &head.headers {
        if !dropped_request_header(name, upgrade) {
            out.push_str(&format!("{name}: {value}\r\n"));
        }
    }
    out.push_str("\r\n");
    out
}

fn connect_engine(port: u16) -> io::Result<TcpStream> {
    let stream = TcpStream::connect_timeout(
        &SocketAddr::from((Ipv4Addr::LOCALHOST, port)),
        Duration::from_secs(5),
    )?;
    stream.set_nodelay(true)?;
    Ok(stream)
}

/// The engine's answer head, filtered for the page.
fn filtered_answer(text: &str) -> String {
    let mut lines = text.split("\r\n");
    let mut out = format!("{}\r\n", lines.next().unwrap_or("HTTP/1.1 502 Bad Gateway"));
    let upgrade = out.contains(" 101 ");
    for line in lines.filter(|l| !l.is_empty()) {
        let (name, value) = line.split_once(':').unwrap_or((line, ""));
        if name.trim().eq_ignore_ascii_case("content-security-policy") {
            if let Some(policy) = engine_policy(value) {
                out.push_str(&format!("Content-Security-Policy: {policy}\r\n"));
            }
        } else if !dropped_response_header(name) {
            out.push_str(line);
            out.push_str("\r\n");
        }
    }
    if !upgrade {
        out.push_str(&format!(
            "Content-Security-Policy: {ENGINE_ANSWER_POLICY}\r\n"
        ));
        out.push_str("X-Content-Type-Options: nosniff\r\n");
    }
    out.push_str(if upgrade {
        "Connection: Upgrade\r\n"
    } else {
        "Connection: close\r\n"
    });
    out.push_str("\r\n");
    out
}

/// Passes on what the client sends, `left` bytes of it at most, then waits until it leaves.
fn pump(
    client: &TcpStream,
    engine: &TcpStream,
    left: u64,
) -> io::Result<std::thread::JoinHandle<()>> {
    let (mut from, mut to) = (client.try_clone()?, engine.try_clone()?);
    Ok(std::thread::spawn(move || {
        let _ = io::copy(&mut (&mut from).take(left), &mut to);
        let _ = io::copy(&mut from, &mut io::sink());
        let _ = to.shutdown(Shutdown::Write);
    }))
}

/// One request passed on, and no byte that is no part of it: what follows was looked at by nobody. A socket's own bytes
/// (`takes_socket`) go once the engine has said it is one.
fn forward(
    mut client: TcpStream,
    head: &Head,
    rest: &[u8],
    engine_port: u16,
    token: &str,
) -> io::Result<()> {
    let upgrade = head.upgrade();
    let whole = body_length(head).unwrap_or(0);
    let mut engine = connect_engine(engine_port)?;
    engine.write_all(engine_head(head, &head.target, engine_port, token, upgrade).as_bytes())?;
    let mut pumping = None;
    if !upgrade {
        let now = rest.len().min(usize::try_from(whole).unwrap_or(usize::MAX));
        engine.write_all(&rest[..now])?;
        pumping = Some(pump(&client, &engine, whole - now as u64)?);
    }
    let (answer, body_start) = read_head(&mut engine)?;
    client.write_all(filtered_answer(&answer).as_bytes())?;
    client.write_all(&body_start)?;
    if upgrade && answer.starts_with("HTTP/1.1 101 ") {
        engine.write_all(rest)?;
        pumping = Some(pump(&client, &engine, u64::MAX)?);
    }
    let _ = io::copy(&mut engine, &mut client);
    let _ = client.shutdown(Shutdown::Both);
    let _ = engine.shutdown(Shutdown::Both);
    if let Some(pumping) = pumping {
        let _ = pumping.join();
    }
    Ok(())
}

// ---- the RPC socket, through the gate ----

/// One side of a socket, written whole frames at a time.
#[derive(Clone)]
struct Writer {
    stream: Arc<Mutex<TcpStream>>,
    masked: bool,
}

impl Writer {
    fn send(&self, opcode: u8, payload: &[u8]) -> io::Result<()> {
        ws::write_frame(&mut *lock(&self.stream), opcode, payload, self.masked)
    }

    /// Several messages with nothing between them: a frame split in parts must reach the client whole.
    fn send_all(&self, messages: &[Vec<u8>]) -> io::Result<()> {
        let mut stream = lock(&self.stream);
        for message in messages {
            ws::write_frame(&mut *stream, ws::TEXT, message, self.masked)?;
        }
        Ok(())
    }
}

fn rpc(
    shared: &Shared,
    mut client: TcpStream,
    head: &Head,
    key: &str,
    engine_port: u16,
    token: &str,
) -> io::Result<()> {
    // The engine's side first: what it refuses (a wrong protocol version) reaches the client as it said it.
    let mut engine = connect_engine(engine_port)?;
    let engine_key = ws::new_key();
    let mut request = format!(
        "GET {} HTTP/1.1\r\nHost: 127.0.0.1:{engine_port}\r\nAuthorization: Bearer {token}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: {engine_key}\r\n",
        head.target
    );
    if let Some(protocol) = head.header("sec-websocket-protocol") {
        request.push_str(&format!("Sec-WebSocket-Protocol: {protocol}\r\n"));
    }
    request.push_str("\r\n");
    engine.write_all(request.as_bytes())?;
    let (answer, early) = read_head(&mut engine)?;
    if !answer.starts_with("HTTP/1.1 101") {
        client.write_all(filtered_answer(&answer).as_bytes())?;
        client.write_all(&early)?;
        let _ = io::copy(&mut engine, &mut client);
        return Ok(());
    }
    let protocol = parse_head(&format!("X {answer}"))
        .and_then(|h| h.header("sec-websocket-protocol").map(str::to_string));
    let mut accept = format!(
        "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: {}\r\n",
        ws::accept_key(key)
    );
    if let Some(protocol) = protocol {
        accept.push_str(&format!("Sec-WebSocket-Protocol: {protocol}\r\n"));
    }
    accept.push_str("\r\n");
    client.write_all(accept.as_bytes())?;

    let to_client = Writer {
        stream: Arc::new(Mutex::new(client.try_clone()?)),
        masked: false,
    };
    let to_engine = Writer {
        stream: Arc::new(Mutex::new(engine.try_clone()?)),
        masked: true,
    };
    let closing = (client.try_clone()?, engine.try_clone()?);

    // The engine's side: passed on as it comes; parts of one frame together.
    let down = {
        let to_client = to_client.clone();
        let mut from_engine = io::Cursor::new(early).chain(engine);
        std::thread::spawn(move || {
            let mut parts: Vec<Vec<u8>> = Vec::new();
            while let Ok(message) = ws::read_message(&mut from_engine) {
                let sent = match message.opcode {
                    ws::TEXT if message.payload.first() == Some(&0x1E) => {
                        parts.push(message.payload);
                        Ok(())
                    }
                    ws::TEXT if !parts.is_empty() => {
                        parts.push(message.payload);
                        let all = std::mem::take(&mut parts);
                        to_client.send_all(&all)
                    }
                    ws::CLOSE => {
                        let _ = to_client.send(ws::CLOSE, &message.payload);
                        break;
                    }
                    opcode => to_client.send(opcode, &message.payload),
                };
                if sent.is_err() {
                    break;
                }
            }
        })
    };

    // The client's side: every request through the gate.
    let held: Arc<Mutex<HashSet<String>>> = Arc::default();
    let mut from_client = client;
    while let Ok(message) = ws::read_message(&mut from_client) {
        let sent = match message.opcode {
            ws::TEXT => relay(shared, &message.payload, &to_client, &to_engine, &held),
            ws::CLOSE => {
                let _ = to_engine.send(ws::CLOSE, &message.payload);
                break;
            }
            ws::PING | ws::PONG => to_engine.send(message.opcode, &message.payload),
            // A binary frame (or any other) is read by the engine as text would be: it would pass the gate unread.
            _ => {
                log::info!("chat client: refused a frame of opcode {}", message.opcode);
                let _ = to_client.send(ws::CLOSE, &1003u16.to_be_bytes());
                let _ = to_engine.send(ws::CLOSE, &1000u16.to_be_bytes());
                break;
            }
        };
        if sent.is_err() {
            break;
        }
    }
    let _ = closing.0.shutdown(Shutdown::Both);
    let _ = closing.1.shutdown(Shutdown::Both);
    let _ = down.join();
    Ok(())
}

fn id_key(id: &Value) -> String {
    id.to_string()
}

/// One message of the client's: what passes goes on as one message, a refusal is answered, a gated request is held
/// on a thread of its own until the app has judged it.
fn relay(
    shared: &Shared,
    payload: &[u8],
    to_client: &Writer,
    to_engine: &Writer,
    held: &Arc<Mutex<HashSet<String>>>,
) -> io::Result<()> {
    let Ok(parsed) = serde_json::from_slice::<Value>(payload) else {
        // Not JSON: no request the gate could read, and none the engine takes.
        return Ok(());
    };
    let batch = matches!(parsed, Value::Array(_));
    let frames = match parsed {
        Value::Array(frames) => frames,
        one => vec![one],
    };
    let mut passing = Vec::with_capacity(frames.len());
    for frame in frames {
        match frame.get("_tag").and_then(Value::as_str) {
            Some("Request") => {}
            Some("Interrupt") => {
                // A request still held is never sent once its caller gave up.
                if let Some(id) = frame.get("requestId") {
                    lock(held).remove(&id_key(id));
                }
                passing.push(frame);
                continue;
            }
            // The client's other messages (Effect RPC): none names a method.
            Some("Ack" | "Ping" | "Eof") => {
                passing.push(frame);
                continue;
            }
            // Anything else (a nested batch, no tag, a tag the engine might read another way) goes nowhere.
            _ => continue,
        }
        let tag = frame
            .get("tag")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        let id = frame.get("id").cloned().unwrap_or(Value::Null);
        let request = frame.get("payload").cloned().unwrap_or(Value::Null);
        let decide = match shared.settings.door {
            Door::App(_) => gate::decide,
            Door::Remote(_) => gate::decide_paired,
        };
        let decision = match decide(&tag, &request, shared.judge.as_ref()) {
            Decision::Ask(_) if lock(held).len() >= HELD_LIMIT => {
                Decision::Refuse(gate::words("busy"))
            }
            decision => decision,
        };
        match decision {
            Decision::Pass => passing.push(frame),
            Decision::Refuse(words) => {
                log::info!("chat client: refused {tag}");
                to_client.send(ws::TEXT, gate::refusal_frame(&id, &words).as_bytes())?;
            }
            Decision::Ask(ask) => {
                lock(held).insert(id_key(&id));
                let (judge, held, to_client, to_engine) = (
                    shared.judge.clone(),
                    held.clone(),
                    to_client.clone(),
                    to_engine.clone(),
                );
                std::thread::spawn(move || {
                    let verdict = judge.ask(ask, request.clone());
                    if !lock(&held).remove(&id_key(&id)) {
                        return;
                    }
                    let decided = match verdict {
                        Verdict::Pass => gate::check_answered(&tag, &request).map(|()| frame),
                        Verdict::Payload(new) => gate::check_answered(&tag, &new).map(|()| {
                            let mut frame = frame;
                            frame["payload"] = new;
                            frame
                        }),
                        Verdict::Refuse(words) => Err(words),
                    };
                    let _ = match decided {
                        Ok(frame) => to_engine.send(ws::TEXT, frame.to_string().as_bytes()),
                        Err(words) => {
                            log::info!("chat client: refused {tag} after asking");
                            to_client.send(ws::TEXT, gate::refusal_frame(&id, &words).as_bytes())
                        }
                    };
                });
            }
        }
    }
    if passing.is_empty() {
        return Ok(());
    }
    let out = if batch || passing.len() > 1 {
        Value::Array(passing)
    } else {
        passing.remove(0)
    };
    to_engine.send(ws::TEXT, out.to_string().as_bytes())
}

#[cfg(test)]
#[path = "proxy_tests.rs"]
mod tests;
