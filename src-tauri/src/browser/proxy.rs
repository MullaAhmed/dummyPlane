//! The guard proxy of the built-in browser.
//!
//! The browser's profile runs with `--proxy-server=127.0.0.1:<port>`, so every request of every page reaches this
//! proxy. Public destinations go straight through (CONNECT tunnels as they are, so HTTP/2 keeps its speed; plain HTTP
//! is forwarded with `Connection: close`). A destination that is on this PC or on a private network is let through
//! only when the page asking is itself local, and the app's own ports are never reachable. The name of a destination
//! is resolved HERE and the address that was checked is the one connected to. Each name keeps the verdict of its
//! first answer for the proxy's life (`Shared::names`): a name that was public stays public, and a later answer that
//! points it at this PC or a private network has no address it may use. A page's own Origin or Referer is judged by
//! that kept verdict, never by a new lookup.
//!
//! Only the browser's own processes may use it: the process owning each accepted connection is looked up in the TCP
//! table and must be one of `browser_pids` or have one of them as an ancestor.
//!
//! No log of addresses or URLs is kept: counters only (`counters()`), and `log::debug!` of a decision kind without
//! the address.
//!
//! Plain `std::net` and threads: one thread per connection (two for a tunnel), no async runtime.

use std::collections::{HashMap, HashSet, VecDeque};
use std::io::{self, Read, Write};
use std::net::{
    IpAddr, Ipv4Addr, Ipv6Addr, Shutdown, SocketAddr, TcpListener, TcpStream, ToSocketAddrs,
};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

/// What the proxy is told by its host. Each set is kept up to date by the host while the proxy runs.
#[derive(Clone)]
pub struct ProxyConfig {
    /// The app's own ports (hooks server, chat-client proxy, engine): refused, always.
    pub app_ports: Arc<RwLock<HashSet<u16>>>,
    /// `(host, port)` of the top-level pages of the profile's views that are served over TLS from a local address:
    /// TLS to a local address cannot be read, so only these pass.
    pub tls_local_allowed: Arc<RwLock<HashSet<(String, u16)>>>,
    /// The browser's own process and its children (a connection of a descendant of one of these is the browser's too).
    pub browser_pids: Arc<RwLock<HashSet<u32>>>,
    /// The loads the host started itself, each marked with who started it (`Starts`).
    pub starts: Arc<Mutex<Starts>>,
}

/// Who started a top-level load the browser sends with no page behind it (`Sec-Fetch-Site: none`): the person, by an
/// address they typed or a click of theirs, or an agent's call the guard judged.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Starter {
    Person,
    Agent,
}

/// The loads the host started itself. The host marks each one before its request leaves (`NavigationStarting`): its
/// exact address, the tab and the navigation it belongs to, and, for a hop of a redirect, the address its chain began
/// at. The mark ends with the navigation (or the tab). The proxy takes nothing else for a load the person or an agent
/// started, whatever the request's headers look like: a load the host did not mark (a pop-up's, a page's) is judged as
/// its page's, by its Origin or Referer. When marks of several tabs name the same address at once, the strictest one
/// counts (an agent's over a hop over the person's own address): a mark is never lent to another tab's load.
///
/// A mark is read only where the browser itself says that no page asked (`Sec-Fetch-Site: none`), which it does for this
/// PC's own addresses and https alone. For an address of the home network (an IP, a name of the network) the person's
/// load carries a token instead (`LoadToken`).
#[derive(Default)]
pub struct Starts {
    marks: Vec<StartMark>,
    tokens: Vec<LoadToken>,
    /// The local addresses whose document the guard let through, the newest last.
    passed: VecDeque<String>,
    /// The local addresses whose document it refused, and let through at no time since.
    refused: VecDeque<String>,
}

/// The header a token goes in. The proxy takes it off every request; its name says nothing of the app.
pub const LOAD_HEADER: &str = "X-Load-Ref";

/// What the header says on a load that leaves a refusal of the guard's in a tab an agent works in: no token, and never the
/// person's.
pub const AGENTS_LOAD: &str = "agent";

/// The person's own load, vouched for by the host: random, set as a header on that one request of the top document (at its
/// `NavigationStarting`, which no page reaches), good once, for its exact address, for a few seconds. No page can read,
/// guess or ask for one. An agent's load gets none.
struct LoadToken {
    token: String,
    key: String,
    tab: String,
    navigation: u64,
    /// For a hop of a redirect: every address before it.
    chain: Vec<String>,
    at: Instant,
}

/// How long a token is good for its request.
const TOKEN_TTL: Duration = Duration::from_secs(10);
/// The most addresses `Starts::passed` keeps.
const MOST_PASSED: usize = 1024;

struct StartMark {
    key: String,
    starter: Starter,
    tab: String,
    navigation: u64,
    /// For a hop of a redirect: the address the navigation began at.
    chain: Option<String>,
    at: Instant,
}

/// What the marks of an address say, the strictest first: an agent's load (the addresses its chains began at, if it is
/// a hop), a hop of the person's load (the addresses its chains began at), or the person's own address.
#[derive(Clone, Debug, PartialEq, Eq)]
enum Start {
    Agent(Vec<String>),
    PersonHop(Vec<String>),
    Person,
}

/// The most loads marked at once, and how long a mark lasts when its navigation never ends.
const MOST_STARTS: usize = 256;
const START_TTL: Duration = Duration::from_secs(60);

impl Starts {
    /// Marks the load of `url` in tab `tab` as started by `starter`, for its navigation `navigation`; `chain`, for a
    /// hop of a redirect, is the address that navigation began at. Only plain http is marked: TLS to this PC is the
    /// profile's own pages only (`tls_local_allowed`).
    pub fn mark(
        &mut self,
        url: &str,
        starter: Starter,
        tab: &str,
        navigation: u64,
        chain: Option<&str>,
    ) {
        let Some(key) = start_key(url) else { return };
        self.marks.retain(|m| {
            m.at.elapsed() < START_TTL
                && !(m.key == key && m.tab == tab && m.navigation == navigation)
        });
        if self.marks.len() >= MOST_STARTS {
            self.marks.remove(0);
        }
        self.marks.push(StartMark {
            key,
            starter,
            tab: tab.to_string(),
            navigation,
            chain: chain.map(String::from),
            at: Instant::now(),
        });
    }

    /// A token for the person's load of `url`, the hop after `chain` when it is one. The navigation's earlier one ends.
    pub fn issue(
        &mut self,
        url: &str,
        tab: &str,
        navigation: u64,
        chain: Vec<String>,
    ) -> Option<String> {
        let key = start_key(url)?;
        self.tokens.retain(|t| {
            t.at.elapsed() < TOKEN_TTL && !(t.tab == tab && t.navigation == navigation)
        });
        if self.tokens.len() >= MOST_STARTS {
            self.tokens.remove(0);
        }
        let token = uuid::Uuid::new_v4().simple().to_string();
        self.tokens.push(LoadToken {
            token: token.clone(),
            key,
            tab: tab.to_string(),
            navigation,
            chain,
            at: Instant::now(),
        });
        Some(token)
    }

    /// Spends a token: the addresses before its load, when it is good for this very request.
    fn take(&mut self, token: &str, url: &str, method: &str) -> Option<Vec<String>> {
        let at = self.tokens.iter().position(|t| t.token == token)?;
        let held = self.tokens.remove(at);
        (held.at.elapsed() < TOKEN_TTL
            && method == "GET"
            && start_key(url).as_deref() == Some(held.key.as_str()))
        .then_some(held.chain)
    }

    /// The guard let a document of this local address through.
    fn pass(&mut self, url: &str) {
        let Some(key) = start_key(url) else { return };
        self.refused.retain(|k| *k != key);
        self.passed.retain(|k| *k != key);
        if self.passed.len() >= MOST_PASSED {
            self.passed.pop_front();
        }
        self.passed.push_back(key);
    }

    /// The guard refused a document of this local address.
    fn refuse(&mut self, url: &str) {
        let Some(key) = start_key(url) else { return };
        self.refused.retain(|k| *k != key);
        if self.refused.len() >= MOST_PASSED {
            self.refused.pop_front();
        }
        self.refused.push_back(key);
    }

    /// Whether what stands at this address is the guard's refusal, as far as it knows.
    pub fn refused_last(&self, url: &str) -> bool {
        start_key(url).is_some_and(|key| self.refused.contains(&key))
    }

    /// Whether the guard ever let a document of this address through. A reload, a step back and a page opened again are the
    /// person's only then: a page can send its tab to an address, be refused there, and wait for the person's Reload.
    pub fn passed(&self, url: &str) -> bool {
        start_key(url).is_some_and(|key| self.passed.contains(&key))
    }

    /// A tab's navigation is over (committed, failed or replaced): its marks go. (Navigation ids are a tab's own.)
    pub fn end(&mut self, tab: &str, navigation: u64) {
        self.tokens
            .retain(|t| !(t.tab == tab && t.navigation == navigation));
        self.marks
            .retain(|m| !(m.tab == tab && m.navigation == navigation));
    }

    /// The tab closed: all its marks go.
    pub fn end_tab(&mut self, tab: &str) {
        self.tokens.retain(|t| t.tab != tab);
        self.marks.retain(|m| m.tab != tab);
    }

    /// What the live marks of exactly this address say, the strictest of them.
    fn start(&self, url: &str) -> Option<Start> {
        let key = start_key(url)?;
        let live: Vec<&StartMark> = self
            .marks
            .iter()
            .filter(|m| m.key == key && m.at.elapsed() < START_TTL)
            .collect();
        if live.is_empty() {
            return None;
        }
        let chains = |of: &dyn Fn(&StartMark) -> bool| -> Vec<String> {
            live.iter()
                .filter(|m| of(m))
                .filter_map(|m| m.chain.clone())
                .collect()
        };
        if live.iter().any(|m| m.starter == Starter::Agent) {
            return Some(Start::Agent(chains(&|m| m.starter == Starter::Agent)));
        }
        if live.iter().any(|m| m.chain.is_some()) {
            return Some(Start::PersonHop(chains(&|_| true)));
        }
        Some(Start::Person)
    }
}

