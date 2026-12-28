//! The gate of the Chat view's proxy: what the client's frames may do on the engine.
//!
//! Every RPC method and every `orchestration.dispatchCommand` type of the pinned engine is classed in `t3/gate.json`
//! (pass, gate, refuse); a method or command it does not name is refused. A command, and a method that writes, may
//! carry only the fields `gate.json` lists for it (`commandFields`, `rpcFields`, `projectFields`): a field the class
//! did not weigh is refused, whatever it is (the review of 4e251b29 found a send, a folder change and a model change
//! carried by such fields). A gated call is checked here first, by rules that nothing overrides (full access never
//! passes, a chat runs on a kit of dummyPlane's, a thread only the engine makes is never made by the client, an
//! imported thread with no card is never written to, no file is written under an agent's settings); what only the app
//! can judge (the kit, the Library's holds, the mode's ceiling, the browser's switch, an imported thread, a folder) is
//! asked of it, and what it answers is checked again.

use std::collections::HashMap;
use std::path::Path;
use std::sync::OnceLock;

use serde::Deserialize;
use serde_json::{Value, json};

const TABLE: &str = include_str!("../../../t3/gate.json");

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Class {
    Pass,
    Gate,
    Refuse,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Table {
    rpc: HashMap<String, Class>,
    commands: HashMap<String, Class>,
    #[serde(default)]
    command_fields: HashMap<String, Vec<String>>,
    #[serde(default)]
    rpc_fields: HashMap<String, Vec<String>>,
    #[serde(default)]
    project_fields: HashMap<String, Vec<String>>,
    /// The fields of an object nested in any payload, by where it is (a JSON pointer): a model selection, a dispatch
    /// mode, a first message, its context, a workspace strategy.
    #[serde(default)]
    nested_fields: HashMap<String, Vec<String>>,
    paired_refuse: PairedRefuse,
}

/// What a paired browser is refused though the window's page is not.
#[derive(Deserialize)]
struct PairedRefuse {
    rpc: Vec<String>,
    /// Settings of `server.updateSettings`.
    patch: Vec<String>,
}

fn table() -> &'static Table {
    static TABLE_PARSED: OnceLock<Table> = OnceLock::new();
    TABLE_PARSED.get_or_init(|| serde_json::from_str(TABLE).expect("t3/gate.json is valid"))
}

/// A method's class; refuse for one the table does not name.
pub fn class_of_rpc(tag: &str) -> Class {
    table().rpc.get(tag).copied().unwrap_or(Class::Refuse)
}

/// A command's class; refuse for one the table does not name.
pub fn class_of_command(kind: &str) -> Class {
    table().commands.get(kind).copied().unwrap_or(Class::Refuse)
}

/// What the gate does with one request.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Decision {
    Pass,
    /// Answered at once with these words; the engine never sees it.
    Refuse(String),
    /// The app is asked (`Ask`); its answer is checked again with `check_answered`.
    Ask(Ask),
}

/// What the app is asked to judge.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Ask {
    /// The method, and for a dispatched command its type.
    pub tag: String,
    pub command: Option<String>,
    pub thread_id: Option<String>,
    /// What it is about: launch, send, mode, model, rename, unarchive, open-import, imported, browser, root.
    pub about: &'static str,
    /// For `root`: the folder or file it names, as the disk resolves it (links, case and short names undone).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    /// From a paired browser: a chat it starts asks first, where the window's page may start one in auto.
    pub paired: bool,
}

/// What the proxy knows of the app's chats, for the rules it applies alone.
pub trait Chats {
    /// The thread is a chat a canvas card shows.
    fn bound(&self, thread_id: &str) -> bool;
}

pub const IMPORT_PREFIX: &str = "import:";

/// Commands that act on a thread's session or name: on a thread with no chat card they go by the app's `aside`,
/// which refuses them on a chat in terminal view (its CLI holds the session) and passes them on any other.
const SESSION_COMMANDS: &[&str] = &[
    "queue.resume",
    "queued-message.promote-to-steer",
    "queued-run.cancel",
    "queued-run.edit",
    "queued-run.reorder",
    "queued-run.start",
    "provider-session.detach",
    "run.interrupt",
    "subagent.stop",
    "thread.stop",
    "thread.metadata.update",
    "thread.group.set",
];

const FULL_ACCESS: &str = "full-access";
/// The instances of dummyPlane's kits (`chat_kit`): a chat never runs on the engine's plain ones.
const KIT_PREFIX: &str = "dp-";

/// Fields only the engine sets on a thread it makes: a client that sends them is refused.
const SERVER_ONLY: [&str; 4] = [
    "linkOrigin",
    "delegatedFrom",
    "workflowRun",
    "importedNativeThread",
];

/// The fields that name a thread, in any method or command.
const THREAD_FIELDS: [&str; 4] = [
    "threadId",
    "sourceThreadId",
    "targetThreadId",
    "parentThreadId",
];

pub fn words(about: &str) -> String {
    match about {
        "full-access" => "dummyPlane never gives a chat full access: pick another mode.".into(),
        "kit" => {
            "dummyPlane runs every chat on its own setup: this model cannot be picked here.".into()
        }
        "server-only" => "This chat cannot be made from here.".into(),
        "delete-bound" => "This chat has a card on the canvas: close it there.".into(),
        "group-bound" => {
            "This chat's group is its card's: move the card into a group on the canvas.".into()
        }
        "worktree" => {
            "dummyPlane makes worktrees itself: press New chat in a worktree in Settings > Worktrees."
                .into()
        }
        "reuse" => "A chat goes on from its own thread: open it from its card.".into(),
        "import-first" => {
            "Open this conversation in dummyPlane first: it is set up there before it runs.".into()
        }
        // N2: a file written here may run or instruct by itself (an editor's task, an agent's instructions, a hook).
        "projects.writeFile" => {
            "Files are not saved from here: edit them in dummyPlane's Code tab, which shows what it saves.".into()
        }
        "paired" => "This is changed on the PC, in dummyPlane.".into(),
        "outside" => "This folder is not one of dummyPlane's.".into(),
        "busy" => "Too many requests wait for dummyPlane: try again in a moment.".into(),
        "unanswered" => "dummyPlane did not answer in time: try again.".into(),
        "no-app" => "dummyPlane cannot check this now: try again.".into(),
        _ => "dummyPlane keeps this off in its Chat view.".into(),
    }
}

fn text<'a>(value: &'a Value, key: &str) -> Option<&'a str> {
    value.get(key).and_then(Value::as_str)
}

/// The instance a model selection names (`instanceId`, or `provider` in older shapes).
fn instance_of(selection: &Value) -> Option<&str> {
    text(selection, "instanceId").or_else(|| text(selection, "provider"))
}

/// The payload carries only `allowed` fields (and its `type`); a field not weighed is refused.
fn only_fields(payload: &Value, allowed: Option<&Vec<String>>) -> Result<(), String> {
    let Some(allowed) = allowed else {
        return Ok(());
    };
    let Some(fields) = payload.as_object() else {
        return Err(words("fields"));
    };
    match fields
        .keys()
        .find(|key| *key != "type" && !allowed.iter().any(|a| a == *key))
    {
        Some(key) => {
            log::info!("chat client: refused the field {key}");
            Err(words("fields"))
        }
        None => Ok(()),
    }
}

/// Every object `nestedFields` names, where the payload has one, carries only the fields listed for it; one that is
/// there and not an object is refused too.
fn nested_ok(payload: &Value) -> Result<(), String> {
    for (pointer, allowed) in &table().nested_fields {
        match payload.pointer(pointer) {
            None | Some(Value::Null) => {}
            Some(found @ Value::Object(_)) => only_fields(found, Some(allowed))?,
            Some(_) => return Err(words("fields")),
        }
    }
    Ok(())
}

/// Every thread a payload names.
fn threads_named(payload: &Value) -> Vec<&str> {
    let mut ids: Vec<&str> = THREAD_FIELDS
        .iter()
        .filter_map(|f| text(payload, f))
        .collect();
    if let Some(Value::Array(list)) = payload.get("threadIds") {
        ids.extend(list.iter().filter_map(Value::as_str));
    }
    // Nested: a plan a send starts from, an asset's thread (`assets.createUrl`).
    for pointer in ["/sourcePlanRef/threadId", "/resource/threadId"] {
        if let Some(id) = payload.pointer(pointer).and_then(Value::as_str) {
            ids.push(id);
        }
    }
    ids
}

