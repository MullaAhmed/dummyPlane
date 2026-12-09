//! What a Gemini conversation has used, read from the session file Gemini keeps it in
//! (`<gemini home>/.gemini/tmp/<project>/chats/session-<time>-<id>.jsonl`, 0.73's `ChatRecordingService`) when a turn
//! ends. Each of its answers carries the tokens it took:
//!
//! `{"id":"…","type":"gemini","tokens":{"input":…,"output":…,"cached":…,"thoughts":…,"tool":…,"total":…},"model":"…"}`
//!
//! Gemini exposes no plan windows, so the figure is tokens alone. Read from its source, not seen: Gemini is not
//! installed on the build machine, and does not promise the format. What does not read as that is no usage, never an
//! error (AN-46).

use std::path::{Path, PathBuf};

use serde::Serialize;
use serde_json::Value;

/// A conversation grows to megabytes; past this it is not read at all rather than half.
const MAX_BYTES: u64 = 16 * 1024 * 1024;

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Tokens {
    pub input: u64,
    pub output: u64,
    pub cached: u64,
    pub thoughts: u64,
    pub tool: u64,
    pub total: u64,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GeminiUsage {
    /// What the whole conversation has used so far.
    pub tokens: Tokens,
    /// The model of its last answer.
    pub model: Option<String>,
}

fn count(value: &Value, key: &str) -> u64 {
    value[key].as_u64().unwrap_or(0)
}

/// The tokens of every answer in `text`, each message once (an answer is written again when it is patched: the last
/// copy counts). The file is JSON lines, or one JSON conversation with its `messages`.
pub fn usage_of(text: &str) -> Option<GeminiUsage> {
    let mut records: Vec<Value> = Vec::new();
    match serde_json::from_str::<Value>(text) {
        Ok(Value::Object(conversation))
            if conversation.get("messages").is_some_and(Value::is_array) =>
        {
            records.extend(
                conversation["messages"]
                    .as_array()
                    .cloned()
                    .unwrap_or_default(),
            );
        }
        _ => records.extend(
            text.lines()
                .filter_map(|line| serde_json::from_str::<Value>(line).ok()),
        ),
    }
    // By id, in the order each first appeared; a record with no id counts as its own.
    let mut order: Vec<String> = Vec::new();
    let mut last: std::collections::HashMap<String, Value> = std::collections::HashMap::new();
    for (at, record) in records.into_iter().enumerate() {
        if !record["tokens"].is_object() {
            continue;
        }
        let id = record["id"]
            .as_str()
            .map(String::from)
            .unwrap_or_else(|| format!("#{at}"));
        if !last.contains_key(&id) {
            order.push(id.clone());
        }
        last.insert(id, record);
    }
    let mut usage = GeminiUsage::default();
    let mut any = false;
    for id in &order {
        let record = &last[id];
        let tokens = &record["tokens"];
        usage.tokens.input += count(tokens, "input");
        usage.tokens.output += count(tokens, "output");
        usage.tokens.cached += count(tokens, "cached");
        usage.tokens.thoughts += count(tokens, "thoughts");
        usage.tokens.tool += count(tokens, "tool");
        usage.tokens.total += count(tokens, "total");
        if let Some(model) = record["model"].as_str() {
            usage.model = Some(model.to_string());
        }
        any = true;
    }
    any.then_some(usage)
}

/// The file `transcript` names, only if it is one of Gemini's own session files: under `<gemini>/tmp`, a `.json` or
/// `.jsonl`. The path comes in a hook's body, so it is checked, never followed anywhere else.
fn session_file(gemini: &Path, transcript: &str) -> Option<PathBuf> {
    let file = Path::new(transcript).canonicalize().ok()?;
    let root = gemini.join("tmp").canonicalize().ok()?;
    let ext = file.extension()?.to_str()?;
    (file.starts_with(root) && (ext == "json" || ext == "jsonl")).then_some(file)
}

/// What the conversation in `transcript` has used, none when it is no session file of Gemini's or says nothing readable.
pub fn read(gemini: &Path, transcript: &str) -> Option<GeminiUsage> {
    let file = session_file(gemini, transcript)?;
    if std::fs::metadata(&file).ok()?.len() > MAX_BYTES {
        return None;
    }
    usage_of(&std::fs::read_to_string(file).ok()?)
}

#[cfg(test)]
mod tests {
    use super::*;

    const JSONL: &str = concat!(
        r#"{"sessionId":"0b9c4b5e-6f1a-4c39-9d2e-8f6c2d1a7e10","projectHash":"abc","startTime":"2026-12-09T10:00:00Z"}"#,
        "\n",
        r#"{"id":"m1","type":"user","content":"hi"}"#,
        "\n",
        r#"{"id":"m2","type":"gemini","content":"hello","tokens":{"input":100,"output":20,"cached":10,"thoughts":5,"tool":0,"total":125},"model":"gemini-3-pro"}"#,
        "\n",
        r#"{"id":"m3","type":"gemini","content":"more","tokens":{"input":200,"output":40,"cached":0,"total":240},"model":"gemini-3-flash"}"#,
        "\n",
        // The same answer written again once patched: counted once, as it last stood.
        r#"{"id":"m3","type":"gemini","content":"more!","tokens":{"input":200,"output":50,"cached":0,"total":250},"model":"gemini-3-flash"}"#,
        "\n",
    );

    #[test]
    fn adds_what_each_answer_took_once_and_names_the_last_model() {
        let usage = usage_of(JSONL).unwrap();
        assert_eq!(
            usage.tokens,
            Tokens {
                input: 300,
                output: 70,
                cached: 10,
                thoughts: 5,
                tool: 0,
                total: 375
            }
        );
        assert_eq!(usage.model.as_deref(), Some("gemini-3-flash"));
    }

    #[test]
    fn reads_the_older_one_json_conversation_too() {
        let json = r#"{"sessionId":"x","messages":[{"id":"a","type":"gemini","tokens":{"input":1,"output":2,"cached":0,"total":3}}]}"#;
        assert_eq!(usage_of(json).unwrap().tokens.total, 3);
    }

    #[test]
    fn says_nothing_of_what_it_cannot_read() {
        assert_eq!(usage_of(""), None);
        assert_eq!(usage_of("not json\n{\"id\":\"u\",\"type\":\"user\"}"), None);
        assert_eq!(usage_of(r#"{"id":"a","tokens":"many"}"#), None);
    }

    #[test]
    fn reads_only_a_session_file_under_geminis_own_folder() {
        let home = tempfile::tempdir().unwrap();
        let chats = home.path().join("tmp/abc/chats");
        std::fs::create_dir_all(&chats).unwrap();
        let file = chats.join("session-2026-12-09T10-00-0b9c4b5e.jsonl");
        std::fs::write(&file, JSONL).unwrap();
        assert_eq!(
            read(home.path(), file.to_str().unwrap())
                .unwrap()
                .tokens
                .total,
            375
        );
        // A file of the same shape elsewhere, a path to nothing, and one that is no session file are not read.
        let outside = tempfile::tempdir().unwrap();
        let elsewhere = outside.path().join("session.jsonl");
        std::fs::write(&elsewhere, JSONL).unwrap();
        assert_eq!(read(home.path(), elsewhere.to_str().unwrap()), None);
        assert_eq!(read(home.path(), "C:/no/such/file.jsonl"), None);
        let text = chats.join("notes.txt");
        std::fs::write(&text, JSONL).unwrap();
        assert_eq!(read(home.path(), text.to_str().unwrap()), None);
    }
}
