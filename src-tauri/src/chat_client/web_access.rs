//! Web access as the app turns it on and off (Settings › Web access): the Chat view's client served to the person's own
//! browsers (`remote`). Off until the person turns it on, and then on loopback alone; the local network (`lan`) and
//! their tailnet (`tailscale`) each have a switch of their own, and a server, an address and codes of their own.
//!
//! A way that cannot be open now stays wanted, with what is in the way; `watch` opens it once it can be, and closes the
//! local network's as soon as the PC is on another network than the one the person allowed.

use std::net::{Ipv4Addr, TcpListener};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, Weak};
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::{Value, json};
use tauri::{AppHandle, Emitter, Manager, State};

use super::app_bridge::files::Built;
use super::app_bridge::{Hearing, Pages, Running};
use super::lan::{self, Lan, Network, Stand};
use super::proxy::{self, Door, Proxy};
use super::remote::{CODE_LIFE, DeviceInfo, Entrance, Remote, Way};
use super::tailscale::{self, Serving, Trouble};
use crate::browser::AppPort;
use crate::sync::lock;

/// A name of its own: a browser keeps cookies by name, not by port, so on plain `localhost` every dev server of this PC
/// would be sent the browser's secret. `*.localhost` is loopback, and as secure as HTTPS to a browser.
const NAME: &str = "dummyplane.localhost";
/// The first free one, so that the address is the same at each start; the next ones are for a second copy of the app.
const PORTS: std::ops::Range<u16> = 4680..4690;
/// How often the network is looked at while the Wi-Fi is on.
const LOOK_EVERY: Duration = Duration::from_secs(5);
/// How often Tailscale is asked how it is, or tried again: a program is run for it.
const ASK_EVERY: Duration = Duration::from_secs(60);

#[derive(Default)]
pub struct WebAccessState {
    on: Mutex<Option<Arc<On>>>,
}

struct On {
    app: AppHandle,
    remote: Arc<Remote>,
    /// The app's events, passed on to the pages of the whole app.
    _hearing: Hearing,
    pc: Mutex<Option<Open>>,
    wifi: Mutex<Wifi>,
    tailscale: Mutex<Tailnet>,
    /// Held while a way is opened or looked at, one for each: Tailscale's program can take half a minute, which must
    /// not keep the Wi-Fi from closing. The locks above are held for a moment only, and closing takes nothing else.
    at_wifi: Mutex<()>,
    at_tailscale: Mutex<()>,
    ended: AtomicBool,
}

/// A way in that is served.
struct Open {
    proxy: Proxy,
    entrance: Arc<Entrance>,
}

impl Drop for Open {
    fn drop(&mut self) {
        self.entrance.close();
        self.proxy.stop();
        // One let in as it closed.
        self.entrance.close();
    }
}

#[derive(Default)]
struct Wifi {
    wanted: bool,
    open: Option<(Open, Ipv4Addr)>,
    problem: Option<Problem>,
    /// The looks in a row the router left unanswered.
    silent: u8,
}

impl Wifi {
    /// How it stands, one more look at the network counted.
    fn stand(&mut self, open: Option<Ipv4Addr>, now: Option<&Lan>, allowed: Option<&str>) -> Stand {
        let before = self.silent;
        let is_silent = now.is_some_and(|l| l.network == Network::Silent);
        self.silent = if is_silent {
            before.saturating_add(1)
        } else {
            0
        };
        lan::stand(open, now, allowed, before)
    }
}

/// The network kept in `file`: none when the person's press found none to keep.
fn allowed(file: &Path) -> Option<String> {
    std::fs::read_to_string(file)
        .ok()
        .filter(|network| !network.is_empty())
}

#[derive(Default)]
struct Tailnet {
    wanted: bool,
    /// The route first: it goes before the server it leads to.
    open: Option<(Serving, Open)>,
    problem: Option<Problem>,
    asked: Option<Instant>,
}

/// Why a way that is on is not open.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Problem {
    NoNetwork,
    OtherNetwork,
    PortsInUse,
    #[serde(untagged)]
    Tailscale(Trouble),
}

