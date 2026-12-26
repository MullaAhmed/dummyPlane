//! The forwarder of the model proxy (docs/design/one-setup.md): a server on 127.0.0.1 that takes an agent's model calls
//! with the pass it was given, and sends them to the person's proxy with the key. The key goes nowhere else: not to an
//! agent, a redirect, an answer or a log.

use std::collections::{HashMap, VecDeque};
use std::io::{self, Read, Write};
use std::net::{Ipv4Addr, Shutdown, TcpListener, TcpStream};
use std::pin::pin;
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, Instant};

use super::{Setup, Speaks};
use crate::chat_client::proxy::let_go;
use crate::chat_client::proxy::{Head, parse_head};
use crate::sync::lock;

const HEAD_LIMIT: usize = 64 * 1024;
/// Above what either provider takes in one request (32 MB).
const BODY_LIMIT: usize = 64 * 1024 * 1024;
/// Calls of agents at once.
const CONNECTION_LIMIT: usize = 256;
/// Connections that have shown no pass yet, counted apart: anything on this PC can open one, and must not keep agents out.
const UNKNOWN_LIMIT: usize = 64;
/// How long a connection may take to say who it is.
const HEAD_TIME: Duration = Duration::from_secs(10);
/// How long a chat nobody opened yet is waited for.
const CHAT_WAIT: Duration = Duration::from_secs(3);
/// How often an agent that waits for its answer is looked at: one that left has its call dropped.
const LOOK: Duration = Duration::from_millis(250);
/// How long an agent known by its pass may take to send its request, or to read the answer.
const PATIENCE: Duration = Duration::from_secs(120);
/// How long the proxy may say nothing: a long answer asked for whole comes at its end.
const SILENCE: Duration = Duration::from_secs(15 * 60);
/// A key shorter than this is not looked for in an answer: it would be found everywhere.
const SCRUBBED_FROM: usize = 8;

const ANTHROPIC_CALLS: [&str; 2] = ["/v1/messages", "/v1/messages/count_tokens"];
const OPENAI_CALLS: [&str; 3] = [
    "/v1/responses",
    "/v1/responses/compact",
    "/v1/chat/completions",
];

/// What the forwarder reads at each request: the setup as it is now, and who holds which pass.
#[derive(Default)]
pub struct Shared {
    /// None while the proxy is off.
    pub setup: Mutex<Option<Arc<Setup>>>,
    /// Pass → whose it is.
    pub passes: Mutex<HashMap<String, Whose>>,
    /// The open chats: thread → its node.
    pub chats: Mutex<HashMap<String, String>>,
}

/// Whose a pass is.
#[derive(Clone)]
pub struct Whose {
    pub holder: String,
    /// It is a kit's, whose chats share its settings: each says which one it is after the pass (`.` and its id).
    pub of_chats: bool,
}

impl Shared {
    /// Whether `chat` is open, a moment waited for: a chat's first call may come before the app has said that it is.
    fn is_open(&self, chat: &str) -> bool {
        let until = Instant::now() + CHAT_WAIT;
        loop {
            if lock(&self.chats).contains_key(chat) {
                return true;
            }
            if Instant::now() >= until {
                return false;
            }
            std::thread::sleep(Duration::from_millis(100));
        }
    }
}

/// Starts the forwarder; answers its port. It runs as long as the app does: off, it refuses in words.
pub fn start(shared: Arc<Shared>) -> io::Result<u16> {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?;
    let port = listener.local_addr()?.port();
    let door = Arc::new(Door::default());
    std::thread::Builder::new()
        .name("model-proxy".into())
        .spawn(move || {
            for conn in listener.incoming() {
                let Ok(conn) = conn else { continue };
                let Ok(seat) = Door::seat(&door, &conn) else {
                    continue;
                };
                let shared = shared.clone();
                // One that cannot be made gives its seat back by itself.
                let _ = std::thread::Builder::new()
                    .name("model-proxy-conn".into())
                    .spawn(move || {
                        let (mut conn, mut seat) = (conn, seat);
                        // A socket's error: never what went through it.
                        if let Err(err) = serve(&shared, port, &mut conn, &mut seat) {
                            log::debug!("model proxy: {}", err.kind());
                        }
                        // Closed at once, a refusal's words may be lost, and the agent would not say why it stopped.
                        let_go(&mut conn);
                    });
            }
        })?;
    Ok(port)
}

