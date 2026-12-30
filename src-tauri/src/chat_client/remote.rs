//! Web access: who may use the Chat view's client in a browser of the person's, and what the app tells a page it does
//! not frame.
//!
//! Servers of the proxy's (`proxy::Door::Remote`), one for each way in (`Way`): this PC, the Wi-Fi, Tailscale. What a
//! way needs is its `Entrance`: the one address it answers to, its codes, its cookie. Any program and any web page that
//! reaches one could call it, so a browser is paired first, with a code dummyPlane makes (one use, five minutes, few
//! tries), and gets a secret of its own in a cookie, good for the way it was paired by and no other. The PC keeps the
//! secret's hash alone; a browser taken off the list loses its open sockets at once. Every call passes the gate as the
//! app's own page does. What is served behind the door is not known here: `admit` says who may, the proxy serves.
//!
//! The app's page talks with its framer by postMessage; a remote page has none, so it hears the same messages from
//! `/dp/events` and answers at `/dp/tell` (`t3/bridge.ts`).

use std::collections::{BTreeMap, HashMap};
use std::io::{self, Write};
use std::net::{IpAddr, Shutdown, TcpStream};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{Receiver, Sender, channel};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use super::app_bridge::{Named, Pages};
use super::proxy::{self, Conn, Head};
use crate::commands::background;
use crate::sync::lock;

pub const CODE_LIFE: Duration = Duration::from_secs(5 * 60);
/// Wrong codes one device may send; past them it is refused, the right code too, until a new code is made.
const CODE_TRIES: u8 = 5;
/// Wrong codes from all of them together; past them the code is dead. A machine can take many addresses on its network,
/// each with tries of its own: so many that using them up takes two hundred, and still nothing against a code's 50 bits.
const CODE_TRIES_ALL: u32 = 1000;
/// Connections one address may have open before a paired browser is behind them, on the local network. A page asks for
/// its files over 6.
const WAITING_MOST: usize = 16;
const DAY_MS: u64 = 24 * 3600 * 1000;
/// A browser not used for so long pairs again, as with upstream.
const LIFE_MS: u64 = 30 * DAY_MS;
/// The cookie outlives it, by as much as a browser keeps one: how long ago it was used is counted here.
const COOKIE_MS: u64 = 400 * DAY_MS;
/// `seen` is written to disk at most this often.
const SEEN_EVERY_MS: u64 = 60_000;
const DEVICES_MOST: usize = 20;
const NAME_LONGEST: usize = 60;
const PAIR_BODY: usize = 4 * 1024;
const TELL_BODY: usize = 2 * 1024 * 1024;
/// Keeps the way to the page open, and finds out when it is gone.
const PING_EVERY: Duration = Duration::from_secs(20);

const PAIR_PAGE: &str = include_str!("pair.html");

/// How a browser reaches this PC.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Way {
    /// A browser of this PC, over loopback. The devices of before the other ways are of this one.
    #[default]
    Pc,
    /// The local network, over plain HTTP: what goes over it can be read there.
    Wifi,
    /// The person's tailnet, over HTTPS (`tailscale serve`).
    Tailscale,
}

impl Way {
    /// `__Host-`: the browser takes it from this host over a secure connection only, for the whole of it. Over plain
    /// HTTP a browser takes no such cookie, so the Wi-Fi has a weaker one, under a name the other ways never read.
    fn cookie(self) -> &'static str {
        match self {
            Way::Pc | Way::Tailscale => "__Host-dp_device",
            Way::Wifi => "dp_wifi_device",
        }
    }

    fn secure(self) -> &'static str {
        match self {
            Way::Pc | Way::Tailscale => " Secure;",
            Way::Wifi => "",
        }
    }
}

/// What a paired browser may use. One paired now gets all of them, what is not served yet too: pairing is the person's yes
/// to a device that directs their agents and runs commands on this PC, and the pages that ask for it say so.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Right {
    /// The Chat view and the engine behind it.
    Chats,
    /// The whole app: its page, and its socket (`app_bridge`).
    App,
    /// Typing in terminals. Nothing serves it yet.
    Terminals,
    /// One of a later version's, which this one gives nothing for.
    #[serde(other)]
    Unknown,
}

