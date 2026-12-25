use super::*;
use std::sync::LazyLock;

// ───────────────────────────── the host's marks ─────────────────────────────

/// The marks of every proxy the tests start (as the host keeps one table): each test's server has a port of its own,
/// so their addresses never meet.
static STARTS: LazyLock<Arc<Mutex<Starts>>> = LazyLock::new(Arc::default);
static NAVIGATION: AtomicU64 = AtomicU64::new(1);

/// The host marks a load it starts, as `NavigationStarting` does: a navigation of its own.
fn mark(url: &str, starter: Starter) -> u64 {
    let navigation = NAVIGATION.fetch_add(1, Ordering::SeqCst);
    STARTS
        .lock()
        .unwrap()
        .mark(url, starter, "tab", navigation, None);
    navigation
}

/// A hop of a redirect of the navigation `navigation`, in tab `tab`, whose chain began at `first`.
fn mark_hop(url: &str, starter: Starter, tab: &str, navigation: u64, first: &str) {
    STARTS
        .lock()
        .unwrap()
        .mark(url, starter, tab, navigation, Some(first));
}

/// A load of tab `tab`'s own navigation (not the shared test tab).
fn mark_in(url: &str, starter: Starter, tab: &str) -> u64 {
    let navigation = NAVIGATION.fetch_add(1, Ordering::SeqCst);
    STARTS
        .lock()
        .unwrap()
        .mark(url, starter, tab, navigation, None);
    navigation
}

/// The person's own load of `url` (an address they typed, a click of theirs), marked by the host, then sent.
fn person_get(proxy: u16, url: &str) -> String {
    mark(url, Starter::Person);
    get(proxy, url, PERSON)
}

// ───────────────────────────── stand-ins ─────────────────────────────

/// A server that records the first bytes of each connection (a request head, or the start of a TLS hello) and
/// answers `101` to an upgrade, `200 ok` to anything else, then closes.
struct Server {
    port: u16,
    seen: Arc<Mutex<Vec<String>>>,
}

impl Server {
    fn seen(&self) -> Vec<String> {
        thread::sleep(Duration::from_millis(100));
        self.seen.lock().unwrap().clone()
    }
}

fn server() -> Server {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let seen = Arc::new(Mutex::new(Vec::new()));
    let log = seen.clone();
    thread::spawn(move || {
        for conn in listener.incoming() {
            let Ok(mut c) = conn else { continue };
            let log = log.clone();
            thread::spawn(move || {
                let _ = c.set_read_timeout(Some(Duration::from_secs(5)));
                let mut buf = Vec::new();
                let mut tmp = [0u8; 4096];
                loop {
                    let n = match c.read(&mut tmp) {
                        Ok(0) | Err(_) => break,
                        Ok(n) => n,
                    };
                    buf.extend_from_slice(&tmp[..n]);
                    if buf[0] == 0x16 || find_head_end(&buf).is_some() {
                        break;
                    }
                }
                if buf.is_empty() {
                    return;
                }
                let text = String::from_utf8_lossy(&buf).to_string();
                log.lock().unwrap().push(text.clone());
                if buf[0] == 0x16 {
                    return;
                }
                let reply = if text.to_ascii_lowercase().contains("upgrade: websocket") {
                    "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n"
                } else {
                    "HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok"
                };
                let _ = c.write_all(reply.as_bytes());
            });
        }
    });
    Server { port, seen }
}

struct Fx {
    proxy: ProxyHandle,
    srv: Server,
    app_ports: Arc<RwLock<HashSet<u16>>>,
    tls: Arc<RwLock<HashSet<(String, u16)>>>,
    pids: Arc<RwLock<HashSet<u32>>>,
}

fn config(pids: HashSet<u32>) -> ProxyConfig {
    ProxyConfig {
        app_ports: Arc::default(),
        tls_local_allowed: Arc::default(),
        browser_pids: Arc::new(RwLock::new(pids)),
        starts: STARTS.clone(),
    }
}

fn fx_with(pids: HashSet<u32>) -> Fx {
    let cfg = config(pids);
    let resolver: TestResolver = Arc::new(|h| {
        let lo = IpAddr::V4(Ipv4Addr::LOCALHOST);
        match h {
            // A site on the internet (served by the test's own server) and the names that stand for it.
            "public.test" | "bypassed.test" => Some((lo, false)),
            // A name that points at this PC.
            "rebind.test" => Some((lo, is_local_ip(lo))),
            _ => None,
        }
    });
    let proxy = start_with_resolver(cfg.clone(), resolver).unwrap();
    Fx {
        proxy,
        srv: server(),
        app_ports: cfg.app_ports,
        tls: cfg.tls_local_allowed,
        pids: cfg.browser_pids,
    }
}

fn fx() -> Fx {
    fx_with(HashSet::from([std::process::id()]))
}

fn read_all(s: &mut TcpStream) -> String {
    let _ = s.set_read_timeout(Some(Duration::from_secs(5)));
    let mut out = Vec::new();
    let mut tmp = [0u8; 4096];
    loop {
        match s.read(&mut tmp) {
            Ok(0) | Err(_) => break,
            Ok(n) => out.extend_from_slice(&tmp[..n]),
        }
    }
    String::from_utf8_lossy(&out).to_string()
}

/// A plain absolute-form request through the proxy; the whole answer.
fn get(proxy: u16, url: &str, headers: &[(&str, &str)]) -> String {
    let mut s = TcpStream::connect(("127.0.0.1", proxy)).unwrap();
    let mut req = format!("GET {url} HTTP/1.1\r\nHost: x\r\n");
    for (n, v) in headers {
        req.push_str(&format!("{n}: {v}\r\n"));
    }
    req.push_str("\r\n");
    let _ = s.write_all(req.as_bytes());
    read_all(&mut s)
}

/// CONNECT, then (when the proxy answers 200) `first` into the tunnel; the answer and whatever came back.
fn tunnel_through(proxy: u16, authority: &str, first: &[u8]) -> String {
    let mut s = TcpStream::connect(("127.0.0.1", proxy)).unwrap();
    let _ = s
        .write_all(format!("CONNECT {authority} HTTP/1.1\r\nHost: {authority}\r\n\r\n").as_bytes());
    let _ = s.set_read_timeout(Some(Duration::from_secs(5)));
    let mut head = Vec::new();
    let mut tmp = [0u8; 1];
    while find_head_end(&head).is_none() {
        match s.read(&mut tmp) {
            Ok(0) | Err(_) => break,
            Ok(_) => head.push(tmp[0]),
        }
    }
    let mut out = String::from_utf8_lossy(&head).to_string();
    if out.starts_with("HTTP/1.1 200") {
        let _ = s.write_all(first);
    }
    out.push_str(&read_all(&mut s));
    out
}

/// The person's own top-level navigation: the address bar, or the app's `navigate`.
const PERSON: &[(&str, &str)] = &[
    ("Sec-Fetch-Site", "none"),
    ("Sec-Fetch-Mode", "navigate"),
    ("Sec-Fetch-Dest", "document"),
];

fn local_headers() -> Vec<Vec<(&'static str, &'static str)>> {
    vec![
        vec![("Origin", "http://localhost:3000")],
        vec![("Referer", "http://127.0.0.1:5173/page")],
        vec![
            ("Sec-Fetch-Site", "none"),
            ("Sec-Fetch-Mode", "navigate"),
            ("Sec-Fetch-Dest", "document"),
        ],
    ]
}

fn public_headers() -> Vec<Vec<(&'static str, &'static str)>> {
    vec![
        vec![("Origin", "http://public.test")],
        vec![
            ("Origin", "https://public.test:8443"),
            ("Sec-Fetch-Site", "none"),
        ],
        vec![("Origin", "null")],
        vec![("Referer", "http://public.test/page")],
        vec![],
        vec![
            ("Sec-Fetch-Mode", "no-cors"),
            ("Sec-Fetch-Dest", "image"),
            ("Sec-Fetch-Site", "cross-site"),
        ],
        vec![
            ("Sec-Fetch-Mode", "navigate"),
            ("Sec-Fetch-Dest", "iframe"),
            ("Sec-Fetch-Site", "cross-site"),
        ],
        // A public page's link, `location =` or `window.open` to a local address.
        vec![
            ("Sec-Fetch-Mode", "navigate"),
            ("Sec-Fetch-Dest", "document"),
            ("Sec-Fetch-Site", "cross-site"),
            ("Referer", "https://public.test/"),
        ],
        // The same with no referrer: never the person's.
        vec![
            ("Sec-Fetch-Mode", "navigate"),
            ("Sec-Fetch-Dest", "document"),
            ("Sec-Fetch-Site", "cross-site"),
        ],
        // `same-site` is no proof: a public `example.test` and a local `lan.example.test` are one site.
        vec![("Sec-Fetch-Site", "same-site")],
        vec![("Sec-Fetch-Site", "none")],
    ]
}

// ───────────────────────────── the guard, end to end ─────────────────────────────

#[test]
fn a_local_page_reaches_a_local_server() {
    let f = fx();
    let url = format!("http://localhost:{}/x?y=1", f.srv.port);
    // The third of them is the person's own load, which the host marked.
    mark(&url, Starter::Person);
    for h in local_headers() {
        let r = get(f.proxy.port, &url, &h);
        assert!(
            r.starts_with("HTTP/1.1 200") && r.ends_with("ok"),
            "{h:?} -> {r}"
        );
    }
    let seen = f.srv.seen();
    assert_eq!(seen.len(), local_headers().len());
    let first = &seen[0];
    assert!(first.starts_with("GET /x?y=1 HTTP/1.1\r\n"), "{first}");
    assert!(
        first.contains(&format!("Host: localhost:{}\r\n", f.srv.port)),
        "{first}"
    );
    assert!(first.contains("Connection: close\r\n"), "{first}");
    assert!(!first.contains("Proxy-"), "{first}");
}

