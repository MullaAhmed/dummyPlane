//! The proxy against a stand-in engine on loopback: what reaches the engine, what the page gets back.

use super::*;
use serde_json::json;
use std::io::BufReader;
use std::sync::mpsc::{Receiver, channel};

const SECRET: &str = "s3cr3t";

/// What the stand-in engine heard: request heads, and the RPC socket's messages.
enum Heard {
    Head(Head),
    Message(String),
}

/// A stand-in engine: answers HTTP with the headers it got, takes the RPC socket and records its messages. A message
/// `"parts"` is answered with a frame in three parts.
fn engine() -> (u16, Receiver<Heard>) {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
    let port = listener.local_addr().unwrap().port();
    let (tx, rx) = channel();
    std::thread::spawn(move || {
        for conn in listener.incoming() {
            let Ok(mut conn) = conn else { continue };
            let tx = tx.clone();
            std::thread::spawn(move || {
                let Ok((text, _)) = read_head(&mut conn) else {
                    return;
                };
                let head = parse_head(&text).unwrap();
                let _ = tx.send(Heard::Head(head.clone()));
                if head.upgrade() {
                    let key = head.header("sec-websocket-key").unwrap().to_string();
                    let answer = format!(
                        "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: {}\r\n\r\n",
                        ws::accept_key(&key)
                    );
                    conn.write_all(answer.as_bytes()).unwrap();
                    while let Ok(message) = ws::read_message(&mut conn) {
                        if message.opcode != ws::TEXT {
                            break;
                        }
                        let text = String::from_utf8(message.payload).unwrap();
                        if text.contains("\"parts\"") {
                            for part in [
                                "\u{1e}{\"_tag\":",
                                "\u{1e}\"Exit\",",
                                "\"requestId\":\"9\"}",
                            ] {
                                ws::write_frame(&mut conn, ws::TEXT, part.as_bytes(), false)
                                    .unwrap();
                            }
                        }
                        let _ = tx.send(Heard::Message(text));
                    }
                } else {
                    let seen: Vec<String> = head
                        .headers
                        .iter()
                        .map(|(n, v)| format!("{}={v}", n.to_ascii_lowercase()))
                        .collect();
                    let body = seen.join("\n");
                    let answer = format!(
                        "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nSet-Cookie: t3_session=x\r\nAccess-Control-Allow-Origin: *\r\nX-Seen: 1\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = conn.write_all(answer.as_bytes());
                }
            });
        }
    });
    (port, rx)
}

struct Fixed(u16);
impl Engine for Fixed {
    fn target(&self) -> Option<(u16, String)> {
        Some((self.0, "engine-token".into()))
    }
}

/// Answers every ask the same way, and counts them.
struct Answers(Verdict, Mutex<Vec<gate::Ask>>);
impl gate::Chats for Answers {
    fn bound(&self, _: &str) -> bool {
        false
    }
}
impl Judge for Answers {
    fn ask(&self, ask: gate::Ask, _: Value) -> Verdict {
        lock(&self.1).push(ask);
        self.0.clone()
    }
}

/// The page's host name in these tests (a run's is random).
const HOST: &str = "dp-test.localhost";

fn serve_proxy(engine_port: u16, verdict: Verdict) -> (Proxy, Arc<Answers>, tempfile::TempDir) {
    let bundle = tempfile::tempdir().unwrap();
    std::fs::write(bundle.path().join("index.html"), "<html>chat</html>").unwrap();
    std::fs::create_dir(bundle.path().join("assets")).unwrap();
    std::fs::write(bundle.path().join("assets").join("app.js"), "x").unwrap();
    let judge = Arc::new(Answers(verdict, Mutex::default()));
    let settings = Settings {
        bundle: bundle.path().to_path_buf(),
        app: None,
        door: Door::App(AppDoor {
            frame_ancestors: "http://tauri.localhost".into(),
            secret: SECRET.into(),
            host: HOST.into(),
        }),
    };
    let proxy = start(settings, Arc::new(Fixed(engine_port)), judge.clone()).unwrap();
    (proxy, judge, bundle)
}

/// One HTTP exchange: the answer's head and body.
fn get(port: u16, request: &str) -> (String, String) {
    let mut conn = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).unwrap();
    // The last one of its connection, which ends with the answer.
    let request = request.replacen("\r\n", "\r\nConnection: close\r\n", 1);
    conn.write_all(request.as_bytes()).unwrap();
    let mut all = String::new();
    if let Err(err) = BufReader::new(conn).read_to_string(&mut all) {
        panic!("{err}: {request:?} got {all:?}");
    }
    let (head, body) = all.split_once("\r\n\r\n").unwrap_or((&all, ""));
    (head.to_string(), body.to_string())
}

fn request(port: u16, path: &str, extra: &str) -> String {
    format!("GET {path} HTTP/1.1\r\nHost: {HOST}:{port}\r\n{extra}\r\n")
}

fn cookie(port: u16) -> String {
    format!("Cookie: other=1; dp_chat_{port}={SECRET}\r\n")
}

#[test]
fn the_api_needs_the_secret_and_nothing_answers_another_host() {
    let (engine_port, _) = engine();
    let (proxy, _, _bundle) = serve_proxy(engine_port, Verdict::Pass);
    let port = proxy.port;
    // The bundle is anyone's; the engine's API is not.
    assert!(
        get(port, &request(port, "/", ""))
            .0
            .starts_with("HTTP/1.1 200")
    );
    assert!(
        get(port, &request(port, "/?dpk=wrong", ""))
            .0
            .starts_with("HTTP/1.1 403")
    );
    // A rebound name, the right cookie notwithstanding.
    let rebound = format!(
        "GET / HTTP/1.1\r\nHost: evil.example:{port}\r\n{}\r\n",
        cookie(port)
    );
    assert!(get(port, &rebound).0.starts_with("HTTP/1.1 421"));
    assert!(
        get(port, &request(port, "/api/auth/session", ""))
            .0
            .starts_with("HTTP/1.1 403")
    );
}

