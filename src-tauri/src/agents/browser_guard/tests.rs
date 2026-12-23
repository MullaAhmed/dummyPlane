use std::sync::{PoisonError, RwLock, RwLockReadGuard, RwLockWriteGuard};

use super::*;

/// The engine's port and the hook server's, as the cases have them.
const PORTS: [u16; 2] = [50111, 50222];

/// The app's word, the same in every case: they share it.
/// What the hooks keep from one call to the next is one for the whole app, and the start of an engine clears the calls still
/// out: here it would be another test's, as they run side by side.
static KEPT: RwLock<()> = RwLock::new(());

/// For a test that leans on a call still out, or clears them: no other such test, and none that starts an engine, beside it.
pub(in crate::agents) fn alone() -> RwLockWriteGuard<'static, ()> {
    KEPT.write().unwrap_or_else(PoisonError::into_inner)
}

/// For a test that starts an engine: others that do may run beside it.
pub(in crate::agents) fn beside_engines() -> RwLockReadGuard<'static, ()> {
    KEPT.read().unwrap_or_else(PoisonError::into_inner)
}

fn switch_on() {
    engine_browser_projects(vec!["/work/proj".into()]);
}

/// One chat's calls, as the engine's hooks post them (the shapes captured on the real engine).
struct Calls {
    chat: Chat,
    count: usize,
}

impl Calls {
    fn new() -> Self {
        Self {
            chat: Chat::default(),
            count: 0,
        }
    }

    fn post(
        &mut self,
        event: &str,
        tool: &str,
        input: &Value,
        response: Value,
        call: usize,
    ) -> Option<Value> {
        let body = json!({
            "hook_event_name": event,
            "tool_name": format!("{SERVER}preview_{tool}"),
            "tool_input": input,
            "tool_response": response,
            "tool_use_id": format!("toolu_{call}"),
        });
        judge(&mut self.chat, &body, false, &PORTS)
    }

    /// The question before a call: nothing, or (decision, who may say yes, sentence).
    fn before(&mut self, tool: &str, input: Value) -> Option<(String, bool, String)> {
        self.count += 1;
        let count = self.count;
        said(self.post("PreToolUse", tool, &input, Value::Null, count))
    }

    /// The last call asked about ran and answered.
    fn after(&mut self, tool: &str, input: Value, response: Value) {
        let count = self.count;
        assert_eq!(
            self.post("PostToolUse", tool, &input, response, count),
            None
        );
    }

    /// Opens `url` in a new tab `tab`, the person saying yes, the page ending up at `lands`.
    fn open(&mut self, tab: &str, url: &str, lands: &str) {
        let input = json!({ "url": url, "reuseExistingTab": false });
        self.before("open", input.clone());
        self.after("open", input, status(tab, lands));
    }
}

fn said(answer: Option<Value>) -> Option<(String, bool, String)> {
    let said = &answer?["hookSpecificOutput"];
    let reason = said["permissionDecisionReason"].as_str().unwrap();
    // The sentence, then what the agent gives the tool.
    let sentence = reason.split("\n\n").next().unwrap();
    let (yours, sentence) = match sentence.strip_prefix(GUARD_MARKER) {
        Some(rest) => (true, rest),
        None => (false, sentence),
    };
    Some((
        said["permissionDecision"].as_str().unwrap().to_string(),
        yours,
        sentence.trim().to_string(),
    ))
}

fn asks(sentence: &str) -> Option<(String, bool, String)> {
    Some(("ask".into(), false, sentence.into()))
}

fn asks_you(sentence: &str) -> Option<(String, bool, String)> {
    Some(("ask".into(), true, sentence.into()))
}

/// A status reply, as the engine writes it: a JSON text.
fn status(tab: &str, url: &str) -> Value {
    json!(json!({ "tabId": tab, "url": url, "title": "t" }).to_string())
}

fn icon(url: &str) -> Value {
    json!(json!({ "toolIcon": { "_tag": "website", "pageUrl": url } }).to_string())
}