#[test]
fn a_page_on_the_internet_reaches_nothing_local() {
    let f = fx();
    let before = counters().refused;
    for target in [
        format!("http://localhost:{}/", f.srv.port),
        format!("http://127.0.0.1:{}/", f.srv.port),
    ] {
        for h in public_headers() {
            let r = get(f.proxy.port, &target, &h);
            assert!(r.starts_with("HTTP/1.1 403"), "{h:?} -> {r}");
            assert!(r.contains("Content-Type: text/html"), "{r}");
            assert!(r.contains("Refused by dummyPlane's browser guard"), "{r}");
        }
    }
    assert!(f.srv.seen().is_empty());
    assert!(counters().refused >= before + 14);
}

#[test]
fn the_apps_own_ports_are_refused_even_to_a_local_page() {
    let f = fx();
    f.app_ports.write().unwrap().insert(f.srv.port);
    let r = get(
        f.proxy.port,
        &format!("http://localhost:{}/", f.srv.port),
        &[("Origin", "http://localhost:3000")],
    );
    assert!(r.starts_with("HTTP/1.1 403"), "{r}");
    // A tunnel: the refusal comes before any 200.
    let r = tunnel_through(
        f.proxy.port,
        &format!("localhost:{}", f.srv.port),
        b"GET / HTTP/1.1\r\nOrigin: http://localhost:3000\r\n\r\n",
    );
    assert!(r.starts_with("HTTP/1.1 403"), "{r}");
    assert!(!r.contains("200 Connection Established"), "{r}");
    assert!(f.srv.seen().is_empty());
}

#[test]
fn a_websocket_upgrade_in_a_tunnel_follows_the_same_rule() {
    let f = fx();
    let target = format!("localhost:{}", f.srv.port);
    let upgrade = |origin: &str| {
        format!(
            "GET /ws HTTP/1.1\r\nHost: {target}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nOrigin: {origin}\r\n\r\n"
        )
    };
    let r = tunnel_through(
        f.proxy.port,
        &target,
        upgrade("http://public.test").as_bytes(),
    );
    assert!(r.starts_with("HTTP/1.1 200 Connection Established"), "{r}");
    assert!(r.contains("403 Forbidden"), "{r}");
    assert!(!r.contains("101"), "{r}");
    assert!(f.srv.seen().is_empty());

    let r = tunnel_through(
        f.proxy.port,
        &target,
        upgrade("http://localhost:3000").as_bytes(),
    );
    assert!(r.contains("101 Switching Protocols"), "{r}");
    assert_eq!(f.srv.seen().len(), 1);
    assert!(f.srv.seen()[0].starts_with("GET /ws HTTP/1.1"));
}

#[test]
fn tls_to_a_local_address_passes_only_for_a_page_the_profile_opened() {
    let f = fx();
    let hello = [0x16u8, 0x03, 0x01, 0x00, 0x05, 1, 2, 3, 4, 5];
    let target = format!("localhost:{}", f.srv.port);
    let r = tunnel_through(f.proxy.port, &target, &hello);
    assert_eq!(
        r, "HTTP/1.1 200 Connection Established\r\n\r\n",
        "closed, nothing came back"
    );
    assert!(f.srv.seen().is_empty());

    f.tls
        .write()
        .unwrap()
        .insert(("localhost".into(), f.srv.port));
    let _ = tunnel_through(f.proxy.port, &target, &hello);
    let seen = f.srv.seen();
    assert_eq!(seen.len(), 1);
    assert!(
        seen[0].starts_with('\u{16}'),
        "the hello reached the server"
    );

    // Another port of the same host is not covered.
    let other = server();
    let r = tunnel_through(f.proxy.port, &format!("localhost:{}", other.port), &hello);
    assert_eq!(r, "HTTP/1.1 200 Connection Established\r\n\r\n");
    assert!(other.seen().is_empty());
}

#[test]
fn a_name_that_rebinds_to_this_pc_is_local() {
    let f = fx();
    let url = format!("http://rebind.test:{}/", f.srv.port);
    for h in [
        vec![("Origin", "http://public.test")],
        vec![("Referer", "http://public.test/")],
        vec![],
    ] {
        let r = get(f.proxy.port, &url, &h);
        assert!(r.starts_with("HTTP/1.1 403"), "{h:?} -> {r}");
    }
    let r = tunnel_through(
        f.proxy.port,
        &format!("rebind.test:{}", f.srv.port),
        b"GET / HTTP/1.1\r\nOrigin: http://public.test\r\n\r\n",
    );
    assert!(r.contains("403 Forbidden"), "{r}");
    assert!(f.srv.seen().is_empty());
    // The person opening it is allowed, as for any local address.
    let r = person_get(f.proxy.port, &url);
    assert!(r.starts_with("HTTP/1.1 200"), "{r}");
}

#[test]
fn a_public_destination_is_tunnelled_and_forwarded() {
    let f = fx();
    // A page asking from nowhere in particular: the guard does not look at public destinations.
    let r = tunnel_through(
        f.proxy.port,
        &format!("public.test:{}", f.srv.port),
        b"GET /t HTTP/1.1\r\nHost: public.test\r\n\r\n",
    );
    assert!(
        r.starts_with("HTTP/1.1 200 Connection Established\r\n\r\n"),
        "{r}"
    );
    assert!(r.ends_with("ok"), "{r}");

    let r = get(
        f.proxy.port,
        &format!("http://public.test:{}/a?b=2", f.srv.port),
        &[("Accept", "*/*")],
    );
    assert!(r.starts_with("HTTP/1.1 200 OK"), "{r}");
    assert!(r.contains("Connection: close"), "{r}");
    assert!(r.ends_with("ok"), "{r}");
    let seen = f.srv.seen();
    assert_eq!(seen.len(), 2);
    assert!(seen[0].starts_with("GET /t HTTP/1.1"));
    assert!(
        seen[1].starts_with("GET /a?b=2 HTTP/1.1\r\n"),
        "{}",
        seen[1]
    );
    assert!(seen[1].contains(&format!("Host: public.test:{}\r\n", f.srv.port)));
    assert!(seen[1].contains("Accept: */*"));
    assert!(counters().allowed >= 2);
}

#[test]
fn a_post_body_goes_through() {
    let f = fx();
    let echo = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = echo.local_addr().unwrap().port();
    let got = Arc::new(Mutex::new(String::new()));
    let g = got.clone();
    thread::spawn(move || {
        let (mut c, _) = echo.accept().unwrap();
        let mut buf = Vec::new();
        let mut tmp = [0u8; 1024];
        while !String::from_utf8_lossy(&buf).ends_with("hello body") {
            match c.read(&mut tmp) {
                Ok(0) | Err(_) => break,
                Ok(n) => buf.extend_from_slice(&tmp[..n]),
            }
        }
        *g.lock().unwrap() = String::from_utf8_lossy(&buf).to_string();
        let _ = c.write_all(
            b"HTTP/1.1 201 Created\r\nContent-Length: 3\r\nConnection: close\r\n\r\nyes",
        );
    });
    let mut s = TcpStream::connect(("127.0.0.1", f.proxy.port)).unwrap();
    let req = format!(
        "POST http://public.test:{port}/up HTTP/1.1\r\nHost: x\r\nContent-Length: 10\r\n\r\nhello body"
    );
    s.write_all(req.as_bytes()).unwrap();
    let r = read_all(&mut s);
    assert!(r.starts_with("HTTP/1.1 201 Created"), "{r}");
    assert!(r.ends_with("yes"), "{r}");
    let sent = got.lock().unwrap().clone();
    assert!(
        sent.starts_with("POST /up HTTP/1.1\r\n") && sent.ends_with("\r\n\r\nhello body"),
        "{sent}"
    );
}

#[test]
fn a_client_that_is_not_the_browser_is_refused() {
    let f = fx_with(HashSet::from([u32::MAX - 1]));
    let before = counters().refused;
    let r = person_get(f.proxy.port, &format!("http://public.test:{}/", f.srv.port));
    assert_eq!(r, "", "closed without an answer");
    let r = tunnel_through(
        f.proxy.port,
        &format!("public.test:{}", f.srv.port),
        b"GET / HTTP/1.1\r\n\r\n",
    );
    assert_eq!(r, "");
    assert!(f.srv.seen().is_empty());
    assert!(counters().refused >= before + 2);
    // Told to the proxy later, the same process passes (after the short memory of the refusal).
    f.pids.write().unwrap().insert(std::process::id());
    thread::sleep(PID_NO_TTL + Duration::from_millis(100));
    let r = get(
        f.proxy.port,
        &format!("http://public.test:{}/", f.srv.port),
        &[],
    );
    assert!(r.starts_with("HTTP/1.1 200"), "{r}");
}

#[test]
fn a_descendant_of_the_browser_is_the_browser() {
    let parent = parent_map()
        .get(&std::process::id())
        .copied()
        .expect("the test process has a parent");
    let f = fx_with(HashSet::from([parent]));
    let r = get(
        f.proxy.port,
        &format!("http://public.test:{}/", f.srv.port),
        &[],
    );
    assert!(
        r.starts_with("HTTP/1.1 200"),
        "a child of the listed process: {r}"
    );
}

#[test]
fn a_request_that_is_not_a_proxy_request_is_refused() {
    let f = fx();
    let r = get(f.proxy.port, "/just/a/path", &[]);
    assert!(r.starts_with("HTTP/1.1 400"), "{r}");
    let r = get(f.proxy.port, "https://public.test/", &[]);
    assert!(r.starts_with("HTTP/1.1 400"), "{r}");
}

