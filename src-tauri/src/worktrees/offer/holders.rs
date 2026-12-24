//! Who uses a worktree. What only the interface knows (`Known`) adds to what the app saved, which is read here: every
//! node of every project, and every project's own folder.

use std::path::Path;

use serde_json::Value;

use super::{Known, Open, Saved};
use crate::worktrees::safe::inside;

/// Someone who uses a folder or a branch: a worktree they stand in is not offered.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Holder {
    /// As the person is told.
    pub who: String,
    pub folders: Vec<String>,
    pub branch: Option<String>,
    /// What it was told: a worktree's path in it names where it was sent to work.
    pub told: Vec<String>,
}

/// A folder as it really is, through links and short names, where it exists.
fn real(folder: &Path) -> String {
    let shown = |path: &Path| path.to_string_lossy().into_owned();
    match std::fs::canonicalize(folder) {
        Ok(path) => {
            let path = shown(&path);
            path.strip_prefix(r"\\?\")
                .map(str::to_string)
                .unwrap_or(path)
        }
        Err(_) => shown(folder),
    }
}

/// A path as it is compared: one kind of slash, any case.
fn plain(text: &str) -> String {
    text.replace('\\', "/").to_lowercase()
}

/// Whether `text` names the folder `path` (`plain`, both), and not one whose name only starts the same; as
/// written by Windows or by Git Bash (`/d/code` for `d:/code`).
fn names(text: &str, path: &str) -> bool {
    let bash = path
        .split_once(":/")
        .map(|(drive, rest)| format!("/{drive}/{rest}"));
    std::iter::once(path).chain(bash.as_deref()).any(|path| {
        text.match_indices(path).any(|(at, _)| {
            let after = text[at + path.len()..].chars().next();
            !after.is_some_and(|c| c.is_alphanumeric() || c == '-' || c == '_')
        })
    })
}

/// Who uses the worktree at `path` on `branch`, by name.
pub fn used_by(path: &Path, branch: Option<&str>, holders: &[Holder]) -> Vec<String> {
    let named = plain(&path.to_string_lossy());
    let named = named.trim_end_matches('/');
    let worktree = real(path);
    let worktree = Path::new(&worktree);
    let mut by: Vec<String> = Vec::new();
    for holder in holders {
        let in_it = holder
            .folders
            .iter()
            .any(|folder| inside(&real(Path::new(folder)), worktree));
        let on_it = branch.is_some() && holder.branch.as_deref() == branch;
        let sent = holder.told.iter().any(|text| names(&plain(text), named));
        if (in_it || on_it || sent) && !by.contains(&holder.who) {
            by.push(holder.who.clone());
        }
    }
    by
}

fn name_of(payload: &Value) -> String {
    ["name", "title"]
        .iter()
        .find_map(|key| payload[key].as_str().filter(|name| !name.is_empty()))
        .unwrap_or("an agent")
        .to_string()
}

/// Every text of an agent's or a mission's payload. A note's, a board's or an output's mention sends nobody anywhere.
fn texts(value: &Value, all: &mut Vec<String>) {
    match value {
        Value::String(text) => all.push(text.clone()),
        Value::Array(items) => items.iter().for_each(|item| texts(item, all)),
        Value::Object(fields) => fields.values().for_each(|item| texts(item, all)),
        _ => {}
    }
}

/// Every folder and branch a node's payload names, wherever it keeps them.
fn names_in(value: &Value, key: &str, folders: &mut Vec<String>, branches: &mut Vec<String>) {
    match value {
        Value::String(text) if key.to_ascii_lowercase().contains("branch") => {
            branches.push(text.clone());
        }
        // A whole path: a long text is an output's or a note's, a relative one names no folder here.
        Value::String(text)
            if text.len() < 1000
                && (text.starts_with(['/', '\\']) || Path::new(text).is_absolute()) =>
        {
            folders.push(text.clone());
        }
        Value::Array(items) => {
            for item in items {
                names_in(item, key, folders, branches);
            }
        }
        Value::Object(fields) => {
            for (key, item) in fields {
                names_in(item, key, folders, branches);
            }
        }
        _ => {}
    }
}

pub(super) fn holders(known: &Known, saved: &Saved) -> Vec<Holder> {
    let mut holders: Vec<Holder> = saved
        .projects
        .iter()
        .map(|(name, folder)| Holder {
            who: format!("the project {name}"),
            folders: vec![folder.clone()],
            branch: None,
            told: Vec::new(),
        })
        .collect();
    for (_, payload) in &saved.nodes {
        let Ok(payload) = serde_json::from_str::<Value>(payload) else {
            continue;
        };
        let (mut folders, mut branches) = (Vec::new(), Vec::new());
        names_in(&payload, "", &mut folders, &mut branches);
        let who = name_of(&payload);
        holders.extend(branches.into_iter().map(|branch| Holder {
            who: who.clone(),
            folders: Vec::new(),
            branch: Some(branch),
            told: Vec::new(),
        }));
        let mut told = Vec::new();
        if payload["cwd"].is_string() || payload["mission"].is_object() {
            texts(&payload, &mut told);
        }
        holders.push(Holder {
            who,
            folders,
            branch: None,
            told,
        });
    }
    holders.extend(known.chats.iter().flatten().map(|chat| {
        Holder {
            who: chat.title.clone(),
            folders: chat
                .worktree_path
                .iter()
                .chain(chat.root.iter())
                .cloned()
                .collect(),
            branch: chat.branch.clone(),
            told: Vec::new(),
        }
    }));
    holders.extend(known.open.iter().map(|open| Holder {
        who: open.who.clone(),
        folders: vec![open.folder.clone()],
        branch: None,
        told: Vec::new(),
    }));
    holders
}

/// The node that had this worktree made (`make_worktree`), while the app still has it: an agent works in it from a
/// folder that says nothing of it.
pub(super) fn maker(record: &Path, saved: &Saved, open: &[Open]) -> Option<String> {
    let id = std::fs::read_to_string(record.join(crate::mission::MADE_BY)).ok()?;
    if let Some(open) = open.iter().find(|open| open.node == id.trim()) {
        return Some(open.who.clone());
    }
    let (_, payload) = saved.nodes.iter().find(|(node, _)| *node == id.trim())?;
    Some(name_of(
        &serde_json::from_str(payload).unwrap_or(Value::Null),
    ))
}

/// Whether the app holds a chat of the engine's: without the engine's list, who it works with is unknown.
pub(super) fn any_engine_chat(saved: &Saved) -> bool {
    saved.nodes.iter().any(|(_, payload)| {
        serde_json::from_str::<Value>(payload).is_ok_and(|payload| payload["engine"].is_object())
    })
}
