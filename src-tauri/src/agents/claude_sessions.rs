//! The Claude Code conversations saved on this PC, for carrying one into a chat of the engine ("Continue as chat",
//! `open_conversation`): where a session's transcript is, a touch that makes it recent again as Claude's own `--resume`
//! does, whether a live `claude` holds it, and the sessions of a folder for a list. Reads only, but for the touch,
//! which changes the file's time and nothing in it.

use std::collections::HashSet;
use std::fs::{self, File};
use std::io::{self, BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Serialize;
use serde_json::Value;

use super::transcripts::project_folder;
use super::unheard;

/// How much of a transcript is read for its first message and its folder.
const HEAD_BYTES: u64 = 256 * 1024;
/// How much of a transcript a search by words reads.
const SEARCH_BYTES: u64 = 4 * 1024 * 1024;
/// The first message, as shown in a list.
const FIRST_CHARS: usize = 160;

/// A saved Claude conversation, for a list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClaudeSession {
    pub id: String,
    /// The folder it was started in, as its transcript says.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cwd: Option<String>,
    /// Its first message of the person's, on one line, cut.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub first: Option<String>,
    /// When it last changed, in ms since 1970.
    pub modified_ms: u64,
    pub size: u64,
    /// Started by an engine (the engine's Claude chats write `"entrypoint":"t3-code"`): a chat's own session, not a terminal's.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub engine: bool,
}

/// The entry point a chat of an engine writes in its transcript.
const ENGINE_ENTRYPOINT: &str = "t3-code";

/// The ids Claude gives sessions: a UUID. Nothing else is looked for on disk.
fn is_session_id(id: &str) -> bool {
    id.len() == 36
        && id.chars().enumerate().all(|(i, c)| {
            if matches!(i, 8 | 13 | 18 | 23) {
                c == '-'
            } else {
                c.is_ascii_hexdigit()
            }
        })
}

/// The folders of `<config>/projects`.
fn project_folders(config: &Path) -> Vec<PathBuf> {
    fs::read_dir(config.join("projects"))
        .map(|entries| {
            entries
                .flatten()
                .map(|entry| entry.path())
                .filter(|path| path.is_dir())
                .collect()
        })
        .unwrap_or_default()
}

/// The transcript of session `id` under `config`, in whichever folder it was started.
pub fn transcript_of(config: &Path, id: &str) -> Option<PathBuf> {
    if !is_session_id(id) {
        return None;
    }
    let file = format!("{id}.jsonl");
    project_folders(config)
        .into_iter()
        .map(|folder| folder.join(&file))
        .find(|path| path.is_file())
}

/// Makes the transcript recent again, as Claude itself does on every `--resume`: the engine imports only the sessions
/// of the last 30 days, newest first. Its contents are not touched.
pub fn touch(path: &Path) -> io::Result<()> {
    File::options()
        .append(true)
        .open(path)?
        .set_modified(SystemTime::now())
}

/// Whether a running `claude` holds session `id`: its record in `<config>/sessions` names it, and its process lives.
pub fn held_by_live_cli(config: &Path, id: &str, alive: &HashSet<u32>) -> bool {
    unheard::record_of(config, id, alive).is_some()
}