#[test]
fn the_supervisor_listens_again_on_the_same_port() {
    let f = fx();
    let port = f.proxy.port;
    assert!(f.proxy.is_up());
    let failures = counters().failures;
    f.proxy.shared.fail_listener.store(true, Ordering::Relaxed);
    let _ = TcpStream::connect(("127.0.0.1", port)); // wakes accept, which then "fails"
    let until = Instant::now() + Duration::from_secs(10);
    while counters().failures == failures && Instant::now() < until {
        thread::sleep(Duration::from_millis(10));
    }
    assert!(counters().failures > failures, "the failure was counted");
    while !f.proxy.is_up() && Instant::now() < until {
        thread::sleep(Duration::from_millis(20));
    }
    assert!(f.proxy.is_up());
    assert_eq!(f.proxy.port, port);
    let r = person_get(port, &format!("http://localhost:{}/", f.srv.port));
    assert!(r.starts_with("HTTP/1.1 200"), "{r}");
}

#[test]
fn the_public_start_works_and_dropping_it_closes_the_port() {
    let srv = server();
    let h = start(config(HashSet::from([std::process::id()]))).unwrap();
    let port = h.port;
    let r = person_get(port, &format!("http://127.0.0.1:{}/", srv.port));
    assert!(r.starts_with("HTTP/1.1 200"), "{r}");
    drop(h);
    assert!(
        TcpStream::connect_timeout(
            &SocketAddr::from((Ipv4Addr::LOCALHOST, port)),
            Duration::from_millis(500)
        )
        .is_err()
    );
}

// ───────────────────────────── the PC's own proxy ─────────────────────────────

fn chained(port: u16) -> Arc<Upstream> {
    let hp = HostPort {
        host: "127.0.0.1".into(),
        port,
    };
    Arc::new(Upstream {
        status: UpstreamStatus::Chained,
        http: Some(hp.clone()),
        https: Some(hp),
        bypass: vec!["bypassed.test".into()],
        bypass_local: false,
    })
}

#[test]
fn public_traffic_is_chained_through_a_manual_proxy() {
    let f = fx();
    let up = server();
    *f.proxy.shared.upstream_fixed.lock().unwrap() = Some(chained(up.port));
    assert_eq!(f.proxy.upstream_status(), UpstreamStatus::Chained);

    let r = get(f.proxy.port, "http://public.test:81/a", &[]);
    assert!(r.starts_with("HTTP/1.1 200"), "{r}");
    let r = tunnel_through(f.proxy.port, "public.test:443", b"hello");
    assert!(r.starts_with("HTTP/1.1 200 Connection Established"), "{r}");
    let seen = up.seen();
    assert!(
        seen[0].starts_with("GET http://public.test:81/a HTTP/1.1\r\n"),
        "{}",
        seen[0]
    );
    assert!(
        seen[1].starts_with("CONNECT public.test:443 HTTP/1.1\r\n"),
        "{}",
        seen[1]
    );

    // The bypass list is honoured; a local destination is never chained.
    let r = get(
        f.proxy.port,
        &format!("http://bypassed.test:{}/", f.srv.port),
        &[],
    );
    assert!(r.starts_with("HTTP/1.1 200"), "{r}");
    let r = person_get(f.proxy.port, &format!("http://localhost:{}/", f.srv.port));
    assert!(r.starts_with("HTTP/1.1 200"), "{r}");
    assert_eq!(f.srv.seen().len(), 2);
    assert_eq!(up.seen().len(), 2);
}

#[test]
fn a_refusal_of_the_pcs_proxy_is_a_bad_gateway() {
    let f = fx();
    let closed = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = closed.local_addr().unwrap().port();
    drop(closed);
    *f.proxy.shared.upstream_fixed.lock().unwrap() = Some(chained(port));
    let r = tunnel_through(f.proxy.port, "public.test:443", b"");
    assert!(r.starts_with("HTTP/1.1 502"), "{r}");
}

#[test]
fn proxy_strings_of_the_system_setting() {
    let hp = |h: &str, p: u16| {
        Some(HostPort {
            host: h.into(),
            port: p,
        })
    };
    assert_eq!(
        parse_proxy_servers("http=a:1;https=b:2"),
        (hp("a", 1), hp("b", 2))
    );
    assert_eq!(parse_proxy_servers("a:1"), (hp("a", 1), hp("a", 1)));
    assert_eq!(parse_proxy_servers("http=a:1"), (hp("a", 1), None));
    assert_eq!(parse_proxy_servers("https=b:2"), (None, hp("b", 2)));
    assert_eq!(
        parse_proxy_servers("socks=s:1080;http=h:3128"),
        (hp("h", 3128), None)
    );
    assert_eq!(
        parse_proxy_servers("http=a:1 https=b:2"),
        (hp("a", 1), hp("b", 2))
    );
    assert_eq!(
        parse_proxy_servers("http://Proxy.Corp:8080"),
        (hp("proxy.corp", 8080), hp("proxy.corp", 8080))
    );
    assert_eq!(parse_proxy_servers("a"), (hp("a", 80), hp("a", 80)));
    assert_eq!(
        parse_proxy_servers("[::1]:3128"),
        (hp("::1", 3128), hp("::1", 3128))
    );
    assert_eq!(parse_proxy_servers(""), (None, None));
    assert_eq!(parse_proxy_servers("socks=s:1080"), (None, None));
}

#[test]
fn the_setting_becomes_chained_unsupported_or_direct() {
    let u = upstream_from("a:1", "<local>;*.corp.com;10.*;https://x.org:8443", false);
    assert_eq!(u.status, UpstreamStatus::Chained);
    assert!(u.bypass_local);
    assert_eq!(u.bypass, ["*.corp.com", "10.*", "x.org"]);
    assert!(u.proxy_for("example.org", true).is_some());
    assert!(u.proxy_for("x.corp.com", true).is_none());
    assert!(u.proxy_for("10.2.3.4", false).is_none());
    assert!(u.proxy_for("intranet", false).is_none());
    assert!(u.proxy_for("x.org", false).is_none());
    assert!(
        u.proxy_for("corp.com", false).is_some(),
        "*.corp.com needs a dot"
    );
    // A manual proxy wins over a PAC url.
    assert_eq!(
        upstream_from("a:1", "", true).status,
        UpstreamStatus::Chained
    );
    let pac = upstream_from("", "", true);
    assert_eq!(pac.status, UpstreamStatus::Unsupported);
    assert!(
        pac.proxy_for("example.org", true).is_none(),
        "public traffic goes direct"
    );
    assert_eq!(upstream_from("", "", false).status, UpstreamStatus::Direct);
    assert_eq!(
        upstream_from("socks=s:1", "", false).status,
        UpstreamStatus::Direct
    );
}

#[test]
fn globs() {
    assert!(glob("*.corp.com", "a.corp.com"));
    assert!(glob("10.*", "10.1.2.3"));
    assert!(glob("a*c", "abbbc"));
    assert!(glob("*", "anything"));
    assert!(glob("exact.com", "exact.com"));
    assert!(!glob("exact.com", "xexact.com"));
    assert!(!glob("*.corp.com", "corp.com"));
    assert!(!glob("a*c", "abd"));
}

#[test]
fn the_system_setting_can_be_read() {
    // Whatever this PC has set, reading it works and gives one of the three answers.
    let s = upstream_status();
    assert!(matches!(
        s,
        UpstreamStatus::Direct | UpstreamStatus::Chained | UpstreamStatus::Unsupported
    ));
}

// ───────────────────────────── pieces ─────────────────────────────

#[test]
fn which_addresses_are_local() {
    let local = [
        "127.0.0.1",
        "127.255.255.254",
        "10.1.2.3",
        "10.255.255.255",
        "172.16.0.1",
        "172.31.255.255",
        "192.168.1.1",
        "169.254.1.1",
        "100.64.0.1",
        "100.127.255.255",
        "0.0.0.0",
        "0.1.2.3",
        "::",
        "::1",
        "fc00::1",
        "fd12:3456::1",
        "fe80::1",
        "febf::1",
        "::ffff:127.0.0.1",
        "::ffff:10.0.0.1",
        "::ffff:192.168.0.1",
        "::ffff:169.254.0.1",
        "64:ff9b::7f00:1",
        "::7f00:1",
        // 6to4 judged by the IPv4 address inside (127.0.0.1, 192.168.1.1, 0.0.0.0), and the local-use NAT64 prefix.
        "2002:7f00:1::1",
        "2002:c0a8:101::1",
        "2002::1",
        "64:ff9b:1::1",
        "64:ff9b:1:abcd::7f00:1",
    ];
    let public = [
        "8.8.8.8",
        "1.1.1.1",
        "172.15.255.255",
        "172.32.0.1",
        "100.63.255.255",
        "100.128.0.1",
        "169.253.1.1",
        "192.169.1.1",
        "192.167.1.1",
        "11.0.0.1",
        "126.255.255.255",
        "128.0.0.1",
        "2001:4860:4860::8888",
        "2606:4700::1111",
        "fec0::1",
        "fb00::1",
        "fe00::1",
        "::ffff:8.8.8.8",
        "64:ff9b::808:808",
        "2002:808:808::1",
        "64:ff9b:2::1",
    ];
    for a in local {
        assert!(is_local_ip(a.parse().unwrap()), "{a} is local");
    }
    for a in public {
        assert!(!is_local_ip(a.parse().unwrap()), "{a} is public");
    }
}

