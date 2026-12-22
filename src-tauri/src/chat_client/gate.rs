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
use std::path::{Component, Path, PathBuf};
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
}

/// What the proxy knows of the app's chats, for the rules it applies alone.
pub trait Chats {
    /// The thread is a chat a canvas card shows.
    fn bound(&self, thread_id: &str) -> bool;
}

pub const IMPORT_PREFIX: &str = "import:";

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

/// Folders no file is written under from the client: an agent's settings, hooks and skills, dummyPlane's own, git's.
const SETTINGS_FOLDERS: [&str; 4] = [".claude", ".codex", ".dummyplane", ".git"];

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
            "dummyPlane makes worktrees itself: open a new chat in a worktree from the canvas."
                .into()
        }
        "reuse" => "A chat goes on from its own thread: open it from its card.".into(),
        "import-first" => {
            "Open this conversation in dummyPlane first: it is set up there before it runs.".into()
        }
        "settings-file" => {
            "dummyPlane does not write an agent's settings from here: edit them in dummyPlane."
                .into()
        }
        "outside" => "This file is outside the project.".into(),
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

/// Every thread a payload names.
fn threads_named(payload: &Value) -> Vec<&str> {
    let mut ids: Vec<&str> = THREAD_FIELDS
        .iter()
        .filter_map(|f| text(payload, f))
        .collect();
    if let Some(Value::Array(list)) = payload.get("threadIds") {
        ids.extend(list.iter().filter_map(Value::as_str));
    }
    if let Some(id) = payload
        .pointer("/sourcePlanRef/threadId")
        .and_then(Value::as_str)
    {
        ids.push(id);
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
    fixed_rules(tag, payload, true)
}

/// A file the client writes: under `root`, by a path with no way out of it (`..`, a drive, a stream, a short name),
/// never under an agent's settings, checked again on the disk as it resolves (a link, a junction, another case).
/// Returns the file as resolved.
pub fn file_inside(root: &str, relative: &str) -> Result<PathBuf, String> {
    let parts: Vec<&str> = relative
        .split(['/', '\\'])
        .filter(|p| !p.is_empty())
        .collect();
    let settings = |name: &str| {
        let name = name.trim_end_matches(['.', ' ']).to_ascii_lowercase();
        SETTINGS_FOLDERS.contains(&name.as_str())
    };
    for part in &parts {
        if *part == ".."
            || *part == "."
            || part.contains(':')
            || part.contains('~')
            || part.ends_with('.')
            || part.ends_with(' ')
        {
            return Err(words("outside"));
        }
        if settings(part) {
            return Err(words("settings-file"));
        }
    }
    if parts.is_empty() || relative.starts_with(['/', '\\']) {
        return Err(words("outside"));
    }
    let base = std::fs::canonicalize(root).map_err(|_| words("outside"))?;
    let file = parts.iter().fold(base.clone(), |acc, p| acc.join(p));
    // The deepest part that is on disk, as the disk names it: what a link or a junction leads to.
    let mut existing = file.as_path();
    while !existing.exists() {
        existing = existing.parent().ok_or_else(|| words("outside"))?;
    }
    let resolved = std::fs::canonicalize(existing).map_err(|_| words("outside"))?;
    let rest = file.strip_prefix(existing).unwrap_or(Path::new(""));
    let resolved = resolved.join(rest);
    let below = resolved.strip_prefix(&base).map_err(|_| words("outside"))?;
    if below.components().any(|c| match c {
        Component::Normal(name) => settings(&name.to_string_lossy()),
        _ => true,
    }) {
        return Err(words("settings-file"));
    }
    Ok(resolved)
}

/// A folder the client names (a project's root, an editor's target), as the disk resolves it; itself when it is not
/// on disk (the app then finds it among none of its own).
fn resolved(path: &str) -> String {
    std::fs::canonicalize(path)
        .map(|p| p.to_string_lossy().trim_start_matches(r"\\?\").to_string())
        .unwrap_or_else(|_| path.to_string())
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
        })
    };
    let class = class_of_rpc(tag);
    if class == Class::Refuse {
        return Decision::Refuse(words(tag));
    }
    if let Err(why) = only_fields(payload, table().rpc_fields.get(tag)) {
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
            if class_of_command(kind) == Class::Pass {
                return Decision::Pass;
            }
            let bound = thread.as_deref().is_some_and(|id| chats.bound(id));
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
            match text(payload, "workspaceRoot") {
                // A project only at a folder the app knows (no project, no write, at any other).
                Some(root) => root_ask(tag, resolved(root)),
                None if kind == "project.update" => Decision::Pass,
                None => Decision::Refuse(words("outside")),
            }
        }
        "projects.writeFile" => {
            let (Some(root), Some(relative)) =
                (text(payload, "cwd"), text(payload, "relativePath"))
            else {
                return Decision::Refuse(words("outside"));
            };
            match file_inside(root, relative) {
                Ok(file) => root_ask(
                    tag,
                    file.to_string_lossy()
                        .trim_start_matches(r"\\?\")
                        .to_string(),
                ),
                Err(why) => Decision::Refuse(why),
            }
        }
        "shell.openInEditor" => {
            let Some(target) = text(payload, "cwd") else {
                return Decision::Refuse(words("outside"));
            };
            // The file manager opens what it is given: a program would run. Only a folder.
            if text(payload, "editor") == Some("file-manager") && !Path::new(target).is_dir() {
                return Decision::Refuse(words("outside"));
            }
            root_ask(tag, resolved(target))
        }
        // Closing a page, or the server it shows, is never held back.
        "preview.close" | "preview.stopLocalServer" => Decision::Pass,
        _ if tag.starts_with("preview.") => ask("browser", None),
        _ => Decision::Refuse(words(tag)),
    }
}

