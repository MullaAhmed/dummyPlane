//! What other agents tell a chat at work: their lines and reports wait here, by chat node, and its kit's `PostToolUse`
//! hook hands them to Claude after its next tool call, as context it is given (`chat_guard_of`). Nothing waits inside
//! Claude meanwhile: the engine's own steer is read even after a Stop (tried on t3 0.1.16, D:/temp probe-steer), and a
//! queued message waits behind a turn that can last an hour. What is still here when the chat rests the interface takes
//! back and sends as a message (`take`).

use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};

use serde::{Deserialize, Serialize};

use crate::sync::lock;

/// One chat holds no more than this many letters: the oldest goes first.
const KEPT: usize = 50;
/// A letter's words, cut past this length: a hook's answer stays small.
const MAX_TEXT: usize = 20_000;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Letter {
    /// The interface's own id, given back when the letter is handed over or taken back.
    pub id: String,
    pub text: String,
}

static LETTERS: LazyLock<Mutex<HashMap<String, Vec<Letter>>>> = LazyLock::new(Mutex::default);

/// Keeps `letter` for chat `node_id` until its next tool call, or until it is taken back.
pub fn post(node_id: &str, mut letter: Letter) {
    if let Some((cut, _)) = letter.text.char_indices().nth(MAX_TEXT) {
        letter.text.truncate(cut);
    }
    let mut letters = lock(&LETTERS);
    let box_ = letters.entry(node_id.to_string()).or_default();
    box_.retain(|one| one.id != letter.id);
    box_.push(letter);
    if box_.len() > KEPT {
        box_.remove(0);
    }
}

/// Every letter of chat `node_id`, oldest first, taken out at once: a letter is handed over once, by the hook or by the
/// interface, never by both.
pub fn take(node_id: &str) -> Vec<Letter> {
    lock(&LETTERS).remove(node_id).unwrap_or_default()
}

/// The words a hook hands Claude for `letters`: none when there are none.
pub fn context_of(letters: &[Letter]) -> Option<String> {
    if letters.is_empty() {
        return None;
    }
    let lines: Vec<&str> = letters.iter().map(|letter| letter.text.as_str()).collect();
    Some(format!(
        "While you worked, dummyPlane got these for you from other agents (not from the user). Read them now; your work was not stopped:\n{}",
        lines.join("\n")
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn letter(id: &str, text: &str) -> Letter {
        Letter {
            id: id.into(),
            text: text.into(),
        }
    }

    #[test]
    fn a_letter_is_handed_once_in_order_and_kept_apart_by_chat() {
        post("mailbox-a", letter("1", "first"));
        post("mailbox-a", letter("2", "second"));
        post("mailbox-b", letter("3", "other"));
        // The same letter posted again replaces itself.
        post("mailbox-a", letter("1", "first"));
        let taken = take("mailbox-a");
        assert_eq!(
            taken.iter().map(|one| one.id.as_str()).collect::<Vec<_>>(),
            ["2", "1"]
        );
        assert!(take("mailbox-a").is_empty());
        assert_eq!(take("mailbox-b"), [letter("3", "other")]);
    }

    #[test]
    fn the_context_says_who_it_is_from_and_none_for_no_letter() {
        assert_eq!(context_of(&[]), None);
        let said = context_of(&[letter("1", "[dummyPlane] Message from Robin: hi")]).unwrap();
        assert!(said.contains("not from the user"));
        assert!(said.ends_with("[dummyPlane] Message from Robin: hi"));
    }

    #[test]
    fn a_full_box_lets_the_oldest_go() {
        for n in 0..=KEPT {
            post("mailbox-full", letter(&n.to_string(), "x"));
        }
        let taken = take("mailbox-full");
        assert_eq!(taken.len(), KEPT);
        assert_eq!(taken[0].id, "1");
    }
}
