//! The one folder where a project's agents work: their worktrees, and their temporary files (`scratch_files`). By
//! default `.dummyplane/worktrees` inside the project; the person may give another, for one project or for all
//! (Settings › Worktrees), which then holds a folder per project. Everything that makes, lists, guards or removes a
//! worktree asks here.
//!
//! A worktree is never moved: those made in a folder used before (`<project>.worktrees`, beside the project, until this
//! setting came; a folder chosen and then left) stay where they are, and are listed, guarded and cleaned as any other
//! (`homes`).

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, RwLock};

use serde::{Deserialize, Serialize};

use super::safe::{is_real_dir, native, same_folder};
use crate::local_path::{is_network, real};

/// Where they are by default, inside the project.
const INSIDE: [&str; 2] = [".dummyplane", "worktrees"];

/// The folders the person chose, as the app keeps them.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Chosen {
    /// For every project that has none of its own.
    pub everywhere: Option<String>,
    /// By project (`key` of its main checkout).
    pub projects: BTreeMap<String, String>,
    /// Those chosen once and left since: worktrees may still be in them.
    pub past: Vec<String>,
}

static CHOSEN: LazyLock<RwLock<Chosen>> = LazyLock::new(Default::default);

/// Takes `chosen` as the person's, at the app's start and at each change.
pub fn set(chosen: Chosen) {
    *CHOSEN
        .write()
        .unwrap_or_else(std::sync::PoisonError::into_inner) = chosen;
}

pub fn chosen() -> Chosen {
    CHOSEN
        .read()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .clone()
}

/// A folder as it is compared: its real place where it is there, one kind of slash, any case on Windows.
pub fn key(folder: &Path) -> String {
    let real = dunce::canonicalize(folder).unwrap_or_else(|_| folder.to_path_buf());
    let text = real.to_string_lossy().replace('\\', "/");
    let text = text.trim_end_matches('/');
    if cfg!(windows) {
        text.to_lowercase()
    } else {
        text.to_string()
    }
}

/// The main checkout of the repository whose checkout is at `root`: itself, or for a linked worktree the one its `.git`
/// file names. Read from that file alone, no git asked: the guard asks at each command.
pub fn main_of(root: &Path) -> PathBuf {
    let named = || {
        let said = std::fs::read_to_string(root.join(".git")).ok()?;
        let record = native(said.lines().next()?.strip_prefix("gitdir:")?.trim());
        let record = if record.is_absolute() {
            record
        } else {
            dunce::canonicalize(root.join(record)).ok()?
        };
        let worktrees = record.parent()?;
        let git = worktrees.parent()?;
        (worktrees.file_name()? == "worktrees" && git.file_name()? == ".git")
            .then(|| git.parent().map(Path::to_path_buf))?
    };
    named().unwrap_or_else(|| root.to_path_buf())
}

/// The main checkout whose linked worktree is at `root`, as a real place: only one on this PC that names the worktree in
/// turn, in its record of it. Anybody may write a `.git` file that names a repository; only git writes the record there. For
/// what is read, or shown to a browser; `main_of`, which takes the file's word, is for what is to be left alone.
pub fn main_named_back(root: &Path) -> Option<PathBuf> {
    let dot = real(&root.join(".git"))?;
    let named = |file: &Path, from: &Path, prefix: &str| {
        let said = std::fs::read_to_string(file).ok()?;
        let place = said.lines().next()?.strip_prefix(prefix)?.trim();
        (!is_network(place)).then(|| real(&from.join(native(place))))?
    };
    // A folder does not read as a file: a main checkout has none.
    let record = named(&dot, root, "gitdir:")?;
    let worktrees = record.parent()?;
    let git = worktrees.parent()?;
    if worktrees.file_name()? != "worktrees" || git.file_name()? != ".git" {
        return None;
    }
    let back = named(&real(&record.join("gitdir"))?, &record, "")?;
    (back == dot).then(|| git.parent().map(Path::to_path_buf))?
}

/// The project `folder` is in: the main checkout of the nearest repository around it, else the folder itself.
pub fn project_of(folder: &Path) -> PathBuf {
    folder
        .ancestors()
        .find(|at| std::fs::symlink_metadata(at.join(".git")).is_ok())
        .map_or_else(|| folder.to_path_buf(), main_of)
}

/// The folder of the project at `main` in a chosen one: its name, and a mark of its place, as two projects may share a name.
fn named(main: &Path) -> String {
    let name: String = main
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default()
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || matches!(c, '-' | '_' | '.') {
                c
            } else {
                '-'
            }
        })
        .take(40)
        .collect();
    // FNV-1a: the same in every version of the app, which the standard hasher does not promise.
    let mark = key(main).bytes().fold(0x811c_9dc5_u32, |hash, byte| {
        (hash ^ u32::from(byte)).wrapping_mul(0x0100_0193)
    });
    let name = name.trim_matches('.');
    format!(
        "{}-{:06x}",
        if name.is_empty() { "project" } else { name },
        mark & 0x00ff_ffff
    )
}