/// A workspace strategy the client may give: the project's own folder (a branch it names is only recorded: the engine
/// checks nothing out there, t3 0.1.16 `ThreadLaunchService.launchBranch`), or a worktree that already is (the app
/// checks it is one of its own). Never a worktree the engine would make.
fn strategy_ok(strategy: &Value, existing: bool) -> Result<(), String> {
    match text(strategy, "type") {
        Some("root") => Ok(()),
        Some("existing_worktree") if existing => Ok(()),
        _ => Err(words("worktree")),
    }
}

/// Rules nothing overrides, on a launch, a thread made, a mode or a model: full access, server-only fields, and once
/// the app has answered (`kit`), a model on a kit of dummyPlane's. Before, the app may still put the chat on its kit.
fn fixed_rules(tag: &str, payload: &Value, kit: bool) -> Result<(), String> {
    if text(payload, "runtimeMode") == Some(FULL_ACCESS) {
        return Err(words("full-access"));
    }
    if kit
        && let Some(selection) = payload.get("modelSelection")
        && !instance_of(selection).is_some_and(|id| id.starts_with(KIT_PREFIX))
    {
        return Err(words("kit"));
    }
    let made =
        tag == "orchestration.launchThread" || text(payload, "type") == Some("thread.create");
    if made && SERVER_ONLY.iter().any(|field| payload.get(field).is_some()) {
        return Err(words("server-only"));
    }
    if tag == "orchestration.launchThread" {
        // A launch makes a thread: one that is (its own mode, full access as an import came) never goes on from here.
        if payload
            .get("reuseExistingThread")
            .is_some_and(|v| v != &Value::Bool(false))
        {
            return Err(words("reuse"));
        }
        if text(payload, "threadId").is_some_and(|id| id.starts_with(IMPORT_PREFIX)) {
            return Err(words("reuse"));
        }
        // From this page, as the person: "mcp" is how the app's own sends (an agent's message) are told apart.
        let source_of = |at: &str| payload.pointer(at).and_then(Value::as_str);
        if ["/creationSource", "/initialMessage/creationSource"]
            .iter()
            .any(|at| source_of(at).is_some_and(|from| from != "web"))
            || source_of("/initialMessage/createdBy").is_some_and(|by| by != "user")
        {
            return Err(words("server-only"));
        }
        strategy_ok(
            payload.get("workspaceStrategy").unwrap_or(&Value::Null),
            true,
        )?;
    }
    if text(payload, "type") == Some("thread.create") {
        // In the project's own folder: a chat in a worktree is made on the canvas.
        if payload.get("worktreePath").is_some_and(|v| !v.is_null()) {
            return Err(words("worktree"));
        }
    }
    if text(payload, "type") == Some("message.dispatch") {
        // As the person, from this page; never as an agent, a schedule or another machine.
        if text(payload, "createdBy").is_some_and(|by| by != "user")
            || text(payload, "creationSource").is_some_and(|from| from != "web")
        {
            return Err(words("server-only"));
        }
        if let Some(strategy) = payload.pointer("/dispatchMode/workspaceStrategy") {
            strategy_ok(strategy, false)?;
        }
    }
    Ok(())
}

/// The rules the app's answer meets too. A launch or a thread made must name its model: the app gives it its kit.
pub fn check_answered(tag: &str, payload: &Value) -> Result<(), String> {
    let made =
        tag == "orchestration.launchThread" || text(payload, "type") == Some("thread.create");
    if made && payload.get("modelSelection").is_none() {
        return Err(words("kit"));
    }
    if made
        && payload
            .pointer("/initialMessage/workspaceStrategy/type")
            .or_else(|| payload.pointer("/workspaceStrategy/type"))
            .and_then(Value::as_str)
            == Some("worktree")
    {
        return Err(words("worktree"));
    }
    // What the app answers carries no field the client could not have sent.
    let fields = if tag == "orchestration.dispatchCommand" {
        text(payload, "type").and_then(|kind| table().command_fields.get(kind))
    } else {
        table().rpc_fields.get(tag)
    };
    only_fields(payload, fields)?;
    nested_ok(payload)?;
    fixed_rules(tag, payload, true)
}

