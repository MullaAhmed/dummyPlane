//! The delete check of the Codex terminals dummyPlane starts (Windows): one PreToolUse hook, given only on Codex's
//! command line (`-c`), trusted on that same line and pinned on, that posts each call to the guard
//! (`delete_guard::pre_tool_use_codex`). Nothing is written into `$CODEX_HOME`, a project or the user's trust.
//!
//! - The hook's command holds no quote, space, `&`, `$`, `%`, `@` or `?`, so it reads the same in PowerShell, cmd,
//!   pwsh and Bash, the shells Codex may run a hook in. Its address names the node and that node's own token for this
//!   route alone (`token_for`): the hook can only refuse, so whoever reads the command line can at most ask for a
//!   verdict on a command of their own.
//! - When the app does not answer, curl fails and `onFailure` refuses the call. Codex 0.175 then shows only "hook exited
//!   with code 7" and "PreToolUse hook failed": nothing curl prints reaches the agent or the user.
//! - Trust: Codex 0.175's form of a hook's hash (`trust_hash`), checked for the Codex at hand by `hooks/list` on a
//!   scratch `CODEX_HOME` (`check_version`). Until that has passed, the terminal's card says the check is not known to
//!   work: an untrusted hook does not run, which would look protected.
//! - The folder an agent may delete in is the one it started in, recorded at its launch (`launched`).

use std::collections::{HashMap, HashSet};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;
use std::sync::{LazyLock, Mutex, PoisonError};
use std::time::{Duration, SystemTime};

use serde_json::{Value, json};
use sha2::{Digest, Sha256};

/// The route the hook posts to: `/hook/codex-guard/<node>/<token>`.
pub const ROUTE: &str = "/hook/codex-guard/";

/// How long Codex waits for the hook, and curl for the app (a guard's reading takes 6 s at most).
const HOOK_TIMEOUT: u32 = 60;
const CURL_TIMEOUT: u32 = 50;

/// Codex's key for the first PreToolUse hook of the command line's own layer (0.175.0, `hooks/list`).
pub const KEY: &str = r"C:\<session-flags>\config.toml:pre_tool_use:0:0";

/// "Check deletes in Codex terminals", read at each Codex terminal's start: on unless the user turned it off.
static ON: AtomicBool = AtomicBool::new(true);

pub fn set_on(on: bool) {
    ON.store(on, Ordering::Relaxed);
}

pub fn is_on() -> bool {
    ON.load(Ordering::Relaxed)
}

/// What a Codex terminal's card says of its check.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Notice {
    /// The Codex at hand has not been checked yet, or did not pass: its commands may not be checked.
    Unchecked,
    /// The user turned the check off.
    Off,
    /// The user typed `codex` in a shell: dummyPlane added nothing to its command line.
    ByHand,
    /// It started without the hook, which dummyPlane could not give it: its local server did not start.
    NotGiven,
}

#[derive(Default)]
struct State {
    /// Each node's own token for this route alone.
    tokens: HashMap<String, String>,
    /// The folder each Codex terminal started in.
    folders: HashMap<String, String>,
    /// What each Codex binary (by path and time of change) said: its version, and whether our hook is trusted there.
    versions: HashMap<Binary, Checked>,
    /// What was said of each terminal at its start, or once its Codex was checked.
    notices: HashMap<String, Notice>,
    /// The Codex each terminal was started with, as `versions` names it.
    started_with: HashMap<String, Binary>,
    /// The terminals where a Codex typed by hand runs now: said first, whatever `notices` holds.
    by_hand: HashSet<String>,
}

/// A program on disk: its path and its time of change.
type Binary = (PathBuf, Option<SystemTime>);

static STATE: LazyLock<Mutex<State>> = LazyLock::new(Default::default);

fn state() -> std::sync::MutexGuard<'static, State> {
    STATE.lock().unwrap_or_else(PoisonError::into_inner)
}