/// An address as a mark knows it: http only, without its fragment and its user name, written as the URL standard writes it
/// (so the address the host sent and the request line the browser sends compare equal).
pub fn start_key(url: &str) -> Option<String> {
    let mut parsed = reqwest::Url::parse(url.trim()).ok()?;
    if parsed.scheme() != "http" {
        return None;
    }
    parsed.set_fragment(None);
    let _ = parsed.set_username("");
    let _ = parsed.set_password(None);
    Some(parsed.to_string())
}

/// Counts only, never addresses.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct ProxyCounters {
    /// Requests and tunnels the guard let through.
    pub allowed: u64,
    /// Requests, tunnels and connections it refused.
    pub refused: u64,
    /// Tunnels open now.
    pub tunnels_open: u64,
    /// Failures: accept, resolve and connect.
    pub failures: u64,
}

static ALLOWED: AtomicU64 = AtomicU64::new(0);
static REFUSED: AtomicU64 = AtomicU64::new(0);
static TUNNELS: AtomicU64 = AtomicU64::new(0);
static FAILURES: AtomicU64 = AtomicU64::new(0);

pub fn counters() -> ProxyCounters {
    ProxyCounters {
        allowed: ALLOWED.load(Ordering::Relaxed),
        refused: REFUSED.load(Ordering::Relaxed),
        tunnels_open: TUNNELS.load(Ordering::Relaxed),
        failures: FAILURES.load(Ordering::Relaxed),
    }
}

fn allow(kind: &'static str) {
    ALLOWED.fetch_add(1, Ordering::Relaxed);
    log::debug!("browser guard: allowed ({kind})");
}

fn refuse(kind: &'static str) {
    REFUSED.fetch_add(1, Ordering::Relaxed);
    log::debug!("browser guard: refused ({kind})");
}

fn fail(kind: &'static str) {
    FAILURES.fetch_add(1, Ordering::Relaxed);
    log::debug!("browser guard: failed ({kind})");
}

/// What the PC's own proxy setting means for public traffic.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum UpstreamStatus {
    /// No proxy: public traffic goes direct.
    Direct,
    /// A manual proxy server is set: public traffic is chained through it.
    Chained,
    /// Only a PAC url or auto-detect is set: the proxy cannot follow it, public traffic goes direct (the UI says so).
    Unsupported,
}

/// How the PC reaches the internet (the IE / WinHTTP setting), read at most every 30 seconds.
#[cfg(test)]
pub fn upstream_status() -> UpstreamStatus {
    system_upstream().status
}

const MAX_HEAD: usize = 64 * 1024;
const HEAD_TIMEOUT: Duration = Duration::from_secs(30);
const FIRST_BYTES_TIMEOUT: Duration = Duration::from_secs(10);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
const TICK: Duration = Duration::from_secs(1);
const PID_YES_TTL: Duration = Duration::from_secs(5);
const PID_NO_TTL: Duration = Duration::from_secs(1);
/// The most names whose first verdict is kept, for the app's whole run: past it a new name is not kept (`Names`).
const MOST_NAMES: usize = 65_536;
/// The most names kept under one registrable domain (its last two labels). Past it a new name of that domain is not kept:
/// it is used only when all its addresses are public, and refused when it answers on this PC. A page that makes names
/// without end fills the share of the domains it has; nothing it does takes a name out of the table.
const MOST_NAMES_PER_DOMAIN: usize = 1_024;
const UPSTREAM_TTL: Duration = Duration::from_secs(30);
const REFUSED_TEXT: &str = "Refused by dummyPlane's browser guard";

#[cfg(any(test, feature = "browser-check"))]
type TestResolver = Arc<dyn Fn(&str) -> Option<(IpAddr, bool)> + Send + Sync>;

#[derive(Default)]
struct Options {
    /// Test only: maps a name to `(address, is it local)` in place of DNS.
    #[cfg(any(test, feature = "browser-check"))]
    resolver: Option<TestResolver>,
    /// The browser check: a name the resolver does not answer is refused (no lookup), and nothing is chained through
    /// the PC's own proxy, so that nothing of the check leaves the PC.
    #[cfg(any(test, feature = "browser-check"))]
    resolver_only: bool,
}

struct Shared {
    config: ProxyConfig,
    port: u16,
    stop: AtomicBool,
    up: AtomicBool,
    /// The supervisor still runs (false once it ended, a panic included): nothing listens again by itself then.
    alive: AtomicBool,
    /// Test only: makes the accept loop fail once, as if its listener had been dropped.
    #[cfg(test)]
    fail_listener: AtomicBool,
    /// A process's answer, by its id and its start time (an id used again by another process is another key).
    pids: Mutex<HashMap<(u32, u64), (bool, Instant)>>,
    /// Each name's verdict at its first answer: local (every address on this PC or a private network) or public.
    names: Mutex<Names>,
    #[cfg(any(test, feature = "browser-check"))]
    resolver: Option<TestResolver>,
    #[cfg(any(test, feature = "browser-check"))]
    resolver_only: bool,
    #[cfg(test)]
    upstream_fixed: Mutex<Option<Arc<Upstream>>>,
    /// Test only: names whose lookup fails (no such name, a time-out), with no DNS asked.
    #[cfg(test)]
    lookup_fails: Mutex<HashSet<String>>,
}

impl Shared {
    fn stopped(&self) -> bool {
        self.stop.load(Ordering::Relaxed)
    }

    fn upstream(&self) -> Arc<Upstream> {
        // The browser check sends nothing through the PC's own proxy.
        #[cfg(any(test, feature = "browser-check"))]
        if self.resolver_only {
            return Arc::default();
        }
        #[cfg(test)]
        {
            // A developer's own proxy must not change what the tests see.
            return self
                .upstream_fixed
                .lock()
                .unwrap()
                .clone()
                .unwrap_or_default();
        }
        #[cfg(not(test))]
        system_upstream()
    }

    /// Where a name really goes: every address of its answer is judged, and only those of the name's kept verdict
    /// are connected to. A name with no address of that kind is refused (`ErrorKind::PermissionDenied`).
    fn resolve(&self, host: &str, port: u16) -> io::Result<Dest> {
        let host = normalize_host(host);
        if let Some(dest) = literal(&host, port) {
            return dest;
        }
        #[cfg(test)]
        if self.lookup_fails.lock().unwrap().contains(&host) {
            return Err(io::Error::new(
                io::ErrorKind::NotFound,
                "no such name (test)",
            ));
        }
        #[cfg(any(test, feature = "browser-check"))]
        if let Some(r) = &self.resolver {
            if let Some((ip, local)) = r(&host) {
                return self.kept(&host, port, &[(ip, local)]);
            }
            // The check asks no name server: a name it does not answer is refused as the guard's.
            if self.resolver_only {
                return Err(io::Error::new(
                    io::ErrorKind::PermissionDenied,
                    "the browser check resolves no outside name",
                ));
            }
        }
        let all: Vec<(IpAddr, bool)> = (host.as_str(), port)
            .to_socket_addrs()?
            .map(|a| (a.ip(), is_local_ip(a.ip())))
            .collect();
        self.kept(&host, port, &all)
    }

    /// The addresses of an answer that agree with the name's kept verdict (its first answer's, kept from now on).
    fn kept(&self, host: &str, port: u16, all: &[(IpAddr, bool)]) -> io::Result<Dest> {
        if all.is_empty() {
            return Err(io::Error::new(io::ErrorKind::NotFound, "no address"));
        }
        let first = first_verdict(all);
        let local = match self.names.lock().unwrap().decide(host, first) {
            Kept::Verdict(local) => local,
            // Nothing kept for it: a local answer could not be told from a rebound one.
            Kept::Unkept if first => {
                return Err(io::Error::new(
                    io::ErrorKind::PermissionDenied,
                    UNKEPT_LOCAL,
                ));
            }
            Kept::Unkept => false,
        };
        let addrs: Vec<SocketAddr> = all
            .iter()
            .filter(|(_, l)| *l == local)
            .map(|(ip, _)| SocketAddr::new(*ip, port))
            .collect();
        if addrs.is_empty() {
            return Err(io::ErrorKind::PermissionDenied.into());
        }
        Ok(Dest { addrs, local })
    }

    /// THE ONE DOOR: where a request may go, for every request and tunnel the proxy forwards. Nothing leaves the proxy
    /// for a name without passing here, so every name a request reaches has had its one verdict decided (`Names`):
    /// - a name this PC resolves: its kept verdict (`resolve`), the addresses of that verdict only;
    /// - a name this PC cannot resolve, while the PC's own proxy is chained (`chained`): it goes there as public, and
    ///   is kept public now (H10-1), so that no later lookup can be its first and local; unkept, it stays unkept. A name
    ///   kept local that has no answer now is not sent to the PC's proxy;
    /// - an address written as an IP or `localhost` (`literal`): judged as written, never in the table.
    ///
    /// The other ways out were read (round 10) and all come here: a WebSocket is a CONNECT tunnel (the plain-http
    /// `Upgrade` header is never passed on); each plain-http request is a connection of its own (`Connection: close`),
    /// so a retry or a reused browser connection is judged again; a tunnel stays on the address checked when it
    /// opened. Known limit: with the PC's proxy chained, the guard's verdict binds its own lookup only; that proxy
    /// resolves the name again, and what it reaches behind it is its own policy.
    fn destination(&self, host: &str, port: u16, chained: bool) -> io::Result<Dest> {
        match self.resolve(host, port) {
            Ok(dest) => Ok(dest),
            Err(error) if rebound(&error) => Err(error),
            Err(error) if chained => {
                let kept = self
                    .names
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .decide(&normalize_host(host), false);
                match kept {
                    Kept::Verdict(true) => Err(error),
                    Kept::Verdict(false) | Kept::Unkept => Ok(Dest {
                        addrs: Vec::new(),
                        local: false,
                    }),
                }
            }
            Err(error) => Err(error),
        }
    }