/// The app is asked whether `path` is (or is inside) a folder of its own: a project's, a workspace's, a chat's.
fn root_ask(tag: &str, path: String) -> Decision {
    Decision::Ask(Ask {
        tag: tag.to_string(),
        command: None,
        thread_id: None,
        about: "root",
        path: Some(path),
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
        assert_eq!(
            decide("orchestration.dispatchCommand", &rename, &NONE),
            Decision::Pass
        );
    }

    #[test]
    fn a_chat_with_a_card_is_grouped_on_the_canvas_only() {
        let group = json!({ "type": "thread.group.set", "threadId": "a", "group": { "id": "g", "name": "G" } });
        assert_eq!(
            decide("orchestration.dispatchCommand", &group, &Bound(&["a"])),
            Decision::Refuse(words("group-bound"))
        );
        assert_eq!(
            decide("orchestration.dispatchCommand", &group, &NONE),
            Decision::Pass
        );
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
    fn cloud_settings_logins_and_handoffs_are_refused() {
        for tag in [
            "server.updateSettings",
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
        assert_eq!(dispatch(title), Decision::Pass);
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
    fn a_file_is_written_inside_the_project_and_never_under_an_agent_s_settings() {
        // F5: `.claude/settings.json` hooks, a skill's add-on: a command at the next start.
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
        assert!(matches!(
            write("src/main.ts"),
            Decision::Ask(Ask { about: "root", .. })
        ));
        assert!(matches!(
            write("new/folder/file.md"),
            Decision::Ask(Ask { about: "root", .. })
        ));
        for bad in [
            ".claude/settings.json",
            ".CLAUDE/settings.json",
            "src/../.claude/settings.json",
            ".claude./settings.json",
            "x/.codex/config.toml",
            ".dummyplane/memory/a.md",
            ".git/hooks/pre-commit",
            "CLAUDE~1/settings.json",
            "file.txt:stream",
            "../outside.txt",
            "/abs.txt",
            "C:/abs.txt",
        ] {
            assert!(refused(&write(bad)), "{bad}");
        }
        assert!(refused(&decide(
            "projects.writeFile",
            &json!({ "cwd": root_path, "relativePath": "a", "contents": "x", "mode": 7 }),
            &NONE
        )));
    }

    #[cfg(windows)]
    #[test]
    fn a_junction_into_an_agent_s_settings_is_refused() {
        let root = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(root.path().join(".claude")).unwrap();
        let link = root.path().join("innocent");
        let made = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(&link)
            .arg(root.path().join(".claude"))
            .output()
            .is_ok_and(|o| o.status.success());
        assert!(made, "a junction needs no rights");
        assert_eq!(
            file_inside(&root.path().to_string_lossy(), "innocent/settings.json"),
            Err(words("settings-file"))
        );
    }

    #[test]
    fn a_queued_turn_keeps_its_model() {
        // F8: a queued turn put on a plain instance, past the kit rule.
        let edit = json!({ "type": "queued-run.edit", "commandId": "c", "threadId": "a", "runId": "r", "text": "x", "modelSelection": { "instanceId": "claudeAgent" } });
        assert!(refused(&dispatch(edit)));
        let text = json!({ "type": "queued-run.edit", "commandId": "c", "threadId": "a", "runId": "r", "text": "x" });
        assert_eq!(dispatch(text), Decision::Pass);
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
