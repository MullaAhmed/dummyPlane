//! The repository a browser's folder is in, judged before git looks at it. Left to itself git finds the repository on its
//! own, and it may stand above the project (a folder of a larger one) or say that its files are elsewhere
//! (`core.worktree`). So git is told instead (`git::judged`): its folder, the one its worktrees share, and where its files
//! start, all three as judged here, once for each call. A browser gets the files of the known projects alone, and nothing
//! of a repository that names another machine: to look there would already send it the person's Windows login. What cannot
//! be read with certainty is refused.

use std::collections::{HashMap, HashSet};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use super::CallError;
use super::config_text::entries;
use super::places::{Known, Place, is_shut, outside, parts};
use crate::git::judged::{Judge, Spot, judged};
use crate::local_path::{is_network, look, place, real};
use crate::repo::RepoState;
use crate::review::{self, ChangedFile, Changes, FileList, FileText};
use crate::sync::lock;

/// A git file read by hand: its first bytes.
const FILE_MOST: u64 = 1024 * 1024;
/// Config files that include one another, as deep as git goes.
const INCLUDES_MOST: usize = 10;
/// Object folders that name one another (`objects/info/alternates`), as deep as git goes.
const ALTERNATES_DEEP: usize = 5;

type Judged = Result<Arc<Spot>, String>;

/// What git may be told in one call: each repository is judged once, and stays as it was judged to the call's end.
struct Bench {
    known: Known,
    seen: Mutex<HashMap<Vec<String>, Judged>>,
}

impl Judge for Bench {
    fn spot(&self, dir: &Path) -> Result<Arc<Spot>, String> {
        let mut seen = lock(&self.seen);
        let names = parts(dir);
        if let Some(judged) = seen.get(&names) {
            return judged.clone();
        }
        let judged = self
            .known
            .open_path(dir)
            .and_then(|dir| find(&self.known, Path::new(&dir)))
            // Above a project stands only the one the call is about, whose answers are cut to the project's part.
            .and_then(|spot| match self.known.holds(&spot.root) {
                true => Ok(spot),
                false => Err(outside()),
            })
            .map(Arc::new)
            .map_err(|err| err.message);
        if let Ok(spot) = &judged {
            // Work in a repository goes on from its root, which may be above the project.
            seen.entry(parts(&spot.root))
                .or_insert_with(|| judged.clone());
        }
        seen.insert(names, judged.clone());
        judged
    }
}

pub struct Repo {
    known: Known,
    /// The folder the browser named.
    pub dir: String,
    bench: Arc<Bench>,
    /// Where the repository's files start.
    pub root: PathBuf,
    spot: Arc<Spot>,
    /// The projects' own parts of it, from its root; none when it is all theirs.
    own: Option<Vec<Vec<String>>>,
}

impl Repo {
    /// Off the async runtime: it reads the disk.
    pub fn of(known: Known, place: &Place) -> Result<Self, CallError> {
        let dir = known.open(place)?;
        let spot = Arc::new(find(&known, Path::new(&dir))?);
        let root = spot.root.clone();
        let own = (!known.holds(&root)).then(|| known.below(&parts(&root)));
        let seen = [Path::new(&dir), &root].map(|at| (parts(at), Ok(spot.clone())));
        Ok(Self {
            bench: Arc::new(Bench {
                known: known.clone(),
                seen: Mutex::new(HashMap::from(seen)),
            }),
            known,
            dir,
            root,
            spot,
            own,
        })
    }

    /// `work`, whose git is told where to run: here as it was judged, and in another folder once that one is judged too.
    pub async fn run<F: Future>(&self, work: F) -> F::Output {
        judged(self.bench.clone(), work).await
    }

    /// The files its config takes more of itself from, or would once a branch or a folder is another: its own config and
    /// the person's, there or not. Whoever writes in one says what git runs.
    pub fn included(&self) -> Vec<PathBuf> {
        let home = crate::commands::agents::user_home();
        let mut found = Vec::new();
        for config in [
            self.spot.git.join("config"),
            self.spot.git.join("config.worktree"),
            self.spot.common.join("config"),
            self.spot.common.join("config.worktree"),
            home.join(".gitconfig"),
            home.join(".config/git/config"),
        ] {
            includes(&config, &home, 0, &mut found);
        }
        found
    }