/// Who is in: the connections nobody knows yet, oldest first, and how many agents call.
#[derive(Default)]
struct Door {
    inside: Mutex<Inside>,
}

#[derive(Default)]
struct Inside {
    next: u64,
    unknown: VecDeque<(u64, TcpStream)>,
    known: usize,
}

/// One connection's place, given back when it ends.
struct Seat {
    door: Arc<Door>,
    id: u64,
    known: bool,
}

impl Door {
    /// A place among the unknown. With none left, the oldest is closed: an agent says who it is at once, so that one
    /// that has not is no agent.
    fn seat(door: &Arc<Door>, conn: &TcpStream) -> io::Result<Seat> {
        let conn = conn.try_clone()?;
        let mut inside = lock(&door.inside);
        inside.next += 1;
        let id = inside.next;
        inside.unknown.push_back((id, conn));
        if inside.unknown.len() > UNKNOWN_LIMIT
            && let Some((_, oldest)) = inside.unknown.pop_front()
        {
            let _ = oldest.shutdown(Shutdown::Both);
        }
        Ok(Seat {
            door: door.clone(),
            id,
            known: false,
        })
    }
}

impl Seat {
    /// It showed a pass: it counts among the agents from now on. False where they are too many.
    fn known(&mut self) -> bool {
        let mut inside = lock(&self.door.inside);
        inside.unknown.retain(|(id, _)| *id != self.id);
        self.known = inside.known < CONNECTION_LIMIT;
        inside.known += usize::from(self.known);
        self.known
    }
}

impl Drop for Seat {
    fn drop(&mut self) {
        let mut inside = lock(&self.door.inside);
        inside.unknown.retain(|(id, _)| *id != self.id);
        inside.known -= usize::from(self.known);
    }
}

/// Whether an agent may make this call, and which way of talking it is; none for any other path of the proxy, which the
/// key may open too (its own management, say).
fn call_of(method: &str, path: &str, speaks: Speaks) -> Option<Speaks> {
    let way = match (method, path) {
        ("POST", path) if ANTHROPIC_CALLS.contains(&path) => Speaks::Anthropic,
        ("POST", path) if OPENAI_CALLS.contains(&path) => Speaks::Openai,
        // Both have it, at the same place.
        ("GET", "/v1/models") if speaks == Speaks::Both => Speaks::Both,
        ("GET", "/v1/models") => speaks,
        _ => return None,
    };
    (speaks.anthropic() && way.anthropic() || speaks.openai() && way.openai()).then_some(way)
}

/// The pass a request carries, where each tool puts it.
fn pass_of(head: &Head) -> Option<&str> {
    head.header("authorization")
        .and_then(|value| {
            let (scheme, pass) = value.split_once(' ')?;
            scheme.eq_ignore_ascii_case("bearer").then(|| pass.trim())
        })
        .or_else(|| head.header("x-api-key"))
}

/// A request's header that is not sent on: who asks and how it is carried are this server's to say. `accept-encoding`
/// too: an answer is read for the key (`Scrub`), which it cannot be once compressed.
fn kept_back(name: &str) -> bool {
    let name = name.to_ascii_lowercase();
    matches!(
        name.as_str(),
        "host"
            | "authorization"
            | "x-api-key"
            | "api-key"
            | "cookie"
            | "connection"
            | "keep-alive"
            | "te"
            | "trailer"
            | "transfer-encoding"
            | "upgrade"
            | "expect"
            | "content-length"
            | "accept-encoding"
            | "forwarded"
    ) || name.starts_with("proxy-")
        || name.starts_with("x-forwarded-")
}

