//! Web access: who may use the Chat view's client in a browser of the person's, and what the app tells a page it does
//! not frame.
//!
//! A second server of the proxy's (`proxy::Door::Remote`), on loopback as the first: this PC's browsers alone reach it.
//! Any program and any web page of this PC could call it, so a browser is paired first, with a code dummyPlane makes
//! (one use, five minutes, five tries), and gets a secret of its own in a cookie. The PC keeps the secret's hash alone;
//! a browser taken off the list loses its open sockets at once. Every call passes the gate as the app's own page does.
//!
//! The app's page talks with its framer by postMessage; a remote page has none, so it hears the same messages from
//! `/dp/events` and answers at `/dp/tell` (`t3/bridge.ts`).

use std::collections::{BTreeMap, HashMap};
use std::io::{self, Read, Write};
use std::net::{Shutdown, TcpStream};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{Receiver, Sender, channel};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use super::proxy::{self, Head};
use crate::sync::lock;

/// `__Host-`: the browser takes it from this host over a secure connection only, for the whole of it.
const COOKIE: &str = "__Host-dp_device";
pub const CODE_LIFE: Duration = Duration::from_secs(5 * 60);
const CODE_TRIES: u8 = 5;
/// A device not seen for so long pairs again.
const DEVICE_LIFE_MS: u64 = 90 * 24 * 3600 * 1000;
/// `seen` is written to disk at most this often.
const SEEN_EVERY_MS: u64 = 60_000;
const DEVICES_MOST: usize = 20;
const NAME_LONGEST: usize = 60;
const PAIR_BODY: usize = 4 * 1024;
const TELL_BODY: usize = 2 * 1024 * 1024;
/// Keeps the way to the page open, and finds out when it is gone.
const PING_EVERY: Duration = Duration::from_secs(20);

const PAIR_PAGE: &str = include_str!("pair.html");

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