#[test]
fn names_are_resolved_here_and_the_checked_address_is_the_one_used() {
    let no_dns = |_: &str, _: u16| -> io::Result<Vec<IpAddr>> { panic!("no lookup for this") };
    for h in ["localhost", "app.localhost", "127.0.0.1", "10.0.0.5", "::1"] {
        let d = resolve_with(h, 80, &no_dns).unwrap();
        assert!(d.local, "{h}");
    }
    let d = resolve_with("8.8.8.8", 443, &no_dns).unwrap();
    assert!(!d.local);
    assert_eq!(d.addrs, ["8.8.8.8:443".parse().unwrap()]);

    let ip = |s: &str| s.parse::<IpAddr>().unwrap();
    // One local address among public ones: public, and the local one is never connected to.
    let mixed = |_: &str, _: u16| Ok(vec![ip("8.8.8.8"), ip("127.0.0.1")]);
    let d = resolve_with("sneaky.example", 3000, &mixed).unwrap();
    assert!(!d.local);
    assert_eq!(d.addrs, ["8.8.8.8:3000".parse().unwrap()]);

    let public = |_: &str, _: u16| Ok(vec![ip("93.184.216.34"), ip("2606:2800:220:1::1")]);
    let d = resolve_with("example.org", 443, &public).unwrap();
    assert!(!d.local);
    assert_eq!(d.addrs.len(), 2);

    let none = |_: &str, _: u16| -> io::Result<Vec<IpAddr>> { Ok(vec![]) };
    assert!(resolve_with("empty.example", 80, &none).is_err());
    assert!(resolve_with("", 80, &no_dns).is_err());
}

#[test]
fn hosts_and_ports_in_urls() {
    assert_eq!(
        url_host("http://localhost:3000").as_deref(),
        Some("localhost")
    );
    assert_eq!(
        url_host("https://User:pw@Example.COM./a/b?c#d").as_deref(),
        Some("example.com")
    );
    assert_eq!(url_host("http://[::1]:8080/x").as_deref(), Some("::1"));
    assert_eq!(url_host("http://host?x=1").as_deref(), Some("host"));
    assert_eq!(url_host("null"), None);
    assert_eq!(url_host("http:///x"), None);

    let some = |h: &str, p: u16| Some((h.to_string(), p));
    assert_eq!(
        split_host_port("example.com:443", None),
        some("example.com", 443)
    );
    assert_eq!(split_host_port("[::1]:8080", None), some("::1", 8080));
    assert_eq!(
        split_host_port("example.com", Some(80)),
        some("example.com", 80)
    );
    assert_eq!(split_host_port("[::1]", Some(80)), some("::1", 80));
    assert_eq!(split_host_port("example.com", None), None);
    assert_eq!(split_host_port("example.com:0", None), None);
    assert_eq!(split_host_port("example.com:99999", None), None);
    assert_eq!(split_host_port(":80", None), None);
    assert_eq!(split_host_port("::1", None), None);
}

#[test]
fn heads() {
    let raw = b"GET http://a/ HTTP/1.1\r\nHost: a\r\nOrigin:  http://b \r\nX-Y: z:w\r\n\r\nBODY";
    let end = find_head_end(raw).unwrap();
    assert_eq!(&raw[end..], b"BODY");
    let h = parse_head(&raw[..end]).unwrap();
    assert_eq!(h.start, "GET http://a/ HTTP/1.1");
    assert_eq!(h.get("origin"), Some("http://b"));
    assert_eq!(h.get("ORIGIN"), Some("http://b"));
    assert_eq!(h.get("x-y"), Some("z:w"));
    assert_eq!(h.get("nope"), None);
    assert!(find_head_end(b"GET / HTTP/1.1\r\nHost: a\r\n").is_none());
}

#[test]
fn ancestors_are_followed_without_looping() {
    let set = HashSet::from([1u32]);
    let parents: HashMap<u32, u32> =
        HashMap::from([(5, 4), (4, 3), (3, 1), (1, 0), (8, 9), (9, 8), (10, 11)]);
    let up = |p: u32| parents.get(&p).copied();
    assert!(reaches(1, &set, &up));
    assert!(reaches(5, &set, &up));
    assert!(!reaches(8, &set, &up), "a loop of parents ends");
    assert!(!reaches(10, &set, &up));
    assert!(!reaches(77, &set, &up));
    assert!(!reaches(0, &HashSet::from([0u32]), &up), "pid 0 is nobody");
}

#[test]
fn the_owner_of_a_local_connection_is_found_in_the_tcp_table() {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = l.local_addr().unwrap().port();
    let client = TcpStream::connect(("127.0.0.1", port)).unwrap();
    let (_server_side, peer) = l.accept().unwrap();
    assert_eq!(client.local_addr().unwrap(), peer);
    assert_eq!(owner_pid(peer, port), Some(std::process::id()));
    assert_eq!(
        owner_pid(peer, port.wrapping_add(1)),
        None,
        "another proxy port: not this connection"
    );

    // The same through IPv6, where this PC has it.
    if let Ok(l6) = TcpListener::bind("[::1]:0") {
        let port6 = l6.local_addr().unwrap().port();
        let c6 = TcpStream::connect(("::1", port6)).unwrap();
        let (_s6, peer6) = l6.accept().unwrap();
        assert_eq!(c6.local_addr().unwrap(), peer6);
        assert_eq!(owner_pid(peer6, port6), Some(std::process::id()));
    }
}

#[test]
fn the_process_snapshot_lists_this_process() {
    let map = parent_map();
    assert!(map.contains_key(&std::process::id()));
}

#[test]
fn a_watcher_sees_the_guard_stop_and_listen_again() {
    let f = fx();
    let health = f.proxy.health();
    assert!(health.is_up());
    let until = Instant::now() + Duration::from_secs(10);
    health.break_listener();
    // Down for a moment (its accept loop ended), then up again on the same port.
    let mut seen_down = false;
    while Instant::now() < until {
        if !health.is_up() {
            seen_down = true;
        } else if seen_down {
            break;
        }
        thread::sleep(Duration::from_millis(2));
    }
    assert!(health.is_up(), "listens again");
    assert!(TcpStream::connect(("127.0.0.1", f.proxy.port)).is_ok());
    assert!(!health.stopped());
}

#[test]
fn a_stopped_guard_is_down_for_good() {
    let f = fx();
    let health = f.proxy.health();
    drop(f);
    assert!(health.stopped());
    assert!(!health.is_up());
}

// ───────────────────────────── names that move, navigations from public pages ─────────────────────────────

/// A name whose answer moves from a public address to this PC after its page loaded: the page's own requests (by
/// Referer or by Origin) are refused, and the local server sees nothing.
#[test]
fn a_name_that_moves_to_this_pc_after_its_page_loaded_reaches_nothing_local() {
    use std::sync::atomic::AtomicBool;
    let moved = Arc::new(AtomicBool::new(false));
    let flip = moved.clone();
    let resolver: TestResolver = Arc::new(move |h| {
        let lo = IpAddr::V4(Ipv4Addr::LOCALHOST);
        (h == "flip.test").then(|| (lo, flip.load(Ordering::SeqCst)))
    });
    let proxy = start_with_resolver(config(HashSet::from([std::process::id()])), resolver).unwrap();
    let srv = server();
    let page = format!("http://flip.test:{}/", srv.port);
    mark(&page, Starter::Person);
    let r = get(
        proxy.port,
        &page,
        &[
            ("Sec-Fetch-Site", "none"),
            ("Sec-Fetch-Mode", "navigate"),
            ("Sec-Fetch-Dest", "document"),
        ],
    );
    assert!(r.starts_with("HTTP/1.1 200"), "{r}");
    moved.store(true, Ordering::SeqCst);
    let secret = format!("http://flip.test:{}/secret", srv.port);
    let by_referer = get(proxy.port, &secret, &[("Referer", page.as_str())]);
    let by_origin = get(
        proxy.port,
        &secret,
        &[("Origin", page.trim_end_matches('/'))],
    );
    assert!(by_referer.starts_with("HTTP/1.1 403"), "{by_referer}");
    assert!(by_origin.starts_with("HTTP/1.1 403"), "{by_origin}");
    // A tunnel to it is refused the same way.
    let t = tunnel_through(
        proxy.port,
        &format!("flip.test:{}", srv.port),
        b"GET /secret HTTP/1.1\r\nHost: x\r\n\r\n",
    );
    assert!(t.starts_with("HTTP/1.1 403"), "{t}");
    assert_eq!(srv.seen().len(), 1, "only the page itself was served");
}

/// A public page sends the top frame to a local server (`location =`): stopped before it is sent.
#[test]
fn a_navigation_a_public_page_starts_to_a_local_address_is_stopped() {
    let f = fx();
    let url = format!("http://127.0.0.1:{}/delete?all=1", f.srv.port);
    for headers in [
        vec![
            ("Sec-Fetch-Site", "cross-site"),
            ("Sec-Fetch-Mode", "navigate"),
            ("Sec-Fetch-Dest", "document"),
            ("Referer", "https://public.test/"),
        ],
        vec![
            ("Sec-Fetch-Site", "cross-site"),
            ("Sec-Fetch-Mode", "navigate"),
            ("Sec-Fetch-Dest", "document"),
        ],
    ] {
        let r = get(f.proxy.port, &url, &headers);
        assert!(r.starts_with("HTTP/1.1 403"), "{headers:?} -> {r}");
    }
    assert!(f.srv.seen().is_empty());
    // The person's own: the address bar, marked by the host.
    mark(&url, Starter::Person);
    let r = get(
        f.proxy.port,
        &url,
        &[
            ("Sec-Fetch-Site", "none"),
            ("Sec-Fetch-Mode", "navigate"),
            ("Sec-Fetch-Dest", "document"),
        ],
    );
    assert!(r.starts_with("HTTP/1.1 200"), "{r}");
}

/// A process id used again by another process is another key: the cached yes is the first one's alone.
#[test]
fn a_process_is_known_by_its_id_and_its_start() {
    assert!(process_start(std::process::id()).is_some());
    assert_eq!(
        process_start(std::process::id()),
        process_start(std::process::id())
    );
    // An id no process has.
    assert_eq!(process_start(u32::MAX - 3), None);
}

