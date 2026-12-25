//! The temporary files of a project's agents: `.scratch` in the folder where they work (`home`), one folder in it per
//! agent or task, so that they can be found and removed (Settings › Worktrees) instead of being strewn over the disk.
//!
//! Every agent is told to make its own there (`prompts::with_scratch`). Which agents used a folder is read from their
//! calls as the hooks hear them (`note`), and kept beside the folders (`USED_FILE`): one at work keeps its own.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant, SystemTime};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::home;
use super::offer::files::size;
use super::safe::{is_real_dir, same_folder, trash_in};
use crate::sync::lock;

/// The folder of the temporary files, beside the worktrees.
pub const SCRATCH: &str = ".scratch";

/// Which agents (their nodes) used each folder.
const USED_FILE: &str = ".used-by.json";

/// How long the sizes of one list may take.
const SIZING: Duration = Duration::from_secs(20);

/// A folder changed this lately may be in use by an agent whose calls are not heard (a CLI with no hooks).
const FRESH: Duration = Duration::from_secs(10 * 60);

/// Where the agents of the project at `project` put their temporary files.
pub fn root_of(project: &Path) -> PathBuf {
    home::home(&home::project_of(project)).join(SCRATCH)
}

/// The same, made: an agent that may write there needs it to be there when it starts.
pub fn ready(project: &Path) -> Result<PathBuf, String> {
    let root = root_of(project);
    home::ready(root.parent().ok_or("no folder")?)?;
    let failed = |err: std::io::Error| format!("{} could not be made: {err}", root.display());
    std::fs::create_dir_all(&root).map_err(failed)?;
    if !is_real_dir(&root) {
        return Err(format!("{} is a link to another folder", root.display()));
    }
    // Git never comes this far (the folder above ignores all of it), but the search tools agents use read these files
    // too: without this one they would find nothing in an agent's own logs.
    let search = root.join(".gitignore");
    if std::fs::symlink_metadata(&search).is_err() {
        std::fs::write(&search, "!*\n").map_err(failed)?;
    }
    Ok(root)
}

/// `ready`, for a session that starts in `cwd`, of the project `project` when the app knows it. None in no project, where
/// it cannot be made, and in the home folder, a repository of settings: a launch is never refused for it.
pub fn for_launch(project: Option<&Path>, cwd: &Path) -> Option<PathBuf> {
    let main = match project {
        Some(project) => home::project_of(project),
        None => cwd
            .ancestors()
            .any(|at| at.join(".git").exists())
            .then(|| home::project_of(cwd))?,
    };
    if home::key(&main) == home::key(&crate::commands::agents::user_home()) {
        return None;
    }
    ready(&main)
        .inspect_err(|err| log::warn!("no scratch folder for {}: {err}", cwd.display()))
        .ok()
}

type Used = BTreeMap<String, BTreeSet<String>>;

/// By scratch root (`home::key`): read once, then as this app changed it.
static USED: LazyLock<Mutex<HashMap<String, Used>>> = LazyLock::new(Default::default);