/// A node's own token for the hook's route, drawn at random once per launch.
pub fn token_for(node: &str) -> String {
    let token = format!(
        "{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    );
    state().tokens.insert(node.to_string(), token.clone());
    token
}

/// Whether `token` is `node`'s own, given at its launch.
pub fn token_matches(node: &str, token: &str) -> bool {
    state()
        .tokens
        .get(node)
        .is_some_and(|own| !own.is_empty() && own == token)
}

/// A Codex terminal started with the hook, in `folder`.
pub fn launched(node: &str, folder: &Path) {
    let folder = folder.to_string_lossy().replace('\\', "/");
    state().folders.insert(node.to_string(), folder);
}

/// The folder a Codex terminal started in.
pub fn folder_of(node: &str) -> Option<String> {
    state().folders.get(node).cloned()
}

/// A terminal ended: its token, folder and notice go.
pub fn ended(node: &str) {
    let mut state = state();
    state.tokens.remove(node);
    state.folders.remove(node);
    state.notices.remove(node);
    state.started_with.remove(node);
    state.by_hand.remove(node);
}

/// A Codex terminal started with the Codex at `bin`: whether it is not known to trust the hook, as its card then says.
pub fn started_with(node: &str, bin: Option<&Path>) {
    let known = bin.and_then(checked).is_some();
    let mut state = state();
    if let Some(bin) = bin {
        state.started_with.insert(node.to_string(), binary_key(bin));
    }
    if known {
        state.notices.remove(node);
    } else {
        state.notices.insert(node.to_string(), Notice::Unchecked);
    }
}

/// The Codex at `bin` was seen to trust the hook: the terminals started with it, and no other, are not unchecked any
/// more. They are given back, for their cards.
pub fn passed(bin: &Path) -> Vec<String> {
    let key = binary_key(bin);
    let mut state = state();
    let nodes: Vec<String> = state
        .started_with
        .iter()
        .filter(|(node, with)| {
            **with == key && state.notices.get(*node) == Some(&Notice::Unchecked)
        })
        .map(|(node, _)| node.clone())
        .collect();
    for node in &nodes {
        state.notices.remove(node);
    }
    nodes
}

/// The terminals whose Codex was given the hook: one typed there later has none.
pub fn hooked() -> Vec<String> {
    state().folders.keys().cloned().collect()
}

/// Whether a Codex's command line carries the hook of `node`, as dummyPlane typed it.
pub fn carries_hook(node: &str, command_line: &str) -> bool {
    state()
        .tokens
        .get(node)
        .is_some_and(|token| command_line.contains(&format!("{ROUTE}{node}/{token}")))
}

/// A Codex typed by hand runs in `node`'s terminal, or none does any more. True when that is news.
pub fn set_by_hand(node: &str, by_hand: bool) -> bool {
    let mut state = state();
    if by_hand {
        state.by_hand.insert(node.to_string())
    } else {
        state.by_hand.remove(node)
    }
}

/// What the card of `node` says now.
pub fn notice_of(node: &str) -> Option<Notice> {
    let state = state();
    if state.by_hand.contains(node) {
        return Some(Notice::ByHand);
    }
    state.notices.get(node).copied()
}

pub fn set_notice(node: &str, notice: Option<Notice>) {
    let mut state = state();
    match notice {
        Some(notice) => state.notices.insert(node.to_string(), notice),
        None => state.notices.remove(node),
    };
}

/// What the cards say now: for a page that reloads.
pub fn notices() -> Vec<(String, Notice)> {
    let nodes: HashSet<String> = {
        let state = state();
        state
            .notices
            .keys()
            .chain(&state.by_hand)
            .cloned()
            .collect()
    };
    nodes
        .into_iter()
        .filter_map(|node| notice_of(&node).map(|notice| (node, notice)))
        .collect()
}

/// curl, where Windows keeps it; a system folder with a space in it falls back on the name alone.
fn curl() -> String {
    let root = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into());
    let path = format!(r"{root}\System32\curl.exe");
    if path.contains([' ', '\'', '"', '&', '$', '%', '@', '?']) {
        "curl.exe".into()
    } else {
        path
    }
}