#[test]
fn what_the_agent_gives_the_tool_stands_under_the_reason() {
    let mut calls = Calls::new();
    let body = json!({
        "hook_event_name": "PreToolUse",
        "tool_name": format!("{SERVER}preview_evaluate"),
        "tool_input": { "expression": "document.cookie" },
    });
    let answer = judge(&mut calls.chat, &body, false, &[]).unwrap();
    let reason = answer["hookSpecificOutput"]["permissionDecisionReason"]
        .as_str()
        .unwrap();
    assert!(reason.starts_with(GUARD_MARKER), "{reason}");
    assert!(
        reason.ends_with("preview_evaluate {\n  \"expression\": \"document.cookie\"\n}"),
        "{reason}"
    );
}

#[test]
fn an_address_is_read_as_the_engine_completes_it() {
    for (address, site) in [
        ("localhost:5173", "localhost:5173"),
        ("localhost:5173/a?b#c", "localhost:5173"),
        ("127.0.0.1", "127.0.0.1:80"),
        ("app.localhost/x", "app.localhost:80"),
        ("[::1]:3000", "[::1]:3000"),
        ("Example.COM/a", "example.com:443"),
        ("http://Example.COM/a", "example.com:80"),
        ("HTTPS://example.com:8443", "example.com:8443"),
        ("https://localhost@evil.test/", "evil.test:443"),
        ("http:\\\\evil.test\\a", "evil.test:80"),
        (" http://example.com ", "example.com:80"),
    ] {
        assert_eq!(
            site_of(address, "open").ok().as_deref(),
            Some(site),
            "{address}"
        );
    }
    for address in [
        "file:///C:/Windows/win.ini",
        "javascript:alert(1)",
        "data:text/html,x",
        "chrome://settings",
        "view-source:http://a",
        "about:blank",
        "gopher://a",
    ] {
        assert!(
            matches!(site_of(address, "open"), Err(Verdict::Refuse(_))),
            "{address}"
        );
    }
    // The engine may read a control character another way: never agreed on, asked.
    for address in [
        "fi\tle:///etc/passwd",
        "ht\ttp://a.test",
        "\u{feff}localhost",
        "a\u{a0}.test",
    ] {
        assert!(
            matches!(
                site_of(address, "open"),
                Err(Verdict::Ask { yours: true, .. })
            ),
            "{address:?}"
        );
    }
    let mut calls = Calls::new();
    let refused = calls.before("navigate", json!({ "url": "file:///C:/x" }));
    assert_eq!(refused.unwrap().0, "deny");
}

#[test]
fn a_site_is_asked_about_once_and_allowed_only_once_its_open_ran() {
    let mut calls = Calls::new();
    let open = json!({ "url": "localhost:5173", "reuseExistingTab": false });
    let question = asks("An agent wants to open localhost:5173 in the browser.");
    assert_eq!(calls.before("open", open.clone()), question);
    // Refused by the person: nothing was run, so it is asked again.
    assert_eq!(calls.before("open", open.clone()), question);
    calls.after("open", open.clone(), status("t1", "http://localhost:5173/"));
    assert_eq!(calls.before("open", open), None);
    let next = json!({ "tabId": "t1", "url": "http://localhost:5173/settings" });
    assert_eq!(calls.before("navigate", next.clone()), None);
    calls.after(
        "navigate",
        next,
        status("t1", "http://localhost:5173/settings"),
    );
    assert_eq!(calls.before("snapshot", json!({})), None);
    assert_eq!(calls.before("act", json!({ "action": "hover" })), None);
    // Another port is another site, and another chat knows nothing of this one.
    assert_eq!(
        calls.before("navigate", json!({ "url": "localhost:5174" })),
        asks("An agent wants to open localhost:5174 in the browser.")
    );
    assert!(
        Calls::new()
            .before("open", json!({ "url": "localhost:5173" }))
            .is_some()
    );
}

#[test]
fn a_redirect_is_asked_about_at_the_next_call() {
    let mut calls = Calls::new();
    calls.open("t1", "http://a.test/", "http://b.test/login");
    let question = asks("An agent wants to read or act on b.test:80 in the browser.");
    assert_eq!(calls.before("snapshot", json!({ "tabId": "t1" })), question);
    calls.after(
        "snapshot",
        json!({ "tabId": "t1", "includeImage": true }),
        json!([
            { "type": "image", "source": {} },
            { "type": "text", "text": "{\"url\":\"http://b.test/login\"}" },
        ]),
    );
    // Asked once: the yes holds.
    assert_eq!(calls.before("snapshot", json!({ "tabId": "t1" })), None);
}

