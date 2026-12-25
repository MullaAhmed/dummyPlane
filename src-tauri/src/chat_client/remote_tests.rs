//! The door of the person's browsers, over the real server and a stand-in engine that answers every call.

use super::*;
use crate::chat_client::gate;
use crate::chat_client::proxy::{Door, Engine, Judge, Proxy, Settings, Verdict, start_on};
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

struct Rig {
    proxy: Proxy,
    remote: Arc<Remote>,
    port: u16,
    heard: Receiver<(u64, Value)>,
    dir: tempfile::TempDir,
}

fn rig() -> Rig {
    let dir = tempfile::tempdir().unwrap();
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
    let remote = Arc::new(Remote::new(
        &format!("http://dp.localhost:{port}"),
        dir.path().join("devices.json"),
        Box::new(move |page, message| {
            let _ = lock(&tx).send((page, message));
        }),
    ));
    let settings = Settings {
        bundle: dir.path().to_path_buf(),
        door: Door::Remote(remote.clone()),
    };
    let proxy = start_on(
        listener,
        settings,
        Arc::new(Fixed(engine())),
        Arc::new(Never),
    )
    .unwrap();
    Rig {
        proxy,
        remote,
        port,
        heard,
        dir,
    }
}

impl Drop for Rig {
    fn drop(&mut self) {
        self.proxy.stop();
    }
}

impl Rig {
    fn open(&self, method: &str, path: &str, extra: &str, body: &str) -> TcpStream {
        let mut conn = TcpStream::connect((Ipv4Addr::LOCALHOST, self.port)).unwrap();
        conn.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        write!(
            conn,
            "{method} {path} HTTP/1.1\r\nHost: dp.localhost:{}\r\nContent-Length: {}\r\n{extra}\r\n{body}",
            self.port,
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
        format!("Origin: http://dp.localhost:{}\r\n", self.port)
    }

    fn try_code(&self, code: &str) -> String {
        let extra = format!("{}Content-Type: application/json\r\n", self.origin());
        self.ask(
            "POST",
            "/pair",
            &extra,
            &json!({ "code": code, "name": "Edge" }).to_string(),
        )
    }

    /// Pairs a browser: its cookie header.
    fn pair(&self) -> String {
        let answer = self.try_code(&self.remote.new_code());
        assert!(answer.starts_with("HTTP/1.1 204"), "{answer}");
        let set = answer
            .lines()
            .find_map(|l| l.strip_prefix("Set-Cookie: "))
            .unwrap();
        assert!(set.contains("HttpOnly; Secure; SameSite=Lax"), "{set}");
        format!("Cookie: {}\r\n", set.split(';').next().unwrap())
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
    assert!(page.contains("frame-ancestors 'none'"), "{page}");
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
    let code = rig.remote.new_code();
    // Typed as shown on a screen: any case, with a dash.
    let typed = format!("{}-{}", &code[..5], &code[5..]).to_ascii_lowercase();
    assert!(rig.try_code(&typed).starts_with("HTTP/1.1 204"));
    assert!(rig.try_code(&code).starts_with("HTTP/1.1 403"), "spent");
    let code = rig.remote.new_code();
    for _ in 0..CODE_TRIES {
        assert!(rig.try_code("0000000000").starts_with("HTTP/1.1 403"));
    }
    assert!(
        rig.try_code(&code).starts_with("HTTP/1.1 403"),
        "too many tries"
    );
    let old = rig.remote.new_code();
    let new = rig.remote.new_code();
    assert!(rig.try_code(&old).starts_with("HTTP/1.1 403"), "replaced");
    assert!(rig.try_code(&new).starts_with("HTTP/1.1 204"));
}

#[test]
fn a_late_code_and_no_code_open_nothing() {
    let rig = rig();
    assert!(rig.try_code("").starts_with("HTTP/1.1 403"));
    let code = rig.remote.new_code();
    lock(&rig.remote.code).as_mut().unwrap().until = Instant::now();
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
    let code = rig.remote.new_code();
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
            .starts_with("HTTP/1.1 204")
    );
    // The list outlives the run.
    let file = rig.dir.path().join("devices.json");
    assert_eq!(Remote::listed(&file).len(), 1);
    let again = Remote::new("http://dp.localhost:1", file.clone(), Box::new(|_, _| {}));
    assert_eq!(again.devices().len(), 1);
    Remote::forget_in(&file, &again.devices()[0].id).unwrap();
    assert!(Remote::listed(&file).is_empty());
}

#[test]
fn a_browser_not_seen_for_long_pairs_again() {
    let rig = rig();
    let cookie = rig.pair();
    lock(&rig.remote.devices)[0].seen -= DEVICE_LIFE_MS + 1;
    assert!(
        rig.ask("GET", "/dp/me", &cookie, "")
            .starts_with("HTTP/1.1 401")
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
    let remote = Arc::new(Remote::new(
        &format!("http://dummyplane.localhost:{port}"),
        dir.join("devices.json"),
        Box::new(|page, message| eprintln!("told by {page}: {message}")),
    ));
    let settings = Settings {
        bundle: PathBuf::from(var("DP_LIVE_BUNDLE")),
        door: Door::Remote(remote.clone()),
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
    std::fs::write(
        dir.join("link.txt"),
        format!("{}/pair#{}", remote.origin(), remote.new_code()),
    )
    .unwrap();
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