/// The hook's command for `node`: curl posts the call (stdin) to the app and prints its answer. `-q`: no `.curlrc` is
/// read, where a line such as `output` would swallow a refusal. `--noproxy`: a proxy of the user's is not asked.
pub fn hook_command(port: u16, node: &str, token: &str) -> String {
    format!(
        "{} -q -sS --fail -m {CURL_TIMEOUT} --noproxy 127.0.0.1 -X POST -T - http://127.0.0.1:{port}{ROUTE}{node}/{token}",
        curl()
    )
}

/// JSON with its keys in order at every level, as Codex hashes it.
fn canonical(value: &Value) -> String {
    match value {
        Value::Object(map) => {
            let mut keys: Vec<&String> = map.keys().collect();
            keys.sort();
            let fields: Vec<String> = keys
                .into_iter()
                .map(|key| format!("{}:{}", Value::String(key.clone()), canonical(&map[key])))
                .collect();
            format!("{{{}}}", fields.join(","))
        }
        Value::Array(items) => format!(
            "[{}]",
            items.iter().map(canonical).collect::<Vec<_>>().join(",")
        ),
        other => other.to_string(),
    }
}

/// Codex 0.175's trust hash of a PreToolUse hook matching everything: sha256 of the sorted JSON of its event, matcher
/// and handler.
pub fn trust_hash(command: &str, timeout: u32, on_failure: Option<&str>) -> String {
    let mut handler =
        json!({ "async": false, "command": command, "timeout": timeout, "type": "command" });
    if let Some(on_failure) = on_failure {
        handler["onFailure"] = json!(on_failure);
    }
    let form = json!({ "event_name": "pre_tool_use", "hooks": [handler], "matcher": ".*" });
    let digest = Sha256::digest(canonical(&form).as_bytes());
    let hex: String = digest.iter().map(|byte| format!("{byte:02x}")).collect();
    format!("sha256:{hex}")
}

/// The pieces Codex's command line takes, each a raw argument (`-c`, then its value): the hook with its trust, pinned
/// on, and hooks pinned on. TOML literal strings only: PowerShell 5.1 drops the double quotes nested in a native
/// program's argument. `None` for a command a literal string cannot hold.
pub fn launch_args(command: &str) -> Option<Vec<String>> {
    if command.contains(['\'', '\n', '\r']) {
        return None;
    }
    let hash = trust_hash(command, HOOK_TIMEOUT, Some("block"));
    let hooks = format!(
        "hooks={{PreToolUse=[{{matcher='.*',hooks=[{{type='command',command='{command}',timeout={HOOK_TIMEOUT},onFailure='block'}}]}}],state={{'{KEY}'={{trusted_hash='{hash}',enabled=true}}}}}}"
    );
    Some(vec![
        "-c".into(),
        hooks,
        "-c".into(),
        "features.hooks=true".into(),
    ])
}

/// What a Codex binary said of our hook.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Checked {
    /// `hooks/list` named our hook trusted and on, with the hash we give it.
    Trusted { version: String },
    /// It did not, or could not be read.
    Not {
        version: Option<String>,
        why: String,
    },
}

/// What the Codex at `bin` says of the hook, from the cache when that binary was checked already.
pub fn checked(bin: &Path) -> Option<Checked> {
    state().versions.get(&binary_key(bin)).cloned()
}

/// Whether the Codex at `bin`, seen to trust the hook, still is the version it was: a package manager's `codex.exe` may
/// be a small starter that stays the same file while the Codex behind it is updated. A changed one is forgotten.
pub fn still_the_same(bin: &Path, scratch: &Path) -> bool {
    let Some(Checked::Trusted { version }) = checked(bin) else {
        return false;
    };
    let same = version_of(bin, scratch).is_some_and(|now| now == version);
    if !same {
        state().versions.remove(&binary_key(bin));
    }
    same
}

fn binary_key(bin: &Path) -> Binary {
    let changed = std::fs::metadata(bin).and_then(|meta| meta.modified()).ok();
    (bin.to_path_buf(), changed)
}

