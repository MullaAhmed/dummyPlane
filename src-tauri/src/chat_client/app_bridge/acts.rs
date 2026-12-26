//! What a browser may ask the app's window to do (`src/follower/actWire.ts` has the page's side, `src/leader/acts` the
//! window's, which does each with the code its own buttons use). Read here into a closed list with typed fields: an act
//! that is not in it, or that says more than its own fields, never reaches the window. The window judges the rest, by how
//! things stand when it does it.

use std::collections::BTreeMap;

use serde::de::{Deserializer, Error as _};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use super::super::remote::Right;
use super::CallError;

/// The ids asked about at once at most: more than a page has under way.
const IDS_MOST: usize = 100;
/// A request's id is long: the engine makes it of its turn's, of its run's, each written into the next (317 bytes for a
/// chat's second turn).
const NAME_LONGEST: usize = 4096;

/// The id of a node, a thread or a request: the window looks it up, and does nothing with one it does not find.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(transparent)]
pub struct Name(String);

impl<'de> Deserialize<'de> for Name {
    fn deserialize<D: Deserializer<'de>>(from: D) -> Result<Self, D::Error> {
        let text = String::deserialize(from)?;
        if text.is_empty() || text.len() > NAME_LONGEST || text.chars().any(char::is_control) {
            return Err(D::Error::custom("not an id"));
        }
        Ok(Self(text))
    }
}

/// An act's own id, a UUID as a page makes it (`crypto.randomUUID`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(transparent)]
pub struct ActId(String);

impl ActId {
    pub fn of(text: &str) -> Option<Self> {
        let read = uuid::Uuid::parse_str(text).ok()?;
        (read.hyphenated().to_string() == text).then(|| Self(text.to_string()))
    }
}

impl<'de> Deserialize<'de> for ActId {
    fn deserialize<D: Deserializer<'de>>(from: D) -> Result<Self, D::Error> {
        Self::of(&String::deserialize(from)?).ok_or_else(|| D::Error::custom("not an act's id"))
    }
}

/// The CLIs a browser may start: agents, never a shell nor a command.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Cli {
    Claude,
    Codex,
    Gemini,
    Qwen,
    Cursor,
    Grok,
    Opencode,
    Aider,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Decision {
    Accept,
    AcceptForSession,
    Decline,
}

/// The answer to one question: a choice or the person's words, or several choices.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Reply {
    One(String),
    Many(Vec<String>),
}

/// The settings a browser may set: how things look and what tells the person something. Whatever widens what an agent or a
/// browser may do is not among them, nor what names a program, an account or a folder: a new key is refused until it is
/// named here.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Key {
    #[serde(rename = "ui.theme")]
    Theme,
    #[serde(rename = "ui.copyOnSelect")]
    CopyOnSelect,
    #[serde(rename = "canvas.autoArrange")]
    AutoArrange,
    #[serde(rename = "canvas.arrangeLayout")]
    ArrangeLayout,
    #[serde(rename = "notifications.follow")]
    Follow,
    #[serde(rename = "notifications.finish")]
    Finish,
    #[serde(rename = "notifications.cornerWidget")]
    CornerWidget,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Choice {
    On(bool),
    Named(String),
}

