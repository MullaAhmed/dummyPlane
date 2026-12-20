//! Who uses a worktree. What only the interface knows (`Known`) adds to what the app saved, which is read here: every
//! node of every project, and every project's own folder.

use std::path::Path;

use serde_json::Value;

use super::{Known, Saved};
use crate::worktrees::safe::{git, inside, native};

/// Someone who uses a folder or a branch: a worktree they stand in is not offered.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Holder {
    /// As the person is told.
    pub who: String,
    pub folders: Vec<String>,
    pub branch: Option<String>,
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

/// Who uses the worktree at `path` on `branch`, by name.
pub fn used_by(path: &Path, branch: Option<&str>, holders: &[Holder]) -> Vec<String> {
    let worktree = real(path);
    let worktree = Path::new(&worktree);
    let mut by: Vec<String> = Vec::new();
    for holder in holders {
        let in_it = holder
            .folders
            .iter()
            .any(|folder| inside(&real(Path::new(folder)), worktree));
        let on_it = branch.is_some() && holder.branch.as_deref() == branch;
        if (in_it || on_it) && !by.contains(&holder.who) {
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
        }));
        holders.push(Holder {
            who,
            folders,
            branch: None,
        });
    }
    holders.extend(known.chats.iter().flatten().map(|chat| Holder {
        who: chat.title.clone(),
        folders: chat.worktree_path.iter().cloned().collect(),
        branch: chat.branch.clone(),
    }));
    holders
}

/// The node that had this worktree made (`make_worktree`), while the app still has it: an agent works in it from a
/// folder that says nothing of it.
pub(super) fn maker(worktree: &Path, saved: &Saved) -> Option<String> {
    let record = git(worktree, &["rev-parse", "--absolute-git-dir"]).ok()?;
    let id = std::fs::read_to_string(native(&record).join(crate::mission::MADE_BY)).ok()?;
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