    /// Whether a page's host is local, from what is already known of it: an address or `localhost` as written, or the
    /// verdict its name got when its page was loaded. A name never looked up is public. No lookup is made here.
    fn known_local(&self, host: &str) -> bool {
        let host = normalize_host(host);
        match literal(&host, 80) {
            Some(dest) => dest.map(|d| d.local).unwrap_or(false),
            None => self.names.lock().unwrap().verdict(&host) == Some(true),
        }
    }

    fn app_port(&self, port: u16) -> bool {
        self.config
            .app_ports
            .read()
            .map(|p| p.contains(&port))
            .unwrap_or(true)
    }

    fn tls_allowed(&self, host: &str, port: u16) -> bool {
        let key = (normalize_host(host), port);
        self.config
            .tls_local_allowed
            .read()
            .map(|s| s.contains(&key))
            .unwrap_or(false)
    }

    fn pid_allowed(&self, pid: u32) -> bool {
        // A process that is gone, or whose start cannot be read, is never taken for another one.
        let Some(started) = process_start(pid) else {
            return false;
        };
        let key = (pid, started);
        if let Some((yes, at)) = self.pids.lock().unwrap().get(&key).copied()
            && at.elapsed() < if yes { PID_YES_TTL } else { PID_NO_TTL }
        {
            return yes;
        }
        let set = self
            .config
            .browser_pids
            .read()
            .map(|s| s.clone())
            .unwrap_or_default();
        let yes = if set.contains(&pid) {
            true
        } else if set.is_empty() {
            false
        } else {
            let parents = parent_map();
            reaches(pid, &set, &|p| parents.get(&p).copied())
        };
        let mut pids = self.pids.lock().unwrap();
        pids.retain(|_, (_, at)| at.elapsed() < PID_YES_TTL);
        pids.insert(key, (yes, Instant::now()));
        yes
    }
}

/// Whether the guard proxy listens, for a thread that watches it (`host::watch_proxy`).
#[derive(Clone)]
pub struct ProxyHealth(Arc<Shared>);

impl ProxyHealth {
    pub fn is_up(&self) -> bool {
        self.0.up.load(Ordering::Relaxed) && self.0.alive.load(Ordering::Relaxed)
    }

    /// Whether a page's host is known to be local, and to be public: as written, or by its first lookup. None is made here.
    pub fn known_local(&self, url: &str) -> bool {
        url_host(url).is_some_and(|host| self.0.known_local(&host))
    }

    pub fn known_public(&self, url: &str) -> bool {
        url_host(url).is_some_and(|host| match literal(&host, 80) {
            Some(dest) => dest.is_ok_and(|d| !d.local),
            None => self.0.names.lock().unwrap().verdict(&host) == Some(false),
        })
    }

    /// Stopped for good (its handle dropped): nothing to watch any more.
    pub fn stopped(&self) -> bool {
        self.0.stopped()
    }

    /// Where an address a page chose goes, by the proxy's own resolver and the name's kept verdict (a lookup: call it
    /// off the UI thread). `Some(true)`: this PC or a private network, a name that moved there included; `Some(false)`:
    /// public; `None`: no answer. The verdict is kept, so the load that follows is judged on the same one.
    pub fn local_verdict(&self, host: &str, port: u16) -> Option<bool> {
        match self.0.resolve(host, port) {
            Ok(dest) => Some(dest.local),
            Err(error) if rebound(&error) => Some(true),
            Err(_) => None,
        }
    }

    /// Test only: the listener fails once, as if it had been taken away; the supervisor listens again.
    #[cfg(test)]
    pub(crate) fn break_listener(&self) {
        self.0.fail_listener.store(true, Ordering::Relaxed);
        let _ = TcpStream::connect_timeout(
            &SocketAddr::from((Ipv4Addr::LOCALHOST, self.0.port)),
            Duration::from_millis(500),
        );
    }
}

/// The running guard proxy. Dropping it stops it.
pub struct ProxyHandle {
    pub port: u16,
    shared: Arc<Shared>,
    supervisor: Option<JoinHandle<()>>,
}

impl ProxyHandle {
    /// Whether the proxy is listening. While it is not, nothing is forwarded (it fails closed) and the supervisor
    /// keeps trying to listen again on the same port.
    #[cfg(test)]
    pub fn is_up(&self) -> bool {
        self.health().is_up()
    }

    /// What another thread watches: whether the proxy listens.
    pub fn health(&self) -> ProxyHealth {
        ProxyHealth(Arc::clone(&self.shared))
    }

    pub fn upstream_status(&self) -> UpstreamStatus {
        self.shared.upstream().status
    }

    fn stop(&mut self) {
        self.shared.stop.store(true, Ordering::Relaxed);
        // Wakes the accept call.
        let _ = TcpStream::connect_timeout(
            &SocketAddr::from((Ipv4Addr::LOCALHOST, self.port)),
            Duration::from_millis(500),
        );
        if let Some(s) = self.supervisor.take() {
            let _ = s.join();
        }
        self.shared.up.store(false, Ordering::Relaxed);
    }
}

impl Drop for ProxyHandle {
    fn drop(&mut self) {
        self.stop();
    }
}

/// Starts the proxy on 127.0.0.1 with a port the system chooses.
pub fn start(config: ProxyConfig) -> io::Result<ProxyHandle> {
    #[cfg(feature = "browser-check")]
    if let Some(resolver) = CHECK_RESOLVER.get() {
        return start_with(
            config,
            Options {
                resolver: Some(resolver.clone()),
                resolver_only: true,
            },
        );
    }
    start_with(config, Options::default())
}

/// The browser check's own names (`browser-check` feature, never in a release): a name it maps goes where it says, local
/// or public, in place of DNS. Set before the first view opens.
#[cfg(feature = "browser-check")]
pub static CHECK_RESOLVER: std::sync::OnceLock<TestResolver> = std::sync::OnceLock::new();

#[cfg(test)]
fn start_with_resolver(config: ProxyConfig, resolver: TestResolver) -> io::Result<ProxyHandle> {
    start_with(
        config,
        Options {
            resolver: Some(resolver),
            resolver_only: false,
        },
    )
}

/// The browser check's start (test only): its resolver alone answers names, and nothing is chained.
#[cfg(test)]
fn start_resolver_only(config: ProxyConfig, resolver: TestResolver) -> io::Result<ProxyHandle> {
    start_with(
        config,
        Options {
            resolver: Some(resolver),
            resolver_only: true,
        },
    )
}

#[cfg_attr(not(test), allow(unused_variables))]
fn start_with(config: ProxyConfig, options: Options) -> io::Result<ProxyHandle> {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?;
    let port = listener.local_addr()?.port();
    let shared = Arc::new(Shared {
        config,
        port,
        stop: AtomicBool::new(false),
        up: AtomicBool::new(true),
        alive: AtomicBool::new(true),
        #[cfg(test)]
        fail_listener: AtomicBool::new(false),
        pids: Mutex::new(HashMap::new()),
        names: Mutex::new(Names::new(MOST_NAMES, MOST_NAMES_PER_DOMAIN)),
        #[cfg(any(test, feature = "browser-check"))]
        resolver: options.resolver,
        #[cfg(any(test, feature = "browser-check"))]
        resolver_only: options.resolver_only,
        #[cfg(test)]
        upstream_fixed: Mutex::new(None),
        #[cfg(test)]
        lookup_fails: Mutex::new(HashSet::new()),
    });
    let sh = shared.clone();
    let supervisor = thread::Builder::new()
        .name("browser-guard".into())
        .spawn(move || supervise(listener, sh))?;
    Ok(ProxyHandle {
        port,
        shared,
        supervisor: Some(supervisor),
    })
}

/// Owns the listener: when accepting fails it listens again on the same port, and until it does, nothing is forwarded.
fn supervise(first: TcpListener, shared: Arc<Shared>) {
    /// Says the supervisor ended, however it ends.
    struct Ended<'a>(&'a Shared);
    impl Drop for Ended<'_> {
        fn drop(&mut self) {
            self.0.up.store(false, Ordering::Relaxed);
            self.0.alive.store(false, Ordering::Relaxed);
        }
    }
    let _ended = Ended(&shared);
    let mut listener = Some(first);
    while !shared.stopped() {
        let l = match listener.take() {
            Some(l) => l,
            None => match rebind(&shared) {
                Some(l) => l,
                None => break,
            },
        };
        shared.up.store(true, Ordering::Relaxed);
        accept_loop(&l, &shared);
        shared.up.store(false, Ordering::Relaxed);
        drop(l);
        if shared.stopped() {
            break;
        }
        fail("listener");
        thread::sleep(Duration::from_millis(100));
    }
    shared.up.store(false, Ordering::Relaxed);
}

fn rebind(shared: &Shared) -> Option<TcpListener> {
    loop {
        if shared.stopped() {
            return None;
        }
        match TcpListener::bind((Ipv4Addr::LOCALHOST, shared.port)) {
            Ok(l) => return Some(l),
            Err(_) => {
                fail("rebind");
                thread::sleep(Duration::from_millis(250));
            }
        }
    }
}

fn accept_loop(listener: &TcpListener, shared: &Arc<Shared>) {
    loop {
        match listener.accept() {
            Ok((stream, _)) => {
                if shared.stopped() {
                    return;
                }
                #[cfg(test)]
                if shared.fail_listener.swap(false, Ordering::Relaxed) {
                    return;
                }
                let sh = shared.clone();
                let spawned = thread::Builder::new()
                    .name("browser-guard-conn".into())
                    .stack_size(512 * 1024)
                    .spawn(move || handle(sh, stream));
                if spawned.is_err() {
                    fail("thread");
                }
            }
            Err(e) => match e.kind() {
                io::ErrorKind::Interrupted
                | io::ErrorKind::ConnectionAborted
                | io::ErrorKind::ConnectionReset
                | io::ErrorKind::WouldBlock => {}
                _ => return,
            },
        }
    }
}