    /// Whether it holds more than the known projects' own.
    pub fn reaches_above(&self) -> bool {
        self.own.is_some()
    }

    /// Whether a browser hears of `path`, a file by its path from the root.
    fn keeps(&self, path: &str) -> bool {
        let names = names(path);
        !is_shut(&names)
            && self
                .own
                .as_ref()
                .is_none_or(|own| own.iter().any(|part| names.starts_with(part)))
    }

    fn keeps_change(&self, file: &ChangedFile) -> bool {
        self.keeps(&file.path) && file.old_path.as_deref().is_none_or(|old| self.keeps(old))
    }

    /// The real place of a file to be read from the disk, judged too.
    fn file(&self, path: &str) -> Result<PathBuf, CallError> {
        review::relative(path).map_err(|_| outside())?;
        if !self.keeps(path) {
            return Err(outside());
        }
        self.known
            .open_path(&self.root.join(path))
            .map(PathBuf::from)
    }

    /// Off the async runtime. The place that was judged is the one that is read: nothing looks for it again.
    pub fn read(&self, path: &str) -> Result<FileText, CallError> {
        review::read_text(&self.file(path)?).map_err(CallError::text)
    }

    /// A change to be shown: one of a file that is gone from the disk too.
    pub fn change(&self, file: &ChangedFile) -> Result<(), CallError> {
        if file.status == "untracked" {
            self.file(&file.path)?;
        }
        self.keeps_change(file).then_some(()).ok_or_else(outside)
    }

    pub fn changes(&self, mut found: Changes) -> Changes {
        found.files.retain(|file| self.keeps_change(file));
        found
    }

    pub fn state(&self, mut found: RepoState) -> RepoState {
        found.files.retain(|file| self.keeps_change(file));
        found.stamps.retain(|path, _| self.keeps(path));
        found
    }

    pub fn list(&self, mut found: FileList) -> FileList {
        found.files.retain(|path| self.keeps(path));
        found
    }
}

/// The names of a path from a repository's root.
pub fn names(path: &str) -> Vec<String> {
    path.split(['/', '\\'])
        .filter(|name| !name.is_empty() && *name != ".")
        .map(|name| {
            if cfg!(windows) {
                name.to_lowercase()
            } else {
                name.to_string()
            }
        })
        .collect()
}

/// The repository around `dir`, a real place. A folder in none gets the places one of its own would have: git finds nothing
/// there and says so, and goes on up to no other.
fn find(known: &Known, dir: &Path) -> Result<Spot, CallError> {
    for folder in dir.ancestors() {
        let dot = folder.join(".git");
        if dot.symlink_metadata().is_err() {
            // A bare repository's folder, which has no files to show.
            if is_git_folder(folder) {
                return Err(outside());
            }
            continue;
        }
        let there = real(&dot).ok_or_else(outside)?;
        let git = if there.is_dir() {
            there
        } else {
            let text = read(&there)?;
            let named = text.trim_end().strip_prefix("gitdir: ");
            follow(folder, named.ok_or_else(outside)?)?
        };
        // Git would pass over it, and take a repository further up.
        if !is_git_folder(&git) {
            return Err(outside());
        }
        return spot(known, folder, git);
    }
    let git = dir.join(".git");
    Ok(Spot {
        common: git.clone(),
        git,
        root: dir.to_path_buf(),
    })
}

fn is_git_folder(folder: &Path) -> bool {
    let has = |name: &str| folder.join(name).symlink_metadata().is_ok();
    has("HEAD") && (has("commondir") || (has("objects") && has("refs")))
}