impl Right {
    const FULL: [Right; 3] = [Right::Chats, Right::App, Right::Terminals];

    /// Those of a browser paired before rights were kept: what it was told it would get.
    fn of_before() -> Vec<Right> {
        vec![Right::Chats]
    }
}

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
    /// The way it was paired by, the only one its secret is good for: one read off the Wi-Fi opens nothing elsewhere.
    #[serde(default)]
    way: Way,
    /// The Wi-Fi door it was paired at. None for the other ways, and then for no Wi-Fi door.
    #[serde(default)]
    at: Option<Place>,
    #[serde(default = "Right::of_before")]
    rights: Vec<Right>,
    paired: u64,
    seen: u64,
}

/// A door on a local network: its address, and the network it was on. Another network can have the same address, and a
/// browser sends its cookie there: what was read off that one opens nothing on this one, nor the other way round.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct Place {
    origin: String,
    network: Option<String>,
}

/// A device as Settings lists it.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceInfo {
    pub id: String,
    pub name: String,
    pub way: Way,
    pub rights: Vec<Right>,
    pub paired: u64,
    pub seen: u64,
    pub connected: bool,
}

struct Code {
    text: String,
    until: Instant,
    /// The wrong codes so far, by who sent them. Never more than `CODE_TRIES_ALL` of them.
    wrong: HashMap<IpAddr, u8>,
}

/// What the remote pages say, handed to the app.
pub type Heard = Box<dyn Fn(u64, Value) + Send + Sync>;

/// The paired browsers and what the app tells their pages, whatever way they come by.
pub struct Remote {
    file: PathBuf,
    devices: Mutex<Vec<Device>>,
    /// The code that stands for each way: a link made for one opens no other.
    codes: Mutex<HashMap<Way, Code>>,
    /// The open connections of each device, to be cut when it is taken off, or its way closed.
    live: Mutex<HashMap<u64, (String, Way, TcpStream)>>,
    pages: Mutex<HashMap<u64, Sender<String>>>,
    /// The last message of each kind the app said: what a page that arrives is told first.
    said: Mutex<BTreeMap<String, String>>,
    next: AtomicU64,
    heard: Heard,
    /// Where the person's background picture is kept, for the pages that draw it; none, and none is served.
    backgrounds: Option<PathBuf>,
    /// The pages of the whole app.
    pub app: Arc<Pages>,
}

/// One way in while it is open: the one address it answers to.
pub struct Entrance {
    remote: Arc<Remote>,
    way: Way,
    /// `http://<name>:<port>`, as the browser writes it in Origin.
    origin: String,
    /// The Host it stands for.
    host: String,
    /// On the Wi-Fi alone.
    at: Option<Place>,
    /// The connections no paired browser is behind yet, by address.
    waiting: Arc<Mutex<HashMap<IpAddr, usize>>>,
    closed: AtomicBool,
}

/// One of an address's connections that are not a paired browser's yet: no more counted once this is dropped.
pub struct Waiting {
    all: Arc<Mutex<HashMap<IpAddr, usize>>>,
    from: IpAddr,
}

impl Drop for Waiting {
    fn drop(&mut self) {
        let mut all = lock(&self.all);
        if let Some(n) = all.get_mut(&self.from) {
            *n -= 1;
            if *n == 0 {
                all.remove(&self.from);
            }
        }
    }
}

/// What is left to do with a request once the door looked at it. The device it is of, when it was looked for and is a
/// paired one, is held until the connection's next request, so that the device's end is the connection's.
pub enum Admitted {
    /// Answered here, or refused.
    Done(Option<Live>),
    /// The client's bundle.
    File(Option<Live>),
    /// The engine's API, for a paired device: its connection is cut when the device is taken off.
    Api(Live),
}