#[test]
fn the_secret_is_traded_for_a_cookie_and_the_page_is_framed_by_the_app_only() {
    let (engine_port, _) = engine();
    let (proxy, _, _bundle) = serve_proxy(engine_port, Verdict::Pass);
    let port = proxy.port;
    let (head, _) = get(
        port,
        &request(port, &format!("/threads/a?x=1&dpk={SECRET}"), ""),
    );
    assert!(head.starts_with("HTTP/1.1 303"), "{head}");
    assert!(head.contains("Location: /threads/a?x=1"), "{head}");
    assert!(
        head.contains(&format!(
            "Set-Cookie: dp_chat_{port}={SECRET}; Path=/; HttpOnly"
        )),
        "{head}"
    );
    let (head, body) = get(port, &request(port, "/threads/a", &cookie(port)));
    assert!(head.starts_with("HTTP/1.1 200"), "{head}");
    assert!(
        body.ends_with("<html>chat</html>"),
        "a route of the app is its page: {body}"
    );
    // With the app's origins, which its bridge alone takes a word from (N5).
    assert!(
        body.starts_with("<meta name=\"dp-app-origins\" content=\"http://tauri.localhost\">"),
        "{body}"
    );
    // Framed by the app only, its own server only (F9 of the review of 4e251b29).
    for rule in [
        "frame-ancestors http://tauri.localhost",
        "default-src 'self'",
        "connect-src 'self'",
        "object-src 'none'",
        "base-uri 'none'",
    ] {
        assert!(head.contains(rule), "{rule}: {head}");
    }
    let (head, body) = get(port, &request(port, "/assets/app.js", &cookie(port)));
    assert!(head.contains("immutable") && body == "x", "{head}");
    assert!(
        get(port, &request(port, "/assets/missing.js", &cookie(port)))
            .0
            .starts_with("HTTP/1.1 404")
    );
    assert!(
        get(port, &request(port, "/../Cargo.toml", &cookie(port)))
            .0
            .starts_with("HTTP/1.1 404")
    );
    assert!(
        get(port, &request(port, "/%2e%2e/x.txt", &cookie(port)))
            .0
            .starts_with("HTTP/1.1 404")
    );
}

/// A brought-back chat's thread is `import:<instance>:<session>`: its address is a route of the page like any other.
/// What a colon could mean on disk (a drive, a file's hidden stream) is still never read.
#[test]
fn a_brought_back_chat_s_address_is_the_page_and_a_colon_never_names_a_file() {
    let bundle = tempfile::tempdir().unwrap();
    std::fs::create_dir(bundle.path().join("assets")).unwrap();
    std::fs::write(bundle.path().join("index.html"), "page").unwrap();
    std::fs::write(bundle.path().join("assets/app.js"), "x").unwrap();
    let index = Some(bundle.path().join("index.html"));
    for path in [
        "/env/import%3AclaudeAgent%3Aabc",
        "/env/import:claudeAgent:abc",
    ] {
        assert_eq!(
            file_for(&bundle::Files::of(bundle.path()), path),
            index,
            "{path}"
        );
    }
    let own = bundle.path().join("assets/app.js");
    let own = own.to_str().unwrap().replace('\\', "/");
    for path in [
        "/C:/Windows/win.ini",
        "/C%3A/Windows/win.ini",
        "/assets/app.js::$DATA",
        "/assets/app.js:hidden",
        "/env/import:claudeAgent:abc/../../assets/app.js",
        own.as_str(),
    ] {
        let read = file_for(&bundle::Files::of(bundle.path()), path);
        assert!(read.is_none() || read == index, "{path}: {read:?}");
    }
}

#[test]
fn the_engine_gets_the_proxy_s_session_never_the_page_s_cookies() {
    let (engine_port, heard) = engine();
    let (proxy, _, _bundle) = serve_proxy(engine_port, Verdict::Pass);
    let port = proxy.port;
    let (head, body) = get(
        port,
        &request(
            port,
            "/api/auth/session",
            &format!(
                "{}Authorization: Bearer page\r\nSec-Fetch-Site: same-origin\r\n",
                cookie(port)
            ),
        ),
    );
    assert!(head.starts_with("HTTP/1.1 200"), "{head}");
    assert!(body.contains("authorization=Bearer engine-token"), "{body}");
    assert!(
        !body.contains("cookie=") && !body.contains("Bearer page") && !body.contains("sec-fetch"),
        "{body}"
    );
    assert!(
        !head.to_ascii_lowercase().contains("set-cookie") && !head.contains("Access-Control"),
        "{head}"
    );
    let Ok(Heard::Head(seen)) = heard.recv_timeout(Duration::from_secs(5)) else {
        panic!("the engine heard nothing")
    };
    assert_eq!(
        seen.header("host"),
        Some(format!("127.0.0.1:{engine_port}").as_str())
    );
}

#[test]
fn another_site_and_routes_out_of_the_view_are_refused() {
    let (engine_port, _) = engine();
    let (proxy, _, _bundle) = serve_proxy(engine_port, Verdict::Pass);
    let port = proxy.port;
    let cross = format!("{}Origin: https://evil.example\r\n", cookie(port));
    assert!(
        get(port, &request(port, "/api/auth/session", &cross))
            .0
            .starts_with("HTTP/1.1 403")
    );
    let site = format!("{}Sec-Fetch-Site: cross-site\r\n", cookie(port));
    assert!(
        get(port, &request(port, "/api/auth/session", &site))
            .0
            .starts_with("HTTP/1.1 403")
    );
    for path in [
        "/api/auth/pairing-token",
        "/api/auth/websocket-ticket",
        "/api/connect/link-state",
        "/mcp",
        "/oauth/token",
        "/api/voice/cloud/x/key",
        "/api/new-thing",
    ] {
        assert!(
            get(port, &request(port, path, &cookie(port)))
                .0
                .starts_with("HTTP/1.1 403"),
            "{path}"
        );
    }
    assert!(
        get(
            port,
            &request(port, "/api/observability/v1/traces", &cookie(port))
        )
        .0
        .starts_with("HTTP/1.1 204")
    );
}