fn hash(secret: &str) -> String {
    Sha256::digest(secret.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Device {
    id: String,
    name: String,
    /// SHA-256 of the device's secret, which this PC does not keep.
    hash: String,
    paired: u64,
    seen: u64,
}

/// A device as Settings lists it.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceInfo {
    pub id: String,
    pub name: String,
    pub paired: u64,
    pub seen: u64,
    pub connected: bool,
}

struct Code {
    text: String,
    until: Instant,
    tries: u8,
}

/// What the remote pages say, handed to the app.
pub type Heard = Box<dyn Fn(u64, Value) + Send + Sync>;

pub struct Remote {
    /// `http://<name>:<port>`, as the browser writes it in Origin.
    origin: String,
    /// The Host it stands for.
    host: String,
    file: PathBuf,
    devices: Mutex<Vec<Device>>,
    code: Mutex<Option<Code>>,
    /// The open connections of each device, to be cut when it is taken off.
    live: Mutex<HashMap<u64, (String, TcpStream)>>,
    pages: Mutex<HashMap<u64, Sender<String>>>,
    /// The last message of each kind the app said: what a page that arrives is told first.
    said: Mutex<BTreeMap<String, String>>,
    next: AtomicU64,
    heard: Heard,
}

/// What is left to do with a request once the door looked at it.
pub enum Admitted {
    /// Answered here, or refused.
    Done,
    /// The client's bundle.
    File,
    /// The engine's API, for a paired device: its connection is cut when the device is taken off.
    Api(Live),
}

/// A connection of a device's while it is served.
pub struct Live {
    remote: Arc<Remote>,
    id: u64,
}

impl Drop for Live {
    fn drop(&mut self) {
        lock(&self.remote.live).remove(&self.id);
    }
}

impl Remote {
    pub fn new(origin: &str, file: PathBuf, heard: Heard) -> Self {
        let devices = std::fs::read(&file)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default();
        Self {
            origin: origin.to_string(),
            host: origin
                .split_once("://")
                .map_or(origin, |(_, host)| host)
                .to_string(),
            file,
            devices: Mutex::new(devices),
            code: Mutex::default(),
            live: Mutex::default(),
            pages: Mutex::default(),
            said: Mutex::default(),
            next: AtomicU64::new(1),
            heard,
        }
    }

    pub fn origin(&self) -> &str {
        &self.origin
    }

    /// The devices read from `file`, for a list while web access is off.
    pub fn listed(file: &std::path::Path) -> Vec<DeviceInfo> {
        let devices: Vec<Device> = std::fs::read(file)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default();
        devices.iter().map(|d| info(d, false)).collect()
    }

    /// Takes a device off the file while web access is off.
    pub fn forget_in(file: &std::path::Path, id: &str) -> io::Result<()> {
        let mut devices: Vec<Device> = match std::fs::read(file) {
            Ok(bytes) => serde_json::from_slice(&bytes).unwrap_or_default(),
            Err(err) if err.kind() == io::ErrorKind::NotFound => return Ok(()),
            Err(err) => return Err(err),
        };
        devices.retain(|d| d.id != id);
        write(file, &devices)
    }

    pub fn devices(&self) -> Vec<DeviceInfo> {
        let live = lock(&self.live);
        lock(&self.devices)
            .iter()
            .map(|d| info(d, live.values().any(|(id, _)| *id == d.id)))
            .collect()
    }

    /// Takes a device off: its secret opens nothing any more, and what it has open is cut.
    pub fn forget(&self, id: &str) -> io::Result<()> {
        let left = {
            let mut devices = lock(&self.devices);
            devices.retain(|d| d.id != id);
            devices.clone()
        };
        self.cut(|device| device == id);
        write(&self.file, &left)
    }

    fn cut(&self, which: impl Fn(&str) -> bool) {
        for (device, conn) in lock(&self.live).values() {
            if which(device) {
                let _ = conn.shutdown(Shutdown::Both);
            }
        }
    }

    /// Every device's connections, when web access goes off.
    pub fn cut_all(&self) {
        *lock(&self.code) = None;
        self.cut(|_| true);
    }

    /// A new code, in place of the one before.
    pub fn new_code(&self) -> String {
        // No I, L, O or U: read off a screen. 10 of them, 50 bits of a v4 UUID's random ones.
        const LETTERS: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";
        let (one, two) = (uuid::Uuid::new_v4(), uuid::Uuid::new_v4());
        let text: String = one.as_bytes()[..5]
            .iter()
            .chain(&two.as_bytes()[..5])
            .map(|b| LETTERS[usize::from(b & 31)] as char)
            .collect();
        *lock(&self.code) = Some(Code {
            text: text.clone(),
            until: Instant::now() + CODE_LIFE,
            tries: CODE_TRIES,
        });
        text
    }

    /// Whether `given` is the code that stands; spent when it is, and after too many that are not.
    fn take_code(&self, given: &str) -> bool {
        let given: String = given
            .chars()
            .filter(char::is_ascii_alphanumeric)
            .map(|c| c.to_ascii_uppercase())
            .collect();
        let mut held = lock(&self.code);
        let Some(code) = held.as_mut() else {
            return false;
        };
        if Instant::now() >= code.until {
            *held = None;
            return false;
        }
        if proxy::constant_eq(&given, &code.text) {
            *held = None;
            return true;
        }
        code.tries -= 1;
        if code.tries == 0 {
            *held = None;
        }
        false
    }

    /// Pairs a device: its secret, given once.
    fn pair(&self, name: &str) -> io::Result<String> {
        let secret = format!(
            "{}{}",
            uuid::Uuid::new_v4().simple(),
            uuid::Uuid::new_v4().simple()
        );
        let name: String = name
            .chars()
            .filter(|c| !c.is_control())
            .take(NAME_LONGEST)
            .collect();
        let now = now_ms();
        let mut devices = lock(&self.devices);
        devices.retain(|d| fresh(d, now));
        while devices.len() >= DEVICES_MOST {
            let oldest = (0..devices.len())
                .min_by_key(|i| devices[*i].seen)
                .unwrap_or(0);
            devices.remove(oldest);
        }
        devices.push(Device {
            id: uuid::Uuid::new_v4().simple().to_string(),
            name: name.trim().to_string(),
            hash: hash(&secret),
            paired: now,
            seen: now,
        });
        write(&self.file, &devices)?;
        Ok(secret)
    }

    /// The device whose secret the request carries.
    fn device_of(&self, head: &Head) -> Option<String> {
        let given = proxy::cookies(head, COOKIE).next()?;
        let given = hash(given);
        let now = now_ms();
        let mut devices = lock(&self.devices);
        let device = devices
            .iter_mut()
            .find(|d| proxy::constant_eq(&d.hash, &given) && fresh(d, now))?;
        let id = device.id.clone();
        if now.saturating_sub(device.seen) > SEEN_EVERY_MS {
            device.seen = now;
            if let Err(err) = write(&self.file, &devices) {
                log::warn!("web access: the devices were not saved: {err}");
            }
        }
        Some(id)
    }

    /// The page's own call: from this origin, and one that changes anything (or opens a socket) must say so.
    fn own_call(&self, head: &Head) -> bool {
        let site = head
            .header("sec-fetch-site")
            .is_none_or(|s| s == "same-origin");
        let reads = (head.method == "GET" || head.method == "HEAD") && !head.upgrade();
        let origin = match head.header("origin") {
            Some(origin) => origin == self.origin,
            None => reads,
        };
        site && origin
    }

    /// What the door makes of a request. `rest`: the start of its body, already read.
    pub fn admit(
        self: &Arc<Self>,
        conn: &mut TcpStream,
        head: &Head,
        rest: &[u8],
    ) -> io::Result<Admitted> {
        if !head
            .header("host")
            .is_some_and(|h| h.eq_ignore_ascii_case(&self.host))
        {
            refuse(conn, "421 Misdirected Request", "wrong host")?;
            return Ok(Admitted::Done);
        }
        let path = head.path();
        let device = self.device_of(head);
        if path == "/pair" {
            self.pairing(conn, head, rest, device.is_some())?;
            return Ok(Admitted::Done);
        }
        let own = path.starts_with("/dp/");
        if !own && !proxy::is_api(path) {
            // The bundle's files are the same for anyone; its page is only opened by a paired device.
            let page = !path.rsplit('/').next().unwrap_or("").contains('.');
            if page && device.is_none() {
                proxy::respond(
                    conn,
                    "303 See Other",
                    &[
                        ("Location", "/pair".into()),
                        ("Cache-Control", "no-store".into()),
                    ],
                    b"",
                )?;
                return Ok(Admitted::Done);
            }
            return Ok(Admitted::File);
        }
        let Some(device) = device else {
            refuse(conn, "401 Unauthorized", "not paired")?;
            return Ok(Admitted::Done);
        };
        if !self.own_call(head) {
            refuse(conn, "403 Forbidden", "not allowed")?;
            return Ok(Admitted::Done);
        }
        let live = self.track(&device, conn)?;
        // Taken off between the two looks: its connection was not there to be cut.
        if self.device_of(head).is_none() {
            refuse(conn, "401 Unauthorized", "not paired")?;
            return Ok(Admitted::Done);
        }
        if !own {
            return Ok(Admitted::Api(live));
        }
        match (head.method.as_str(), path) {
            ("GET", "/dp/me") => proxy::respond(
                conn,
                "204 No Content",
                &[("Cache-Control", "no-store".into())],
                b"",
            )?,
            ("GET", "/dp/events") => self.events(conn)?,
            ("POST", "/dp/tell") => {
                let page = proxy::query_value(head.query(), "page").and_then(|p| p.parse().ok());
                let said = body(conn, head, rest, TELL_BODY)?
                    .and_then(|b| serde_json::from_slice(&b).ok());
                match (page, said) {
                    (Some(page), Some(said)) if lock(&self.pages).contains_key(&page) => {
                        (self.heard)(page, said);
                        proxy::respond(conn, "204 No Content", &[], b"")?;
                    }
                    _ => refuse(conn, "400 Bad Request", "bad request")?,
                }
            }
            _ => refuse(conn, "404 Not Found", "not found")?,
        }
        Ok(Admitted::Done)
    }

    fn track(self: &Arc<Self>, device: &str, conn: &TcpStream) -> io::Result<Live> {
        let id = self.next.fetch_add(1, Ordering::SeqCst);
        lock(&self.live).insert(id, (device.to_string(), conn.try_clone()?));
        Ok(Live {
            remote: self.clone(),
            id,
        })
    }

    fn pairing(
        &self,
        conn: &mut TcpStream,
        head: &Head,
        rest: &[u8],
        paired: bool,
    ) -> io::Result<()> {
        match head.method.as_str() {
            "GET" | "HEAD" if paired => proxy::respond(
                conn,
                "303 See Other",
                &[
                    ("Location", "/".into()),
                    ("Cache-Control", "no-store".into()),
                ],
                b"",
            ),
            "GET" | "HEAD" => proxy::respond(
                conn,
                "200 OK",
                &[
                    ("Content-Type", "text/html; charset=utf-8".into()),
                    (
                        "Content-Security-Policy",
                        proxy::page_policy(PAIR_PAGE.as_bytes(), "'none'"),
                    ),
                    ("X-Content-Type-Options", "nosniff".into()),
                    ("Referrer-Policy", "no-referrer".into()),
                    ("Cache-Control", "no-store".into()),
                ],
                if head.method == "HEAD" {
                    b""
                } else {
                    PAIR_PAGE.as_bytes()
                },
            ),
            "POST" => {
                if !self.own_call(head) {
                    return refuse(conn, "403 Forbidden", "not allowed");
                }
                #[derive(Deserialize)]
                struct Asked {
                    code: String,
                    #[serde(default)]
                    name: String,
                }
                let Some(asked) = body(conn, head, rest, PAIR_BODY)?
                    .and_then(|b| serde_json::from_slice::<Asked>(&b).ok())
                else {
                    return refuse(conn, "400 Bad Request", "bad request");
                };
                if !self.take_code(&asked.code) {
                    log::info!("web access: a wrong or spent code was refused");
                    return refuse(conn, "403 Forbidden", "code");
                }
                let secret = self.pair(&asked.name)?;
                log::info!("web access: a device was paired");
                (self.heard)(0, json!({ "paired": true }));
                // Lax: opened from a link or the home screen it is sent; the API takes this origin's calls alone.
                let cookie = format!(
                    "{COOKIE}={secret}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age={}",
                    DEVICE_LIFE_MS / 1000
                );
                proxy::respond(
                    conn,
                    "204 No Content",
                    &[("Set-Cookie", cookie), ("Cache-Control", "no-store".into())],
                    b"",
                )
            }
            _ => refuse(conn, "405 Method Not Allowed", "not allowed"),
        }
    }

    // ---- what the app tells the pages ----

    /// Says `message` to every page, and to those that arrive later: the last of each kind (`dp`) stands.
    pub fn say(&self, message: &Value) {
        let Some(kind) = message.get("dp").and_then(Value::as_str) else {
            return;
        };
        let text = message.to_string();
        // Held over the sending: a page that arrives meanwhile misses none and takes none out of order.
        let mut said = lock(&self.said);
        said.insert(kind.to_string(), text.clone());
        lock(&self.pages).retain(|_, page| page.send(text.clone()).is_ok());
    }

    /// Says `message` to one page.
    pub fn answer(&self, page: u64, message: &Value) {
        if let Some(to) = lock(&self.pages).get(&page) {
            let _ = to.send(message.to_string());
        }
    }

    fn events(&self, conn: &mut TcpStream) -> io::Result<()> {
        let id = self.next.fetch_add(1, Ordering::SeqCst);
        let from_app = self.arrive(id);
        let served = stream(conn, &from_app);
        lock(&self.pages).remove(&id);
        served
    }

    fn arrive(&self, id: u64) -> Receiver<String> {
        let (tx, rx) = channel();
        let said = lock(&self.said);
        let _ = tx.send(json!({ "dp": "hello", "page": id }).to_string());
        for text in said.values() {
            let _ = tx.send(text.clone());
        }
        lock(&self.pages).insert(id, tx);
        rx
    }
}

fn fresh(device: &Device, now: u64) -> bool {
    now.saturating_sub(device.seen) < DEVICE_LIFE_MS
}

fn info(device: &Device, connected: bool) -> DeviceInfo {
    DeviceInfo {
        id: device.id.clone(),
        name: device.name.clone(),
        paired: device.paired,
        seen: device.seen,
        connected,
    }
}

/// Whole or not at all: beside it first, then in its place.
fn write(file: &std::path::Path, devices: &[Device]) -> io::Result<()> {
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let beside = file.with_extension("new");
    std::fs::write(&beside, serde_json::to_vec_pretty(devices)?)?;
    std::fs::rename(&beside, file)
}

fn refuse(to: &mut impl Write, status: &str, words: &str) -> io::Result<()> {
    proxy::refuse(to, status, words)
}

/// A JSON body of at most `most` bytes; none for a longer one, one of no stated length, or another type (a form of
/// another site's can send no JSON without asking first).
fn body(
    conn: &mut TcpStream,
    head: &Head,
    rest: &[u8],
    most: usize,
) -> io::Result<Option<Vec<u8>>> {
    let json = head
        .header("content-type")
        .is_some_and(|t| t.to_ascii_lowercase().starts_with("application/json"));
    let length = head
        .header("content-length")
        .and_then(|l| l.parse::<usize>().ok());
    let Some(length) = length.filter(|l| json && *l <= most) else {
        return Ok(None);
    };
    let mut body = rest[..rest.len().min(length)].to_vec();
    let have = body.len();
    body.resize(length, 0);
    conn.read_exact(&mut body[have..])?;
    Ok(Some(body))
}

fn stream(conn: &mut TcpStream, from_app: &Receiver<String>) -> io::Result<()> {
    conn.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-store\r\nX-Accel-Buffering: no\r\nConnection: close\r\n\r\n")?;
    loop {
        match from_app.recv_timeout(PING_EVERY) {
            Ok(text) => conn.write_all(format!("data: {text}\n\n").as_bytes())?,
            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => conn.write_all(b": here\n\n")?,
            Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => return Ok(()),
        }
    }
}

#[cfg(test)]
#[path = "remote_tests.rs"]
mod tests;
