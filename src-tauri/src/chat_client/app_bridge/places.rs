//! Where a browser may look: inside the projects dummyPlane knows and their worktrees, and at the settings named here.
//! What a browser sends is a `Place` or a `Word`, whose text comes out by the check alone.

use std::path::{Path, PathBuf};

use serde::Deserialize;
use serde::de::{Deserializer, Error as _};

use super::CallError;
use crate::db::{Db, projects};
use crate::error::AppResult;
use crate::local_path::{plain, real};
use crate::studio;
use crate::worktrees::home;

/// A folder or a file, as a browser named it.
#[derive(Debug, Clone, Deserialize)]
#[serde(transparent)]
pub struct Place(String);

/// One the app knows itself, judged all the same.
impl From<&Path> for Place {
    fn from(path: &Path) -> Self {
        Self(path.to_string_lossy().into_owned())
    }
}

/// A word that goes to a program (a branch, a search): never one of its options.
#[derive(Debug, Clone)]
pub struct Word(String);

impl<'de> Deserialize<'de> for Word {
    fn deserialize<D: Deserializer<'de>>(from: D) -> Result<Self, D::Error> {
        let text = String::deserialize(from)?;
        if text.starts_with('-') || text.chars().any(char::is_control) {
            return Err(D::Error::custom("not a word"));
        }
        Ok(Self(text))
    }
}

impl From<Word> for String {
    fn from(word: Word) -> Self {
        word.0
    }
}

/// The folders of the known projects and of their worktrees, by the names of their real place (`parts`).
#[derive(Clone)]
pub struct Known(Vec<Vec<String>>);

impl Known {
    pub fn of(db: &Db) -> AppResult<Self> {
        let mut roots = Vec::new();
        for project in db.with(|conn| projects::list(conn))? {
            let root = PathBuf::from(project.path);
            roots.extend(home::homes_named_back(&root));
            roots.push(root);
        }
        Ok(Self(
            roots
                .iter()
                .filter_map(|root| real(root))
                .map(|root| parts(&root))
                .collect(),
        ))
    }

    /// The place's real path, when it is there, inside one of them, and no secret of theirs (`is_shut`).
    pub fn open(&self, place: &Place) -> Result<String, CallError> {
        self.open_path(Path::new(&place.0))
    }

    pub fn open_path(&self, path: &Path) -> Result<String, CallError> {
        path.to_str()
            .and_then(plain)
            .and_then(real)
            .filter(|real| self.inside(real).is_some_and(|names| !is_shut(&names)))
            .and_then(|real| real.into_os_string().into_string().ok())
            .ok_or_else(outside)
    }

    pub fn open_all(&self, places: &[Place]) -> Result<Vec<String>, CallError> {
        places.iter().map(|place| self.open(place)).collect()
    }

    /// Whether `folder`, a text of this PC's own, is inside one of them.
    pub fn has(&self, folder: &str) -> bool {
        self.open(&Place(folder.to_string())).is_ok()
    }

    pub fn holds(&self, real: &Path) -> bool {
        self.inside(real).is_some()
    }

    /// The names of `real` from the folder of theirs it is in.
    fn inside(&self, real: &Path) -> Option<Vec<String>> {
        let asked = parts(real);
        self.0
            .iter()
            .filter_map(|root| asked.strip_prefix(root.as_slice()))
            .min_by_key(|rest| rest.len())
            .map(<[String]>::to_vec)
    }

    /// Those that are inside the folder `top`, by their names from there.
    pub fn below(&self, top: &[String]) -> Vec<Vec<String>> {
        self.0
            .iter()
            .filter_map(|root| root.strip_prefix(top))
            .map(<[String]>::to_vec)
            .collect()
    }
}

/// The names of a path, as Windows compares them.
pub fn parts(path: &Path) -> Vec<String> {
    path.components()
        .map(|part| {
            let text = part.as_os_str().to_string_lossy();
            if cfg!(windows) {
                text.to_lowercase()
            } else {
                text.into_owned()
            }
        })
        .collect()
}

/// Whether a browser never gets what is at `names` in a project: its git folder, whose config may hold a token, and the
/// files that hold keys by their name, committed or not.
pub fn is_shut(names: &[String]) -> bool {
    let names: Vec<String> = names.iter().map(|name| name.to_lowercase()).collect();
    names.iter().any(|name| name == ".git") || studio::is_loose_secret(&names.join("/"))
}

pub fn outside() -> CallError {
    CallError::door(
        "outside",
        "This is not in a project of dummyPlane's, or not open to a browser.",
    )
}

/// The settings a browser may read. Not among them, and refused: a project's agent presets (`agentPresets.`: the servers
/// they carry may hold secrets), what was typed (`command.history.`), links to other projects' agents, and which ways in
/// are open. A new key is refused until it is named here.
const SETTINGS: &[&str] = &[
    "ui.theme",
    "ui.textColor",
    "ui.ground",
    "ui.copyOnSelect",
    "ui.agentsPanel",
    "ui.notifications",
    "ui.activeProjectId",
    "ui.activeWorkspaceId",
    "canvas.arrangeLayout",
    "canvas.autoArrange",
    "notifications.finish",
    "notifications.follow",
    "notifications.native",
    "notifications.cornerWidget",
    "agents.modelRouter",
    "agents.modelRouterLevels",
    "agents.subagentTerminals",
    "agents.maxSpawned",
    "agents.stopFinished",
    "agents.stopIdle",
    "agents.lowPriority",
    "agents.codexGuard",
    "agent.default",
    "agent.last",
    "fleet.agent",
    "loops.list",
    "memory.instructions",
    "memory.view",
    "menus.layout",
    "presets.teams",
    "command.hintDismissed",
    "updates.auto",
];
/// Those kept for each project, its id after them.
const SETTINGS_OF_A_PROJECT: &[&str] = &[
    "ui.workspaceOrder.",
    "ui.activeWorkspaceId.",
    "fleetTypes.",
    "launch.folder.",
    "memory.seen.",
    "suggestions.",
];

