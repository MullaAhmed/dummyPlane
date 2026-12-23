//! The built-in browser's tools (`browser_*` of the dummyplane server), as the guard judges them.
use super::*;
use crate::browser::{TabState, mirror_tab};

/// The project the other cases switch on too: the switch is one set for the whole app.
const PROJECT: &str = "/work/proj";

fn on() -> Option<&'static Path> {
    engine_browser_projects(vec![PROJECT.into()]);
    Some(Path::new(PROJECT))
}

fn body(event: &str, tool: &str, input: Value, call: &str) -> Value {
    json!({ "hook_event_name": event, "tool_name": format!("mcp__dummyplane__{tool}"), "tool_input": input, "tool_use_id": call })
}

/// The decision and the sentence of an answer; `None` lets the call run.
fn said(answer: Option<Value>) -> Option<(String, String)> {
    let said = &answer?["hookSpecificOutput"];
    let reason = said["permissionDecisionReason"].as_str().unwrap();
    let sentence = reason.split("\n\n").next().unwrap();
    let sentence = sentence
        .strip_prefix(GUARD_MARKER)
        .unwrap_or(sentence)
        .trim();
    Some((
        said["permissionDecision"].as_str().unwrap().into(),
        sentence.into(),
    ))
}

fn tab(id: &str, thread: &str, url: &str, by_agent: bool) {
    mirror_tab(
        id,
        Some(TabState {
            thread_id: thread.into(),
            url: url.into(),
            opened_by_agent: by_agent,
        }),
    );
}

#[test]
fn the_tools_are_heard_and_refused_while_the_project_has_the_browser_off() {
    let open = body(
        "PreToolUse",
        "browser_open",
        json!({ "url": "https://a.test/" }),
        "c0",
    );
    assert!(reads(&open));
    assert_eq!(tool_of(&open), "open");
    let (decision, why) = said(hook(
        Some("n-off"),
        Some(Path::new("/work/n-off")),
        &open,
        false,
    ))
    .unwrap();
    assert_eq!((decision.as_str(), why.as_str()), ("deny", OFF));
}

#[test]
fn a_site_is_asked_once_for_each_chat_then_its_pages_are_read_and_acted_on() {
    let _alone = super::tests::alone();
    let folder = on();
    let chat = Some("n-chat-1");
    let open = |call: &str| {
        body(
            "PreToolUse",
            "browser_open",
            json!({ "url": "https://a.test/x" }),
            call,
        )
    };
    let (decision, sentence) = said(hook(chat, folder, &open("c1"), false)).unwrap();
    assert_eq!(decision, "ask");
    assert_eq!(
        sentence,
        "An agent wants to open a.test:443 in the browser."
    );
    // The call ran: the site is allowed for this chat.
    hook(
        chat,
        folder,
        &body(
            "PostToolUse",
            "browser_open",
            json!({ "url": "https://a.test/x" }),
            "c1",
        ),
        false,
    );
    assert_eq!(hook(chat, folder, &open("c2"), false), None);
    tab("n-t1", "n-chat-1", "https://a.test/page", true);
    for tool in [
        "browser_act",
        "browser_snapshot",
        "browser_screenshot",
        "browser_wait_for",
        "browser_dialog",
    ] {
        let call = body(
            "PreToolUse",
            tool,
            json!({ "tabId": "n-t1", "action": "click" }),
            "c3",
        );
        assert_eq!(hook(chat, folder, &call, false), None, "{tool}");
    }
    // Another site: asked again.
    tab("n-t1", "n-chat-1", "https://b.test/", true);
    let act = body(
        "PreToolUse",
        "browser_act",
        json!({ "tabId": "n-t1", "action": "click" }),
        "c4",
    );
    assert_eq!(
        said(hook(chat, folder, &act, false)),
        Some((
            "ask".into(),
            "An agent wants to read or act on b.test:443 in the browser.".into()
        ))
    );
    // Another chat is asked for itself.
    assert_eq!(
        said(hook(Some("n-chat-2"), folder, &open("c5"), false))
            .unwrap()
            .0,
        "ask"
    );
    mirror_tab("n-t1", None);
}

#[test]
fn a_script_is_asked_every_time_and_only_the_person_answers() {
    let _alone = super::tests::alone();
    let folder = on();
    let chat = Some("n-chat-3");
    tab("n-t3", "n-chat-3", "https://a.test/", true);
    let eval = body(
        "PreToolUse",
        "browser_evaluate",
        json!({ "tabId": "n-t3", "expression": "1" }),
        "e1",
    );
    for _ in 0..2 {
        let answer = hook(chat, folder, &eval, false).unwrap();
        let reason = answer["hookSpecificOutput"]["permissionDecisionReason"]
            .as_str()
            .unwrap();
        assert!(reason.starts_with(GUARD_MARKER), "{reason}");
        assert_eq!(answer["hookSpecificOutput"]["permissionDecision"], "ask");
        hook(
            chat,
            folder,
            &body(
                "PostToolUse",
                "browser_evaluate",
                json!({ "tabId": "n-t3" }),
                "e1",
            ),
            false,
        );
    }
    mirror_tab("n-t3", None);
}