/// A connection of a device's while it is served.
pub struct Live {
    remote: Arc<Remote>,
    id: u64,
    device: String,
    rights: Vec<Right>,
}

impl Live {
    /// Whether the device may use what the call is for: asked by whoever serves it.
    pub fn may(&self, right: Right) -> bool {
        self.rights.contains(&right)
    }

    /// The browser, by its name on the list.
    fn named(&self) -> Named {
        let name = lock(&self.remote.devices)
            .iter()
            .find(|d| d.id == self.device)
            .map(|d| d.name.clone())
            .unwrap_or_default();
        Named {
            id: self.device.clone(),
            name,
        }
    }

    /// As `may`, by the list as it stands now: for a connection that outlives the look it was let in by.
    /// It is a use of the device too: a page left open does not run out of its 30 days.
    fn may_now(&self, right: Right) -> bool {
        let now = now_ms();
        let mut devices = lock(&self.remote.devices);
        let Some(at) = devices
            .iter()
            .position(|d| d.id == self.device && d.rights.contains(&right) && fresh(d, now))
        else {
            return false;
        };
        self.remote.used(&mut devices, at, now);
        true
    }
}

impl Drop for Live {
    fn drop(&mut self) {
        lock(&self.remote.live).remove(&self.id);
    }
}

impl Remote {
    pub fn new(file: PathBuf, heard: Heard, app: Arc<Pages>) -> Self {
        let kept: Vec<Device> = std::fs::read(&file)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default();
        // Paired before names were kept apart.
        let mut devices: Vec<Device> = Vec::with_capacity(kept.len());
        for mut device in kept {
            device.name = name_apart(&device.name, &devices);
            devices.push(device);
        }
        Self {
            file,
            devices: Mutex::new(devices),
            codes: Mutex::default(),
            live: Mutex::default(),
            pages: Mutex::default(),
            said: Mutex::default(),
            next: AtomicU64::new(1),
            heard,
            backgrounds: None,
            app,
        }
    }

    /// Serves the background picture kept in `dir` to paired pages (`GET /dp/ground`).
    pub fn with_backgrounds(mut self, dir: Option<PathBuf>) -> Self {
        self.backgrounds = dir;
        self
    }

    /// The person's background picture, by the name the app said (`src/webAccess/ground.ts`). A new picture has a new
    /// name, so a browser keeps the one it has.
    fn ground(&self, conn: &mut Conn, head: &Head) -> io::Result<()> {
        let name = proxy::query_value(head.query(), "name").unwrap_or_default();
        match self
            .backgrounds
            .as_deref()
            .map(|dir| background::picture(dir, name))
        {
            Some(Ok((mime, bytes))) => proxy::respond(
                conn,
                "200 OK",
                &[
                    ("Content-Type", mime.into()),
                    (
                        "Cache-Control",
                        "private, max-age=31536000, immutable".into(),
                    ),
                    ("X-Content-Type-Options", "nosniff".into()),
                ],
                &bytes,
            ),
            _ => refuse(conn, "404 Not Found", "not found"),
        }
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
            .map(|d| info(d, live.values().any(|(id, ..)| *id == d.id)))
            .collect()
    }

    /// Takes a device off: its secret opens nothing any more, and what it has open is cut.
    pub fn forget(&self, id: &str) -> io::Result<()> {
        let left = {
            let mut devices = lock(&self.devices);
            devices.retain(|d| d.id != id);
            devices.clone()
        };
        self.cut(|device, _| device == id);
        write(&self.file, &left)
    }

    fn cut(&self, which: impl Fn(&str, Way) -> bool) {
        for (device, way, conn) in lock(&self.live).values() {
            if which(device, *way) {
                let _ = conn.shutdown(Shutdown::Both);
            }
        }
    }