// ───────────────────────────── addresses ─────────────────────────────

/// Is this address on this PC or on a private network?
pub(crate) fn is_local_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(a) => is_local_v4(a),
        IpAddr::V6(a) => {
            if let Some(v4) = a.to_ipv4_mapped() {
                return is_local_v4(v4);
            }
            let s = a.segments();
            // ::a.b.c.d (deprecated, IPv4-compatible) and 64:ff9b::a.b.c.d (NAT64) carry an IPv4 address.
            if s[..6].iter().all(|x| *x == 0) && !(s[6] == 0 && s[7] <= 1) {
                return is_local_v4(Ipv4Addr::new(
                    (s[6] >> 8) as u8,
                    s[6] as u8,
                    (s[7] >> 8) as u8,
                    s[7] as u8,
                ));
            }
            if s[0] == 0x64 && s[1] == 0xff9b && s[2..6].iter().all(|x| *x == 0) {
                return is_local_v4(Ipv4Addr::new(
                    (s[6] >> 8) as u8,
                    s[6] as u8,
                    (s[7] >> 8) as u8,
                    s[7] as u8,
                ));
            }
            // 6to4 (2002:aabb:ccdd::/48) carries an IPv4 address too: judged by it.
            if s[0] == 0x2002 {
                return is_local_v4(Ipv4Addr::new(
                    (s[1] >> 8) as u8,
                    s[1] as u8,
                    (s[2] >> 8) as u8,
                    s[2] as u8,
                ));
            }
            // The local-use NAT64 prefix (64:ff9b:1::/48, RFC 8215): its IPv4 address sits where the network chose, so
            // all of it counts as local.
            if s[0] == 0x64 && s[1] == 0xff9b && s[2] == 1 {
                return true;
            }
            a.is_loopback()
                || a.is_unspecified()
                || (s[0] & 0xfe00) == 0xfc00
                || (s[0] & 0xffc0) == 0xfe80
        }
    }
}

fn is_local_v4(a: Ipv4Addr) -> bool {
    let [x, y, ..] = a.octets();
    x == 127
        || x == 10
        || x == 0
        || (x == 172 && (16..=31).contains(&y))
        || (x == 192 && y == 168)
        || (x == 169 && y == 254)
        || (x == 100 && (64..=127).contains(&y))
}

/// Lowercase, no brackets, no trailing dot.
fn normalize_host(h: &str) -> String {
    let h = h.trim();
    let h = h
        .strip_prefix('[')
        .and_then(|x| x.strip_suffix(']'))
        .unwrap_or(h);
    h.trim_end_matches('.').to_ascii_lowercase()
}

struct Dest {
    /// The addresses to connect to: exactly the ones that were checked.
    addrs: Vec<SocketAddr>,
    local: bool,
}

/// A host that needs no lookup: an address as written, or `localhost`. `None`: a name.
fn literal(host: &str, port: u16) -> Option<io::Result<Dest>> {
    if host.is_empty() {
        return Some(Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "empty host",
        )));
    }
    if let Ok(ip) = host.parse::<IpAddr>() {
        return Some(Ok(Dest {
            addrs: vec![SocketAddr::new(ip, port)],
            local: is_local_ip(ip),
        }));
    }
    if host == "localhost" || host.ends_with(".localhost") {
        return Some(Ok(Dest {
            addrs: vec![SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), port)],
            local: true,
        }));
    }
    None
}

/// The first verdict of each name (local or public), kept for the proxy's whole life, which is the app's run (one proxy
/// serves every profile, and nothing replaces it). `max` names in all, `max_per_domain` under one registrable domain.
///
/// THE INVARIANT: a name's verdict is given only at its first lookup, and only if it was kept then; a kept verdict
/// never changes and never goes. So a name gets a local verdict only when its very first answer was local and the
/// table kept it at that moment; a name met unkept (its domain's share used up, or the table full) is never kept
/// afterwards, as no room ever comes back. An unkept name is used only while its answer is public, and refused when it
/// is local (`WHY_UNKEPT_LOCAL`).
///
/// Nothing is ever evicted, on purpose: every rule that made room (the oldest local verdict, a domain's own) let a page
/// that loaded unkept get its name kept as local later (Oliver's R10, R12, H9-1). The cost: a local name first met
/// after a flood is refused until the app restarts; an address written as an IP or `localhost` is never in the table.
struct Names {
    verdicts: HashMap<String, bool>,
    per_domain: HashMap<String, usize>,
    max: usize,
    max_per_domain: usize,
}

enum Kept {
    Verdict(bool),
    /// Not kept (its domain's share is used up, or the table is full): used only when its answer is public, refused
    /// when it is local; never kept later, so it can never turn local.
    Unkept,
}

fn domain_of(host: &str) -> String {
    let labels: Vec<&str> = host.trim_end_matches('.').split('.').collect();
    labels[labels.len().saturating_sub(2)..].join(".")
}

impl Names {
    fn new(max: usize, max_per_domain: usize) -> Names {
        Names {
            verdicts: HashMap::new(),
            per_domain: HashMap::new(),
            max,
            max_per_domain,
        }
    }

    fn verdict(&self, host: &str) -> Option<bool> {
        self.verdicts.get(host).copied()
    }

    /// The name's kept verdict; or, at its first lookup, keep `first` for it when its domain has room and the table has
    /// room. Nothing is ever removed, so a name answered `Unkept` once is answered `Unkept` for good.
    fn decide(&mut self, host: &str, first: bool) -> Kept {
        if let Some(local) = self.verdicts.get(host) {
            return Kept::Verdict(*local);
        }
        let domain = domain_of(host);
        if self.verdicts.len() >= self.max.max(1)
            || self.per_domain.get(&domain).copied().unwrap_or(0) >= self.max_per_domain
        {
            return Kept::Unkept;
        }
        self.verdicts.insert(host.to_string(), first);
        *self.per_domain.entry(domain).or_insert(0) += 1;
        Kept::Verdict(first)
    }
}

/// The verdict of a name's first answer: local only when every address is on this PC or a private network. One public
/// address makes it public, and its local ones are never used.
fn first_verdict(all: &[(IpAddr, bool)]) -> bool {
    all.iter().all(|(_, local)| *local)
}

/// A name's first answer, as `Shared::resolve` judges it (for tests of the rule alone).
#[cfg(test)]
fn resolve_with(
    host: &str,
    port: u16,
    lookup: &dyn Fn(&str, u16) -> io::Result<Vec<IpAddr>>,
) -> io::Result<Dest> {
    if let Some(dest) = literal(host, port) {
        return dest;
    }
    let all: Vec<(IpAddr, bool)> = lookup(host, port)?
        .into_iter()
        .map(|ip| (ip, is_local_ip(ip)))
        .collect();
    if all.is_empty() {
        return Err(io::Error::new(io::ErrorKind::NotFound, "no address"));
    }
    let local = first_verdict(&all);
    Ok(Dest {
        addrs: all
            .iter()
            .filter(|(_, l)| *l == local)
            .map(|(ip, _)| SocketAddr::new(*ip, port))
            .collect(),
        local,
    })
}

/// `host:port`, `[v6]:port` or `host` (with a default port) → (host, port).
fn split_host_port(authority: &str, default_port: Option<u16>) -> Option<(String, u16)> {
    let a = authority.trim();
    let (host, port) = if let Some(rest) = a.strip_prefix('[') {
        let (h, after) = rest.split_once(']')?;
        let p = match after.strip_prefix(':') {
            Some(p) => Some(p),
            None if after.is_empty() => None,
            None => return None,
        };
        (h, p)
    } else {
        match a.rsplit_once(':') {
            Some((h, p)) if !h.contains(':') => (h, Some(p)),
            Some(_) => return None,
            None => (a, None),
        }
    };
    if host.is_empty() {
        return None;
    }
    let port = match port {
        Some(p) => p.parse::<u16>().ok().filter(|p| *p != 0)?,
        None => default_port?,
    };
    Some((host.to_string(), port))
}

/// The host of a URL (`http://user@host:8080/x` → `host`).
fn url_host(url: &str) -> Option<String> {
    let rest = url.trim().split_once("://")?.1;
    let end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let authority = &rest[..end];
    let authority = authority
        .rsplit_once('@')
        .map(|(_, a)| a)
        .unwrap_or(authority);
    let host = if let Some(r) = authority.strip_prefix('[') {
        r.split_once(']')?.0
    } else {
        authority.split(':').next()?
    };
    let host = normalize_host(host);
    (!host.is_empty()).then_some(host)
}

// ───────────────────────────── HTTP heads ─────────────────────────────

struct Head {
    start: String,
    headers: Vec<(String, String)>,
}

impl Head {
    fn get(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|(n, _)| n.eq_ignore_ascii_case(name))
            .map(|(_, v)| v.as_str())
    }
}

/// The index just after the blank line that ends a head.
fn find_head_end(buf: &[u8]) -> Option<usize> {
    buf.windows(4).position(|w| w == b"\r\n\r\n").map(|i| i + 4)
}

fn parse_head(raw: &[u8]) -> Option<Head> {
    let text = String::from_utf8_lossy(raw);
    let mut lines = text.split("\r\n");
    let start = lines.next()?.to_string();
    if start.is_empty() {
        return None;
    }
    let mut headers = Vec::new();
    for l in lines {
        if l.is_empty() {
            break;
        }
        if let Some((n, v)) = l.split_once(':') {
            headers.push((n.trim().to_string(), v.trim().to_string()));
        }
    }
    Some(Head { start, headers })
}