/// The page's side of the RPC socket.
struct Page {
    conn: TcpStream,
}

impl Page {
    fn open(port: u16) -> Page {
        let mut conn = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).unwrap();
        let key = ws::new_key();
        let open = format!(
            "GET /ws?orchestrationProtocol=2 HTTP/1.1\r\nHost: {HOST}:{port}\r\n{}Origin: http://{HOST}:{port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: {key}\r\nSec-WebSocket-Extensions: permessage-deflate\r\n\r\n",
            cookie(port)
        );
        conn.write_all(open.as_bytes()).unwrap();
        let (head, _) = read_head(&mut conn).unwrap();
        assert!(head.starts_with("HTTP/1.1 101"), "{head}");
        assert!(head.contains(&ws::accept_key(&key)));
        assert!(
            !head.to_ascii_lowercase().contains("extensions"),
            "no compression is agreed"
        );
        conn.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        Page { conn }
    }

    fn send(&mut self, frame: Value) {
        ws::write_frame(&mut self.conn, ws::TEXT, frame.to_string().as_bytes(), true).unwrap();
    }

    fn read(&mut self) -> String {
        String::from_utf8(ws::read_message(&mut self.conn).unwrap().payload).unwrap()
    }
}

fn request_frame(id: &str, tag: &str, payload: Value) -> Value {
    json!({ "_tag": "Request", "id": id, "tag": tag, "payload": payload, "headers": [] })
}

/// The next message the engine heard on its socket.
fn engine_heard(heard: &Receiver<Heard>) -> String {
    loop {
        match heard
            .recv_timeout(Duration::from_secs(5))
            .expect("the engine heard nothing")
        {
            Heard::Message(text) => return text,
            Heard::Head(head) => {
                assert_eq!(head.header("authorization"), Some("Bearer engine-token"))
            }
        }
    }
}

#[test]
fn the_rpc_socket_passes_what_passes_and_answers_what_is_refused() {
    let (engine_port, heard) = engine();
    let (proxy, judge, _bundle) = serve_proxy(engine_port, Verdict::Pass);
    let mut page = Page::open(proxy.port);
    page.send(request_frame(
        "1",
        "orchestration.subscribeShell",
        json!({}),
    ));
    assert!(engine_heard(&heard).contains("subscribeShell"));
    // Refused at once, never on the engine.
    page.send(request_frame(
        "2",
        "server.updateSettings",
        json!({ "patch": {} }),
    ));
    let answer: Value = serde_json::from_str(&page.read()).unwrap();
    assert_eq!(answer["requestId"], "2");
    assert_eq!(answer["exit"]["_tag"], "Failure");
    page.send(request_frame(
        "3",
        "orchestration.launchThread",
        json!({ "threadId": "t", "runtimeMode": "full-access" }),
    ));
    let answer: Value = serde_json::from_str(&page.read()).unwrap();
    assert_eq!(
        answer["exit"]["cause"][0]["error"]["message"],
        gate::words("full-access")
    );
    // A batch: the passing part goes on, the refused part is answered.
    page.send(json!([
        { "_tag": "Ack", "requestId": "1" },
        request_frame("4", "peerLinks.link", json!({})),
    ]));
    let answer: Value = serde_json::from_str(&page.read()).unwrap();
    assert_eq!(answer["requestId"], "4");
    let passed = engine_heard(&heard);
    assert!(
        passed.contains("Ack") && !passed.contains("peerLinks"),
        "{passed}"
    );
    assert!(lock(&judge.1).is_empty(), "nothing was asked of the app");
}

#[test]
fn a_launch_goes_on_as_the_app_rewrote_it_and_a_plain_one_never() {
    let (engine_port, heard) = engine();
    let rewritten = json!({ "threadId": "t", "runtimeMode": "approval-required", "modelSelection": { "instanceId": "dp-kit", "model": "m" }, "workspaceStrategy": { "type": "root" } });
    let (proxy, judge, _bundle) = serve_proxy(engine_port, Verdict::Payload(rewritten));
    let mut page = Page::open(proxy.port);
    page.send(request_frame("5", "orchestration.launchThread", json!({ "threadId": "t", "runtimeMode": "approval-required", "modelSelection": { "instanceId": "claudeAgent", "model": "m" }, "workspaceStrategy": { "type": "root" } })));
    let sent: Value = serde_json::from_str(&engine_heard(&heard)).unwrap();
    assert_eq!(sent["payload"]["modelSelection"]["instanceId"], "dp-kit");
    assert_eq!(lock(&judge.1)[0].about, "launch");

    // An app that lets a plain launch pass does not get it past the gate.
    let (engine_port, heard) = engine();
    let (proxy, _, _bundle) = serve_proxy(engine_port, Verdict::Pass);
    let mut page = Page::open(proxy.port);
    page.send(request_frame("6", "orchestration.launchThread", json!({ "threadId": "t", "runtimeMode": "approval-required", "modelSelection": { "instanceId": "claudeAgent" }, "workspaceStrategy": { "type": "root" } })));
    let answer: Value = serde_json::from_str(&page.read()).unwrap();
    assert_eq!(
        answer["exit"]["cause"][0]["error"]["message"],
        gate::words("kit")
    );
    assert!(matches!(
        heard.recv_timeout(Duration::from_millis(300)),
        Ok(Heard::Head(_)) | Err(_)
    ));
}

#[test]
fn what_the_app_refuses_is_answered_with_its_words() {
    let (engine_port, _) = engine();
    let (proxy, _, _bundle) = serve_proxy(
        engine_port,
        Verdict::Refuse("Answer the Library first.".into()),
    );
    let mut page = Page::open(proxy.port);
    page.send(request_frame(
        "7",
        "orchestration.dispatchCommand",
        json!({ "type": "message.dispatch", "threadId": "a", "text": "hi" }),
    ));
    let answer: Value = serde_json::from_str(&page.read()).unwrap();
    assert_eq!(
        answer["exit"]["cause"][0]["error"]["message"],
        "Answer the Library first."
    );
}

