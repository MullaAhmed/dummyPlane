//! A project's Claude Code settings without what waits in them (docs/design/library.md, "Holding a setting never makes an
//! agent freer"). A start where a setting waits reads none of the project's files, so the rest goes with it, in the app's
//! own `--settings`: every rule that denies or asks, approved or not, the approved hooks, the model. Only what has the shape
//! Claude Code wants of it (`agents::claude_shape`): the app's own hooks and rules are in that file.

use std::path::Path;

use serde_json::{Map, Value, json};

use super::fingerprint::sha256;
use super::settings::{CLAUDE, canonical, looseness, restriction};
use crate::agents::claude_shape::{self, sift};

/// The tools whose rules name a file: a path of theirs that starts with one `/` is read from the folder of the settings.
const FILE_TOOLS: [&str; 7] = [
    "Read",
    "Edit",
    "Write",
    "MultiEdit",
    "NotebookEdit",
    "Glob",
    "Grep",
];

/// A rule of a project's settings as it must read in another file: `Read(/a)` there is the project's `a`, and nothing at all
/// in `--settings` (tried on Claude Code 2.1.353).
fn anywhere(rule: &Value, root: &str) -> Value {
    let moved = rule.as_str().and_then(|rule| {
        let (tool, rest) = rule.split_once('(')?;
        let path = rest.strip_prefix('/')?;
        (FILE_TOOLS.contains(&tool) && !path.starts_with('/'))
            .then(|| format!("{tool}({root}/{path}"))
    });
    moved.map_or_else(|| rule.clone(), Value::String)
}

/// A folder as a permission rule names it from anywhere: `//c/work/project`.
fn rule_root(folder: &Path) -> String {
    let path = folder.to_string_lossy().replace('\\', "/");
    let path = path.trim_end_matches('/');
    match path.split_once(':') {
        Some((drive, rest)) if drive.len() == 1 => {
            format!("//{}{rest}", drive.to_ascii_lowercase())
        }
        _ => format!("/{path}"),
    }
}

/// A sandbox whose relative paths name the folder of the settings, wherever it is read.
fn sandbox_anywhere(mut sandbox: Value, folder: &Path) -> Value {
    let lists = sandbox
        .get_mut("filesystem")
        .and_then(Value::as_object_mut)
        .into_iter()
        .flat_map(|lists| lists.values_mut())
        .filter_map(Value::as_array_mut);
    for path in lists.flatten() {
        if let Some(there) = path.as_str().filter(|path| !path.starts_with(['/', '~'])) {
            let there = there.trim_start_matches("./");
            *path = json!(folder.join(there).to_string_lossy().replace('\\', "/"));
        }
    }
    sandbox
}

/// How a file is carried.
pub struct Carry<'a> {
    /// This PC's own `settings.local.json`, whose permissions are the user's answers.
    pub local: bool,
    /// The folder the file is of.
    pub folder: &'a Path,
    /// The mode of the user's own settings: what their agent has without the project's.
    pub own_mode: Option<&'a str>,
    /// Whether an entry does not wait, by its place and digest.
    pub stands: &'a dyn Fn(&str, &str) -> bool,
}