impl Key {
    /// Whether `choice` is one of its own.
    fn takes(self, choice: &Choice) -> bool {
        let names: &[&str] = match self {
            Key::Theme => &["calm", "expressive"],
            Key::ArrangeLayout => &[
                "grid",
                "row",
                "column",
                "columns-2",
                "columns-3",
                "columns-4",
                "tree",
            ],
            _ => return matches!(choice, Choice::On(_)),
        };
        matches!(choice, Choice::Named(name) if names.contains(&name.as_str()))
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(
    tag = "act",
    content = "args",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum Act {
    /// What became of the acts a page had no answer to.
    Became {
        ids: Vec<ActId>,
    },
    Message {
        node_id: Name,
        text: String,
    },
    Approve {
        node_id: Name,
        thread_id: Name,
        request_id: Name,
        decision: Decision,
    },
    Reply {
        node_id: Name,
        thread_id: Name,
        request_id: Name,
        /// None: the agent goes on without.
        answers: Option<BTreeMap<Name, Reply>>,
    },
    Stop {
        node_id: Name,
    },
    Pause {
        node_id: Name,
    },
    Resume {
        node_id: Name,
    },
    Restart {
        node_id: Name,
    },
    Close {
        node_id: Name,
        /// Its sub-agents that close with it.
        also: Vec<Name>,
        /// The person was told that one of them works.
        working: bool,
    },
    /// Says where and which, never how: a mode, a folder or a flag is one field too many.
    Launch {
        canvas_id: Name,
        agent: Cli,
    },
    GoAhead {
        node_id: Name,
        /// The mark of the plan the person read.
        plan: Name,
    },
    Land {
        node_id: Name,
        /// When the question was asked, which names it.
        at: u64,
        yes: bool,
    },
    Setting {
        key: Key,
        value: Choice,
        /// What the person saw it at: someone may have set it since.
        was: Choice,
    },
}

/// The act `act` with `args`, when it is one and this browser may.
pub fn judge(act: &str, args: Value, may: &dyn Fn(Right) -> bool) -> Result<Act, CallError> {
    if !may(Right::App) {
        return Err(CallError::door("right", "This browser may not do this."));
    }
    let read: Act =
        serde_json::from_value(json!({ "act": act, "args": args })).map_err(|err| CallError {
            kind: "arguments",
            message: err.to_string(),
        })?;
    match &read {
        Act::Became { ids } if ids.len() > IDS_MOST => Err(CallError::door(
            "arguments",
            "Too many acts are asked about.",
        )),
        Act::Setting { key, value, was } if !key.takes(value) || !key.takes(was) => Err(
            CallError::door("arguments", "This setting has no such value."),
        ),
        _ => Ok(read),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const ID: &str = "0b9a5c1e-3f61-4c0e-9d51-6b7a0e2f4c11";

    /// Each act with the fields its page gives it.
    fn samples() -> Vec<(&'static str, Value)> {
        let asked = json!({ "nodeId": "n", "threadId": "t", "requestId": "r" });
        let with = |key: &str, value: Value| {
            let mut args = asked.clone();
            args[key] = value;
            args
        };
        vec![
            ("became", json!({ "ids": [ID] })),
            ("message", json!({ "nodeId": "n", "text": "Go on" })),
            ("approve", with("decision", json!("acceptForSession"))),
            (
                "reply",
                with("answers", json!({ "a": "One", "b": ["x", "y"] })),
            ),
            ("reply", with("answers", Value::Null)),
            ("stop", json!({ "nodeId": "n" })),
            ("pause", json!({ "nodeId": "n" })),
            ("resume", json!({ "nodeId": "n" })),
            ("restart", json!({ "nodeId": "n" })),
            (
                "close",
                json!({ "nodeId": "n", "also": ["k"], "working": false }),
            ),
            ("launch", json!({ "canvasId": "c", "agent": "claude" })),
            ("goAhead", json!({ "nodeId": "n", "plan": "12-a-b" })),
            (
                "land",
                json!({ "nodeId": "n", "at": 1_766_700_000_000_u64, "yes": true }),
            ),
            (
                "setting",
                json!({ "key": "ui.theme", "value": "calm", "was": "expressive" }),
            ),
            (
                "setting",
                json!({ "key": "notifications.finish", "value": false, "was": true }),
            ),
        ]
    }

    #[test]
    fn an_act_goes_to_the_window_as_the_page_said_it() {
        for (act, args) in samples() {
            let read = judge(act, args.clone(), &|right| right == Right::App).unwrap();
            assert_eq!(
                serde_json::to_value(&read).unwrap(),
                json!({ "act": act, "args": args })
            );
        }
    }

    #[test]
    fn no_act_is_asked_for_by_a_browser_of_chats_alone() {
        for (act, args) in samples() {
            let refused = judge(act, args, &|right| right != Right::App).unwrap_err();
            assert_eq!(refused.kind, "right", "{act}");
        }
    }

    #[test]
    fn an_act_says_nothing_but_its_own_fields() {
        for (act, args) in samples() {
            let mut more = args.clone();
            more["bypass"] = json!(true);
            assert_eq!(judge(act, more, &|_| true).unwrap_err().kind, "arguments");
            for key in args.as_object().unwrap().keys() {
                let mut less = args.clone();
                less.as_object_mut().unwrap().remove(key);
                // What may be left out says so in its own word (`answers`).
                if key != "answers" {
                    assert!(judge(act, less, &|_| true).is_err(), "{act} without {key}");
                }
            }
        }
        let ask = |act: &str, args: Value| judge(act, args, &|_| true).unwrap_err().kind;
        for act in [
            "",
            "Message",
            "fullAuto",
            "approveSetup",
            "removeWorktree",
            "pair",
        ] {
            assert_eq!(ask(act, json!({})), "arguments", "{act}");
        }
        assert_eq!(
            ask("message", json!({ "nodeId": "n\n", "text": "x" })),
            "arguments"
        );
        assert_eq!(
            ask("message", json!({ "nodeId": "", "text": "x" })),
            "arguments"
        );
        // Nothing but an agent, and never in a mode of the browser's.
        for agent in ["shell", "custom", "ollama", "Claude", "claude --x"] {
            let args = json!({ "canvasId": "c", "agent": agent });
            assert_eq!(ask("launch", args), "arguments", "{agent}");
        }
        for more in ["mode", "permission", "command", "cwd", "fullAuto"] {
            let args = json!({ "canvasId": "c", "agent": "claude", more: "auto" });
            assert_eq!(ask("launch", args), "arguments", "{more}");
        }
        // A setting by the short list, to a value of its own.
        for key in [
            "agents.codexGuard",
            "agents.subagentTerminals",
            "agents.maxSpawned",
            "agents.modelRouter",
            "agent.default",
            "webAccess.on",
            "updates.auto",
            "memory.instructions",
            "worktrees.cleanup",
            "agentPresets.p1",
            "ui.Theme",
            // What tells the person at the PC that an agent waits for them.
            "notifications.native",
        ] {
            let args = json!({ "key": key, "value": true, "was": false });
            assert_eq!(ask("setting", args), "arguments", "{key}");
        }
        for (key, value) in [
            ("ui.theme", json!("glass")),
            ("ui.theme", json!(true)),
            ("canvas.autoArrange", json!("true")),
            ("canvas.arrangeLayout", json!("columns-9")),
            ("notifications.finish", json!(null)),
        ] {
            let args = json!({ "key": key, "value": value, "was": value });
            assert_eq!(ask("setting", args), "arguments", "{key} {value}");
        }
        assert_eq!(ask("became", json!({ "ids": ["../x"] })), "arguments");
        assert_eq!(ask("became", json!({ "ids": vec![ID; 101] })), "arguments");
    }

    #[test]
    fn a_request_is_named_as_the_engine_names_it() {
        let id = format!(
            "runtime-request:provider:claudeAgent:provider-turn:provider-turn%3A{}:native-request:toolu_1:{ID}",
            "turn%253Arun-attempt%253Arun%25253Athread%25253A".repeat(20)
        );
        let args = |id: &str| json!({ "nodeId": "n", "threadId": "t", "requestId": id, "decision": "accept" });
        assert!(judge("approve", args(&id), &|_| true).is_ok());
        assert!(judge("approve", args(&"x".repeat(5000)), &|_| true).is_err());
    }

    #[test]
    fn an_act_s_id_is_a_uuid_and_nothing_else() {
        assert!(ActId::of(ID).is_some());
        for odd in [
            "",
            "1",
            &ID.to_uppercase(),
            &ID.replace('-', ""),
            &format!("{{{ID}}}"),
        ] {
            assert!(ActId::of(odd).is_none(), "{odd}");
        }
    }
}
