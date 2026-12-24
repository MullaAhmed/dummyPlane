//! What the cleanup keeps in the app's data folder: one line per removal (`worktree-cleanup.jsonl`), and per project
//! when it first looked and last ran (`worktree-cleanup.json`). Neither is in a repository.

use std::collections::BTreeMap;
use std::io::Write;
use std::path::Path;

use serde::{Deserialize, Serialize};

pub const LOG: &str = "worktree-cleanup.jsonl";
pub const STATE: &str = "worktree-cleanup.json";

/// What went: a whole worktree, or only its build output.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum What {
    Worktree,
    Build,
}

/// Who started the run.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Trigger {
    /// The hourly run, or the one after the start.
    Timer,
    /// The run the drive running low started.
    LowDrive,
    /// The person's "Clean up now" or "Free … safely".
    Button,
    /// A removal an app closed in the middle of, finished at the next start.
    Restart,
}

/// One removal, as the log keeps it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Gone {
    /// Seconds since 1970.
    pub at: u64,
    pub trigger: Trigger,
    pub project: String,
    pub name: String,
    pub path: String,
    pub branch: Option<String>,
    pub head: Option<String>,
    pub base: Option<String>,
    pub what: What,
    /// For build output, the folders that went, from the worktree's root.
    #[serde(default)]
    pub folders: Vec<String>,
    pub bytes: u64,
    /// False when nothing was ever committed on its branch: it is not called merged.
    #[serde(default = "committed_by_default")]
    pub committed: bool,
}

fn committed_by_default() -> bool {
    true
}

/// A project as the cleanup remembers it.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    /// When the cleanup first looked at it: it only looks during its first day.
    pub first_seen: u64,
    pub last_run: u64,
    /// What the last run did, in a line ("1 removed · 2 build outputs · 16.3 GB freed · 6 kept").
    #[serde(default)]
    pub last_words: String,
}

/// The version of the rules the state was written under. A state of another (an earlier test build of this cleanup,
/// which knew no version) forgets its projects: each gets its first look again, which removes nothing.
pub const STATE_VERSION: u32 = 2;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct State {
    /// Missing in a state written before versions: 0.
    #[serde(default)]
    pub version: u32,
    #[serde(default)]
    pub projects: BTreeMap<String, Project>,
    /// The cleanup's settings were once read from the app's: missing later, they are lost, and the runs only look.
    #[serde(default)]
    pub rules_seen: bool,
}

impl Default for State {
    fn default() -> Self {
        State {
            version: STATE_VERSION,
            projects: BTreeMap::new(),
            rules_seen: false,
        }
    }
}

/// A project's key: its folder, one kind of slash, any case.
pub fn key(root: &Path) -> String {
    root.to_string_lossy()
        .replace('\\', "/")
        .trim_end_matches('/')
        .to_lowercase()
}

pub fn read_state(data: &Path) -> State {
    let mut state: State = std::fs::read_to_string(data.join(STATE))
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default();
    if state.version != STATE_VERSION {
        state.projects.clear();
        state.version = STATE_VERSION;
    }
    state
}

/// Written whole beside, then renamed in place: never half a file.
pub fn write_state(data: &Path, state: &State) -> Result<(), String> {
    std::fs::create_dir_all(data).map_err(|err| err.to_string())?;
    let text = serde_json::to_string_pretty(state).map_err(|err| err.to_string())?;
    let beside = data.join(format!("{STATE}.new"));
    std::fs::write(&beside, text).map_err(|err| err.to_string())?;
    std::fs::rename(&beside, data.join(STATE)).map_err(|err| err.to_string())
}

pub fn append(data: &Path, gone: &Gone) -> Result<(), String> {
    std::fs::create_dir_all(data).map_err(|err| err.to_string())?;
    let line = serde_json::to_string(gone).map_err(|err| err.to_string())?;
    let mut file = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(data.join(LOG))
        .map_err(|err| err.to_string())?;
    writeln!(file, "{line}").map_err(|err| err.to_string())
}

/// The removals of the project `root` since `since`, the newest first. A line that cannot be read is skipped.
pub fn gone_since(data: &Path, root: &Path, since: u64) -> Vec<Gone> {
    let project = key(root);
    let Ok(text) = std::fs::read_to_string(data.join(LOG)) else {
        return Vec::new();
    };
    let mut found: Vec<Gone> = text
        .lines()
        .filter_map(|line| serde_json::from_str::<Gone>(line).ok())
        .filter(|gone| key(Path::new(&gone.project)) == project && gone.at >= since)
        .collect();
    found.sort_by_key(|gone| std::cmp::Reverse(gone.at));
    found
}