/// Reads from the stream until `buf` holds a whole head; returns its length. Bytes after it stay in `buf`.
fn read_head(stream: &mut TcpStream, buf: &mut Vec<u8>) -> io::Result<usize> {
    let mut tmp = [0u8; 8192];
    loop {
        if let Some(end) = find_head_end(buf) {
            return Ok(end);
        }
        if buf.len() > MAX_HEAD {
            return Err(io::Error::new(io::ErrorKind::InvalidData, "head too long"));
        }
        let n = stream.read(&mut tmp)?;
        if n == 0 {
            return Err(io::ErrorKind::UnexpectedEof.into());
        }
        buf.extend_from_slice(&tmp[..n]);
    }
}

/// The error of a name the table did not keep whose answer is local (`Names`).
const UNKEPT_LOCAL: &str = "a name first met after the guard's list was full";
const WHY_UNKEPT_LOCAL: &str = "This name was first met after the guard's list of names was full, so it does not lead to this PC or a private network until dummyPlane restarts. An address written as an IP or localhost still works.";
const WHY_REBOUND: &str = "This name answered from the internet when it was first met, so it does not lead to this PC or a private network now.";

/// Why a name was refused at its lookup, for the guard's page.
fn why_rebound(error: &io::Error) -> &'static str {
    if error.to_string() == UNKEPT_LOCAL {
        WHY_UNKEPT_LOCAL
    } else {
        WHY_REBOUND
    }
}

/// Why a request to this PC or a private network was refused, said on the guard's page (the agent reads it there).
const WHY_NO_ORIGIN: &str = "A page with no origin of its own (data:, blob:, a sandboxed frame) does not reach this PC or a private network.";
const WHY_NOT_LOCAL: &str = "A page on the internet does not reach this PC or a private network.";
const WHY_NO_REFERER: &str = "This request names no page of this PC that asked for it (no Referer, as with a no-referrer link or a page that reloads itself), so it does not reach this PC or a private network. If you want this page, type its address in the address bar. If it was open here before, Reload works too.";
const WHY_TOKEN: &str = "This load took too long, or was sent twice, so it does not reach this PC or a private network. Type the address in the address bar again.";
const WHY_AGENT_HOME: &str = "An agent does not reach the home network in this browser. The person can open this address themself, in a tab of their own.";
const WHY_PUBLIC_CHAIN: &str = "A redirect from an address on the internet does not lead to this PC or a private network, even in a load you started.";
const WHY_AGENT_NAME: &str = "An agent reaches this PC or a private network only at an address written as an IP or localhost (what the person was asked about); this name answers from this PC.";

/// Is the page that sent these headers itself local? In this order:
/// - its Origin (`null` is not);
/// - `Sec-Fetch-Site: same-origin`: the page asking is the destination's own origin, and the destination is local by
///   its kept verdict (a name public at its first answer never connects here), so the page is local too. This lets a
///   local page's own reload, history step and no-referrer request through. `same-site` is not enough: a public
///   `example.test` and a local `lan.example.test` are the same site;
/// - a top-level load the host marked (`Starts`): the person's own address reaches anything (they typed or clicked
///   it); a hop of the person's load only when its chain began at an address of this PC or a private network (its
///   kept verdict, or written so); an agent's only at an address of this PC written so (an IP, `localhost`: what the
///   guard asked about), its chain too;
/// - its Referer.
///
/// `Sec-Fetch-Site: none` alone proves nothing: a load the host sent for a page (a pop-up) looks the same. A page's host
/// counts as local by what was known of it when it loaded (`Shared::known_local`), never by a new lookup. A request
/// with neither Origin nor Referer is not local. `url`: the request's address, when it is known. The error is why.
fn requester_local(shared: &Shared, head: &Head, url: Option<&str>) -> Result<(), &'static str> {
    let local = |url: &str| {
        url_host(url)
            .map(|h| shared.known_local(&h))
            .unwrap_or(false)
    };
    let written_local = |url: &str| {
        url_host(url)
            .is_some_and(|host| matches!(literal(&host, 80), Some(Ok(Dest { local: true, .. }))))
    };
    match head.get("origin").map(str::trim).filter(|o| !o.is_empty()) {
        Some("null") => return Err(WHY_NO_ORIGIN),
        Some(o) => return if local(o) { Ok(()) } else { Err(WHY_NOT_LOCAL) },
        None => {}
    }
    let lower = |n: &str| head.get(n).map(|v| v.trim().to_ascii_lowercase());
    if lower("sec-fetch-site").as_deref() == Some("same-origin") {
        return Ok(());
    }
    if lower("sec-fetch-site").as_deref() == Some("none")
        && lower("sec-fetch-mode").as_deref() == Some("navigate")
        && lower("sec-fetch-dest").as_deref() == Some("document")
        && let Some(url) = url
    {
        let start = shared
            .config
            .starts
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .start(url);
        match start {
            Some(Start::Person) => return Ok(()),
            Some(Start::PersonHop(chains)) => {
                return if !chains.is_empty() && chains.iter().all(|c| local(c)) {
                    Ok(())
                } else {
                    Err(WHY_PUBLIC_CHAIN)
                };
            }
            Some(Start::Agent(chains)) => {
                return if written_local(url) && chains.iter().all(|c| written_local(c)) {
                    Ok(())
                } else {
                    Err(WHY_AGENT_NAME)
                };
            }
            None => {}
        }
    }
    match head.get("referer").map(str::trim).filter(|r| !r.is_empty()) {
        Some(r) => {
            if local(r) {
                Ok(())
            } else {
                Err(WHY_NOT_LOCAL)
            }
        }
        None => {
            // An agent's own load of a home-network address: the same refusal, in words that say so.
            let agents = url.is_some_and(|url| {
                let starts = &shared.config.starts;
                matches!(
                    starts.lock().unwrap_or_else(|e| e.into_inner()).start(url),
                    Some(Start::Agent(_))
                )
            });
            Err(match url {
                Some(url) if agents && written_local(url) => WHY_AGENT_HOME,
                Some(_) if agents => WHY_AGENT_NAME,
                _ => WHY_NO_REFERER,
            })
        }
    }
}

/// The tokens a request carries (`LOAD_HEADER`): none, or one that is spent here whatever becomes of the request.
enum Carried {
    None,
    /// One, not good for this request; or more than one.
    Bad,
    /// An agent's load, by the host's word (`AGENTS_LOAD`).
    Agents,
    /// The person's own load, and the addresses before it.
    Good(Vec<String>),
}

fn carried(shared: &Shared, head: &Head, method: &str, url: &str) -> Carried {
    let mut tokens = head
        .headers
        .iter()
        .filter(|(n, _)| n.eq_ignore_ascii_case(LOAD_HEADER))
        .map(|(_, v)| v);
    let Some(token) = tokens.next() else {
        return Carried::None;
    };
    if token == AGENTS_LOAD {
        return Carried::Agents;
    }
    let taken = shared
        .config
        .starts
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .take(token, url, method);
    match taken {
        Some(chain)
            if tokens.next().is_none()
                && head.get("origin").is_none()
                && matches!(request_body(head), Body::None) =>
        {
            Carried::Good(chain)
        }
        _ => Carried::Bad,
    }
}

/// Whether a request is a page's own document (a frame's too), not something a page loads into itself.
fn is_document(head: &Head, method: &str) -> bool {
    method == "GET"
        && head
            .get("upgrade-insecure-requests")
            .is_some_and(|v| v.trim() == "1")
}

/// A name whose answer has no address of its kept verdict: refused as the guard's, not told as a lookup failure.
fn rebound(error: &io::Error) -> bool {
    error.kind() == io::ErrorKind::PermissionDenied
}

// ───────────────────────────── connections ─────────────────────────────

