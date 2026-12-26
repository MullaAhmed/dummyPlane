//! The bridge's check (feature `bridge-check`, Windows; a dev tool, never in a release). A small app of its own, its
//! window minimised, answers a page for DP_MIN_SECONDS: dummyPlane's brain is in its window, which must go on while
//! minimised. DP_MIN_DIR: a new folder for its WebView and its database; it shares nothing with the person's dummyPlane.
//!
//! It says every 30 s how long each answer took: the reads, a word to the window and back, and one the window answers
//! after a wait of its own of 100 ms, as its saves and its feeds are.
//!
//! `DP_MIN_HOW=hidden`: the window hidden as a close hides it, and a browser paired over the real server on loopback. The
//! hidden page still answers it, takes it off, which cuts its socket, and brings the window back.

use std::io::Read;
use std::net::{Ipv4Addr, TcpListener};

use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

use super::super::gate;
use super::super::proxy::{self, Door, Engine, Judge, Settings, Verdict};
use super::super::remote::{Entrance, Remote, Way};
use super::*;
use crate::background::{self, KeepRunning};

/// A page's side of the socket.
struct Client(TcpStream);

impl Client {
    fn open(pages: &Arc<Pages>) -> Self {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let mut client = TcpStream::connect(listener.local_addr().unwrap()).unwrap();
        let (server, _) = listener.accept().unwrap();
        let pages = pages.clone();
        std::thread::spawn(move || {
            pages.serve(
                server,
                &Named {
                    id: "check".into(),
                    name: "check".into(),
                },
                "dGhlIHNhbXBsZSBub25jZQ==",
                b"",
                &[Right::App],
                &|_| true,
            )
        });
        let mut head = Vec::new();
        while !head.ends_with(b"\r\n\r\n") {
            let mut byte = [0];
            client.read_exact(&mut byte).unwrap();
            head.push(byte[0]);
        }
        Self(client)
    }
    fn say(&mut self, frame: &Value) {
        ws::write_frame(&mut self.0, ws::TEXT, frame.to_string().as_bytes(), true).unwrap();
    }
    fn hear(&mut self) -> Value {
        loop {
            let message = ws::read_message(&mut self.0).unwrap();
            if message.opcode == ws::PING {
                ws::write_frame(&mut self.0, ws::PONG, b"", true).unwrap();
            } else {
                return serde_json::from_slice(&message.payload).unwrap();
            }
        }
    }
    fn call(&mut self, id: u64, command: &str, args: Value) -> Value {
        self.say(&json!({ "t": "call", "id": id, "command": command, "args": args }));
        self.hear()
    }
}

struct NoEngine;
impl Engine for NoEngine {
    fn target(&self) -> Option<(u16, String)> {
        None
    }
}
impl gate::Chats for NoEngine {
    fn bound(&self, _: &str) -> bool {
        false
    }
}
impl Judge for NoEngine {
    fn ask(&self, _: gate::Ask, _: Value) -> Verdict {
        Verdict::Refuse("no engine here".into())
    }
}

/// Waits for `is` for a few seconds: how long it took.
fn soon(what: &str, is: impl Fn() -> bool) -> u128 {
    let from = Instant::now();
    while !is() {
        assert!(from.elapsed() < Duration::from_secs(5), "{what}: not seen");
        std::thread::sleep(Duration::from_millis(5));
    }
    from.elapsed().as_millis()
}

fn asked(conn: &mut TcpStream, request: &str) -> String {
    conn.write_all(request.as_bytes()).unwrap();
    let mut head = Vec::new();
    while !head.ends_with(b"\r\n\r\n") {
        let mut byte = [0];
        conn.read_exact(&mut byte).unwrap();
        head.push(byte[0]);
    }
    String::from_utf8(head).unwrap()
}

