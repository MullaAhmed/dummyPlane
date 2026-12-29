//! The person points at something in a page and gives it to the chat (docs/design/native-browser.md, "Picking").
//!
//! Only the interface's own button starts it (`browser_native_pick`): no agent's tool and no page has a way here. The
//! browser itself draws the outline and its label, takes the click and says which element it was (CDP's inspect mode, as
//! its developer tools use it), so the page's scripts neither see the pick nor can send one. The element is then read in
//! a world apart from the page's (`pick.js`), all by the host's own calls: no agent's ticket is made or spent, and
//! nothing of it goes to the agents' side of CDP. The last look at the tab decides: an agent that began to work in it, a
//! sign-in that came up or another page gives no pick.

use std::time::Duration;

use base64::Engine as _;
use serde_json::{Value, json};
use std::result::Result; // not webview2_com's one-argument alias, which the glob below brings
use tauri::AppHandle;
use tauri::async_runtime::{Receiver, channel};
use webview2_com::{Microsoft::Web::WebView2::Win32::*, *};
use windows::core::{HSTRING, Interface, PWSTR};

use super::{
    cdp, host,
    picked::{self, Area, Component, Element, Frame, View},
};

const READ: &str = include_str!("pick.js");
const READ_COMPONENT: &str = include_str!("pick-component.js");
/// The most of a page's frames looked through for the one the element is in.
const MOST_FRAMES: usize = 64;
/// How long a page may take to answer one question: a script of its own that never ends holds nothing up.
const ANSWER: Duration = Duration::from_secs(8);

/// How often the frames of other sites are looked for while the person points: one that loads late takes the click too.
const LOOK: Duration = Duration::from_millis(400);
/// The most of them the outline goes into.
const MOST_SESSIONS: usize = 32;
/// Frames of other sites are pages of their own to the browser: attached, they get the outline as the page does.
const FOLLOW: &str = r#"{"autoAttach":true,"waitForDebuggerOnStart":false,"flatten":true}"#;

/// A frame of another site, by its CDP session; none is the page itself, with the frames of its own site.
type Session = Option<String>;

/// How the wait for the person's click ended.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Ended {
    /// The element they clicked, by the browser's own number for it in that session.
    Picked(i64, Session),
    Cancelled,
}

/// Hears the browser of the picks in a tab. One the person did not start counts for nothing (`host::end_pick`).
pub fn listen(tab: &str, webview: &ICoreWebView2) -> windows::core::Result<()> {
    for event in [
        "Overlay.inspectNodeRequested",
        "Overlay.inspectModeCanceled",
    ] {
        let id = tab.to_string();
        let mut token = Default::default();
        unsafe {
            webview
                .GetDevToolsProtocolEventReceiver(&HSTRING::from(event))?
                .add_DevToolsProtocolEventReceived(
                    &DevToolsProtocolEventReceivedEventHandler::create(Box::new(move |_, args| {
                        let Some(args) = args else { return Ok(()) };
                        let mut parameters = PWSTR::null();
                        args.ParameterObjectAsJson(&mut parameters)?;
                        let said: Value =
                            serde_json::from_str(&take_pwstr(parameters)).unwrap_or(Value::Null);
                        let session = args
                            .cast::<ICoreWebView2DevToolsProtocolEventReceivedEventArgs2>()
                            .ok()
                            .and_then(|args| {
                                let mut session = PWSTR::null();
                                args.SessionId(&mut session).ok()?;
                                Some(take_pwstr(session)).filter(|session| !session.is_empty())
                            });
                        let ended = said["backendNodeId"]
                            .as_i64()
                            .map_or(Ended::Cancelled, |node| Ended::Picked(node, session));
                        host::end_pick(&id, ended);
                        Ok(())
                    })),
                    &mut token,
                )?;
        }
    }
    Ok(())
}

async fn cdp(
    app: &AppHandle,
    tab: &str,
    session: &Session,
    method: &str,
    params: Value,
) -> Result<Value, String> {
    let (tab, session, method) = (tab.to_string(), session.clone(), method.to_string());
    let asked = host::on_ui(app, move |reply| {
        cdp::call(&tab, method, params.to_string(), session, reply)
    });
    tokio::time::timeout(ANSWER, asked)
        .await
        .map_err(|_| "the page did not answer".to_string())?
}

