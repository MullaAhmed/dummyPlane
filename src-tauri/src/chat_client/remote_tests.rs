//! The door of the person's browsers, over the real server and a stand-in engine that answers every call.

use super::*;
use crate::chat_client::app_bridge::Told;
use crate::chat_client::app_bridge::files::Built;
use crate::chat_client::app_bridge::tests::{Client, stub};
use crate::chat_client::gate;
use crate::chat_client::proxy::{Door, Engine, Judge, Proxy, Settings, Verdict, start_on};
use std::io::Read;
use std::net::{Ipv4Addr, TcpListener};

struct Fixed(u16);
impl Engine for Fixed {
    fn target(&self) -> Option<(u16, String)> {
        Some((self.0, "engine-token".into()))
    }
}
struct Never;
impl gate::Chats for Never {
    fn bound(&self, _: &str) -> bool {
        false
    }
}
impl Judge for Never {
    fn ask(&self, _: gate::Ask, _: Value) -> Verdict {
        Verdict::Refuse("no".into())
    }
}

/// Answers 200 to anything, and says what it was sent.
fn engine() -> u16 {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
    let port = listener.local_addr().unwrap().port();
    std::thread::spawn(move || {
        for mut conn in listener.incoming().flatten() {
            let mut buf = [0u8; 4096];
            let n = conn.read(&mut buf).unwrap_or(0);
            let _ = write!(
                conn,
                "HTTP/1.1 200 OK\r\nContent-Length: {n}\r\nConnection: close\r\n\r\n"
            );
            let _ = conn.write_all(&buf[..n]);
        }
    });
    port
}

/// The app's own build, as far as a browser is concerned.
fn built() -> Built {
    let all = [
        ("index.html", "the window's own page"),
        ("widget.html", "the widget's"),
        (
            "app.html",
            "<html><head><script>gate()</script></head>app</html>",
        ),
        ("assets/app-1.js", code().leak()),
        ("fonts/a.woff2", "font"),
        ("favicon.svg", "<svg/>"),
        ("secret.json", "{}"),
    ];
    Built::new(
        all.iter().map(|(name, _)| name.to_string()),
        Box::new(move |name| {
            let found = all.iter().find(|(one, _)| *one == name);
            found.map(|(_, text)| text.as_bytes().to_vec())
        }),
    )
}
/// Long enough to be compressed.
fn code() -> String {
    "let a = 1;\n".repeat(400)
}

struct Rig {
    proxy: Proxy,
    remote: Arc<Remote>,
    entrance: Arc<Entrance>,
    host: String,
    port: u16,
    heard: Receiver<(u64, Value)>,
    /// What a page of the whole app had run, and what the window was told of it.
    ran: Receiver<String>,
    told: Receiver<Told>,
    dir: tempfile::TempDir,
}

fn rig() -> Rig {
    rig_of(Way::Pc)
}

/// Every way is served on loopback here, under the name it goes by: no port of this PC is opened to a network.
fn rig_of(way: Way) -> Rig {
    let dir = tempfile::tempdir().unwrap();
    rig_in(way, dir)
}

fn rig_in(way: Way, dir: tempfile::TempDir) -> Rig {
    rig_with(way, dir, engine())
}

fn rig_with(way: Way, dir: tempfile::TempDir, engine: u16) -> Rig {
    std::fs::write(
        dir.path().join("index.html"),
        "<html><head></head>chat</html>",
    )
    .unwrap();
    std::fs::write(dir.path().join("app.js"), "x").unwrap();
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
    let port = listener.local_addr().unwrap().port();
    let (tx, heard) = channel();
    let tx = Mutex::new(tx);
    let (pages, ran, told) = stub();
    let origin = match way {
        Way::Pc => format!("http://dp.localhost:{port}"),
        Way::Wifi => format!("http://192.168.7.9:{port}"),
        Way::Tailscale => format!("https://pc.tail1.ts.net:{port}"),
    };
    let remote = Arc::new(
        Remote::new(
            dir.path().join("devices.json"),
            Box::new(move |page, message| {
                let _ = lock(&tx).send((page, message));
            }),
            pages,
        )
        .with_backgrounds(Some(dir.path().join("backgrounds"))),
    );
    let entrance = Arc::new(Entrance::new(
        remote.clone(),
        way,
        &origin,
        (way == Way::Wifi).then(|| "home".to_string()),
    ));
    let settings = Settings {
        bundle: dir.path().to_path_buf(),
        app: Some(built()),
        door: Door::Remote(entrance.clone()),
    };
    let proxy = start_on(listener, settings, Arc::new(Fixed(engine)), Arc::new(Never)).unwrap();
    Rig {
        proxy,
        remote,
        host: entrance.host.clone(),
        entrance,
        port,
        heard,
        ran,
        told,
        dir,
    }
}

impl Drop for Rig {
    fn drop(&mut self) {
        self.proxy.stop();
    }
}

impl Rig {
    fn connect(&self) -> TcpStream {
        let conn = TcpStream::connect((Ipv4Addr::LOCALHOST, self.port)).unwrap();
        conn.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        conn
    }

    fn open(&self, method: &str, path: &str, extra: &str, body: &str) -> TcpStream {
        let extra = &format!("Connection: close\r\n{extra}");
        let mut conn = self.connect();
        write!(
            conn,
            "{method} {path} HTTP/1.1\r\nHost: {}\r\nContent-Length: {}\r\n{extra}\r\n{body}",
            self.host,
            body.len()
        )
        .unwrap();
        conn
    }

    fn ask(&self, method: &str, path: &str, extra: &str, body: &str) -> String {
        let mut all = String::new();
        let _ = self
            .open(method, path, extra, body)
            .read_to_string(&mut all);
        all
    }

    fn origin(&self) -> String {
        format!("Origin: {}\r\n", self.entrance.origin())
    }

    fn try_code(&self, code: &str) -> String {
        self.try_code_as(code, "")
    }

    fn try_code_as(&self, code: &str, who: &str) -> String {
        let extra = format!("{}Content-Type: application/json\r\n{who}", self.origin());
        self.ask(
            "POST",
            "/pair",
            &extra,
            &json!({ "code": code, "name": "Edge" }).to_string(),
        )
    }

    fn new_code(&self) -> String {
        self.remote.new_code(self.entrance.way)
    }

    /// Pairs a browser: its cookie header.
    fn pair(&self) -> String {
        let answer = self.try_code(&self.new_code());
        assert!(answer.starts_with("HTTP/1.1 204"), "{answer}");
        let set = answer
            .lines()
            .find_map(|l| l.strip_prefix("Set-Cookie: "))
            .unwrap();
        let strict = set.starts_with("__Host-dp_device=")
            && set.contains("; Path=/; HttpOnly; Secure; SameSite=Lax");
        let plain = set.starts_with("dp_wifi_device=")
            && set.contains("; Path=/; HttpOnly; SameSite=Lax")
            && !set.contains("Secure");
        assert!(
            if self.entrance.way == Way::Wifi {
                plain
            } else {
                strict
            },
            "{set}"
        );
        format!("Cookie: {}\r\n", set.split(';').next().unwrap())
    }
}