/// The local network, or the tailnet, as Settings shows it.
#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Reach {
    pub on: bool,
    pub url: Option<String>,
    pub problem: Option<Problem>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WebAccess {
    /// The address on this PC, while web access is on.
    pub url: Option<String>,
    pub wifi: Reach,
    pub tailscale: Reach,
    pub devices: Vec<DeviceInfo>,
}

/// A link that pairs one browser, and its picture for a phone's camera.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PairingLink {
    pub url: String,
    pub seconds: u64,
    pub qr: Qr,
}

/// A QR code as the path of its dark squares, in a square of `size` by `size`.
#[derive(Debug, Clone, Serialize)]
pub struct Qr {
    pub size: i32,
    pub path: String,
}

#[derive(Debug, Clone, Serialize)]
struct Told {
    page: u64,
    message: Value,
}

fn data_file(app: &AppHandle, name: &str) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|dir| dir.join(name))
        .map_err(|err| format!("web-access-failed: {err}"))
}

fn devices_file(app: &AppHandle) -> Result<PathBuf, String> {
    data_file(app, "web-access.json")
}

/// The network the person turned the Wi-Fi on for.
fn network_file(app: &AppHandle) -> Result<PathBuf, String> {
    data_file(app, "web-access-network")
}

fn on_of(app: &AppHandle) -> Option<Arc<On>> {
    lock(&app.state::<WebAccessState>().on).clone()
}

fn state_of(app: &AppHandle) -> Result<WebAccess, String> {
    Ok(match on_of(app) {
        Some(on) => {
            let url = |open: Option<&Open>| open.map(|o| o.entrance.origin().to_string());
            let wifi = lock(&on.wifi);
            let tailscale = lock(&on.tailscale);
            WebAccess {
                url: url(lock(&on.pc).as_ref()),
                wifi: Reach {
                    on: wifi.wanted,
                    url: url(wifi.open.as_ref().map(|(open, _)| open)),
                    problem: wifi.problem,
                },
                tailscale: Reach {
                    on: tailscale.wanted,
                    url: url(tailscale.open.as_ref().map(|(_, open)| open)),
                    problem: tailscale.problem,
                },
                devices: on.remote.devices(),
            }
        }
        None => WebAccess {
            url: None,
            wifi: Reach::default(),
            tailscale: Reach::default(),
            devices: Remote::listed(&devices_file(app)?),
        },
    })
}

/// Has the mark by the clock say who can reach this PC now. Asked after each change, and every few seconds while web access
/// is on, as browsers come and go with no word from anyone.
fn tell_mark(app: &AppHandle) {
    let now = on_of(app).map(|on| {
        let from_away = lock(&on.wifi).open.is_some() || lock(&on.tailscale).open.is_some();
        let devices = on.remote.devices();
        crate::background::Reached {
            from_away,
            connected: devices.iter().filter(|device| device.connected).count(),
        }
    });
    crate::background::reached(app, now);
}

#[tauri::command]
pub async fn web_access_state(app: AppHandle) -> Result<WebAccess, String> {
    blocking(move || state_of(&app)).await
}

/// Turns it on, on this PC alone, or renews its session on an engine that started again. The engine must run.
#[tauri::command]
pub async fn web_access_start(app: AppHandle) -> Result<WebAccess, String> {
    blocking(move || {
        start(&app)?;
        tell_mark(&app);
        state_of(&app)
    })
    .await
}

fn start(app: &AppHandle) -> Result<(), String> {
    super::bundle_dir(app).ok_or("web-access-no-client: this build has no Chat view client")?;
    super::renew_session(app)?;
    let state = app.state::<WebAccessState>();
    // Held over the start: pressed twice, one server.
    let mut held = lock(&state.on);
    if held.is_some() {
        return Ok(());
    }
    let listener = listen(Ipv4Addr::LOCALHOST, PORTS.start)
        .ok_or("web-access-failed: ports 4680 to 4689 are all in use")?;
    let port = port_of(&listener)?;
    let heard = {
        let app = app.clone();
        Box::new(move |page, message| {
            let _ = app.emit("web-access-told", Told { page, message });
        })
    };
    let pages = Arc::new(Pages::new(Box::new(Running(app.clone()))));
    let on = Arc::new(On {
        app: app.clone(),
        _hearing: Hearing::start(app, &pages),
        remote: Arc::new(
            Remote::new(devices_file(app)?, heard, pages)
                .with_backgrounds(crate::commands::background::folder(app).ok()),
        ),
        pc: Mutex::default(),
        wifi: Mutex::default(),
        tailscale: Mutex::default(),
        at_wifi: Mutex::default(),
        at_tailscale: Mutex::default(),
        ended: AtomicBool::new(false),
    });
    let open = on.serve(Way::Pc, listener, &format!("http://{NAME}:{port}"), None)?;
    *lock(&on.pc) = Some(open);
    watch(&Arc::downgrade(&on));
    log::info!("web access on, port {port}");
    *held = Some(on);
    Ok(())
}