/// Waits for the person's pick in a tab: what they picked (`picked::told`), or `{ "cancelled": true }`. An error is the
/// word of `picked::refusal`, or why it could not be read.
pub async fn pick(app: &AppHandle, tab: String) -> Result<Value, String> {
    let (tell, heard) = channel(1);
    let id = tab.clone();
    let turn = host::on_ui_sync(app, move || host::begin_pick(&id, tell)).await?;
    let picked = picking(app, &tab, turn, heard).await;
    let id = tab.clone();
    // Whatever it came to: over, and the keyboard is the app's again, whose field the person writes in next.
    let _ = host::on_ui_sync(app, move || {
        host::finish_pick(&id, turn);
        Ok(())
    })
    .await;
    picked
}

/// The outline goes on in the page, or in a frame of another site.
async fn outline(app: &AppHandle, tab: &str, session: &Session) -> Result<(), String> {
    // An outline on the element and its name with its size beside it: no more of the developer tools' own.
    let ink = |a: f64| json!({ "r": 59, "g": 130, "b": 246, "a": a });
    let look = json!({ "showInfo": true, "showAccessibilityInfo": false, "contentColor": ink(0.18), "paddingColor": ink(0.18), "borderColor": ink(0.85) });
    let inspect = json!({ "mode": "searchForNode", "highlightConfig": look });
    cdp(app, tab, session, "DOM.enable", json!({})).await?;
    cdp(app, tab, session, "Overlay.enable", json!({})).await?;
    cdp(app, tab, session, "Overlay.setInspectMode", inspect).await?;
    Ok(())
}

fn follow() -> Value {
    serde_json::from_str(FOLLOW).unwrap_or_default()
}

async fn on_host<T: Send + 'static>(
    app: &AppHandle,
    tab: &str,
    look: impl FnOnce(&str) -> T + Send + 'static,
) -> Result<T, String> {
    let id = tab.to_string();
    host::on_ui_sync(app, move || Ok(look(&id))).await
}

async fn picking(
    app: &AppHandle,
    tab: &str,
    turn: u64,
    mut heard: Receiver<Ended>,
) -> Result<Value, String> {
    // The agents' tools may follow the tab's frames already: theirs stay as they are.
    let followed = on_host(app, tab, host::frames_followed).await?;
    let mut outlined: Vec<Session> = vec![None];
    let ended = match outline(app, tab, &None).await {
        Err(why) => Err(why),
        Ok(()) => {
            if !followed {
                let _ = cdp(app, tab, &None, "Target.setAutoAttach", follow()).await;
            }
            loop {
                for (session, _) in on_host(app, tab, host::attached_pages).await? {
                    let session = Some(session);
                    if outlined.len() > MOST_SESSIONS || outlined.contains(&session) {
                        continue;
                    }
                    // One that is gone meanwhile has nothing to click.
                    let _ = outline(app, tab, &session).await;
                    if !followed {
                        let _ = cdp(app, tab, &session, "Target.setAutoAttach", follow()).await;
                    }
                    outlined.push(session);
                }
                if let Ok(ended) = tokio::time::timeout(LOOK, heard.recv()).await {
                    break Ok(ended.unwrap_or(Ended::Cancelled));
                }
            }
        }
    };
    match ended {
        Ok(Ended::Picked(node, session)) => {
            // Before the picture: the outline is not in it.
            plain(app, tab, turn, &outlined).await;
            let picked = read(app, tab, turn, node, session).await;
            unfollow(app, tab, turn, followed).await;
            picked
        }
        ended => {
            // Not waited for: a page that asks something answers none of it until the person did.
            let (app, tab) = (app.clone(), tab.to_string());
            tauri::async_runtime::spawn(async move {
                plain(&app, &tab, turn, &outlined).await;
                unfollow(&app, &tab, turn, followed).await;
            });
            ended.map(|_| json!({ "cancelled": true }))
        }
    }
}

/// Whether the tab has no newer pick than `turn`: what is taken away would be that one's.
async fn is_last(app: &AppHandle, tab: &str, turn: u64) -> bool {
    on_host(app, tab, move |id| host::pick_is(id, turn)).await == Ok(true)
}