fn millis(time: SystemTime) -> u64 {
    time.duration_since(UNIX_EPOCH)
        .map(|d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
        .unwrap_or(0)
}

/// The words of a person's message in a transcript line, or None for any other line.
fn user_text(line: &Value) -> Option<String> {
    if line["type"] != "user" || line["isMeta"] == true || line["isSidechain"] == true {
        return None;
    }
    let content = &line["message"]["content"];
    let text = match content {
        Value::String(text) => text.clone(),
        Value::Array(blocks) => blocks
            .iter()
            .filter(|block| block["type"] == "text")
            .filter_map(|block| block["text"].as_str())
            .collect::<Vec<_>>()
            .join(" "),
        _ => return None,
    };
    let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
    // What Claude writes itself into the person's turn (a command's output, a reminder) is no message of theirs.
    (!text.is_empty() && !text.starts_with('<')).then_some(text)
}

/// What a transcript's first lines say: its first message, its folder, and whether an engine started it (the first
/// entry point it names; a session a terminal started and an engine took up later names the terminal's first).
struct Head {
    first: Option<String>,
    cwd: Option<String>,
    engine: bool,
}

fn head_of(path: &Path) -> Head {
    let mut head = Head {
        first: None,
        cwd: None,
        engine: false,
    };
    let Ok(file) = File::open(path) else {
        return head;
    };
    let mut entry: Option<String> = None;
    for line in BufReader::new(file.take(HEAD_BYTES)).lines() {
        let Ok(line) = line else { break };
        let Ok(value) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        if head.cwd.is_none() {
            head.cwd = value["cwd"].as_str().map(str::to_string);
        }
        if entry.is_none() {
            entry = value["entrypoint"].as_str().map(str::to_string);
        }
        if head.first.is_none() {
            head.first = user_text(&value).map(|text| text.chars().take(FIRST_CHARS).collect());
        }
        if head.first.is_some() && head.cwd.is_some() && entry.is_some() {
            break;
        }
    }
    head.engine = entry.as_deref() == Some(ENGINE_ENTRYPOINT);
    head
}

fn session_at(path: &Path, id: String, modified: SystemTime, size: u64) -> ClaudeSession {
    let Head { first, cwd, engine } = head_of(path);
    ClaudeSession {
        id,
        cwd,
        first,
        modified_ms: millis(modified),
        size,
        engine,
    }
}

/// Session `id`, wherever it was started; None when no transcript of it is found.
pub fn session_of(config: &Path, id: &str) -> Option<ClaudeSession> {
    let path = transcript_of(config, id)?;
    let meta = fs::metadata(&path).ok()?;
    Some(session_at(
        &path,
        id.to_string(),
        meta.modified().unwrap_or(UNIX_EPOCH),
        meta.len(),
    ))
}

/// Whether the transcript holds every one of `words`, case aside, in its first SEARCH_BYTES.
fn holds_words(path: &Path, words: &[String]) -> bool {
    let mut text = String::new();
    let Ok(file) = File::open(path) else {
        return false;
    };
    if file.take(SEARCH_BYTES).read_to_string(&mut text).is_err() {
        // Cut inside a character: what was read still counts.
        text = String::from_utf8_lossy(&fs::read(path).unwrap_or_default()[..]).into_owned();
    }
    let text = text.to_lowercase();
    words.iter().all(|word| text.contains(word))
}

/// The sessions saved under `config`: those started in `cwd` when given (as Claude names its folder), else all; those
/// whose transcript holds all `words` when given. Newest first, `limit` at most. Never an engine's own (`engine`): those
/// are its chats, and once every agent is a chat they would fill the list before any terminal's. With `engines`, only
/// those: for the person who continues a thread of their own upstream app in dummyPlane (`src/links/homeThread.ts`). With `keep`,
/// those alone whose own folder passes it: the name of Claude's folder may stand for several.
pub fn sessions(
    config: &Path,
    cwd: Option<&Path>,
    words: &str,
    limit: usize,
    engines: bool,
    keep: Option<&dyn Fn(&str) -> bool>,
) -> Vec<ClaudeSession> {
    let wanted = cwd.and_then(project_folder);
    if cwd.is_some() && wanted.is_none() {
        return Vec::new();
    }
    let words: Vec<String> = words.split_whitespace().map(str::to_lowercase).collect();
    let mut found: Vec<(PathBuf, String, SystemTime, u64)> = project_folders(config)
        .into_iter()
        .filter(|folder| {
            wanted.as_ref().is_none_or(|name| {
                folder
                    .file_name()
                    .is_some_and(|folder| folder.to_string_lossy().eq_ignore_ascii_case(name))
            })
        })
        .flat_map(|folder| fs::read_dir(folder).into_iter().flatten().flatten())
        .filter_map(|entry| {
            let path = entry.path();
            let id = path.file_stem()?.to_string_lossy().into_owned();
            if path.extension().is_none_or(|ext| ext != "jsonl") || !is_session_id(&id) {
                return None;
            }
            let meta = entry.metadata().ok()?;
            Some((path, id, meta.modified().unwrap_or(UNIX_EPOCH), meta.len()))
        })
        .collect();
    found.sort_by(|a, b| b.2.cmp(&a.2).then_with(|| a.1.cmp(&b.1)));
    found
        .into_iter()
        // Before their words are looked for: whether one holds a word is an answer about it too.
        .filter(|(path, ..)| {
            keep.is_none_or(|keep| head_of(path).cwd.is_some_and(|cwd| keep(&cwd)))
        })
        .filter(|(path, ..)| words.is_empty() || holds_words(path, &words))
        .map(|(path, id, modified, size)| session_at(&path, id, modified, size))
        .filter(|session| session.engine == engines)
        .take(limit)
        .collect()
}

/// What a session's terminal view added to it (`src/engine/continueAsChat.ts`): the turns written from `since` on, for the
/// one marker row its chat shows.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionTurns {
    /// The person's messages among them.
    pub turns: usize,
    /// When the first and the last of them were written (ISO, as the transcript says).
    pub from: Option<String>,
    pub to: Option<String>,
    /// Their words, a line each (`> ` before the person's), cut to `TURNS_TEXT` characters.
    pub text: String,
}

