use super::*;

const ID: &str = "0b9a5c1e-3f61-4c0e-9d51-6b7a0e2f4c11";

fn drawing() -> Value {
    json!({
        "id": "d", "x": 1.5, "y": -2.0, "width": 30.0, "height": 40.0, "frame": null, "type": "arrow", "angle": 0.0,
        "strokeColor": "#1e1e1e", "backgroundColor": "transparent", "fillStyle": "cross-hatch", "strokeWidth": 2.0,
        "strokeStyle": "dashed", "roughness": 1.0, "opacity": 100.0, "roundness": 2, "seed": 2_000_000_000_u32,
        "groupIds": ["g"], "bound": [{ "id": "t", "type": "text" }], "points": [[0.0, 0.0], [3.5, 4.0]],
        "start": { "elementId": "n", "focus": -0.25, "gap": 4.0, "fixed": [0.5, 1.0] }, "end": null, "startHead": null, "endHead": "triangle_outline", "elbow": true, "text": "a b", "original": "a b",
    })
}

fn words() -> Value {
    json!({ "title": "One", "notes": "", "priority": "high", "due": "2026-12-26" })
}

/// Each edit with the fields its page gives it.
fn samples() -> Vec<(&'static str, Value)> {
    let on = |more: Value| {
        let mut args = json!({ "canvasId": "c", "run": ID, "seq": 7 });
        for (key, value) in more.as_object().unwrap() {
            args[key] = value.clone();
        }
        args
    };
    let spot =
        json!({ "id": "n", "x": 0.5, "y": -10.0, "width": 300.0, "height": 200.0, "frame": "f" });
    vec![
        ("place", on(json!({ "spots": [spot] }))),
        ("draw", on(json!({ "drawings": [drawing()] }))),
        (
            "points",
            json!({ "drawing": "d", "piece": 0, "points": [[1.0, 2.0]], "pressures": [0.5] }),
        ),
        ("erase", on(json!({ "ids": ["d"] }))),
        ("group", on(json!({ "ids": ["a", "b"] }))),
        ("ungroup", on(json!({ "groupId": "f" }))),
        (
            "nameGroup",
            on(json!({ "groupId": "f", "name": "Zeus", "was": "Hera" })),
        ),
        ("note", json!({ "hostId": "n", "text": "Call them" })),
        (
            "noteText",
            json!({ "nodeId": "n", "text": "b", "was": "a" }),
        ),
        ("noteGone", json!({ "nodeId": "n", "was": "a" })),
        (
            "cardAdd",
            json!({ "nodeId": "n", "cardId": ID, "columnId": "todo", "words": words() }),
        ),
        (
            "cardEdit",
            json!({ "nodeId": "n", "cardId": "k", "set": { "due": null }, "was": { "due": "2026-12-26" } }),
        ),
        (
            "cardMove",
            json!({ "nodeId": "n", "cardId": "k", "columnId": "done", "before": null }),
        ),
        (
            "cardGone",
            json!({ "nodeId": "n", "cardId": "k", "was": { "title": "a", "notes": "" } }),
        ),
        ("cardIssue", json!({ "nodeId": "n", "cardId": "k" })),
        (
            "columnAdd",
            json!({ "nodeId": "n", "columnId": ID, "title": "Later" }),
        ),
        (
            "columnName",
            json!({ "nodeId": "n", "columnId": "k", "title": "b", "was": "a" }),
        ),
        (
            "columnMove",
            json!({ "nodeId": "n", "columnId": "k", "before": "done" }),
        ),
        (
            "columnGone",
            json!({ "nodeId": "n", "columnId": "k", "cardIds": ["a"] }),
        ),
        ("undo", json!({ "edit": ID })),
    ]
}

fn refused(edit: &str, args: Value) -> &'static str {
    judge(edit, args, &|_| true).unwrap_err().kind
}

#[test]
fn an_edit_goes_to_the_window_as_the_page_said_it() {
    for (edit, args) in samples() {
        let read = judge(edit, args.clone(), &|right| right == Right::App).unwrap();
        assert_eq!(
            serde_json::to_value(&read).unwrap(),
            json!({ "edit": edit, "args": args })
        );
    }
}

#[test]
fn nothing_is_changed_by_a_browser_of_chats_alone() {
    for (edit, args) in samples() {
        let error = judge(edit, args, &|right| right != Right::App).unwrap_err();
        assert_eq!(error.kind, "right", "{edit}");
    }
}

#[test]
fn an_edit_says_all_its_fields_and_nothing_more() {
    for (edit, args) in samples() {
        let mut more = args.clone();
        more["customData"] = json!({});
        assert_eq!(refused(edit, more), "arguments", "{edit}");
        for key in args.as_object().unwrap().keys() {
            let mut less = args.clone();
            less.as_object_mut().unwrap().remove(key);
            assert_eq!(refused(edit, less), "arguments", "{edit} without {key}");
        }
    }
}