/// The outline goes off, everywhere it went.
async fn plain(app: &AppHandle, tab: &str, turn: u64, outlined: &[Session]) {
    for session in outlined {
        if !is_last(app, tab, turn).await {
            return;
        }
        let off = json!({ "mode": "none", "highlightConfig": {} });
        let _ = cdp(app, tab, session, "Overlay.setInspectMode", off).await;
        let _ = cdp(app, tab, session, "Overlay.disable", json!({})).await;
    }
}

/// The frames of other sites are let go. An agent's tool that began to follow them meanwhile is told of each anew.
async fn unfollow(app: &AppHandle, tab: &str, turn: u64, followed: bool) {
    if followed || !is_last(app, tab, turn).await {
        return;
    }
    let off = json!({ "autoAttach": false, "waitForDebuggerOnStart": false, "flatten": true });
    let _ = cdp(app, tab, &None, "Target.setAutoAttach", off).await;
    if on_host(app, tab, host::frames_followed).await == Ok(true) {
        let _ = cdp(app, tab, &None, "Target.setAutoAttach", follow()).await;
    }
}

/// A frame of the page: `first` of its session, the others of it lie within that one.
#[derive(Debug, PartialEq)]
struct PageFrame {
    session: Session,
    id: String,
    first: bool,
}

/// The frames a session's tree holds, the first one first.
fn frames_of(session: &Session, tree: &Value) -> Vec<PageFrame> {
    let mut frames = Vec::new();
    let mut left = vec![tree];
    while let Some(node) = left.pop() {
        let Some(id) = node["frame"]["id"].as_str() else {
            continue;
        };
        if frames.len() >= MOST_FRAMES {
            break;
        }
        frames.push(PageFrame {
            session: session.clone(),
            id: id.to_string(),
            first: frames.is_empty(),
        });
        left.extend(node["childFrames"].as_array().into_iter().flatten().rev());
    }
    frames
}

/// The page as this one pick sees it: each frame's world of its own, made when it is first needed.
struct Page<'a> {
    app: &'a AppHandle,
    tab: &'a str,
    world: String,
    frames: Vec<PageFrame>,
    worlds: Vec<Option<i64>>,
    /// The sessions of other sites' frames, each with the one it hangs from.
    over: Vec<(String, Session)>,
}

/// An element held in the world of frame `at`.
struct Held {
    at: usize,
    object: String,
}

impl Page<'_> {
    async fn world_of(&mut self, at: usize) -> Result<i64, String> {
        if let Some(world) = self.worlds[at] {
            return Ok(world);
        }
        let frame = &self.frames[at];
        let params = json!({ "frameId": frame.id, "worldName": self.world });
        let method = "Page.createIsolatedWorld";
        let made = cdp(self.app, self.tab, &frame.session, method, params).await?;
        let world = made["executionContextId"]
            .as_i64()
            .ok_or("a frame gave no world")?;
        self.worlds[at] = Some(world);
        Ok(world)
    }

    /// Element `node` of `session` in the world of its own frame: which frame that is, and the element there.
    async fn find(&mut self, node: i64, session: &Session) -> Result<Held, String> {
        for at in 0..self.frames.len() {
            if self.frames[at].session != *session {
                continue;
            }
            let Ok(world) = self.world_of(at).await else {
                continue;
            };
            let params = json!({ "backendNodeId": node, "executionContextId": world });
            let resolved = cdp(self.app, self.tab, session, "DOM.resolveNode", params).await;
            let Ok(object) = resolved.and_then(object_of) else {
                continue;
            };
            let held = Held { at, object };
            if self.ask(&held, "mine").await? == "true" {
                return Ok(held);
            }
        }
        Err("the element is gone".to_string())
    }

    /// The element that holds frame `at`, in the frame that has it. None: it is the page itself.
    async fn holder(&mut self, at: usize) -> Result<Option<Held>, String> {
        let PageFrame { session, id, first } = &self.frames[at];
        let (session, id) = match (first, session) {
            (false, _) => (session.clone(), id.clone()),
            (true, None) => return Ok(None),
            // The frame of another site is held by a page that has another session.
            (true, Some(own)) => (
                self.over
                    .iter()
                    .find(|(session, _)| session == own)
                    .and_then(|(_, over)| over.clone()),
                id.clone(),
            ),
        };
        let params = json!({ "frameId": id });
        let owner = cdp(self.app, self.tab, &session, "DOM.getFrameOwner", params).await?;
        let owner = owner["backendNodeId"].as_i64().ok_or("a frame is gone")?;
        self.find(owner, &session).await.map(Some)
    }

    async fn ask(&self, held: &Held, what: &str) -> Result<String, String> {
        let session = &self.frames[held.at].session;
        let arguments = json!([{ "value": what }]);
        run(self.app, self.tab, session, &held.object, READ, arguments)
            .await?
            .ok_or_else(|| format!("the page gave no {what}"))
    }
}