    /// A new code for `way`, in place of the one before.
    fn new_code(&self, way: Way) -> String {
        // No I, L, O or U: read off a screen. 10 of them, 50 bits of a v4 UUID's random ones.
        const LETTERS: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";
        let (one, two) = (uuid::Uuid::new_v4(), uuid::Uuid::new_v4());
        let text: String = one.as_bytes()[..5]
            .iter()
            .chain(&two.as_bytes()[..5])
            .map(|b| LETTERS[usize::from(b & 31)] as char)
            .collect();
        lock(&self.codes).insert(
            way,
            Code {
                text: text.clone(),
                until: Instant::now() + CODE_LIFE,
                wrong: HashMap::new(),
            },
        );
        text
    }

    /// Whether `given` is the code that stands for `way`; spent when it is, and after too many that are not. `from`: who
    /// sent it, whose own tries are counted apart.
    fn take_code(&self, way: Way, given: &str, from: IpAddr) -> bool {
        let given: String = given
            .chars()
            .filter(char::is_ascii_alphanumeric)
            .map(|c| c.to_ascii_uppercase())
            .collect();
        let mut codes = lock(&self.codes);
        let Some(code) = codes.get_mut(&way) else {
            return false;
        };
        if Instant::now() >= code.until {
            codes.remove(&way);
            return false;
        }
        if code.wrong.get(&from).is_some_and(|n| *n >= CODE_TRIES) {
            return false;
        }
        if proxy::constant_eq(&given, &code.text) {
            codes.remove(&way);
            return true;
        }
        *code.wrong.entry(from).or_default() += 1;
        if code.wrong.values().map(|n| u32::from(*n)).sum::<u32>() >= CODE_TRIES_ALL {
            codes.remove(&way);
        }
        false
    }

    /// Pairs a device: its secret, given once.
    fn pair(&self, way: Way, at: Option<Place>, name: &str) -> io::Result<String> {
        let secret = format!(
            "{}{}",
            uuid::Uuid::new_v4().simple(),
            uuid::Uuid::new_v4().simple()
        );
        let now = now_ms();
        let mut devices = lock(&self.devices);
        let before: Vec<String> = devices.iter().map(|d| d.id.clone()).collect();
        devices.retain(|d| fresh(d, now));
        while devices.len() >= DEVICES_MOST {
            let oldest = (0..devices.len())
                .min_by_key(|i| devices[*i].seen)
                .unwrap_or(0);
            devices.remove(oldest);
        }
        let gone: Vec<String> = before
            .into_iter()
            .filter(|id| !devices.iter().any(|d| d.id == *id))
            .collect();
        let name = name_apart(name, &devices);
        devices.push(Device {
            id: uuid::Uuid::new_v4().simple().to_string(),
            name,
            hash: hash(&secret),
            way,
            at,
            rights: Right::FULL.to_vec(),
            paired: now,
            seen: now,
        });
        let kept = write(&self.file, &devices);
        drop(devices);
        // Off the list, they lose what they have open, as with Remove.
        self.cut(|device, _| gone.iter().any(|id| id == device));
        kept?;
        Ok(secret)
    }

    /// The device paired by `way`, at this very door `at` on the Wi-Fi, whose secret the request carries.
    fn device_of(&self, way: Way, at: Option<&Place>, head: &Head) -> Option<(String, Vec<Right>)> {
        let given = proxy::cookies(head, way.cookie()).next()?;
        let given = hash(given);
        let now = now_ms();
        let mut devices = lock(&self.devices);
        let at = devices
            .iter()
            .position(|d| d.way == way && proxy::constant_eq(&d.hash, &given) && fresh(d, now))
            .filter(|i| way != Way::Wifi || (at.is_some() && devices[*i].at.as_ref() == at))?;
        self.used(&mut devices, at, now);
        Some((devices[at].id.clone(), devices[at].rights.clone()))
    }