/// A listener on `ip`, at `first` when it is free there, else at another of `PORTS`.
fn listen(ip: Ipv4Addr, first: u16) -> Option<TcpListener> {
    std::iter::once(first)
        .chain(PORTS)
        .find_map(|port| TcpListener::bind((ip, port)).ok())
}

fn port_of(listener: &TcpListener) -> Result<u16, String> {
    listener
        .local_addr()
        .map(|at| at.port())
        .map_err(|err| format!("web-access-failed: {err}"))
}

impl On {
    /// Serves the client to those who come by `way`, at the address `origin` alone.
    fn serve(
        &self,
        way: Way,
        listener: TcpListener,
        origin: &str,
        network: Option<String>,
    ) -> Result<Open, String> {
        let port = port_of(&listener)?;
        let entrance = Arc::new(Entrance::new(self.remote.clone(), way, origin, network));
        let settings = proxy::Settings {
            bundle: super::bundle_dir(&self.app)
                .ok_or("web-access-no-client: this build has no Chat view client")?,
            app: Some(Built::of(&self.app)),
            door: Door::Remote(entrance.clone()),
        };
        let (engine, judge) = super::engine_and_judge(&self.app);
        let proxy = proxy::start_on(listener, settings, engine, judge)
            .map_err(|err| format!("web-access-failed: {err}"))?;
        let which = match way {
            Way::Pc => AppPort::WebAccess,
            Way::Wifi => AppPort::WebAccessWifi,
            Way::Tailscale => AppPort::WebAccessTailscale,
        };
        crate::browser::set_app_port(which, port);
        Ok(Open { proxy, entrance })
    }

    fn end(&self) {
        self.ended.store(true, Ordering::SeqCst);
        let gone = (
            lock(&self.pc).take(),
            std::mem::take(&mut *lock(&self.wifi)),
            std::mem::take(&mut *lock(&self.tailscale)),
        );
        // Closed with no lock held.
        drop(gone);
    }

    /// The person's own press, or their choice put back at the app's start (`pressed` false), which opens the local
    /// network only when it is the one they pressed it on.
    fn set(&self, way: Way, wanted: bool, pressed: bool) -> Result<(), String> {
        match way {
            Way::Pc => return Err("web-access-failed: this PC has no switch of its own".into()),
            Way::Wifi => {
                // At once, whatever is going on: an opening under way finds it is not wanted any more.
                if !wanted {
                    let closed = std::mem::take(&mut *lock(&self.wifi));
                    drop(closed);
                    return Ok(());
                }
                lock(&self.wifi).wanted = true;
                let _one = lock(&self.at_wifi);
                if pressed {
                    let now = lan::current();
                    let file = network_file(&self.app)?;
                    let network = now.as_ref().and_then(|l| l.network.known());
                    std::fs::write(file, network.unwrap_or_default())
                        .map_err(|err| format!("web-access-failed: {err}"))?;
                    self.open_wifi(now.as_ref());
                } else {
                    self.look_at_wifi();
                }
            }
            Way::Tailscale => {
                if !wanted {
                    let closed = std::mem::take(&mut *lock(&self.tailscale));
                    drop(closed);
                    return Ok(());
                }
                lock(&self.tailscale).wanted = true;
                let _one = lock(&self.at_tailscale);
                self.look_at_tailscale();
            }
        }
        Ok(())
    }

