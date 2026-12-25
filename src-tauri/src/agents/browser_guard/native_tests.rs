//! The built-in browser's tools (`browser_*` of the dummyplane server), as the guard judges them.
use super::*;
use crate::browser::{TabState, mirror_tab};

/// The project the other cases switch on too: the switch is one set for the whole app.
const PROJECT: &str = "/work/proj";
/// The project profile of the tests' tabs.
const PROFILE: &str = "ptest";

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
    tab_in(id, thread, url, by_agent, false);
}

/// A tab in the project's agents' profile (`agents`), or in the person's.
fn tab_in(id: &str, thread: &str, url: &str, by_agent: bool, agents: bool) {
    mirror_tab(
        id,
        Some(TabState {
            thread_id: thread.into(),
            url: url.into(),
            opened_by_agent: by_agent,
            profile: if agents {
                AGENTS_PROFILE.into()
            } else {
                PROFILE.into()
            },
            agents,
        }),
    );
}

const AGENTS_PROFILE: &str = "ptest-agents";

fn refused(judged: super::full_auto::Judged) -> String {
    match judged {
        super::full_auto::Judged::Decide(said) => {
            assert_eq!(said["hookSpecificOutput"]["permissionDecision"], "deny");
            said["hookSpecificOutput"]["permissionDecisionReason"]
                .as_str()
                .unwrap()
                .to_string()
        }
        judged => panic!("not refused: {judged:?}"),
    }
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
        "An agent wants to open a.test:443 in the project's browser, which holds the person's sign-ins."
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
            "An agent wants to read or act on b.test:443 in the project's browser, which holds the person's sign-ins.".into()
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
    tab_in("fa-own", "t-fa", "https://example.com/a", true, true);
    tab_in("fa-other", "t-other", "https://example.com/b", true, true);
    let pre = |tool: &str, input: Value, call: &str| body("PreToolUse", tool, input, call);
    let passed = |judged: Judged| match judged {
        Judged::Passed(what) => what,
        other => panic!("{other:?}"),
    };
    let site = pre(
        "browser_open",
        json!({ "url": "https://example.org/" }),
        "fa-n1",
    );
    assert!(passed(hook_full_auto(Some("t-fa"), folder, &site, false)).contains("example.org"));
    let script = pre(
        "browser_evaluate",
        json!({ "tabId": "fa-own", "expression": "1" }),
        "fa-n2",
    );
    assert!(
        passed(hook_full_auto(Some("t-fa"), folder, &script, false)).contains("its own browser")
    );
    // What it let through is no yes kept for later: off again, the site is asked about.
    assert_eq!(
        said(hook(Some("t-fa"), folder, &site, false)).unwrap().0,
        "ask"
    );
    let other = pre(
        "browser_act",
        json!({ "tabId": "fa-other", "action": "click", "ref": "e1" }),
        "fa-n3",
    );
    match hook_full_auto(Some("t-fa"), folder, &other, false) {
        Judged::Decide(said) => {
            assert_eq!(said["hookSpecificOutput"]["permissionDecision"], "deny")
        }
        judged => panic!("{judged:?}"),
    }
    mirror_tab("fa-own", None);
    mirror_tab("fa-other", None);
}

/// A tab id is read exactly as written, by the guard as by the tool: a spaced, unknown or odd id is refused.
#[test]
fn a_tab_id_is_read_exactly_as_written_and_an_unknown_one_is_refused() {
    let folder = on();
    tab("ex-t", "ex-chat", "https://not-allowed.test/inbox", true);
    for tool in [
        "browser_snapshot",
        "browser_act",
        "browser_evaluate",
        "browser_screenshot",
        "browser_wait_for",
        "browser_dialog",
    ] {
        let plain = said(hook(
            Some("ex-chat"),
            folder,
            &body(
                "PreToolUse",
                tool,
                json!({ "tabId": "ex-t", "action": "click", "expression": "1" }),
                "ex1",
            ),
            false,
        ));
        assert_eq!(plain.map(|x| x.0).as_deref(), Some("ask"), "{tool}");
        for odd in [
            json!(" ex-t "),
            json!("ex-t\n"),
            json!("nope"),
            json!(7),
            json!(["ex-t"]),
        ] {
            let (decision, _) = said(hook(
                Some("ex-chat"),
                folder,
                &body(
                    "PreToolUse",
                    tool,
                    json!({ "tabId": odd, "action": "click", "expression": "1" }),
                    "ex2",
                ),
                false,
            ))
            .expect("refused");
            assert_eq!(decision, "deny", "{tool} {odd}");
        }
    }
    mirror_tab("ex-t", None);
}