/// An answer's header that is not handed back.
fn not_handed_back(name: &str) -> bool {
    matches!(
        name,
        "connection"
            | "keep-alive"
            | "transfer-encoding"
            | "content-length"
            | "trailer"
            | "upgrade"
            | "set-cookie"
            | "location"
    ) || name.starts_with("proxy-")
}

/// An error both ways of talking read.
fn refuse(to: &mut impl Write, status: &str, kind: &str, words: &str) -> io::Result<()> {
    let body = serde_json::json!({
        "type": "error",
        "error": { "type": kind, "message": words },
    })
    .to_string();
    write!(
        to,
        "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    )?;
    to.flush()
}

fn serve(shared: &Shared, port: u16, conn: &mut TcpStream, seat: &mut Seat) -> io::Result<()> {
    conn.set_write_timeout(Some(HEAD_TIME))?;
    conn.set_nodelay(true)?;
    let (text, rest) = read_head(conn, Instant::now() + HEAD_TIME)?;
    let Some(head) = parse_head(&text) else {
        return refuse(
            conn,
            "400 Bad Request",
            "invalid_request_error",
            "bad request",
        );
    };
    // A page of the web that reaches this port names another host, or says where it comes from.
    let ours = [format!("127.0.0.1:{port}"), format!("localhost:{port}")];
    let hosted = head
        .header("host")
        .is_some_and(|host| ours.iter().any(|our| host.eq_ignore_ascii_case(our)));
    if !hosted || head.header("origin").is_some() {
        return refuse(
            conn,
            "403 Forbidden",
            "permission_error",
            "not for a web page",
        );
    }
    let said = pass_of(&head).unwrap_or_default();
    let (pass, chat) = said.split_once('.').unwrap_or((said, ""));
    let whose = lock(&shared.passes).get(pass).cloned();
    let Some(whose) = whose else {
        // 400 and not 401: a tool answers 401 by asking the person to sign in, which would put it on their own account.
        return refuse(
            conn,
            "400 Bad Request",
            "invalid_request_error",
            "dummyPlane's model proxy does not know this agent. Restart it in dummyPlane.",
        );
    };
    if !seat.known() {
        return refuse(
            conn,
            "503 Service Unavailable",
            "overloaded_error",
            "Too many calls at once through dummyPlane's model proxy. Try again.",
        );
    }
    conn.set_read_timeout(Some(PATIENCE))?;
    conn.set_write_timeout(Some(PATIENCE))?;
    if whose.of_chats && !shared.is_open(chat) {
        return refuse(
            conn,
            "400 Bad Request",
            "invalid_request_error",
            "This chat is closed in dummyPlane, so its calls no longer go through the model proxy.",
        );
    }
    let setup = lock(&shared.setup).clone();
    let Some(setup) = setup else {
        return refuse(
            conn,
            "400 Bad Request",
            "invalid_request_error",
            "The model proxy was turned off in dummyPlane. Restart this agent to go on without it.",
        );
    };
    let (path, query) = match head.target.split_once('?') {
        Some((path, query)) => (path, Some(query)),
        None => (head.target.as_str(), None),
    };
    if call_of(&head.method, path, setup.speaks).is_none() {
        return refuse(
            conn,
            "404 Not Found",
            "not_found_error",
            "dummyPlane's model proxy does not pass this call on.",
        );
    }
    let body = match read_body(conn, &head, rest) {
        Ok(body) => body,
        Err(err) if err.kind() == io::ErrorKind::InvalidData => {
            return refuse(
                conn,
                "413 Payload Too Large",
                "request_too_large",
                "The request is too large or badly formed.",
            );
        }
        Err(err) => return Err(err),
    };
    let target = match query {
        Some(query) => format!("{path}?{query}"),
        None => path.to_string(),
    };
    tauri::async_runtime::block_on(pass_on(&setup, &head, path, &target, body, conn))
}

async fn pass_on(
    setup: &Setup,
    head: &Head,
    path: &str,
    target: &str,
    body: Vec<u8>,
    conn: &mut TcpStream,
) -> io::Result<()> {
    let method = if head.method == "GET" {
        reqwest::Method::GET
    } else {
        reqwest::Method::POST
    };
    let client = client(setup.is_local()).map_err(io::Error::other)?;
    let mut asking = client.request(method, format!("{}{target}", setup.url));
    for (name, value) in head.headers.iter().filter(|(name, _)| !kept_back(name)) {
        asking = asking.header(name, value);
    }
    asking = with_key(asking, setup, path);
    if !body.is_empty() {
        asking = asking.body(body);
    }
    // Dropped here, a call is ended at the proxy too: nobody pays for an answer nobody reads.
    let Some(sent) = while_there(conn, asking.send()).await else {
        return Ok(());
    };
    let mut answer = match sent {
        Ok(answer) => answer,
        Err(err) => {
            let why = unreached(&err);
            log::warn!("model proxy: {path}: {why}");
            return refuse(
                conn,
                "502 Bad Gateway",
                "api_error",
                &format!("The model proxy {why}. dummyPlane did not use your own account instead."),
            );
        }
    };
    let status = answer.status();
    if !status.is_success() {
        log::warn!("model proxy: {path}: {}", status.as_u16());
    }
    if status.is_redirection() {
        return refuse(
            conn,
            "502 Bad Gateway",
            "api_error",
            "The model proxy sent this call to another address, which dummyPlane does not follow with your key.",
        );
    }
    if status == reqwest::StatusCode::UNAUTHORIZED {
        // Handed back as it is, a tool would ask the person to sign in to an account of their own.
        return refuse(
            conn,
            "400 Bad Request",
            "invalid_request_error",
            "The model proxy refused dummyPlane's key. Check it in Settings > Agents > Model proxy.",
        );
    }
    if (answer.headers().get_all("content-encoding").iter())
        .any(|coding| !coding.as_bytes().eq_ignore_ascii_case(b"identity"))
    {
        // Nobody asked for one (`kept_back`), and the key could not be looked for in it.
        return refuse(
            conn,
            "502 Bad Gateway",
            "api_error",
            "The model proxy compressed its answer without being asked to, so dummyPlane cannot check that your key is not in it.",
        );
    }
    let mut scrub = Scrub::new(&setup.key);
    let mut out = format!(
        "HTTP/1.1 {} {}\r\n",
        status.as_u16(),
        status.canonical_reason().unwrap_or("Status")
    );
    for (name, value) in answer.headers() {
        let Ok(value) = value.to_str() else { continue };
        if !not_handed_back(name.as_str()) && !scrub.is_in(value) {
            out.push_str(&format!("{name}: {value}\r\n"));
        }
    }
    out.push_str("Transfer-Encoding: chunked\r\nConnection: close\r\n\r\n");
    conn.write_all(out.as_bytes())?;
    loop {
        let Some(came) = while_there(conn, answer.chunk()).await else {
            return Ok(());
        };
        match came {
            Ok(Some(chunk)) => send_chunk(conn, &scrub.push(&chunk))?,
            Ok(None) => break,
            // Cut short, and left unfinished: the agent sees a broken answer, not a whole one.
            Err(_) => {
                log::warn!("model proxy: {path}: its answer was cut");
                return Ok(());
            }
        }
    }
    send_chunk(conn, &scrub.end())?;
    conn.write_all(b"0\r\n\r\n")?;
    conn.flush()
}

/// What `work` gives; none, and `work` dropped, once the agent at the other end of `conn` has left.
async fn while_there<T>(conn: &TcpStream, work: impl Future<Output = T>) -> Option<T> {
    let mut work = pin!(work);
    loop {
        match tokio::time::timeout(LOOK, work.as_mut()).await {
            Ok(done) => return Some(done),
            Err(_) if left(conn) => return None,
            Err(_) => {}
        }
    }
}

/// Whether the other end is closed. Its request was read whole and the connection ends with the answer: what else it
/// sends is dropped, or it would hide the end behind it.
fn left(mut conn: &TcpStream) -> bool {
    if conn.set_nonblocking(true).is_err() {
        return true;
    }
    let mut dropped = [0u8; 1024];
    let ended = loop {
        match conn.read(&mut dropped) {
            Ok(0) => break true,
            Ok(_) => {}
            Err(err) if err.kind() == io::ErrorKind::Interrupted => {}
            Err(err) => break err.kind() != io::ErrorKind::WouldBlock,
        }
    };
    conn.set_nonblocking(false).is_err() || ended
}

/// The key, where this way of talking reads it. A gateway that speaks Anthropic's reads one of two headers: both are sent,
/// as Claude Code does with a key helper's.
pub(super) fn with_key(
    asking: reqwest::RequestBuilder,
    setup: &Setup,
    path: &str,
) -> reqwest::RequestBuilder {
    let mut bearer = reqwest::header::HeaderValue::from_str(&format!("Bearer {}", setup.key))
        .unwrap_or_else(|_| reqwest::header::HeaderValue::from_static(""));
    bearer.set_sensitive(true);
    let asking = asking.header(reqwest::header::AUTHORIZATION, bearer);
    let anthropic = ANTHROPIC_CALLS.contains(&path)
        || (path == "/v1/models" && setup.speaks == Speaks::Anthropic);
    if !anthropic {
        return asking;
    }
    let mut key = reqwest::header::HeaderValue::from_str(&setup.key)
        .unwrap_or_else(|_| reqwest::header::HeaderValue::from_static(""));
    key.set_sensitive(true);
    asking.header("x-api-key", key)
}

/// What failed, in words with no address in them.
pub(super) fn unreached(err: &reqwest::Error) -> &'static str {
    if err.is_timeout() {
        "did not answer in time"
    } else if err.is_connect() {
        "could not be reached"
    } else {
        "did not answer"
    }
}