    /// Whether the Wi-Fi is still open as the network allows, and what is done about it.
    fn look_at_wifi(&self) {
        let open = lock(&self.wifi).open.as_ref().map(|(_, ip)| *ip);
        let now = lan::current();
        let allowed = network_file(&self.app).ok().and_then(|file| allowed(&file));
        let stand = lock(&self.wifi).stand(open, now.as_ref(), allowed.as_deref());
        match stand {
            Stand::Keep => {}
            Stand::Open => self.open_wifi(now.as_ref()),
            Stand::NoNetwork => self.put_wifi(None, Some(Problem::NoNetwork)),
            Stand::OtherNetwork => self.put_wifi(None, Some(Problem::OtherNetwork)),
        }
    }

    fn open_wifi(&self, at: Option<&Lan>) {
        // First: its port is free for the new one.
        self.put_wifi(None, None);
        let Some(lan) = at else {
            return self.put_wifi(None, Some(Problem::NoNetwork));
        };
        // This PC's own port when it can be, so that one number is all there is to know.
        let own = crate::browser::app_port(AppPort::WebAccess).unwrap_or(PORTS.start);
        let opened = listen(lan.ip, own)
            .ok_or_else(|| "no port".to_string())
            .and_then(|listener| {
                let origin = format!("http://{}:{}", lan.ip, port_of(&listener)?);
                self.serve(
                    Way::Wifi,
                    listener,
                    &origin,
                    lan.network.known().map(str::to_string),
                )
            });
        match opened {
            Ok(open) => {
                log::info!("web access: open on the local network");
                self.put_wifi(Some((open, lan.ip)), None);
            }
            Err(err) => {
                log::warn!("web access: not open on the local network: {err}");
                self.put_wifi(None, Some(Problem::PortsInUse));
            }
        }
    }

    fn put_wifi(&self, open: Option<(Open, Ipv4Addr)>, problem: Option<Problem>) {
        let before = {
            let mut wifi = lock(&self.wifi);
            // Turned off meanwhile: `open` is dropped, so closed.
            if self.ended.load(Ordering::SeqCst) || !wifi.wanted {
                drop(wifi);
                return drop(open);
            }
            wifi.problem = problem;
            std::mem::replace(&mut wifi.open, open)
        };
        drop(before);
    }

    /// Asks Tailscale how it is, and opens or closes its way accordingly.
    fn look_at_tailscale(&self) {
        let stands = {
            let mut held = lock(&self.tailscale);
            held.asked = Some(Instant::now());
            held.open.as_mut().and_then(|(serving, open)| {
                (!serving.ended()).then(|| open.entrance.origin().to_string())
            })
        };
        let name = match tailscale::name() {
            Ok(name) => name,
            Err(trouble) => return self.put_tailscale(None, Some(Problem::Tailscale(trouble))),
        };
        // Still there, under the same name.
        if stands.is_some_and(|origin| origin.starts_with(&format!("https://{name}:"))) {
            return;
        }
        self.put_tailscale(None, None);
        match self.open_tailscale(&name) {
            Ok(open) => {
                log::info!("web access: open on the tailnet");
                self.put_tailscale(Some(open), None);
            }
            Err(problem) => {
                log::warn!("web access: not open on the tailnet: {problem:?}");
                self.put_tailscale(None, Some(problem));
            }
        }
    }