fn respond(client: &mut TcpStream, code: u16, reason: &str, body: &str) {
    let msg = format!(
        "HTTP/1.1 {code} {reason}\r\nContent-Type: text/plain\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let _ = client.write_all(msg.as_bytes());
    let _ = client.flush();
    let _ = client.shutdown(Shutdown::Write);
    // Whatever the client still sends is read and dropped: closing on unread data would reset the connection and
    // could take the answer with it.
    let _ = client.set_read_timeout(Some(Duration::from_millis(100)));
    let mut sink = [0u8; 4096];
    let _ = client.read(&mut sink);
}

/// The headers of every refusal shown as a page, the host's own too. `sandbox`: the page has no origin of its own, so a
/// script an agent runs there cannot name the site it stands at as its page (`Origin: null`, no Referer), also after
/// `history.pushState` to another address of it.
pub const REFUSAL_POLICY: &str = "Content-Security-Policy: sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'\r\nReferrer-Policy: no-referrer";

/// The guard's refusal. As a page it stands at the address refused: it asks for nothing more there (no icon, no
/// script, nothing loaded), so no request leaves it with that address as its Referer.
fn refused(client: &mut TcpStream, kind: &'static str) {
    refused_why(client, kind, "");
}

/// The guard's refusal, with why in a second line (a fixed text of the guard's own, never anything of the request).
fn refused_why(client: &mut TcpStream, kind: &'static str, why: &'static str) {
    refuse(kind);
    let why = if why.is_empty() {
        String::new()
    } else {
        format!("<p>{why}</p>")
    };
    let body = format!(
        "<!doctype html><meta charset=utf-8><link rel=icon href=\"data:,\"><title>Refused</title><p>{REFUSED_TEXT}</p>{why}"
    );
    let msg = format!(
        "HTTP/1.1 403 Forbidden\r\nContent-Type: text/html; charset=utf-8\r\n{REFUSAL_POLICY}\r\nCache-Control: no-store\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let _ = client.write_all(msg.as_bytes());
    let _ = client.flush();
    let _ = client.shutdown(Shutdown::Write);
    let _ = client.set_read_timeout(Some(Duration::from_millis(100)));
    let mut sink = [0u8; 4096];
    let _ = client.read(&mut sink);
}

fn handle(shared: Arc<Shared>, mut client: TcpStream) {
    let _ = client.set_nodelay(true);
    if !peer_is_browser(&shared, &client) {
        refuse("not the browser");
        return;
    }
    let _ = client.set_read_timeout(Some(HEAD_TIMEOUT));
    let mut buf = Vec::new();
    let end = match read_head(&mut client, &mut buf) {
        Ok(e) => e,
        Err(_) => return,
    };
    let Some(head) = parse_head(&buf[..end]) else {
        respond(&mut client, 400, "Bad Request", "Bad request");
        return;
    };
    let leftover = buf[end..].to_vec();
    let mut parts = head.start.splitn(3, ' ');
    let (method, target) = (parts.next().unwrap_or(""), parts.next().unwrap_or(""));
    if method.eq_ignore_ascii_case("CONNECT") {
        handle_connect(&shared, client, target, leftover);
    } else {
        handle_http(&shared, client, &head, method, target, leftover);
    }
}

fn peer_is_browser(shared: &Shared, client: &TcpStream) -> bool {
    let Ok(peer) = client.peer_addr() else {
        return false;
    };
    let mut pid = owner_pid(peer, shared.port);
    if pid.is_none() {
        // The table can lag behind a connection that was just made.
        thread::sleep(Duration::from_millis(25));
        pid = owner_pid(peer, shared.port);
    }
    pid.map(|p| shared.pid_allowed(p)).unwrap_or(false)
}

fn connect_any(addrs: &[SocketAddr]) -> io::Result<TcpStream> {
    let mut last = io::Error::new(io::ErrorKind::NotFound, "no address");
    for a in addrs {
        match TcpStream::connect_timeout(a, CONNECT_TIMEOUT) {
            Ok(s) => {
                let _ = s.set_nodelay(true);
                return Ok(s);
            }
            Err(e) => last = e,
        }
    }
    Err(last)
}

fn connect_host(host: &str, port: u16) -> io::Result<TcpStream> {
    let addrs: Vec<SocketAddr> = (host, port).to_socket_addrs()?.collect();
    connect_any(&addrs)
}

/// A tunnel through the PC's own proxy: returns the stream and the bytes it sent after its answer.
fn connect_through(proxy: &HostPort, host: &str, port: u16) -> io::Result<(TcpStream, Vec<u8>)> {
    let mut s = connect_host(&proxy.host, proxy.port)?;
    let authority = if host.contains(':') {
        format!("[{host}]:{port}")
    } else {
        format!("{host}:{port}")
    };
    s.write_all(format!("CONNECT {authority} HTTP/1.1\r\nHost: {authority}\r\n\r\n").as_bytes())?;
    s.set_read_timeout(Some(HEAD_TIMEOUT))?;
    let mut buf = Vec::new();
    let end = read_head(&mut s, &mut buf)?;
    let head =
        parse_head(&buf[..end]).ok_or_else(|| io::Error::from(io::ErrorKind::InvalidData))?;
    let code = head
        .start
        .split(' ')
        .nth(1)
        .and_then(|c| c.parse::<u16>().ok())
        .unwrap_or(0);
    if !(200..300).contains(&code) {
        return Err(io::Error::new(
            io::ErrorKind::ConnectionRefused,
            "the PC's proxy refused the tunnel",
        ));
    }
    Ok((s, buf[end..].to_vec()))
}

struct TunnelGuard;

impl TunnelGuard {
    fn new() -> Self {
        TUNNELS.fetch_add(1, Ordering::Relaxed);
        TunnelGuard
    }
}

impl Drop for TunnelGuard {
    fn drop(&mut self) {
        TUNNELS.fetch_sub(1, Ordering::Relaxed);
    }
}

fn pump(mut from: TcpStream, mut to: TcpStream, shared: &Shared) {
    let mut buf = vec![0u8; 64 * 1024];
    loop {
        match from.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => {
                if to.write_all(&buf[..n]).is_err() {
                    break;
                }
            }
            Err(e)
                if matches!(
                    e.kind(),
                    io::ErrorKind::WouldBlock | io::ErrorKind::TimedOut
                ) =>
            {
                if shared.stopped() {
                    break;
                }
            }
            Err(e) if e.kind() == io::ErrorKind::Interrupted => {}
            Err(_) => break,
        }
    }
    let _ = to.shutdown(Shutdown::Write);
}

/// Both ways at once, until both sides are done. `to_server` are bytes the client sent already.
fn tunnel(shared: &Arc<Shared>, client: TcpStream, mut server: TcpStream, to_server: &[u8]) {
    let _guard = TunnelGuard::new();
    let _ = client.set_nodelay(true);
    let _ = server.set_nodelay(true);
    let _ = client.set_read_timeout(Some(TICK));
    let _ = server.set_read_timeout(Some(TICK));
    if !to_server.is_empty() && server.write_all(to_server).is_err() {
        return;
    }
    let (Ok(c2), Ok(s2)) = (client.try_clone(), server.try_clone()) else {
        return;
    };
    let sh = shared.clone();
    let up = thread::Builder::new()
        .name("browser-guard-up".into())
        .stack_size(256 * 1024)
        .spawn(move || pump(c2, s2, &sh));
    pump(server, client, shared);
    if let Ok(t) = up {
        let _ = t.join();
    }
}

fn handle_connect(shared: &Arc<Shared>, mut client: TcpStream, target: &str, leftover: Vec<u8>) {
    let Some((host, port)) = split_host_port(target, None) else {
        respond(&mut client, 400, "Bad Request", "Bad request");
        return;
    };
    let upstream = shared.upstream();
    let can_chain = upstream.proxy_for(&normalize_host(&host), true).is_some();
    let dest = match shared.destination(&host, port, can_chain) {
        Ok(d) => d,
        Err(e) if rebound(&e) => {
            refused_why(
                &mut client,
                "a name that moved to a local address (tunnel)",
                why_rebound(&e),
            );
            return;
        }
        Err(_) => {
            fail("resolve");
            respond(&mut client, 502, "Bad Gateway", "No such host");
            return;
        }
    };
    if dest.local {
        connect_local(shared, client, &host, port, dest, leftover);
        return;
    }
    // Public: connect first, so a failure is told as one; then the tunnel.
    let chained = upstream.proxy_for(&normalize_host(&host), true).cloned();
    let connected = match chained {
        Some(p) => connect_through(&p, &host, port),
        None => connect_any(&dest.addrs).map(|s| (s, Vec::new())),
    };
    let (server, from_server) = match connected {
        Ok(x) => x,
        Err(_) => {
            fail("connect");
            respond(&mut client, 502, "Bad Gateway", "Could not connect");
            return;
        }
    };
    allow("tunnel public");
    if client
        .write_all(b"HTTP/1.1 200 Connection Established\r\n\r\n")
        .is_err()
    {
        return;
    }
    if !from_server.is_empty() && client.write_all(&from_server).is_err() {
        return;
    }
    tunnel(shared, client, server, &leftover);
}

fn connect_local(
    shared: &Arc<Shared>,
    mut client: TcpStream,
    host: &str,
    port: u16,
    dest: Dest,
    leftover: Vec<u8>,
) {
    if shared.app_port(port) {
        refused(&mut client, "app port (tunnel)");
        return;
    }
    if client
        .write_all(b"HTTP/1.1 200 Connection Established\r\n\r\n")
        .is_err()
    {
        return;
    }
    // What comes first in the tunnel tells what it is.
    let _ = client.set_read_timeout(Some(FIRST_BYTES_TIMEOUT));
    let mut buf = leftover;
    let mut tmp = [0u8; 8192];
    let plain_head = loop {
        if buf.first() == Some(&0x16) {
            break None;
        }
        if let Some(end) = find_head_end(&buf) {
            break parse_head(&buf[..end]);
        }
        if buf.len() > MAX_HEAD {
            refuse("tunnel to a local address, unreadable");
            return;
        }
        match client.read(&mut tmp) {
            Ok(0) | Err(_) => return,
            Ok(n) => buf.extend_from_slice(&tmp[..n]),
        }
    };
    match plain_head {
        None => {
            // TLS: nothing to read. Only the profile's own local pages may.
            if !shared.tls_allowed(host, port) {
                refuse("tls to a local address");
                return;
            }
            allow("tls local page");
        }
        Some(head) => {
            // A token is for a request the proxy reads and strips: in a tunnel it would go on to the site.
            if head.get(LOAD_HEADER).is_some() {
                refused_why(&mut client, "tunnel with a load's token", WHY_TOKEN);
                return;
            }
            if let Err(why) = requester_local(shared, &head, None) {
                refused_why(&mut client, "tunnel from a page that is not local", why);
                return;
            }
            allow("tunnel local page");
        }
    }
    match connect_any(&dest.addrs) {
        Ok(server) => tunnel(shared, client, server, &buf),
        Err(_) => {
            fail("connect");
            respond(&mut client, 502, "Bad Gateway", "Could not connect");
        }
    }
}

/// Hop-by-hop headers that are not passed on (the request is sent with `Connection: close`).
fn is_hop_header(name: &str) -> bool {
    [
        "connection",
        "proxy-connection",
        "keep-alive",
        "proxy-authorization",
        "upgrade",
    ]
    .iter()
    .any(|h| name.eq_ignore_ascii_case(h))
}

enum Body {
    None,
    Length(u64),
    Chunked,
}

fn request_body(head: &Head) -> Body {
    if head
        .get("transfer-encoding")
        .map(|v| v.to_ascii_lowercase().contains("chunked"))
        .unwrap_or(false)
    {
        return Body::Chunked;
    }
    match head
        .get("content-length")
        .and_then(|v| v.trim().parse::<u64>().ok())
    {
        Some(n) if n > 0 => Body::Length(n),
        _ => Body::None,
    }
}

fn handle_http(
    shared: &Arc<Shared>,
    mut client: TcpStream,
    head: &Head,
    method: &str,
    target: &str,
    leftover: Vec<u8>,
) {
    // Absolute form: http://host:port/path
    let Some(rest) = target
        .get(..7)
        .filter(|p| p.eq_ignore_ascii_case("http://"))
        .map(|_| &target[7..])
    else {
        respond(
            &mut client,
            400,
            "Bad Request",
            "This is a proxy: send an absolute http:// URL or CONNECT",
        );
        return;
    };
    let end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let authority = rest[..end]
        .rsplit_once('@')
        .map(|(_, a)| a)
        .unwrap_or(&rest[..end]);
    let path = match &rest[end..] {
        "" => "/".to_string(),
        p if p.starts_with('?') => format!("/{p}"),
        p => p.to_string(),
    };
    let Some((host, port)) = split_host_port(authority, Some(80)) else {
        respond(&mut client, 400, "Bad Request", "Bad request");
        return;
    };
    // Spent first, whatever the request turns out to be.
    let load = carried(shared, head, method, target);
    let upstream = shared.upstream();
    let chained = upstream.proxy_for(&normalize_host(&host), false).cloned();
    let dest = match shared.destination(&host, port, chained.is_some()) {
        Ok(d) => d,
        Err(e) if rebound(&e) => {
            refused_why(
                &mut client,
                "a name that moved to a local address",
                why_rebound(&e),
            );
            return;
        }
        Err(_) => {
            fail("resolve");
            respond(&mut client, 502, "Bad Gateway", "No such host");
            return;
        }
    };
    if dest.local {
        if shared.app_port(port) {
            refused(&mut client, "app port");
            return;
        }
        let asker = match &load {
            Carried::None => requester_local(shared, head, Some(target)),
            Carried::Bad => Err(WHY_TOKEN),
            Carried::Agents => Err(WHY_AGENT_HOME),
            Carried::Good(chain) => {
                let local = |url: &String| url_host(url).is_some_and(|h| shared.known_local(&h));
                if chain.iter().all(local) {
                    Ok(())
                } else {
                    Err(WHY_PUBLIC_CHAIN)
                }
            }
        };
        if let Err(why) = asker {
            if is_document(head, method) {
                let starts = &shared.config.starts;
                starts
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .refuse(target);
            }
            refused_why(&mut client, "request from a page that is not local", why);
            return;
        }
        if is_document(head, method) {
            let starts = &shared.config.starts;
            starts
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .pass(target);
        }
        allow("http local page");
    } else {
        allow("http public");
    }
    let via = if dest.local { None } else { chained };
    let server = match &via {
        Some(p) => connect_host(&p.host, p.port),
        None => connect_any(&dest.addrs),
    };
    let mut server = match server {
        Ok(s) => s,
        Err(_) => {
            fail("connect");
            respond(&mut client, 502, "Bad Gateway", "Could not connect");
            return;
        }
    };
    let host_header = authority;
    let line = match &via {
        Some(_) => format!("{method} http://{authority}{path} HTTP/1.1\r\n"),
        None => format!("{method} {path} HTTP/1.1\r\n"),
    };
    let mut out = line.into_bytes();
    for (n, v) in &head.headers {
        if is_hop_header(n) || n.eq_ignore_ascii_case("host") || n.eq_ignore_ascii_case(LOAD_HEADER)
        {
            continue;
        }
        out.extend_from_slice(format!("{n}: {v}\r\n").as_bytes());
    }
    out.extend_from_slice(format!("Host: {host_header}\r\nConnection: close\r\n\r\n").as_bytes());
    if server.write_all(&out).is_err() {
        fail("write");
        respond(&mut client, 502, "Bad Gateway", "Could not send");
        return;
    }
    // The body: exactly what the head announces, no more (what comes after belongs to no request that was checked).
    let _ = client.set_read_timeout(Some(Duration::from_secs(120)));
    let body_thread = match request_body(head) {
        Body::None => None,
        Body::Length(n) => {
            let first = leftover.len().min(n as usize);
            if server.write_all(&leftover[..first]).is_err() {
                return;
            }
            let remaining = n - first as u64;
            (remaining > 0).then(|| copy_body(&client, &server, Some(remaining)))
        }
        Body::Chunked => {
            if server.write_all(&leftover).is_err() {
                return;
            }
            Some(copy_body(&client, &server, None))
        }
    };
    let head_only = method.eq_ignore_ascii_case("HEAD");
    let _ = server.set_read_timeout(Some(Duration::from_secs(300)));
    let _ = relay_response(&mut server, &mut client, head_only);
    let _ = client.shutdown(Shutdown::Both);
    let _ = server.shutdown(Shutdown::Both);
    if let Some(Some(t)) = body_thread {
        let _ = t.join();
    }
}

/// Copies a request body to the server on a thread of its own (`limit`: its length, or None until the client stops).
fn copy_body(client: &TcpStream, server: &TcpStream, limit: Option<u64>) -> Option<JoinHandle<()>> {
    let (mut from, mut to) = (client.try_clone().ok()?, server.try_clone().ok()?);
    thread::Builder::new()
        .name("browser-guard-body".into())
        .stack_size(256 * 1024)
        .spawn(move || {
            let mut left = limit;
            let mut buf = vec![0u8; 32 * 1024];
            while left != Some(0) {
                let want = left
                    .map(|l| l.min(buf.len() as u64) as usize)
                    .unwrap_or(buf.len());
                match from.read(&mut buf[..want]) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        if to.write_all(&buf[..n]).is_err() {
                            break;
                        }
                        left = left.map(|l| l - n as u64);
                    }
                }
            }
        })
        .ok()
}