    /// Writes down that the device at `at` is used `now`.
    fn used(&self, devices: &mut [Device], at: usize, now: u64) {
        if now.saturating_sub(devices[at].seen) <= SEEN_EVERY_MS {
            return;
        }
        devices[at].seen = now;
        if let Err(err) = write(&self.file, devices) {
            log::warn!("web access: the devices were not saved: {err}");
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

    fn events(&self, conn: &mut Conn, live: &Live) -> io::Result<()> {
        let id = self.next.fetch_add(1, Ordering::SeqCst);
        let from_app = self.arrive(id);
        let served = conn
            .taken()
            .and_then(|mut conn| stream(&mut conn, &from_app, live));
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

impl Entrance {
    /// `network`: the local network it is on, for the Wi-Fi, when it is known.
    pub fn new(remote: Arc<Remote>, way: Way, origin: &str, network: Option<String>) -> Self {
        Self {
            remote,
            way,
            origin: origin.to_string(),
            host: origin
                .split_once("://")
                .map_or(origin, |(_, host)| host)
                .to_string(),
            at: (way == Way::Wifi).then(|| Place {
                origin: origin.to_string(),
                network,
            }),
            waiting: Arc::default(),
            closed: AtomicBool::new(false),
        }
    }

    pub fn origin(&self) -> &str {
        &self.origin
    }

    pub fn way(&self) -> Way {
        self.way
    }

    /// Counts a connection that arrives from `from`; `Err` when that address has too many no paired browser is behind.
    /// On the local network alone: the other ways' connections all come from this PC.
    pub fn arrives(&self, from: IpAddr) -> Result<Option<Waiting>, ()> {
        if self.way != Way::Wifi {
            return Ok(None);
        }
        let mut all = lock(&self.waiting);
        let n = all.entry(from).or_default();
        if *n >= WAITING_MOST {
            return Err(());
        }
        *n += 1;
        Ok(Some(Waiting {
            all: self.waiting.clone(),
            from,
        }))
    }

    /// A link that pairs the browser it is opened in: the pairing page, with a new code after its `#`, which no browser
    /// sends to a server.
    pub fn link(&self) -> String {
        format!("{}/pair#{}", self.origin, self.remote.new_code(self.way))
    }

    /// Closes the way: its code is dead and what came by it is cut. Those paired by it stay on the list.
    pub fn close(&self) {
        self.closed.store(true, Ordering::SeqCst);
        lock(&self.remote.codes).remove(&self.way);
        self.remote.cut(|_, way| way == self.way);
    }

    /// Who sent a code, for the count of its tries. Tailscale calls from this PC and names the device it calls for last;
    /// a program of this PC could write any name there, and is held by the count of all together.
    fn sender(&self, conn: &Conn, head: &Head) -> IpAddr {
        let named = (self.way == Way::Tailscale)
            .then(|| head.header("x-forwarded-for"))
            .flatten()
            .and_then(|all| all.rsplit(',').next()?.trim().parse().ok());
        named
            .or_else(|| conn.stream().peer_addr().ok().map(|a| a.ip()))
            .unwrap_or(IpAddr::V4(std::net::Ipv4Addr::UNSPECIFIED))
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
    pub fn admit(&self, conn: &mut Conn, head: &Head, rest: &[u8]) -> io::Result<Admitted> {
        // A kept connection outlives the way it came by for a moment.
        if self.closed.load(Ordering::SeqCst) {
            refuse(conn, "403 Forbidden", "closed")?;
            return Ok(Admitted::Done(None));
        }
        if !head
            .header("host")
            .is_some_and(|h| h.eq_ignore_ascii_case(&self.host))
        {
            refuse(conn, "421 Misdirected Request", "wrong host")?;
            return Ok(Admitted::Done(None));
        }
        let path = head.path();
        let device = self.remote.device_of(self.way, self.at.as_ref(), head);
        if device.is_some() {
            conn.paired();
        }
        if path == "/pair" {
            self.pairing(conn, head, rest, device.is_some())?;
            return Ok(Admitted::Done(None));
        }
        let own = path.starts_with("/dp/");
        if !own && !proxy::is_api(path) {
            // The bundle's files are the same for anyone and hold no secret, its page by its file's name included: a
            // browser that is not paired is sent to pair from the page's own addresses, and gets nothing of the engine.
            let page = proxy::is_app(path) || !path.rsplit('/').next().unwrap_or("").contains('.');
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
                return Ok(Admitted::Done(None));
            }
            let live = match device {
                Some((device, rights)) => Some(self.track(&device, rights, conn)?),
                None => None,
            };
            return Ok(Admitted::File(live));
        }
        let Some((device, rights)) = device else {
            refuse(conn, "401 Unauthorized", "not paired")?;
            return Ok(Admitted::Done(None));
        };
        if !self.own_call(head) {
            refuse(conn, "403 Forbidden", "not allowed")?;
            return Ok(Admitted::Done(None));
        }
        let live = self.track(&device, rights, conn)?;
        // Taken off, or this way closed, between the two looks: its connection was not there to be cut.
        if self.closed.load(Ordering::SeqCst)
            || self
                .remote
                .device_of(self.way, self.at.as_ref(), head)
                .is_none()
        {
            refuse(conn, "401 Unauthorized", "not paired")?;
            return Ok(Admitted::Done(None));
        }
        if !own {
            return Ok(Admitted::Api(live));
        }
        // Asked by each page of ours, to know whether it is still let in and to what.
        if (head.method.as_str(), path) == ("GET", "/dp/me") {
            proxy::respond(
                conn,
                "200 OK",
                &[
                    ("Content-Type", "application/json".into()),
                    ("Cache-Control", "no-store".into()),
                ],
                json!({ "rights": live.rights }).to_string().as_bytes(),
            )?;
            return Ok(Admitted::Done(Some(live)));
        }
        if path == "/dp/app" {
            self.app_socket(conn, head, rest, &live)?;
            return Ok(Admitted::Done(Some(live)));
        }
        // The door's other calls are the chats' (`t3/remote.ts`).
        if !live.may(Right::Chats) {
            refuse(conn, "403 Forbidden", "not allowed")?;
            return Ok(Admitted::Done(None));
        }
        match (head.method.as_str(), path) {
            ("GET", "/dp/ground") => self.remote.ground(conn, head)?,
            ("GET", "/dp/events") => self.remote.events(conn, &live)?,
            ("POST", "/dp/tell") => {
                let page = proxy::query_value(head.query(), "page").and_then(|p| p.parse().ok());
                let said = body(conn, head, rest, TELL_BODY)?
                    .and_then(|b| serde_json::from_slice(&b).ok());
                match (page, said) {
                    (Some(page), Some(said)) if lock(&self.remote.pages).contains_key(&page) => {
                        (self.remote.heard)(page, said);
                        proxy::respond(conn, "204 No Content", &[], b"")?;
                    }
                    _ => refuse(conn, "400 Bad Request", "bad request")?,
                }
            }
            _ => refuse(conn, "404 Not Found", "not found")?,
        }
        Ok(Admitted::Done(Some(live)))
    }

    /// The whole app's socket, until it ends.
    fn app_socket(&self, conn: &mut Conn, head: &Head, rest: &[u8], live: &Live) -> io::Result<()> {
        if !live.may(Right::App) {
            return refuse(conn, "403 Forbidden", "not allowed");
        }
        let key = head
            .header("sec-websocket-key")
            .filter(|_| head.method == "GET" && head.upgrade())
            .filter(|_| head.header("sec-websocket-version") == Some("13"))
            .filter(|_| proxy::body_length(head) == Some(0));
        let Some(key) = key else {
            return refuse(conn, "400 Bad Request", "not a WebSocket");
        };
        let stream = conn.taken()?;
        self.remote
            .app
            .serve(stream, &live.named(), key, rest, &live.rights, &|right| {
                live.may_now(right)
            })
    }

    fn track(&self, device: &str, rights: Vec<Right>, conn: &Conn) -> io::Result<Live> {
        let id = self.remote.next.fetch_add(1, Ordering::SeqCst);
        lock(&self.remote.live).insert(
            id,
            (device.to_string(), self.way, conn.stream().try_clone()?),
        );
        Ok(Live {
            remote: self.remote.clone(),
            id,
            device: device.to_string(),
            rights,
        })
    }

    fn pairing(&self, conn: &mut Conn, head: &Head, rest: &[u8], paired: bool) -> io::Result<()> {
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
                if !self
                    .remote
                    .take_code(self.way, &asked.code, self.sender(conn, head))
                {
                    log::info!("web access: a wrong or spent code was refused");
                    return refuse(conn, "403 Forbidden", "code");
                }
                let secret = self.remote.pair(self.way, self.at.clone(), &asked.name)?;
                log::info!("web access: a device was paired");
                (self.remote.heard)(0, json!({ "paired": true }));
                // Lax: opened from a link or the home screen it is sent; the API takes this origin's calls alone.
                let cookie = format!(
                    "{}={secret}; Path=/; HttpOnly;{} SameSite=Lax; Max-Age={}",
                    self.way.cookie(),
                    self.way.secure(),
                    COOKIE_MS / 1000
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
}

/// `name` as the list shows it, and no other's on it: what the PC says a browser did is said by its name alone. Without
/// the characters no screen draws, by which two would only look the same.
fn name_apart(name: &str, others: &[Device]) -> String {
    let unseen = |c: char| {
        c.is_control()
            || matches!(c, '\u{ad}' | '\u{34f}' | '\u{61c}' | '\u{180e}' | '\u{200b}'..='\u{200f}'
                | '\u{2028}'..='\u{202e}' | '\u{2060}'..='\u{206f}' | '\u{feff}' | '\u{e0000}'..='\u{e007f}')
    };
    let seen: String = name.chars().filter(|c| !unseen(*c)).collect();
    let words = seen.split_whitespace().collect::<Vec<_>>().join(" ");
    let cut = |most: usize| {
        words
            .chars()
            .take(most)
            .collect::<String>()
            .trim_end()
            .to_string()
    };
    let mut own = cut(NAME_LONGEST);
    if own.is_empty() {
        own = "Browser".into();
    }
    let first = own.clone();
    let mut count = 1;
    while others
        .iter()
        .any(|d| d.name.to_lowercase() == own.to_lowercase())
    {
        count += 1;
        let end = format!(" {count}");
        let start: String = first.chars().take(NAME_LONGEST - end.len()).collect();
        own = format!("{}{end}", start.trim_end());
    }
    own
}

fn fresh(device: &Device, now: u64) -> bool {
    now.saturating_sub(device.seen) < LIFE_MS
}

fn info(device: &Device, connected: bool) -> DeviceInfo {
    DeviceInfo {
        id: device.id.clone(),
        name: device.name.clone(),
        way: device.way,
        rights: device.rights.clone(),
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

fn refuse(to: &mut Conn, status: &str, words: &str) -> io::Result<()> {
    proxy::refuse(to, status, words)
}

/// A JSON body of at most `most` bytes; none for a longer one, one of no stated length, or another type (a form of
/// another site's can send no JSON without asking first).
fn body(conn: &mut Conn, head: &Head, rest: &[u8], most: usize) -> io::Result<Option<Vec<u8>>> {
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
    conn.read_whole(&mut body[have..])?;
    Ok(Some(body))
}

fn stream(conn: &mut TcpStream, from_app: &Receiver<String>, live: &Live) -> io::Result<()> {
    conn.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-store\r\nX-Accel-Buffering: no\r\nConnection: close\r\n\r\n")?;
    loop {
        match from_app.recv_timeout(PING_EVERY) {
            Ok(text) => conn.write_all(format!("data: {text}\n\n").as_bytes())?,
            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {
                if !live.may_now(Right::Chats) {
                    return Ok(());
                }
                conn.write_all(b": here\n\n")?;
            }
            Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => return Ok(()),
        }
    }
}

#[cfg(test)]
#[path = "remote_tests.rs"]
mod tests;