/// The repository whose files start at `folder` and whose git folder is `git`, when all it points to is on this PC, and it
/// is this folder's own: another's, named here, would show what was committed there.
fn spot(known: &Known, folder: &Path, git: PathBuf) -> Result<Spot, CallError> {
    let common = match read_there(&git.join("commondir"))? {
        Some(named) => follow(&git, named.trim_end())?,
        None => git.clone(),
    };
    let linked = common != git;
    // A linked worktree's is `worktrees/<name>` in the one it shares, and names the worktree in turn.
    if linked && git.parent().and_then(Path::parent) != Some(&common) {
        return Err(outside());
    }
    let mut names_it = false;
    if linked && let Some(back) = read_there(&git.join("gitdir"))? {
        names_it =
            follow(&git, back.trim_end())? == real(&folder.join(".git")).ok_or_else(outside)?;
    }
    let mut own = config(&git.join("config.worktree"))?;
    if linked {
        config(&common.join("config"))?;
        config(&common.join("config.worktree"))?;
    } else {
        own.extend(config(&git.join("config"))?);
    }
    for (key, value) in own {
        match key {
            // A submodule's says where its files are: here, or it is another's.
            Key::Files => {
                if follow(&git, &value)? != folder {
                    return Err(outside());
                }
                names_it = true;
            }
            // It has no files, whatever stands around it.
            Key::Bare => {
                if !linked && !["false", "no", "off", "0"].contains(&value.as_str()) {
                    return Err(outside());
                }
            }
        }
    }
    if !names_it && git != folder.join(".git") && !known.holds(&common) {
        return Err(outside());
    }
    alternates(&common.join("objects"), 0, &mut HashSet::new())?;
    // The other worktrees' places: git looks whether they are there when it lists them.
    if let Some(all) = look(&common.join("worktrees")).ok_or_else(outside)? {
        for one in std::fs::read_dir(all).map_err(|_| outside())?.flatten() {
            let place = read_there(&one.path().join("gitdir"))?;
            if place.is_some_and(|place| is_network(&place)) {
                return Err(outside());
            }
        }
    }
    Ok(Spot {
        git,
        common,
        root: folder.to_path_buf(),
    })
}

/// Refuses object folders on another machine, `objects` itself or one it borrows from, or one of theirs in turn. Git also
/// takes a name in quotes, with escapes: git itself writes none, so a quoted one is refused.
fn alternates(objects: &Path, deep: usize, seen: &mut HashSet<PathBuf>) -> Result<(), CallError> {
    let objects = real(objects).ok_or_else(outside)?;
    if !seen.insert(objects.clone()) {
        return Ok(());
    }
    let named = read_there(&objects.join("info/alternates"))?.unwrap_or_default();
    for line in named.split('\n').filter(|line| !line.is_empty()) {
        if line.starts_with('#') {
            continue;
        }
        if deep == ALTERNATES_DEEP || line.starts_with('"') {
            return Err(outside());
        }
        // Windows drops spaces and a carriage return at a name's end, or refuses it: as git would find it, or not at all.
        alternates(&follow(&objects, line.trim_end())?, deep + 1, seen)?;
    }
    Ok(())
}

/// The path `named` in `folder`, when it is there and on this PC.
fn follow(folder: &Path, named: &str) -> Result<PathBuf, CallError> {
    if is_network(named) {
        return Err(outside());
    }
    real(&folder.join(named)).ok_or_else(outside)
}