/// A tab the person opened, or took over, is theirs: under Full auto nothing on it passes; without it, it asks, with
/// the guard's marker so that only the person answers.
#[test]
fn a_tab_the_person_opened_or_took_over_is_never_the_agents_own() {
    use super::full_auto::Judged;
    let folder = on();
    // `opened_by_agent` is false for a tab the person opened and for one the agent opened that the person took over.
    tab("p-tab", "p-chat", "https://mail.example/inbox", false);
    for (tool, input) in [
        (
            "browser_evaluate",
            json!({ "tabId": "p-tab", "expression": "document.cookie" }),
        ),
        (
            "browser_act",
            json!({ "tabId": "p-tab", "action": "click", "ref": "e1" }),
        ),
        ("browser_snapshot", json!({ "tabId": "p-tab" })),
    ] {
        let pre = body("PreToolUse", tool, input, "p1");
        match hook_full_auto(Some("p-chat"), folder, &pre, false) {
            Judged::Decide(said) => assert_eq!(
                said["hookSpecificOutput"]["permissionDecision"], "deny",
                "{tool}"
            ),
            judged => panic!("{tool}: {judged:?}"),
        }
        let answer = hook(Some("p-chat"), folder, &pre, false).expect("asked");
        let reason = answer["hookSpecificOutput"]["permissionDecisionReason"]
            .as_str()
            .unwrap();
        assert_eq!(
            answer["hookSpecificOutput"]["permissionDecision"], "ask",
            "{tool}"
        );
        assert!(reason.starts_with(GUARD_MARKER), "{tool}: {reason}");
        assert!(reason.contains("the person uses"), "{tool}: {reason}");
    }
    mirror_tab("p-tab", None);
}

/// Every site question of the built-in browser carries the guard's marker (the Decider never answers it), and names the
/// project's signed-in browser.
#[test]
fn a_site_question_of_the_built_in_browser_is_the_persons_alone() {
    let folder = on();
    let answer = hook(
        Some("m-chat"),
        folder,
        &body(
            "PreToolUse",
            "browser_open",
            json!({ "url": "https://example.net/" }),
            "m1",
        ),
        false,
    )
    .expect("asked");
    let reason = answer["hookSpecificOutput"]["permissionDecisionReason"]
        .as_str()
        .unwrap();
    assert!(reason.starts_with(GUARD_MARKER), "{reason}");
    assert!(reason.contains("the person's sign-ins"), "{reason}");
}

/// The engine's own browser tools are refused in the hook while dummyPlane's is on, even in an engine started before.
#[test]
fn the_engines_browser_tools_are_refused_while_the_built_in_one_is_on() {
    let engine = json!({ "hook_event_name": "PreToolUse", "tool_name": "mcp__t3-code__preview_open", "tool_input": { "url": "https://example.com" }, "tool_use_id": "l1" });
    let native = body(
        "PreToolUse",
        "browser_open",
        json!({ "url": "https://example.com" }),
        "l2",
    );
    assert!(refuses_engine(&engine, true));
    assert!(!refuses_engine(&engine, false));
    assert!(!refuses_engine(&native, true));
    let (decision, reason) = said(answer(
        &Verdict::Refuse(ENGINE_BROWSER_OFF),
        "preview_open",
        &engine["tool_input"],
    ))
    .unwrap();
    assert_eq!(decision, "deny");
    assert!(reason.contains("browser_open"), "{reason}");
}

/// Each call has its own ticket: a second call on the same tab never moves the first's origin.
#[test]
fn a_second_call_on_a_tab_never_moves_the_first_calls_ticket() {
    let folder = on();
    tab("r6-t", "r6-chat", "https://a.test/", true);
    let eval = body(
        "PreToolUse",
        "browser_evaluate",
        json!({ "tabId": "r6-t", "expression": "1" }),
        "r6e",
    );
    assert_eq!(
        said(hook(Some("r6-chat"), folder, &eval, false)).unwrap().0,
        "ask"
    );
    // While that question waits, the page moves itself to another site, and a snapshot there is heard.
    tab("r6-t", "r6-chat", "https://mail.example/inbox", true);
    let snap = body(
        "PreToolUse",
        "browser_snapshot",
        json!({ "tabId": "r6-t" }),
        "r6s",
    );
    let _ = hook(Some("r6-chat"), folder, &snap, false);
    // The evaluate's ticket is still a.test's: it runs nowhere else.
    let (_, origin) =
        crate::browser::spend_ticket("r6-t", "browser_evaluate", Some("r6e")).unwrap();
    assert_eq!(origin, "https://a.test");
    let (_, origin) =
        crate::browser::spend_ticket("r6-t", "browser_snapshot", Some("r6s")).unwrap();
    assert_eq!(origin, "https://mail.example");
    mirror_tab("r6-t", None);
}