const SOCKET: &str = "Connection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n";

/// Asks for the whole app's socket: the answer's head, and the page's side of it.
fn app_socket(rig: &Rig, extra: &str) -> (String, Client) {
    let mut conn = rig.connect();
    let head = ask_on(rig, &mut conn, "/dp/app", &format!("{SOCKET}{extra}"));
    (head, Client(conn))
}

/// The next answer of a kept connection: its head, once its body was read too.
fn answer_on(conn: &mut TcpStream) -> String {
    let mut head = Vec::new();
    let mut byte = [0u8];
    while !head.ends_with(b"\r\n\r\n") {
        if !matches!(conn.read(&mut byte), Ok(1)) {
            return "ended".into();
        }
        head.push(byte[0]);
    }
    let head = String::from_utf8(head).unwrap();
    let long = head
        .lines()
        .find_map(|l| l.strip_prefix("Content-Length: "))
        .map_or(0, |n| n.parse().unwrap());
    conn.read_exact(&mut vec![0; long]).unwrap();
    head
}

/// One more request on a connection that is kept.
fn ask_on(rig: &Rig, conn: &mut TcpStream, path: &str, extra: &str) -> String {
    let _ = write!(
        conn,
        "GET {path} HTTP/1.1\r\nHost: {}\r\n{extra}\r\n",
        rig.host
    );
    answer_on(conn)
}

/// Whether a connection nothing was asked on was ended by the other side, soon.
fn is_cut(conn: &mut TcpStream) -> bool {
    conn.set_read_timeout(Some(Duration::from_millis(800)))
        .unwrap();
    match conn.read(&mut [0u8]) {
        Ok(n) => n == 0,
        Err(err) => !matches!(
            err.kind(),
            io::ErrorKind::WouldBlock | io::ErrorKind::TimedOut
        ),
    }
}

#[test]
fn a_kept_connection_lets_nobody_in_for_the_request_before() {
    // Tailscale sends several devices' requests down one connection: each way is held to it.
    for way in [Way::Pc, Way::Wifi, Way::Tailscale] {
        let rig = rig_of(way);
        let (one, two) = (rig.pair(), rig.pair());
        let mut conn = rig.connect();
        for cookie in [&one, &two, &one] {
            let answer = ask_on(&rig, &mut conn, "/dp/me", cookie);
            assert!(answer.starts_with("HTTP/1.1 200"), "{way:?}: {answer}");
            assert!(answer.contains("Connection: keep-alive"), "{answer}");
        }
        // Then with no cookie, from another site, by another name: as if it were the first.
        for (extra, status) in [
            (String::new(), "401"),
            (format!("{one}Origin: http://evil.example\r\n"), "403"),
            (format!("{one}Sec-Fetch-Site: cross-site\r\n"), "403"),
        ] {
            let mut conn = rig.connect();
            let before = ask_on(&rig, &mut conn, "/dp/me", &one);
            assert!(before.starts_with("HTTP/1.1 200"), "{before}");
            let answer = ask_on(&rig, &mut conn, "/dp/me", &extra);
            assert!(
                answer.starts_with(&format!("HTTP/1.1 {status}")),
                "{way:?} {extra}: {answer}"
            );
            assert_eq!(answer_on(&mut conn), "ended", "a refusal ends it");
        }
        let mut conn = rig.connect();
        ask_on(&rig, &mut conn, "/dp/me", &one);
        write!(
            conn,
            "GET /dp/me HTTP/1.1\r\nHost: evil.example:{}\r\n{one}\r\n",
            rig.port
        )
        .unwrap();
        assert!(answer_on(&mut conn).starts_with("HTTP/1.1 421"));
    }
}

#[test]
fn two_browsers_never_carry_one_name() {
    let rig = rig();
    let long = "x".repeat(80);
    for name in [
        "Chrome",
        "chrome",
        "Chr\u{200b}ome",
        " Chrome ",
        "",
        "\u{202e}",
        &long,
        &long,
    ] {
        rig.remote.pair(Way::Pc, None, name).unwrap();
    }
    let names = || -> Vec<String> { rig.remote.devices().into_iter().map(|d| d.name).collect() };
    let cut = format!("{} 2", "x".repeat(58));
    assert_eq!(
        names(),
        [
            "Chrome",
            "chrome 2",
            "Chrome 3",
            "Chrome 4",
            "Browser",
            "Browser 2",
            &"x".repeat(60),
            &cut
        ]
    );
}

#[test]
fn a_right_taken_back_counts_from_the_next_request_on() {
    let rig = rig();
    let cookie = rig.pair();
    let mut conn = rig.connect();
    assert!(ask_on(&rig, &mut conn, "/dp/me", &cookie).starts_with("HTTP/1.1 200"));
    lock(&rig.remote.devices)[0].rights = vec![Right::App];
    assert!(ask_on(&rig, &mut conn, "/dp/events", &cookie).starts_with("HTTP/1.1 403"));
    let mut conn = rig.connect();
    ask_on(&rig, &mut conn, "/app.js", "");
    assert!(ask_on(&rig, &mut conn, "/api/auth/session", &cookie).starts_with("HTTP/1.1 403"));
}

#[test]
fn remove_cuts_a_connection_that_waits_and_not_one_another_device_uses() {
    let rig = rig();
    let one = rig.pair();
    let first = rig.remote.devices()[0].id.clone();
    let two = rig.pair();
    let (mut its, mut its_page, mut shared) = (rig.connect(), rig.connect(), rig.connect());
    ask_on(&rig, &mut its, "/dp/me", &one);
    ask_on(&rig, &mut its_page, "/", &one);
    ask_on(&rig, &mut shared, "/dp/me", &one);
    ask_on(&rig, &mut shared, "/dp/me", &two);
    rig.remote.forget(&first).unwrap();
    assert!(is_cut(&mut its) && is_cut(&mut its_page));
    assert!(ask_on(&rig, &mut shared, "/dp/me", &two).starts_with("HTTP/1.1 200"));
    assert!(ask_on(&rig, &mut shared, "/dp/me", &one).starts_with("HTTP/1.1 401"));
}