#[test]
fn a_frame_in_parts_reaches_the_page_in_order() {
    let (engine_port, _) = engine();
    let (proxy, _, _bundle) = serve_proxy(engine_port, Verdict::Pass);
    let mut page = Page::open(proxy.port);
    page.send(request_frame(
        "9",
        "orchestration.subscribeShell",
        json!({ "parts": true }),
    ));
    let parts: String = (0..3).map(|_| page.read()).collect();
    assert_eq!(parts, "\u{1e}{\"_tag\":\u{1e}\"Exit\",\"requestId\":\"9\"}");
}

#[test]
fn the_route_table_is_closed_by_default() {
    assert_eq!(route("GET", "/api/orchestration/shell"), Route::Forward);
    assert_eq!(route("POST", "/api/orchestration/shell"), Route::Refuse);
    assert_eq!(
        route("POST", "/api/auth/websocket-ticket/media"),
        Route::Forward
    );
    assert_eq!(
        route("POST", "/api/auth/websocket-ticket/rpc"),
        Route::Refuse
    );
    assert_eq!(route("POST", "/api/projects/mutate"), Route::Refuse);
    assert_eq!(route("GET", "/ws"), Route::Rpc);
    assert_eq!(route("GET", "/api/hooks/a/b"), Route::Refuse);
    // The session may write settings: each voice route that changes or installs something is shut by name here.
    assert_eq!(route("POST", "/api/voice/synthesis/math"), Route::Forward);
    for path in [
        "/api/voice/models/download",
        "/api/voice/models/link",
        "/api/voice/models/remove",
        "/api/voice/synthesis/local/models/download",
        "/api/voice/synthesis/local/models/link",
        "/api/voice/acceleration",
        "/api/voice/transcribe",
        "/api/voice/post-process",
        "/api/voice/cloud/openai/key",
    ] {
        assert_eq!(route("POST", path), Route::Refuse, "{path}");
    }
}

/// Not a test: serves a built client against a running engine for a live check by hand.
/// DP_LIVE_ENGINE_PORT, DP_LIVE_TOKEN, DP_LIVE_BUNDLE, DP_LIVE_KIT (the instance a launch is put on), DP_LIVE_SECONDS;
/// the page's address is written to DP_LIVE_URL_FILE. `cargo test --lib chat_client::proxy::tests::live -- --ignored`.
#[test]
#[ignore]
fn live() {
    struct Live(String);
    impl gate::Chats for Live {
        fn bound(&self, _: &str) -> bool {
            false
        }
    }
    impl Judge for Live {
        fn ask(&self, ask: gate::Ask, mut payload: Value) -> Verdict {
            eprintln!("asked: {} {:?} {:?}", ask.tag, ask.command, ask.about);
            if ask.about == "launch" {
                payload["modelSelection"] =
                    json!({ "instanceId": self.0, "model": "claude-sonnet-5-5" });
                if payload["runtimeMode"] == "full-access" {
                    payload["runtimeMode"] = json!("approval-required");
                }
                return Verdict::Payload(payload);
            }
            if ask.about == "model" {
                payload["modelSelection"]["instanceId"] = json!(self.0);
                return Verdict::Payload(payload);
            }
            Verdict::Pass
        }
    }
    let var = |name: &str| std::env::var(name).unwrap_or_else(|_| panic!("{name} is unset"));
    let port: u16 = var("DP_LIVE_ENGINE_PORT").parse().unwrap();
    let settings = Settings {
        bundle: PathBuf::from(var("DP_LIVE_BUNDLE")),
        app: None,
        door: Door::App(AppDoor {
            // DP_LIVE_FRAME: the origin that frames the page, when one is to talk with it.
            frame_ancestors: std::env::var("DP_LIVE_FRAME")
                .unwrap_or_else(|_| "http://127.0.0.1:* http://localhost:*".into()),
            secret: SECRET.into(),
            host: "dp-live.localhost".into(),
        }),
    };
    struct Env(u16, String);
    impl Engine for Env {
        fn target(&self) -> Option<(u16, String)> {
            Some((self.0, self.1.clone()))
        }
    }
    let proxy = start(
        settings,
        Arc::new(Env(port, var("DP_LIVE_TOKEN"))),
        Arc::new(Live(var("DP_LIVE_KIT"))),
    )
    .unwrap();
    std::fs::write(var("DP_LIVE_URL_FILE"), proxy.url(SECRET)).unwrap();
    std::thread::sleep(Duration::from_secs(var("DP_LIVE_SECONDS").parse().unwrap()));
}

// ---- the review of 4e251b29 ----

#[test]
fn a_binary_frame_closes_the_socket_and_never_reaches_the_engine() {
    // F1: the engine reads a binary frame as text would be, past the gate.
    let (engine_port, heard) = engine();
    let (proxy, judge, _bundle) = serve_proxy(engine_port, Verdict::Pass);
    let mut page = Page::open(proxy.port);
    let launch = request_frame(
        "1",
        "orchestration.launchThread",
        json!({ "threadId": "t", "runtimeMode": "full-access", "modelSelection": { "instanceId": "claudeAgent" } }),
    );
    ws::write_frame(&mut page.conn, 0x2, launch.to_string().as_bytes(), true).unwrap();
    let closed = ws::read_message(&mut page.conn).unwrap();
    assert_eq!(closed.opcode, ws::CLOSE);
    assert_eq!(closed.payload, 1003u16.to_be_bytes());
    loop {
        match heard.recv_timeout(Duration::from_millis(500)) {
            Ok(Heard::Message(text)) => assert!(!text.contains("launchThread"), "{text}"),
            Ok(Heard::Head(_)) => continue,
            Err(_) => break,
        }
    }
    assert!(lock(&judge.1).is_empty());
}