/// A folder the client names (a project's root, an editor's target), as the disk resolves it. One not on disk yet (a
/// root the engine would make) goes as written, but only with no way out: no `..`, no `.`, no empty part between two
/// separators (N1: `R/../outside/new` read as under `R`). None when it has one.
fn resolved(path: &str) -> Option<String> {
    if let Ok(found) = std::fs::canonicalize(path) {
        return Some(
            found
                .to_string_lossy()
                .trim_start_matches(r"\\?\")
                .to_string(),
        );
    }
    let plain = path.trim_end_matches(['/', '\\']);
    // A UNC share's `\\` and a root's `/` open a path; they are not empty parts.
    let rest = plain.strip_prefix(r"\\").unwrap_or(plain);
    let rest = rest.strip_prefix('/').unwrap_or(rest);
    let dotted = rest
        .split(['/', '\\'])
        .any(|part| part.is_empty() || part == "." || part == "..");
    (!dotted && !plain.is_empty()).then(|| plain.to_string())
}

/// The file a reveal shows, when the path names it plainly: on a drive of this PC (no share, no device, no stream),
/// no `.`, `..` or empty part, no link on the way, and the very file the disk finds there. The engine is sent the
/// path as written, so one the disk reads as another is refused. None for a folder or for what is not there.
fn file_to_show(path: &str) -> Option<String> {
    let bytes = path.as_bytes();
    let (root, rest) = if cfg!(windows) {
        let drive = bytes.len() > 3
            && bytes[0].is_ascii_alphabetic()
            && bytes[1] == b':'
            && matches!(bytes[2], b'/' | b'\\');
        drive.then(|| path.split_at(3))?
    } else {
        path.starts_with('/').then(|| path.split_at(1))?
    };
    let separator = |c: char| c == '/' || (cfg!(windows) && c == '\\');
    let mut at = std::path::PathBuf::from(root);
    for part in rest.split(separator) {
        if part.is_empty() || part == "." || part == ".." || (cfg!(windows) && part.contains(':')) {
            return None;
        }
        at.push(part);
        // Before the disk follows it: a link may lead to another machine's share, which only asking would reach.
        if std::fs::symlink_metadata(&at).ok()?.is_symlink() {
            return None;
        }
    }
    let found = std::fs::canonicalize(path).ok()?;
    if !found.is_file() {
        return None;
    }
    let found = found.to_string_lossy();
    let found = found.trim_start_matches(r"\\?\");
    let same = if cfg!(windows) {
        found.to_lowercase() == path.replace('/', "\\").to_lowercase()
    } else {
        found == path
    };
    same.then(|| found.to_string())
}

/// A path named from a project's root with no way out of it: not absolute, no drive, no `..`, `.` or empty part, no
/// stream (`:`), no short name (`~`).
fn inside_relative(path: &str) -> bool {
    !path.is_empty()
        && !path.starts_with(['/', '\\'])
        && path.split(['/', '\\']).all(|part| {
            !part.is_empty() && part != "." && part != ".." && !part.contains([':', '~'])
        })
}

/// What becomes of a paired browser's request: refused what the PC alone changes (`pairedRefuse`), as it would outlast the
/// pairing, and showing a file in this PC's file manager; judged as the window's page's (`decide`) for the rest, the app
/// told whose it is.
pub fn decide_paired(tag: &str, payload: &Value, chats: &dyn Chats) -> Decision {
    let refuse = &table().paired_refuse;
    let sets = |name: &String| {
        tag == "server.updateSettings"
            && (payload.get("patch")).is_some_and(|patch| patch.get(name).is_some())
    };
    let shows = tag == "shell.openInEditor" && payload.get("reveal").is_some();
    if shows || refuse.rpc.iter().any(|one| one == tag) || refuse.patch.iter().any(sets) {
        return Decision::Refuse(words("paired"));
    }
    match decide(tag, payload, chats) {
        Decision::Ask(ask) => Decision::Ask(Ask {
            paired: true,
            ..ask
        }),
        decision => decision,
    }
}

/// What becomes of a request of method `tag` with `payload`.
pub fn decide(tag: &str, payload: &Value, chats: &dyn Chats) -> Decision {
    let thread = text(payload, "threadId").map(str::to_string);
    // An imported thread with no card: another session's conversation, as the engine took it (full access, no guard).
    let held = threads_named(payload)
        .into_iter()
        .any(|id| id.starts_with(IMPORT_PREFIX) && !chats.bound(id));
    let ask = |about: &'static str, command: Option<&str>| {
        Decision::Ask(Ask {
            tag: tag.to_string(),
            command: command.map(str::to_string),
            thread_id: thread.clone(),
            about,
            path: None,
            paired: false,
        })
    };
    let class = class_of_rpc(tag);
    if class == Class::Refuse {
        return Decision::Refuse(words(tag));
    }
    if let Err(why) =
        only_fields(payload, table().rpc_fields.get(tag)).and_then(|()| nested_ok(payload))
    {
        return Decision::Refuse(why);
    }
    // A launch on an imported thread is refused below, as a launch on any thread that is.
    if !matches!(
        tag,
        "orchestration.dispatchCommand" | "orchestration.launchThread"
    ) && held
    {
        // Opening one goes through "Continue as chat"; reading one is for a card that shows it.
        return match tag {
            "orchestration.subscribeThread" | "orchestration.getThreadProjection" => {
                ask("open-import", None)
            }
            _ => ask("imported", None),
        };
    }
    if class == Class::Pass {
        return Decision::Pass;
    }
    match tag {
        "orchestration.dispatchCommand" => {
            let Some(kind) = text(payload, "type") else {
                return Decision::Refuse(words("unknown"));
            };
            if class_of_command(kind) == Class::Refuse {
                return Decision::Refuse(words(kind));
            }
            if let Err(why) = only_fields(payload, table().command_fields.get(kind)) {
                return Decision::Refuse(why);
            }
            if let Err(why) = fixed_rules(tag, payload, false) {
                return Decision::Refuse(why);
            }
            if held {
                // Brought back through "Continue as chat"; nothing else is done to it until it has a card.
                return if kind == "thread.unarchive" {
                    ask("unarchive", Some(kind))
                } else {
                    Decision::Refuse(words("import-first"))
                };
            }
            let bound = thread.as_deref().is_some_and(|id| chats.bound(id));
            // A thread with no chat card may be a chat in terminal view, whose CLI holds the session: the app says.
            if !bound && SESSION_COMMANDS.contains(&kind) {
                return ask("aside", Some(kind));
            }
            if class_of_command(kind) == Class::Pass {
                return Decision::Pass;
            }
            match kind {
                "thread.create" => ask("launch", Some(kind)),
                "message.dispatch" => ask("send", Some(kind)),
                "thread.runtime-mode.set" => ask("mode", Some(kind)),
                "thread.model-selection.set" | "provider.switch" => ask("model", Some(kind)),
                // The app refuses these on a chat in terminal view (its thread set aside, read only here).
                "thread.unarchive" => ask("unarchive", Some(kind)),
                "checkpoint.rollback" => ask("rewind", Some(kind)),
                // Pass but on a chat in terminal view: its CLI holds the session (feat/terminal-view, PROXY-GATE.md).
                "thread.archive" | "thread.interaction-mode.set" | "runtime-request.respond" => {
                    ask("aside", Some(kind))
                }
                "thread.delete" if bound => Decision::Refuse(words("delete-bound")),
                "thread.delete" => ask("delete", Some(kind)),
                // One name: a chat renamed in the client renames its card first.
                "thread.metadata.update" if payload.get("title").is_some() && bound => {
                    ask("rename", Some(kind))
                }
                "thread.metadata.update" => Decision::Pass,
                // A chat's group is its card's canvas group (`src/chat/chatGroups.ts`): changed on the canvas only.
                "thread.group.set" if bound => Decision::Refuse(words("group-bound")),
                "thread.group.set" => Decision::Pass,
                _ => Decision::Refuse(words(kind)),
            }
        }
        "orchestration.launchThread" => match fixed_rules(tag, payload, false) {
            Err(why) => Decision::Refuse(why),
            Ok(()) => ask("launch", None),
        },
        "orchestration.subscribeThread" | "orchestration.getThreadProjection" => Decision::Pass,
        "projects.mutate" => {
            let kind = text(payload, "type").unwrap_or("");
            let Some(fields) = table().project_fields.get(kind) else {
                return Decision::Refuse(words("projects.mutate"));
            };
            if let Err(why) = only_fields(payload, Some(fields)) {
                return Decision::Refuse(why);
            }
            // A favicon is a file of the project's own, named from its root (N3): never a path elsewhere.
            if let Some(favicon) = payload.get("faviconPath")
                && !favicon.is_null()
                && !favicon.as_str().is_some_and(inside_relative)
            {
                return Decision::Refuse(words("outside"));
            }
            match text(payload, "workspaceRoot") {
                // A project only at a folder the app knows (no project, no write, at any other).
                Some(root) => root_ask(tag, resolved(root)),
                None if kind == "project.update" => Decision::Pass,
                None => Decision::Refuse(words("outside")),
            }
        }
        "shell.openInEditor" => {
            let Some(target) = text(payload, "cwd") else {
                return Decision::Refuse(words("outside"));
            };
            // "Show in File Explorer" for one file (`reveal`): the file manager selects it in its folder, and nothing
            // opens or runs it (t3 0.1.16 `externalLauncher.launchEditor`). No other editor takes the field.
            if let Some(reveal) = payload.get("reveal") {
                if reveal != &Value::Bool(true) || text(payload, "editor") != Some("file-manager") {
                    return Decision::Refuse(words("fields"));
                }
                return root_ask(tag, file_to_show(target));
            }
            // The file manager opens what it is given: a program would run. Only a folder.
            if text(payload, "editor") == Some("file-manager") && !Path::new(target).is_dir() {
                return Decision::Refuse(words("outside"));
            }
            root_ask(tag, resolved(target))
        }
        // The folder a path is in, listed only where dummyPlane has folders (a project's, a workspace's, a chat's).
        "filesystem.browse" => {
            let Some(partial) = text(payload, "partialPath") else {
                return Decision::Refuse(words("outside"));
            };
            let folder = &partial[..partial.rfind(['/', '\\']).map_or(0, |at| at + 1)];
            let absolute = folder.starts_with(['/', '\\']) || folder.get(1..2) == Some(":");
            let target = match (absolute, text(payload, "cwd")) {
                (true, _) => folder.to_string(),
                (false, Some(cwd)) if !partial.starts_with('~') => format!("{cwd}/{folder}"),
                _ => return Decision::Refuse(words("outside")),
            };
            root_ask(tag, resolved(&target))
        }
        // The page's own shortcuts.
        "server.upsertKeybinding" | "server.removeKeybinding" => {
            let replaced = payload.get("replace").is_none_or(shortcut_ok);
            if shortcut_ok(payload) && replaced {
                Decision::Pass
            } else {
                Decision::Refuse(words(tag))
            }
        }
        // Only how the client's list behaves and what its Usage page counts with, each named in `nestedFields` ("/patch"):
        // no provider, no key, no server, no permission, no folder. Anything else is dummyPlane's own to set.
        "server.updateSettings" => match payload.get("patch").and_then(Value::as_object) {
            Some(patch) if !patch.is_empty() => Decision::Pass,
            _ => Decision::Refuse(words(tag)),
        },
        // Closing a page, or the server it shows, is never held back.
        "preview.close" | "preview.stopLocalServer" => Decision::Pass,
        _ if tag.starts_with("preview.") => ask("browser", None),
        _ => Decision::Refuse(words(tag)),
    }
}

/// A shortcut the client saves: on a command of the client's own, never on a project's script (what it would run is a
/// shell command of the project's, `script.<id>.run`).
fn shortcut_ok(rule: &Value) -> bool {
    text(rule, "command").is_some_and(|command| !command.starts_with("script."))
}

/// The app is asked whether `path` is (or is inside) a folder of its own: a project's, a workspace's, a chat's. A path
/// `resolved` would not send is refused here.
fn root_ask(tag: &str, path: Option<String>) -> Decision {
    let Some(path) = path else {
        return Decision::Refuse(words("outside"));
    };
    Decision::Ask(Ask {
        tag: tag.to_string(),
        command: None,
        thread_id: None,
        about: "root",
        path: Some(path),
        paired: false,
    })
}

/// The frame that answers request `id` with a refusal, as the client reads one: its words are the error's message.
pub fn refusal_frame(id: &Value, message: &str) -> String {
    json!({
        "_tag": "Exit",
        "requestId": id,
        "exit": {
            "_tag": "Failure",
            "cause": [{
                "_tag": "Fail",
                "error": {
                    "_tag": "EnvironmentAuthorizationError",
                    "message": message,
                    "requiredScope": "orchestration:operate",
                },
            }],
        },
    })
    .to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Bound(&'static [&'static str]);
    impl Chats for Bound {
        fn bound(&self, thread_id: &str) -> bool {
            self.0.contains(&thread_id)
        }
    }
    const NONE: Bound = Bound(&[]);

    fn dispatch(command: Value) -> Decision {
        decide("orchestration.dispatchCommand", &command, &NONE)
    }

    fn refused(decision: &Decision) -> bool {
        matches!(decision, Decision::Refuse(_))
    }

    #[test]
    fn every_method_and_command_of_the_pinned_engine_is_classed() {
        let tags: Value = serde_json::from_str(include_str!("../../../t3/rpc-tags.json")).unwrap();
        let table = table();
        for tag in tags["rpc"].as_array().unwrap() {
            assert!(
                table.rpc.contains_key(tag.as_str().unwrap()),
                "unclassed method {tag}"
            );
        }
        for kind in tags["commands"].as_array().unwrap() {
            assert!(
                table.commands.contains_key(kind.as_str().unwrap()),
                "unclassed command {kind}"
            );
        }
        assert_eq!(
            table.rpc.len(),
            tags["rpc"].as_array().unwrap().len(),
            "the table names a method the engine has not"
        );
        assert_eq!(
            table.commands.len(),
            tags["commands"].as_array().unwrap().len(),
            "the table names a command the engine has not"
        );
    }

    #[test]
    fn an_unknown_method_or_command_is_refused() {
        assert!(refused(&decide(
            "orchestration.somethingNew",
            &json!({}),
            &NONE
        )));
        assert!(refused(&dispatch(
            json!({ "type": "thread.new-thing", "threadId": "a" })
        )));
        assert!(refused(&dispatch(json!({ "threadId": "a" }))));
    }

    #[test]
    fn full_access_never_passes() {
        let launch = json!({ "threadId": "t", "runtimeMode": "full-access", "modelSelection": { "instanceId": "dp-1", "model": "m" } });
        assert_eq!(
            decide("orchestration.launchThread", &launch, &NONE),
            Decision::Refuse(words("full-access"))
        );
        let mode = json!({ "type": "thread.runtime-mode.set", "threadId": "t", "runtimeMode": "full-access" });
        assert_eq!(dispatch(mode), Decision::Refuse(words("full-access")));
        let create = json!({ "type": "thread.create", "threadId": "t", "runtimeMode": "full-access", "modelSelection": { "instanceId": "dp-1" } });
        assert!(refused(&dispatch(create)));
        // Nor through the app's answer.
        let answered = json!({ "threadId": "t", "runtimeMode": "full-access", "modelSelection": { "instanceId": "dp-1" } });
        assert!(check_answered("orchestration.launchThread", &answered).is_err());
    }

    #[test]
    fn a_launch_is_the_persons_from_this_page() {
        let launch = |extra: Value| {
            let mut payload = json!({ "threadId": "t", "runtimeMode": "approval-required", "modelSelection": { "instanceId": "dp-1", "model": "m" }, "workspaceStrategy": { "type": "root" } });
            payload
                .as_object_mut()
                .unwrap()
                .extend(extra.as_object().unwrap().clone());
            decide("orchestration.launchThread", &payload, &NONE)
        };
        assert!(matches!(
            launch(json!({ "creationSource": "web", "initialMessage": { "text": "hi" } })),
            Decision::Ask(_)
        ));
        // "mcp" is the app's own sends' mark: the client shows them as an agent's. A first message has no such field at all.
        for spoof in [
            json!({ "creationSource": "mcp" }),
            json!({ "initialMessage": { "text": "hi", "creationSource": "mcp" } }),
            json!({ "initialMessage": { "text": "hi", "createdBy": "agent" } }),
        ] {
            assert!(matches!(launch(spoof), Decision::Refuse(_)));
        }
    }

    #[test]
    fn a_plain_instance_goes_to_the_app_and_never_past_it() {
        let plain = json!({ "threadId": "t", "runtimeMode": "approval-required", "modelSelection": { "instanceId": "claudeAgent", "model": "m" }, "workspaceStrategy": { "type": "root" } });
        assert!(matches!(
            decide("orchestration.launchThread", &plain, &NONE),
            Decision::Ask(Ask {
                about: "launch",
                ..
            })
        ));
        assert_eq!(
            check_answered("orchestration.launchThread", &plain),
            Err(words("kit"))
        );
        let old = json!({ "type": "provider.switch", "threadId": "t", "modelSelection": { "provider": "codex" } });
        assert!(matches!(
            dispatch(old.clone()),
            Decision::Ask(Ask { about: "model", .. })
        ));
        assert_eq!(
            check_answered("orchestration.dispatchCommand", &old),
            Err(words("kit"))
        );
        // The app must give a launch its kit.
        let unnamed = json!({ "threadId": "t", "runtimeMode": "approval-required" });
        assert!(check_answered("orchestration.launchThread", &unnamed).is_err());
        let given = json!({ "threadId": "t", "runtimeMode": "approval-required", "modelSelection": { "instanceId": "dp-abc", "model": "m" }, "workspaceStrategy": { "type": "root" } });
        assert!(check_answered("orchestration.launchThread", &given).is_ok());
    }

    #[test]
    fn a_new_worktree_from_the_client_is_refused_after_the_app_answered() {
        let launch = json!({ "threadId": "t", "modelSelection": { "instanceId": "dp-a" }, "initialMessage": { "workspaceStrategy": { "type": "worktree" } } });
        assert_eq!(
            check_answered("orchestration.launchThread", &launch),
            Err(words("worktree"))
        );
        let existing = json!({ "threadId": "t", "modelSelection": { "instanceId": "dp-a" }, "workspaceStrategy": { "type": "existing_worktree", "worktreePath": "x" } });
        assert!(check_answered("orchestration.launchThread", &existing).is_ok());
        assert!(refused(&decide("vcs.createWorktree", &json!({}), &NONE)));
    }

    #[test]
    fn what_only_the_engine_sets_is_refused() {
        let create = json!({ "type": "thread.create", "threadId": "t", "modelSelection": { "instanceId": "dp-a" }, "importedNativeThread": {} });
        assert!(refused(&dispatch(create)));
        let launch = json!({ "threadId": "t", "modelSelection": { "instanceId": "dp-a" }, "workspaceStrategy": { "type": "root" }, "linkOrigin": {} });
        assert!(refused(&decide(
            "orchestration.launchThread",
            &launch,
            &NONE
        )));
    }

    #[test]
    fn imported_threads_are_held_for_the_app_and_others_pass() {
        let import = "import:claudeAgent:0b9f";
        for (tag, payload) in [
            (
                "orchestration.subscribeThread",
                json!({ "threadId": import }),
            ),
            (
                "orchestration.getThreadProjection",
                json!({ "threadId": import }),
            ),
            (
                "orchestration.dispatchCommand",
                json!({ "type": "thread.unarchive", "threadId": import }),
            ),
        ] {
            assert!(
                matches!(decide(tag, &payload, &NONE), Decision::Ask(_)),
                "{tag}"
            );
        }
        assert_eq!(
            decide(
                "orchestration.subscribeThread",
                &json!({ "threadId": "a" }),
                &NONE
            ),
            Decision::Pass
        );
        // The app is asked: a chat in terminal view stays where it is.
        assert!(matches!(
            dispatch(json!({ "type": "thread.unarchive", "threadId": "a" })),
            Decision::Ask(Ask {
                about: "unarchive",
                ..
            })
        ));
        // A send is always asked: the app checks the kit and the Library's holds.
        assert!(matches!(
            dispatch(json!({ "type": "message.dispatch", "threadId": "a" })),
            Decision::Ask(Ask { about: "send", .. })
        ));
    }

    #[test]
    fn a_chat_with_a_card_is_not_deleted_from_the_client() {
        let delete = json!({ "type": "thread.delete", "threadId": "a" });
        assert_eq!(
            decide("orchestration.dispatchCommand", &delete, &Bound(&["a"])),
            Decision::Refuse(words("delete-bound"))
        );
        // One with no card bound: the app is asked (a chat in terminal view has its thread set aside, unbound).
        assert!(matches!(
            decide("orchestration.dispatchCommand", &delete, &NONE),
            Decision::Ask(Ask {
                about: "delete",
                ..
            })
        ));
    }

    #[test]
    fn what_a_chat_in_terminal_view_refuses_is_asked_of_the_app() {
        for command in [
            json!({ "type": "thread.archive", "commandId": "c", "threadId": "a" }),
            json!({ "type": "thread.interaction-mode.set", "commandId": "c", "threadId": "a", "interactionMode": "plan" }),
            json!({ "type": "runtime-request.respond", "commandId": "c", "threadId": "a", "requestId": "r", "decision": "accept" }),
        ] {
            assert!(
                matches!(
                    dispatch(command.clone()),
                    Decision::Ask(Ask { about: "aside", .. })
                ),
                "{command}"
            );
        }
    }

    #[test]
    fn what_acts_on_an_unbound_thread_s_session_is_asked_of_the_app_too() {
        // A chat in terminal view has no chat card here: its CLI holds the session (FINDINGS-2).
        for command in [
            json!({ "type": "queue.resume", "commandId": "c", "threadId": "a" }),
            json!({ "type": "queued-run.edit", "commandId": "c", "threadId": "a", "runId": "r", "text": "x" }),
            json!({ "type": "queued-run.start", "commandId": "c", "threadId": "a", "runId": "r" }),
            json!({ "type": "queued-message.promote-to-steer", "commandId": "c", "threadId": "a", "queuedRunId": "q", "targetRunId": "r" }),
            json!({ "type": "provider-session.detach", "commandId": "c", "threadId": "a", "providerSessionId": "p" }),
            json!({ "type": "run.interrupt", "commandId": "c", "threadId": "a" }),
            json!({ "type": "thread.stop", "commandId": "c", "threadId": "a" }),
            json!({ "type": "thread.metadata.update", "commandId": "c", "threadId": "a", "title": "New" }),
            json!({ "type": "thread.group.set", "commandId": "c", "threadId": "a", "group": "g" }),
        ] {
            assert!(
                matches!(
                    dispatch(command.clone()),
                    Decision::Ask(Ask { about: "aside", .. })
                ),
                "{command}"
            );
        }
        // A chat with a card in chat view still stops and queues at once.
        let stop = json!({ "type": "thread.stop", "commandId": "c", "threadId": "a" });
        assert_eq!(
            decide("orchestration.dispatchCommand", &stop, &Bound(&["a"])),
            Decision::Pass
        );
    }

    #[test]
    fn a_rewind_is_asked_of_the_app() {
        // A chat in terminal view is read only in the client: its files are not rolled back from here.
        let rewind = json!({ "type": "checkpoint.rollback", "commandId": "c", "threadId": "a", "scopeId": "s", "checkpointId": "k" });
        assert!(matches!(
            dispatch(rewind),
            Decision::Ask(Ask {
                about: "rewind",
                ..
            })
        ));
    }

    #[test]
    fn a_rename_of_a_chat_with_a_card_goes_by_the_app() {
        let rename = json!({ "type": "thread.metadata.update", "threadId": "a", "title": "New" });
        assert!(matches!(
            decide("orchestration.dispatchCommand", &rename, &Bound(&["a"])),
            Decision::Ask(Ask {
                about: "rename",
                ..
            })
        ));
        assert!(matches!(
            decide("orchestration.dispatchCommand", &rename, &NONE),
            Decision::Ask(Ask { about: "aside", .. })
        ));
    }

    #[test]
    fn a_chat_with_a_card_is_grouped_on_the_canvas_only() {
        let group = json!({ "type": "thread.group.set", "threadId": "a", "group": { "id": "g", "name": "G" } });
        assert_eq!(
            decide("orchestration.dispatchCommand", &group, &Bound(&["a"])),
            Decision::Refuse(words("group-bound"))
        );
        assert!(matches!(
            decide("orchestration.dispatchCommand", &group, &NONE),
            Decision::Ask(Ask { about: "aside", .. })
        ));
    }

    #[test]
    fn the_browser_is_asked_and_closing_it_passes() {
        assert!(matches!(
            decide("preview.open", &json!({}), &NONE),
            Decision::Ask(Ask {
                about: "browser",
                ..
            })
        ));
        assert_eq!(decide("preview.close", &json!({}), &NONE), Decision::Pass);
        assert_eq!(decide("preview.list", &json!({}), &NONE), Decision::Pass);
    }

    #[test]
    fn no_report_or_feedback_leaves_for_anyone() {
        for tag in ["agentFeedback.answerRequest", "provider.uploadFeedback"] {
            let answer = json!({ "threadId": "t", "turnItemId": "i", "answer": "send" });
            assert_eq!(decide(tag, &answer, &NONE), Decision::Refuse(words(tag)));
        }
    }

    #[test]
    fn the_engine_s_traces_are_not_read_from_the_page() {
        // The words of a failure can quote what a program was started with.
        let tag = "server.getTraceDiagnostics";
        assert_eq!(decide(tag, &json!({}), &NONE), Decision::Refuse(words(tag)));
        assert_eq!(
            decide("server.getProcessDiagnostics", &json!({}), &NONE),
            Decision::Pass
        );
    }

    #[test]
    fn cloud_settings_logins_and_handoffs_are_refused() {
        for tag in [
            "provider.auth.start",
            "peerLinks.link",
            "guestShare.create",
            "cloud.installRelayClient",
            "threadHandoff.start",
            "scheduledTasks.upsert",
            "workflows.saveDefinition",
            "agentSessions.import",
            "git.runStackedAction",
            "pullRequests.comment",
            "server.updateServer",
        ] {
            assert!(refused(&decide(tag, &json!({}), &NONE)), "{tag}");
        }
        for kind in [
            "delegated_task.request",
            "thread.fork",
            "thread.tool-overrides.set",
            "thread.guest-share.close",
        ] {
            assert!(
                refused(&dispatch(json!({ "type": kind, "threadId": "a" }))),
                "{kind}"
            );
        }
        assert!(refused(&decide(
            "projects.mutate",
            &json!({ "type": "project.delete" }),
            &NONE
        )));
        assert!(refused(&decide(
            "projects.mutate",
            &json!({ "type": "project.create" }),
            &NONE
        )));
        assert!(matches!(
            decide(
                "projects.mutate",
                &json!({ "type": "project.create", "workspaceRoot": "C:/code/example-project" }),
                &NONE
            ),
            Decision::Ask(Ask { about: "root", .. })
        ));
    }

    #[test]
    fn only_named_settings_are_written_from_the_client() {
        let write = |payload: Value| decide("server.updateSettings", &payload, &NONE);
        for patch in [
            json!({ "snoozePresets": [{ "kind": "after", "minutes": 60 }] }),
            json!({ "snoozeLimitedThreads": true }),
            json!({ "sidebarAutoSettleOnMerge": false }),
            json!({ "sidebarAutoSettleAfterDays": null, "sidebarAutoSettleKeepPullRequests": true }),
            json!({ "usagePriceOverrides": { "claude-x": null } }),
        ] {
            // As the client sends it: with what it has of the settings already, which only shortens the answer.
            let sent =
                json!({ "patch": patch, "sparseResult": true, "settingsDefaultsDigest": "c2cc" });
            assert_eq!(write(sent), Decision::Pass, "{patch}");
        }
        for patch in [
            json!({}),
            json!(null),
            json!("text"),
            // What dummyPlane sets, and what would let an agent or a page do more.
            json!({ "defaultRuntimeMode": "full-access" }),
            json!({ "enableAgentBrowserAccess": true }),
            json!({ "projectAgentBrowserAccessOverrides": { "p": true } }),
            json!({ "mcpServers": { "x": {} } }),
            json!({ "providerInstances": {} }),
            json!({ "providers": {} }),
            json!({ "agentFeedback": { "mode": "auto" } }),
            json!({ "autoResumeLimitedThreads": true }),
            json!({ "continueThreadsAfterServerUpdate": true }),
            json!({ "defaultProjectScripts": [] }),
            json!({ "projectSettingsOverrides": {} }),
            json!({ "worktreeCleanup": { "mode": "off" } }),
            json!({ "worktreesDirectory": "C:/" }),
            json!({ "guestSharingEnabled": true }),
            json!({ "enablePreviewTunnel": true }),
            json!({ "cloudSpeechCredentials": { "openai": "k" } }),
            // A named one brings no other with it.
            json!({ "snoozeLimitedThreads": true, "defaultRuntimeMode": "full-access" }),
        ] {
            assert!(refused(&write(json!({ "patch": patch }))), "{patch}");
        }
        assert!(refused(&write(json!({}))));
        // No agent's setup beside a patch that would pass.
        assert!(refused(&write(json!({
            "patch": { "snoozeLimitedThreads": true },
            "providerInstanceMutation": { "operation": "remove", "instanceId": "dp-1" },
        }))));
    }

    #[test]
    fn a_shortcut_is_the_clients_own_never_a_projects_script() {
        let save = json!({ "key": "mod+k", "command": "chat.new", "replace": { "key": "mod+j", "command": "chat.new" } });
        assert_eq!(
            decide("server.upsertKeybinding", &save, &NONE),
            Decision::Pass
        );
        let gone = json!({ "key": "mod+k", "command": "chat.new", "when": "!terminalFocus" });
        assert_eq!(
            decide("server.removeKeybinding", &gone, &NONE),
            Decision::Pass
        );
        for bad in [
            json!({ "key": "mod+k", "command": "script.build.run" }),
            json!({ "key": "mod+k", "command": "chat.new", "replace": { "key": "x", "command": "script.build.run" } }),
            json!({ "key": "mod+k", "command": "chat.new", "replace": "chat.new" }),
            json!({ "key": "mod+k", "command": "chat.new", "path": "C:/x" }),
            json!({ "key": "mod+k" }),
        ] {
            assert!(
                refused(&decide("server.upsertKeybinding", &bad, &NONE)),
                "{bad}"
            );
        }
        assert!(refused(&decide(
            "server.removeKeybinding",
            &json!({ "command": "script.build.run" }),
            &NONE
        )));
    }

    #[test]
    fn the_app_is_told_which_launch_a_paired_browser_sent() {
        let launch = json!({ "threadId": "t", "projectId": "p", "runtimeMode": "auto", "modelSelection": { "instanceId": "dp-1", "model": "m" }, "workspaceStrategy": { "type": "root" } });
        let from = |decision| match decision {
            Decision::Ask(ask) => ask.paired,
            other => panic!("{other:?}"),
        };
        assert!(!from(decide("orchestration.launchThread", &launch, &NONE)));
        assert!(from(decide_paired(
            "orchestration.launchThread",
            &launch,
            &NONE
        )));
        let full = json!({ "threadId": "t", "projectId": "p", "runtimeMode": "full-access", "modelSelection": { "instanceId": "dp-1", "model": "m" }, "workspaceStrategy": { "type": "root" } });
        for judge in [decide, decide_paired] {
            assert!(matches!(
                judge("orchestration.launchThread", &full, &NONE),
                Decision::Refuse(_)
            ));
        }
    }

    #[test]
    fn a_paired_browser_changes_no_shortcut_and_no_price_of_the_pc_s() {
        let shortcut = json!({ "key": "mod+k", "command": "chat.new" });
        let prices = json!({ "usagePriceOverrides": { "claude-x": null } });
        let both = json!({ "snoozeLimitedThreads": true, "usagePriceOverrides": {} });
        let refused = [
            ("server.upsertKeybinding", shortcut.clone()),
            ("server.removeKeybinding", shortcut),
            ("server.updateSettings", json!({ "patch": prices })),
            ("server.updateSettings", json!({ "patch": both })),
        ];
        for (tag, payload) in refused {
            assert_eq!(
                decide(tag, &payload, &NONE),
                Decision::Pass,
                "the window's: {tag}"
            );
            let words = Decision::Refuse(words("paired"));
            assert_eq!(decide_paired(tag, &payload, &NONE), words, "{payload}");
        }
        // The list's other settings stay its own to set, and nothing else is let through for being asked there.
        for (tag, payload) in [
            (
                "server.updateSettings",
                json!({ "patch": { "snoozePresets": [], "sidebarAutoSettleOnMerge": false } }),
            ),
            ("server.getSettings", json!({})),
            ("server.getTraceDiagnostics", json!({})),
            (
                "server.updateSettings",
                json!({ "patch": { "mcpServers": {} } }),
            ),
        ] {
            let window = decide(tag, &payload, &NONE);
            assert_eq!(decide_paired(tag, &payload, &NONE), window, "{payload}");
        }
        for tag in &table().paired_refuse.rpc {
            assert_eq!(class_of_rpc(tag), Class::Gate, "{tag}");
        }
        for name in &table().paired_refuse.patch {
            assert!(table().nested_fields["/patch"].contains(name), "{name}");
        }
    }

    #[test]
    fn the_session_holds_no_right_a_refused_call_would_need() {
        // The engine's own second wall: what it refuses whatever the gate lets by.
        for scope in [
            "filesystem:write",
            "providers:manage",
            "source-control:write",
            "environment:maintain",
            "access:write",
            "relay:write",
        ] {
            assert!(!super::super::SCOPES.contains(&scope), "{scope}");
        }
    }

    #[test]
    fn a_refusal_is_an_exit_the_client_reads() {
        let frame: Value = serde_json::from_str(&refusal_frame(&json!("7"), "no")).unwrap();
        assert_eq!(frame["requestId"], "7");
        assert_eq!(frame["exit"]["_tag"], "Failure");
        assert_eq!(frame["exit"]["cause"][0]["error"]["message"], "no");
        let numbered: Value = serde_json::from_str(&refusal_frame(&json!(12), "no")).unwrap();
        assert_eq!(numbered["requestId"], 12);
    }

    // ---- the review of 4e251b29 ----

    #[test]
    fn a_thread_s_metadata_carries_no_message_no_folder_and_no_branch() {
        // F2 and F7: a continuation is a send past the send gate; a folder moves the chat anywhere.
        for (field, value) in [
            ("continuation", json!({ "text": "hello" })),
            ("worktreePath", json!("C:/elsewhere")),
            ("branch", json!("main")),
            ("expectedWorktreePath", json!("x")),
            ("limitRecovery", json!({})),
        ] {
            let mut update =
                json!({ "type": "thread.metadata.update", "commandId": "c", "threadId": "a" });
            update[field] = value;
            assert!(refused(&dispatch(update)), "{field}");
        }
        let title = json!({ "type": "thread.metadata.update", "commandId": "c", "threadId": "a", "title": "New" });
        assert!(matches!(
            dispatch(title),
            Decision::Ask(Ask { about: "aside", .. })
        ));
    }

    #[test]
    fn a_launch_never_goes_on_from_a_thread_that_is() {
        // F3: an existing thread keeps its own mode, full access as an import came.
        let launch = |extra: Value| {
            let mut launch = json!({ "commandId": "c", "threadId": "t", "projectId": "p", "title": "x", "runtimeMode": "approval-required", "interactionMode": "default", "modelSelection": { "instanceId": "dp-k" }, "workspaceStrategy": { "type": "root" } });
            for (key, value) in extra.as_object().unwrap() {
                launch[key] = value.clone();
            }
            decide("orchestration.launchThread", &launch, &NONE)
        };
        assert!(matches!(
            launch(json!({})),
            Decision::Ask(Ask {
                about: "launch",
                ..
            })
        ));
        assert!(refused(&launch(json!({ "reuseExistingThread": true }))));
        assert_eq!(
            launch(json!({ "threadId": "import:claudeAgent:s" })),
            Decision::Refuse(words("reuse"))
        );
        assert!(refused(&launch(
            json!({ "group": { "id": "g", "name": "G" } })
        )));
        assert!(matches!(
            launch(json!({ "workspaceStrategy": { "type": "root", "branch": "main" } })),
            Decision::Ask(_)
        ));
        assert!(refused(&launch(
            json!({ "workspaceStrategy": { "type": "worktree", "baseRef": "main" } })
        )));
    }

    #[test]
    fn no_terminal_reaches_the_engine() {
        // F4: a shell as the person, in any folder.
        for tag in [
            "terminal.open",
            "terminal.write",
            "terminal.attach",
            "subscribeTerminalMetadata",
        ] {
            assert!(
                refused(&decide(tag, &json!({ "cwd": "C:/" }), &NONE)),
                "{tag}"
            );
        }
        assert!(
            !super::super::SCOPES
                .iter()
                .any(|s| s.starts_with("terminal"))
        );
    }

    #[test]
    fn a_project_is_made_only_at_a_folder_the_app_knows_and_never_with_scripts() {
        // F5: a project anywhere, then a file anywhere under it.
        let create = |extra: Value| {
            let mut create = json!({ "type": "project.create", "commandId": "c", "projectId": "p", "title": "x", "workspaceRoot": "C:/code/example-project" });
            for (key, value) in extra.as_object().unwrap() {
                create[key] = value.clone();
            }
            decide("projects.mutate", &create, &NONE)
        };
        assert!(matches!(
            create(json!({})),
            Decision::Ask(Ask { about: "root", .. })
        ));
        assert!(refused(&create(
            json!({ "scripts": [{ "command": "x", "runOnWorktreeCreate": true }] })
        )));
        assert!(refused(&create(json!({ "trackedFolders": ["C:/"] }))));
        let update = json!({ "type": "project.update", "commandId": "c", "projectId": "p", "trackFolders": ["C:/"] });
        assert!(refused(&decide("projects.mutate", &update, &NONE)));
    }

    #[test]
    fn no_file_is_written_from_the_client_dummyplane_s_code_tab_writes_them() {
        // F5 and N2: an agent's settings, `.vscode/tasks.json` (runs at folder open), `.mcp.json`, an instructions file
        // every agent reads, a git hook, a package manager's script: each runs or instructs by itself. The person edits
        // files in dummyPlane's Code tab (`src/studio`), which shows what it saves; the client writes none.
        let root = tempfile::tempdir().unwrap();
        let root_path = root.path().to_string_lossy().to_string();
        std::fs::create_dir_all(root.path().join("src")).unwrap();
        let write = |relative: &str| {
            decide(
                "projects.writeFile",
                &json!({ "cwd": root_path, "relativePath": relative, "contents": "x" }),
                &NONE,
            )
        };
        for any in [
            "src/main.ts",
            "new/folder/file.md",
            ".vscode/tasks.json",
            ".idea/workspace.xml",
            ".mcp.json",
            "CLAUDE.md",
            "AGENTS.md",
            "GEMINI.md",
            ".gemini/settings.json",
            ".agents/skills/x/SKILL.md",
            ".cursor/rules/a.mdc",
            ".github/workflows/ci.yml",
            ".husky/pre-commit",
            ".envrc",
            "package.json",
            ".npmrc",
            ".claude/settings.json",
            ".git/hooks/pre-commit",
            "../outside.txt",
        ] {
            assert_eq!(
                write(any),
                Decision::Refuse(words("projects.writeFile")),
                "{any}"
            );
        }
        assert!(words("projects.writeFile").contains("Code tab"));
    }

    #[test]
    fn a_root_that_is_not_on_disk_yet_names_no_way_out() {
        // N1: `R/../outside/new` with createWorkspaceRootIfMissing went to the app unresolved, which saw it under R.
        let root = tempfile::tempdir().unwrap();
        let known = root.path().to_string_lossy().replace('\\', "/");
        let create = |path: String| {
            decide(
                "projects.mutate",
                &json!({ "type": "project.create", "commandId": "c", "projectId": "p", "title": "x", "workspaceRoot": path, "createWorkspaceRootIfMissing": true }),
                &NONE,
            )
        };
        for bad in [
            format!("{known}/../outside/new-by-dots"),
            format!("{known}/./new"),
            format!("{known}//new"),
            format!("{known}\\..\\outside"),
        ] {
            assert_eq!(
                create(bad.clone()),
                Decision::Refuse(words("outside")),
                "{bad}"
            );
        }
        // A new folder inside, plainly named, is the app's to judge.
        assert!(matches!(
            create(format!("{known}/new-project")),
            Decision::Ask(Ask { about: "root", .. })
        ));
        // A folder on disk goes resolved (the app judges where it really is); one that is not names no way out.
        let editor = json!({ "cwd": format!("{known}/../dp-not-there-{}", std::process::id()), "editor": "vscode" });
        assert_eq!(
            decide("shell.openInEditor", &editor, &NONE),
            Decision::Refuse(words("outside"))
        );
    }

    #[test]
    fn a_file_is_shown_from_the_window_alone_and_nothing_else_is_let_through() {
        let base = std::env::temp_dir().join(format!("dp-reveal-{}", std::process::id()));
        std::fs::create_dir_all(base.join("chat").join("docs")).unwrap();
        std::fs::create_dir_all(base.join("outside")).unwrap();
        std::fs::write(base.join("chat/docs/a b.md"), "x").unwrap();
        std::fs::write(base.join("outside/secret.txt"), "x").unwrap();
        let base_text = std::fs::canonicalize(&base)
            .unwrap()
            .to_string_lossy()
            .trim_start_matches(r"\\?\")
            .replace('\\', "/");
        let file = format!("{base_text}/chat/docs/a b.md");
        let sent = |cwd: &str, editor: &str, reveal: Value| json!({ "cwd": cwd, "editor": editor, "position": {}, "reveal": reveal });
        let show = |cwd: &str| {
            decide(
                "shell.openInEditor",
                &sent(cwd, "file-manager", json!(true)),
                &NONE,
            )
        };

        // The app is asked where the file is: inside a folder of its own or not.
        let Decision::Ask(Ask {
            about: "root",
            path: Some(asked),
            ..
        }) = show(&file)
        else {
            panic!("{:?}", show(&file));
        };
        assert!(
            asked.replace('\\', "/").eq_ignore_ascii_case(&file),
            "{asked}"
        );

        // Every paired browser, whatever it sends with the field.
        for reveal in [json!(true), json!(false), json!(null)] {
            assert_eq!(
                decide_paired(
                    "shell.openInEditor",
                    &sent(&file, "file-manager", reveal),
                    &NONE
                ),
                Decision::Refuse(words("paired"))
            );
        }
        // No other editor, and no other value.
        for editor in ["vscode", "cursor", "zed", ""] {
            assert!(
                refused(&decide(
                    "shell.openInEditor",
                    &sent(&file, editor, json!(true)),
                    &NONE
                )),
                "{editor}"
            );
        }
        for reveal in [json!(false), json!(null), json!("true"), json!(1)] {
            assert!(
                refused(&decide(
                    "shell.openInEditor",
                    &sent(&file, "file-manager", reveal.clone()),
                    &NONE
                )),
                "{reveal}"
            );
        }
        // Not a file that is there, or not named plainly.
        let mut bad = vec![
            format!("{base_text}/chat/docs"),
            format!("{base_text}/chat/none.md"),
            format!("{base_text}/chat/../outside/secret.txt"),
            format!("{base_text}/chat/./docs/a b.md"),
            format!("{base_text}/chat//docs/a b.md"),
            format!("{file}/"),
            "docs/a b.md".to_string(),
            "~/a.md".to_string(),
            r"\\server\share\a.md".to_string(),
            "//server/share/a.md".to_string(),
        ];
        // A link out of the chat's folder: a junction on Windows, which takes no right to make.
        let link = base.join("chat").join("out");
        #[cfg(windows)]
        {
            let made = std::process::Command::new("cmd")
                .args(["/C", "mklink", "/J"])
                .arg(&link)
                .arg(base.join("outside"))
                .output()
                .unwrap();
            assert!(made.status.success());
            bad.extend([
                format!(r"\\?\{}", file.replace('/', "\\")),
                format!(r"\\.\{}", file.replace('/', "\\")),
                format!("{file}:stream"),
                format!("{file}::$DATA"),
                format!("{file}."),
                format!("{base_text}/chat/docs/NUL"),
            ]);
        }
        #[cfg(unix)]
        std::os::unix::fs::symlink(base.join("outside"), &link).unwrap();
        bad.push(format!("{base_text}/chat/out/secret.txt"));
        let let_through: Vec<&String> = bad.iter().filter(|path| !refused(&show(path))).collect();
        std::fs::remove_dir_all(&base).unwrap();
        assert!(let_through.is_empty(), "{let_through:?}");
    }

    #[test]
    fn a_project_s_favicon_is_a_file_of_its_own() {
        // N3: project.update names no root, so a favicon anywhere on the disk passed with nothing asked.
        let update = |favicon: Value| {
            decide(
                "projects.mutate",
                &json!({ "type": "project.update", "commandId": "c", "projectId": "p", "faviconPath": favicon }),
                &NONE,
            )
        };
        for bad in [
            json!("C:/Users/x/secret.png"),
            json!("/etc/passwd"),
            json!("\\\\server\\share\\a.png"),
            json!("../outside.png"),
            json!("public/../../outside.png"),
            json!("a.png:stream"),
            json!("PROGRA~1/a.png"),
            json!(7),
        ] {
            assert!(refused(&update(bad.clone())), "{bad}");
        }
        for good in [
            json!(null),
            json!("public/favicon.svg"),
            json!("favicon.ico"),
        ] {
            assert_eq!(update(good.clone()), Decision::Pass, "{good}");
        }
        // An icon is no file: it passes as the engine's schema reads it.
        let icon = json!({ "type": "project.update", "commandId": "c", "projectId": "p", "projectIcon": { "kind": "emoji", "emoji": "x" } });
        assert_eq!(decide("projects.mutate", &icon, &NONE), Decision::Pass);
    }

    #[test]
    fn a_folder_is_browsed_only_where_dummyplane_has_folders() {
        // Browsing listed any folder's entries, the disk's root included.
        let root = tempfile::tempdir().unwrap();
        let known = root.path().to_string_lossy().replace('\\', "/");
        std::fs::create_dir_all(root.path().join("src")).unwrap();
        let browse = |payload: Value| decide("filesystem.browse", &payload, &NONE);
        // The folder the path is in, as the disk resolves it, is the app's to judge.
        let Decision::Ask(Ask {
            about: "root",
            path: Some(asked),
            ..
        }) = browse(json!({ "partialPath": format!("{known}/src/ma") }))
        else {
            panic!("an absolute path is asked");
        };
        assert!(asked.replace('\\', "/").ends_with("/src"), "{asked}");
        let Decision::Ask(Ask {
            path: Some(asked), ..
        }) = browse(json!({ "partialPath": "src/", "cwd": known }))
        else {
            panic!("a path under cwd is asked");
        };
        assert!(asked.replace('\\', "/").ends_with("/src"), "{asked}");
        // A path with no folder named, a home folder, a way out of one not on disk: refused.
        for bad in [
            json!({ "partialPath": "src" }),
            json!({ "partialPath": "~/x" }),
            json!({ "partialPath": format!("{known}/no-such/../../dp-not-there-{}/", std::process::id()) }),
        ] {
            assert!(refused(&browse(bad.clone())), "{bad}");
        }
        assert!(refused(&browse(
            json!({ "partialPath": "x", "cwd": known, "more": 1 })
        )));
    }

    #[test]
    fn nested_objects_carry_only_the_fields_weighed_too() {
        // Only top-level keys were listed: a model selection, a dispatch mode, a first message or its context could
        // carry anything the engine's schema took.
        let send = |key: &str, value: Value| {
            let mut send = json!({ "type": "message.dispatch", "commandId": "c", "threadId": "a", "messageId": "m", "text": "x", "attachments": [], "dispatchMode": { "type": "start_immediately" } });
            send[key] = value;
            dispatch(send)
        };
        assert!(refused(&send(
            "dispatchMode",
            json!({ "type": "start_immediately", "explicitQueue": true })
        )));
        assert!(refused(&send(
            "context",
            json!({ "version": 1, "guest": { "name": "x" }, "records": [] })
        )));
        assert!(matches!(
            send("context", json!({ "version": 1, "records": [] })),
            Decision::Ask(_)
        ));
        let switch = json!({ "type": "thread.model-selection.set", "commandId": "c", "threadId": "a", "modelSelection": { "instanceId": "dp-k", "model": "m", "launchArgs": "--x" } });
        assert!(refused(&dispatch(switch)));
        let launch = |message: Value| {
            let launch = json!({ "commandId": "c", "threadId": "t", "projectId": "p", "title": "x", "runtimeMode": "approval-required", "interactionMode": "default", "modelSelection": { "instanceId": "dp-k", "model": "m" }, "workspaceStrategy": { "type": "root" }, "initialMessage": message });
            decide("orchestration.launchThread", &launch, &NONE)
        };
        assert!(matches!(
            launch(json!({ "messageId": "m", "text": "hi", "attachments": [] })),
            Decision::Ask(_)
        ));
        for extra in ["senderThreadId", "outputSchema", "scheduledTaskId"] {
            let mut message = json!({ "messageId": "m", "text": "hi", "attachments": [] });
            message[extra] = json!("x");
            assert!(refused(&launch(message)), "{extra}");
        }
        // And in what the app answers.
        let answered = json!({ "threadId": "t", "modelSelection": { "instanceId": "dp-k", "model": "m", "extra": 1 }, "workspaceStrategy": { "type": "root" } });
        assert!(check_answered("orchestration.launchThread", &answered).is_err());
        // An asset of an imported thread with no card: held as any read of it (F10).
        let asset = json!({ "resource": { "type": "media-file", "threadId": "import:claudeAgent:s", "path": "a.png" } });
        assert!(matches!(
            decide("assets.createUrl", &asset, &NONE),
            Decision::Ask(Ask {
                about: "imported",
                ..
            })
        ));
    }

    #[test]
    fn a_queued_turn_keeps_its_model() {
        // F8: a queued turn put on a plain instance, past the kit rule.
        let edit = json!({ "type": "queued-run.edit", "commandId": "c", "threadId": "a", "runId": "r", "text": "x", "modelSelection": { "instanceId": "claudeAgent" } });
        assert!(refused(&dispatch(edit)));
        let text = json!({ "type": "queued-run.edit", "commandId": "c", "threadId": "a", "runId": "r", "text": "x" });
        assert!(matches!(
            dispatch(text),
            Decision::Ask(Ask { about: "aside", .. })
        ));
    }

    #[test]
    fn an_imported_thread_with_no_card_is_neither_read_nor_written() {
        // F10 and F2: another session's conversation, as the engine took it.
        let import = "import:claudeAgent:s";
        for tag in [
            "orchestration.getTurnItem",
            "orchestration.searchThread",
            "orchestration.getFullThreadDiff",
        ] {
            assert!(
                matches!(
                    decide(tag, &json!({ "threadId": import }), &NONE),
                    Decision::Ask(Ask {
                        about: "imported",
                        ..
                    })
                ),
                "{tag}"
            );
            assert_eq!(
                decide(
                    tag,
                    &json!({ "threadId": import }),
                    &Bound(&["import:claudeAgent:s"])
                ),
                Decision::Pass,
                "{tag}"
            );
        }
        for command in [
            json!({ "type": "thread.settle", "commandId": "c", "threadId": import }),
            json!({ "type": "run.interrupt", "commandId": "c", "threadId": import, "runId": "r" }),
            json!({ "type": "thread.metadata.update", "commandId": "c", "threadId": import, "title": "x" }),
        ] {
            assert_eq!(
                dispatch(command.clone()),
                Decision::Refuse(words("import-first")),
                "{command}"
            );
        }
        let send = json!({ "type": "message.dispatch", "commandId": "c", "threadId": "a", "messageId": "m", "text": "x", "attachments": [], "dispatchMode": { "type": "start_immediately" }, "sourcePlanRef": { "threadId": import, "planId": "p" } });
        assert_eq!(dispatch(send), Decision::Refuse(words("import-first")));
    }

    #[test]
    fn a_send_is_the_person_s_from_this_page() {
        let send = |extra: Value| {
            let mut send = json!({ "type": "message.dispatch", "commandId": "c", "threadId": "a", "messageId": "m", "text": "x", "attachments": [], "dispatchMode": { "type": "start_immediately" }, "createdBy": "user", "creationSource": "web" });
            for (key, value) in extra.as_object().unwrap() {
                send[key] = value.clone();
            }
            dispatch(send)
        };
        assert!(matches!(
            send(json!({})),
            Decision::Ask(Ask { about: "send", .. })
        ));
        assert!(refused(&send(json!({ "createdBy": "agent" }))));
        assert!(refused(&send(json!({ "creationSource": "mcp" }))));
        assert!(refused(&send(json!({ "senderThreadId": "b" }))));
        assert!(refused(&send(json!({ "outputSchema": {} }))));
        assert!(refused(&send(
            json!({ "dispatchMode": { "type": "defer_start", "workspaceStrategy": { "type": "worktree", "baseRef": "main" } } })
        )));
        assert!(refused(&send(
            json!({ "dispatchMode": { "type": "defer_start", "workspaceStrategy": { "type": "existing_worktree", "worktreePath": "C:/x" } } })
        )));
    }

    #[test]
    fn every_command_that_is_not_refused_names_its_fields() {
        for (kind, class) in &table().commands {
            if *class != Class::Refuse {
                assert!(
                    table().command_fields.contains_key(kind),
                    "{kind} has no fields"
                );
            }
        }
        for (tag, class) in &table().rpc {
            if *class == Class::Gate
                && !tag.starts_with("preview.")
                && !matches!(
                    tag.as_str(),
                    "orchestration.dispatchCommand"
                        | "orchestration.subscribeThread"
                        | "orchestration.getThreadProjection"
                        | "projects.mutate"
                )
            {
                assert!(table().rpc_fields.contains_key(tag), "{tag} has no fields");
            }
        }
    }
}