#[test]
fn a_drawing_is_nothing_but_a_drawing() {
    let with = |key: &str, value: Value| {
        let mut one = drawing();
        one[key] = value;
        json!({ "canvasId": "c", "run": ID, "seq": 7, "drawings": [one] })
    };
    for (key, value) in [
        ("type", json!("embeddable")),
        ("type", json!("frame")),
        ("type", json!("image")),
        ("link", json!("https://example.com")),
        ("customData", json!({ "dummyplane": {} })),
        ("isDeleted", json!(true)),
        ("locked", json!(true)),
        ("fileId", json!("f")),
        ("strokeColor", json!("url(#a)")),
        ("strokeColor", json!("red;x:y")),
        ("width", json!(-1.0)),
        ("x", json!(1e300)),
        ("x", json!("1")),
        ("points", json!([[0.0, 0.0, 0.0]])),
        ("pieces", json!(51)),
        ("endHead", json!("url")),
    ] {
        assert_eq!(
            refused("draw", with(key, value.clone())),
            "arguments",
            "{key} {value}"
        );
    }
    assert!(judge("draw", with("pieces", json!(50)), &|_| true).is_ok());
}

/// The same limits as in `editWire.ts`.
#[test]
fn a_drawing_is_of_a_size_that_any_screen_draws() {
    let with = |key: &str, value: Value| {
        let mut one = drawing();
        one[key] = value;
        json!({ "canvasId": "c", "run": ID, "seq": 7, "drawings": [one] })
    };
    for (key, most, over) in [
        ("width", json!(100_000.0), json!(100_001.0)),
        ("height", json!(100_000.0), json!(10_000_000.0)),
        ("strokeWidth", json!(0.5), json!(0.01)),
        (
            "points",
            json!([[0.0, 0.0], [-100_000.0, 1.0]]),
            json!([[0.0, 0.0], [0.0, -100_001.0]]),
        ),
    ] {
        assert!(judge("draw", with(key, most), &|_| true).is_ok(), "{key}");
        let error = judge("draw", with(key, over), &|_| true).unwrap_err();
        assert_eq!(error.kind, "arguments", "{key}");
        assert!(error.message.contains("too large"), "{key}: {error:?}");
    }
    let points =
        |far: f64| json!({ "drawing": "d", "piece": 0, "points": [[far, 0.0]], "pressures": [] });
    assert!(judge("points", points(100_000.0), &|_| true).is_ok());
    assert_eq!(refused("points", points(100_001.0)), "arguments");
    // One saved larger is still moved.
    let spot = json!({ "id": "n", "x": 0.0, "y": 0.0, "width": 10_000_000.0, "height": 200.0, "frame": null });
    let args = json!({ "canvasId": "c", "run": ID, "seq": 7, "spots": [spot] });
    assert!(judge("place", args, &|_| true).is_ok());
}

#[test]
fn a_quick_note_has_an_end() {
    let of = |text: String| {
        [
            ("note", json!({ "hostId": "n", "text": text })),
            (
                "noteText",
                json!({ "nodeId": "n", "text": text, "was": "" }),
            ),
        ]
    };
    for (edit, args) in of("é".repeat(20_000)) {
        assert!(judge(edit, args, &|_| true).is_ok(), "{edit}");
    }
    for (edit, args) in of("é".repeat(20_001)) {
        let error = judge(edit, args, &|_| true).unwrap_err();
        assert!(error.message.contains("20,000"), "{edit}: {error:?}");
    }
}

#[test]
fn no_edit_closes_an_agent_names_a_repository_or_holds_too_much() {
    for edit in [
        "",
        "Place",
        "delete",
        "removeNode",
        "close",
        "scene",
        "saveScene",
        "image",
    ] {
        assert_eq!(refused(edit, json!({})), "arguments", "{edit}");
    }
    for more in ["repo", "number", "itemId", "folder"] {
        let args = json!({ "nodeId": "n", "cardId": "k", more: "example/project" });
        assert_eq!(refused("cardIssue", args), "arguments", "{more}");
    }
    let named = |count: usize| {
        let ids: Vec<String> = (0..count).map(|at| at.to_string()).collect();
        json!({ "canvasId": "c", "run": ID, "seq": 7, "ids": ids })
    };
    assert_eq!(refused("erase", named(0)), "arguments");
    assert_eq!(refused("erase", named(201)), "arguments");
    assert!(judge("erase", named(200), &|_| true).is_ok());
    let points = |count: usize, piece: u32| json!({ "drawing": "d", "piece": piece, "points": vec![[0.0, 0.0]; count], "pressures": [] });
    assert!(judge("points", points(1000, 49), &|_| true).is_ok());
    assert_eq!(refused("points", points(1001, 0)), "arguments");
    assert_eq!(refused("points", points(1, 50)), "arguments");
    // An id of the page's making is a UUID, so that it can be nothing else on the board.
    let args =
        json!({ "nodeId": "n", "cardId": "__proto__", "columnId": "todo", "words": words() });
    assert_eq!(refused("cardAdd", args), "arguments");
    for due in ["26-12-2026", "2026-12-26T00", "soon", ""] {
        let args =
            json!({ "nodeId": "n", "cardId": "k", "set": { "due": due }, "was": { "due": null } });
        assert_eq!(refused("cardEdit", args), "arguments", "{due}");
    }
}