fn read_used(root: &Path) -> Used {
    std::fs::read_to_string(root.join(USED_FILE))
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

fn used(root: &Path) -> Used {
    lock(&USED)
        .entry(home::key(root))
        .or_insert_with(|| read_used(root))
        .clone()
}

/// The folders of `root` that `text` names, whatever the slashes and as Git Bash writes a drive.
fn named_in(text: &str, root: &Path) -> BTreeSet<String> {
    // A path in the JSON of a call has its backslashes doubled.
    let plain = |text: &str| {
        text.replace("\\\\", "/")
            .replace('\\', "/")
            .to_ascii_lowercase()
    };
    let text = plain(text);
    let root = plain(&root.to_string_lossy());
    let bash = root
        .split_once(":/")
        .map(|(drive, rest)| format!("/{drive}/{rest}"));
    std::iter::once(root)
        .chain(bash)
        .flat_map(|root| {
            let root = format!("{root}/");
            text.match_indices(&root)
                .map(|(at, _)| {
                    text[at + root.len()..]
                        .chars()
                        .take_while(|c| c.is_alphanumeric() || matches!(c, '-' | '_' | '.'))
                        .collect::<String>()
                })
                .collect::<Vec<_>>()
        })
        .filter(|name| !name.is_empty() && !name.starts_with('.'))
        .collect()
}

/// Remembers the scratch folders that the call `json` of the agent `node` names.
pub fn note(node: &str, json: &Value, folder: Option<&str>) {
    let input = &json["tool_input"];
    let Some(folder) = folder.or(json["cwd"].as_str()) else {
        return;
    };
    // Nearly every call: no folder is looked at.
    let text = input.to_string();
    if !text.contains(SCRATCH) {
        return;
    }
    let project = home::project_of(Path::new(folder));
    for home in home::homes(&project) {
        let root = home.join(SCRATCH);
        let names = named_in(&text, &root);
        if names.is_empty() || !is_real_dir(&root) {
            continue;
        }
        let mut all = lock(&USED);
        let used = all
            .entry(home::key(&root))
            .or_insert_with(|| read_used(&root));
        let mut new = false;
        for name in names {
            new |= used.entry(name).or_default().insert(node.to_string());
        }
        if new
            && let Ok(text) = serde_json::to_string(used)
            && let Err(err) = std::fs::write(root.join(USED_FILE), text)
        {
            log::warn!("who uses {} is not written down: {err}", root.display());
        }
    }
}

/// Whether an agent other than `node` was heard to use the scratch folder `name` of `home`.
pub fn of_another(home: &Path, name: &str, node: Option<&str>) -> bool {
    used(&home.join(SCRATCH))
        .get(&name.to_ascii_lowercase())
        .is_some_and(|nodes| nodes.iter().any(|one| Some(one.as_str()) != node))
}

/// An agent at work now, as the interface knows it.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AtWork {
    pub node: String,
    pub name: String,
    pub title: String,
}

/// A scratch folder, as Settings › Worktrees lists it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Scratch {
    pub name: String,
    pub path: String,
    pub bytes: u64,
    /// The walk was cut: at least that much.
    pub at_least: bool,
    /// The last change in it, in milliseconds since 1970; none when it cannot be read.
    pub changed: Option<u64>,
    /// The agents at work that hold it: it cannot be removed.
    pub held_by: Vec<String>,
    /// It changed minutes ago while agents are at work, and nothing says whose it is: it waits too.
    pub fresh: bool,
}

/// A name as an agent writes it for a folder: `Flash`, `Fix the wheel` are `flash`, `fix-the-wheel`.
fn slug(text: &str) -> String {
    let mut out = String::new();
    for c in text.to_lowercase().chars() {
        if c.is_alphanumeric() {
            out.push(c);
        } else if !out.ends_with('-') {
            out.push('-');
        }
    }
    out.trim_matches('-').to_string()
}

fn millis(at: SystemTime) -> Option<u64> {
    at.duration_since(std::time::UNIX_EPOCH)
        .ok()
        .and_then(|age| u64::try_from(age.as_millis()).ok())
}

/// The last change in `folder`, two folders down: the date of a folder alone says nothing of a file written again in it.
fn changed(folder: &Path, until: Instant) -> Option<SystemTime> {
    fn newest(folder: &Path, depth: u8, until: Instant) -> Option<SystemTime> {
        let own = std::fs::symlink_metadata(folder)
            .and_then(|meta| meta.modified())
            .ok();
        if depth == 0 || Instant::now() > until {
            return own;
        }
        let entries = std::fs::read_dir(folder).ok()?;
        entries
            .flatten()
            .filter_map(|entry| match entry.file_type() {
                Ok(kind) if kind.is_dir() => newest(&entry.path(), depth - 1, until),
                _ => entry.metadata().and_then(|meta| meta.modified()).ok(),
            })
            .chain(own)
            .max()
    }
    newest(folder, 2, until)
}