/// The guard's refusal page asks for nothing at the address it stands at: no icon, nothing loaded, no referrer sent.
#[test]
fn the_refusal_page_asks_for_nothing_at_the_refused_address() {
    let f = fx();
    let url = format!("http://127.0.0.1:{}/x?y=1", f.srv.port);
    let r = get(
        f.proxy.port,
        &url,
        &[
            ("Sec-Fetch-Site", "cross-site"),
            ("Sec-Fetch-Mode", "navigate"),
            ("Sec-Fetch-Dest", "document"),
        ],
    );
    assert!(r.starts_with("HTTP/1.1 403"), "{r}");
    assert!(r.contains("<link rel=icon href=\"data:,\">"), "{r}");
    assert!(
        r.contains("Content-Security-Policy: sandbox; default-src 'none'"),
        "{r}"
    );
    assert!(r.contains("Referrer-Policy: no-referrer"), "{r}");
    assert!(f.srv.seen().is_empty());
}

// ───────────────────────────── the table of names is bounded ─────────────────────────────

fn kept(names: &mut Names, host: &str, first: bool) -> Option<bool> {
    match names.decide(host, first) {
        Kept::Verdict(v) => Some(v),
        Kept::Unkept => None,
    }
}

/// A full table makes no room, ever: a new name is not kept, local or public, and what it holds stays.
#[test]
fn a_full_table_makes_no_room() {
    let mut names = Names::new(8, 8);
    for i in 0..8 {
        assert_eq!(
            kept(&mut names, &format!("dev{i}.site{i}.test"), true),
            Some(true)
        );
    }
    // A ninth name, local at its first answer: not kept (and so refused at the proxy); none of the eight goes.
    assert_eq!(kept(&mut names, "dev.fresh.test", true), None);
    assert_eq!(names.verdict("dev.fresh.test"), None);
    assert_eq!(names.verdict("dev0.site0.test"), Some(true));
    assert_eq!(names.verdicts.len(), 8);
    for i in 0..100 {
        assert_eq!(
            kept(&mut names, &format!("m{i}.other{i}.test"), false),
            None
        );
    }
    assert_eq!(names.verdicts.len(), 8);
    assert!(names.verdicts.values().all(|local| *local));
}

/// THE INVARIANT, over random orders of lookups, floods and flips: a name's verdict is given only at its first lookup,
/// and only if it was kept then; it never changes. A name met unkept stays unkept for good, so a name gets a local
/// verdict only when its very first answer was local and it was kept at that moment. Checked against a model after
/// every single lookup, for many seeds, tables and shares.
#[test]
fn a_names_verdict_is_given_only_at_its_first_lookup_and_only_if_kept_then() {
    /// The test's own generator (xorshift), so a failing seed is told and can be run again.
    struct Dice(u64);
    impl Dice {
        fn next(&mut self) -> u64 {
            self.0 ^= self.0 << 13;
            self.0 ^= self.0 >> 7;
            self.0 ^= self.0 << 17;
            self.0
        }
        fn below(&mut self, n: u64) -> u64 {
            self.next() % n
        }
    }
    #[derive(Clone, Copy, PartialEq, Debug)]
    enum First {
        Kept(bool),
        Unkept,
    }
    for seed in 1..=300u64 {
        let mut dice = Dice(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1);
        let max = 1 + dice.below(40) as usize;
        let share = 1 + dice.below(12) as usize;
        let mut names = Names::new(max, share);
        // The model: what each name's first lookup gave, and its answer now (which flips at will).
        let mut first: HashMap<String, First> = HashMap::new();
        let mut answer: HashMap<String, bool> = HashMap::new();
        let mut per_domain: HashMap<String, usize> = HashMap::new();
        for step in 0..1_500 {
            let pick = dice.below(100);
            let host = if pick < 15 {
                // A flood: a fresh name of one of a few domains.
                format!("f{step}.d{}.test", dice.below(6))
            } else {
                // A name met before (or about to be), of the same few domains.
                format!("n{}.d{}.test", dice.below(30), dice.below(6))
            };
            if dice.below(4) == 0 || !answer.contains_key(&host) {
                // A flip, or a first answer: local or public at random.
                answer.insert(host.clone(), dice.below(2) == 0);
            }
            let now = answer[&host];
            let got = match names.decide(&host, now) {
                Kept::Verdict(v) => First::Kept(v),
                Kept::Unkept => First::Unkept,
            };
            let domain = domain_of(&host);
            match first.get(&host).copied() {
                None => {
                    let room = first
                        .values()
                        .filter(|f| matches!(f, First::Kept(_)))
                        .count()
                        < max
                        && per_domain.get(&domain).copied().unwrap_or(0) < share;
                    let expected = if room {
                        First::Kept(now)
                    } else {
                        First::Unkept
                    };
                    assert_eq!(
                        got, expected,
                        "seed {seed} step {step} {host}: its first lookup"
                    );
                    if room {
                        *per_domain.entry(domain).or_insert(0) += 1;
                    }
                    first.insert(host.clone(), got);
                }
                Some(before) => {
                    assert_eq!(
                        got, before,
                        "seed {seed} step {step} {host}: a later lookup changed its verdict"
                    );
                }
            }
            // A local verdict only ever comes from a first answer that was local, kept at that moment.
            if got == First::Kept(true) {
                assert_eq!(
                    first[&host],
                    First::Kept(true),
                    "seed {seed} step {step} {host}"
                );
            }
            assert!(
                names.verdicts.len() <= max,
                "seed {seed}: the table grew past its size"
            );
        }
    }
}

/// Oliver's R17 (H9-1), through the proxy: a page that loaded under a name the table did not keep (its domain's share
/// used up) is refused when its name later answers from this PC, whatever fills the table meanwhile; the refusal says
/// why; an address written as an IP still works.
#[test]
fn a_page_loaded_unkept_never_gets_its_name_kept_as_local() {
    use std::sync::atomic::AtomicBool;
    let moved = Arc::new(AtomicBool::new(false));
    let flip = moved.clone();
    let resolver: TestResolver = Arc::new(move |h| {
        let lo = IpAddr::V4(Ipv4Addr::LOCALHOST);
        if h == "page.evil.test" {
            Some((lo, flip.load(Ordering::SeqCst)))
        } else if h.starts_with("l") {
            // The page's own floods: names that answer this PC.
            Some((lo, true))
        } else {
            Some((lo, false))
        }
    });
    let proxy = start_with_resolver(config(HashSet::from([std::process::id()])), resolver).unwrap();
    *proxy.shared.names.lock().unwrap() = Names::new(64, 16);
    let srv = server();
    // 1. The page uses up its domain's share with local names of its own.
    for i in 0..16 {
        let _ = proxy.shared.resolve(&format!("l{i}.evil.test"), 80);
    }
    // 2. Its page loads, public, unkept.
    let page = format!("http://page.evil.test:{}/", srv.port);
    mark(&page, Starter::Person);
    assert!(get(proxy.port, &page, PERSON).starts_with("HTTP/1.1 200"));
    assert_eq!(
        proxy.shared.names.lock().unwrap().verdict("page.evil.test"),
        None
    );
    // 3. The table fills with local names of other domains, and a further flood goes through.
    for i in 0..3_000 {
        let _ = proxy.shared.resolve(&format!("l{i}.d{}.test", i % 70), 80);
    }
    // 4. The page's name now answers this PC.
    moved.store(true, Ordering::SeqCst);
    let secret = format!("http://page.evil.test:{}/secret", srv.port);
    let same_origin = get(proxy.port, &secret, &[("Sec-Fetch-Site", "same-origin")]);
    assert!(
        same_origin.starts_with("HTTP/1.1 403"),
        "same-origin: {same_origin}"
    );
    assert!(
        same_origin.contains("until dummyPlane restarts"),
        "{same_origin}"
    );
    let by_referer = get(proxy.port, &secret, &[("Referer", page.as_str())]);
    assert!(
        by_referer.starts_with("HTTP/1.1 403"),
        "by Referer: {by_referer}"
    );
    assert_eq!(
        proxy.shared.names.lock().unwrap().verdict("page.evil.test"),
        None
    );
    // The person's address written as an IP still works.
    let literal = format!("http://127.0.0.1:{}/mine", srv.port);
    mark(&literal, Starter::Person);
    assert!(get(proxy.port, &literal, PERSON).starts_with("HTTP/1.1 200"));
    assert_eq!(
        srv.seen().len(),
        2,
        "only the page (public) and the IP were served"
    );
}

/// Oliver's R10: a public verdict is never pushed out, whatever floods the table and in whatever order. A name that was
/// public cannot get a new first answer, so no flip of its DNS turns it local; a table full of public names refuses a
/// name it does not know (local or not), it does not let it through.
#[test]
fn no_flood_in_any_order_turns_a_public_name_local() {
    for order in 0..4 {
        let mut names = Names::new(64, 16);
        assert_eq!(kept(&mut names, "page.evil0.test", false), Some(false));
        for i in 0..2_000 {
            // Names of many domains, public and local first answers, in the order this round asks for.
            let local = match order {
                0 => false,
                1 => true,
                2 => i % 2 == 0,
                _ => i % 7 == 0,
            };
            let _ = kept(&mut names, &format!("n{i}.d{}.test", i % 50), local);
        }
        // Whatever happened, the name is still public, and its next answer (now local) does not change that.
        assert_eq!(
            names.verdict("page.evil0.test"),
            Some(false),
            "order {order}"
        );
        assert_eq!(
            kept(&mut names, "page.evil0.test", true),
            Some(false),
            "order {order}"
        );
    }
}

/// R11: a table full of public names keeps no new name (`Unkept`): the proxy uses it while its answer is public and
/// refuses it whenever it is local, so no page locks anyone out of new public sites, and none turns local (R10).
#[test]
fn a_table_full_of_public_names_keeps_no_new_name() {
    let mut names = Names::new(4, 4);
    for i in 0..4 {
        assert_eq!(
            kept(&mut names, &format!("p{i}.d{i}.test"), false),
            Some(false)
        );
    }
    assert!(matches!(names.decide("new.fresh.test", true), Kept::Unkept));
    assert!(matches!(
        names.decide("new2.fresh2.test", false),
        Kept::Unkept
    ));
    assert_eq!(names.verdict("new2.fresh2.test"), None, "not kept");
    // The ones it knows are answered as before.
    assert!(matches!(
        names.decide("p0.d0.test", true),
        Kept::Verdict(false)
    ));
}