#[test]
fn a_click_to_another_site_is_asked_about_at_the_next_call() {
    let mut calls = Calls::new();
    calls.open("t1", "http://a.test/", "http://a.test/");
    let click = json!({ "tabId": "t1", "action": "click", "locator": "aria-ref=1" });
    assert_eq!(calls.before("act", click.clone()), None);
    calls.after("act", click.clone(), icon("http://c.test/"));
    assert_eq!(
        calls.before("snapshot", json!({})),
        asks("An agent wants to read or act on c.test:80 in the browser.")
    );
    // An answer that does not say where the tab went: not known.
    calls.open("t2", "http://a.test/", "http://a.test/");
    let click = json!({ "tabId": "t2", "action": "click" });
    assert_eq!(calls.before("act", click.clone()), None);
    calls.after("act", click, json!("{}"));
    let unknown =
        asks_you("An agent wants to use a browser tab whose site dummyPlane does not know.");
    assert_eq!(calls.before("snapshot", json!({ "tabId": "t2" })), unknown);
    assert_eq!(
        calls.before("wait_for", json!({ "tabId": "never-seen" })),
        unknown
    );
    assert_eq!(Calls::new().before("snapshot", json!({})), unknown);
}

#[test]
fn a_navigation_that_failed_leaves_its_tab_unknown() {
    let mut calls = Calls::new();
    calls.open("t1", "http://a.test/", "http://a.test/");
    let next = json!({ "tabId": "t1", "url": "http://a.test/slow" });
    assert_eq!(calls.before("navigate", next.clone()), None);
    let count = calls.count;
    calls.post("PostToolUseFailure", "navigate", &next, Value::Null, count);
    assert!(calls.before("snapshot", json!({ "tabId": "t1" })).is_some());
    // The status says where it is, from the engine itself.
    assert_eq!(calls.before("status", json!({})), None);
    calls.after("status", json!({}), status("t1", "http://a.test/slow"));
    assert_eq!(calls.before("snapshot", json!({ "tabId": "t1" })), None);
}

#[test]
fn a_file_a_profile_and_a_script_are_asked_about_every_time() {
    let mut calls = Calls::new();
    calls.open("t1", "http://a.test/", "http://a.test/");
    let upload =
        json!({ "tabId": "t1", "action": "upload", "paths": ["C:/work/secret.txt", "D:/a\nb"] });
    let file = asks_you(
        "An agent wants to send the files C:/work/secret.txt, D:/a\u{fffd}b to a.test:80 in the browser.",
    );
    let script = asks_you("An agent wants to run a script on a.test:80 in the browser.");
    let evaluate = json!({ "tabId": "t1", "expression": "1" });
    for _ in 0..2 {
        assert_eq!(calls.before("act", upload.clone()), file);
        calls.after("act", upload.clone(), icon("http://a.test/"));
        assert_eq!(calls.before("evaluate", evaluate.clone()), script);
        calls.after("evaluate", evaluate.clone(), icon("http://a.test/"));
    }
    let profile =
        json!({ "url": "http://a.test/", "profileId": "default", "reuseExistingTab": false });
    let signed_in =
        asks_you("An agent wants to open a.test:80 in the browser profile \"default\".");
    assert_eq!(calls.before("open", profile.clone()), signed_in);
    calls.after("open", profile.clone(), status("t2", "http://a.test/"));
    assert_eq!(calls.before("open", profile), signed_in);
    // An empty list of files sends nothing.
    let cancel = json!({ "tabId": "t1", "action": "upload", "paths": [] });
    assert_eq!(calls.before("act", cancel), None);
}