/// The one client of each kind, made once: it follows no redirect. A proxy on this PC is reached directly: through a system
/// proxy, the key would travel in clear.
pub(super) fn client(local: bool) -> Result<&'static reqwest::Client, String> {
    static NEAR: LazyLock<Result<reqwest::Client, String>> = LazyLock::new(|| build(true));
    static FAR: LazyLock<Result<reqwest::Client, String>> = LazyLock::new(|| build(false));
    (if local { &*NEAR } else { &*FAR })
        .as_ref()
        .map_err(Clone::clone)
}

fn build(local: bool) -> Result<reqwest::Client, String> {
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        let _ = rustls::crypto::ring::default_provider().install_default();
    }
    let made = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(20))
        .read_timeout(SILENCE)
        .redirect(reqwest::redirect::Policy::none())
        .referer(false);
    let made = if local {
        made.no_proxy()
    } else {
        made.https_only(true)
    };
    made.build()
        .map_err(|_| "the model proxy's client could not be made".to_string())
}

/// Reads a head up to its blank line, whole by `until`, and what came after it.
fn read_head(from: &mut TcpStream, until: Instant) -> io::Result<(String, Vec<u8>)> {
    let mut held = Vec::with_capacity(4096);
    let mut chunk = [0u8; 4096];
    loop {
        // One byte now and then does not buy more time.
        let time = until.saturating_duration_since(Instant::now());
        if time.is_zero() {
            return Err(io::ErrorKind::TimedOut.into());
        }
        from.set_read_timeout(Some(time))?;
        let read = from.read(&mut chunk)?;
        if read == 0 {
            return Err(io::ErrorKind::UnexpectedEof.into());
        }
        // The end may lie across two reads.
        let seen = held.len().saturating_sub(3);
        held.extend_from_slice(&chunk[..read]);
        if let Some(end) = held[seen..].windows(4).position(|w| w == b"\r\n\r\n") {
            let rest = held.split_off(seen + end + 4);
            return Ok((String::from_utf8_lossy(&held).into_owned(), rest));
        }
        if held.len() > HEAD_LIMIT {
            return Err(io::ErrorKind::InvalidData.into());
        }
    }
}