/// What goes on of a file, and the places (`permissions.deny`) of what does not for its shape alone: words somebody else
/// wrote. None when the file does not read as settings.
pub fn carried(bytes: &[u8], how: &Carry) -> Option<(Value, Vec<String>)> {
    let text = std::str::from_utf8(bytes).ok()?;
    let text = text.trim_start_matches('\u{feff}');
    if text.trim().is_empty() {
        return Some((json!({}), Vec::new()));
    }
    let mut odd = Vec::new();
    let Value::Object(map) = serde_json::from_str(text).ok()? else {
        return None;
    };
    let root = rule_root(how.folder);
    let own_mode = how.own_mode.map_or(0, looseness);
    let stands =
        |place: &str, value: &Value| (how.stands)(place, &sha256(canonical(value).as_bytes()));
    let mut kept = Map::new();
    for (key, value) in &map {
        let now = match (key.as_str(), value) {
            // The app's own say on hooks stands (`agents::claude_settings`). The subagent a session runs as is one of the
            // project's, and none of those is loaded.
            ("$schema" | "disableAllHooks" | "agent", _) => None,
            ("permissions", Value::Object(rules)) => {
                let mut less = Map::new();
                for (kind, rules) in rules {
                    let place = format!("permissions.{kind}");
                    let now = match (kind.as_str(), rules) {
                        ("deny" | "ask" | "allow", Value::Array(rules)) => {
                            let free = kind != "allow" || how.local;
                            let rules = rules.iter().filter(|rule| free || stands(&place, rule));
                            Some(Value::Array(
                                rules.map(|rule| anywhere(rule, &root)).collect(),
                            ))
                        }
                        ("additionalDirectories", Value::Array(_)) if how.local => {
                            Some(rules.clone())
                        }
                        ("additionalDirectories", Value::Array(folders)) => Some(Value::Array(
                            folders
                                .iter()
                                .filter(|one| stands(&place, one))
                                .cloned()
                                .collect(),
                        )),
                        ("disableBypassPermissionsMode" | "disableAutoMode", _) => {
                            Some(rules.clone())
                        }
                        // One that waits too, where the user's own would let more through.
                        ("defaultMode", Value::String(mode)) if looseness(mode) <= own_mode => {
                            Some(rules.clone())
                        }
                        _ => stands(&place, rules).then(|| rules.clone()),
                    };
                    less.extend(now.map(|now| (kind.clone(), now)));
                }
                Some(Value::Object(less))
            }
            ("hooks", Value::Object(events)) => Some(hooks_that_stand(events, &stands)),
            (_, value) if CLAUDE.harmless.contains(&key.as_str()) => Some(value.clone()),
            (_, Value::Object(entries)) if CLAUDE.each.iter().any(|(name, _)| name == key) => {
                let entries = entries.iter().filter(|(name, one)| {
                    // A plugin turned off takes something away.
                    (key == "enabledPlugins" && **one == Value::Bool(false))
                        || stands(&format!("{key}.{name}"), one)
                });
                Some(Value::Object(
                    entries
                        .map(|(name, one)| (name.clone(), one.clone()))
                        .collect(),
                ))
            }
            // Approved, and not as Claude Code wants it: what it only takes away still goes on.
            ("sandbox", value)
                if stands(key, value) && !sift(key, &mut value.clone(), &mut odd) =>
            {
                restriction(key, value)
            }
            (_, value) if stands(key, value) => Some(value.clone()),
            (_, value) => restriction(key, value),
        };
        let now = match now {
            Some(sandbox) if key == "sandbox" => Some(sandbox_anywhere(sandbox, how.folder)),
            now => now,
        };
        kept.extend(now.map(|now| (key.clone(), now)));
    }
    let mut kept = Value::Object(kept);
    odd.extend(claude_shape::sifted(&mut kept));
    odd.dedup();
    Some((kept, odd))
}

/// Each event with the handlers that stand, in their groups.
fn hooks_that_stand(events: &Map<String, Value>, stands: &dyn Fn(&str, &Value) -> bool) -> Value {
    let mut kept = Map::new();
    for (event, groups) in events {
        let place = format!("hooks.{event}");
        let mut left = Vec::new();
        for group in groups.as_array().into_iter().flatten() {
            let Some(Value::Array(handlers)) = group.get("hooks") else {
                if stands(&place, group) {
                    left.push(group.clone());
                }
                continue;
            };
            let mut around = group.clone();
            if let Some(map) = around.as_object_mut() {
                map.remove("hooks");
            }
            let handlers: Vec<Value> = handlers
                .iter()
                .filter(|one| stands(&place, &json!({ "group": around, "handler": one })))
                .cloned()
                .collect();
            if !handlers.is_empty() {
                around["hooks"] = Value::Array(handlers);
                left.push(around);
            }
        }
        if !left.is_empty() {
            kept.insert(event.clone(), Value::Array(left));
        }
    }
    Value::Object(kept)
}

/// `over` laid on `under`, as Claude Code lays one settings file on another: lists joined, the rest `over`'s.
pub fn laid_over(under: Value, over: &Value) -> Value {
    match (under, over) {
        (Value::Object(mut under), Value::Object(over)) => {
            for (key, value) in over {
                let now = match under.remove(key) {
                    Some(there) => laid_over(there, value),
                    None => value.clone(),
                };
                under.insert(key.clone(), now);
            }
            Value::Object(under)
        }
        (Value::Array(mut under), Value::Array(over)) => {
            let more = over.iter().filter(|one| !under.contains(one)).cloned();
            let more: Vec<Value> = more.collect();
            under.extend(more);
            Value::Array(under)
        }
        (_, over) => over.clone(),
    }
}
