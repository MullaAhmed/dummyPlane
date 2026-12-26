//! The repository a browser's folder is in, judged before git looks at it. Git finds the repository itself, and it may
//! stand above the project (a folder of a larger one) or say that its files are elsewhere (`core.worktree`). A browser
//! gets the files of the known projects alone, and nothing of a repository that names another machine: to look there
//! would already send it the person's Windows login.

use std::io::Read;
use std::path::{Path, PathBuf};

use super::CallError;
use super::places::{Known, Place, is_shut, outside, parts};
use crate::local_path::{is_network, real};
use crate::repo::RepoState;
use crate::review::{self, ChangedFile, Changes, FileList};

/// A git file read by hand: its first bytes.
const FILE_MOST: u64 = 1024 * 1024;
/// Config files that include one another, as deep as git goes.
const INCLUDES_MOST: usize = 10;

pub struct Repo {
    known: Known,
    /// The folder the browser named.
    pub dir: String,
    /// Where the repository's files start; none outside a repository.
    root: Option<PathBuf>,
    /// The projects' own parts of it, from its root; none when it is all theirs.
    own: Option<Vec<Vec<String>>>,
}

impl Repo {
    /// Off the async runtime: it reads the disk, and may ask git.
    pub fn of(known: Known, place: &Place) -> Result<Self, CallError> {
        let dir = known.open(place)?;
        let root = root_of(Path::new(&dir))?;
        let mut own = None;
        if let Some(root) = &root
            && !known.holds(root)
        {
            let top = parts(root);
            if !parts(Path::new(&dir)).starts_with(&top) {
                return Err(outside());
            }
            own = Some(known.below(&top));
        }
        Ok(Self {
            known,
            dir,
            root,
            own,
        })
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

    /// A file to be read from the disk: its real place is judged too.
    pub fn file(&self, path: &str) -> Result<(), CallError> {
        let root = self.root.as_ref().ok_or_else(outside)?;
        review::relative(path).map_err(|_| outside())?;
        if !self.keeps(path) {
            return Err(outside());
        }
        self.known.open_path(&root.join(path)).map(|_| ())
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

/// Where the files of the repository around `dir` start, git asked only where its own files say more than their place.
fn root_of(dir: &Path) -> Result<Option<PathBuf>, CallError> {
    let mut asks = false;
    for folder in dir.ancestors() {
        let dot = folder.join(".git");
        if dot.symlink_metadata().is_err() {
            // A bare repository's folder, which git takes as it stands.
            if is_git_folder(folder) {
                scan(folder)?;
                return ask(dir);
            }
            continue;
        }
        let there = real(&dot).ok_or_else(outside)?;
        let git = if there.is_dir() {
            there
        } else {
            let text = read(&there)?;
            let named = text.trim().strip_prefix("gitdir:").ok_or_else(outside)?;
            follow(folder, named.trim())?
        };
        let moved = scan(&git)?;
        if !is_git_folder(&git) {
            // Git may pass over it and go on up: what it finds is asked once all of them are judged.
            asks = true;
            continue;
        }
        return if moved || asks {
            ask(dir)
        } else {
            real(folder).map(Some).ok_or_else(outside)
        };
    }
    if asks { ask(dir) } else { Ok(None) }
}

/// Git's own word for it, judged as a place before it is looked at.
fn ask(dir: &Path) -> Result<Option<PathBuf>, CallError> {
    let Ok(root) = review::root(dir) else {
        return Ok(None);
    };
    if is_network(&root.to_string_lossy()) {
        return Err(outside());
    }
    real(&root).map(Some).ok_or_else(outside)
}

fn is_git_folder(folder: &Path) -> bool {
    let has = |name: &str| folder.join(name).symlink_metadata().is_ok();
    has("HEAD") && (has("commondir") || (has("objects") && has("refs")))
}

/// Reads what a git folder points to; whether it says where its files are. An error when any of it is on another machine.
fn scan(git: &Path) -> Result<bool, CallError> {
    let mut folders = vec![git.to_path_buf()];
    if let Some(common) = read_there(&git.join("commondir"))? {
        folders.push(follow(git, common.trim())?);
    }
    let mut moved = false;
    for folder in folders {
        for name in ["config", "config.worktree"] {
            moved |= config(&folder.join(name), 0)?;
        }
        let alternates = folder.join("objects/info/alternates");
        let named = read_there(&alternates)?.unwrap_or_default();
        if named.lines().any(is_network) {
            return Err(outside());
        }
    }
    Ok(moved)
}

/// The path `named` in `folder`, when it is on this PC.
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
    if file.symlink_metadata().is_err() {
        return Ok(None);
    }
    read(&real(file).ok_or_else(outside)?).map(Some)
}

/// Whether a config, with those it includes, says where the files are (`core.worktree`). An error when one of its values is
/// a path on another machine: git may open any of them as it reads (an ignore list, a mail map). The address of a remote
/// is none of those.
fn config(file: &Path, depth: usize) -> Result<bool, CallError> {
    let Some(text) = read_there(file)? else {
        return Ok(false);
    };
    if depth > INCLUDES_MOST {
        return Err(outside());
    }
    let text = text.replace("\r\n", "\n").replace("\\\n", "");
    let mut section = String::new();
    let mut moved = false;
    for line in text.lines() {
        let mut line = line.trim();
        if line.starts_with('[') {
            // A key may follow its section on the same line; a `]` in a quoted name is not its end.
            let mut quoted = false;
            let end = line.char_indices().find(|(at, c)| {
                quoted ^= *c == '"' && !line[..*at].ends_with('\\');
                *c == ']' && !quoted
            });
            let end = end.map_or(line.len(), |(at, _)| at + 1);
            section = line[..end].to_lowercase();
            line = line[end..].trim();
        }
        let Some((key, value)) = line.split_once('=') else {
            continue;
        };
        let key = key.trim().to_lowercase();
        let address = ["url", "pushurl", "insteadof", "pushinsteadof"].contains(&key.as_str());
        if !address && is_network(value) {
            return Err(outside());
        }
        moved |= key == "worktree";
        if key == "path" && section.starts_with("[include") {
            let named = value.replace('"', "").replace("\\\\", "\\");
            let named = named.split(['#', ';']).next().unwrap_or_default().trim();
            let included = match named.strip_prefix("~/") {
                Some(rest) => crate::commands::agents::user_home().join(rest),
                None => file.parent().unwrap_or(file).join(named),
            };
            moved |= config(&included, depth + 1)?;
        }
    }
    Ok(moved)
}

#[cfg(test)]
mod tests {
    use std::process::Command;

    use super::*;
    use crate::db::{Db, projects};

    fn sh(dir: &Path, args: &[&str]) {
        let done = Command::new("git").arg("-C").arg(dir).args(args).output();
        let done = done.unwrap();
        assert!(
            done.status.success(),
            "{args:?}: {}",
            String::from_utf8_lossy(&done.stderr)
        );
    }

    fn put(file: &Path, text: &str) {
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(file, text).unwrap();
    }

    fn repository(at: &Path) {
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

    fn known(project: &Path) -> Known {
        let db = Db::open_in_memory().unwrap();
        db.with(|conn| projects::create(conn, &project.to_string_lossy()))
            .unwrap();
        Known::of(&db).unwrap()
    }

    fn at(known: &Known, folder: &Path) -> Result<Repo, String> {
        let place = serde_json::from_value(serde_json::json!(folder.to_string_lossy())).unwrap();
        Repo::of(known.clone(), &place).map_err(|err| err.kind.to_string())
    }

    fn change(path: &str, status: &str) -> ChangedFile {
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