    fn open_tailscale(&self, name: &str) -> Result<(Serving, Open), Problem> {
        let failed = Problem::Tailscale(Trouble::Failed);
        let port = tailscale::free_port(PORTS).ok_or(Problem::PortsInUse)?;
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).map_err(|_| failed)?;
        let to = port_of(&listener).map_err(|_| failed)?;
        let open = self
            .serve(
                Way::Tailscale,
                listener,
                &format!("https://{name}:{port}"),
                None,
            )
            .map_err(|_| failed)?;
        let serving = tailscale::serve(name, port, to).map_err(Problem::Tailscale)?;
        Ok((serving, open))
    }

    fn put_tailscale(&self, open: Option<(Serving, Open)>, problem: Option<Problem>) {
        let before = {
            let mut held = lock(&self.tailscale);
            if self.ended.load(Ordering::SeqCst) || !held.wanted {
                drop(held);
                return drop(open);
            }
            held.problem = problem;
            std::mem::replace(&mut held.open, open)
        };
        drop(before);
    }

    fn entrance(&self, way: Way) -> Option<Arc<Entrance>> {
        let of = |open: &Open| open.entrance.clone();
        match way {
            Way::Pc => lock(&self.pc).as_ref().map(of),
            Way::Wifi => lock(&self.wifi).open.as_ref().map(|(open, _)| of(open)),
            Way::Tailscale => lock(&self.tailscale)
                .open
                .as_ref()
                .map(|(_, open)| of(open)),
        }
    }

    /// What Settings shows of `way`.
    fn shown(&self, way: Way) -> (Option<Problem>, Option<String>) {
        let problem = match way {
            Way::Pc => None,
            Way::Wifi => lock(&self.wifi).problem,
            Way::Tailscale => lock(&self.tailscale).problem,
        };
        (problem, self.entrance(way).map(|e| e.origin().to_string()))
    }

    /// Looks again at `way` when it is on. True when something changed for Settings to show.
    fn look(&self, way: Way) -> bool {
        let before = self.shown(way);
        match way {
            Way::Pc => {}
            Way::Wifi => {
                let _one = lock(&self.at_wifi);
                if lock(&self.wifi).wanted {
                    self.look_at_wifi();
                }
            }
            Way::Tailscale => {
                let _one = lock(&self.at_tailscale);
                let due = {
                    let mut held = lock(&self.tailscale);
                    let ended = held.open.as_mut().is_some_and(|(s, _)| s.ended());
                    held.wanted && (ended || held.asked.is_none_or(|at| at.elapsed() >= ASK_EVERY))
                };
                if due {
                    self.look_at_tailscale();
                }
            }
        }
        before != self.shown(way)
    }
}

/// For as long as web access is on: the networks change with no word from anyone. Each way on a thread of its own.
fn watch(on: &Weak<On>) {
    for way in [Way::Wifi, Way::Tailscale] {
        let on = on.clone();
        let watching = std::thread::Builder::new()
            .name("web-access-watch".into())
            .spawn(move || {
                loop {
                    std::thread::sleep(LOOK_EVERY);
                    let Some(on) = on.upgrade() else { return };
                    if on.ended.load(Ordering::SeqCst) {
                        return;
                    }
                    let changed = on.look(way);
                    tell_mark(&on.app);
                    if changed {
                        let message = json!({ "reach": true });
                        let _ = on.app.emit("web-access-told", Told { page: 0, message });
                    }
                }
            });
        if let Err(err) = watching {
            log::warn!("web access: the networks are not watched: {err}");
        }
    }
}

/// Opens the local network or the tailnet, or closes it. `pressed`: by the person now, not their choice put back.
#[tauri::command]
pub async fn web_access_reach(
    app: AppHandle,
    way: Way,
    on: bool,
    pressed: bool,
) -> Result<WebAccess, String> {
    blocking(move || {
        on_of(&app)
            .ok_or("web-access-failed: web access is off")?
            .set(way, on, pressed)?;
        tell_mark(&app);
        state_of(&app)
    })
    .await
}

#[tauri::command]
pub async fn web_access_stop(app: AppHandle) -> Result<WebAccess, String> {
    blocking(move || {
        let on = lock(&app.state::<WebAccessState>().on).take();
        if let Some(on) = on {
            on.end();
        }
        tell_mark(&app);
        log::info!("web access off");
        state_of(&app)
    })
    .await
}

/// The app closes: the route on the tailnet ends with it.
pub fn end(app: &AppHandle) {
    if let Some(on) = lock(&app.state::<WebAccessState>().on).take() {
        on.end();
    }
}

/// A link that pairs the browser it is opened in, by `way`: once, within `CODE_LIFE`.
#[tauri::command]
pub async fn web_access_link(app: AppHandle, way: Way) -> Result<PairingLink, String> {
    blocking(move || {
        let entrance = on_of(&app)
            .and_then(|on| on.entrance(way))
            .ok_or("web-access-failed: this way is not open")?;
        let url = entrance.link();
        Ok(PairingLink {
            seconds: CODE_LIFE.as_secs(),
            qr: qr_of(&url)?,
            url,
        })
    })
    .await
}