/// The default folder of the project at `main`.
pub fn default_of(main: &Path) -> PathBuf {
    main.join(INSIDE[0]).join(INSIDE[1])
}

/// Where they were before the setting: `<project>.worktrees`, beside the project.
fn beside(main: &Path) -> Option<PathBuf> {
    let name = main.file_name()?.to_string_lossy().into_owned();
    Some(main.parent()?.join(format!("{name}.worktrees")))
}

impl Chosen {
    /// The folder chosen for the project at `main`: its own, else every project's.
    pub fn of(&self, main: &Path) -> Option<&str> {
        self.projects
            .get(&key(main))
            .or(self.everywhere.as_ref())
            .map(String::as_str)
    }

    /// Where the project at `main` gets its new worktrees.
    pub fn home(&self, main: &Path) -> PathBuf {
        self.of(main)
            .map_or_else(|| default_of(main), |base| native(base).join(named(main)))
    }

    /// `home`, then every other folder that may hold worktrees of the project's.
    pub fn homes(&self, main: &Path) -> Vec<PathBuf> {
        let mark = named(main);
        let own = self.projects.get(&key(main));
        let mut homes = vec![self.home(main), default_of(main)];
        homes.extend(beside(main));
        homes.extend(
            own.into_iter()
                .chain(&self.everywhere)
                .chain(&self.past)
                .map(|base| native(base).join(&mark)),
        );
        let mut seen: Vec<String> = Vec::new();
        homes.retain(|home| {
            let plain = home.to_string_lossy().replace('\\', "/").to_lowercase();
            let new = !seen.contains(&plain);
            seen.push(plain);
            new
        });
        homes
    }

    /// Every folder chosen, now or once.
    pub fn bases(&self) -> Vec<String> {
        (self.everywhere.iter())
            .chain(self.projects.values())
            .chain(&self.past)
            .cloned()
            .collect()
    }

    /// These choices with `folder` for the project at `main`, or for every project (`None`); no folder: the default
    /// again. What it takes the place of is remembered.
    pub fn with(mut self, main: Option<&Path>, folder: Option<String>) -> Self {
        let before = match (main, folder.clone()) {
            (Some(main), Some(folder)) => self.projects.insert(key(main), folder),
            (Some(main), None) => self.projects.remove(&key(main)),
            (None, folder) => std::mem::replace(&mut self.everywhere, folder),
        };
        if let Some(before) = before.filter(|before| Some(before) != folder.as_ref())
            && !self.past.contains(&before)
        {
            self.past.push(before);
        }
        self
    }
}

/// Where the repository whose checkout is at `root` gets its new worktrees.
pub fn home(root: &Path) -> PathBuf {
    chosen().home(&main_of(root))
}

/// Every folder that may hold worktrees of the repository whose checkout is at `root`, the one of the new ones first.
pub fn homes(root: &Path) -> Vec<PathBuf> {
    homes_from(root, main_of(root))
}

/// `homes`, those of another checkout only when it names this one back.
pub fn homes_named_back(root: &Path) -> Vec<PathBuf> {
    let main = main_named_back(root).unwrap_or_else(|| root.to_path_buf());
    homes_from(root, main)
}

fn homes_from(root: &Path, main: PathBuf) -> Vec<PathBuf> {
    let mut homes = chosen().homes(&main);
    // A project opened in a linked worktree had its own beside it.
    if !same_folder(&main.to_string_lossy(), root) {
        homes.extend(beside(root));
    }
    homes
}

/// The one of them the worktree at `path` stands in, directly.
pub fn home_of(root: &Path, path: &Path) -> Option<PathBuf> {
    let parent = path.parent()?.to_string_lossy().into_owned();
    homes(root)
        .into_iter()
        .find(|home| same_folder(&parent, home))
}

/// The one of them where the worktree `name` stands, else the one of the new ones: a mission goes on where it started,
/// whatever was chosen since.
pub fn home_with(root: &Path, name: &str) -> PathBuf {
    let homes = homes(root);
    homes
        .iter()
        .find(|home| std::fs::symlink_metadata(home.join(name)).is_ok())
        .or(homes.first())
        .cloned()
        .unwrap_or_else(|| default_of(root))
}