/// The request's body, whole. `InvalidData`: too large, or not as HTTP writes one.
fn read_body(conn: &mut TcpStream, head: &Head, rest: Vec<u8>) -> io::Result<Vec<u8>> {
    let wrong = || io::Error::from(io::ErrorKind::InvalidData);
    if head
        .header("expect")
        .is_some_and(|expect| expect.eq_ignore_ascii_case("100-continue"))
    {
        conn.write_all(b"HTTP/1.1 100 Continue\r\n\r\n")?;
    }
    if let Some(coding) = head.header("transfer-encoding") {
        if !coding.eq_ignore_ascii_case("chunked") {
            return Err(wrong());
        }
        return read_chunks(&mut io::Cursor::new(rest).chain(conn));
    }
    let Some(length) = head.header("content-length") else {
        return Ok(Vec::new());
    };
    let length: usize = length.parse().map_err(|_| wrong())?;
    if length > BODY_LIMIT {
        return Err(wrong());
    }
    let mut body = Vec::with_capacity(length);
    io::Cursor::new(rest)
        .chain(conn)
        .take(length as u64)
        .read_to_end(&mut body)?;
    if body.len() < length {
        return Err(io::ErrorKind::UnexpectedEof.into());
    }
    Ok(body)
}

fn read_chunks(from: &mut impl Read) -> io::Result<Vec<u8>> {
    let wrong = || io::Error::from(io::ErrorKind::InvalidData);
    let line = |from: &mut dyn Read| -> io::Result<String> {
        let mut line = Vec::new();
        let mut byte = [0u8; 1];
        while !line.ends_with(b"\r\n") {
            from.read_exact(&mut byte)?;
            line.push(byte[0]);
            if line.len() > 8 * 1024 {
                return Err(wrong());
            }
        }
        line.truncate(line.len() - 2);
        String::from_utf8(line).map_err(|_| wrong())
    };
    let mut body = Vec::new();
    loop {
        let size = line(from)?;
        let size = size.split(';').next().unwrap_or_default().trim();
        let size = usize::from_str_radix(size, 16).map_err(|_| wrong())?;
        if size == 0 {
            // What may follow the last chunk is of no use here.
            while !line(from)?.is_empty() {}
            return Ok(body);
        }
        if size > BODY_LIMIT || body.len() + size > BODY_LIMIT {
            return Err(wrong());
        }
        let start = body.len();
        body.resize(start + size, 0);
        from.read_exact(&mut body[start..])?;
        if !line(from)?.is_empty() {
            return Err(wrong());
        }
    }
}

