//! The bridge's check (feature `bridge-check`, Windows; a dev tool, never in a release). A small app of its own, its
//! window minimised, answers a page for DP_MIN_SECONDS: dummyPlane's brain is in its window, which must go on while
//! minimised. DP_MIN_DIR: a new folder for its WebView and its database; it shares nothing with the person's dummyPlane.
//!
//! It says every 30 s how long each answer took: the reads, a word to the window and back, and one the window answers
//! after a wait of its own of 100 ms, as its saves and its feeds are.

use std::io::Read;
use std::net::{Ipv4Addr, TcpListener};

use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

use super::*;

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

pub fn run() {
    #[tauri::command]
    fn say(pages: tauri::State<'_, Arc<Pages>>, page: u64, body: Value) {
        pages.say(Some(page), &body).unwrap();
    }

    let dir = std::path::PathBuf::from(std::env::var("DP_MIN_DIR").expect("DP_MIN_DIR"));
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