/// The most of a terminal view's words its chat's marker row keeps.
const TURNS_TEXT: usize = 6_000;

/// The words of the agent's text in a transcript line, or None for any other line.
fn agent_text(line: &Value) -> Option<String> {
    if line["type"] != "assistant" || line["isSidechain"] == true {
        return None;
    }
    let text = line["message"]["content"]
        .as_array()?
        .iter()
        .filter(|block| block["type"] == "text")
        .filter_map(|block| block["text"].as_str())
        .collect::<Vec<_>>()
        .join("\n");
    let text = text.trim().to_string();
    (!text.is_empty()).then_some(text)
}

/// Whether transcript line `line` was surely written before `since`, read without parsing it: every `"timestamp":"`
/// it holds says a time before `since`, its own among them. A line that names none is parsed (`turns_since`). A long
/// chat's transcript is tens of MB, nearly all of it from before its terminal view: parsing every line of it took a
/// second for 100 MB (2026-12-23, debug build), skipping them this way a fraction of that.
fn surely_before(line: &str, since: &str) -> bool {
    const KEY: &str = "\"timestamp\":\"";
    let mut any = false;
    let mut rest = line;
    while let Some(at) = rest.find(KEY) {
        rest = &rest[at + KEY.len()..];
        let Some(end) = rest.find('"') else {
            return false;
        };
        if &rest[..end] >= since {
            return false;
        }
        any = true;
        rest = &rest[end..];
    }
    any
}