fn send_chunk(to: &mut impl Write, bytes: &[u8]) -> io::Result<()> {
    // An empty chunk would end the answer.
    if bytes.is_empty() {
        return Ok(());
    }
    let mut out = format!("{:x}\r\n", bytes.len()).into_bytes();
    out.extend_from_slice(bytes);
    out.extend_from_slice(b"\r\n");
    to.write_all(&out)?;
    to.flush()
}

/// Takes the key out of an answer as it passes, wherever its pieces are cut.
struct Scrub {
    key: Vec<u8>,
    held: Vec<u8>,
}

impl Scrub {
    fn new(key: &str) -> Self {
        let looked_for = key.len() >= SCRUBBED_FROM;
        Self {
            key: if looked_for { key.into() } else { Vec::new() },
            held: Vec::new(),
        }
    }

    fn is_in(&self, text: &str) -> bool {
        !self.key.is_empty()
            && text
                .as_bytes()
                .windows(self.key.len())
                .any(|w| w == self.key)
    }

    /// What of the answer can go on: all but an end that may be the key's beginning.
    fn push(&mut self, bytes: &[u8]) -> Vec<u8> {
        if self.key.is_empty() {
            return bytes.to_vec();
        }
        self.held.extend_from_slice(bytes);
        let mut out = Vec::with_capacity(self.held.len());
        let mut at = 0;
        while at < self.held.len() {
            let left = &self.held[at..];
            if left.starts_with(&self.key) {
                out.extend_from_slice(b"[key]");
                at += self.key.len();
            } else if self.key.starts_with(left) {
                break;
            } else {
                out.push(left[0]);
                at += 1;
            }
        }
        self.held.drain(..at);
        out
    }