/// Makes the folder `home`, which git is told to leave alone by a `.gitignore` of its own: the project's is never
/// edited. Refused where it, or the default's `.dummyplane`, is a link: what is made there would be somewhere else.
pub fn ready(home: &Path) -> Result<(), String> {
    let failed = |err: std::io::Error| format!("{} could not be made: {err}", home.display());
    std::fs::create_dir_all(home).map_err(failed)?;
    let parent = home
        .parent()
        .filter(|parent| parent.file_name().is_some_and(|name| name == INSIDE[0]));
    if let Some(link) = std::iter::once(home)
        .chain(parent)
        .find(|folder| !is_real_dir(folder))
    {
        return Err(format!(
            "{} is a link to another folder: no worktree is made there",
            link.display()
        ));
    }
    let ignore = home.join(".gitignore");
    if std::fs::symlink_metadata(&ignore).is_err() {
        std::fs::write(&ignore, "*\n").map_err(failed)?;
    }
    Ok(())
}

/// Why `folder` cannot be where agents work, in words for the person. `main`: the project it is chosen for, none for
/// every project; `home`: their home folder.
pub fn refused(folder: &str, main: Option<&Path>, home: &Path) -> Option<&'static str> {
    let path = native(folder.trim());
    let climbs = path
        .components()
        .any(|part| matches!(part, std::path::Component::ParentDir));
    if !path.is_absolute() || climbs {
        return Some("Give the folder's whole path");
    }
    if path.parent().is_none() {
        return Some("A whole drive cannot be the agents' folder. Choose a folder on it");
    }
    let (at, home) = (key(&path), key(home));
    if !home.is_empty() && format!("{home}/").starts_with(&format!("{at}/")) {
        return Some("Your home folder cannot be the agents' folder. Choose a folder in it");
    }
    if main.is_some_and(|main| key(main) == at) {
        return Some("The project itself cannot be the agents' folder. Choose another folder");
    }
    if at.split('/').any(|part| part.eq_ignore_ascii_case(".git")) {
        return Some("Git keeps its own files there. Choose another folder");
    }
    if path.exists() && !path.is_dir() {
        return Some("This is a file. Choose a folder");
    }
    // A permission rule would read them as a pattern: what is kept aside there would not be closed to agents.
    if at.contains(['*', '?', '[', ']', '{', '}', '(', ')']) {
        return Some("Choose a folder with no brackets, * or ? in its path");
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder() -> tempfile::TempDir {
        crate::mission::real_temp_dir()
    }

    fn text(path: &Path) -> String {
        path.to_string_lossy().into_owned()
    }

    #[test]
    fn the_default_is_inside_the_project_and_a_chosen_folder_holds_one_per_project() {
        let at = folder();
        let (one, two) = (at.path().join("a/app"), at.path().join("b/app"));
        for project in [&one, &two] {
            std::fs::create_dir_all(project).unwrap();
        }
        let none = Chosen::default();
        assert_eq!(none.home(&one), one.join(".dummyplane").join("worktrees"));
        let all = none.with(None, Some(text(&at.path().join("work"))));
        let homes = [all.home(&one), all.home(&two)];
        assert!(
            homes
                .iter()
                .all(|home| home.parent() == Some(&at.path().join("work")))
        );
        assert_ne!(homes[0], homes[1], "two projects of one name never mix");
        assert!(text(&homes[0]).contains("app-"));
        // The project's own choice wins, and only there.
        let own = all.with(Some(&one), Some(text(&at.path().join("mine"))));
        assert_eq!(
            own.home(&one).parent(),
            Some(at.path().join("mine").as_path())
        );
        assert_eq!(own.home(&two), homes[1]);
    }

    #[test]
    fn a_folder_left_is_still_looked_in() {
        let at = folder();
        let main = at.path().join("app");
        std::fs::create_dir_all(&main).unwrap();
        let first = Chosen::default().with(None, Some(text(&at.path().join("first"))));
        let was = first.home(&main);
        let now = first
            .with(None, Some(text(&at.path().join("second"))))
            .with(None, None);
        assert_eq!(now.past.len(), 2);
        let homes = now.homes(&main);
        assert_eq!(homes[0], default_of(&main));
        assert!(homes.contains(&was));
        assert!(homes.contains(&at.path().join("app.worktrees")));
        // The same choice again leaves nothing behind it.
        let same = now
            .clone()
            .with(None, Some("X:/w".into()))
            .with(None, Some("X:/w".into()));
        assert_eq!(same.past.len(), 2);
    }

    #[test]
    fn a_linked_worktree_answers_for_its_main_checkout() {
        let at = folder();
        let main = at.path().join("app");
        let tree = main.join(".dummyplane/worktrees/x");
        std::fs::create_dir_all(main.join(".git/worktrees/x")).unwrap();
        std::fs::create_dir_all(tree.join("src")).unwrap();
        let record = text(&main.join(".git/worktrees/x")).replace('\\', "/");
        std::fs::write(tree.join(".git"), format!("gitdir: {record}\n")).unwrap();
        assert_eq!(key(&main_of(&tree)), key(&main));
        assert_eq!(key(&project_of(&tree.join("src"))), key(&main));
        assert_eq!(key(&home(&tree)), key(&default_of(&main)));
        assert!(home_of(&main, &tree).is_some());
        assert!(home_of(&main, &tree.join("src")).is_none());
        // A submodule is a project of its own.
        std::fs::write(tree.join(".git"), "gitdir: ../../../.git/modules/x\n").unwrap();
        assert_eq!(main_of(&tree), tree);
    }

    #[test]
    fn a_checkout_that_does_not_name_the_worktree_back_is_not_its_own() {
        let at = folder();
        let (main, tree) = (at.path().join("app"), at.path().join("tree"));
        let record = main.join(".git/worktrees/tree");
        std::fs::create_dir_all(&record).unwrap();
        std::fs::create_dir_all(tree.join("src")).unwrap();
        let point =
            |to: &str| std::fs::write(tree.join(".git"), format!("gitdir: {to}\n")).unwrap();
        let back = |to: &str| std::fs::write(record.join("gitdir"), format!("{to}\n")).unwrap();
        let named = || main_named_back(&tree).map(|main| key(&main));
        let slashed = |path: &Path| text(path).replace('\\', "/");
        point(&slashed(&record));
        assert_eq!(named(), None, "no record of it");
        back(&slashed(&at.path().join("other/.git")));
        assert_eq!(named(), None, "another's record");
        assert!(!homes_named_back(&tree).contains(&default_of(&main)));
        back(&slashed(&tree.join(".git")));
        assert_eq!(named(), Some(key(&main)));
        assert!(
            homes_named_back(&tree)
                .iter()
                .any(|home| key(home) == key(&default_of(&main)))
        );
        // As git writes them where paths are kept relative.
        point("../app/.git/worktrees/tree");
        back("../../../../tree/.git");
        assert_eq!(named(), Some(key(&main)));
        point("//dp-none.invalid/app/.git/worktrees/tree");
        assert_eq!(named(), None);
        assert_eq!(main_named_back(&main), None);
    }

    #[test]
    fn a_mission_goes_on_in_the_folder_it_started_in() {
        let at = folder();
        let main = at.path().join("app");
        std::fs::create_dir_all(at.path().join("app.worktrees/alpha")).unwrap();
        std::fs::create_dir_all(&main).unwrap();
        assert_eq!(
            home_with(&main, "alpha"),
            at.path().join("app.worktrees"),
            "one made before the setting"
        );
        assert_eq!(home_with(&main, "beta"), default_of(&main));
    }

    #[test]
    fn git_is_told_to_leave_the_folder_alone_and_a_file_there_is_never_written_over() {
        let at = folder();
        let home = default_of(at.path());
        ready(&home).unwrap();
        let ignore = home.join(".gitignore");
        assert_eq!(std::fs::read_to_string(&ignore).unwrap(), "*\n");
        std::fs::write(&ignore, "mine\n").unwrap();
        ready(&home).unwrap();
        assert_eq!(std::fs::read_to_string(&ignore).unwrap(), "mine\n");
        assert!(!at.path().join(".gitignore").exists());
    }

    #[test]
    fn a_folder_that_would_take_too_much_with_it_is_refused() {
        let at = folder();
        let project = at.path().join("app");
        std::fs::create_dir_all(project.join(".git")).unwrap();
        std::fs::write(at.path().join("file"), "x").unwrap();
        let home = at.path().join("home/me");
        std::fs::create_dir_all(&home).unwrap();
        let no = |folder: &Path| refused(&text(folder), Some(&project), &home);
        let drive = project.ancestors().last().unwrap();
        for (folder, word) in [
            (drive.to_path_buf(), "drive"),
            (home.clone(), "home"),
            (at.path().join("home"), "home"),
            (project.clone(), "project itself"),
            (project.join(".git/x"), "Git"),
            (at.path().join("file"), "file"),
            (at.path().join("a (b)"), "brackets"),
            (PathBuf::from("work"), "whole path"),
            (project.join("../x"), "whole path"),
        ] {
            let why = no(&folder).unwrap_or_else(|| panic!("{} let through", folder.display()));
            assert!(why.contains(word), "{}: {why}", folder.display());
        }
        for folder in [
            at.path().join("work"),
            home.join("work"),
            project.join("work"),
        ] {
            assert_eq!(no(&folder), None, "{}", folder.display());
        }
    }
}