fn hidden(dir: std::path::PathBuf) {
    #[tauri::command]
    fn say(remote: tauri::State<'_, Arc<Remote>>, page: u64, body: Value) {
        remote.app.say(Some(page), &body).unwrap();
    }
    #[tauri::command]
    fn forget(remote: tauri::State<'_, Arc<Remote>>, id: String) {
        remote.forget(&id).unwrap();
    }
    #[tauri::command]
    fn back(app: AppHandle) {
        background::check::back(&app);
    }

    let built = tauri::Builder::default()
        .manage(crate::db::Db::open(&dir.join("check.db")).unwrap())
        .manage(crate::pty::PtyManager::default())
        .manage(KeepRunning::default())
        .invoke_handler(tauri::generate_handler![say, forget, back])
        .setup(move |app| {
            let window =
                WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                    .title("app-bridge check, hidden")
                    .data_directory(dir.join("webview"))
                    .inner_size(400.0, 300.0)
                    .position(-3000.0, -3000.0)
                    .focused(false)
                    .skip_taskbar(true)
                    .additional_browser_args(background::BROWSER_ARGS)
                    .build()?;
            let app = app.handle().clone();
            let pages = Arc::new(Pages::new(Box::new(Running(app.clone()))));
            let heard = Box::new(|_, _| {});
            let remote = Arc::new(Remote::new(dir.join("devices.json"), heard, pages));
            app.manage(remote.clone());
            let brain = window.clone();
            app.listen_any("app-bridge-told", move |event| {
                let told: Value = serde_json::from_str(event.payload()).unwrap();
                if told["kind"] == "doc" {
                    let _ = brain.eval(format!(
                        "window.__TAURI_INTERNALS__.invoke('say', {{ page: {}, body: {} }})",
                        told["page"], told["body"]
                    ));
                }
            });
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_secs(3));
                let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
                let at = listener.local_addr().unwrap();
                let host = format!("dp.localhost:{}", at.port());
                let origin = format!("http://{host}");
                let entrance = Arc::new(Entrance::new(remote.clone(), Way::Pc, &origin, None));
                let settings = Settings {
                    bundle: dir,
                    app: None,
                    door: Door::Remote(entrance.clone()),
                };
                let (engine, judge) = (Arc::new(NoEngine), Arc::new(NoEngine));
                let server = proxy::start_on(listener, settings, engine, judge).unwrap();

                background::check::away(&app);
                soon("hidden", || !window.is_visible().unwrap());
                std::thread::sleep(Duration::from_secs(2));

                let link = entrance.link();
                let code = link.split('#').nth(1).unwrap();
                let body = json!({ "code": code, "name": "Check" }).to_string();
                let paired = asked(
                    &mut TcpStream::connect(at).unwrap(),
                    &format!(
                        "POST /pair HTTP/1.1\r\nHost: {host}\r\nOrigin: {origin}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}",
                        body.len()
                    ),
                );
                let set = paired.lines().find_map(|l| l.strip_prefix("Set-Cookie: "));
                let cookie = set.expect("paired").split(';').next().unwrap();
                let mut page = TcpStream::connect(at).unwrap();
                let head = asked(
                    &mut page,
                    &format!(
                        "GET /dp/app HTTP/1.1\r\nHost: {host}\r\nOrigin: {origin}\r\nCookie: {cookie}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n"
                    ),
                );
                assert!(head.starts_with("HTTP/1.1 101"), "{head}");
                let mut client = Client(page);
                client.hear();
                assert_eq!(client.call(1, "ping", json!({}))["ok"], true);
                let from = Instant::now();
                client.say(&json!({ "t": "doc", "body": { "n": 1 } }));
                assert_eq!(client.hear()["body"], json!({ "n": 1 }));
                eprintln!("hidden, its page answers in {} ms", from.elapsed().as_millis());

                let id = remote.devices()[0].id.clone();
                let from = Instant::now();
                let invoke = |what: String| {
                    window
                        .eval(format!("window.__TAURI_INTERNALS__.invoke({what})"))
                        .unwrap();
                };
                invoke(format!("'forget', {{ id: '{id}' }}"));
                client
                    .0
                    .set_read_timeout(Some(Duration::from_secs(5)))
                    .unwrap();
                let end = loop {
                    match client.0.read(&mut [0; 1024]) {
                        Ok(0) => break None,
                        Ok(_) => {}
                        Err(err) => break Some(err.kind()),
                    }
                };
                let waited = [std::io::ErrorKind::TimedOut, std::io::ErrorKind::WouldBlock];
                assert!(!end.is_some_and(|kind| waited.contains(&kind)), "not cut");
                eprintln!("taken off, its socket is cut in {} ms", from.elapsed().as_millis());
                assert!(remote.devices().is_empty() && !window.is_visible().unwrap());

                invoke("'back'".into());
                let took = soon("back", || window.is_visible().unwrap());
                eprintln!("asked by its page, the window is back in {took} ms");
                server.stop();
                eprintln!("done");
                app.exit(0);
            });
            Ok(())
        })
        .build(tauri::generate_context!("browser-check/tauri.conf.json"))
        .unwrap();
    assert_eq!(built.run_return(|_, _| {}), 0);
}