/// One page makes names without end under its own domain: it fills its share and nothing else, and what it made first stays.
#[test]
fn one_domain_cannot_fill_the_table_or_push_a_name_of_its_own_out() {
    let mut names = Names::new(64, 4);
    assert_eq!(kept(&mut names, "flip.evil.test", false), Some(false));
    assert_eq!(kept(&mut names, "dev.mine.test", true), Some(true));
    let mut unkept = 0;
    for i in 0..5_000 {
        if kept(&mut names, &format!("x{i}.evil.test"), false).is_none() {
            unkept += 1;
        }
    }
    assert_eq!(
        unkept,
        5_000 - 3,
        "its domain had one name, the share is four"
    );
    assert_eq!(names.verdict("flip.evil.test"), Some(false));
    assert_eq!(names.verdict("dev.mine.test"), Some(true));
    assert_eq!(names.per_domain.get("evil.test"), Some(&4));
    assert!(matches!(names.decide("late.evil.test", true), Kept::Unkept));
}

/// Through the proxy's own table: a page that loaded public, a flood, the DNS flips: the page's own request is still
/// refused (403), the same as before the flood.
#[test]
fn a_public_page_stays_public_through_a_flood_and_a_flip() {
    use std::sync::atomic::AtomicBool;
    let moved = Arc::new(AtomicBool::new(false));
    let flip = moved.clone();
    let resolver: TestResolver = Arc::new(move |h| {
        let lo = IpAddr::V4(Ipv4Addr::LOCALHOST);
        if h == "flip.test" {
            Some((lo, flip.load(Ordering::SeqCst)))
        } else {
            Some((lo, false))
        }
    });
    let proxy = start_with_resolver(config(HashSet::from([std::process::id()])), resolver).unwrap();
    *proxy.shared.names.lock().unwrap() = Names::new(256, 64);
    let srv = server();
    let page = format!("http://flip.test:{}/", srv.port);
    let none = [
        ("Sec-Fetch-Site", "none"),
        ("Sec-Fetch-Mode", "navigate"),
        ("Sec-Fetch-Dest", "document"),
    ];
    mark(&page, Starter::Person);
    assert!(get(proxy.port, &page, &none).starts_with("HTTP/1.1 200"));
    // The flood: far more names than the table holds, over many domains.
    for i in 0..2_000 {
        let _ = proxy.shared.resolve(&format!("n{i}.d{}.test", i % 40), 80);
    }
    moved.store(true, Ordering::SeqCst);
    let secret = format!("http://flip.test:{}/secret", srv.port);
    let by_referer = get(proxy.port, &secret, &[("Referer", page.as_str())]);
    let by_origin = get(
        proxy.port,
        &secret,
        &[("Origin", page.trim_end_matches('/'))],
    );
    assert!(by_referer.starts_with("HTTP/1.1 403"), "{by_referer}");
    assert!(by_origin.starts_with("HTTP/1.1 403"), "{by_origin}");
    assert_eq!(srv.seen().len(), 1, "only the page itself was served");
}

/// R11 with R10, through the proxy: a page floods the table with public names; a new public site still loads (200), a
/// new name whose first answer is local is refused (403), and a site loaded unkept whose name then turns local is
/// refused (403).
#[test]
fn a_table_full_of_public_names_locks_no_one_out_and_lets_no_name_turn_local() {
    use std::sync::atomic::AtomicBool;
    let moved = Arc::new(AtomicBool::new(false));
    let flip = moved.clone();
    let resolver: TestResolver = Arc::new(move |h| {
        let lo = IpAddr::V4(Ipv4Addr::LOCALHOST);
        match h {
            "late.test" => Some((lo, flip.load(Ordering::SeqCst))),
            "dev.local-first.test" => Some((lo, true)),
            _ => Some((lo, false)),
        }
    });
    let proxy = start_with_resolver(config(HashSet::from([std::process::id()])), resolver).unwrap();
    *proxy.shared.names.lock().unwrap() = Names::new(64, 16);
    let srv = server();
    let none = [
        ("Sec-Fetch-Site", "none"),
        ("Sec-Fetch-Mode", "navigate"),
        ("Sec-Fetch-Dest", "document"),
    ];
    // The flood first: the table ends full of public verdicts.
    for i in 0..2_000 {
        let _ = proxy.shared.resolve(&format!("n{i}.d{}.test", i % 40), 80);
    }
    assert!(
        proxy
            .shared
            .names
            .lock()
            .unwrap()
            .verdicts
            .values()
            .all(|local| !local)
    );
    // A new public site, typed by the person: it loads.
    let page = format!("http://late.test:{}/", srv.port);
    mark(&page, Starter::Person);
    let loaded = get(proxy.port, &page, &none);
    assert!(loaded.starts_with("HTTP/1.1 200"), "{loaded}");
    // A new name local at its first answer: refused.
    let first_local = format!("http://dev.local-first.test:{}/", srv.port);
    mark(&first_local, Starter::Person);
    let local = get(proxy.port, &first_local, &none);
    assert!(local.starts_with("HTTP/1.1 403"), "{local}");
    // The site loaded unkept, then its name turns local: refused.
    moved.store(true, Ordering::SeqCst);
    let secret = format!("http://late.test:{}/secret", srv.port);
    let after = get(proxy.port, &secret, &[("Referer", page.as_str())]);
    assert!(after.starts_with("HTTP/1.1 403"), "{after}");
    assert_eq!(srv.seen().len(), 1, "only the public page was served");
}

/// H7-1: a load from outside a page (`Sec-Fetch-Site: none`) counts as the person's only when the host marked it as
/// theirs; a pop-up's load the host sends for a page is the page's, whatever its headers look like.
#[test]
fn a_load_the_host_did_not_mark_as_the_persons_reaches_nothing_local() {
    let f = fx();
    let alias = format!("http://rebind.test:{}/admin", f.srv.port);
    // Sent by the browser with no page behind it, unmarked (a locked tab's pop-up): refused.
    let r = get(f.proxy.port, &alias, PERSON);
    assert!(r.starts_with("HTTP/1.1 403"), "unmarked: {r}");
    // The same with the opener page as Referer: the page's, refused.
    let mut from_page = PERSON.to_vec();
    from_page.push(("Referer", "http://public.test/opener"));
    let r = get(f.proxy.port, &alias, &from_page);
    assert!(r.starts_with("HTTP/1.1 403"), "the opener's: {r}");
    // An agent's call the guard judged, to a name that answers on this PC: the guard asked about a name, not this PC.
    let navigation = mark(&alias, Starter::Agent);
    let r = get(f.proxy.port, &alias, PERSON);
    assert!(r.starts_with("HTTP/1.1 403"), "an agent's, by a name: {r}");
    STARTS.lock().unwrap().end("tab", navigation);
    // An agent's call to an address of this PC as written: what the guard asked about.
    let literal = format!("http://127.0.0.1:{}/agent", f.srv.port);
    mark(&literal, Starter::Agent);
    let r = get(f.proxy.port, &literal, PERSON);
    assert!(r.starts_with("HTTP/1.1 200"), "an agent's, as written: {r}");
    // The person's own, by the same name: they typed it.
    let navigation = mark(&alias, Starter::Person);
    let r = get(f.proxy.port, &alias, PERSON);
    assert!(r.starts_with("HTTP/1.1 200"), "the person's: {r}");
    // Once that navigation is over, the mark is gone: another load from outside a page is not theirs.
    STARTS.lock().unwrap().end("tab", navigation);
    let r = get(f.proxy.port, &alias, PERSON);
    assert!(r.starts_with("HTTP/1.1 403"), "after its navigation: {r}");
    // Another address than the one marked is not covered by the mark.
    mark(&alias, Starter::Person);
    let other = format!("http://rebind.test:{}/other", f.srv.port);
    let r = get(f.proxy.port, &other, PERSON);
    assert!(r.starts_with("HTTP/1.1 403"), "another address: {r}");
    assert_eq!(
        f.srv.seen().len(),
        2,
        "only the agent's literal and the person's own were served"
    );
}

/// The marks' table: an address compares as the URL standard writes it, a mark belongs to its tab and navigation, and
/// the table is bounded.
#[test]
fn the_host_marks_one_address_for_one_navigation() {
    assert_eq!(
        start_key("HTTP://Example.TEST:80/a#frag").as_deref(),
        Some("http://example.test/a")
    );
    assert_eq!(start_key("https://example.test/"), None);
    assert_eq!(start_key("not a url"), None);
    let mut starts = Starts::default();
    starts.mark("http://a.test/x", Starter::Person, "t1", 1, None);
    starts.mark("http://b.test/", Starter::Agent, "t2", 1, None);
    assert_eq!(starts.start("http://a.test/x#y"), Some(Start::Person));
    assert_eq!(starts.start("http://b.test"), Some(Start::Agent(vec![])));
    assert_eq!(starts.start("http://a.test/y"), None);
    // Navigation ids are a tab's own: ending t2's navigation 1 leaves t1's.
    starts.end("t2", 1);
    assert_eq!(starts.start("http://a.test/x"), Some(Start::Person));
    starts.end("t1", 1);
    assert_eq!(starts.start("http://a.test/x"), None);
    starts.mark("http://c.test/", Starter::Person, "t3", 7, None);
    starts.end_tab("t3");
    assert_eq!(starts.start("http://c.test/"), None);
    starts.mark("http://b.test/", Starter::Agent, "t2", 2, None);
    for i in 0..(MOST_STARTS + 10) {
        starts.mark(
            &format!("http://n{i}.test/"),
            Starter::Person,
            "t4",
            100 + i as u64,
            None,
        );
    }
    assert!(starts.marks.len() <= MOST_STARTS);
    assert_eq!(
        starts.start("http://b.test/"),
        None,
        "the oldest went first"
    );
}

