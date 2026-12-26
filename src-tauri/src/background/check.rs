//! dummyPlane in the background, tried on a scratch window of our own, off the screen: closed, watched, brought back and
//! quit by the app's own code. A dev tool, a part of `bridge-check`. It puts no mark by the clock, writes no start-up entry
//! and takes the keyboard from nobody: those are for a person to try.
//!
//! `DP_HIDE=<close|start> DP_HIDE_DIR=<a new folder> DP_HIDE_SECONDS=720 [DP_HIDE_PAGE=http://127.0.0.1:…] bridge-check`.
//! `close` shows the window, then closes it; `start` never showed it, as a start at sign-in. The page counts what runs in
//! it: an interval, a chain of timeouts, frames as the app has them (`src/app/hiddenFrames.ts`) and the browser's own.

use std::sync::atomic::Ordering::SeqCst;
use std::time::{Duration, Instant};

use tauri::{Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

use super::{BROWSER_ARGS, Close, KeepRunning, MAIN, bring, hide, is_on, on_window_event, quit};
use crate::db::Db;

const PAGE: &str = r#"(() => {
  if (window.__marks) return;
  const now = () => performance.now();
  const mark = () => ({ n: 0, last: now(), worst: 0 });
  const marks = { every500: mark(), chain100: mark(), frames: mark() };
  const hit = (one) => { const at = now(); one.n++; one.worst = Math.max(one.worst, at - one.last); one.last = at; };
  setInterval(() => hit(marks.every500), 500);
  const chain = () => { hit(marks.chain100); setTimeout(chain, 100); };
  chain();
  const frame = () => { hit(marks.frames); requestAnimationFrame(frame); };
  requestAnimationFrame(frame);
  // Something to draw, for its memory: only where the page has nothing of its own.
  if (!document.getElementById('root')) {
    for (let i = 0; i < 6; i++) {
      const canvas = Object.assign(document.createElement('canvas'), { width: 2048, height: 2048 });
      canvas.style.cssText = `position:fixed;inset:0;opacity:.3;will-change:transform`;
      document.body.append(canvas);
      const gl = canvas.getContext('webgl');
      const paint = () => { gl?.clearColor(Math.random(), 0, 0, 1); gl?.clear(gl.COLOR_BUFFER_BIT); requestAnimationFrame(paint); };
      paint();
    }
  }
  window.__marks = () => {
    const said = { seen: document.visibilityState };
    for (const [name, one] of Object.entries(marks)) { said[name] = [one.n, Math.round(Math.max(one.worst, now() - one.last))]; one.n = 0; one.worst = 0; }
    const canvas = document.querySelector('.excalidraw');
    if (document.getElementById('root')) said.app = { canvas: !!canvas, nodes: document.querySelectorAll('[data-chat-card],[data-terminal],[data-fleet],[data-note]').length, ready: !!window.__sceneReady?.() };
    return said;
  };
})()"#;

struct Said(Instant);

impl Said {
    fn now(&self, what: &str) {
        eprintln!("{:>4} s {what}", self.0.elapsed().as_secs());
    }

    /// What ran in the page since it was last asked.
    fn page(&self, window: &WebviewWindow, what: &str) {
        let (told, hears) = std::sync::mpsc::channel();
        let shown = window.is_visible().unwrap();
        window
            .eval_with_callback("window.__marks?.()", move |said| {
                let _ = told.send(said);
            })
            .unwrap();
        let said = hears.recv_timeout(Duration::from_secs(5));
        self.now(&format!(
            "{what}, window shown {shown}: {}",
            said.unwrap_or_else(|_| "NO ANSWER".into())
        ));
    }
}

/// Hides the window as a close does, for the bridge's own check.
pub fn away(app: &tauri::AppHandle) {
    let main = app.clone();
    app.run_on_main_thread(move || hide(&main)).unwrap();
}

/// Brings it back as a question does, but for the keyboard, which is left where it is.
pub fn back(app: &tauri::AppHandle) {
    let main = app.clone();
    app.run_on_main_thread(move || bring(&main)).unwrap();
}

pub fn run(how: String) {
    let dir = std::path::PathBuf::from(std::env::var("DP_HIDE_DIR").expect("DP_HIDE_DIR"));
    let seconds: u64 = std::env::var("DP_HIDE_SECONDS")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(720);
    let page = match std::env::var("DP_HIDE_PAGE") {
        Ok(url) => WebviewUrl::External(url.parse().expect("DP_HIDE_PAGE")),
        Err(_) => WebviewUrl::App("index.html".into()),
    };
    let from_close = how == "close";
    assert!(from_close || how == "start", "DP_HIDE: close or start");
    let db = Db::open(&dir.join("check.db")).unwrap();
    assert!(!is_on(&db, super::ON), "off at first");
    let built = tauri::Builder::default()
        .manage(db)
        .manage(KeepRunning::default())
        .on_window_event(on_window_event)
        .setup(move |app| {
            let window = WebviewWindowBuilder::new(app, MAIN, page)
                .title("hidden window check")
                .data_directory(dir.join("webview"))
                .inner_size(1440.0, 900.0)
                .position(-6000.0, -6000.0)
                .focused(false)
                .skip_taskbar(true)
                .visible(from_close)
                .additional_browser_args(BROWSER_ARGS)
                .build()?;
            let app = app.handle().clone();
            let keep = app.state::<KeepRunning>();
            assert_eq!(keep.close(), Close::Quit);
            keep.on.store(true, SeqCst);
            keep.told.store(true, SeqCst);
            if !from_close {
                hide(&app);
            }
            let app = app.clone();
            std::thread::spawn(move || {
                let said = Said(Instant::now());
                std::thread::sleep(Duration::from_secs(8));
                window.eval(PAGE).unwrap();
                std::thread::sleep(Duration::from_secs(10));
                said.page(&window, "at first");
                if from_close {
                    window.close().unwrap();
                    said.now("closed");
                }
                let hidden = Instant::now();
                while hidden.elapsed().as_secs() < seconds {
                    std::thread::sleep(Duration::from_secs(30));
                    said.page(&window, "hidden");
                }
                let main = app.clone();
                app.run_on_main_thread(move || bring(&main)).unwrap();
                std::thread::sleep(Duration::from_secs(1));
                window.eval("window.__marks?.()").unwrap();
                std::thread::sleep(Duration::from_secs(10));
                said.page(&window, "brought back");
                let main = app.clone();
                app.run_on_main_thread(move || {
                    // As a page that is there and has nothing to ask.
                    main.state::<KeepRunning>().page.store(true, SeqCst);
                    quit(&main);
                })
                .unwrap();
                said.now("Quit");
            });
            Ok(())
        })
        .build(tauri::generate_context!("browser-check/tauri.conf.json"))
        .unwrap();
    assert_eq!(built.run_return(|_, _| {}), 0);
    eprintln!("ended by Quit");
}