#[test]
fn what_a_profile_allows_and_what_the_agents_own_context_allows_are_apart() {
    let mut calls = Calls::new();
    calls.open("t1", "http://a.test/", "http://a.test/");
    let profile =
        json!({ "url": "http://b.test/", "profileId": "default", "reuseExistingTab": false });
    calls.before("open", profile.clone());
    calls.after("open", profile, status("t2", "http://b.test/"));
    // In the profile's tab, b is allowed and a is not; a new tab of the agent's own is the other way round.
    assert_eq!(calls.before("snapshot", json!({ "tabId": "t2" })), None);
    assert_eq!(
        calls.before(
            "navigate",
            json!({ "tabId": "t2", "url": "http://a.test/" })
        ),
        asks_you("An agent wants to open a.test:80 in the browser profile \"default\".")
    );
    assert_eq!(
        calls.before(
            "open",
            json!({ "url": "http://b.test/", "reuseExistingTab": false })
        ),
        asks("An agent wants to open b.test:80 in the browser.")
    );
}

#[test]
fn a_tab_the_person_opened_is_one_nothing_told_of() {
    let mut calls = Calls::new();
    calls.open("t1", "http://a.test/", "http://a.test/");
    assert_eq!(calls.before("status", json!({})), None);
    calls.after(
        "status",
        json!({}),
        json!(
            json!({ "tabId": "t1", "url": "http://a.test/", "tabs": [
            { "tabId": "t1", "url": "http://a.test/", "owner": "agent" },
            { "tabId": "mine", "url": "http://a.test/private", "owner": "human" },
        ] })
            .to_string()
        ),
    );
    assert_eq!(
        calls.before("snapshot", json!({ "tabId": "mine" })),
        asks_you(
            "An agent wants to read or act on a.test:80 in a browser tab dummyPlane did not see opened."
        )
    );
}

#[test]
fn only_the_tab_an_open_made_is_the_agents_own() {
    let mut calls = Calls::new();
    calls.open("t1", "http://a.test/", "http://a.test/");
    // The agent took a tab of the person's by acting on it: listed as the agent's, with no profile named.
    let listed = json!(
        json!({ "tabId": "t1", "url": "http://a.test/", "tabs": [
        { "tabId": "t1", "url": "http://a.test/", "owner": "agent" },
        { "tabId": "theirs", "url": "http://a.test/private", "owner": "agent" },
        { "tabId": "popup", "url": "http://a.test/", "owner": "agent", "openerTabId": "t1" },
    ] })
        .to_string()
    );
    calls.before("status", json!({}));
    calls.after("status", json!({}), listed);
    assert!(
        calls
            .before("snapshot", json!({ "tabId": "theirs" }))
            .unwrap()
            .1
    );
    // A popup shares its opener's context.
    assert_eq!(calls.before("snapshot", json!({ "tabId": "popup" })), None);
}

#[test]
fn a_tab_once_seen_never_passes_for_a_new_one() {
    let mut calls = Calls::new();
    calls.open("t1", "http://a.test/", "http://a.test/");
    let taken = json!({ "tabId": "theirs", "action": "hover" });
    calls.before("act", taken.clone());
    calls.after("act", taken, icon("http://a.test/private"));
    // An answer too long to be read drops where the tabs are, and no more.
    let body = json!({ "hook_event_name": "PostToolUse", "tool_name": format!("{SERVER}preview_snapshot") });
    judge(&mut calls.chat, &body, true, &[]);
    // So does the cap, for those the engine still lists.
    for n in 0..MOST_TABS {
        let tab = Tab {
            opened: false,
            profile: OWN.to_string(),
            site: None,
        };
        calls.chat.tabs.insert(format!("gone{n}"), tab);
    }
    let again = json!({ "url": "http://a.test/" });
    calls.before("open", again.clone());
    let reply = json!(
        json!({ "tabId": "theirs", "url": "http://a.test/", "tabs": [
        { "tabId": "theirs", "url": "http://a.test/", "owner": "agent" },
    ] })
        .to_string()
    );
    calls.after("open", again, reply);
    assert_eq!(calls.chat.tabs.len(), 1);
    assert_eq!(calls.chat.tabs["theirs"].profile, UNKNOWN);
}