fn read(file: &Path) -> Result<String, CallError> {
    let mut bytes = Vec::new();
    let file = std::fs::File::open(file).map_err(|_| outside())?;
    file.take(FILE_MOST + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| outside())?;
    if bytes.len() as u64 > FILE_MOST {
        return Err(outside());
    }
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

/// As `read`; none when there is no such file.
fn read_there(file: &Path) -> Result<Option<String>, CallError> {
    let there = look(file).ok_or_else(outside)?;
    there.map(|file| read(&file)).transpose()
}

/// What a config says of where the files are.
enum Key {
    /// `core.worktree`.
    Files,
    /// `core.bare`.
    Bare,
}

/// What a config says of where the files are, and nothing more of it. An error when one of its values, or of those it
/// includes, is a path on another machine: git may open any of them as it reads (an ignore list, a mail map). The address of
/// a remote is none of those.
fn config(file: &Path) -> Result<Vec<(Key, String)>, CallError> {
    let mut found = Vec::new();
    for entry in config_at(file, 0)? {
        // Without a value it is true.
        let value = entry.value.unwrap_or_else(|| "true".into());
        match (entry.section.as_str(), entry.key.as_str()) {
            ("core", "worktree") => found.push((Key::Files, value)),
            ("core", "bare") => found.push((Key::Bare, value.to_lowercase())),
            _ => {}
        }
    }
    Ok(found)
}

/// Adds the files `file` includes, and those they include in turn. What cannot be read includes nothing.
fn includes(file: &Path, home: &Path, deep: usize, found: &mut Vec<PathBuf>) {
    let Ok(Some(text)) = read_there(file) else {
        return;
    };
    for entry in entries(&text).unwrap_or_default() {
        let Some(value) = entry.value else { continue };
        if entry.key != "path" || !entry.section.starts_with("include") || is_network(&value) {
            continue;
        }
        let named = match value.strip_prefix("~/") {
            Some(rest) => home.join(rest),
            None => file.parent().unwrap_or(file).join(value),
        };
        if let Some(there) = place(&named)
            && !found.contains(&there)
        {
            found.push(there.clone());
            if deep < INCLUDES_MOST {
                includes(&there, home, deep + 1, found);
            }
        }
    }
}

/// The entries of `file` itself, those it includes judged and left out: git takes neither key from them.
fn config_at(file: &Path, deep: usize) -> Result<Vec<super::config_text::Entry>, CallError> {
    let Some(text) = read_there(file)? else {
        return Ok(Vec::new());
    };
    if deep > INCLUDES_MOST {
        return Err(outside());
    }
    let all = entries(&text).ok_or_else(outside)?;
    for entry in &all {
        let Some(value) = &entry.value else { continue };
        let address = ["url", "pushurl", "insteadof", "pushinsteadof"];
        if !address.contains(&entry.key.as_str()) && is_network(value) {
            return Err(outside());
        }
        // Whatever its condition: it may hold on the next call.
        if entry.key == "path" && entry.section.starts_with("include") {
            let included = match value.strip_prefix("~/") {
                Some(rest) => crate::commands::agents::user_home().join(rest),
                // Another person's home, or git's own folder.
                None if value.starts_with(['~', '%']) => return Err(outside()),
                None => file.parent().unwrap_or(file).join(value),
            };
            config_at(&included, deep + 1)?;
        }
    }
    Ok(all)
}

#[cfg(test)]
#[path = "repos_tests.rs"]
mod judged_tests;

#[cfg(test)]
pub mod tests {
    use std::process::Command;

    use super::*;
    use crate::db::{Db, projects};

    pub fn sh(dir: &Path, args: &[&str]) {
        let done = Command::new("git").arg("-C").arg(dir).args(args).output();
        let done = done.unwrap();
        assert!(
            done.status.success(),
            "{args:?}: {}",
            String::from_utf8_lossy(&done.stderr)
        );
    }

    pub fn put(file: &Path, text: &str) {
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(file, text).unwrap();
    }

    pub fn repository(at: &Path) {
        put(&at.join("a.txt"), "one\n");
        sh(at, &["init", "-q", "-b", "main"]);
        for (key, value) in [
            ("user.name", "t"),
            ("user.email", "t@t"),
            ("commit.gpgsign", "false"),
            ("core.autocrlf", "false"),
        ] {
            sh(at, &["config", key, value]);
        }
        sh(at, &["add", "-A"]);
        sh(at, &["commit", "-q", "-m", "first"]);
    }

    pub fn known(project: &Path) -> Known {
        let db = Db::open_in_memory().unwrap();
        db.with(|conn| projects::create(conn, &project.to_string_lossy()))
            .unwrap();
        Known::of(&db).unwrap()
    }

    pub fn at(known: &Known, folder: &Path) -> Result<Repo, String> {
        let place = serde_json::from_value(serde_json::json!(folder.to_string_lossy())).unwrap();
        Repo::of(known.clone(), &place).map_err(|err| err.kind.to_string())
    }

    pub fn change(path: &str, status: &str) -> ChangedFile {
        ChangedFile {
            path: path.into(),
            old_path: None,
            status: status.into(),
            added: None,
            removed: None,
        }
    }

    #[test]
    fn a_project_s_secrets_and_its_git_folder_stay_at_the_pc() {
        let dir = tempfile::tempdir().unwrap();
        let app = dir.path().join("app");
        // One of them committed: a browser gets it no more than one that is not.
        put(&app.join("web/.env"), "KEY=1\n");
        repository(&app);
        put(&app.join("web/.env"), "KEY=2\n");
        put(&app.join("a.txt"), "two\n");
        put(&app.join("deploy.pem"), "x");
        put(&app.join(".ssh/config"), "x");
        put(&app.join("new.txt"), "x");
        let known = known(&app);
        let repo = at(&known, &app).unwrap();
        let shown = |files: Vec<ChangedFile>| -> Vec<String> {
            files.into_iter().map(|file| file.path).collect()
        };
        let changes = repo.changes(review::changes(&app, None).unwrap());
        assert_eq!(shown(changes.files), ["a.txt", "new.txt"]);
        let state = repo.state(crate::repo::state(&app).unwrap());
        assert_eq!(shown(state.files), ["a.txt", "new.txt"]);
        assert_eq!(
            state.stamps.into_keys().collect::<Vec<_>>(),
            ["a.txt", "new.txt"]
        );
        let listed = repo.list(review::files(&app).unwrap()).files;
        assert_eq!(listed, ["a.txt", "new.txt"]);
        for shut in [
            ".git/config",
            ".GIT/config",
            "web/.env",
            "web/.ENV",
            "web//.env",
            "web/./.env/",
            "deploy.pem",
            ".ssh/config",
            "../app/a.txt",
            "gone.txt",
            "",
        ] {
            assert!(repo.file(shut).is_err(), "{shut}");
            assert!(repo.change(&change(shut, "untracked")).is_err(), "{shut}");
        }
        #[cfg(windows)]
        for shut in ["web/.env.", "web/.env ", "web/.env::$DATA", ".git./config"] {
            assert!(repo.file(shut).is_err(), "{shut}");
        }
        assert!(repo.file("new.txt").is_ok());
        assert!(repo.change(&change("web/.env", "modified")).is_err());
        // A file gone from the disk still has a change.
        assert!(repo.change(&change("gone.txt", "deleted")).is_ok());
        let mut renamed = change("shown.txt", "renamed");
        renamed.old_path = Some("web/.env".into());
        assert!(repo.change(&renamed).is_err());
        // The folder itself, and what lies in it, are no places either.
        assert!(at(&known, &app.join(".git")).is_err());
    }

    #[test]
    fn a_larger_repository_shows_the_project_s_own_part() {
        let dir = tempfile::tempdir().unwrap();
        let mono = dir.path().join("mono");
        put(&mono.join("packages/app/b.txt"), "one\n");
        put(&mono.join("packages/app-2/c.txt"), "one\n");
        repository(&mono);
        for file in ["private.txt", "packages/app/n.txt", "packages/app-2/n.txt"] {
            put(&mono.join(file), "new\n");
        }
        let app = mono.join("packages/app");
        let known = known(&app);
        let repo = at(&known, &app).unwrap();
        let changes = repo.changes(review::changes(&app, None).unwrap());
        assert_eq!(changes.files.len(), 1);
        assert_eq!(changes.files[0].path, "packages/app/n.txt");
        assert_eq!(
            repo.list(review::files(&app).unwrap()).files,
            ["packages/app/b.txt", "packages/app/n.txt"]
        );
        assert!(repo.file("packages/app/b.txt").is_ok());
        for above in [
            "private.txt",
            "a.txt",
            "packages/app-2/c.txt",
            "packages/app/../../a.txt",
        ] {
            assert!(repo.file(above).is_err(), "{above}");
        }
        assert!(repo.change(&change("a.txt", "modified")).is_err());
        assert!(at(&known, &mono).is_err());
    }

    #[test]
    fn a_repository_that_says_its_files_are_elsewhere_is_refused() {
        let dir = tempfile::tempdir().unwrap();
        let app = dir.path().join("app");
        repository(&app);
        let out = dir.path().join("elsewhere");
        put(&out.join("notes.txt"), "OUTSIDE");
        let slashed = |path: &Path| path.to_string_lossy().replace('\\', "/");
        let known = known(&app);
        for (name, lines) in [
            ("own", format!("[core]\n\tworktree = {}\n", slashed(&out))),
            (
                "one-line",
                format!("[Core] WorkTree=\"{}\"\n", slashed(&out)),
            ),
            // Git does not take it from a file the config includes, and its word is what counts.
            ("included", "[include]\n\tpath = more\n".to_string()),
        ] {
            let inner = app.join("vendor").join(name);
            repository(&inner);
            let config = inner.join(".git/config");
            let more = std::fs::read_to_string(&config).unwrap() + &lines;
            std::fs::write(&config, more).unwrap();
            put(
                &inner.join(".git/more"),
                &format!("[core]\nworktree = {}\n", slashed(&out)),
            );
            let refused = at(&known, &inner).err();
            let moved = (name != "included").then_some("outside");
            assert_eq!(refused.as_deref(), moved, "{name}");
        }
        // The same said by a bare repository's folder.
        let bare = app.join("vendor/bare");
        std::fs::create_dir_all(&bare).unwrap();
        sh(&bare, &["init", "-q", "--bare"]);
        let config = bare.join("config");
        let text = std::fs::read_to_string(&config).unwrap();
        let text = text.replace("bare = true", "bare = false")
            + &format!("[core]\n\tworktree = {}\n", slashed(&out));
        std::fs::write(&config, text).unwrap();
        assert!(at(&known, &bare).is_err());
        // One whose files are where it stands, a worktree of the project's, and no repository at all.
        assert!(at(&known, &app).unwrap().file("a.txt").is_ok());
        let tree = app.join(".dummyplane/worktrees/fix");
        sh(
            &app,
            &["worktree", "add", "-q", "-b", "fix", &slashed(&tree)],
        );
        assert!(at(&known, &tree).unwrap().file("a.txt").is_ok());
    }

    #[test]
    fn a_repository_that_names_another_machine_is_not_looked_at() {
        let dir = tempfile::tempdir().unwrap();
        let app = dir.path().join("app");
        repository(&app);
        let known = known(&app);
        let config = app.join(".git/config");
        let plain = std::fs::read_to_string(&config).unwrap();
        for lines in [
            "[core]\nworktree = //dp-none.invalid/x\n",
            "[core]\nworktree = \\\\\\\\dp-none.invalid\\\\x\n",
            "[core]\nexcludesFile = \"//dp-none.invalid/x\"\n",
            "[include]\npath = //dp-none.invalid/x\n",
            "[includeIf \"gitdir:a]b\"] path = //dp-none.invalid/x\n",
            "[core]\nwork\\\ntree = //dp-none.invalid/x\n",
        ] {
            std::fs::write(&config, format!("{plain}{lines}")).unwrap();
            assert!(at(&known, &app).is_err(), "{lines}");
        }
        // A remote on the person's own server is an address, not a file git opens as it reads.
        let remote = "[remote \"nas\"]\nurl = //dp-none.invalid/app.git\n";
        std::fs::write(&config, format!("{plain}{remote}")).unwrap();
        assert!(at(&known, &app).is_ok());
        let alternates = app.join(".git/objects/info/alternates");
        put(&alternates, "//dp-none.invalid/objects\n");
        assert!(at(&known, &app).is_err());
        put(&alternates, "");
        assert!(at(&known, &app).is_ok());
        let inner = app.join("vendor/x");
        put(&inner.join(".git"), "gitdir: //dp-none.invalid/x\n");
        assert!(at(&known, &inner).is_err());
    }
}