/// The server's answer to the client. Its head is rewritten to `Connection: close` (the client must not send a
/// second request down a connection whose first one was the only one that was checked); its body goes as it is.
fn relay_response(
    server: &mut TcpStream,
    client: &mut TcpStream,
    head_only: bool,
) -> io::Result<()> {
    let mut buf = Vec::new();
    loop {
        let end = read_head(server, &mut buf)?;
        let head =
            parse_head(&buf[..end]).ok_or_else(|| io::Error::from(io::ErrorKind::InvalidData))?;
        let code = head
            .start
            .split(' ')
            .nth(1)
            .and_then(|c| c.parse::<u16>().ok())
            .unwrap_or(0);
        let mut extra = buf.split_off(end);
        if (100..200).contains(&code) {
            client.write_all(&buf[..end])?;
            buf = std::mem::take(&mut extra);
            if code == 101 {
                return Ok(());
            }
            continue;
        }
        let mut out = format!("{}\r\n", head.start).into_bytes();
        for (n, v) in &head.headers {
            if !is_hop_header(n) {
                out.extend_from_slice(format!("{n}: {v}\r\n").as_bytes());
            }
        }
        out.extend_from_slice(b"Connection: close\r\n\r\n");
        client.write_all(&out)?;
        let chunked = head
            .get("transfer-encoding")
            .map(|v| v.to_ascii_lowercase().contains("chunked"))
            .unwrap_or(false);
        let mut left: Option<u64> = if head_only || code == 204 || code == 304 {
            Some(0)
        } else if chunked {
            None
        } else {
            head.get("content-length")
                .and_then(|v| v.trim().parse().ok())
        };
        if let Some(l) = left {
            extra.truncate(l as usize);
        }
        client.write_all(&extra)?;
        left = left.map(|l| l - extra.len() as u64);
        let mut tmp = vec![0u8; 64 * 1024];
        while left != Some(0) {
            let n = server.read(&mut tmp)?;
            if n == 0 {
                break;
            }
            let n = left.map(|l| (l as usize).min(n)).unwrap_or(n);
            client.write_all(&tmp[..n])?;
            left = left.map(|l| l - n as u64);
        }
        return Ok(());
    }
}

// ───────────────────────────── the PC's own proxy ─────────────────────────────

#[derive(Clone, Debug, PartialEq, Eq)]
struct HostPort {
    host: String,
    port: u16,
}

#[derive(Clone, Debug)]
struct Upstream {
    status: UpstreamStatus,
    http: Option<HostPort>,
    https: Option<HostPort>,
    bypass: Vec<String>,
    bypass_local: bool,
}

impl Default for Upstream {
    fn default() -> Self {
        Upstream {
            status: UpstreamStatus::Direct,
            http: None,
            https: None,
            bypass: Vec::new(),
            bypass_local: false,
        }
    }
}

impl Upstream {
    /// The proxy to chain a public destination through, if there is one and the bypass list does not name it.
    fn proxy_for(&self, host: &str, https: bool) -> Option<&HostPort> {
        if self.status != UpstreamStatus::Chained || self.bypassed(host) {
            return None;
        }
        if https {
            self.https.as_ref()
        } else {
            self.http.as_ref()
        }
    }

    fn bypassed(&self, host: &str) -> bool {
        if self.bypass_local && !host.contains('.') && host.parse::<IpAddr>().is_err() {
            return true;
        }
        self.bypass.iter().any(|p| glob(p, host))
    }
}

/// `*` matches any run of characters; everything else matches itself.
fn glob(pattern: &str, text: &str) -> bool {
    let (p, t): (Vec<char>, Vec<char>) = (pattern.chars().collect(), text.chars().collect());
    let (mut pi, mut ti, mut star, mut mark) = (0, 0, None, 0);
    while ti < t.len() {
        if pi < p.len() && p[pi] == '*' {
            star = Some(pi);
            mark = ti;
            pi += 1;
        } else if pi < p.len() && p[pi] == t[ti] {
            pi += 1;
            ti += 1;
        } else if let Some(s) = star {
            pi = s + 1;
            mark += 1;
            ti = mark;
        } else {
            return false;
        }
    }
    p[pi..].iter().all(|c| *c == '*')
}