#[test]
fn the_page_answers_to_its_own_name_only() {
    // F6: on 127.0.0.1 the secret's cookie would go to every port of it.
    let (engine_port, _) = engine();
    let (proxy, _, _bundle) = serve_proxy(engine_port, Verdict::Pass);
    let port = proxy.port;
    let numeric = format!(
        "GET / HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n{}\r\n",
        cookie(port)
    );
    assert!(get(port, &numeric).0.starts_with("HTTP/1.1 421"));
    assert_eq!(proxy.url("s"), format!("http://{HOST}:{port}/?dpk=s"));
    let (head, _) = get(port, &request(port, &format!("/?dpk={SECRET}"), ""));
    assert!(
        head.contains("HttpOnly") && !head.to_ascii_lowercase().contains("domain="),
        "{head}"
    );
}

#[test]
fn a_dot_segment_in_an_api_path_is_refused() {
    for path in [
        "/api/orchestration/../ws",
        "/api/orchestration/%2e%2e/ws",
        "/api/voice/..%2fws",
        "/api/assets/%5c..%5cws",
        "/api/orchestration/./x",
    ] {
        assert_eq!(route("GET", path), Route::Refuse, "{path}");
    }
    assert_eq!(route("GET", "/api/orchestration/x"), Route::Forward);
}

#[test]
fn the_page_runs_its_own_scripts_only() {
    // F9: inline scripts by their hashes; one with a source is the server's own.
    let policy = page_policy(
        b"<head><script>boot()</script><script type=\"module\" src=\"/assets/a.js\"></script></head>",
        "http://tauri.localhost",
    );
    use base64::Engine as _;
    use sha2::{Digest, Sha256};
    let hash = base64::engine::general_purpose::STANDARD.encode(Sha256::digest(b"boot()"));
    assert!(policy.contains(&format!("'sha256-{hash}'")), "{policy}");
    assert_eq!(policy.matches("'sha256-").count(), 1, "{policy}");
    assert!(policy.contains("img-src 'self' data: blob:"));
    assert!(!policy.contains("unsafe-eval'") || policy.contains("'wasm-unsafe-eval'"));
}

/// A judge that takes its time, and refuses.
struct Slow(Mutex<usize>);
impl gate::Chats for Slow {
    fn bound(&self, _: &str) -> bool {
        false
    }
}
impl Judge for Slow {
    fn ask(&self, _: gate::Ask, _: Value) -> Verdict {
        *lock(&self.0) += 1;
        std::thread::sleep(Duration::from_secs(2));
        Verdict::Refuse("no".into())
    }
}

#[test]
fn requests_waiting_for_the_app_are_capped() {
    // F12: each held request is a thread and, for a launch, a card.
    let (engine_port, _) = engine();
    let bundle = tempfile::tempdir().unwrap();
    std::fs::write(bundle.path().join("index.html"), "<html>chat</html>").unwrap();
    let judge = Arc::new(Slow(Mutex::default()));
    let settings = Settings {
        bundle: bundle.path().to_path_buf(),
        app: None,
        door: Door::App(AppDoor {
            frame_ancestors: "http://tauri.localhost".into(),
            secret: SECRET.into(),
            host: HOST.into(),
        }),
    };
    let proxy = start(settings, Arc::new(Fixed(engine_port)), judge.clone()).unwrap();
    let mut page = Page::open(proxy.port);
    for i in 0..=HELD_LIMIT {
        page.send(request_frame(
            &i.to_string(),
            "orchestration.launchThread",
            json!({ "threadId": format!("t{i}"), "runtimeMode": "approval-required", "modelSelection": { "instanceId": "dp-k" }, "workspaceStrategy": { "type": "root" } }),
        ));
    }
    let first: Value = serde_json::from_str(&page.read()).unwrap();
    assert_eq!(first["requestId"], HELD_LIMIT.to_string());
    assert_eq!(
        first["exit"]["cause"][0]["error"]["message"],
        gate::words("busy")
    );
    assert!(*lock(&judge.0) <= HELD_LIMIT);
}

// ---- the review of f09e28b7 ----

/// The CSP lines of an answer head, lower-cased.
fn policies(head: &str) -> Vec<String> {
    head.split("\r\n")
        .filter(|line| {
            line.to_ascii_lowercase()
                .starts_with("content-security-policy:")
        })
        .map(|line| line.to_ascii_lowercase())
        .collect()
}

#[test]
fn what_an_agent_can_write_is_never_a_live_page_on_our_origin() {
    // N4: the engine sandboxes an HTML asset; the proxy dropped that, and the file ran as the page, with the cookie.
    let html = "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Security-Policy: sandbox allow-scripts allow-forms; frame-ancestors 'none'\r\n\r\n";
    let kept = policies(&filtered_answer(html));
    assert!(
        kept.iter()
            .any(|p| p.contains("sandbox allow-scripts allow-forms")),
        "{kept:?}"
    );
    // Its framing rule alone goes: the page frames its own documents.
    assert!(
        !kept.iter().any(|p| p.contains("frame-ancestors")),
        "{kept:?}"
    );
    // An answer the engine left without one (an SVG, an attachment) is sandboxed by the proxy all the same.
    let svg = "HTTP/1.1 200 OK\r\nContent-Type: image/svg+xml\r\n\r\n";
    let given = filtered_answer(svg);
    assert!(
        policies(&given).iter().any(|p| p.contains("sandbox")),
        "{given}"
    );
    assert!(
        given
            .to_ascii_lowercase()
            .contains("x-content-type-options: nosniff"),
        "{given}"
    );
    // A socket's upgrade is not a document: nothing added.
    let upgrade = "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\n\r\n";
    assert!(policies(&filtered_answer(upgrade)).is_empty());
}