#[test]
fn a_tab_of_another_chat_or_of_the_person_is_not_the_agents() {
    let folder = on();
    tab("n-t4", "n-chat-4", "https://a.test/", false);
    let act = body(
        "PreToolUse",
        "browser_act",
        json!({ "tabId": "n-t4", "action": "click" }),
        "x1",
    );
    assert_eq!(
        said(hook(Some("n-chat-5"), folder, &act, false)),
        Some(("deny".into(), NOT_ITS_TAB.into()))
    );
    // A chat that does not say which it is reaches no tab.
    assert_eq!(said(hook(None, folder, &act, false)).unwrap().0, "deny");
    // The person's tab: the agent may not close it.
    let close = body(
        "PreToolUse",
        "browser_close",
        json!({ "tabId": "n-t4" }),
        "x2",
    );
    assert_eq!(
        said(hook(Some("n-chat-4"), folder, &close, false)),
        Some(("deny".into(), NOT_ITS_OWN.into()))
    );
    tab("n-t4", "n-chat-4", "https://a.test/", true);
    assert_eq!(hook(Some("n-chat-4"), folder, &close, false), None);
    mirror_tab("n-t4", None);
}

#[test]
fn the_apps_own_servers_and_non_web_addresses_are_refused() {
    let mut chat = Chat::default();
    let open = |url: &str| body("PreToolUse", "browser_open", json!({ "url": url }), "o1");
    let ours = judge_native(
        &mut chat,
        Some("n-chat-6"),
        &open("http://127.0.0.1:50111/"),
        false,
        &[50111],
    );
    assert_eq!(said(ours), Some(("deny".into(), OURS.into())));
    let file = judge_native(
        &mut chat,
        Some("n-chat-6"),
        &open("file:///C:/x"),
        false,
        &[],
    );
    assert_eq!(said(file), Some(("deny".into(), WEB_ONLY.into())));
    // A blank tab runs.
    let blank = judge_native(
        &mut chat,
        Some("n-chat-6"),
        &body("PreToolUse", "browser_open", json!({}), "o2"),
        false,
        &[],
    );
    assert_eq!(blank, None);
}

#[test]
fn the_engines_own_browser_tools_are_denied_while_the_built_in_one_is_on() {
    let on = super::super::engine_tools::denied_with(true);
    assert!(on.contains(&"mcp__t3-code__preview_*".to_string()));
    assert!(on.contains(&"mcp__t3-code__t3_preview_*".to_string()));
    let off = super::super::engine_tools::denied_with(false);
    assert!(!off.iter().any(|tool| tool.ends_with("preview_*")));
}

#[test]
fn full_auto_lets_a_site_and_a_script_on_the_chats_own_tab_go_on_and_refuses_another_chats() {
    use super::full_auto::Judged;
    let folder = on();
    tab("fa-own", "t-fa", "https://example.com/a", true);
    tab("fa-other", "t-other", "https://example.com/b", true);
    let pre = |tool: &str, input: Value, call: &str| body("PreToolUse", tool, input, call);
    let passed = |judged: Judged| match judged {
        Judged::Passed(what) => what,
        other => panic!("{other:?}"),
    };
    let site = pre("browser_open", json!({ "url": "https://example.org/" }), "fa-n1");
    assert!(passed(hook_full_auto(Some("t-fa"), folder, &site, false)).contains("example.org"));
    let script = pre("browser_evaluate", json!({ "tabId": "fa-own", "expression": "1" }), "fa-n2");
    assert!(passed(hook_full_auto(Some("t-fa"), folder, &script, false)).contains("its own browser"));
    // What it let through is no yes kept for later: off again, the site is asked about.
    assert_eq!(said(hook(Some("t-fa"), folder, &site, false)).unwrap().0, "ask");
    let other = pre("browser_act", json!({ "tabId": "fa-other", "action": "click", "ref": "e1" }), "fa-n3");
    match hook_full_auto(Some("t-fa"), folder, &other, false) {
        Judged::Decide(said) => assert_eq!(said["hookSpecificOutput"]["permissionDecision"], "deny"),
        judged => panic!("{judged:?}"),
    }
    mirror_tab("fa-own", None);
    mirror_tab("fa-other", None);
}