fn qr_of(text: &str) -> Result<Qr, String> {
    let code = qrcodegen::QrCode::encode_text(text, qrcodegen::QrCodeEcc::Medium)
        .map_err(|err| format!("web-access-failed: {err}"))?;
    let mut path = String::new();
    for y in 0..code.size() {
        let mut x = 0;
        while x < code.size() {
            let from = x;
            while x < code.size() && code.get_module(x, y) {
                x += 1;
            }
            if x > from {
                path.push_str(&format!("M{from} {y}h{}v1h-{}z", x - from, x - from));
            }
            x += 1;
        }
    }
    Ok(Qr {
        size: code.size(),
        path,
    })
}

#[tauri::command]
pub async fn web_access_forget(app: AppHandle, id: String) -> Result<WebAccess, String> {
    blocking(move || {
        let forgotten = match on_of(&app) {
            Some(on) => on.remote.forget(&id),
            None => Remote::forget_in(&devices_file(&app)?, &id),
        };
        forgotten.map_err(|err| format!("web-access-failed: {err}"))?;
        tell_mark(&app);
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

/// A word of the window's to `page`, a page of the whole app in a browser, or to every one of them (`src/host/wire.ts`,
/// `BridgeSay`). One that left is said nothing.
#[tauri::command]
pub fn app_bridge_say(
    state: State<'_, WebAccessState>,
    page: Option<u64>,
    body: Value,
) -> Result<(), String> {
    let on = lock(&state.on).clone();
    on.map_or(Ok(()), |on| on.remote.app.say(page, &body))
}

async fn blocking<T: Send + 'static>(
    run: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(run)
        .await
        .map_err(|err| format!("web-access-failed: {err}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_link_s_picture_is_its_dark_squares() {
        let qr = qr_of("http://192.168.1.20:4680/pair#ABCDE12345").unwrap();
        let code = qrcodegen::QrCode::encode_text(
            "http://192.168.1.20:4680/pair#ABCDE12345",
            qrcodegen::QrCodeEcc::Medium,
        )
        .unwrap();
        let dark: i32 = (0..code.size())
            .map(|y| (0..code.size()).filter(|x| code.get_module(*x, y)).count() as i32)
            .sum();
        let drawn: i32 = qr
            .path
            .split('h')
            .filter_map(|p| p.split_once('v')?.0.parse::<i32>().ok())
            .filter(|n| *n > 0)
            .sum();
        assert_eq!((qr.size, drawn), (code.size(), dark));
        assert!(
            qr.path.starts_with("M0 0h7v1h-7z"),
            "a corner's mark: {}",
            &qr.path[..20]
        );
    }

    /// The person's choice put back at the app's start, a start at sign-in included, on a network that is not theirs. The
    /// networks are stand-ins: nothing of this PC's is asked, and no port is opened.
    #[test]
    fn a_start_on_another_network_leaves_the_wifi_shut() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("web-access-network");
        let at = |network| Lan {
            ip: Ipv4Addr::new(192, 168, 1, 20),
            network,
        };
        let known = |name: &str| at(Network::Known(name.into()));
        let start = |now: Option<&Lan>, looks: usize| {
            let mut wifi = Wifi {
                wanted: true,
                ..Default::default()
            };
            let look = |_| wifi.stand(None, now, allowed(&file).as_deref());
            (0..looks).map(look).collect::<Vec<_>>()
        };
        assert_eq!(start(Some(&known("home")), 1), [Stand::OtherNetwork]);
        std::fs::write(&file, "home").unwrap();
        assert_eq!(start(Some(&known("home")), 1), [Stand::Open]);
        for (now, stands) in [
            (Some(known("cafe")), Stand::OtherNetwork),
            (Some(at(Network::Unread)), Stand::OtherNetwork),
            (Some(at(Network::Silent)), Stand::NoNetwork),
            (None, Stand::NoNetwork),
        ] {
            // However long it goes on looking.
            assert!(start(now.as_ref(), 300).iter().all(|one| *one == stands));
        }
        // Pressed where the network could not be known: none is allowed.
        std::fs::write(&file, "").unwrap();
        assert_eq!(start(Some(&known("home")), 1), [Stand::OtherNetwork]);
    }

    #[test]
    fn what_is_in_the_way_is_said_in_one_word() {
        let word = |p: Problem| serde_json::to_value(p).unwrap();
        assert_eq!(word(Problem::OtherNetwork), "otherNetwork");
        assert_eq!(word(Problem::Tailscale(Trouble::NoHttps)), "noHttps");
    }
}