#[test]
fn the_page_is_told_the_app_s_origins_by_its_own_server() {
    // N5: the page learns who may talk to it from what we wrote into it, never from its framer.
    let page = with_app_origins(
        b"<!doctype html><html><head><title>T3</title></head></html>",
        "http://tauri.localhost tauri://localhost",
    );
    let page = String::from_utf8(page).unwrap();
    assert!(page.contains("<head><meta name=\"dp-app-origins\" content=\"http://tauri.localhost tauri://localhost\">"), "{page}");
    // Nothing but an origin's characters goes in.
    let odd = String::from_utf8(with_app_origins(
        b"<head></head>",
        "http://a\"><script>x</script>",
    ))
    .unwrap();
    assert!(!odd.contains("<script>"), "{odd}");
}

#[test]
fn a_script_is_allowed_whatever_the_page_s_line_ends() {
    let unix = "<head><script>\nlet a = 1;\nlet b;\n</script></head>";
    let windows = unix.replace('\n', "\r\n");
    let policy = page_policy(unix.as_bytes(), "'none'");
    assert!(policy.contains("'sha256-"));
    assert_eq!(page_policy(windows.as_bytes(), "'none'"), policy);
}

/// The next answer of a connection that may be kept: its head and body; an empty head once it ended.
fn answer_on(conn: &mut TcpStream) -> (String, Vec<u8>) {
    conn.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
    let mut head = Vec::new();
    let mut byte = [0u8];
    while !head.ends_with(b"\r\n\r\n") {
        if !matches!(conn.read(&mut byte), Ok(1)) {
            return (String::new(), Vec::new());
        }
        head.push(byte[0]);
    }
    let head = String::from_utf8(head).unwrap();
    let long = head
        .lines()
        .find_map(|l| l.strip_prefix("Content-Length: "))
        .map_or(0, |n| n.parse().unwrap());
    let mut body = vec![0; long];
    conn.read_exact(&mut body).unwrap();
    (head, body)
}

fn send(conn: &mut TcpStream, request: &str) {
    let _ = conn.write_all(request.as_bytes());
}

fn connect(port: u16) -> TcpStream {
    TcpStream::connect((Ipv4Addr::LOCALHOST, port)).unwrap()
}

#[test]
fn a_connection_is_kept_and_each_request_shows_its_own_secret() {
    let (engine_port, heard) = engine();
    let (proxy, _, _bundle) = serve_proxy(engine_port, Verdict::Pass);
    let port = proxy.port;
    let mut conn = connect(port);
    // One after another, and two sent at once.
    send(&mut conn, &request(port, "/", ""));
    assert!(answer_on(&mut conn).0.contains("Connection: keep-alive"));
    let two = request(port, "/assets/app.js", "") + &request(port, "/threads/a", "");
    send(&mut conn, &two);
    assert_eq!(answer_on(&mut conn).1, b"x");
    assert!(answer_on(&mut conn).1.ends_with(b"chat</html>"));
    // The app's own trade of the secret, then a call with no cookie.
    send(&mut conn, &request(port, &format!("/?dpk={SECRET}"), ""));
    assert!(answer_on(&mut conn).0.starts_with("HTTP/1.1 303"));
    send(&mut conn, &request(port, "/api/auth/session", ""));
    let (head, _) = answer_on(&mut conn);
    assert!(head.starts_with("HTTP/1.1 403"), "{head}");
    assert!(answer_on(&mut conn).0.is_empty(), "a refusal ends it");
    assert!(heard.try_recv().is_err(), "nothing reached the engine");
    // One that asks for its end gets it.
    let mut conn = connect(port);
    send(&mut conn, &request(port, "/", "Connection: close\r\n"));
    assert!(answer_on(&mut conn).0.contains("Connection: close"));
    assert!(answer_on(&mut conn).0.is_empty());
}

#[test]
fn a_request_that_can_be_read_two_ways_is_refused_with_what_follows_it() {
    let (engine_port, heard) = engine();
    let (proxy, _, _bundle) = serve_proxy(engine_port, Verdict::Pass);
    let port = proxy.port;
    let hidden = request(port, "/api/auth/session", &cookie(port));
    for extra in [
        "Content-Length: 5\r\nContent-Length: 0\r\n",
        "Content-Length: 5\r\ncontent-length: 5\r\n",
        "Content-Length: 5, 5\r\n",
        "Content-Length: +5\r\n",
        "Content-Length: -1\r\n",
        "Content-Length: 0x5\r\n",
        "Content-Length:\r\n",
        "Content-Length: 99999999999999999999999\r\n",
        "Content-Length : 5\r\n",
        " Content-Length: 5\r\n",
        "Transfer-Encoding: chunked\r\n",
        "Transfer-Encoding: chunked\r\nContent-Length: 5\r\n",
        "X: a\nContent-Length: 5\r\n",
        "X: a\rContent-Length: 5\r\n",
        "no colon\r\n",
        ": no name\r\n",
        "Host: evil.example\r\n",
        "Origin: http://a\r\nOrigin: http://b\r\n",
    ] {
        let mut conn = connect(port);
        let asked = request(port, "/api/auth/session", &(cookie(port) + extra));
        send(&mut conn, &(asked + &hidden));
        let (head, _) = answer_on(&mut conn);
        assert!(head.starts_with("HTTP/1.1 400"), "{extra:?}: {head}");
        assert!(answer_on(&mut conn).0.is_empty(), "{extra:?}");
    }
    for line in [
        "GET / HTTP/1.1 x",
        "GET  / HTTP/1.1",
        "GET /",
        "GET / HTTP/2.0",
        "GET http://evil.example/ HTTP/1.1",
        "G(T / HTTP/1.1",
    ] {
        let mut conn = connect(port);
        send(&mut conn, &format!("{line}\r\nHost: {HOST}:{port}\r\n\r\n"));
        let (head, _) = answer_on(&mut conn);
        assert!(head.starts_with("HTTP/1.1 400"), "{line}: {head}");
    }
    assert!(heard.try_recv().is_err(), "nothing reached the engine");
}