fn object_of(resolved: Value) -> Result<String, String> {
    resolved["object"]["objectId"]
        .as_str()
        .map(String::from)
        .ok_or_else(|| "the element is gone".to_string())
}

/// Runs one of our functions on an element; what it answers is text, or nothing.
async fn run(
    app: &AppHandle,
    tab: &str,
    session: &Session,
    object: &str,
    code: &str,
    arguments: Value,
) -> Result<Option<String>, String> {
    // The files open with their comment, and a function's text must start with the function.
    let function = &code[code.find("function (").unwrap_or(0)..];
    let answer = cdp(
        app,
        tab,
        session,
        "Runtime.callFunctionOn",
        json!({ "objectId": object, "functionDeclaration": function, "arguments": arguments, "returnByValue": true, "silent": true }),
    )
    .await?;
    if !answer["exceptionDetails"].is_null() {
        return Err("the element could not be read".to_string());
    }
    Ok(answer["result"]["value"]
        .as_str()
        .filter(|text| text.len() < 4 << 20)
        .map(String::from))
}

fn parsed<T: serde::de::DeserializeOwned>(text: &str) -> Result<T, String> {
    serde_json::from_str(text).map_err(|err| format!("the page's answer is not whole: {err}"))
}

async fn read(
    app: &AppHandle,
    tab: &str,
    turn: u64,
    node: i64,
    session: Session,
) -> Result<Value, String> {
    let over = on_host(app, tab, host::attached_pages).await?;
    // The element's own session, and those over it up to the page.
    let mut frames = Vec::new();
    let mut up = Some(session.clone());
    while let Some(session) = up.take() {
        let tree = cdp(app, tab, &session, "Page.getFrameTree", json!({})).await?;
        frames.extend(frames_of(&session, &tree["frameTree"]));
        if let Some(own) = &session
            && frames.len() < MOST_FRAMES * 4
        {
            let above = over.iter().find(|(session, _)| session == own);
            up = Some(above.and_then(|(_, above)| above.clone()));
        }
    }
    let mut page = Page {
        app,
        tab,
        world: format!("dummyplane-pick-{}", uuid::Uuid::new_v4().simple()),
        worlds: vec![None; frames.len()],
        frames,
        over,
    };
    let held = page.find(node, &session).await?;
    let element: Element = parsed(&page.ask(&held, "element").await?)?;

    // From its own frame up to the page: where each lies in the one that holds it, and the element there to ask through.
    let mut within = Vec::new();
    let mut at = held.at;
    let mut chain = vec![(held, None::<Frame>)];
    while let Some(holder) = page.holder(at).await? {
        at = holder.at;
        let said = page.ask(&holder, "frame").await?;
        let selector: Value = parsed(&said)?;
        within.insert(0, selector["selector"].as_str().unwrap_or("iframe").into());
        chain.push((holder, Some(parsed(&said)?)));
        if chain.len() > MOST_FRAMES {
            return Err("the page's frames have no end".to_string());
        }
    }
    let to_page = |from: usize, area: Area| {
        chain[from + 1..]
            .iter()
            .filter_map(|(_, frame)| *frame)
            .fold(area, |area, frame| frame.out(area))
    };
    let top = &chain[chain.len() - 1].0;

    let in_page = json!({ "backendNodeId": node });
    let component = match cdp(app, tab, &session, "DOM.resolveNode", in_page).await {
        Ok(resolved) => {
            let object = object_of(resolved)?;
            run(app, tab, &session, &object, READ_COMPONENT, json!([]))
                .await
                .ok()
                .flatten()
                .and_then(|said| parsed::<Component>(&said).ok())
                .unwrap_or_default()
        }
        Err(_) => Component::default(),
    };

    // The places to blank are read before the picture and after it: a page that moves between the two has both blanked.
    let mut secrets = Vec::new();
    let mut picture = None;
    let mut view: Option<View> = None;
    for after in [false, true] {
        if after {
            let shot = json!({ "format": "png", "optimizeForSpeed": true });
            picture = Some(cdp(app, tab, &None, "Page.captureScreenshot", shot).await?);
        } else {
            view = Some(parsed(&page.ask(top, "view").await?)?);
        }
        for (from, (held, _)) in chain.iter().enumerate() {
            let places: Option<Vec<Area>> = parsed(&page.ask(held, "secrets").await?)?;
            let places = places.ok_or("the page is too large to look through")?;
            secrets.extend(places.into_iter().map(|place| to_page(from, place)));
        }
    }
    let (picture, view) = (picture.unwrap_or_default(), view.ok_or("no view")?);
    let png = base64::engine::general_purpose::STANDARD
        .decode(picture["data"].as_str().unwrap_or_default())
        .map_err(|err| err.to_string())?;
    let shown = to_page(0, element.shown);
    let (png, width, height) =
        tauri::async_runtime::spawn_blocking(move || picked::cut(&png, &view, shown, &secrets))
            .await
            .map_err(|err| err.to_string())??;
    let png = base64::engine::general_purpose::STANDARD.encode(png);

    // Whatever happened in the tab meanwhile, an agent's first act included, is weighed before anything is given out.
    let id = tab.to_string();
    let (url, title) = host::on_ui_sync(app, move || host::pick_stands(&id, turn)).await?;
    picked::told(
        &url,
        &title,
        &within,
        &element,
        component,
        (&png, width, height),
    )
    .ok_or_else(|| "the element could not be read".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_sessions_frames_are_known_and_which_is_its_first() {
        let tree = json!({ "frame": { "id": "top" }, "childFrames": [
            { "frame": { "id": "a" }, "childFrames": [{ "frame": { "id": "b" } }] },
            { "frame": {} },
            { "frame": { "id": "c" } },
        ] });
        let frames = frames_of(&None, &tree);
        let named: Vec<_> = frames.iter().map(|f| (f.id.as_str(), f.first)).collect();
        assert_eq!(
            named,
            [("top", true), ("a", false), ("b", false), ("c", false)]
        );
        let many: Vec<_> = (0..200)
            .map(|n| json!({ "frame": { "id": n.to_string() } }))
            .collect();
        let many = json!({ "frame": { "id": "top" }, "childFrames": many });
        assert_eq!(frames_of(&None, &many).len(), MOST_FRAMES);
    }

    /// The element is read in a world of the pick's own; only React's notes are read in the page's, and count as its word.
    #[test]
    fn the_page_is_read_apart_from_its_scripts_and_by_no_agents_way() {
        let code = include_str!("pick.rs").replace("\r\n", "\n");
        let code = code.split("#[cfg(test)]").next().unwrap();
        assert_eq!(code.matches("\"DOM.resolveNode\"").count(), 2);
        assert_eq!(
            code.matches("\"backendNodeId\": node, \"executionContextId\": world")
                .count(),
            1
        );
        assert_eq!(
            code.matches("&object, READ_COMPONENT, json!([])").count(),
            1
        );
        for way in [
            "ticket",
            "emit",
            "browser_native_cdp",
            "subscribe",
            "person_allows",
        ] {
            assert!(
                !code
                    .lines()
                    .any(|line| !line.trim_start().starts_with("//") && line.contains(way)),
                "{way}"
            );
        }
        // Asked for by the interface alone: no agent's tool, and no page through its proxy or its bridge.
        let commands = include_str!("commands.rs");
        assert_eq!(commands.matches("super::pick::pick(").count(), 1);
    }
}