#[test]
fn the_current_tab_follows_the_engines() {
    let mut calls = Calls::new();
    calls.open("t1", "http://a.test/", "http://a.test/");
    calls.open("t2", "http://b.test/", "http://b.test/");
    // A call that names a tab makes it current, though its answer cannot be read.
    let shot = json!({ "tabId": "t1" });
    assert_eq!(calls.before("snapshot", shot.clone()), None);
    calls.after("snapshot", shot, json!("result too large"));
    assert_eq!(calls.chat.current.as_deref(), Some("t1"));
    // A tab closed is no longer current, and nothing stands in for it.
    let body = json!({
        "hook_event_name": "PostToolUse",
        "tool_name": format!("{SERVER}{CLOSE}"),
        "tool_input": { "tabId": "t1" },
    });
    assert!(reads(&body));
    assert_eq!(judge(&mut calls.chat, &body, false, &[]), None);
    assert!(calls.before("snapshot", json!({})).unwrap().1);
}

#[test]
fn a_port_of_this_machine_is_a_site_and_what_cannot_be_read_is_asked() {
    let mut calls = Calls::new();
    let port =
        json!({ "target": { "kind": "environment-port", "port": 5173, "path": "//evil.test" } });
    assert_eq!(
        calls.before("open", port),
        asks("An agent wants to open localhost:5173 in the browser.")
    );
    assert_eq!(calls.before("open", json!({})), None);
    assert_eq!(calls.before("resize", json!({ "tabId": "t" })), None);
    for (tool, input) in [
        ("teleport", json!({})),
        ("act", json!({ "action": "eat" })),
        ("act", json!({ "action": "upload" })),
        ("act", json!({ "action": "click", "paths": "C:/x" })),
        ("navigate", json!({})),
        (
            "open",
            json!({ "url": "a.test", "target": { "kind": "environment-port", "port": 1 } }),
        ),
        ("open", json!({ "profileId": 4 })),
        (
            "navigate",
            json!({ "target": { "kind": "environment-port", "port": 70000 } }),
        ),
        ("navigate", json!({ "url": "http://[" })),
        ("snapshot", json!("text")),
    ] {
        let asked = calls.before(tool, input.clone());
        assert!(matches!(asked, Some((_, true, _))), "{tool} {input}");
    }
}

#[test]
fn a_call_too_long_to_read_is_asked_and_the_hooks_answer_by_chat() {
    let _alone = alone();
    let long =
        json!({ "hook_event_name": "PreToolUse", "tool_name": format!("{SERVER}preview_act") });
    assert!(reads(&long));
    assert!(!reads(&json!({ "tool_name": "Bash" })));
    switch_on();
    let on = Some(Path::new("/work/proj"));
    assert!(said(hook(Some("cut"), on, &long, true)).unwrap().1);
    let open = |event: &str| {
        json!({
            "hook_event_name": event,
            "tool_name": format!("{SERVER}preview_open"),
            "tool_input": { "url": "a.test", "reuseExistingTab": false },
            "tool_use_id": "toolu_1",
            "tool_response": status("t1", "https://a.test/"),
        })
    };
    let id = Some("guard-by-chat");
    assert!(hook(id, on, &open("PreToolUse"), false).is_some());
    assert_eq!(hook(id, on, &open("PostToolUse"), false), None);
    assert_eq!(hook(id, on, &open("PreToolUse"), false), None);
    // The engine starts again: its tabs are gone, what was allowed stays.
    engine_started();
    assert_eq!(hook(id, on, &open("PreToolUse"), false), None);
    // A chat that says nothing of itself is asked every time.
    assert!(hook(None, on, &open("PreToolUse"), false).is_some());
    assert_eq!(hook(None, on, &open("PostToolUse"), false), None);
    assert!(hook(None, on, &open("PreToolUse"), false).is_some());
}

/// A PreToolUse of any tool of the engine's server, by its whole name.
fn pre(name: &str, input: Value) -> Value {
    json!({ "hook_event_name": "PreToolUse", "tool_name": format!("{SERVER}{name}"), "tool_input": input })
}