/// M8-2: a mark is its own tab's: the same address loaded at the same moment by an agent in another tab is held to the
/// agent's rule, and a hop of another tab to the person's rule for hops; the person's own load waits on nobody's.
#[test]
fn a_mark_is_never_lent_to_another_tabs_load_of_the_same_address() {
    let mut starts = Starts::default();
    let url = "http://myapp.test:3000/";
    starts.mark(url, Starter::Person, "person", 1, None);
    starts.mark(url, Starter::Agent, "agent", 1, None);
    assert_eq!(
        starts.start(url),
        Some(Start::Agent(vec![])),
        "the strictest counts"
    );
    // The agent's mark does not replace the person's: once it ends, the person's is whole again.
    starts.end("agent", 1);
    assert_eq!(starts.start(url), Some(Start::Person));
    starts.mark(
        url,
        Starter::Person,
        "other",
        4,
        Some("http://public.test/"),
    );
    assert_eq!(
        starts.start(url),
        Some(Start::PersonHop(vec!["http://public.test/".to_string()]))
    );
    // End to end: an agent's load of a name of this PC while the person's load of it is under way is the agent's.
    let f = fx();
    let alias = format!("http://rebind.test:{}/m82", f.srv.port);
    let person = mark_in(&alias, Starter::Person, "m82-person");
    let agent = mark_in(&alias, Starter::Agent, "m82-agent");
    let r = get(f.proxy.port, &alias, PERSON);
    assert!(r.starts_with("HTTP/1.1 403"), "the agent's rule: {r}");
    assert!(
        r.contains("only at an address written as an IP or localhost"),
        "{r}"
    );
    STARTS.lock().unwrap().end("m82-agent", agent);
    let r = get(f.proxy.port, &alias, PERSON);
    assert!(r.starts_with("HTTP/1.1 200"), "the person's own: {r}");
    STARTS.lock().unwrap().end("m82-person", person);
}

/// What the browser sends for a document of the home network: no `Sec-Fetch`, no page named.
const HOME: (&str, &str) = ("Upgrade-Insecure-Requests", "1");

fn issue(url: &str, tab: &str, chain: &[&str]) -> (String, u64) {
    let navigation = NAVIGATION.fetch_add(1, Ordering::SeqCst);
    let chain = chain.iter().map(|c| c.to_string()).collect();
    let token = STARTS
        .lock()
        .unwrap()
        .issue(url, tab, navigation, chain)
        .unwrap();
    (token, navigation)
}

/// The person's own load of a home-network address carries the host's word: good once, for that address, and the site
/// never sees it.
#[test]
fn the_persons_load_of_the_home_network_goes_through_once_by_its_token() {
    let f = fx();
    let url = format!("http://rebind.test:{}/home", f.srv.port);
    let bare = get(f.proxy.port, &url, &[HOME]);
    assert!(bare.starts_with("HTTP/1.1 403"), "nobody's load: {bare}");
    let (token, _) = issue(&url, "home", &[]);
    let r = get(f.proxy.port, &url, &[HOME, (LOAD_HEADER, &token)]);
    assert!(r.starts_with("HTTP/1.1 200"), "{r}");
    let seen = f.srv.seen();
    assert_eq!(seen.len(), 1);
    assert!(
        !seen[0].to_ascii_lowercase().contains("x-load-ref") && !seen[0].contains(&token),
        "{seen:?}"
    );
    // A second time, a made-up one, two at once, another address, another method, a page's Origin: none.
    let again = get(f.proxy.port, &url, &[HOME, (LOAD_HEADER, &token)]);
    assert!(
        again.starts_with("HTTP/1.1 403") && again.contains("took too long, or was sent twice"),
        "{again}"
    );
    assert!(get(f.proxy.port, &url, &[HOME, (LOAD_HEADER, "0123")]).starts_with("HTTP/1.1 403"));
    let (token, _) = issue(&url, "home", &[]);
    assert!(
        get(
            f.proxy.port,
            &url,
            &[(LOAD_HEADER, &token), ("x-load-ref", "0")]
        )
        .starts_with("HTTP/1.1 403")
    );
    let (token, _) = issue(&url, "home", &[]);
    assert!(
        get(
            f.proxy.port,
            &format!("{url}?other"),
            &[(LOAD_HEADER, &token)]
        )
        .starts_with("HTTP/1.1 403")
    );
    assert!(
        get(f.proxy.port, &url, &[(LOAD_HEADER, &token)]).starts_with("HTTP/1.1 403"),
        "spent by the wrong address"
    );
    let (token, _) = issue(&url, "home", &[]);
    assert!(
        get(
            f.proxy.port,
            &url,
            &[("Origin", "http://127.0.0.1:1"), (LOAD_HEADER, &token)]
        )
        .starts_with("HTTP/1.1 403")
    );
    // A bad one is not made good by a page of this PC that names itself.
    let named = [("Referer", "http://127.0.0.1:1/"), (LOAD_HEADER, "0123")];
    assert!(get(f.proxy.port, &url, &named).starts_with("HTTP/1.1 403"));
    // Its navigation over, or its tab closed: it is gone.
    let (token, navigation) = issue(&url, "home", &[]);
    STARTS.lock().unwrap().end("home", navigation);
    assert!(get(f.proxy.port, &url, &[(LOAD_HEADER, &token)]).starts_with("HTTP/1.1 403"));
    let (token, _) = issue(&url, "home", &[]);
    STARTS.lock().unwrap().end_tab("home");
    assert!(get(f.proxy.port, &url, &[(LOAD_HEADER, &token)]).starts_with("HTTP/1.1 403"));
    assert_eq!(f.srv.seen().len(), 1);
}

/// A token that is late is no longer good, and one for a hop only when every address before it was local.
#[test]
fn a_token_is_good_for_seconds_and_for_a_chain_that_stayed_local() {
    let mut starts = Starts::default();
    let url = "http://nas.test/";
    let token = starts.issue(url, "t", 1, vec![]).unwrap();
    assert!(starts.take(&token, url, "POST").is_none());
    assert!(
        starts.take(&token, url, "GET").is_none(),
        "spent all the same"
    );
    let token = starts.issue(url, "t", 1, vec![]).unwrap();
    starts.tokens[0].at = Instant::now() - TOKEN_TTL;
    assert!(starts.take(&token, url, "GET").is_none(), "late");
    // Each hop's token ends the one before it.
    let first = starts.issue(url, "t", 1, vec![]).unwrap();
    let second = starts
        .issue("http://nas.test/login", "t", 1, vec![url.into()])
        .unwrap();
    assert!(starts.take(&first, url, "GET").is_none());
    assert_eq!(
        starts.take(&second, "http://nas.test/login", "GET"),
        Some(vec![url.to_string()])
    );
    assert!(
        starts.issue("https://nas.test/", "t", 1, vec![]).is_none(),
        "never for TLS"
    );

    let f = fx();
    let hop = format!("http://rebind.test:{}/hop", f.srv.port);
    let here = format!("http://127.0.0.1:{}/", f.srv.port);
    for (chain, served) in [
        (vec![here.as_str()], true),
        (vec!["http://public.test/"], false),
        (vec![here.as_str(), "http://public.test/"], false),
        (vec!["https://public.test/", here.as_str()], false),
    ] {
        let (token, _) = issue(&hop, "hop", &chain);
        let r = get(f.proxy.port, &hop, &[HOME, (LOAD_HEADER, &token)]);
        assert_eq!(r.starts_with("HTTP/1.1 200"), served, "{chain:?}: {r}");
        assert!(
            served || r.contains("A redirect from an address on the internet"),
            "{r}"
        );
    }
}

/// To a public address the token is taken off and the load goes on, whatever the token says; in a tunnel it is refused.
#[test]
fn a_public_site_never_sees_a_token_and_is_never_refused_for_one() {
    let f = fx();
    let url = format!("http://public.test:{}/site", f.srv.port);
    let (token, _) = issue(&url, "pub", &[]);
    for _ in 0..2 {
        let r = get(f.proxy.port, &url, &[HOME, (LOAD_HEADER, &token)]);
        assert!(r.starts_with("HTTP/1.1 200"), "{r}");
    }
    let seen = f.srv.seen();
    assert_eq!(seen.len(), 2);
    assert!(seen.iter().all(|s| !s.contains(&token)), "{seen:?}");
    let host = format!("127.0.0.1:{}", f.srv.port);
    let inside = format!(
        "GET / HTTP/1.1\r\nHost: {host}\r\nReferer: http://{host}/\r\nX-Load-Ref: {token}\r\n\r\n"
    );
    let r = tunnel_through(f.proxy.port, &host, inside.as_bytes());
    assert!(!r.contains("HTTP/1.1 200 OK"), "{r}");
    assert_eq!(f.srv.seen().len(), 2);
}