#[test]
fn remove_leaves_what_another_device_is_being_sent_on_the_same_connection() {
    let rig = rig();
    let one = rig.pair();
    let first = rig.remote.devices()[0].id.clone();
    let two = rig.pair();
    let mut shared = rig.connect();
    ask_on(&rig, &mut shared, "/dp/me", &one);
    assert!(ask_on(&rig, &mut shared, "/dp/events", &two).starts_with("HTTP/1.1 200"));
    let mut heard = [0u8; 200];
    assert!(shared.read(&mut heard).unwrap() > 0, "its hello");
    rig.remote.forget(&first).unwrap();
    rig.remote.say(&json!({ "dp": "theme" }));
    let n = shared.read(&mut heard).unwrap();
    assert!(String::from_utf8_lossy(&heard[..n]).contains("theme"));
}

#[test]
fn a_refusal_arrives_whatever_the_client_still_sends() {
    let rig = rig();
    let long = "x".repeat(1024 * 1024);
    for _ in 0..10 {
        let answer = rig.ask("POST", "/api/projects", "", &long);
        assert!(answer.starts_with("HTTP/1.1 401"), "{answer:?}");
        assert!(answer.ends_with("}"), "{answer:?}");
    }
    // One that goes on for ever is let go all the same.
    let mut conn = rig.open("POST", "/api/projects", "", "");
    let start = Instant::now();
    while conn.write_all(&[b'x'; 1024]).is_ok() {
        std::thread::sleep(Duration::from_millis(5));
        assert!(start.elapsed() < Duration::from_secs(8));
    }
}

#[test]
fn a_door_that_closes_ends_every_connection() {
    for way in [Way::Pc, Way::Wifi, Way::Tailscale] {
        let rig = rig_of(way);
        let cookie = rig.pair();
        // Of a device, of nobody, and one that never asked.
        let (mut its, mut nobody, mut silent) = (rig.connect(), rig.connect(), rig.connect());
        ask_on(&rig, &mut its, "/dp/me", &cookie);
        ask_on(&rig, &mut nobody, "/app.js", "");
        rig.entrance.close();
        assert!(is_cut(&mut its), "{way:?}");
        // Closed, not yet stopped: it gives nothing more.
        assert!(ask_on(&rig, &mut nobody, "/app.js", "").starts_with("HTTP/1.1 403"));
        let mut nobody = rig.connect();
        std::thread::sleep(Duration::from_millis(200));
        rig.proxy.stop();
        assert!(is_cut(&mut nobody) && is_cut(&mut silent), "{way:?}");
    }
}

#[test]
fn an_unpaired_browser_gets_the_pairing_page_and_nothing_of_the_engine() {
    let rig = rig();
    let page = rig.ask("GET", "/", "", "");
    assert!(
        page.starts_with("HTTP/1.1 303") && page.contains("Location: /pair"),
        "{page}"
    );
    let pair = rig.ask("GET", "/pair", "", "");
    assert!(
        pair.starts_with("HTTP/1.1 200") && pair.contains("frame-ancestors 'none'"),
        "{pair}"
    );
    for path in ["/api/auth/session", "/ws", "/dp/events", "/dp/me"] {
        let answer = rig.ask("GET", path, "", "");
        assert!(answer.starts_with("HTTP/1.1 401"), "{path}: {answer}");
    }
    let made_up = rig.ask(
        "GET",
        "/api/auth/session",
        "Cookie: __Host-dp_device=made-up\r\n",
        "",
    );
    assert!(made_up.starts_with("HTTP/1.1 401"), "{made_up}");
}

#[test]
fn a_paired_browser_reaches_the_page_and_the_engine() {
    let rig = rig();
    let cookie = rig.pair();
    let page = rig.ask("GET", "/env/thread", &cookie, "");
    assert!(
        page.contains("<head><meta name=\"dp-remote\" content=\"1\">"),
        "{page}"
    );
    assert!(page.contains("frame-ancestors 'self'"), "{page}");
    let api = rig.ask("GET", "/api/auth/session", &cookie, "");
    assert!(api.starts_with("HTTP/1.1 200"), "{api}");
    assert!(api.contains("Authorization: Bearer engine-token"), "{api}");
    assert!(
        !api.contains("dp_device"),
        "the browser's secret stays here: {api}"
    );
    // What the gate's routes refuse stays refused.
    let refused = rig.ask("GET", "/oauth/token", &cookie, "");
    assert!(refused.starts_with("HTTP/1.1 403"), "{refused}");
    // The secret itself is nowhere on disk.
    let kept = std::fs::read_to_string(rig.dir.path().join("devices.json")).unwrap();
    let secret = cookie.trim().split('=').nth(1).unwrap();
    assert!(!kept.contains(secret) && kept.contains(&hash(secret)));
}

#[test]
fn a_code_is_used_once_and_few_tries_are_given() {
    let rig = rig();
    let code = rig.new_code();
    // Typed as shown on a screen: any case, with a dash.
    let typed = format!("{}-{}", &code[..5], &code[5..]).to_ascii_lowercase();
    assert!(rig.try_code(&typed).starts_with("HTTP/1.1 204"));
    assert!(rig.try_code(&code).starts_with("HTTP/1.1 403"), "spent");
    let code = rig.new_code();
    for _ in 0..CODE_TRIES {
        assert!(rig.try_code("0000000000").starts_with("HTTP/1.1 403"));
    }
    assert!(
        rig.try_code(&code).starts_with("HTTP/1.1 403"),
        "too many tries"
    );
    let old = rig.new_code();
    let new = rig.new_code();
    assert!(rig.try_code(&old).starts_with("HTTP/1.1 403"), "replaced");
    assert!(rig.try_code(&new).starts_with("HTTP/1.1 204"));
}

#[test]
fn a_late_code_and_no_code_open_nothing() {
    let rig = rig();
    assert!(rig.try_code("").starts_with("HTTP/1.1 403"));
    let code = rig.new_code();
    lock(&rig.remote.codes).get_mut(&Way::Pc).unwrap().until = Instant::now();
    assert!(rig.try_code(&code).starts_with("HTTP/1.1 403"));
}

#[test]
fn another_site_s_page_and_another_host_are_refused() {
    let rig = rig();
    let cookie = rig.pair();
    for extra in [
        "Origin: http://evil.example\r\n",
        "Sec-Fetch-Site: cross-site\r\n",
        "Sec-Fetch-Site: same-site\r\n",
    ] {
        let answer = rig.ask("GET", "/api/auth/session", &format!("{cookie}{extra}"), "");
        assert!(answer.starts_with("HTTP/1.1 403"), "{extra}: {answer}");
    }
    // A socket, or a call that changes something, says where it comes from.
    let socket = rig.ask("GET", "/ws", &format!("{cookie}Upgrade: websocket\r\n"), "");
    assert!(socket.starts_with("HTTP/1.1 403"), "{socket}");
    let post = rig.ask("POST", "/api/pull-requests/diff", &cookie, "{}");
    assert!(post.starts_with("HTTP/1.1 403"), "{post}");
    // A form of another site's cannot pair, nor use up the tries.
    let code = rig.new_code();
    for _ in 0..CODE_TRIES {
        assert!(
            rig.ask(
                "POST",
                "/pair",
                "Origin: http://evil.example\r\nContent-Type: application/json\r\n",
                "{\"code\":\"x\"}"
            )
            .starts_with("HTTP/1.1 403")
        );
    }
    assert!(rig.try_code(&code).starts_with("HTTP/1.1 204"));
    let mut conn = TcpStream::connect((Ipv4Addr::LOCALHOST, rig.port)).unwrap();
    write!(
        conn,
        "GET /pair HTTP/1.1\r\nHost: evil.example:{}\r\n\r\n",
        rig.port
    )
    .unwrap();
    let mut answer = String::new();
    conn.read_to_string(&mut answer).unwrap();
    assert!(answer.starts_with("HTTP/1.1 421"), "{answer}");
}