#[test]
fn the_engine_gets_the_body_a_request_said_and_no_byte_more() {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
    let engine_port = listener.local_addr().unwrap().port();
    let (proxy, _, _bundle) = serve_proxy(engine_port, Verdict::Pass);
    let port = proxy.port;
    for (method, path, long, body) in [
        (
            "POST",
            "/api/pull-requests/diff",
            "Content-Length: 5\r\n",
            "12345",
        ),
        ("GET", "/api/auth/session", "", ""),
    ] {
        let mut conn = connect(port);
        let own = format!("Origin: http://{HOST}:{port}\r\n{}{long}", cookie(port));
        send(
            &mut conn,
            &format!(
                "{method} {path} HTTP/1.1\r\nHost: {HOST}:{port}\r\n{own}\r\n{body}GET /hidden HTTP/1.1\r\n\r\n"
            ),
        );
        let (mut engine, _) = listener.accept().unwrap();
        // More of it later, past the proxy's first look.
        std::thread::sleep(Duration::from_millis(100));
        send(&mut conn, "GET /later HTTP/1.1\r\n\r\n");
        engine
            .set_read_timeout(Some(Duration::from_millis(400)))
            .unwrap();
        let mut got = Vec::new();
        let _ = engine.read_to_end(&mut got);
        let got = String::from_utf8(got).unwrap();
        assert!(got.ends_with(&format!("\r\n\r\n{body}")), "{got}");
        assert!(!got.contains("/hidden") && !got.contains("/later"), "{got}");
        engine
            .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok")
            .unwrap();
        drop(engine);
        let (head, _) = answer_on(&mut conn);
        assert!(head.contains("Connection: close"), "{head}");
        assert!(
            answer_on(&mut conn).0.is_empty(),
            "the engine's answer ends it"
        );
    }
}

#[test]
fn connections_are_capped_and_near_the_cap_none_is_kept() {
    let (engine_port, _) = engine();
    let (proxy, _, _bundle) = serve_proxy(engine_port, Verdict::Pass);
    let port = proxy.port;
    let mut held: Vec<TcpStream> = Vec::new();
    for n in 1..=CONNECTION_LIMIT {
        let mut conn = connect(port);
        // Let in, and waiting: those past `KEEP_UNDER` say nothing yet, to stay.
        if n < KEEP_UNDER {
            send(&mut conn, &request(port, "/assets/app.js", ""));
            assert!(answer_on(&mut conn).0.contains("keep-alive"), "{n}");
        }
        held.push(conn);
    }
    let until = Instant::now() + Duration::from_secs(5);
    while proxy.open.count.load(Ordering::SeqCst) < CONNECTION_LIMIT && Instant::now() < until {
        std::thread::sleep(Duration::from_millis(10));
    }
    let mut over = connect(port);
    send(&mut over, &request(port, "/assets/app.js", ""));
    assert!(answer_on(&mut over).0.is_empty(), "one too many");
    let last = held.last_mut().unwrap();
    send(last, &request(port, "/assets/app.js", ""));
    let (head, body) = answer_on(last);
    assert!(head.contains("Connection: close"), "{head}");
    assert_eq!(body, b"x");
    drop(held);
    while proxy.open.count.load(Ordering::SeqCst) > 0 && Instant::now() < until {
        std::thread::sleep(Duration::from_millis(10));
    }
    assert_eq!(proxy.open.count.load(Ordering::SeqCst), 0, "given back");
    assert!(lock(&proxy.open.all).is_empty());
    send(&mut connect(port), "");
    assert!(
        get(port, &request(port, "/", ""))
            .0
            .starts_with("HTTP/1.1 200")
    );
}