pub fn setting(key: String) -> Result<String, CallError> {
    let open = SETTINGS.contains(&key.as_str())
        || SETTINGS_OF_A_PROJECT.iter().any(|of| {
            key.strip_prefix(of).is_some_and(|id| {
                !id.is_empty() && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
            })
        });
    if open { Ok(key) } else { Err(outside()) }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn place(path: impl AsRef<Path>) -> Place {
        Place(path.as_ref().to_string_lossy().into_owned())
    }

    /// A project's own `.git` file names a repository that has no such worktree: nothing of it is open for that.
    #[test]
    fn a_project_that_names_another_repository_opens_none_of_its_folders() {
        let dir = tempfile::tempdir().unwrap();
        let (app, other) = (dir.path().join("app"), dir.path().join("other"));
        let theirs = other.join(".dummyplane/worktrees/fix");
        let record = other.join(".git/worktrees/app");
        for folder in [&app, &theirs, &record] {
            std::fs::create_dir_all(folder).unwrap();
        }
        std::fs::write(app.join(".git"), format!("gitdir: {}\n", record.display())).unwrap();
        let db = Db::open_in_memory().unwrap();
        db.with(|conn| projects::create(conn, &app.to_string_lossy()))
            .unwrap();
        assert!(Known::of(&db).unwrap().open(&place(&theirs)).is_err());
        let back = app.join(".git");
        std::fs::write(record.join("gitdir"), format!("{}\n", back.display())).unwrap();
        assert!(Known::of(&db).unwrap().open(&place(&theirs)).is_ok());
    }

    #[test]
    fn a_place_is_inside_a_known_project_or_its_worktrees() {
        let dir = tempfile::tempdir().unwrap();
        let project = dir.path().join("app");
        let tree = project.join(".dummyplane/worktrees/fix");
        let other = dir.path().join("app-secrets");
        for folder in [&project.join("src"), &tree, &other] {
            std::fs::create_dir_all(folder).unwrap();
        }
        std::fs::write(other.join("key"), "x").unwrap();
        let db = Db::open_in_memory().unwrap();
        db.with(|conn| projects::create(conn, &project.to_string_lossy()))
            .unwrap();
        let known = Known::of(&db).unwrap();
        for inside in [&project, &project.join("src"), &tree] {
            let real = dunce::canonicalize(inside).unwrap();
            let opened = known.open(&place(inside)).unwrap();
            assert_eq!(Path::new(&opened), real);
        }
        for outside in [
            dir.path().to_path_buf(),
            other.clone(),
            other.join("key"),
            project.join("../app-secrets/key"),
            project.join("gone"),
            PathBuf::from("src"),
            PathBuf::new(),
        ] {
            let refused = known.open(&place(&outside)).unwrap_err();
            assert_eq!(refused.kind, "outside", "{outside:?}");
        }
        // A link in the project that leads out of it.
        #[cfg(windows)]
        let linked = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(project.join("out"))
            .arg(&other)
            .output()
            .unwrap()
            .status
            .success();
        #[cfg(unix)]
        let linked = std::os::unix::fs::symlink(&other, project.join("out")).is_ok();
        assert!(linked);
        assert!(known.open(&place(project.join("out").join("key"))).is_err());
    }

    #[test]
    fn what_holds_keys_is_shut_however_it_is_written() {
        let shut = |path: &str| is_shut(&super::super::repos::names(path));
        for path in [
            ".git",
            ".GIT/config",
            "vendor/x/.git/HEAD",
            ".env",
            "a/.Env.local",
            "key.PEM",
            ".SSH/config",
            "a/id_rsa",
        ] {
            assert!(shut(path), "{path}");
        }
        for path in ["src/a.rs", "git/config", ".gitignore", "env.ts", ""] {
            assert!(!shut(path), "{path}");
        }
    }

    #[test]
    fn a_word_is_never_an_option() {
        let word = |text: &str| serde_json::from_value::<Word>(serde_json::json!(text)).is_ok();
        assert!(word("main") && word("feat/x y"));
        assert!(!word("--output=C:/x") && !word("a\nb"));
    }

    #[test]
    fn a_setting_is_read_by_its_name_on_the_list_alone() {
        for open in ["ui.theme", "suggestions.3f2a-1", "ui.workspaceOrder.p1"] {
            assert!(setting(open.into()).is_ok(), "{open}");
        }
        for shut in [
            "webAccess.on",
            "agentPresets.p1",
            "command.history.p1",
            "links.elsewhere",
            "suggestions.",
            "suggestions.a.b",
            "ui.theme.x",
            "",
        ] {
            assert_eq!(setting(shut.into()).unwrap_err().kind, "outside", "{shut}");
        }
    }
}
