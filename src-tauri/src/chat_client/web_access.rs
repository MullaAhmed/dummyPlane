//! Web access as the app turns it on and off (Settings › Web access): the Chat view's client served to the person's own
//! browsers on this PC (`remote`). Off until the person turns it on, and on loopback alone.

use std::net::{Ipv4Addr, TcpListener};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager, State};

use super::proxy::{self, Door, Proxy};
use super::remote::{DeviceInfo, Remote};
use crate::sync::lock;

/// A name of its own: a browser keeps cookies by name, not by port, so on plain `localhost` every dev server of this PC
/// would be sent the browser's secret. `*.localhost` is loopback, and as secure as HTTPS to a browser.
const NAME: &str = "dummyplane.localhost";
/// The first free one, so that the address is the same at each start; the next ones are for a second copy of the app.
const PORTS: std::ops::Range<u16> = 4680..4690;

#[derive(Default)]
pub struct WebAccessState {
    on: Mutex<Option<On>>,
}

struct On {
    proxy: Proxy,
    remote: Arc<Remote>,
}

impl Drop for On {
    fn drop(&mut self) {
        self.proxy.stop();
        self.remote.cut_all();
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WebAccess {
    /// The address, while it is on.
    pub url: Option<String>,
    pub devices: Vec<DeviceInfo>,
}

#[derive(Debug, Clone, Serialize)]
struct Told {
    page: u64,
    message: Value,
}

fn devices_file(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|dir| dir.join("web-access.json"))
        .map_err(|err| format!("web-access-failed: {err}"))
}

fn state_of(app: &AppHandle) -> Result<WebAccess, String> {
    let state = app.state::<WebAccessState>();
    let on = lock(&state.on);
    Ok(match on.as_ref() {
        Some(on) => WebAccess {
            url: Some(on.remote.origin().to_string()),
            devices: on.remote.devices(),
        },
        None => WebAccess {
            url: None,
            devices: Remote::listed(&devices_file(app)?),
        },
    })
}

#[tauri::command]
pub async fn web_access_state(app: AppHandle) -> Result<WebAccess, String> {
    blocking(move || state_of(&app)).await
}

/// Turns it on, or renews its session on an engine that started again. The engine must run.
#[tauri::command]
pub async fn web_access_start(app: AppHandle) -> Result<WebAccess, String> {
    blocking(move || {
        start(&app)?;
        state_of(&app)
    })
    .await
}

fn start(app: &AppHandle) -> Result<(), String> {
    let bundle =
        super::bundle_dir(app).ok_or("web-access-no-client: this build has no Chat view client")?;
    super::renew_session(app)?;
    let state = app.state::<WebAccessState>();
    // Held over the start: pressed twice, one server.
    let mut on = lock(&state.on);
    if on.is_some() {
        return Ok(());
    }
    let listener = PORTS
        .into_iter()
        .find_map(|port| TcpListener::bind((Ipv4Addr::LOCALHOST, port)).ok())
        .ok_or("web-access-failed: ports 4680 to 4689 are all in use")?;
    let port = listener
        .local_addr()
        .map_err(|err| format!("web-access-failed: {err}"))?
        .port();
    let heard = {
        let app = app.clone();
        Box::new(move |page, message| {
            let _ = app.emit("web-access-told", Told { page, message });
        })
    };
    let remote = Arc::new(Remote::new(
        &format!("http://{NAME}:{port}"),
        devices_file(app)?,
        heard,
    ));
    let settings = proxy::Settings {
        bundle,
        door: Door::Remote(remote.clone()),
    };
    let (engine, judge) = super::engine_and_judge(app);
    let proxy = proxy::start_on(listener, settings, engine, judge)
        .map_err(|err| format!("web-access-failed: {err}"))?;
    crate::browser::set_app_port(crate::browser::AppPort::WebAccess, port);
    log::info!("web access on, port {port}");
    *on = Some(On { proxy, remote });
    Ok(())
}

#[tauri::command]
pub async fn web_access_stop(app: AppHandle) -> Result<WebAccess, String> {
    blocking(move || {
        *lock(&app.state::<WebAccessState>().on) = None;
        log::info!("web access off");
        state_of(&app)
    })
    .await
}

/// A link that pairs the browser it is opened in: the pairing page, with a new code after its `#`, which no browser
/// sends to a server.
#[tauri::command]
pub fn web_access_link(state: State<'_, WebAccessState>) -> Result<String, String> {
    let on = lock(&state.on);
    let remote = &on
        .as_ref()
        .ok_or("web-access-failed: web access is off")?
        .remote;
    Ok(format!("{}/pair#{}", remote.origin(), remote.new_code()))
}

#[tauri::command]
pub async fn web_access_forget(app: AppHandle, id: String) -> Result<WebAccess, String> {
    blocking(move || {
        let forgotten = match lock(&app.state::<WebAccessState>().on).as_ref() {
            Some(on) => on.remote.forget(&id),
            None => Remote::forget_in(&devices_file(&app)?, &id),
        };
        forgotten.map_err(|err| format!("web-access-failed: {err}"))?;
        state_of(&app)
    })
    .await
}

/// What the app tells the pages in the person's browsers (`src/webAccess/feed.ts`): every one of them, or `page` alone.
#[tauri::command]
pub fn web_access_say(state: State<'_, WebAccessState>, message: Value, page: Option<u64>) {
    if let Some(on) = lock(&state.on).as_ref() {
        match page {
            Some(page) => on.remote.answer(page, &message),
            None => on.remote.say(&message),
        }
    }
}

async fn blocking<T: Send + 'static>(
    run: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(run)
        .await
        .map_err(|err| format!("web-access-failed: {err}"))?
}