fn next_event(from: &mut impl io::BufRead) -> Value {
    loop {
        let mut line = String::new();
        assert!(from.read_line(&mut line).unwrap() > 0, "the events ended");
        if let Some(text) = line.trim().strip_prefix("data: ") {
            return serde_json::from_str(text).unwrap();
        }
    }
}

#[test]
fn a_page_hears_what_stands_then_what_comes_and_its_questions_reach_the_app() {
    let rig = rig();
    let cookie = rig.pair();
    assert_eq!(rig.heard.recv().unwrap(), (0, json!({ "paired": true })));
    rig.remote.say(&json!({ "dp": "agents", "n": 1 }));
    rig.remote.say(&json!({ "dp": "agents", "n": 2 }));
    let mut events = io::BufReader::new(rig.open("GET", "/dp/events", &cookie, ""));
    let hello = next_event(&mut events);
    let page = hello["page"].as_u64().unwrap();
    assert_eq!(
        next_event(&mut events)["n"],
        2,
        "the last of its kind alone"
    );
    rig.remote.say(&json!({ "dp": "theme" }));
    assert_eq!(next_event(&mut events)["dp"], "theme");
    let extra = format!("{cookie}{}Content-Type: application/json\r\n", rig.origin());
    let told = rig.ask(
        "POST",
        &format!("/dp/tell?page={page}"),
        &extra,
        "{\"who\":[]}",
    );
    assert!(told.starts_with("HTTP/1.1 204"), "{told}");
    assert_eq!(rig.heard.recv().unwrap(), (page, json!({ "who": [] })));
    rig.remote.answer(page, &json!({ "dp": "handed" }));
    assert_eq!(next_event(&mut events)["dp"], "handed");
    let unknown = rig.ask("POST", "/dp/tell?page=999", &extra, "{}");
    assert!(unknown.starts_with("HTTP/1.1 400"), "{unknown}");
}

#[test]
fn a_browser_taken_off_loses_what_it_has_open_and_the_others_do_not() {
    let rig = rig();
    let (one, two) = (rig.pair(), rig.pair());
    let mut events = io::BufReader::new(rig.open("GET", "/dp/events", &one, ""));
    next_event(&mut events);
    let first = rig
        .remote
        .devices()
        .into_iter()
        .find(|d| d.connected)
        .unwrap();
    rig.remote.forget(&first.id).unwrap();
    let mut rest = String::new();
    // Ended or reset, not timed out.
    if let Err(err) = events.read_to_string(&mut rest) {
        assert!(
            !matches!(
                err.kind(),
                io::ErrorKind::WouldBlock | io::ErrorKind::TimedOut
            ),
            "{err}"
        );
    }
    assert!(
        rig.ask("GET", "/dp/me", &one, "")
            .starts_with("HTTP/1.1 401")
    );
    assert!(
        rig.ask("GET", "/dp/me", &two, "")
            .starts_with("HTTP/1.1 200")
    );
    // The list outlives the run.
    let file = rig.dir.path().join("devices.json");
    assert_eq!(Remote::listed(&file).len(), 1);
    let again = Remote::new(file.clone(), Box::new(|_, _| {}), stub().0);
    assert_eq!(again.devices().len(), 1);
    Remote::forget_in(&file, &again.devices()[0].id).unwrap();
    assert!(Remote::listed(&file).is_empty());
}

/// A page left open asks for nothing, but it answers each ping.
#[test]
fn an_open_page_is_a_use_of_its_browser() {
    let rig = rig();
    let cookie = rig.pair();
    let own = format!("{}{cookie}", rig.origin());
    let (_, mut page) = app_socket(&rig, &own);
    page.hear();
    let nearly = now_ms() - LIFE_MS + 60_000;
    lock(&rig.remote.devices)[0].seen = nearly;
    page.raw(crate::chat_client::ws::PONG, b"");
    page.call(1, "ping", json!({}));
    assert!(lock(&rig.remote.devices)[0].seen > nearly);
    // Off the list, its next answer is its last.
    lock(&rig.remote.devices)[0].seen -= LIFE_MS + 1;
    page.raw(crate::chat_client::ws::PONG, b"");
    assert!(is_cut(&mut page.0));
}

#[test]
fn a_browser_not_seen_for_long_pairs_again() {
    let rig = rig();
    let cookie = rig.pair();
    lock(&rig.remote.devices)[0].seen -= LIFE_MS + 1;
    assert!(
        rig.ask("GET", "/dp/me", &cookie, "")
            .starts_with("HTTP/1.1 401")
    );
}

#[test]
fn over_wifi_and_tailscale_a_browser_pairs_and_only_the_address_answers() {
    for way in [Way::Wifi, Way::Tailscale] {
        let rig = rig_of(way);
        let cookie = rig.pair();
        let api = rig.ask("GET", "/api/auth/session", &cookie, "");
        assert!(api.starts_with("HTTP/1.1 200"), "{way:?}: {api}");
        assert!(!api.contains("dp_"), "the secret stays here: {api}");
        for host in ["dummyplane.localhost", "127.0.0.1", "evil.example"] {
            let mut conn = TcpStream::connect((Ipv4Addr::LOCALHOST, rig.port)).unwrap();
            let port = rig.port;
            write!(conn, "GET /pair HTTP/1.1\r\nHost: {host}:{port}\r\n\r\n").unwrap();
            let mut answer = String::new();
            conn.read_to_string(&mut answer).unwrap();
            assert!(
                answer.starts_with("HTTP/1.1 421"),
                "{way:?} {host}: {answer}"
            );
        }
        // The right name over the wrong scheme is another origin.
        let origin = rig.entrance.origin();
        let other = match origin.strip_prefix("https") {
            Some(rest) => format!("http{rest}"),
            None => origin.replacen("http", "https", 1),
        };
        let socket = rig.ask(
            "GET",
            "/ws",
            &format!("{cookie}Upgrade: websocket\r\nOrigin: {other}\r\n"),
            "",
        );
        assert!(socket.starts_with("HTTP/1.1 403"), "{way:?}: {socket}");
    }
}