/// Checks the Codex at `bin` once (per path and time of change), in `scratch`, a folder of the app's own that stands
/// for `CODEX_HOME`: no login, no model, the user's own Codex folder never read.
pub fn check_version(bin: &Path, scratch: &Path) -> Checked {
    let key = binary_key(bin);
    if let Some(known) = state().versions.get(&key).cloned() {
        return known;
    }
    let said = check_now(bin, scratch);
    // A no is not kept: a slow PC may have cost it its time, and the next Codex terminal asks again.
    if matches!(said, Checked::Trusted { .. }) {
        state().versions.insert(key, said.clone());
    }
    said
}

fn check_now(bin: &Path, scratch: &Path) -> Checked {
    let version = version_of(bin, scratch);
    let not = |why: &str| Checked::Not {
        version: version.clone(),
        why: why.to_string(),
    };
    let Some(home) = version.as_deref().map(|version| {
        scratch.join(version.replace(|c: char| !c.is_ascii_alphanumeric() && c != '.', "_"))
    }) else {
        return not("its version could not be read");
    };
    let work = home.join("work");
    if std::fs::create_dir_all(&work).is_err() {
        return not("no scratch folder");
    }
    let command = hook_command(1, "check", "check");
    let Some(args) = launch_args(&command) else {
        return not("no hook line");
    };
    let listed = match hooks_list(bin, &home, &work, &args) {
        Ok(listed) => listed,
        Err(why) => return not(&why),
    };
    let ours = listed["data"][0]["hooks"]
        .as_array()
        .into_iter()
        .flatten()
        .find(|hook| hook["key"] == KEY && hook["source"] == "sessionFlags");
    let Some(ours) = ours else {
        return not("Codex does not list the hook");
    };
    let hash = trust_hash(&command, HOOK_TIMEOUT, Some("block"));
    match (
        ours["trustStatus"].as_str(),
        ours["enabled"].as_bool(),
        ours["currentHash"].as_str(),
    ) {
        (Some("trusted"), Some(true), Some(current)) if current == hash => Checked::Trusted {
            version: version.unwrap_or_default(),
        },
        (status, enabled, current) => not(&format!(
            "Codex lists the hook as {} and {}, hash {}",
            status.unwrap_or("?"),
            if enabled == Some(true) { "on" } else { "off" },
            current.unwrap_or("?")
        )),
    }
}

/// `codex --version`: `codex-cli 0.175.0` gives `0.175.0`. Even this one makes a folder of its own in its
/// `CODEX_HOME` (`tmp/arg0-windows`), so it is given one in `scratch`: none, and it is not asked.
fn version_of(bin: &Path, scratch: &Path) -> Option<String> {
    let home = scratch.join("version");
    std::fs::create_dir_all(&home).ok()?;
    let mut command = Command::new(bin);
    command.arg("--version").env("CODEX_HOME", &home);
    crate::process::hide_window(&mut command);
    let output = crate::process::output_within(&mut command, Duration::from_secs(10)).ok()?;
    let text = String::from_utf8_lossy(&output.stdout);
    text.split_whitespace()
        .last()
        .filter(|version| version.chars().next().is_some_and(|c| c.is_ascii_digit()))
        .map(str::to_string)
}