/// A proxy server string of the system setting: `a:1` (all protocols) or `http=a:1;https=b:2` (a space also
/// separates). Entries of other protocols (socks) are not followed. Returns (for http, for https).
fn parse_proxy_servers(s: &str) -> (Option<HostPort>, Option<HostPort>) {
    let hp = |v: &str| -> Option<HostPort> {
        let v = v.trim();
        let v = v
            .split_once("://")
            .map(|(_, r)| r)
            .unwrap_or(v)
            .trim_end_matches('/');
        let (host, port) = split_host_port(v, Some(80))?;
        Some(HostPort {
            host: normalize_host(&host),
            port,
        })
    };
    let (mut all, mut http, mut https) = (None, None, None);
    for tok in s
        .split(|c: char| c == ';' || c.is_whitespace())
        .filter(|t| !t.is_empty())
    {
        match tok.split_once('=') {
            Some((proto, v)) => match proto.trim().to_ascii_lowercase().as_str() {
                "http" => http = hp(v),
                "https" => https = hp(v),
                _ => {}
            },
            None => all = hp(tok),
        }
    }
    (http.or_else(|| all.clone()), https.or(all))
}

/// The bypass list of the system setting: simple host patterns, `<local>` for names without a dot.
fn parse_bypass(s: &str) -> (Vec<String>, bool) {
    let mut local = false;
    let mut list = Vec::new();
    for tok in s
        .split(|c: char| c == ';' || c == ',' || c.is_whitespace())
        .filter(|t| !t.is_empty())
    {
        let tok = tok.to_ascii_lowercase();
        if tok == "<local>" {
            local = true;
            continue;
        }
        let tok = tok
            .split_once("://")
            .map(|(_, r)| r.to_string())
            .unwrap_or(tok);
        let tok = match tok.rsplit_once(':') {
            Some((h, p)) if !h.contains(':') && p.chars().all(|c| c.is_ascii_digit()) => {
                h.to_string()
            }
            _ => tok,
        };
        if !tok.is_empty() {
            list.push(tok);
        }
    }
    (list, local)
}

/// What the PC's setting says, from the strings it holds.
fn upstream_from(proxy: &str, bypass: &str, pac_or_autodetect: bool) -> Upstream {
    let (http, https) = parse_proxy_servers(proxy);
    if http.is_some() || https.is_some() {
        let (bypass, bypass_local) = parse_bypass(bypass);
        return Upstream {
            status: UpstreamStatus::Chained,
            http,
            https,
            bypass,
            bypass_local,
        };
    }
    let status = if pac_or_autodetect {
        UpstreamStatus::Unsupported
    } else {
        UpstreamStatus::Direct
    };
    Upstream {
        status,
        ..Upstream::default()
    }
}

static SYSTEM_UPSTREAM: Mutex<Option<(Instant, Arc<Upstream>)>> = Mutex::new(None);

#[cfg_attr(test, allow(dead_code))]
fn system_upstream() -> Arc<Upstream> {
    let mut g = SYSTEM_UPSTREAM.lock().unwrap();
    if let Some((at, u)) = &*g
        && at.elapsed() < UPSTREAM_TTL
    {
        return u.clone();
    }
    let u = Arc::new(read_system_upstream());
    *g = Some((Instant::now(), u.clone()));
    u
}

fn read_system_upstream() -> Upstream {
    use windows_sys::Win32::Foundation::GlobalFree;
    use windows_sys::Win32::Networking::WinHttp::{
        WINHTTP_CURRENT_USER_IE_PROXY_CONFIG, WinHttpGetIEProxyConfigForCurrentUser,
    };
    unsafe fn take(p: *mut u16) -> Option<String> {
        if p.is_null() {
            return None;
        }
        // SAFETY: the system hands over a NUL-terminated wide string that this frees once.
        unsafe {
            let mut n = 0;
            while *p.add(n) != 0 {
                n += 1;
            }
            let s = String::from_utf16_lossy(std::slice::from_raw_parts(p, n));
            GlobalFree(p as *mut core::ffi::c_void);
            Some(s)
        }
    }
    unsafe {
        let mut cfg: WINHTTP_CURRENT_USER_IE_PROXY_CONFIG = std::mem::zeroed();
        if WinHttpGetIEProxyConfigForCurrentUser(&mut cfg) == 0 {
            return Upstream::default();
        }
        let pac = take(cfg.lpszAutoConfigUrl).filter(|s| !s.trim().is_empty());
        let proxy = take(cfg.lpszProxy).unwrap_or_default();
        let bypass = take(cfg.lpszProxyBypass).unwrap_or_default();
        upstream_from(&proxy, &bypass, cfg.fAutoDetect != 0 || pac.is_some())
    }
}

// ───────────────────────────── who is connected ─────────────────────────────

/// Does `pid`, or one of its ancestors (`parent_of`), belong to `set`?
fn reaches(pid: u32, set: &HashSet<u32>, parent_of: &dyn Fn(u32) -> Option<u32>) -> bool {
    let mut seen = HashSet::new();
    let mut cur = pid;
    while cur != 0 && seen.insert(cur) {
        if set.contains(&cur) {
            return true;
        }
        match parent_of(cur) {
            Some(p) => cur = p,
            None => return false,
        }
    }
    false
}

/// Every process and its parent, from one snapshot.
fn parent_map() -> HashMap<u32, u32> {
    use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW,
        TH32CS_SNAPPROCESS,
    };
    let mut map = HashMap::new();
    unsafe {
        let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snap == INVALID_HANDLE_VALUE {
            return map;
        }
        let mut e: PROCESSENTRY32W = std::mem::zeroed();
        e.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
        let mut more = Process32FirstW(snap, &mut e) != 0;
        while more {
            map.insert(e.th32ProcessID, e.th32ParentProcessID);
            more = Process32NextW(snap, &mut e) != 0;
        }
        CloseHandle(snap);
    }
    map
}

/// The TCP table of one address family, as the u32 words of the system's own layout.
fn tcp_table(family: u32) -> Option<Vec<u32>> {
    use windows_sys::Win32::NetworkManagement::IpHelper::{
        GetExtendedTcpTable, TCP_TABLE_OWNER_PID_ALL,
    };
    const INSUFFICIENT: u32 = 122;
    let mut size: u32 = 0;
    for _ in 0..6 {
        let words = (size as usize).div_ceil(4) + 1024;
        let mut buf = vec![0u32; words];
        let mut bytes = (words * 4) as u32;
        let r = unsafe {
            GetExtendedTcpTable(
                buf.as_mut_ptr().cast(),
                &mut bytes,
                0,
                family,
                TCP_TABLE_OWNER_PID_ALL,
                0,
            )
        };
        match r {
            0 => return Some(buf),
            INSUFFICIENT => size = bytes + 4096,
            _ => return None,
        }
    }
    None
}

/// The process that owns the peer end of a connection to the proxy: the row of the TCP table whose local side is
/// the peer's address and port and whose remote side is the proxy's port.
fn owner_pid(peer: SocketAddr, proxy_port: u16) -> Option<u32> {
    use windows_sys::Win32::NetworkManagement::IpHelper::{
        MIB_TCP6ROW_OWNER_PID, MIB_TCPROW_OWNER_PID,
    };
    use windows_sys::Win32::Networking::WinSock::{AF_INET, AF_INET6};
    let port_of = |dw: u32| u16::from_be((dw & 0xffff) as u16);
    match peer.ip() {
        IpAddr::V4(ip) => {
            let table = tcp_table(AF_INET as u32)?;
            let n = table[0] as usize;
            let row_words = std::mem::size_of::<MIB_TCPROW_OWNER_PID>() / 4;
            let base = table.as_ptr().wrapping_add(1) as *const MIB_TCPROW_OWNER_PID;
            for i in 0..n.min((table.len() - 1) / row_words) {
                let row = unsafe { base.add(i).read_unaligned() };
                if Ipv4Addr::from(row.dwLocalAddr.to_ne_bytes()) == ip
                    && port_of(row.dwLocalPort) == peer.port()
                    && port_of(row.dwRemotePort) == proxy_port
                    && row.dwOwningPid != 0
                {
                    return Some(row.dwOwningPid);
                }
            }
            None
        }
        IpAddr::V6(ip) => {
            let table = tcp_table(AF_INET6 as u32)?;
            let n = table[0] as usize;
            let row_words = std::mem::size_of::<MIB_TCP6ROW_OWNER_PID>() / 4;
            let base = table.as_ptr().wrapping_add(1) as *const MIB_TCP6ROW_OWNER_PID;
            for i in 0..n.min((table.len() - 1) / row_words) {
                let row = unsafe { base.add(i).read_unaligned() };
                if Ipv6Addr::from(row.ucLocalAddr) == ip
                    && port_of(row.dwLocalPort) == peer.port()
                    && port_of(row.dwRemotePort) == proxy_port
                    && row.dwOwningPid != 0
                {
                    return Some(row.dwOwningPid);
                }
            }
            None
        }
    }
}

#[cfg(test)]
mod tests;

/// When a process started (its creation time, in 100 ns units): with its id, what tells it from a later process given
/// the same id. `None` when it is gone or cannot be read.
fn process_start(pid: u32) -> Option<u64> {
    use windows_sys::Win32::Foundation::{CloseHandle, FILETIME};
    use windows_sys::Win32::System::Threading::{
        GetProcessTimes, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION,
    };
    // SAFETY: a handle opened here is closed here; the times are written into locals.
    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if handle.is_null() {
            return None;
        }
        let zero = FILETIME {
            dwLowDateTime: 0,
            dwHighDateTime: 0,
        };
        let (mut created, mut exited, mut kernel, mut user) = (zero, zero, zero, zero);
        let ok = GetProcessTimes(handle, &mut created, &mut exited, &mut kernel, &mut user);
        CloseHandle(handle);
        (ok != 0)
            .then(|| (u64::from(created.dwHighDateTime) << 32) | u64::from(created.dwLowDateTime))
    }
}