/// The turns of transcript `path` written at or after `since` (an ISO time, as its lines' `timestamp`).
pub fn turns_since(path: &Path, since: &str) -> SessionTurns {
    let mut turns = SessionTurns::default();
    let Ok(file) = File::open(path) else {
        return turns;
    };
    for line in BufReader::new(file).lines().map_while(Result::ok) {
        if surely_before(&line, since) {
            continue;
        }
        let Ok(value) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        let Some(at) = value["timestamp"].as_str() else {
            continue;
        };
        if at < since {
            continue;
        }
        // What the CLI writes in the person's turn when a call is turned down is no message of theirs.
        let said = match user_text(&value).filter(|text| !text.starts_with("[Request interrupted"))
        {
            Some(text) => {
                turns.turns += 1;
                format!("> {text}")
            }
            None => match agent_text(&value) {
                Some(text) => text,
                None => continue,
            },
        };
        turns.from.get_or_insert_with(|| at.to_string());
        turns.to = Some(at.to_string());
        if turns.text.chars().count() < TURNS_TEXT {
            if !turns.text.is_empty() {
                turns.text.push('\n');
            }
            turns.text.push_str(&said);
        }
    }
    if turns.text.chars().count() > TURNS_TEXT {
        turns.text = turns.text.chars().take(TURNS_TEXT).collect::<String>() + "…";
    }
    turns
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use serde_json::json;

    use super::*;

    const A: &str = "11111111-2222-4333-8444-555555555555";
    const B: &str = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

    fn line(value: Value) -> String {
        format!("{value}\n")
    }

    fn put(config: &Path, folder: &str, id: &str, lines: &[Value]) -> PathBuf {
        let dir = config.join("projects").join(folder);
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join(format!("{id}.jsonl"));
        fs::write(
            &path,
            lines
                .iter()
                .map(|value| line(value.clone()))
                .collect::<String>(),
        )
        .unwrap();
        path
    }

    fn user(text: &str, cwd: &str) -> Value {
        json!({ "type": "user", "cwd": cwd, "message": { "role": "user", "content": text } })
    }

    #[test]
    fn reads_what_a_terminal_view_added_from_its_start_on() {
        let config = tempfile::tempdir().unwrap();
        let at = |time: &str, mut value: Value| {
            value["timestamp"] = json!(time);
            value
        };
        let agent = |text: &str| json!({ "type": "assistant", "message": { "role": "assistant", "content": [{ "type": "text", "text": text }, { "type": "tool_use", "name": "Bash" }] } });
        let path = put(
            config.path(),
            "C--code-example-project",
            A,
            &[
                at("2026-12-22T14:00:00.000Z", user("in the chat", "C:\\code")),
                at("2026-12-22T14:01:00.000Z", agent("chat answer")),
                at(
                    "2026-12-22T14:02:00.000Z",
                    user("first in the terminal", "C:\\code"),
                ),
                at(
                    "2026-12-22T14:02:05.000Z",
                    json!({ "type": "user", "message": { "content": [{ "type": "tool_result", "content": "hi" }] } }),
                ),
                at("2026-12-22T14:03:00.000Z", agent("terminal answer")),
                at("2026-12-22T14:30:00.000Z", user("second", "C:\\code")),
                at(
                    "2026-12-22T14:30:01.000Z",
                    user("[Request interrupted by user for tool use]", "C:\\code"),
                ),
            ],
        );
        let turns = turns_since(&path, "2026-12-22T14:02:00.000Z");
        assert_eq!(turns.turns, 2);
        assert_eq!(turns.from.as_deref(), Some("2026-12-22T14:02:00.000Z"));
        assert_eq!(turns.to.as_deref(), Some("2026-12-22T14:30:00.000Z"));
        assert_eq!(
            turns.text,
            "> first in the terminal\nterminal answer\n> second"
        );
        assert_eq!(
            turns_since(&path, "2026-12-23T00:00:00.000Z"),
            SessionTurns::default()
        );
        assert_eq!(
            turns_since(&config.path().join("none.jsonl"), ""),
            SessionTurns::default()
        );
    }

    #[test]
    fn skips_unparsed_only_the_lines_surely_written_before() {
        let since = "2026-12-22T14:02:00.000Z";
        assert!(surely_before(
            r#"{"type":"user","timestamp":"2026-12-22T14:01:59.000Z"}"#,
            since
        ));
        // Its own time is the start or later: parsed.
        assert!(!surely_before(
            r#"{"type":"user","timestamp":"2026-12-22T14:02:00.000Z"}"#,
            since
        ));
        // A time of its content's that is later: parsed, whichever of the two is its own.
        assert!(!surely_before(
            r#"{"toolUseResult":{"timestamp":"2026-12-22T15:00:00.000Z"},"timestamp":"2026-12-22T14:00:00.000Z"}"#,
            since
        ));
        // No time read: parsed (it is skipped there if it has none).
        assert!(!surely_before(r#"{"type":"user"}"#, since));
        assert!(!surely_before(r#"{"timestamp":"2026-12-22T14:0"#, since));
        // A time inside a text is escaped, never taken for one.
        assert!(!surely_before(
            r#"{"text":"\"timestamp\":\"2020-01-01\"","timestamp":"2026-12-22T14:03:00.000Z"}"#,
            since
        ));
    }

    #[test]
    fn finds_a_session_s_transcript_in_whichever_folder_it_was_started() {
        let config = tempfile::tempdir().unwrap();
        let path = put(
            config.path(),
            "C--code-example-project",
            A,
            &[user("hello", "C:\\code\\example-project")],
        );
        assert_eq!(transcript_of(config.path(), A), Some(path));
        assert_eq!(transcript_of(config.path(), B), None);
        // Nothing but a session id is looked for: no path walks out of the folder.
        assert_eq!(transcript_of(config.path(), "../../x"), None);
    }

    #[test]
    fn a_touch_makes_it_recent_and_leaves_its_words() {
        let config = tempfile::tempdir().unwrap();
        let path = put(config.path(), "C--code", A, &[user("hello", "C:\\code")]);
        let old = SystemTime::now() - Duration::from_secs(60 * 24 * 3600);
        File::options()
            .append(true)
            .open(&path)
            .unwrap()
            .set_modified(old)
            .unwrap();
        let before = fs::read(&path).unwrap();
        touch(&path).unwrap();
        let modified = fs::metadata(&path).unwrap().modified().unwrap();
        assert!(modified > SystemTime::now() - Duration::from_secs(60));
        assert_eq!(fs::read(&path).unwrap(), before);
    }

    #[test]
    fn lists_a_folder_s_sessions_newest_first_with_their_first_message() {
        let config = tempfile::tempdir().unwrap();
        let older = put(
            config.path(),
            "C--code-example-project",
            A,
            &[
                json!({ "type": "queue-operation", "content": "x" }),
                json!({ "type": "user", "isMeta": true, "message": { "content": "<command-name>/clear</command-name>" } }),
                json!({ "type": "user", "cwd": "C:\\code\\example-project", "message": { "content": [{ "type": "text", "text": "Fix   the\nlogin" }] } }),
            ],
        );
        File::options()
            .append(true)
            .open(&older)
            .unwrap()
            .set_modified(SystemTime::now() - Duration::from_secs(3600))
            .unwrap();
        put(
            config.path(),
            "C--code-example-project",
            B,
            &[user(
                "Add a page about exports",
                "C:\\code\\example-project",
            )],
        );
        put(
            config.path(),
            "C--code-other",
            "cccccccc-bbbb-4ccc-8ddd-eeeeeeeeeeee",
            &[user("elsewhere", "C:\\code\\other")],
        );
        let listed = sessions(
            config.path(),
            Some(Path::new("C:\\code\\example-project")),
            "",
            10,
            false,
            None,
        );
        assert_eq!(
            listed.iter().map(|s| s.id.as_str()).collect::<Vec<_>>(),
            [B, A]
        );
        assert_eq!(listed[1].first.as_deref(), Some("Fix the login"));
        assert_eq!(listed[1].cwd.as_deref(), Some("C:\\code\\example-project"));
        assert_eq!(sessions(config.path(), None, "", 10, false, None).len(), 3);
        assert_eq!(sessions(config.path(), None, "", 1, false, None).len(), 1);
    }

    /// Claude makes every sign of a path a dash: `app/secrets` and `app-secrets` are one folder of its own.
    #[test]
    fn a_folder_that_stands_for_two_projects_gives_the_one_s_alone() {
        let config = tempfile::tempdir().unwrap();
        let folder = "C--code-app-secrets";
        let mine = "11111111-1111-4111-8111-111111111111";
        let theirs = "22222222-2222-4222-8222-222222222222";
        put(
            config.path(),
            folder,
            mine,
            &[user("mine", "C:\\code\\app\\secrets")],
        );
        put(
            config.path(),
            folder,
            theirs,
            &[user("PRIVATE", "C:\\code\\app-secrets")],
        );
        let cwd = Some(Path::new("C:\\code\\app\\secrets"));
        let all = sessions(config.path(), cwd, "", 10, false, None);
        assert_eq!(all.len(), 2);
        let keep = |cwd: &str| cwd == "C:\\code\\app\\secrets";
        let ids = |words: &str| -> Vec<String> {
            sessions(config.path(), cwd, words, 10, false, Some(&keep))
                .into_iter()
                .map(|session| session.id)
                .collect()
        };
        assert_eq!(ids(""), [mine]);
        assert!(ids("private").is_empty());
    }

    #[test]
    fn finds_sessions_by_words_case_aside() {
        let config = tempfile::tempdir().unwrap();
        put(
            config.path(),
            "C--code",
            A,
            &[user("Fix the login page", "C:\\code")],
        );
        put(config.path(), "C--code", B, &[user("Exports", "C:\\code")]);
        let found = sessions(config.path(), None, "LOGIN fix", 10, false, None);
        assert_eq!(found.iter().map(|s| s.id.as_str()).collect::<Vec<_>>(), [A]);
    }

    #[test]
    fn tells_a_chat_s_own_session_from_a_terminal_s_by_its_first_entry_point() {
        let config = tempfile::tempdir().unwrap();
        let chat = json!({ "type": "user", "entrypoint": "t3-code", "cwd": "C:\\code", "message": { "content": "hi" } });
        let cli = json!({ "type": "user", "entrypoint": "cli", "cwd": "C:\\code", "message": { "content": "hi" } });
        put(config.path(), "C--code", A, std::slice::from_ref(&chat));
        // A terminal's session an engine took up later stays the terminal's. Older than the chat's here.
        let older = put(config.path(), "C--code", B, &[cli, chat]);
        File::options()
            .append(true)
            .open(&older)
            .unwrap()
            .set_modified(SystemTime::now() - Duration::from_secs(3600))
            .unwrap();
        assert!(session_of(config.path(), A).unwrap().engine);
        assert!(!session_of(config.path(), B).unwrap().engine);
        assert_eq!(
            session_of(config.path(), B).unwrap().cwd.as_deref(),
            Some("C:\\code")
        );
        assert_eq!(
            session_of(config.path(), "cccccccc-bbbb-4ccc-8ddd-eeeeeeeeeeee"),
            None
        );
        // A list leaves the engine's own out, before its limit: a terminal's session older than many chats still shows.
        let listed = sessions(config.path(), None, "", 1, false, None);
        assert_eq!(
            listed.iter().map(|s| s.id.as_str()).collect::<Vec<_>>(),
            [B]
        );
        // And only the engines' own when asked for them.
        let engines = sessions(config.path(), None, "", 10, true, None);
        assert!(!engines.is_empty() && engines.iter().all(|s| s.engine));
    }

    #[test]
    fn tells_a_session_a_live_cli_holds() {
        let config = tempfile::tempdir().unwrap();
        fs::create_dir_all(config.path().join("sessions")).unwrap();
        fs::write(
            config.path().join("sessions").join("42.json"),
            json!({ "pid": 42, "sessionId": A, "status": "idle" }).to_string(),
        )
        .unwrap();
        assert!(held_by_live_cli(config.path(), A, &HashSet::from([42])));
        // Its process is gone: the record is a leftover.
        assert!(!held_by_live_cli(config.path(), A, &HashSet::from([7])));
        assert!(!held_by_live_cli(config.path(), B, &HashSet::from([42])));
    }
}