#[test]
fn a_secret_is_good_for_the_way_it_was_paired_by_alone() {
    let wifi = rig_of(Way::Wifi);
    let cookie = wifi.pair();
    let secret = cookie.trim().split_once('=').unwrap().1.to_string();
    // The same list of devices behind the other doors.
    for way in [Way::Pc, Way::Tailscale] {
        let dir = tempfile::tempdir().unwrap();
        std::fs::copy(
            wifi.dir.path().join("devices.json"),
            dir.path().join("devices.json"),
        )
        .unwrap();
        let other = rig_in(way, dir);
        for name in ["__Host-dp_device", "dp_wifi_device"] {
            let answer = other.ask("GET", "/dp/me", &format!("Cookie: {name}={secret}\r\n"), "");
            assert!(
                answer.starts_with("HTTP/1.1 401"),
                "{way:?} {name}: {answer}"
            );
        }
    }
    // Nor does a link made for one way open another.
    wifi.remote.new_code(Way::Wifi);
    let code = wifi.remote.new_code(Way::Pc);
    assert!(wifi.try_code(&code).starts_with("HTTP/1.1 403"));
}

#[test]
fn one_device_s_wrong_codes_stop_it_alone_and_all_together_kill_the_code() {
    let rig = rig_of(Way::Tailscale);
    let from = |n: u8| format!("X-Forwarded-For: 100.64.0.{n}\r\n");
    let code = rig.new_code();
    for _ in 0..CODE_TRIES {
        rig.try_code_as("0000000000", &from(1));
    }
    // It may not find it any more, and the person's phone still pairs.
    assert!(rig.try_code_as(&code, &from(1)).starts_with("HTTP/1.1 403"));
    // A name written before the one Tailscale adds is not believed.
    let made_up = "X-Forwarded-For: 100.64.0.99, 100.64.0.1\r\n";
    assert!(rig.try_code_as(&code, made_up).starts_with("HTTP/1.1 403"));
    assert!(rig.try_code_as(&code, &from(2)).starts_with("HTTP/1.1 204"));

    let code = rig.new_code();
    // One device under a few addresses does not get there.
    for n in 0..30 {
        rig.try_code_as("0000000000", &from(n % 6));
    }
    assert!(lock(&rig.remote.codes).contains_key(&Way::Tailscale));
    for n in 0..CODE_TRIES_ALL {
        let ip = IpAddr::from([100, 65, (n / 200) as u8, (n % 200) as u8]);
        rig.remote.take_code(Way::Tailscale, "0000000000", ip);
    }
    let late = rig.try_code_as(&code, &from(200));
    assert!(late.starts_with("HTTP/1.1 403"), "{late}");

    // On the Wi-Fi nobody stands between: what a device says of itself is not read.
    let rig = rig_of(Way::Wifi);
    let code = rig.new_code();
    for n in 0..CODE_TRIES {
        rig.try_code_as("0000000000", &from(n));
    }
    assert!(rig.try_code_as(&code, &from(9)).starts_with("HTTP/1.1 403"));
}

#[test]
fn a_way_that_closes_cuts_its_own_and_frees_its_port() {
    let rig = rig_of(Way::Wifi);
    let cookie = rig.pair();
    let code = rig.new_code();
    let mut events = io::BufReader::new(rig.open("GET", "/dp/events", &cookie, ""));
    next_event(&mut events);
    // Another way's code outlives it.
    rig.remote.new_code(Way::Pc);
    rig.entrance.close();
    let mut rest = String::new();
    if let Err(err) = events.read_to_string(&mut rest) {
        assert!(
            !matches!(
                err.kind(),
                io::ErrorKind::WouldBlock | io::ErrorKind::TimedOut
            ),
            "{err}"
        );
    }
    let late = rig.ask("GET", "/dp/me", &cookie, "");
    assert!(late.starts_with("HTTP/1.1 403"), "{late}");
    assert!(rig.try_code(&code).starts_with("HTTP/1.1 403"));
    assert!(lock(&rig.remote.codes).contains_key(&Way::Pc));
    assert_eq!(rig.remote.devices().len(), 1, "it stays on the list");
    rig.proxy.stop();
    TcpListener::bind((Ipv4Addr::LOCALHOST, rig.port)).unwrap();
}

#[test]
fn a_browser_of_before_the_other_ways_is_this_pc_s() {
    let dir = tempfile::tempdir().unwrap();
    let old = json!([{ "id": "1", "name": "Edge", "hash": hash("s"), "paired": now_ms(), "seen": now_ms() }]);
    std::fs::write(dir.path().join("devices.json"), old.to_string()).unwrap();
    let rig = rig_in(Way::Pc, dir);
    let answer = rig.ask("GET", "/dp/me", "Cookie: __Host-dp_device=s\r\n", "");
    assert!(answer.starts_with("HTTP/1.1 200"), "{answer}");
    assert_eq!(lock(&rig.remote.devices)[0].rights, [Right::Chats]);
}

#[test]
fn a_browser_is_given_every_right_and_one_without_the_chats_gets_none_of_them() {
    let rig = rig();
    let cookie = rig.pair();
    let rights = rig.remote.devices.lock().unwrap()[0].rights.clone();
    assert_eq!(rights, [Right::Chats, Right::App, Right::Terminals]);
    // A right this version does not know does not lose the list.
    let read: Vec<Right> = serde_json::from_str("[\"chats\",\"later\"]").unwrap();
    assert_eq!(read, [Right::Chats, Right::Unknown]);
    lock(&rig.remote.devices)[0].rights = vec![Right::App];
    for path in ["/api/auth/session", "/dp/events"] {
        let answer = rig.ask("GET", path, &cookie, "");
        assert!(answer.starts_with("HTTP/1.1 403"), "{path}: {answer}");
    }
}

/// The proofs of the review of 66516317, S1 to S3.
#[test]
fn a_browser_dropped_to_make_room_loses_what_it_has_open() {
    let engine = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
    let rig = rig_with(
        Way::Wifi,
        tempfile::tempdir().unwrap(),
        engine.local_addr().unwrap().port(),
    );
    let first = rig.pair();
    let mut events = io::BufReader::new(rig.open("GET", "/dp/events", &first, ""));
    next_event(&mut events);
    let socket = format!(
        "{first}{}Upgrade: websocket\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n",
        rig.origin()
    );
    let mut ws = io::BufReader::new(rig.open("GET", "/ws", &socket, ""));
    let (mut engine, _) = engine.accept().unwrap();
    let _ = engine.read(&mut [0u8; 4096]).unwrap();
    engine
        .write_all(b"HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\n\r\n")
        .unwrap();
    let mut line = String::new();
    io::BufRead::read_line(&mut ws, &mut line).unwrap();
    assert!(line.contains(" 101 "), "{line}");
    // It is the one seen longest ago.
    lock(&rig.remote.devices)[0].seen -= 1000;
    for _ in 0..DEVICES_MOST {
        rig.pair();
    }
    assert_eq!(rig.remote.devices().len(), DEVICES_MOST);
    for mut open in [events, ws] {
        let mut rest = String::new();
        if let Err(err) = open.read_to_string(&mut rest) {
            assert!(
                !matches!(
                    err.kind(),
                    io::ErrorKind::WouldBlock | io::ErrorKind::TimedOut
                ),
                "still open: {err}"
            );
        }
    }
}