#[test]
fn everything_is_refused_until_the_app_says_the_project_has_the_browser_on() {
    switch_on();
    for name in [
        "preview_open",
        "preview_status",
        LIST,
        CLOSE,
        "t3_preview_later",
    ] {
        let body = pre(name, json!({ "url": "a.test" }));
        assert!(reads(&body), "{name}");
        for folder in [None, Some(Path::new("/work/off"))] {
            let (decision, _, why) = said(hook(Some("off"), folder, &body, false)).unwrap();
            assert_eq!((decision.as_str(), why.as_str()), ("deny", OFF), "{name}");
        }
    }
    // Refused though too long to be read, and never asked.
    let long = pre("preview_act", json!({}));
    assert_eq!(
        said(hook(Some("off"), None, &long, true)).unwrap().0,
        "deny"
    );
    let on = Some(Path::new("/work/proj/"));
    assert_eq!(
        hook(Some("off"), on, &pre("preview_status", json!({})), false),
        None
    );
    assert_eq!(hook(Some("off"), on, &pre(LIST, json!({})), false), None);
}

#[test]
fn a_port_the_app_takes_is_no_longer_a_site_that_was_allowed() {
    let _alone = alone();
    switch_on();
    let on = Some(Path::new("/work/proj"));
    let call = |event: &str| {
        let mut body = pre(
            "preview_open",
            json!({ "url": "localhost:50333", "reuseExistingTab": false }),
        );
        body["hook_event_name"] = json!(event);
        body["tool_use_id"] = json!("toolu_port");
        body["tool_response"] = status("t", "http://localhost:50333/");
        said(hook(Some("port-taken"), on, &body, false))
    };
    assert_eq!(call("PreToolUse").unwrap().0, "ask");
    call("PostToolUse");
    assert_eq!(call("PreToolUse"), None);
    own_servers(50333, "http://127.0.0.1:50444/chat-guard");
    assert_eq!(call("PreToolUse").unwrap().0, "deny");
}

#[test]
fn folders_are_compared_as_the_app_compares_them() {
    assert_eq!(
        folder_key(Path::new("D:\\Work\\x\\")),
        folder_key(Path::new("D:/Work/x"))
    );
    assert_eq!(
        folder_key(Path::new("D:/WORK")) == folder_key(Path::new("d:/work")),
        cfg!(windows)
    );
}

#[test]
fn a_chat_in_a_worktree_has_the_switch_of_its_main_checkout() {
    let dir = tempfile::tempdir().unwrap();
    let main = dir.path().join("main");
    let tree = dir.path().join("tree");
    let git_dir = main.join(".git").join("worktrees").join("tree");
    std::fs::create_dir_all(&git_dir).unwrap();
    std::fs::create_dir_all(&tree).unwrap();
    std::fs::write(git_dir.join("HEAD"), "ref: refs/heads/topic\n").unwrap();
    for pointer in [
        git_dir.to_string_lossy().into_owned(),
        "../main/.git/worktrees/tree".into(),
    ] {
        std::fs::write(tree.join(".git"), format!("gitdir: {pointer}\n")).unwrap();
        assert_eq!(
            main_checkout(&tree).map(|path| folder_key(&path)),
            Some(folder_key(&main))
        );
    }
    // On no branch it is a project of its own, and the main checkout has no pointer at all.
    std::fs::write(git_dir.join("HEAD"), "0123456789abcdef\n").unwrap();
    assert_eq!(main_checkout(&tree), None);
    assert_eq!(main_checkout(&main), None);
}

#[test]
fn the_apps_own_servers_are_no_site_by_any_name_or_road() {
    let mut calls = Calls::new();
    for url in [
        "localhost:50111",
        "http://127.0.0.1:50222/x",
        "http://127.9.9.9:50111",
        "http://[::1]:50111",
        "http://0.0.0.0:50222",
        "http://[::ffff:127.0.0.1]:50111",
        "http://app.localhost:50111",
        "http://a-name-for-this-pc.test:50111",
    ] {
        let (decision, _, why) = calls.before("open", json!({ "url": url })).unwrap();
        assert_eq!((decision.as_str(), why.as_str()), ("deny", OURS), "{url}");
    }
    let port = json!({ "target": { "kind": "environment-port", "port": 50111 } });
    assert_eq!(calls.before("navigate", port).unwrap().0, "deny");
    let signed_in = json!({ "url": "localhost:50111", "profileId": "default" });
    assert_eq!(calls.before("open", signed_in).unwrap().0, "deny");
    // A redirect lands there: nothing is read or done on it.
    calls.open("t1", "http://a.test/", "http://localhost:50111/");
    for tool in ["snapshot", "evaluate"] {
        let answer = calls.before(tool, json!({ "tabId": "t1" })).unwrap();
        assert_eq!(answer.0, "deny", "{tool}");
    }
}

