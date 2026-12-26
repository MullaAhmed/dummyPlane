//! Where a browser may look: inside the projects dummyPlane knows and their worktrees, and at the settings named here.
//! What a browser sends is a `Place` or a `Word`, whose text comes out by the check alone.

use std::path::{Component, Path, PathBuf, Prefix};

use serde::Deserialize;
use serde::de::{Deserializer, Error as _};

use super::CallError;
use crate::db::{Db, projects};
use crate::error::AppResult;
use crate::worktrees::home;

/// A folder or a file, as a browser named it.
#[derive(Debug, Clone, Deserialize)]
#[serde(transparent)]
pub struct Place(String);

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

/// The folders of the known projects and of their worktrees, by their real place.
pub struct Known(Vec<PathBuf>);

impl Known {
    pub fn of(db: &Db) -> AppResult<Self> {
        let mut roots = Vec::new();
        for project in db.with(|conn| projects::list(conn))? {
            let root = PathBuf::from(project.path);
            roots.extend(home::homes(&root));
            roots.push(root);
        }
        Ok(Self(
            roots
                .iter()
                .filter_map(|root| dunce::canonicalize(root).ok())
                .collect(),
        ))
    }

    /// The place's real path, when it is there and inside one of them.
    pub fn open(&self, place: &Place) -> Result<String, CallError> {
        plain(&place.0)
            .and_then(|path| dunce::canonicalize(path).ok())
            .filter(|real| self.holds(real))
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

    fn holds(&self, real: &Path) -> bool {
        let parts = |path: &Path| -> Vec<String> {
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
        };
        let asked = parts(real);
        self.0.iter().any(|root| asked.starts_with(&parts(root)))
    }
}

pub fn outside() -> CallError {
    CallError::door(
        "outside",
        "This is not in a project of dummyPlane's, or not open to a browser.",
    )
}

/// A whole path on a drive of this PC, told by its text alone: to look at one on another machine (`\\host\share`) would
/// already send that machine the person's Windows login. No step up, no hidden stream (`file:stream`), no device.
fn plain(text: &str) -> Option<&Path> {
    let path = Path::new(text);
    let mut parts = path.components();
    if cfg!(windows) {
        let on_a_drive = matches!(
            parts.next(),
            Some(Component::Prefix(p)) if matches!(p.kind(), Prefix::Disk(_))
        );
        if !on_a_drive {
            return None;
        }
    }
    if parts.next() != Some(Component::RootDir) {
        return None;
    }
    parts
        .all(|part| match part {
            Component::Normal(name) => !cfg!(windows) || !name.to_string_lossy().contains(':'),
            _ => false,
        })
        .then_some(path)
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

    #[cfg(windows)]
    #[test]
    fn another_machine_s_path_is_refused_by_its_text() {
        for path in [
            r"\\host\share\app",
            "//host/share/app",
            r"\\?\UNC\host\share",
            r"\\?\C:\app",
            r"\\.\C:\app",
            r"C:app",
            r"\app",
            r"C:\app\file:stream",
            r"C:\app\..\other",
        ] {
            assert!(plain(path).is_none(), "{path}");
        }
        assert!(plain(r"C:\app\src").is_some() && plain("C:/app/src").is_some());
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