#[test]
fn one_that_waits_or_sends_a_byte_at_a_time_is_let_go() {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
    let port = listener.local_addr().unwrap().port();
    let short = Duration::from_millis(300);
    let pair = || {
        let client = connect(port);
        (client, listener.accept().unwrap().0)
    };
    let (_client, mut server) = pair();
    let from = Instant::now();
    assert!(next_head(&mut server, Vec::new(), short, HEAD_TIMEOUT).is_err());
    assert!(from.elapsed() < Duration::from_secs(5));
    let (mut client, mut server) = pair();
    std::thread::spawn(move || {
        for byte in b"GET / HTTP/1.1\r\nX: ".iter().chain([b'a'; 500].iter()) {
            if client.write_all(&[*byte]).is_err() {
                return;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
    });
    let from = Instant::now();
    assert!(next_head(&mut server, Vec::new(), HEAD_TIMEOUT, short).is_err());
    assert!(from.elapsed() < Duration::from_secs(5));
    // One that leaves is no fault.
    let (client, mut server) = pair();
    drop(client);
    assert!(
        next_head(&mut server, Vec::new(), short, short)
            .unwrap()
            .is_none()
    );
}

#[test]
fn the_client_s_files_are_compressed_and_no_other_answer_is() {
    let (engine_port, _) = engine();
    let (proxy, _, bundle) = serve_proxy(engine_port, Verdict::Pass);
    let port = proxy.port;
    let code = "export const answer = 42;\n".repeat(300);
    std::fs::write(bundle.path().join("assets").join("app.js"), &code).unwrap();
    std::fs::write(
        bundle.path().join("index.html"),
        format!("<html>{}</html>", "chat ".repeat(1000)),
    )
    .unwrap();
    let ask = |path: &str, extra: &str| {
        let mut conn = connect(port);
        send(&mut conn, &request(port, path, extra));
        answer_on(&mut conn)
    };
    let gzip = "Accept-Encoding: gzip, deflate, br\r\n";
    let (head, body) = ask("/assets/app.js", gzip);
    assert!(head.contains("Content-Encoding: gzip"), "{head}");
    assert!(head.contains("Vary: Accept-Encoding"), "{head}");
    assert!(head.contains("Content-Type: text/javascript"), "{head}");
    assert!(body.len() < code.len() / 10);
    let mut plain = String::new();
    flate2::read::GzDecoder::new(&body[..])
        .read_to_string(&mut plain)
        .unwrap();
    assert_eq!(plain, code);
    // To one that does not take it, as it is; a cache between the two is told they differ.
    let (head, body) = ask("/assets/app.js", "");
    assert!(!head.contains("Content-Encoding") && head.contains("Vary: Accept-Encoding"));
    assert_eq!(body, code.as_bytes());
    // The page, the trade of the secret, a refusal, and the engine's.
    let secret = format!("/?dpk={SECRET}");
    let with = format!("{}{gzip}", cookie(port));
    for (path, extra) in [
        ("/", gzip),
        (secret.as_str(), gzip),
        ("/api/auth/session", gzip),
        ("/api/auth/session", with.as_str()),
    ] {
        let (head, _) = ask(path, extra);
        assert!(!head.contains("Content-Encoding"), "{path}: {head}");
    }
}

/// A stand-in engine that says `answer` to each head, and all that reached it on each connection.
fn listening(answer: &'static str) -> (u16, Receiver<String>) {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
    let port = listener.local_addr().unwrap().port();
    let (tx, rx) = channel();
    std::thread::spawn(move || {
        for mut conn in listener.incoming().flatten() {
            let (head, mut rest) = read_head(&mut conn).unwrap();
            // What the proxy would have sent on before this answer.
            conn.set_read_timeout(Some(Duration::from_millis(300)))
                .unwrap();
            let mut early = Vec::new();
            let _ = conn.read_to_end(&mut early);
            rest.extend(early);
            let _ = tx.send(head + &String::from_utf8_lossy(&rest));
            let _ = conn.write_all(answer.as_bytes());
            let mut later = Vec::new();
            let _ = conn.read_to_end(&mut later);
            let _ = tx.send(String::from_utf8_lossy(&later).into_owned());
        }
    });
    (port, rx)
}

#[test]
fn nothing_after_a_request_reaches_the_engine_unread() {
    const NEXT: &str = "POST /oauth/token HTTP/1.1\r\nHost: x\r\nContent-Length: 0\r\n\r\n";
    let socket = "Connection: Upgrade\r\nUpgrade: websocket\r\n";
    let ask = |engine_port: u16, method: &str, path: &str, extra: &str, after: &str| {
        let (proxy, _, bundle) = serve_proxy(engine_port, Verdict::Pass);
        let port = proxy.port;
        let mut conn = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).unwrap();
        let head = request(port, path, &(cookie(port) + extra)).replacen("GET", method, 1);
        conn.write_all((head + after).as_bytes()).unwrap();
        (conn, proxy, bundle)
    };
    // A plain route is no socket: the engine hears nothing.
    let (engine_port, heard) = listening("HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n");
    let (mut conn, ..) = ask(engine_port, "GET", "/api/auth/session", socket, NEXT);
    let mut said = [0u8; 12];
    conn.read_exact(&mut said).unwrap();
    assert_eq!(&said, b"HTTP/1.1 400");
    assert!(heard.recv_timeout(Duration::from_millis(500)).is_err());
    // A tunnel the engine does not open gets its head alone.
    let open = ask(engine_port, "GET", "/api/preview/tunnel/1", socket, NEXT);
    let first = heard.recv_timeout(Duration::from_secs(5)).unwrap();
    assert!(first.starts_with("GET /api/preview/tunnel/1 "), "{first}");
    assert!(!first.contains("/oauth/token"), "{first}");
    drop(open);
    assert_eq!(heard.recv_timeout(Duration::from_secs(5)).unwrap(), "");
    // A body ends where it said it would.
    let open = ask(
        engine_port,
        "POST",
        "/api/pull-requests/diff",
        "Content-Length: 4\r\n",
        &format!("{{\"\"}}{NEXT}"),
    );
    let first = heard.recv_timeout(Duration::from_secs(5)).unwrap();
    assert!(first.ends_with("\r\n\r\n{\"\"}"), "{first}");
    drop(open);
    assert_eq!(heard.recv_timeout(Duration::from_secs(5)).unwrap(), "");
    // One it opens gets the socket's bytes, after its word.
    let (engine_port, heard) =
        listening("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\n\r\n");
    let open = ask(
        engine_port,
        "GET",
        "/api/preview-stream/1",
        socket,
        "frames",
    );
    let first = heard.recv_timeout(Duration::from_secs(5)).unwrap();
    assert!(!first.contains("frames"), "{first}");
    drop(open);
    assert_eq!(
        heard.recv_timeout(Duration::from_secs(5)).unwrap(),
        "frames"
    );
}

#[test]
fn a_file_has_one_name_so_that_no_other_is_kept() {
    let (engine_port, _) = engine();
    let bundle = tempfile::tempdir().unwrap();
    std::fs::write(bundle.path().join("index.html"), "<html>chat</html>").unwrap();
    std::fs::create_dir(bundle.path().join("assets")).unwrap();
    std::fs::write(
        bundle.path().join("assets").join("app.js"),
        "let answer = 42;\n".repeat(500),
    )
    .unwrap();
    let settings = Settings {
        bundle: bundle.path().to_path_buf(),
        app: None,
        door: Door::App(AppDoor {
            frame_ancestors: "http://tauri.localhost".into(),
            secret: SECRET.into(),
            host: HOST.into(),
        }),
    };
    let judge = Arc::new(Answers(Verdict::Pass, Mutex::default()));
    let proxy = start(settings, Arc::new(Fixed(engine_port)), judge).unwrap();
    let port = proxy.port;
    let status = |path: &str| {
        let ask = request(port, path, "Accept-Encoding: gzip\r\n");
        let (head, _) = get(port, &ask.replacen("GET", "HEAD", 1));
        head.split(' ').nth(1).unwrap().to_string()
    };
    for path in ["/assets/app.js", "//assets//app.js", "/assets/%61pp.js"] {
        assert_eq!(status(path), "200", "{path}");
    }
    for path in [
        "/assets/App.js",
        "/ASSETS/app.js",
        "/assets/app.js.",
        "/assets/app.js%20",
        "/assets./app.js",
        "/assets/app.js%00",
    ] {
        assert_eq!(status(path), "404", "{path}");
    }
    assert_eq!(bundle::kept_under(bundle.path()), 1);
}