/// The agents of `at_work` that hold the folder `name` of `root`: heard to use it, or of its name.
fn holders(used: &Used, name: &str, at_work: &[AtWork]) -> Vec<String> {
    let nodes = used.get(&name.to_ascii_lowercase());
    let plain = slug(name);
    at_work
        .iter()
        .filter(|agent| {
            let own = [slug(&agent.name), slug(&agent.title)];
            nodes.is_some_and(|nodes| nodes.contains(&agent.node))
                || own.iter().any(|own| {
                    !own.is_empty() && (plain == *own || plain.starts_with(&format!("{own}-")))
                })
        })
        .map(|agent| agent.name.clone())
        .collect()
}

/// Whether the folder `name` of the scratch root `root` may be in use by another agent than `node`: one at work that was
/// heard to use it or has its name, or one nobody was heard to use that changed minutes ago while others work.
pub fn taken(root: &Path, name: &str, node: Option<&str>, at_work: &[AtWork]) -> bool {
    if name.starts_with('.') {
        return true;
    }
    let others: Vec<AtWork> = at_work
        .iter()
        .filter(|agent| Some(agent.node.as_str()) != node)
        .cloned()
        .collect();
    if others.is_empty() {
        return false;
    }
    let used = used(root);
    if !holders(&used, name, &others).is_empty() {
        return true;
    }
    let known = used.contains_key(&name.to_ascii_lowercase());
    !known
        && changed(&root.join(name), Instant::now() + Duration::from_secs(1))
            .is_some_and(|at| at.elapsed().map_or(true, |age| age < FRESH))
}

fn read(root: &Path, name: &str, at_work: &[AtWork], until: Instant) -> Scratch {
    let path = root.join(name);
    let used = used(root);
    let (bytes, at_least) = size(&path, until);
    let at = changed(&path, until);
    let known = used.contains_key(&name.to_ascii_lowercase());
    let lately = at.is_some_and(|at| at.elapsed().map_or(true, |age| age < FRESH));
    Scratch {
        name: name.to_string(),
        bytes,
        at_least,
        changed: at.and_then(millis),
        held_by: holders(&used, name, at_work),
        fresh: !known && lately && !at_work.is_empty(),
        path: path.to_string_lossy().into_owned(),
    }
}

/// The scratch folders of the project at `project`, in every folder its agents worked in, the last changed first. Read
/// only. A link is no folder of an agent's: it is not listed.
pub fn list(project: &Path, at_work: &[AtWork]) -> Vec<Scratch> {
    let until = Instant::now() + SIZING;
    let mut all: Vec<Scratch> = home::homes(&home::project_of(project))
        .into_iter()
        .map(|home| home.join(SCRATCH))
        .filter(|root| is_real_dir(root))
        .flat_map(|root| {
            std::fs::read_dir(&root)
                .into_iter()
                .flatten()
                .flatten()
                .filter(|entry| is_real_dir(&entry.path()))
                .map(|entry| entry.file_name().to_string_lossy().into_owned())
                .filter(|name| !name.starts_with('.'))
                .map(|name| read(&root, &name, at_work, until))
                .collect::<Vec<_>>()
        })
        .collect();
    all.sort_by(|a, b| b.changed.cmp(&a.changed).then_with(|| a.name.cmp(&b.name)));
    all
}