/// Under Full auto agents work only in the project's agents' profile: every call on a tab of the person's profile but
/// listing and closing is refused, whatever the site (allowed by the person or not), with the way on: a new tab.
#[test]
fn under_full_auto_a_tab_in_the_persons_profile_is_refused_whatever_the_site() {
    use super::full_auto::Judged;
    let folder = on();
    // Opened by the agent before Full auto was switched on: it stands in the person's profile.
    tab("r5-agent", "r5-chat", "https://mail.example/inbox", true);
    crate::browser::person_allows(PROFILE, "mail.example:443");
    for (tool, input) in [
        (
            "browser_evaluate",
            json!({ "tabId": "r5-agent", "expression": "fetch('/api/messages').then(r=>r.text())" }),
        ),
        ("browser_snapshot", json!({ "tabId": "r5-agent" })),
        (
            "browser_act",
            json!({ "tabId": "r5-agent", "action": "click", "ref": "e1" }),
        ),
        (
            "browser_act",
            json!({ "tabId": "r5-agent", "action": "click", "x": 10, "y": 10 }),
        ),
        ("browser_screenshot", json!({ "tabId": "r5-agent" })),
        (
            "browser_navigate",
            json!({ "tabId": "r5-agent", "url": "https://example.com/" }),
        ),
        (
            "browser_wait_for",
            json!({ "tabId": "r5-agent", "text": "x" }),
        ),
        (
            "browser_dialog",
            json!({ "tabId": "r5-agent", "accept": true }),
        ),
    ] {
        let reason = refused(hook_full_auto(
            Some("r5-chat"),
            folder,
            &body("PreToolUse", tool, input, "r5x"),
            false,
        ));
        assert!(reason.contains("browser_open"), "{tool}: {reason}");
    }
    // Listing is not about the page.
    let list = body("PreToolUse", "browser_tabs", json!({}), "r5l");
    assert!(matches!(
        hook_full_auto(Some("r5-chat"), folder, &list, false),
        Judged::Go | Judged::Passed(_)
    ));
    // L5-6: closing a tab of the person's, by its id, is refused too.
    let close = body(
        "PreToolUse",
        "browser_close",
        json!({ "tabId": "r5-agent" }),
        "r5k",
    );
    let reason = refused(hook_full_auto(Some("r5-chat"), folder, &close, false));
    assert!(reason.contains("browser_open"), "{reason}");
    // Full auto off again: the same call is asked about, as before.
    let read = body(
        "PreToolUse",
        "browser_snapshot",
        json!({ "tabId": "r5-agent" }),
        "r5s",
    );
    assert!(matches!(
        said(hook(Some("r5-chat"), folder, &read, false))
            .map(|x| x.0)
            .as_deref(),
        Some("ask") | None
    ));
    mirror_tab("r5-agent", None);
}