/// The guard remembers the addresses it let a document through at, and no refused one: a page cannot be refused somewhere
/// and have the person's Reload take it there.
#[test]
fn only_an_address_let_through_counts_as_shown() {
    let f = fx();
    let refused = format!("http://127.0.0.1:{}/command", f.srv.port);
    let r = get(
        f.proxy.port,
        &refused,
        &[HOME, ("Referer", "http://public.test/")],
    );
    assert!(r.starts_with("HTTP/1.1 403"), "{r}");
    assert!(!STARTS.lock().unwrap().passed(&refused));
    let opened = format!("http://127.0.0.1:{}/opened", f.srv.port);
    let local = ("Referer", "http://127.0.0.1:1/");
    get(f.proxy.port, &opened, &[local]);
    assert!(
        !STARTS.lock().unwrap().passed(&opened),
        "an image is no page"
    );
    get(f.proxy.port, &opened, &[local, HOME]);
    assert!(STARTS.lock().unwrap().passed(&opened));
    // What was refused stands as refused until a page is let through there; a load that leaves it in an agent's tab is
    // said to be the agent's, and is refused whatever page it names.
    let home = format!("http://rebind.test:{}/springboard", f.srv.port);
    assert!(get(f.proxy.port, &home, &[HOME]).starts_with("HTTP/1.1 403"));
    assert!(STARTS.lock().unwrap().refused_last(&home));
    let named = [HOME, ("Referer", home.as_str())];
    let r = get(
        f.proxy.port,
        &home,
        &[named[0], named[1], (LOAD_HEADER, AGENTS_LOAD)],
    );
    assert!(
        r.starts_with("HTTP/1.1 403") && r.contains("An agent does not reach the home network"),
        "{r}"
    );
    let (token, _) = issue(&home, "home", &[]);
    assert!(get(f.proxy.port, &home, &[HOME, (LOAD_HEADER, &token)]).starts_with("HTTP/1.1 200"));
    assert!(!STARTS.lock().unwrap().refused_last(&home));
    let mut starts = Starts::default();
    for n in 0..=MOST_PASSED {
        starts.pass(&format!("http://nas.test/{n}"));
    }
    assert!(!starts.passed("http://nas.test/0") && starts.passed("http://nas.test/1"));
}

/// M8-1: a hop of the person's load reaches this PC or a private network only when the chain began there itself (an
/// address written so, or a name whose kept verdict is local); a chain begun on the internet does not, even by a name
/// of the same site that answers from this PC.
#[test]
fn a_redirect_of_the_persons_load_from_the_internet_reaches_nothing_local() {
    let f = fx();
    let hop = format!("http://rebind.test:{}/lan", f.srv.port);
    let navigation = NAVIGATION.fetch_add(1, Ordering::SeqCst);
    // Begun at a public address (or https, which is never marked but is the chain's first address all the same).
    for first in ["http://public.test/start", "https://public.test/start"] {
        mark_hop(&hop, Starter::Person, "m81", navigation, first);
        let r = get(f.proxy.port, &hop, PERSON);
        assert!(r.starts_with("HTTP/1.1 403"), "{first}: {r}");
        assert!(
            r.contains("A redirect from an address on the internet"),
            "{r}"
        );
        STARTS.lock().unwrap().end("m81", navigation);
    }
    // Begun at this PC, written so: the person's own local chain.
    mark_hop(
        &hop,
        Starter::Person,
        "m81",
        navigation,
        &format!("http://127.0.0.1:{}/", f.srv.port),
    );
    let r = get(f.proxy.port, &hop, PERSON);
    assert!(r.starts_with("HTTP/1.1 200"), "a local chain: {r}");
    STARTS.lock().unwrap().end("m81", navigation);
    // An agent's hop: only to an address written so, from a chain begun at one.
    let literal = format!("http://127.0.0.1:{}/agent-hop", f.srv.port);
    mark_hop(
        &literal,
        Starter::Agent,
        "m81",
        navigation,
        "http://public.test/",
    );
    assert!(get(f.proxy.port, &literal, PERSON).starts_with("HTTP/1.1 403"));
    STARTS.lock().unwrap().end("m81", navigation);
    assert_eq!(f.srv.seen().len(), 1, "only the local chain was served");
}

/// The harmless loads, settled: a local page's own reload, history step and no-referrer request (`same-origin`) reach
/// it; `same-site` alone, a page with no origin, and a request naming no page do not, and the guard's page says why.
#[test]
fn a_local_pages_own_reload_reaches_it_and_each_refusal_says_why() {
    let f = fx();
    let url = format!("http://127.0.0.1:{}/dev", f.srv.port);
    let reload = [
        ("Sec-Fetch-Site", "same-origin"),
        ("Sec-Fetch-Mode", "navigate"),
        ("Sec-Fetch-Dest", "document"),
    ];
    assert!(get(f.proxy.port, &url, &reload).starts_with("HTTP/1.1 200"));
    let no_referrer_fetch = [
        ("Sec-Fetch-Site", "same-origin"),
        ("Sec-Fetch-Mode", "no-cors"),
    ];
    assert!(get(f.proxy.port, &url, &no_referrer_fetch).starts_with("HTTP/1.1 200"));
    // A name local at its first answer, asked by its own page.
    let named = format!("http://rebind.test:{}/dev", f.srv.port);
    assert!(get(f.proxy.port, &named, &reload).starts_with("HTTP/1.1 200"));
    for (headers, why) in [
        (
            vec![("Sec-Fetch-Site", "same-site")],
            "names no page of this PC",
        ),
        (vec![("Origin", "null")], "no origin of its own"),
        (
            vec![("Referer", "http://public.test/")],
            "A page on the internet",
        ),
        (vec![], "names no page of this PC"),
    ] {
        let r = get(f.proxy.port, &url, &headers);
        assert!(r.starts_with("HTTP/1.1 403"), "{headers:?}: {r}");
        assert!(r.contains(why), "{headers:?}: {r}");
    }
    assert_eq!(f.srv.seen().len(), 3);
}

/// The browser check asks no name server and chains nothing through the PC's proxy: a name its resolver does not answer
/// is refused, and a public `.test` name goes straight to the check's own page server.
#[test]
fn the_browser_checks_proxy_sends_nothing_out_of_the_pc() {
    let resolver: TestResolver =
        Arc::new(|h| (h == "public.test").then_some((IpAddr::V4(Ipv4Addr::LOCALHOST), false)));
    let proxy = start_resolver_only(config(HashSet::from([std::process::id()])), resolver).unwrap();
    // The PC's own proxy, as the system would give it: the check must never reach it.
    let up = server();
    *proxy.shared.upstream_fixed.lock().unwrap() = Some(chained(up.port));
    let srv = server();
    let outside = get(proxy.port, "http://example.com/", &[]);
    assert!(outside.starts_with("HTTP/1.1 403"), "{outside}");
    let tunnel = tunnel_through(proxy.port, "example.com:443", b"");
    assert!(tunnel.starts_with("HTTP/1.1 403"), "{tunnel}");
    let own = get(
        proxy.port,
        &format!("http://public.test:{}/", srv.port),
        &[],
    );
    assert!(own.starts_with("HTTP/1.1 200"), "{own}");
    assert!(up.seen().is_empty(), "nothing went through the PC's proxy");
}

/// H10-1: a name whose lookup fails here goes to the PC's own proxy as public, and is kept public then: a later lookup
/// is never its first, so when it answers this PC its page's requests are refused. Over http and over a tunnel; and a
/// name kept local is never sent to the PC's proxy when it has no answer here. No DNS: the answers are the test's.
#[test]
fn a_name_sent_to_the_pcs_proxy_unresolved_is_kept_public() {
    let resolver: TestResolver = Arc::new(|h| match h {
        "flaky.test" | "flaky-tls.test" | "dev.test" => {
            Some((IpAddr::V4(Ipv4Addr::LOCALHOST), true))
        }
        _ => None,
    });
    let proxy = start_with_resolver(config(HashSet::from([std::process::id()])), resolver).unwrap();
    let up = server();
    *proxy.shared.upstream_fixed.lock().unwrap() = Some(chained(up.port));
    let srv = server();
    // The first lookups fail here; the PC's proxy is asked.
    proxy
        .shared
        .lookup_fails
        .lock()
        .unwrap()
        .extend(["flaky.test".to_string(), "flaky-tls.test".to_string()]);
    let page = format!("http://flaky.test:{}/", srv.port);
    let first = get(proxy.port, &page, &[]);
    assert!(
        first.starts_with("HTTP/1.1 200"),
        "through the PC's proxy: {first}"
    );
    assert_eq!(up.seen().len(), 1, "it went to the PC's proxy");
    let tunnel = tunnel_through(proxy.port, "flaky-tls.test:443", b"");
    assert!(
        tunnel.starts_with("HTTP/1.1 200"),
        "a tunnel through the PC's proxy: {tunnel}"
    );
    {
        let names = proxy.shared.names.lock().unwrap();
        assert_eq!(names.verdict("flaky.test"), Some(false), "kept public");
        assert_eq!(names.verdict("flaky-tls.test"), Some(false), "kept public");
    }
    // Now the names answer this PC: the page's own requests are refused, nothing reaches this PC's server.
    proxy.shared.lookup_fails.lock().unwrap().clear();
    let secret = format!("http://flaky.test:{}/secret", srv.port);
    let same_origin = get(proxy.port, &secret, &[("Sec-Fetch-Site", "same-origin")]);
    assert!(
        same_origin.starts_with("HTTP/1.1 403"),
        "same-origin: {same_origin}"
    );
    let by_referer = get(proxy.port, &secret, &[("Referer", page.as_str())]);
    assert!(
        by_referer.starts_with("HTTP/1.1 403"),
        "by Referer: {by_referer}"
    );
    let again = tunnel_through(proxy.port, "flaky-tls.test:443", b"");
    assert!(again.starts_with("HTTP/1.1 403"), "its tunnel: {again}");
    assert!(srv.seen().is_empty(), "nothing reached this PC");
    // A name kept local, whose lookup then fails: not sent to the PC's proxy.
    let _ = proxy.shared.resolve("dev.test", 80);
    proxy
        .shared
        .lookup_fails
        .lock()
        .unwrap()
        .insert("dev.test".to_string());
    let before = up.seen().len();
    let dev = get(
        proxy.port,
        &format!("http://dev.test:{}/", srv.port),
        &[("Origin", "http://localhost:1")],
    );
    assert!(dev.starts_with("HTTP/1.1 502"), "{dev}");
    assert_eq!(up.seen().len(), before, "a local name is never sent out");
}