#[test]
fn a_wifi_secret_opens_its_own_address_on_its_own_network_alone() {
    let rig = rig_of(Way::Wifi);
    let cookie = rig.pair();
    let own = rig.entrance.origin();
    let me = |origin: &str, network: Option<&str>| {
        let door = Entrance::new(
            rig.remote.clone(),
            Way::Wifi,
            origin,
            network.map(str::to_string),
        );
        let head = proxy::parse_head(&format!("GET /dp/me HTTP/1.1\r\n{cookie}\r\n")).unwrap();
        door.remote
            .device_of(Way::Wifi, door.at.as_ref(), &head)
            .is_some()
    };
    assert!(me(own, Some("home")));
    assert!(!me("http://10.0.0.5:4680", Some("home")), "another address");
    assert!(!me(own, Some("cafe")), "the same address elsewhere");
    assert!(!me(own, None), "nobody knows where");
    // One written before it said where opens no Wi-Fi door.
    lock(&rig.remote.devices)[0].at = None;
    assert!(!me(own, Some("home")) && !me(own, None));
}

#[test]
fn one_address_cannot_fill_the_wifi_door() {
    let rig = rig_of(Way::Wifi);
    let cookie = rig.pair();
    // Paired browsers' connections do not count.
    let pages: Vec<_> = (0..WAITING_MOST + 4)
        .map(|_| {
            let mut page = io::BufReader::new(rig.open("GET", "/dp/events", &cookie, ""));
            next_event(&mut page);
            page
        })
        .collect();
    let here = IpAddr::V4(Ipv4Addr::LOCALHOST);
    let count = || lock(&rig.entrance.waiting).get(&here).copied().unwrap_or(0);
    let until = Instant::now() + Duration::from_secs(5);
    let silent: Vec<_> = (0..WAITING_MOST)
        .map(|_| TcpStream::connect((Ipv4Addr::LOCALHOST, rig.port)).unwrap())
        .collect();
    while count() < WAITING_MOST && Instant::now() < until {
        std::thread::sleep(Duration::from_millis(10));
    }
    assert_eq!(count(), WAITING_MOST);
    assert_eq!(rig.ask("GET", "/pair", "", ""), "", "one too many of it");
    // Another address has room.
    let other = rig.entrance.arrives(IpAddr::from([192, 168, 7, 30]));
    assert!(matches!(other, Ok(Some(_))));
    drop(other);
    drop(silent);
    while count() > 0 && Instant::now() < until {
        std::thread::sleep(Duration::from_millis(10));
    }
    // One that is kept counts while it waits, until a paired browser asks something over it.
    let mut kept = rig.connect();
    ask_on(&rig, &mut kept, "/app.js", "");
    assert_eq!(count(), 1);
    ask_on(&rig, &mut kept, "/dp/me", &cookie);
    assert_eq!(count(), 0);
    while count() > 0 && Instant::now() < until {
        std::thread::sleep(Duration::from_millis(10));
    }
    assert!(lock(&rig.entrance.waiting).is_empty(), "given back");
    assert!(rig.ask("GET", "/pair", "", "").starts_with("HTTP/1.1 200"));
    drop(pages);
    // The other ways' connections all come from this PC.
    let rig = rig_of(Way::Tailscale);
    let held: Vec<_> = (0..40).map(|_| rig.entrance.arrives(here)).collect();
    assert!(held.iter().all(|h| matches!(h, Ok(None))));
}

#[test]
fn the_whole_app_s_socket_opens_for_a_browser_that_may_and_its_own_page_alone() {
    for way in [Way::Pc, Way::Wifi, Way::Tailscale] {
        let rig = rig_of(way);
        let cookie = rig.pair();
        let own = format!("{}{cookie}", rig.origin());
        let (head, mut page) = app_socket(&rig, &own);
        assert!(head.starts_with("HTTP/1.1 101"), "{way:?}: {head}");
        assert_eq!(page.hear()["rights"], json!(["chats", "app", "terminals"]));
        assert_eq!(page.call(1, "ping", json!({}))["value"], "pong");
        for (extra, status) in [
            (rig.origin(), "401"),
            (cookie.clone(), "403"),
            (format!("Origin: https://evil.test\r\n{cookie}"), "403"),
            (format!("{own}Sec-Fetch-Site: cross-site\r\n"), "403"),
            (format!("{own}Content-Length: 2\r\n"), "400"),
        ] {
            let (head, _) = app_socket(&rig, &extra);
            assert!(
                head.starts_with(&format!("HTTP/1.1 {status}")),
                "{way:?} {extra}: {head}"
            );
        }
        let plain = rig.ask("GET", "/dp/app", &own, "");
        assert!(plain.starts_with("HTTP/1.1 400"), "{plain}");
    }
}