pub fn run() {
    #[tauri::command]
    fn say(pages: tauri::State<'_, Arc<Pages>>, page: u64, body: Value) {
        pages.say(Some(page), &body).unwrap();
    }

    let dir = std::path::PathBuf::from(std::env::var("DP_MIN_DIR").expect("DP_MIN_DIR"));
    if std::env::var("DP_MIN_HOW").is_ok_and(|how| how == "hidden") {
        return hidden(dir);
    }
    let seconds: u64 = std::env::var("DP_MIN_SECONDS")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(630);
    let project = std::env::current_dir().unwrap();
    let project = project.parent().unwrap().to_string_lossy().into_owned();
    let db = crate::db::Db::open(&dir.join("check.db")).unwrap();
    let made = db
        .with(|conn| crate::db::projects::create(conn, &project))
        .unwrap();
    let built = tauri::Builder::default()
        .manage(db)
        .manage(crate::pty::PtyManager::default())
        .invoke_handler(tauri::generate_handler![say])
        .setup(move |app| {
            let window =
                WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                    .title("app-bridge check")
                    .data_directory(dir)
                    .inner_size(400.0, 300.0)
                    .position(-3000.0, -3000.0)
                    .focused(false)
                    .skip_taskbar(true)
                    .build()?;
            let pages = Arc::new(Pages::new(Box::new(Running(app.handle().clone()))));
            app.manage(pages.clone());
            let brain = window.clone();
            app.listen_any("app-bridge-told", move |event| {
                let told: Value = serde_json::from_str(event.payload()).unwrap();
                if told["kind"] == "doc" {
                    let _ = brain.eval(format!(
                        "(() => {{ const told = {told}; const go = () => window.__TAURI_INTERNALS__.invoke('say', {{ page: told.page, body: told.body }}); told.body.wait ? setTimeout(go, told.body.wait) : go(); }})()"
                    ));
                }
            });
            let app = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_secs(3));
                let mut client = Client::open(&pages);
                client.hear();
                let from = Instant::now();
                let mut id = 0;
                loop {
                    let hidden = window.is_minimized().unwrap();
                    let mut took = Vec::new();
                    for (command, args) in [
                        ("ping", json!({})),
                        ("get_setting", json!({ "key": "ui.theme" })),
                        ("list_workspaces", json!({ "projectId": made.id })),
                        ("studio_read", json!({ "projectId": made.id, "path": "package.json" })),
                        ("git_status", json!({ "path": project })),
                    ] {
                        id += 1;
                        let asked = Instant::now();
                        let answer = client.call(id, command, args);
                        assert_eq!((&answer["id"], &answer["ok"]), (&json!(id), &json!(true)), "{answer}");
                        took.push(format!("{command} {} ms", asked.elapsed().as_millis()));
                    }
                    let outside = client.call(0, "git_status", json!({ "path": "C:/Windows" }));
                    assert_eq!(outside["error"]["kind"], "outside");
                    for wait in [0, 100] {
                        let body = json!({ "wait": wait, "n": id });
                        let asked = Instant::now();
                        client.say(&json!({ "t": "doc", "body": body }));
                        assert_eq!(client.hear(), json!({ "t": "doc", "body": body }));
                        took.push(format!("window+{wait} {} ms", asked.elapsed().as_millis()));
                    }
                    let at = from.elapsed().as_secs();
                    eprintln!("{at} s, minimised {hidden}: {}", took.join(", "));
                    if at == 0 && !hidden {
                        window.minimize().unwrap();
                        std::thread::sleep(Duration::from_secs(2));
                        continue;
                    }
                    if at >= seconds {
                        break;
                    }
                    std::thread::sleep(Duration::from_secs(30));
                }
                eprintln!("done");
                app.exit(0);
            });
            Ok(())
        })
        .build(tauri::generate_context!("browser-check/tauri.conf.json"))
        .unwrap();
    assert_eq!(built.run_return(|_, _| {}), 0);
}