/// Under Full auto a new tab opens in the agents' profile (the host spends the hook's own ticket, once, by the call's id
/// and for that chat only), and every call on such a tab of the chat's goes on, whatever the site.
#[test]
fn under_full_auto_an_open_goes_to_the_agents_profile_and_its_tab_works_on_any_site() {
    use super::full_auto::Judged;
    let folder = on();
    let open = body(
        "PreToolUse",
        "browser_open",
        json!({ "url": "https://mail.example/inbox" }),
        "r5o",
    );
    assert!(matches!(
        hook_full_auto(Some("r5b-chat"), folder, &open, false),
        Judged::Passed(_) | Judged::Go
    ));
    // H-open: the hook's ticket says the agents' profile; another chat cannot spend it, and it is spent once.
    assert_eq!(
        crate::browser::spend_open("another-chat", Some("r5o"), None),
        Err(crate::browser::NO_TOKEN)
    );
    assert_eq!(
        crate::browser::spend_open("r5b-chat", Some("r5o"), None),
        Ok(true)
    );
    assert_eq!(
        crate::browser::spend_open("r5b-chat", Some("r5o"), None),
        Err(crate::browser::NO_TOKEN),
        "spent once"
    );
    assert_eq!(
        crate::browser::spend_open("r5b-chat", None, None),
        Err(crate::browser::NO_TOKEN)
    );
    // Outside Full auto the open's ticket says the person's profile (asked of the person first).
    let plain = body(
        "PreToolUse",
        "browser_open",
        json!({ "url": "https://example.net/" }),
        "r5p",
    );
    let _ = hook(Some("r5b-chat"), folder, &plain, false);
    assert_eq!(
        crate::browser::spend_open("r5b-chat", Some("r5p"), None),
        Ok(false)
    );
    // A refused open leaves no ticket.
    let refused_open = body(
        "PreToolUse",
        "browser_open",
        json!({ "url": "file:///C:/x" }),
        "r5r",
    );
    let _ = hook_full_auto(Some("r5b-chat"), folder, &refused_open, false);
    assert_eq!(
        crate::browser::spend_open("r5b-chat", Some("r5r"), None),
        Err(crate::browser::NO_TOKEN)
    );
    // The tab in the agents' profile: any site, any call, goes on.
    tab_in(
        "r5-mine",
        "r5b-chat",
        "https://mail.example/inbox",
        true,
        true,
    );
    for (tool, input) in [
        (
            "browser_evaluate",
            json!({ "tabId": "r5-mine", "expression": "1" }),
        ),
        ("browser_snapshot", json!({ "tabId": "r5-mine" })),
        (
            "browser_act",
            json!({ "tabId": "r5-mine", "action": "click", "ref": "e1" }),
        ),
    ] {
        let call = body("PreToolUse", tool, input, "r5m");
        assert!(
            matches!(
                hook_full_auto(Some("r5b-chat"), folder, &call, false),
                Judged::Passed(_) | Judged::Go
            ),
            "{tool}"
        );
    }
    // Another chat naming it, by id: refused.
    let theirs = body(
        "PreToolUse",
        "browser_snapshot",
        json!({ "tabId": "r5-mine" }),
        "r5t",
    );
    refused(hook_full_auto(Some("r5c-chat"), folder, &theirs, false));
    // A tab of another project (unknown here) named by id: refused.
    let unknown = body(
        "PreToolUse",
        "browser_snapshot",
        json!({ "tabId": "elsewhere-tab" }),
        "r5u",
    );
    refused(hook_full_auto(Some("r5b-chat"), folder, &unknown, false));
    mirror_tab("r5-mine", None);
}

/// A call with no id of its own is refused, under Full auto and outside it: its act could not be tied to it.
#[test]
fn a_native_call_with_no_call_id_is_refused() {
    let folder = on();
    tab_in("nc-t", "nc-chat", "https://example.com/", true, true);
    for call in [json!(null), json!("")] {
        let mut pre = body(
            "PreToolUse",
            "browser_snapshot",
            json!({ "tabId": "nc-t" }),
            "x",
        );
        pre["tool_use_id"] = call;
        let reason = refused(hook_full_auto(Some("nc-chat"), folder, &pre, false));
        assert!(reason.contains("call id"), "{reason}");
        assert_eq!(
            said(hook(Some("nc-chat"), folder, &pre, false)).unwrap().0,
            "deny"
        );
    }
    mirror_tab("nc-t", None);
}

/// A frame of another site is read or acted on only when the person allowed that site, for the chat or the project.
#[test]
fn a_frame_of_another_site_needs_its_own_site_allowed() {
    let folder = on();
    tab("f-tab", "f-chat", "https://public.example/framer", true);
    assert!(!frame_allowed(
        "f-chat",
        PROFILE,
        "http://mail.test:47811/inbox"
    ));
    assert!(!frame_allowed("f-chat", PROFILE, "about:blank"));
    // The person says yes to mail.test in this chat.
    let open = body(
        "PreToolUse",
        "browser_open",
        json!({ "url": "http://mail.test:47811/" }),
        "f1",
    );
    assert_eq!(
        said(hook(Some("f-chat"), folder, &open, false)).unwrap().0,
        "ask"
    );
    let _ = hook(
        Some("f-chat"),
        folder,
        &body(
            "PostToolUse",
            "browser_open",
            json!({ "url": "http://mail.test:47811/" }),
            "f1",
        ),
        false,
    );
    assert!(frame_allowed(
        "f-chat",
        PROFILE,
        "http://mail.test:47811/inbox"
    ));
    // Kept for the project too.
    assert!(crate::browser::allowed_by_person(
        PROFILE,
        "mail.test:47811"
    ));
    mirror_tab("f-tab", None);
}