/// The person's click on Remove for the scratch folder at `path`: read again now, then renamed whole into `.trash`
/// beside the worktrees (refused while a program holds a file in it: nothing is half deleted) and deleted there.
pub fn remove(project: &Path, path: &Path, at_work: &[AtWork]) -> Result<(), String> {
    let root = home::homes(&home::project_of(project))
        .into_iter()
        .map(|home| home.join(SCRATCH))
        .find(|root| {
            path.parent()
                .is_some_and(|parent| same_folder(&parent.to_string_lossy(), root))
        });
    let name = path
        .file_name()
        .map(|name| name.to_string_lossy().into_owned());
    let (Some(root), Some(name)) = (root, name.filter(|name| !name.starts_with('.'))) else {
        return Err(format!(
            "{} is not a folder of this project's temporary files",
            path.display()
        ));
    };
    if !is_real_dir(&root) || !is_real_dir(path) {
        return Err(format!("{} is not there, or is a link", path.display()));
    }
    #[cfg(test)]
    super::safe::assert_test_folder(path);
    let now = read(&root, &name, at_work, Instant::now());
    if !now.held_by.is_empty() {
        return Err(format!("{} is at work in it", now.held_by.join(", ")));
    }
    if now.fresh {
        return Err("It changed a moment ago, and an agent at work may be using it".into());
    }
    let dir = root.parent().ok_or("no folder")?;
    let trash = trash_in(dir)?;
    let to = (1..)
        .map(|n| trash.join(format!("scratch--{name}-{n}")))
        .find(|to| std::fs::symlink_metadata(to).is_err())
        .expect("a free name in the trash");
    std::fs::rename(path, &to).map_err(|err| format!("A program may hold a file in it: {err}"))?;
    let mut all = lock(&USED);
    if let Some(used) = all.get_mut(&home::key(&root))
        && used.remove(&name.to_ascii_lowercase()).is_some()
        && let Ok(text) = serde_json::to_string(used)
    {
        let _ = std::fs::write(root.join(USED_FILE), text);
    }
    drop(all);
    super::safe::delete_trash(&[to]);
    Ok(())
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn project() -> (tempfile::TempDir, PathBuf) {
        let at = crate::mission::real_temp_dir();
        let project = at.path().join("app");
        std::fs::create_dir_all(project.join(".git")).unwrap();
        (at, project)
    }

    fn agent(node: &str, name: &str) -> AtWork {
        AtWork {
            node: node.into(),
            name: name.into(),
            title: String::new(),
        }
    }

    /// The folder `name`, last changed long ago.
    fn old(root: &Path, name: &str) -> PathBuf {
        let folder = root.join(name);
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join("a.log"), "hello").unwrap();
        let then = SystemTime::now() - Duration::from_secs(3600);
        for path in [folder.join("a.log"), folder.clone()] {
            let mut open = std::fs::OpenOptions::new();
            open.write(true);
            #[cfg(windows)]
            {
                use std::os::windows::fs::OpenOptionsExt;
                // FILE_FLAG_BACKUP_SEMANTICS: a folder opens as a file does.
                open.custom_flags(0x0200_0000);
            }
            if let Ok(file) = open.open(&path) {
                let _ = file.set_modified(then);
            }
        }
        folder
    }

    #[test]
    fn the_folder_is_made_once_ignored_by_git_and_open_to_a_search() {
        let (_at, project) = project();
        let root = ready(&project).unwrap();
        assert_eq!(
            root,
            project
                .join(".dummyplane")
                .join("worktrees")
                .join(".scratch")
        );
        assert_eq!(
            std::fs::read_to_string(root.join("../.gitignore")).unwrap(),
            "*\n"
        );
        assert_eq!(
            std::fs::read_to_string(root.join(".gitignore")).unwrap(),
            "!*\n"
        );
        assert_eq!(ready(&project).unwrap(), root);
        assert!(!project.join(".gitignore").exists());
    }

    #[test]
    fn a_call_that_names_a_folder_says_whose_it_is_however_it_is_written() {
        let (_at, project) = project();
        let root = ready(&project).unwrap();
        let slashes = root.to_string_lossy().replace('\\', "/");
        let mut written = vec![
            json!({ "command": format!("mkdir -p {slashes}/wheel/rig") }),
            json!({ "file_path": root.join("wheel").join("a.txt") }),
        ];
        if let Some((drive, rest)) = slashes.split_once(":/") {
            let bash = format!("cd /{}/{rest}/wheel && ls", drive.to_lowercase());
            written.push(json!({ "command": bash }));
        }
        for (n, input) in written.into_iter().enumerate() {
            let node = format!("n{n}");
            note(&node, &json!({ "tool_input": input }), project.to_str());
            assert!(used(&root)["wheel"].contains(&node), "{input}");
        }
        let home = root.parent().unwrap();
        assert!(of_another(home, "wheel", Some("n0")));
        note(
            "n9",
            &json!({ "tool_input": { "command": format!("ls {slashes}/mine") } }),
            project.to_str(),
        );
        assert!(!of_another(home, "mine", Some("n9")));
        assert!(of_another(home, "Mine", Some("n1")));
        assert!(!of_another(home, "unknown", Some("n1")));
        // It outlives the app.
        assert!(read_used(&root).contains_key("mine"));
    }

    #[test]
    fn a_folder_goes_but_never_one_of_an_agent_at_work() {
        let (_at, project) = project();
        let root = ready(&project).unwrap();
        let (wheel, flash, done) = (
            old(&root, "wheel"),
            old(&root, "flash-2"),
            old(&root, "done"),
        );
        note(
            "n1",
            &json!({ "tool_input": { "file_path": wheel.join("b") } }),
            project.to_str(),
        );
        let at_work = [agent("n1", "Robin"), agent("n2", "Flash")];
        let listed = list(&project, &at_work);
        let held = |name: &str| {
            listed
                .iter()
                .find(|one| one.name == name)
                .unwrap()
                .held_by
                .clone()
        };
        assert_eq!(listed.len(), 3);
        assert_eq!(held("wheel"), ["Robin"], "it was heard to use it");
        assert_eq!(held("flash-2"), ["Flash"], "it bears its name");
        assert_eq!(held("done"), Vec::<String>::new());
        assert!(
            listed
                .iter()
                .all(|one| one.bytes == 5 && one.changed.is_some())
        );
        for (folder, who) in [(&wheel, "Robin"), (&flash, "Flash")] {
            assert!(
                remove(&project, folder, &at_work)
                    .unwrap_err()
                    .contains(who)
            );
            assert!(folder.is_dir());
        }
        remove(&project, &done, &at_work).unwrap();
        assert!(!done.exists());
        // At rest, theirs may go too.
        remove(&project, &wheel, &at_work[1..]).unwrap();
        assert!(!wheel.exists() && !used(&root).contains_key("wheel"));
        assert_eq!(
            std::fs::read_dir(root.join("../.trash")).unwrap().count(),
            0
        );
    }

    #[test]
    fn one_just_written_that_nobody_was_heard_to_use_waits_while_agents_work() {
        let (_at, project) = project();
        let root = ready(&project).unwrap();
        let new = root.join("codex-run");
        std::fs::create_dir_all(&new).unwrap();
        std::fs::write(new.join("a"), "x").unwrap();
        let at_work = [agent("n1", "Robin")];
        assert!(list(&project, &at_work)[0].fresh);
        assert!(remove(&project, &new, &at_work).is_err());
        assert!(!list(&project, &[])[0].fresh);
        remove(&project, &new, &[]).unwrap();
    }

    #[test]
    fn only_a_scratch_folder_of_the_project_is_removed() {
        let (at, project) = project();
        let root = ready(&project).unwrap();
        let tree = root.join("../x");
        let outside = at.path().join("outside");
        for folder in [&tree, &outside, &root.join("a/deep")] {
            std::fs::create_dir_all(folder).unwrap();
        }
        for folder in [
            project.clone(),
            root.clone(),
            root.parent().unwrap().join("x"),
            outside,
            root.join("a/deep"),
            root.join("missing"),
        ] {
            assert!(
                remove(&project, &folder, &[]).is_err(),
                "{}",
                folder.display()
            );
        }
        assert!(root.join("a/deep").is_dir() && tree.is_dir());
    }

    /// What pnpm leaves: past Windows' 260 characters.
    #[test]
    fn a_folder_with_paths_past_the_short_limit_goes_whole() {
        let (_at, project) = project();
        let root = ready(&project).unwrap();
        let folder = root.join("rig");
        let mut deep = folder.join("node_modules");
        while deep.to_string_lossy().len() < 420 {
            deep = deep.join("a-package-with-a-rather-long-name");
        }
        std::fs::create_dir_all(&deep).unwrap();
        std::fs::write(deep.join("index.js"), "x").unwrap();
        remove(&project, &folder, &[]).unwrap();
        assert!(!folder.exists());
        assert_eq!(
            std::fs::read_dir(root.join("../.trash")).unwrap().count(),
            0
        );
    }
}