#[test]
fn closing_a_tab_the_agent_did_not_open_is_the_persons_to_allow() {
    let mut calls = Calls::new();
    calls.open("t1", "http://a.test/", "http://a.test/");
    let signed_in =
        json!({ "url": "http://a.test/", "profileId": "default", "reuseExistingTab": false });
    calls.before("open", signed_in.clone());
    calls.after("open", signed_in, status("t2", "http://a.test/"));
    calls.before("status", json!({}));
    calls.after(
        "status",
        json!({}),
        json!(
            json!({ "tabId": "t1", "url": "http://a.test/", "tabs": [
            { "tabId": "popup", "url": "http://a.test/", "openerTabId": "t1" },
            { "tabId": "theirs", "url": "http://a.test/mail", "owner": "human" },
        ] })
            .to_string()
        ),
    );
    let mut close = |tab: &str| {
        let body = pre(CLOSE, json!({ "tabId": tab }));
        said(judge(&mut calls.chat, &body, false, &[]))
    };
    for own in ["t1", "t2", "popup"] {
        assert_eq!(close(own), None, "{own}");
    }
    assert_eq!(
        close("theirs"),
        asks_you("An agent wants to close a browser tab it did not open, on a.test:80.")
    );
    assert_eq!(
        close("never-seen"),
        asks_you("An agent wants to close a browser tab it did not open.")
    );
}

/// Full auto: the agent's own browser goes on, written down; a profile of the user's, a tab it cannot place and a call it
/// cannot read are refused, never asked; the browser off stays off.
#[test]
fn full_auto_lets_the_agents_own_browser_go_and_refuses_the_rest() {
    let _kept = beside_engines();
    switch_on();
    let folder = Path::new("/work/proj");
    let body = |tool: &str, input: Value, call: &str| {
        json!({
            "hook_event_name": "PreToolUse",
            "tool_name": format!("{SERVER}{tool}"),
            "tool_input": input,
            "tool_use_id": call,
        })
    };
    let site = body(
        "preview_open",
        json!({ "url": "https://example.com/a" }),
        "toolu_fa1",
    );
    match hook_full_auto(Some("fa-browser"), Some(folder), &site, false) {
        Judged::Passed(what) => assert!(what.contains("example.com"), "{what}"),
        other => panic!("{other:?}"),
    }
    // What it let through is no yes kept for later: off again, the site is asked about.
    assert!(hook(Some("fa-browser"), Some(folder), &site, false).is_some());
    let profile = body(
        "preview_open",
        json!({ "url": "https://example.com", "profileId": "Work" }),
        "toolu_fa2",
    );
    let refused = |judged: Judged| match judged {
        Judged::Decide(said) => {
            assert_eq!(said["hookSpecificOutput"]["permissionDecision"], "deny");
            said["hookSpecificOutput"]["permissionDecisionReason"]
                .as_str()
                .unwrap()
                .to_string()
        }
        other => panic!("{other:?}"),
    };
    let reason = refused(hook_full_auto(
        Some("fa-browser"),
        Some(folder),
        &profile,
        false,
    ));
    assert!(reason.contains("never a profile of the user's"), "{reason}");
    let odd = body("preview_act", json!({ "action": "teleport" }), "toolu_fa3");
    refused(hook_full_auto(
        Some("fa-browser"),
        Some(folder),
        &odd,
        false,
    ));
    // A project where the browser is off.
    let reason = refused(hook_full_auto(
        Some("fa-browser"),
        Some(Path::new("/work/elsewhere")),
        &site,
        false,
    ));
    assert!(reason.contains("browser is off"), "{reason}");
}