    fn end(&mut self) -> Vec<u8> {
        std::mem::take(&mut self.held)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_model_calls_pass_and_only_the_way_the_proxy_speaks() {
        let call = |method, path, speaks| call_of(method, path, speaks).is_some();
        assert!(call("POST", "/v1/messages", Speaks::Anthropic));
        assert!(call("POST", "/v1/messages/count_tokens", Speaks::Both));
        assert!(call("POST", "/v1/responses", Speaks::Openai));
        assert!(call("POST", "/v1/chat/completions", Speaks::Both));
        for speaks in [Speaks::Anthropic, Speaks::Openai, Speaks::Both] {
            assert!(call("GET", "/v1/models", speaks));
            for (method, path) in [
                ("GET", "/v1/messages"),
                ("DELETE", "/v1/models"),
                ("POST", "/key/generate"),
                ("GET", "/key/info"),
                ("GET", "/v1/models/../../key/info"),
                ("POST", "/v1/messages/"),
                ("POST", "/v1/messages/batches"),
                ("POST", "//evil.example/v1/messages"),
            ] {
                assert!(!call(method, path, speaks), "{method} {path}");
            }
        }
        assert!(!call("POST", "/v1/responses", Speaks::Anthropic));
        assert!(!call("POST", "/v1/messages", Speaks::Openai));
    }

    #[test]
    fn the_key_is_taken_out_wherever_the_answer_is_cut() {
        let key = "sk-made-up-key-1234";
        let whole = format!("a sk-made {key}{key} b sk-made-up");
        for size in 1..whole.len() {
            let mut scrub = Scrub::new(key);
            let mut out = Vec::new();
            for piece in whole.as_bytes().chunks(size) {
                out.extend(scrub.push(piece));
            }
            out.extend(scrub.end());
            assert_eq!(
                String::from_utf8(out).unwrap(),
                "a sk-made [key][key] b sk-made-up",
                "{size}"
            );
        }
        // Nothing waits that cannot be the key: an answer is seen as it comes.
        let mut scrub = Scrub::new(key);
        assert_eq!(scrub.push(b"data: hello\n\n"), b"data: hello\n\n");
    }

    #[test]
    fn a_body_in_chunks_is_read_whole_and_a_wrong_one_is_refused() {
        let read = |text: &str| read_chunks(&mut text.as_bytes());
        assert_eq!(
            read("4;x=1\r\nabcd\r\n2\r\nef\r\n0\r\n\r\n").unwrap(),
            b"abcdef"
        );
        assert_eq!(read("1\r\na\r\n0\r\nx: y\r\n\r\n").unwrap(), b"a");
        for wrong in ["zz\r\n", "1\r\nab\r\n0\r\n\r\n", "ffffffffff\r\n"] {
            assert!(read(wrong).is_err(), "{wrong:?}");
        }
    }

    #[test]
    fn a_request_s_own_credentials_are_never_sent_on() {
        for name in [
            "Authorization",
            "X-Api-Key",
            "Cookie",
            "Proxy-Authorization",
            "Host",
            "Accept-Encoding",
        ] {
            assert!(kept_back(name), "{name}");
        }
        for name in ["anthropic-beta", "anthropic-version", "content-type"] {
            assert!(!kept_back(name), "{name}");
        }
    }
}