#[test]
fn a_browser_paired_before_has_its_chats_and_no_more_until_it_pairs_again() {
    let rig = rig();
    let cookie = rig.pair();
    let file = rig.dir.path().join("devices.json");
    // As it was kept before rights were.
    let mut kept: Value = serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
    kept[0].as_object_mut().unwrap().remove("rights");
    *lock(&rig.remote.devices) = serde_json::from_value(kept).unwrap();
    assert_eq!(rig.remote.devices()[0].rights, [Right::Chats]);
    let own = format!("{}{cookie}", rig.origin());
    let (head, _) = app_socket(&rig, &own);
    assert!(head.starts_with("HTTP/1.1 403"), "{head}");
    let me = rig.ask("GET", "/dp/me", &cookie, "");
    assert!(me.ends_with(r#"{"rights":["chats"]}"#), "{me}");
    assert!(
        rig.ask("GET", "/api/auth/session", &cookie, "")
            .starts_with("HTTP/1.1 200")
    );
    let again = rig.pair();
    let me = rig.ask("GET", "/dp/me", &again, "");
    assert!(
        me.ends_with(r#"{"rights":["chats","app","terminals"]}"#),
        "{me}"
    );
}

#[test]
fn a_right_taken_back_and_a_browser_taken_off_count_at_once_on_an_open_socket() {
    let rig = rig();
    let (one, two) = (rig.pair(), rig.pair());
    let open = |cookie: &str| {
        let (_, mut page) = app_socket(&rig, &format!("{}{cookie}", rig.origin()));
        page.hear();
        page
    };
    let (mut first, mut second) = (open(&one), open(&two));
    assert_eq!(first.call(1, "ping", json!({}))["ok"], true);
    lock(&rig.remote.devices)[0].rights = vec![Right::Chats];
    let refused = first.call(2, "ping", json!({}));
    assert_eq!(refused["error"]["kind"], "right", "{refused}");
    assert_eq!(rig.ran.try_iter().count(), 1);
    let id = rig.remote.devices()[0].id.clone();
    rig.remote.forget(&id).unwrap();
    assert!(is_cut(&mut first.0));
    let left = rig.told.iter().find(|t| matches!(t, Told::Left { .. }));
    assert_eq!(left, Some(Told::Left { page: 1 }));
    assert_eq!(second.call(3, "ping", json!({}))["ok"], true);
    // The way closed: every page of it.
    rig.entrance.close();
    assert!(is_cut(&mut second.0));
}

#[test]
fn the_whole_app_s_page_and_its_files_come_from_the_app_s_own_build() {
    let rig = rig();
    let cookie = rig.pair();
    for path in ["/app", "/app/", "/app/p1/tab.2", "/app?x=1"] {
        let page = rig.ask("GET", path, &cookie, "");
        assert!(page.starts_with("HTTP/1.1 200"), "{path}: {page}");
        assert!(page.ends_with("app</html>"), "{path}: {page}");
        assert!(page.contains("frame-ancestors 'none'"), "{page}");
        assert!(
            page.contains("script-src 'self' 'wasm-unsafe-eval' 'sha256-"),
            "{page}"
        );
        assert!(page.contains("frame-src 'self'") && page.contains("Cache-Control: no-store"));
        // Not paired: to the pairing page.
        let sent = rig.ask("GET", path, "", "");
        assert!(sent.contains("Location: /pair"), "{path}: {sent}");
    }
    let code = rig.ask("GET", "/assets/app-1.js", "", "");
    assert!(
        code.ends_with(&self::code()) && code.contains("immutable"),
        "{code}"
    );
    let mut small = Vec::new();
    rig.open("GET", "/assets/app-1.js", "Accept-Encoding: gzip\r\n", "")
        .read_to_end(&mut small)
        .unwrap();
    let small = String::from_utf8_lossy(&small);
    assert!(small.contains("Content-Encoding: gzip") && small.len() < 600);
    for path in ["/fonts/a.woff2", "/favicon.svg"] {
        let answer = rig.ask("GET", path, "", "");
        assert!(answer.starts_with("HTTP/1.1 200"), "{path}: {answer}");
    }
    // The client's own come first, and what is no file of the page's is not there.
    assert!(rig.ask("GET", "/app.js", "", "").ends_with("x"));
    for path in [
        "/app.html",
        "/widget.html",
        "/secret.json",
        "/assets/App-1.js",
        "/assets/../secret.json",
        "/assets/gone.js",
    ] {
        let answer = rig.ask("GET", path, &cookie, "");
        assert!(answer.starts_with("HTTP/1.1 404"), "{path}: {answer}");
    }
    assert!(
        rig.ask("GET", "/index.html", "", "")
            .contains("chat</html>")
    );
}

/// Not a test: serves a built client to a browser against a running engine, for a live check by hand. DP_LIVE_ENGINE_PORT,
/// DP_LIVE_TOKEN, DP_LIVE_BUNDLE, DP_LIVE_KIT (the instance a launch is put on), DP_LIVE_SECONDS, DP_LIVE_DIR: there, the
/// pairing link is written to `link.txt`, and each line put in `say.jsonl` before the start is said to the pages.
/// `cargo test --lib chat_client::remote::tests::live -- --ignored`.
#[test]
#[ignore]
fn live() {
    struct Env(u16, String);
    impl Engine for Env {
        fn target(&self) -> Option<(u16, String)> {
            Some((self.0, self.1.clone()))
        }
    }
    struct Kit(String);
    impl gate::Chats for Kit {
        fn bound(&self, _: &str) -> bool {
            false
        }
    }
    impl Judge for Kit {
        fn ask(&self, ask: gate::Ask, mut payload: Value) -> Verdict {
            eprintln!("asked: {} {:?} {}", ask.tag, ask.command, ask.about);
            if ask.about == "launch" || ask.about == "model" {
                payload["modelSelection"]["instanceId"] = json!(self.0);
                return Verdict::Payload(payload);
            }
            Verdict::Pass
        }
    }
    let var = |name: &str| std::env::var(name).unwrap_or_else(|_| panic!("{name} is unset"));
    let dir = PathBuf::from(var("DP_LIVE_DIR"));
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
    let port = listener.local_addr().unwrap().port();
    // DP_LIVE_WIFI: a name to serve as the local network's, over plain HTTP. Still on loopback.
    let entrance_of = |remote: &Arc<Remote>| match std::env::var("DP_LIVE_WIFI") {
        Ok(name) => Entrance::new(
            remote.clone(),
            Way::Wifi,
            &format!("http://{name}:{port}"),
            None,
        ),
        Err(_) => Entrance::new(
            remote.clone(),
            Way::Pc,
            &format!("http://dummyplane.localhost:{port}"),
            None,
        ),
    };
    let remote = Arc::new(Remote::new(
        dir.join("devices.json"),
        Box::new(|page, message| eprintln!("told by {page}: {message}")),
        stub().0,
    ));
    let entrance = Arc::new(entrance_of(&remote));
    let settings = Settings {
        bundle: PathBuf::from(var("DP_LIVE_BUNDLE")),
        app: None,
        door: Door::Remote(entrance.clone()),
    };
    let engine = Env(
        var("DP_LIVE_ENGINE_PORT").parse().unwrap(),
        var("DP_LIVE_TOKEN"),
    );
    let _proxy = start_on(
        listener,
        settings,
        Arc::new(engine),
        Arc::new(Kit(var("DP_LIVE_KIT"))),
    )
    .unwrap();
    for line in std::fs::read_to_string(dir.join("say.jsonl"))
        .unwrap_or_default()
        .lines()
    {
        remote.say(&serde_json::from_str(line).unwrap());
    }
    std::fs::write(dir.join("link.txt"), entrance.link()).unwrap();
    let until = Instant::now() + Duration::from_secs(var("DP_LIVE_SECONDS").parse().unwrap());
    while Instant::now() < until {
        // A file named `forget` takes every browser off, as Remove does.
        if std::fs::remove_file(dir.join("forget")).is_ok() {
            for device in remote.devices() {
                remote.forget(&device.id).unwrap();
            }
        }
        std::thread::sleep(Duration::from_millis(200));
    }
}

const EDIT: &str = "0b9a5c1e-3f61-4c0e-9d51-6b7a0e2f4c11";

fn edit(note: usize) -> Value {
    let args = json!({ "nodeId": "n", "text": note.to_string(), "was": "" });
    json!({ "t": "edit", "id": EDIT, "edit": "noteText", "args": args })
}

/// The edits the window heard of so far.
fn edits(rig: &Rig) -> usize {
    let told = rig.told.try_iter();
    told.filter(|t| matches!(t, Told::Edit { .. })).count()
}

#[test]
fn an_edit_is_taken_of_no_browser_with_its_chats_alone() {
    let rig = rig();
    let cookie = rig.pair();
    let own = format!("{}{cookie}", rig.origin());
    let (_, mut page) = app_socket(&rig, &own);
    page.hear();
    page.say(&edit(0));
    page.call(1, "ping", json!({}));
    assert_eq!(edits(&rig), 1);
    // Taken back while its page is open.
    lock(&rig.remote.devices)[0].rights = vec![Right::Chats];
    page.say(&edit(1));
    let refused = page.hear();
    assert_eq!(
        (&refused["t"], &refused["id"], &refused["error"]["kind"]),
        (&json!("acted"), &json!(EDIT), &json!("right"))
    );
    assert_eq!(edits(&rig), 0);
    // And it opens no other.
    let (head, _) = app_socket(&rig, &own);
    assert!(head.starts_with("HTTP/1.1 403"), "{head}");
}

/// What it said before it was taken off, and that waits for its turn, is not passed on after it.
#[test]
fn an_edit_that_waits_goes_with_the_browser_that_is_taken_off() {
    let rig = rig();
    let cookie = rig.pair();
    let (_, mut page) = app_socket(&rig, &format!("{}{cookie}", rig.origin()));
    page.hear();
    // More than a browser says at once: the last wait in the socket, 40 a second.
    let all = 400;
    for note in 0..all {
        page.say(&edit(note));
    }
    let until = Instant::now() + Duration::from_secs(10);
    let mut before = 0;
    while before < 160 && Instant::now() < until {
        before += edits(&rig);
        std::thread::sleep(Duration::from_millis(5));
    }
    let id = rig.remote.devices()[0].id.clone();
    rig.remote.forget(&id).unwrap();
    // One may have been on its way at that very moment.
    before += edits(&rig);
    std::thread::sleep(Duration::from_millis(1500));
    let after = edits(&rig);
    assert!((160..200).contains(&before), "{before} before");
    assert!(after <= 1, "{after} after");
    page.0
        .set_read_timeout(Some(Duration::from_secs(5)))
        .unwrap();
    let mut rest = Vec::new();
    let ended = page.0.read_to_end(&mut rest);
    assert!(
        !ended.is_err_and(|err| matches!(
            err.kind(),
            io::ErrorKind::WouldBlock | io::ErrorKind::TimedOut
        )),
        "its socket still stands"
    );
}

#[test]
fn a_paired_page_is_told_that_the_pc_changes_the_shortcuts_and_the_prices() {
    let engine = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
    let rig = rig_with(
        Way::Pc,
        tempfile::tempdir().unwrap(),
        engine.local_addr().unwrap().port(),
    );
    let head = format!("{}{}{SOCKET}", rig.pair(), rig.origin());
    let mut page = io::BufReader::new(rig.open("GET", "/ws", &head, ""));
    let (mut engine, _) = engine.accept().unwrap();
    let _ = engine.read(&mut [0u8; 4096]).unwrap();
    engine
        .write_all(b"HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\n\r\n")
        .unwrap();
    let mut line = String::new();
    while line != "\r\n" {
        line.clear();
        assert!(io::BufRead::read_line(&mut page, &mut line).unwrap() > 0);
    }
    let mut ask = |tag: &str, payload: Value| {
        let frame =
            json!({ "_tag": "Request", "id": "1", "tag": tag, "payload": payload, "headers": [] });
        super::super::ws::write_frame(
            page.get_mut(),
            super::super::ws::TEXT,
            frame.to_string().as_bytes(),
            true,
        )
        .unwrap();
    };
    ask(
        "server.upsertKeybinding",
        json!({ "key": "mod+k", "command": "chat.new" }),
    );
    ask(
        "server.updateSettings",
        json!({ "patch": { "usagePriceOverrides": {} } }),
    );
    // What stays its own goes on to the engine, the first it hears of this page.
    ask(
        "server.updateSettings",
        json!({ "patch": { "snoozeLimitedThreads": true } }),
    );
    for _ in 0..2 {
        let said = super::super::ws::read_message(&mut page).unwrap().payload;
        let said = String::from_utf8(said).unwrap();
        assert!(said.contains("changed on the PC"), "{said}");
    }
    engine
        .set_read_timeout(Some(Duration::from_secs(5)))
        .unwrap();
    let heard = super::super::ws::read_message(&mut engine).unwrap().payload;
    let heard = String::from_utf8(heard).unwrap();
    assert!(heard.contains("snoozeLimitedThreads"), "{heard}");
}

#[test]
fn a_paired_browser_reads_the_background_by_its_name_and_no_one_else_does() {
    let rig = rig();
    let kept = rig.dir.path().join("backgrounds");
    std::fs::create_dir(&kept).unwrap();
    std::fs::write(kept.join("bg-1.png"), b"\x89PNG\r\n\x1a\nthe picture").unwrap();
    std::fs::write(kept.join("notes.png"), b"\x89PNG\r\n\x1a\nanother file").unwrap();
    // The bytes are not text: read whole, the head and the body apart.
    let ask = |path: &str, extra: &str| {
        let mut all = Vec::new();
        let _ = rig.open("GET", path, extra, "").read_to_end(&mut all);
        String::from_utf8_lossy(&all).into_owned()
    };
    let cookie = rig.pair();
    assert!(ask("/dp/ground?name=bg-1.png", "").starts_with("HTTP/1.1 401"));
    let answer = ask("/dp/ground?name=bg-1.png", &cookie);
    assert!(answer.starts_with("HTTP/1.1 200"), "{answer}");
    assert!(answer.contains("Content-Type: image/png\r\n"), "{answer}");
    assert!(
        answer.contains("Cache-Control: private, max-age=31536000, immutable\r\n"),
        "{answer}"
    );
    assert!(answer.ends_with("the picture"), "{answer}");
    // Only a name the app gave a picture: no other file of the folder, nothing outside it, nothing that is not there.
    for name in ["notes.png", "../devices.json", "bg-2.png", ""] {
        let answer = ask(&format!("/dp/ground?name={name}"), &cookie);
        assert!(answer.starts_with("HTTP/1.1 404"), "{name}: {answer}");
    }
    // Another site's page is refused, paired cookie and all.
    let other = format!("{cookie}Sec-Fetch-Site: cross-site\r\n");
    assert!(ask("/dp/ground?name=bg-1.png", &other).starts_with("HTTP/1.1 403"));
}