/// Codex's `hooks/list` for `work`, with `args` on its command line and `home` as its `CODEX_HOME`.
fn hooks_list(bin: &Path, home: &Path, work: &Path, args: &[String]) -> Result<Value, String> {
    let mut command = Command::new(bin);
    command
        .arg("app-server")
        .args(args)
        .current_dir(work)
        .env("CODEX_HOME", home)
        .env_remove("OPENAI_API_KEY")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    crate::process::hide_window(&mut command);
    let mut child = command
        .spawn()
        .map_err(|err| format!("Codex did not start: {err}"))?;
    let (Some(mut input), Some(output)) = (child.stdin.take(), child.stdout.take()) else {
        let _ = child.kill();
        return Err("no pipes".into());
    };
    let (tell, told) = mpsc::channel::<Value>();
    std::thread::spawn(move || {
        for line in BufReader::new(output).lines().map_while(Result::ok) {
            if let Ok(message) = serde_json::from_str::<Value>(&line)
                && tell.send(message).is_err()
            {
                break;
            }
        }
    });
    let mut send = |message: Value| writeln!(input, "{message}");
    let work_text = work.to_string_lossy().replace('\\', "/");
    let sent = send(json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {
        "clientInfo": { "name": "dummyplane-check", "title": "dummyPlane", "version": env!("CARGO_PKG_VERSION") },
        "capabilities": { "experimentalApi": true } } }))
    .and_then(|()| send(json!({ "jsonrpc": "2.0", "method": "initialized", "params": {} })))
    .and_then(|()| send(json!({ "jsonrpc": "2.0", "id": 2, "method": "hooks/list", "params": { "cwds": [work_text] } })));
    let answer = sent.ok().and_then(|()| {
        let deadline = std::time::Instant::now() + Duration::from_secs(20);
        loop {
            let left = deadline.checked_duration_since(std::time::Instant::now())?;
            let message = told.recv_timeout(left).ok()?;
            if message["id"] == 2 && message.get("method").is_none() {
                return Some(message);
            }
        }
    });
    let _ = child.kill();
    let _ = child.wait();
    match answer {
        Some(message) if message["result"].is_object() => Ok(message["result"].clone()),
        Some(message) => Err(format!("Codex answered {}", message["error"])),
        None => Err("Codex did not answer hooks/list in time".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_trust_hash_is_codex_0_175s() {
        // Pinned on Codex 0.175.0 by `hooks/list` (Oliver's probe): `echo flag`, matcher `.*`, timeout 600.
        assert_eq!(
            trust_hash("echo flag", 600, None),
            "sha256:4521867b6863c5e8ddde8bdd9b3b2296b122afaeb8e831eeedc9498a6d295006"
        );
    }

    #[test]
    fn the_hook_command_reads_the_same_in_every_shell() {
        let command = hook_command(4242, "n1", "abc123");
        for bad in [
            '"', '\'', '&', '$', '%', '@', '?', '|', ';', '`', '<', '>', '(', ')', '{', '}', '!',
            '^',
        ] {
            assert!(!command.contains(bad), "{bad} in {command}");
        }
        assert!(
            command.ends_with(&format!("http://127.0.0.1:4242{ROUTE}n1/abc123")),
            "{command}"
        );
        assert!(command.contains("-X POST -T -"), "{command}");
        // No `.curlrc` (its `-q` counts only as the first option), no proxy.
        assert!(command.starts_with(&format!("{} -q ", curl())), "{command}");
        assert!(command.contains("--noproxy 127.0.0.1 "), "{command}");
    }

    #[test]
    fn the_launch_line_holds_the_hook_its_trust_and_the_pins() {
        let command = hook_command(4242, "n1", "abc123");
        let args = launch_args(&command).unwrap();
        assert_eq!(args[0], "-c");
        assert!(
            args[1].starts_with("hooks={PreToolUse=[{matcher='.*'"),
            "{}",
            args[1]
        );
        assert!(
            args[1].contains(&format!("command='{command}'")),
            "{}",
            args[1]
        );
        assert!(args[1].contains("onFailure='block'"), "{}", args[1]);
        assert!(
            args[1].contains(&format!(
                "'{KEY}'={{trusted_hash='{}',enabled=true}}",
                trust_hash(&command, HOOK_TIMEOUT, Some("block"))
            )),
            "{}",
            args[1]
        );
        assert!(!args[1].contains('"'), "{}", args[1]);
        assert_eq!(&args[2..], ["-c", "features.hooks=true"]);
        assert_eq!(launch_args("a'b"), None);
    }

    #[test]
    fn a_codex_that_passes_clears_the_terminals_started_with_it_alone() {
        let dir = tempfile::tempdir().unwrap();
        let (good, bad) = (dir.path().join("good.exe"), dir.path().join("bad.exe"));
        std::fs::write(&good, "g").unwrap();
        std::fs::write(&bad, "b").unwrap();
        for (node, bin) in [("cn-1", &good), ("cn-2", &bad), ("cn-3", &good)] {
            started_with(node, Some(bin));
            assert_eq!(notice_of(node), Some(Notice::Unchecked));
        }
        started_with("cn-4", None);
        let mut cleared = passed(&good);
        cleared.sort();
        assert_eq!(cleared, ["cn-1", "cn-3"]);
        assert_eq!(notice_of("cn-1"), None);
        assert_eq!(notice_of("cn-2"), Some(Notice::Unchecked));
        assert_eq!(notice_of("cn-4"), Some(Notice::Unchecked));
        for node in ["cn-1", "cn-2", "cn-3", "cn-4"] {
            ended(node);
            assert_eq!(notice_of(node), None);
        }
    }

    #[test]
    fn a_codex_typed_by_hand_is_said_first_and_what_was_said_before_comes_back() {
        set_notice("ch-1", Some(Notice::Unchecked));
        assert!(set_by_hand("ch-1", true));
        assert!(!set_by_hand("ch-1", true));
        assert_eq!(notice_of("ch-1"), Some(Notice::ByHand));
        assert!(notices().contains(&("ch-1".into(), Notice::ByHand)));
        assert!(set_by_hand("ch-1", false));
        assert_eq!(notice_of("ch-1"), Some(Notice::Unchecked));
        ended("ch-1");
        // The hook's line is told by the node's own token.
        let token = token_for("ch-2");
        let line = hook_command(4242, "ch-2", &token);
        assert!(carries_hook("ch-2", &format!("codex.exe -c hooks={line}")));
        assert!(!carries_hook("ch-2", "codex.exe"));
        assert!(!carries_hook("ch-3", &format!("codex.exe -c hooks={line}")));
        ended("ch-2");
        assert!(!carries_hook("ch-2", &format!("codex.exe -c hooks={line}")));
    }

    #[test]
    fn a_token_opens_its_own_node_alone_and_goes_with_it() {
        let token = token_for("cg-a");
        let other = token_for("cg-b");
        assert!(token_matches("cg-a", &token));
        assert!(!token_matches("cg-a", &other));
        assert!(!token_matches("cg-a", ""));
        assert!(!token_matches("cg-c", &token));
        launched("cg-a", Path::new("D:\\work\\example-project"));
        assert_eq!(
            folder_of("cg-a").as_deref(),
            Some("D:/work/example-project")
        );
        ended("cg-a");
        assert!(!token_matches("cg-a", &token));
        assert_eq!(folder_of("cg-a"), None);
        ended("cg-b");
    }

    /// The version check runs a Codex: whatever it asks of it, the `CODEX_HOME` it is given is the scratch one.
    #[cfg(windows)]
    #[test]
    fn the_version_check_never_leaves_codex_its_own_home() {
        let dir = tempfile::tempdir().unwrap();
        let bin = dir.path().join("codex.cmd");
        let said = dir.path().join("homes.txt");
        // A stand-in: it writes down the home each call was given, says a version, and answers nothing else.
        std::fs::write(
            &bin,
            format!(
                "@echo off\r\n>>\"{}\" echo [%CODEX_HOME%]\r\nif \"%1\"==\"--version\" echo codex-cli 9.9.9\r\n",
                said.display()
            ),
        )
        .unwrap();
        let scratch = dir.path().join("scratch");
        assert!(
            matches!(check_version(&bin, &scratch), Checked::Not { version: Some(version), .. } if version == "9.9.9")
        );
        state().versions.insert(
            binary_key(&bin),
            Checked::Trusted {
                version: "9.9.9".into(),
            },
        );
        assert!(still_the_same(&bin, &scratch));
        let homes = std::fs::read_to_string(&said).unwrap();
        assert_eq!(homes.lines().count(), 3, "{homes}");
        for home in homes.lines() {
            assert!(
                home.starts_with(&format!("[{}", scratch.display())),
                "{home}"
            );
        }
    }
}
