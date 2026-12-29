//! The project's own setup: what the agents' programs load by themselves from the folder they start in
//! (docs/design/library.md, "What it covers"), as the things a user approves. Each is made of pieces: a file by its
//! content, or one setting of a file by its value, each at its path from the repository's root. Looking changes nothing.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use super::fingerprint::{self, content};
/// For a look that is for a list on screen: it gives way to a start's.
pub use super::looks::in_background;
use super::looks::{self, Looks};
use super::parts::{real, roots};
use super::settings::{self, Format, Thing};
use super::{Held, HeldWhy, secrets};
use crate::git::{self, Asked};
use crate::process::output_within;
use crate::sync::lock;
use crate::{skills, studio};

/// The programs whose setup is looked at.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Program {
    Claude,
    Codex,
    Gemini,
    Grok,
}

use Program::{Claude, Codex, Gemini, Grok};

/// One content at one place: what an approval is kept by.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct Piece {
    /// From the repository's root, with forward slashes (`.dummyplane/…`: from the project's folder).
    pub path: String,
    /// The place of a setting in the file; empty for a whole file.
    pub entry: String,
    pub digest: String,
}

/// What the user approves as one thing: a hook with the script it names, a server, a skill with all its files.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Unit {
    /// The same for the same thing at the next look, changed or not, but for a hook or a permission, whose place holds
    /// several.
    pub id: String,
    pub what: Thing,
    pub name: String,
    /// Runs programs or gives rights, by its kind or by what a text's front matter says.
    pub runs: bool,
    /// The programs a start here loads it in.
    pub programs: Vec<Program>,
    /// Its file or folder.
    pub path: String,
    /// What it runs or allows, in full, without what looks secret; none for a text.
    pub shown: Option<String>,
    /// Over all its pieces. None while it is held.
    pub fingerprint: Option<String>,
    /// Why it cannot be compared, and so cannot be approved.
    pub held: Option<Held>,
    #[serde(skip)]
    pub pieces: Vec<Piece>,
}

#[derive(Debug, Clone, Default)]
pub struct Setup {
    /// What runs something first, then by kind and path.
    pub units: Vec<Unit>,
    /// Whether the subfolders' skills were looked for, all of them.
    pub subfolders: bool,
    /// The folder is in a repository, and git did not say which subfolders have skills: the ones it last named were looked
    /// at, and there may be more.
    pub unanswered: bool,
    /// The text of each piece, when asked for: a whole file that is text, not too long and without a secret; a setting as
    /// it is shown.
    pub texts: HashMap<Piece, String>,
}

/// Where a program looks, and how what is there counts.
struct Place {
    at: &'static str,
    how: How,
    by: &'static [Program],
}

enum How {
    Settings(Format),
    /// Each folder in it is one thing.
    Folders(Thing),
    /// Each file in it with one of these ends, at any depth; every file when there is none.
    Files(Thing, &'static [&'static str]),
    /// Each file in it, but those under one of these names.
    Rest(Thing, &'static [&'static str]),
    /// It is one thing, a file.
    One(Thing),
}

use How::{Files, Folders, One, Rest, Settings};

const PLACES: &[Place] = &[
    Place {
        at: ".claude/settings.json",
        how: Settings(Format::Claude { local: false }),
        by: &[Claude, Grok],
    },
    Place {
        at: ".claude/settings.local.json",
        how: Settings(Format::Claude { local: true }),
        by: &[Claude, Grok],
    },
    Place {
        at: ".claude/scheduled_tasks.json",
        how: Settings(Format::Schedule),
        by: &[Claude],
    },
    // Prompts with a schedule of their own. 2.1.353 opens them at each start and has their switch off: nothing ran.
    Place {
        at: ".claude/routines",
        how: Rest(Thing::Schedule, &[".state"]),
        by: &[Claude],
    },
    // What a bare `/loop` does.
    Place {
        at: ".claude/loop.md",
        how: One(Thing::Command),
        by: &[Claude],
    },
    Place {
        at: ".mcp.json",
        how: Settings(Format::Mcp),
        by: &[Claude, Grok],
    },
    Place {
        at: ".claude/skills",
        how: Folders(Thing::Skill),
        by: &[Claude, Grok],
    },
    Place {
        at: ".claude/commands",
        how: Files(Thing::Command, &["md"]),
        by: &[Claude, Grok],
    },
    Place {
        at: ".claude/agents",
        how: Files(Thing::Subagent, &["md"]),
        by: &[Claude, Grok],
    },
    Place {
        at: ".claude/output-styles",
        how: Files(Thing::OutputStyle, &["md"]),
        by: &[Claude],
    },
    Place {
        at: ".claude/workflows",
        how: Files(Thing::Workflow, &[]),
        by: &[Claude],
    },
    Place {
        at: ".claude/plugins",
        how: Folders(Thing::Plugin),
        by: &[Grok],
    },
    Place {
        at: ".codex/config.toml",
        how: Settings(Format::Codex),
        by: &[Codex],
    },
    Place {
        at: ".codex/hooks.json",
        how: Settings(Format::Hooks),
        by: &[Codex],
    },
    Place {
        at: ".codex/rules",
        how: Files(Thing::Rule, &["rules"]),
        by: &[Codex],
    },
    Place {
        at: ".codex/agents",
        how: Files(Thing::Subagent, &["toml"]),
        by: &[Codex],
    },
    Place {
        at: ".codex/skills",
        how: Folders(Thing::Skill),
        by: &[Codex],
    },
    Place {
        at: ".agents/skills",
        how: Folders(Thing::Skill),
        by: &[Codex, Gemini, Grok],
    },
    Place {
        at: ".agents/commands",
        how: Files(Thing::Command, &["md"]),
        by: &[Grok],
    },
    Place {
        at: ".gemini/settings.json",
        how: Settings(Format::Gemini),
        by: &[Gemini],
    },
    Place {
        at: ".gemini/skills",
        how: Folders(Thing::Skill),
        by: &[Gemini],
    },
    Place {
        at: ".gemini/extensions",
        how: Folders(Thing::Plugin),
        by: &[Gemini],
    },
    Place {
        at: ".gemini/commands",
        how: Files(Thing::Command, &[]),
        by: &[Gemini],
    },
    Place {
        at: ".gemini/agents",
        how: Files(Thing::Subagent, &[]),
        by: &[Gemini],
    },
    Place {
        at: ".gemini/policies",
        how: Files(Thing::Rule, &[]),
        by: &[Gemini],
    },
    Place {
        at: ".gemini",
        how: Rest(
            Thing::File,
            &[
                "settings.json",
                "skills",
                "extensions",
                "commands",
                "agents",
                "policies",
                "GEMINI.md",
            ],
        ),
        by: &[Gemini],
    },
    Place {
        at: ".grok/config.toml",
        how: Settings(Format::Grok),
        by: &[Grok],
    },
    Place {
        at: ".grok/skills",
        how: Folders(Thing::Skill),
        by: &[Grok],
    },
    Place {
        at: ".grok/plugins",
        how: Folders(Thing::Plugin),
        by: &[Grok],
    },
    Place {
        at: ".grok/hooks",
        how: Files(Thing::Hook, &[]),
        by: &[Grok],
    },
    Place {
        at: ".grok/commands",
        how: Files(Thing::Command, &[]),
        by: &[Grok],
    },
    Place {
        at: ".grok/agents",
        how: Files(Thing::Subagent, &[]),
        by: &[Grok],
    },
    Place {
        at: ".grok/workflows",
        how: Files(Thing::Workflow, &[]),
        by: &[Grok],
    },
    Place {
        at: ".grok",
        how: Rest(
            Thing::File,
            &[
                "config.toml",
                "skills",
                "plugins",
                "hooks",
                "commands",
                "agents",
                "workflows",
                "rules",
            ],
        ),
        by: &[Grok],
    },
    Place {
        at: ".cursor/hooks.json",
        how: Settings(Format::Hooks),
        by: &[Grok],
    },
    Place {
        at: ".cursor/mcp.json",
        how: Settings(Format::Mcp),
        by: &[Grok],
    },
    Place {
        at: ".cursor/skills",
        how: Folders(Thing::Skill),
        by: &[Grok],
    },
];

/// Claude's folders that a worktree without one of its own takes from the main checkout (seen on 2.1.353).
const FROM_MAIN: [&str; 3] = [".claude/skills", ".claude/commands", ".claude/agents"];
/// dummyPlane's own skills, which every program may be given: read from the project's folder, whatever folder a start uses.
const OWN_SKILLS: &str = ".dummyplane/skills";
/// What one thing holds at most: past it, it is held. A skill with its own dependencies may have thousands of files.
const MAX_FILES: usize = 10_000;
const MAX_BYTES: u64 = 256 * 1024 * 1024;
/// What one look reads at most.
const MAX_ALL: usize = 40_000;
const MAX_DEPTH: usize = 32;
/// A text kept to show later what changed.
const MAX_TEXT: usize = 64 * 1024;
/// git's time to say which subfolders have skills, the repositories inside included.
const GIT_LIMIT: Duration = Duration::from_secs(5);
/// How many repositories inside one another are asked at once, and at most (each takes two git calls).
const REPOS_AT_ONCE: usize = 4;
const MAX_REPOS: usize = 256;
/// What is read of a file for its front matter.
const FRONT: usize = 64 * 1024;

/// What a start in `folder` would load. `keep`: the texts too, for an approval.
pub fn look(project: &Path, folder: &Path, keep: bool) -> Setup {
    look_within(project, folder, keep, git_limit(folder))
}

/// The looks at a folder's setup, shared by those who ask together and run a few at a time (`looks`).
static LOOKS: LazyLock<Looks<(PathBuf, PathBuf, bool), Setup>> = LazyLock::new(Looks::new);

/// A folder as the key of its look: written one way, and on Windows in any case.
fn key_of(path: &Path) -> PathBuf {
    let bare: PathBuf = path.components().collect();
    if cfg!(windows) {
        PathBuf::from(bare.to_string_lossy().to_lowercase())
    } else {
        bare
    }
}

/// `look`, with the time git has to answer (a test's own), counted from the moment the look has its turn.
pub(super) fn look_within(project: &Path, folder: &Path, keep: bool, limit: Duration) -> Setup {
    let key = (key_of(project), key_of(folder), keep);
    LOOKS.get(key, looks::for_a_start(), || {
        look_now(project, folder, keep, limit)
    })
}

fn look_now(project: &Path, folder: &Path, keep: bool, limit: Duration) -> Setup {
    let repo = Repo::of(folder);
    let mut scan = Scan::new(&repo);
    std::thread::scope(|scope| {
        // git beside the reading of the folders: it is the slower of the two.
        let nested = scope.spawn(|| nested_skills(&repo, folder, limit));
        for (above, root) in repo.roots.iter().enumerate() {
            let own = is_home(root);
            for place in PLACES {
                // `~/.claude` and the like are the user's own setup, not a project's.
                if !own || place.at == ".mcp.json" {
                    scan.place(place, root, above > 0);
                }
            }
        }
        scan.of_the_main_checkout();
        // Outside a repository Claude Code goes on to the top of the disk (tried on 2.1.353).
        if !repo.top.join(".git").exists() {
            for above in folder.ancestors().skip(1).filter(|dir| !is_home(dir)) {
                scan.of_another_folder(above);
            }
        }
        scan.folders(
            Thing::Skill,
            &project.join(".dummyplane").join("skills"),
            OWN_SKILLS,
            &[Claude, Codex, Gemini, Grok],
        );
        let nested = nested.join().unwrap_or_else(|_| Nested {
            dirs: BTreeSet::new(),
            answer: Answer::None,
        });
        for dir in nested.dirs {
            let shown = repo.shown(&dir);
            scan.folders(Thing::Skill, &dir, &shown, &[Claude]);
        }
        scan.finish(nested.answer, keep)
    })
}

/// Whether Claude Code may load a skill that lies in `dir`, a folder its settings give a start in `folder`
/// (`permissions.additionalDirectories`). By them it loads nothing of `dir` itself; and what lies below only once it works
/// there, where `dir` is in `folder` and git does not ignore it (tried on 2.1.353 to 2.1.358). Where git gives no answer, what
/// it said last counts; none where it never said: it may.
pub fn loads_from_added(folder: &Path, dir: &Path) -> Option<bool> {
    loads_within(folder, dir, GIT_LIMIT)
}

/// `loads_from_added`, with the time git has to answer (a test's own).
pub(super) fn loads_within(folder: &Path, dir: &Path, limit: Duration) -> Option<bool> {
    let is_in = |dir: &Path, folder: &Path| key_of(dir).starts_with(key_of(folder));
    let really = || {
        real(dir)
            .zip(real(folder))
            .is_some_and(|(dir, folder)| is_in(&dir, &folder))
    };
    if !is_in(dir, folder) && !really() {
        return Some(false);
    }
    ignored(folder, dir, limit).map(|ignored| !ignored)
}

/// What git last said of each folder and one in it: whether it ignores that.
static IGNORED: LazyLock<Mutex<HashMap<(PathBuf, PathBuf), bool>>> =
    LazyLock::new(Default::default);

/// Whether git says that it ignores `dir`, asked in `folder`; what it said last, when it gives no answer.
fn ignored(folder: &Path, dir: &Path, limit: Duration) -> Option<bool> {
    let key = (key_of(folder), key_of(dir));
    let said = git::command(folder, Asked::Unasked)
        .ok()
        .and_then(|mut command| {
            command.args(["check-ignore", "-q", "--"]).arg(dir);
            output_within(&mut command, limit).ok()
        });
    match said {
        Some(said) => {
            let ignored = said.status.success();
            lock(&IGNORED).insert(key, ignored);
            Some(ignored)
        }
        None => lock(&IGNORED).get(&key).copied(),
    }
}

/// What Claude Code could load of a folder a start is given beside its own (`loads_from_added`): its skills and those of the
/// folders below, neither commands nor subagents (tried on 2.1.353 to 2.1.358). Nothing of it is the project's, so that nobody
/// approves it. False when the look stopped at its own limit, before it had been in every folder: git has no part in it. No
/// folder is passed over: Claude Code loads the skills of one in `node_modules`, `target` or `.git` too (tried on 2.1.358).
pub fn of_added(dir: &Path) -> (Vec<Unit>, bool) {
    let repo = Repo {
        roots: vec![dir.to_path_buf()],
        top: dir.to_path_buf(),
    };
    let mut scan = Scan::new(&repo);
    let (below, whole) = skills_below(dir);
    for path in std::iter::once(skills_of(dir)).chain(below) {
        let shown = path.to_string_lossy().replace('\\', "/");
        scan.one_of_claudes(".claude/skills", &path, &shown);
    }
    (scan.finish(Answer::Whole, false).units, whole)
}

/// The skills folders below one that is in no repository, each folder looked in, links not followed.
fn skills_below(dir: &Path) -> (Vec<PathBuf>, bool) {
    const MOST: usize = 5_000;
    const LIMIT: Duration = Duration::from_millis(500);
    let began = Instant::now();
    let mut found = Vec::new();
    let mut level = vec![dir.to_path_buf()];
    let mut looked = 0;
    while let Some(at) = level.pop() {
        looked += 1;
        if looked > MOST || began.elapsed() > LIMIT {
            return (found, false);
        }
        for entry in std::fs::read_dir(&at).into_iter().flatten().flatten() {
            if !entry.file_type().is_ok_and(|kind| kind.is_dir()) {
                continue;
            }
            let path = entry.path();
            let claudes = entry.file_name().eq_ignore_ascii_case(".claude");
            if !claudes {
                level.push(path);
            } else if at != dir && path.join("skills").is_dir() {
                found.push(path.join("skills"));
            }
        }
    }
    (found, true)
}

/// Whether a folder is the user's own, whose `.claude` and the like are no project's.
pub fn is_home(folder: &Path) -> bool {
    home().is_some_and(|home| same_folder(folder, &home))
}

/// The folders whose trust Codex goes by for a start in `folder`: each up to the repository's root, and the main checkout of a
/// worktree.
pub fn trusted_by(folder: &Path) -> Vec<PathBuf> {
    let Repo { mut roots, top } = Repo::of(folder);
    // Git writes it with forward slashes.
    roots.extend(main_checkout(&top).map(|main| main.components().collect::<PathBuf>()));
    roots
}

fn home() -> Option<PathBuf> {
    let home = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME"))?;
    Some(PathBuf::from(home))
}

fn same_folder(a: &Path, b: &Path) -> bool {
    let bare = |path: &Path| path.components().collect::<PathBuf>();
    if cfg!(windows) {
        bare(a)
            .as_os_str()
            .eq_ignore_ascii_case(bare(b).as_os_str())
    } else {
        bare(a) == bare(b)
    }
}

/// What git said of the subfolders.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Answer {
    Whole,
    /// None in time, or not from every repository inside.
    None,
    /// There is no repository to ask.
    NoRepository,
}

struct Nested {
    dirs: BTreeSet<PathBuf>,
    answer: Answer,
}

/// The last whole answer for each folder, for a start at which git gives none.
static LAST: LazyLock<Mutex<HashMap<PathBuf, BTreeSet<PathBuf>>>> = LazyLock::new(Default::default);

/// The `.claude/skills` folders under `folder`, its own left out: as git lists them, or listed them last.
fn nested_skills(repo: &Repo, folder: &Path, limit: Duration) -> Nested {
    if !repo.top.join(".git").exists() {
        return Nested {
            dirs: BTreeSet::new(),
            answer: Answer::NoRepository,
        };
    }
    let (mut dirs, whole) = skills_under(folder, Instant::now() + limit);
    dirs.remove(&skills_of(folder));
    if whole {
        lock(&LAST).insert(folder.to_path_buf(), dirs.clone());
        return Nested {
            dirs,
            answer: Answer::Whole,
        };
    }
    #[cfg(test)]
    if let Some(fake) = fake_for(folder) {
        fake.missed.fetch_add(1, Ordering::Relaxed);
    }
    log::warn!(
        "git did not say in time which subfolders of {} have skills ({} git calls since the start)",
        folder.display(),
        GIT_CALLS.load(Ordering::Relaxed)
    );
    dirs.extend(lock(&LAST).get(folder).into_iter().flatten().cloned());
    Nested {
        dirs,
        answer: Answer::None,
    }
}

fn skills_of(folder: &Path) -> PathBuf {
    folder.join(".claude").join("skills")
}

/// The skills folders in the repository at `folder` and in those inside it, and whether each of them answered by `until`.
fn skills_under(folder: &Path, until: Instant) -> (BTreeSet<PathBuf>, bool) {
    let mut found = BTreeSet::new();
    let mut whole = true;
    let mut asked = 0;
    let mut level = vec![folder.to_path_buf()];
    while !level.is_empty() {
        asked += level.len();
        if asked > MAX_REPOS {
            return (found, false);
        }
        let mut below = Vec::new();
        for some in level.chunks(REPOS_AT_ONCE) {
            let answers: Vec<InRepo> = std::thread::scope(|scope| {
                let asked: Vec<_> = some
                    .iter()
                    .map(|repo| scope.spawn(move || skills_in(repo, until)))
                    .collect();
                asked
                    .into_iter()
                    .map(|one| one.join().unwrap_or_default())
                    .collect()
            });
            for answer in answers {
                whole &= answer.whole;
                found.extend(answer.skills);
                below.extend(answer.repos);
            }
        }
        level = below;
    }
    (found, whole)
}

/// How many times git was asked for the skills of subfolders since the app began: what a start costs in git, for the log.
static GIT_CALLS: AtomicUsize = AtomicUsize::new(0);

/// What a test makes of git in the folders under `under`: how it answers a call that has `left` to do it (none: it did
/// not in time), and the time a look gives it. Elsewhere git is the real one.
#[cfg(test)]
pub(super) type GitAnswer = Box<dyn Fn(&Path, Duration) -> Option<Vec<u8>> + Send + Sync>;

#[cfg(test)]
pub(super) struct FakeGit {
    pub(super) under: PathBuf,
    pub(super) answer: GitAnswer,
    pub(super) limit: Duration,
    /// The calls it was asked, and the looks it did not answer in time.
    pub(super) calls: AtomicUsize,
    pub(super) missed: AtomicUsize,
}

#[cfg(test)]
pub(super) static FAKE_GIT: Mutex<Vec<std::sync::Arc<FakeGit>>> = Mutex::new(Vec::new());

#[cfg(test)]
fn fake_for(folder: &Path) -> Option<std::sync::Arc<FakeGit>> {
    let fakes = lock(&FAKE_GIT);
    fakes
        .iter()
        .find(|fake| folder.starts_with(&fake.under))
        .cloned()
}

/// One `git ls-files` of `repo` that has until `until` to answer; none when it did not, or git could not run.
fn ask_git(repo: &Path, of: &[&str], index: Option<&Path>, until: Instant) -> Option<Vec<u8>> {
    #[cfg(test)]
    if let Some(fake) = fake_for(repo) {
        let left = until.saturating_duration_since(Instant::now());
        if left.is_zero() {
            return None;
        }
        fake.calls.fetch_add(1, Ordering::Relaxed);
        return (fake.answer)(repo, left);
    }
    let mut command = git::command(repo, Asked::Unasked).ok()?;
    command.args(["ls-files", "-z"]).args(of);
    if let Some(index) = index {
        command.env("GIT_INDEX_FILE", index);
    }
    let left = until.saturating_duration_since(Instant::now());
    if left.is_zero() {
        return None;
    }
    GIT_CALLS.fetch_add(1, Ordering::Relaxed);
    let output = output_within(&mut command, left).ok()?;
    output.status.success().then_some(output.stdout)
}

/// The time git has to say which subfolders have skills in `folder`.
fn git_limit(folder: &Path) -> Duration {
    #[cfg(test)]
    if let Some(fake) = fake_for(folder) {
        return fake.limit;
    }
    let _ = folder;
    GIT_LIMIT
}

#[derive(Default)]
struct InRepo {
    skills: BTreeSet<PathBuf>,
    /// The repositories in it: of these git gives the folder and nothing more.
    repos: Vec<PathBuf>,
    /// Whether git gave both its lists. What one of them names counts without the other.
    whole: bool,
}

/// What one repository has of them, from git's two lists: what is ignored is not loaded, unless it is committed.
fn skills_in(repo: &Path, until: Instant) -> InRepo {
    // With an index that is not there, every file counts as new. So git says of a submodule that it is a repository, and goes
    // into a folder the index calls one and is none; with the index it says nothing of either.
    let no_index = std::env::temp_dir().join(format!("dummyplane-{}", uuid::Uuid::new_v4()));
    let list = |of: &[&str], index: Option<&Path>| ask_git(repo, of, index, until);
    let (committed, there) = std::thread::scope(|scope| {
        // In any letters: Windows and macOS open `.Claude` as `.claude`, and git tells them apart.
        let committed = scope.spawn(|| {
            let places = [
                ":(glob,icase)**/.claude/skills/**",
                ":(glob,icase)**/.claude/skills",
                ":(glob,icase)**/.claude",
            ];
            list(&[&["--cached", "--"][..], &places[..]].concat(), None)
        });
        let there = list(&["--others", "--exclude-standard"], Some(&no_index));
        (committed.join().ok().flatten(), there)
    });
    let mut found = InRepo {
        whole: committed.is_some() && there.is_some(),
        ..InRepo::default()
    };
    for file in [committed, there]
        .iter()
        .flatten()
        .flat_map(|listed| listed.split(|byte| *byte == 0))
    {
        let bare = file.strip_suffix(b"/").unwrap_or(file);
        let is_repo = bare.len() < file.len();
        let lower = [b"/".as_slice(), &bare.to_ascii_lowercase(), b"/"].concat();
        // Or the folder above it alone: a repository of its own, or a link.
        let at = (lower.windows(SKILLS_AT.len()))
            .position(|part| part == SKILLS_AT)
            .or_else(|| Some(lower.strip_suffix(b"/.claude/")?.len()));
        if at.is_none() && !is_repo {
            continue;
        }
        let Ok(bare) = std::str::from_utf8(bare) else {
            found.whole = false;
            continue;
        };
        if let Some(at) = at {
            // Counted with the slash put before it: one less is the end of the folder that holds it.
            let holds = &bare[..at.saturating_sub(1)];
            found.skills.insert(skills_of(&within(repo, holds)));
        }
        let inside = within(repo, bare);
        if is_repo && !is_claudes_worktree(&lower, &inside) {
            found.repos.push(inside);
        }
    }
    found
}

/// What an add-on may say of itself and bring nothing that decides for the program.
const PLAIN: [&str; 16] = [
    "$schema",
    "name",
    "version",
    "description",
    "displayName",
    "author",
    "homepage",
    "repository",
    "license",
    "keywords",
    "commands",
    "agents",
    "skills",
    "outputStyles",
    "mcpServers",
    "lspServers",
];

/// Whether an add-on in a folder of skills brings hooks or code of its own, or says of itself what this does not know. Only its
/// own folder's count for Claude Code 2.1.353, and all of its files are in its fingerprint.
fn may_bring_code(dir: &Path) -> bool {
    let manifest = dir.join(".claude-plugin").join("plugin.json");
    let plain = fingerprint::read_within(&manifest, "plugin.json", MAX_SETTINGS)
        .ok()
        .and_then(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok())
        .and_then(|said| {
            Some(
                said.as_object()?
                    .keys()
                    .all(|key| PLAIN.contains(&key.as_str())),
            )
        });
    dir.join("hooks").exists() || plain != Some(true)
}

const SKILLS_AT: &[u8] = b"/.claude/skills/";

/// A worktree Claude Code made under `.claude/worktrees`: a whole copy of the project, looked at when a start is made there.
fn is_claudes_worktree(lower: &[u8], folder: &Path) -> bool {
    lower.starts_with(b"/.claude/worktrees/") && folder.join(".git").is_file()
}

fn within(root: &Path, path: &str) -> PathBuf {
    path.split('/')
        .filter(|part| !part.is_empty())
        .fold(root.to_path_buf(), |path, part| path.join(part))
}

/// The repository as a start in one folder sees it.
struct Repo {
    /// The folder of the start, then each one above it up to the repository's root.
    roots: Vec<PathBuf>,
    top: PathBuf,
}

impl Repo {
    fn of(folder: &Path) -> Repo {
        let roots = roots(folder);
        let top = roots
            .last()
            .cloned()
            .unwrap_or_else(|| folder.to_path_buf());
        Repo { roots, top }
    }

    fn shown(&self, path: &Path) -> String {
        path.strip_prefix(&self.top)
            .unwrap_or(path)
            .components()
            .filter(|part| !matches!(part, Component::CurDir))
            .map(|part| part.as_os_str().to_string_lossy())
            .collect::<Vec<_>>()
            .join("/")
    }
}

/// Whether a place is looked at for Claude Code.
#[cfg(test)]
pub fn covers(path: &str) -> bool {
    PLACES
        .iter()
        .any(|place| place.at == path && place.by.contains(&Claude))
}

/// Where a path of the project stands in the pieces: from the repository's root, or from the project's folder for what is
/// dummyPlane's.
pub fn place_of(project: &Path, path: &str) -> String {
    let path = path.replace('\\', "/");
    if path.starts_with(".dummyplane/") {
        return path;
    }
    let repo = Repo::of(project);
    repo.shown(&within(project, &path))
}

/// Where a path as the pieces and the units name it is on the disk.
pub fn file_at(project: &Path, folder: &Path, path: &str) -> PathBuf {
    if path.starts_with(".dummyplane/") {
        return within(project, path);
    }
    // Above what is no repository, or in a folder added to a start.
    if Path::new(path).is_absolute() {
        return PathBuf::from(path);
    }
    let top = Repo::of(folder).top;
    let there = within(&top, path);
    if there.exists() {
        return there;
    }
    // What a worktree takes from the main checkout.
    main_checkout(&top)
        .map(|main| within(&main, path))
        .filter(|there| there.exists())
        .unwrap_or(there)
}

/// The text of a piece that a look at the setup did not read: a file of the Library, a program one of its servers runs.
/// None as for `text_to_keep`, or when the file is no longer the piece.
pub fn text_of(project: &Path, folder: &Path, piece: &Piece) -> Option<String> {
    if !piece.entry.is_empty() || piece.path.is_empty() {
        return None;
    }
    let path = file_at(project, folder, &piece.path);
    let bytes = fingerprint::read_within(&path, &piece.path, MAX_BYTES).ok()?;
    (content(&bytes) == piece.digest)
        .then(|| text_to_keep(&piece.path, &bytes))
        .flatten()
}

/// The main checkout of a linked worktree, from what its `.git` file says.
fn main_checkout(top: &Path) -> Option<PathBuf> {
    let said = std::fs::read_to_string(top.join(".git")).ok()?;
    let dir = PathBuf::from(said.trim().strip_prefix("gitdir:")?.trim());
    let dir = if dir.is_absolute() {
        dir
    } else {
        top.join(dir)
    };
    let trees = dir.parent()?;
    let git = trees.parent()?;
    (trees.file_name()? == "worktrees" && git.file_name()? == ".git")
        .then(|| git.parent().map(Path::to_path_buf))?
}

/// A file to read, and how it is named.
struct Todo {
    path: PathBuf,
    shown: String,
    /// Its first lines say what it is called and what rights it takes.
    head: bool,
}

/// A thing as it was found, its files not read yet.
struct Draft {
    what: Thing,
    id: String,
    name: String,
    programs: Vec<Program>,
    path: String,
    shown: Option<String>,
    files: Vec<usize>,
    entries: Vec<Piece>,
    held: Option<Held>,
}

struct Scan<'a> {
    repo: &'a Repo,
    files: Vec<Todo>,
    /// Each file once, however many things name it.
    known: HashMap<PathBuf, usize>,
    drafts: Vec<Draft>,
    entry_texts: HashMap<Piece, String>,
}

impl<'a> Scan<'a> {
    fn new(repo: &'a Repo) -> Scan<'a> {
        Scan {
            repo,
            files: Vec::new(),
            known: HashMap::new(),
            drafts: Vec::new(),
            entry_texts: HashMap::new(),
        }
    }

    /// The skills, commands and subagents of a folder that is none of the repository's, each by its whole path.
    fn of_another_folder(&mut self, dir: &Path) {
        for at in FROM_MAIN {
            let path = within(dir, at);
            let shown = path.to_string_lossy().replace('\\', "/");
            self.one_of_claudes(at, &path, &shown);
        }
    }

    /// `at`: one of `FROM_MAIN`.
    fn one_of_claudes(&mut self, at: &str, path: &Path, shown: &str) {
        match at {
            ".claude/skills" => self.folders(Thing::Skill, path, shown, &[Claude]),
            ".claude/commands" => {
                self.each_file(Thing::Command, path, shown, &["md"], &[], &[Claude]);
            }
            _ => self.each_file(Thing::Subagent, path, shown, &["md"], &[], &[Claude]),
        }
    }

    fn place(&mut self, place: &Place, root: &Path, above: bool) {
        let path = within(root, place.at);
        let shown = self.repo.shown(&path);
        match place.how {
            Settings(format) => {
                // Claude Code reads its settings files, and what it scheduled, from the folder it starts in alone.
                let claude_above =
                    above && matches!(format, Format::Claude { .. } | Format::Schedule);
                let by: Vec<Program> = place
                    .by
                    .iter()
                    .copied()
                    .filter(|program| !(claude_above && *program == Claude))
                    .collect();
                // Nothing reads it there: it is no part of this start.
                if !by.is_empty() {
                    self.settings(format, &path, &shown, &by);
                }
            }
            Folders(what) => self.folders(what, &path, &shown, place.by),
            Files(what, ends) => self.each_file(what, &path, &shown, ends, &[], place.by),
            Rest(what, but) => self.each_file(what, &path, &shown, &[], but, place.by),
            One(what) => self.one_file(what, path, shown, place.by),
        }
    }

    fn of_the_main_checkout(&mut self) {
        let Some(main) = main_checkout(&self.repo.top) else {
            return;
        };
        for at in FROM_MAIN {
            let own = self.repo.roots.iter().any(|root| within(root, at).is_dir());
            if own {
                continue;
            }
            self.one_of_claudes(at, &within(&main, at), at);
        }
    }

    fn draft(&mut self, what: Thing, name: &str, shown: &str, by: &[Program]) -> Draft {
        Draft {
            what,
            id: format!("{}:{shown}", what.word()),
            name: name.to_string(),
            programs: by.to_vec(),
            path: shown.to_string(),
            shown: None,
            files: Vec::new(),
            entries: Vec::new(),
            held: None,
        }
    }

    fn hold(&mut self, what: Thing, name: &str, shown: &str, by: &[Program], held: Held) {
        let mut draft = self.draft(what, name, shown, by);
        draft.held = Some(held);
        self.drafts.push(draft);
    }

    fn file(&mut self, path: PathBuf, shown: String, head: bool) -> usize {
        if let Some(at) = self.known.get(&path) {
            return *at;
        }
        let at = self.files.len();
        self.known.insert(path.clone(), at);
        self.files.push(Todo { path, shown, head });
        at
    }

    /// Whether something is there to read, every link on the way to it staying on this PC. A thing held when one does not.
    fn there(&mut self, what: Thing, path: &Path, shown: &str, by: &[Program]) -> bool {
        // The folder of the program, then the place itself.
        for step in [path.parent(), Some(path)].into_iter().flatten() {
            match kind_of(step) {
                Ok(Kind::Nothing) => return false,
                Ok(_) => {}
                Err(why) => {
                    let name = shown.rsplit('/').next().unwrap_or(shown).to_string();
                    self.hold(what, &name, shown, by, Held::new(why, shown));
                    return false;
                }
            }
        }
        true
    }

    /// Whether a folder is there to list, as `there` says it. A file in its place is none: no program loads anything by it. Git
    /// on Windows writes a link as a small text file, so a repository whose `.claude/skills` is a link has one.
    fn folder_there(&mut self, what: Thing, dir: &Path, shown: &str, by: &[Program]) -> bool {
        self.there(what, dir, shown, by) && !matches!(kind_of(dir), Ok(Kind::File))
    }

    fn settings(&mut self, format: Format, path: &Path, shown: &str, by: &[Program]) {
        if !self.there(Thing::File, path, shown, by) {
            return;
        }
        let name = shown.rsplit('/').next().unwrap_or(shown);
        let bytes = match fingerprint::read_within(path, shown, MAX_SETTINGS) {
            Ok(bytes) => bytes,
            Err(held) => return self.hold(Thing::File, name, shown, by, held),
        };
        let Some(entries) = settings::take(format, &bytes) else {
            let at = self.file(path.to_path_buf(), shown.to_string(), false);
            let mut draft = self.draft(Thing::File, name, shown, by);
            draft.files.push(at);
            return self.drafts.push(draft);
        };
        let mut seen = HashSet::new();
        for entry in entries {
            let piece = Piece {
                path: shown.to_string(),
                entry: entry.place.clone(),
                digest: entry.digest,
            };
            if !seen.insert(piece.clone()) {
                continue;
            }
            let files = self.programs(&entry.words);
            let mut draft = self.draft(entry.what, &entry.name, shown, by);
            // Several may stand at one place: its value tells them apart.
            draft.id = match entry.what {
                Thing::Hook | Thing::Schedule | Thing::Permission => format!(
                    "{}:{shown}#{}:{}",
                    entry.what.word(),
                    entry.place,
                    &piece.digest[..16]
                ),
                what => format!("{}:{shown}#{}", what.word(), entry.place),
            };
            self.entry_texts.insert(piece.clone(), entry.shown.clone());
            draft.shown = Some(entry.shown);
            draft.entries.push(piece);
            draft.files = files;
            self.drafts.push(draft);
        }
    }

    /// The files of the repository that a command's words name, from each folder a start looks in.
    fn programs(&mut self, words: &[String]) -> Vec<usize> {
        let mut found = Vec::new();
        let split = |c: char| {
            c.is_whitespace()
                || matches!(
                    c,
                    '"' | '\'' | '=' | ';' | ',' | '|' | '&' | '(' | ')' | '<' | '>'
                )
        };
        for word in words {
            // A path with a space may be quoted in the line, or be a word of its own.
            let quoted = word.split(['"', '\'']).skip(1).step_by(2);
            for part in std::iter::once(word.as_str())
                .chain(quoted)
                .chain(word.split(split))
                .flat_map(|part| [Some(part), past_the_folder(part)])
                .flatten()
            {
                // Past a path's length, it is a text.
                if part.is_empty() || part.len() > 1024 {
                    continue;
                }
                for root in &self.repo.roots.clone() {
                    let Some(path) = inside(&self.repo.top, root, part) else {
                        continue;
                    };
                    if !matches!(kind_of(&path), Ok(Kind::File)) {
                        continue;
                    }
                    let shown = self.repo.shown(&path);
                    let at = self.file(path, shown, false);
                    if !found.contains(&at) {
                        found.push(at);
                    }
                }
            }
        }
        found
    }

    /// Each folder of `dir` as one thing, all its files included.
    fn folders(&mut self, what: Thing, dir: &Path, shown: &str, by: &[Program]) {
        if !self.folder_there(what, dir, shown, by) {
            return;
        }
        let entries = match entries_of(dir, shown) {
            Ok(entries) => entries,
            Err(held) => return self.hold(what, shown, shown, by, held),
        };
        for entry in entries {
            let kind = entry.kind();
            let Listed { name, path, .. } = entry;
            let shown = format!("{shown}/{name}");
            match kind {
                Ok(Kind::Folder) => {}
                Ok(_) => continue,
                Err(why) => {
                    self.hold(what, &name, &shown, by, Held::new(why, &shown));
                    continue;
                }
            }
            let plugin = path.join(".claude-plugin").join("plugin.json").is_file();
            let what = match plugin {
                true if by.contains(&Claude) && may_bring_code(&path) => Thing::Code,
                true => Thing::Plugin,
                false => what,
            };
            match files_of(&path, &shown) {
                Ok(files) => {
                    let mut draft = self.draft(what, &name, &shown, by);
                    draft.files = files
                        .into_iter()
                        .map(|(path, shown)| {
                            let head = shown.ends_with(skills::SKILL_FILE);
                            self.file(path, shown, head)
                        })
                        .collect();
                    // An empty folder is nothing a program loads.
                    if !draft.files.is_empty() {
                        self.drafts.push(draft);
                    }
                }
                Err(held) => self.hold(what, &name, &shown, by, held),
            }
        }
    }

    fn one_file(&mut self, what: Thing, path: PathBuf, shown: String, by: &[Program]) {
        if !self.there(what, &path, &shown, by) || !matches!(kind_of(&path), Ok(Kind::File)) {
            return;
        }
        let name = shown.rsplit('/').next().unwrap_or(&shown);
        let name = name.rsplit_once('.').map_or(name, |(name, _)| name);
        let mut draft = self.draft(what, name, &shown, by);
        draft.files.push(self.file(path, shown, false));
        self.drafts.push(draft);
    }

    /// Each file of `dir` as one thing.
    fn each_file(
        &mut self,
        what: Thing,
        dir: &Path,
        shown: &str,
        ends: &[&str],
        but: &[&str],
        by: &[Program],
    ) {
        if !self.folder_there(what, dir, shown, by) {
            return;
        }
        let entries = match entries_of(dir, shown) {
            Ok(entries) => entries,
            Err(held) => return self.hold(what, shown, shown, by, held),
        };
        for entry in entries {
            let kind = entry.kind();
            let Listed { name, path, .. } = entry;
            if but.iter().any(|one| one.eq_ignore_ascii_case(&name)) {
                continue;
            }
            let shown_at = format!("{shown}/{name}");
            let files = match kind {
                Ok(Kind::File) => Ok(vec![(path, shown_at.clone())]),
                Ok(Kind::Folder) => files_of(&path, &shown_at),
                Ok(Kind::Nothing) => continue,
                Err(why) => Err(Held::new(why, &shown_at)),
            };
            match files {
                Ok(files) => {
                    for (path, file) in files {
                        let end = path
                            .extension()
                            .map(|end| end.to_string_lossy().to_lowercase())
                            .unwrap_or_default();
                        if !ends.is_empty() && !ends.contains(&end.as_str()) {
                            continue;
                        }
                        // `.claude/commands/release/notes.md` is asked for as `release:notes`.
                        let name = file[shown.len() + 1..].rsplit_once('.').map_or_else(
                            || file[shown.len() + 1..].to_string(),
                            |(name, _)| name.to_string(),
                        );
                        let mut draft = self.draft(what, &name.replace('/', ":"), &file, by);
                        draft.files.push(self.file(path, file, end == "md"));
                        self.drafts.push(draft);
                    }
                }
                Err(held) => self.hold(what, &name, &shown_at, by, held),
            }
        }
    }

    /// Reads every file once, on several threads, and makes the things of them.
    fn finish(self, nested: Answer, keep: bool) -> Setup {
        let read = read_all(&self.files, keep);
        let mut texts = HashMap::new();
        let mut units: BTreeMap<String, Unit> = BTreeMap::new();
        for draft in self.drafts {
            let mut held = draft.held;
            let mut pieces = draft.entries;
            let mut runs = draft.what.runs();
            for at in &draft.files {
                match &read[*at] {
                    Ok(file) => {
                        runs |= file.takes_rights;
                        let piece = Piece {
                            path: self.files[*at].shown.clone(),
                            entry: String::new(),
                            digest: file.digest.clone(),
                        };
                        if let Some(text) = &file.text {
                            texts.insert(piece.clone(), text.clone());
                        }
                        pieces.push(piece);
                    }
                    Err(why) => held = held.or_else(|| Some(why.clone())),
                }
            }
            pieces.sort();
            pieces.dedup();
            // One place reached twice (from two folders of the start): the programs of both, once; held if either is.
            if units
                .get(&draft.id)
                .is_some_and(|there| there.held.is_some())
            {
                continue;
            }
            if let Some(there) = units.get_mut(&draft.id)
                && held.is_none()
            {
                there.programs.extend(draft.programs);
                there.programs.sort();
                there.programs.dedup();
                there.pieces.extend(pieces);
                there.pieces.sort();
                there.pieces.dedup();
                there.fingerprint = Some(fingerprint_of(&there.id, &there.pieces));
                continue;
            }
            units.insert(
                draft.id.clone(),
                Unit {
                    fingerprint: held.is_none().then(|| fingerprint_of(&draft.id, &pieces)),
                    id: draft.id,
                    what: draft.what,
                    name: draft.name,
                    runs,
                    programs: draft.programs,
                    path: draft.path,
                    shown: draft.shown,
                    held,
                    pieces,
                },
            );
        }
        if keep {
            texts.extend(self.entry_texts);
        }
        let mut units: Vec<Unit> = units.into_values().collect();
        units.sort_by(|a, b| {
            (!a.runs, a.what, &a.path, &a.id).cmp(&(!b.runs, b.what, &b.path, &b.id))
        });
        Setup {
            units,
            subfolders: nested == Answer::Whole,
            unanswered: nested == Answer::None,
            texts,
        }
    }
}

/// A settings file past this is none.
const MAX_SETTINGS: u64 = 8 * 1024 * 1024;

/// What follows the folder in a path that names it by a variable or a command, whichever it is: `$CLAUDE_PROJECT_DIR/a`,
/// `${X:-.}/a`, `%X%\a`, and the `/a` left of `"$X"/a` or `$(git rev-parse --show-toplevel)/a`. A file of the project that
/// happens to be there is listed with the hook for nothing: better than a script that changes without a word.
fn past_the_folder(part: &str) -> Option<&str> {
    part.starts_with(['$', '%', '/', '\\'])
        .then(|| part.split_once(['/', '\\']))?
        .map(|(_, rest)| rest)
}

/// `word` from `root`, when it stays in the repository.
fn inside(top: &Path, root: &Path, word: &str) -> Option<PathBuf> {
    let word = word.replace('\\', "/");
    let mut path = PathBuf::new();
    for part in root.join(&word).components() {
        match part {
            Component::ParentDir => {
                path.pop();
            }
            Component::CurDir => {}
            part => path.push(part),
        }
    }
    let same = |a: &Component, b: &Component| {
        let (a, b) = (a.as_os_str(), b.as_os_str());
        if cfg!(windows) {
            a.eq_ignore_ascii_case(b)
        } else {
            a == b
        }
    };
    let mut rest = path.components();
    for part in top.components() {
        if !rest.next().is_some_and(|one| same(&one, &part)) {
            return None;
        }
    }
    let rest = rest.as_path().to_path_buf();
    (!rest.as_os_str().is_empty()).then(|| top.join(rest))
}

enum Kind {
    Nothing,
    File,
    Folder,
}

/// What is at `path`, its links followed while they stay on this PC. A link to another machine is not followed: reading it
/// would already call that machine.
fn kind_of(path: &Path) -> Result<Kind, HeldWhy> {
    let Ok(meta) = path.symlink_metadata() else {
        return Ok(Kind::Nothing);
    };
    let meta = if meta.file_type().is_symlink() {
        let to = std::fs::read_link(path).map_err(|_| HeldWhy::Unreadable)?;
        if is_remote(&to) {
            return Err(HeldWhy::Link);
        }
        match std::fs::metadata(path) {
            Ok(meta) => meta,
            // It leads nowhere: nothing is loaded by it.
            Err(_) => return Ok(Kind::Nothing),
        }
    } else {
        meta
    };
    if meta.is_dir() {
        Ok(Kind::Folder)
    } else if meta.is_file() {
        Ok(Kind::File)
    } else {
        Err(HeldWhy::Unreadable)
    }
}

/// A path of another machine (`\\server\share`), not one of this PC written the long way (`\\?\C:\`).
fn is_remote(path: &Path) -> bool {
    let text = path.to_string_lossy().replace('/', "\\");
    let Some(rest) = text.strip_prefix("\\\\") else {
        return false;
    };
    let local = rest
        .strip_prefix("?\\")
        .or_else(|| rest.strip_prefix(".\\"))
        .is_some_and(|rest| !rest.to_ascii_uppercase().starts_with("UNC\\"));
    !local
}

/// One name of a folder.
struct Listed {
    name: String,
    path: PathBuf,
    /// As the folder's own listing says. Asking the system about each file again would double the time of a look.
    is: Option<std::fs::FileType>,
}

impl Listed {
    fn is_link(&self) -> bool {
        self.is.is_none_or(|is| is.is_symlink())
    }

    fn kind(&self) -> Result<Kind, HeldWhy> {
        match self.is {
            Some(is) if is.is_dir() => Ok(Kind::Folder),
            Some(is) if is.is_file() => Ok(Kind::File),
            _ => kind_of(&self.path),
        }
    }
}

/// What a folder holds, by name; a `.git` is left out, as nothing of it is loaded.
fn entries_of(dir: &Path, shown: &str) -> Result<Vec<Listed>, Held> {
    let unreadable = || Held::new(HeldWhy::Unreadable, shown);
    let mut found = Vec::new();
    for entry in std::fs::read_dir(dir).map_err(|_| unreadable())? {
        let entry = entry.map_err(|_| unreadable())?;
        let name = entry.file_name().into_string().map_err(|name| {
            Held::new(
                HeldWhy::Unreadable,
                format!("{shown}/{}", name.to_string_lossy()),
            )
        })?;
        if !name.eq_ignore_ascii_case(".git") {
            found.push(Listed {
                name,
                path: entry.path(),
                is: entry.file_type().ok(),
            });
        }
    }
    found.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(found)
}

/// Every file under `dir`, its links followed, each with how it is named.
fn files_of(dir: &Path, shown: &str) -> Result<Vec<(PathBuf, String)>, Held> {
    fn walk(
        dir: &Path,
        shown: &str,
        above: &mut Vec<PathBuf>,
        found: &mut Vec<(PathBuf, String)>,
        steps: &mut usize,
    ) -> Result<(), &'static str> {
        if above.len() > MAX_DEPTH {
            return Err("");
        }
        let entries = entries_of(dir, shown).map_err(|_| "unreadable")?;
        for entry in entries {
            *steps += 1;
            if *steps > MAX_FILES * 2 || found.len() >= MAX_FILES {
                return Err("");
            }
            let (kind, linked) = (entry.kind(), entry.is_link());
            let Listed { name, path, .. } = entry;
            let shown = format!("{shown}/{name}");
            match kind {
                Ok(Kind::File) => found.push((path, shown)),
                Ok(Kind::Folder) => {
                    let real = if linked {
                        std::fs::canonicalize(&path).map_err(|_| "unreadable")?
                    } else {
                        above
                            .last()
                            .map_or_else(|| path.clone(), |dir| dir.join(&name))
                    };
                    // A link to a folder it stands in: all of that is read already.
                    if linked && above.iter().any(|dir| dir.starts_with(&real)) {
                        continue;
                    }
                    above.push(real);
                    walk(&path, &shown, above, found, steps)?;
                    above.pop();
                }
                Ok(Kind::Nothing) => {}
                Err(HeldWhy::Link) => return Err("link"),
                Err(_) => return Err("unreadable"),
            }
        }
        Ok(())
    }
    let mut found = Vec::new();
    let real = std::fs::canonicalize(dir).map_err(|_| Held::new(HeldWhy::Unreadable, shown))?;
    match walk(dir, shown, &mut vec![real], &mut found, &mut 0) {
        Ok(()) => Ok(found),
        Err("link") => Err(Held::new(HeldWhy::Link, shown)),
        Err("unreadable") => Err(Held::new(HeldWhy::Unreadable, shown)),
        Err(_) => Err(Held::new(HeldWhy::TooBig, shown)),
    }
}

struct ReadFile {
    digest: String,
    text: Option<String>,
    takes_rights: bool,
}

/// Each file's digest, in the order of `files`. On several threads: opening a file costs more than reading it.
fn read_all(files: &[Todo], keep: bool) -> Vec<Result<ReadFile, Held>> {
    let threads = std::thread::available_parallelism()
        .map_or(4, usize::from)
        .clamp(1, 8)
        .min(files.len().div_ceil(16).max(1));
    let next = AtomicUsize::new(0);
    let done = std::sync::Mutex::new(Vec::with_capacity(files.len()));
    let work = || {
        let mut mine = Vec::new();
        loop {
            let from = next.fetch_add(16, Ordering::Relaxed);
            if from >= files.len() {
                break;
            }
            for (at, file) in files.iter().enumerate().skip(from).take(16) {
                let read = if at < MAX_ALL {
                    read_one(file, keep)
                } else {
                    Err(Held::new(HeldWhy::TooBig, &file.shown))
                };
                mine.push((at, read));
            }
        }
        lock(&done).extend(mine);
    };
    std::thread::scope(|scope| {
        for _ in 1..threads {
            scope.spawn(work);
        }
        work();
    });
    let mut done = done
        .into_inner()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    done.sort_by_key(|(at, _)| *at);
    done.into_iter().map(|(_, read)| read).collect()
}

fn read_one(file: &Todo, keep: bool) -> Result<ReadFile, Held> {
    let bytes = fingerprint::read_within(&file.path, &file.shown, MAX_BYTES)?;
    let text = keep.then(|| text_to_keep(&file.shown, &bytes)).flatten();
    let takes_rights = file.head && {
        let head = String::from_utf8_lossy(&bytes[..bytes.len().min(FRONT)]);
        front_takes_rights(&head)
    };
    Ok(ReadFile {
        digest: content(&bytes),
        text,
        takes_rights,
    })
}

/// The text of a file as it is kept beside its approval: none when it is long, no text, or may hold a secret.
pub fn text_to_keep(shown: &str, bytes: &[u8]) -> Option<String> {
    if bytes.len() > MAX_TEXT || studio::is_loose_secret(shown) {
        return None;
    }
    std::str::from_utf8(bytes)
        .ok()
        .filter(|text| !text.contains('\0') && !secrets::in_text(text))
        .map(|text| text.replace("\r\n", "\n"))
}

/// Whether a text's front matter runs something or gives a right: a skill may carry hooks, or allow itself tools.
fn front_takes_rights(text: &str) -> bool {
    let mut lines = text.trim_start_matches('\u{feff}').lines();
    if lines.next().map(str::trim_end) != Some("---") {
        return false;
    }
    lines
        .take_while(|line| line.trim_end() != "---")
        .any(|line| {
            line.split_once(':').is_some_and(|(key, _)| {
                matches!(
                    key.trim_end(),
                    "hooks" | "allowed-tools" | "allowedTools" | "mcpServers" | "permissionMode"
                )
            })
        })
}

/// A thing's fingerprint: its place, and each piece's path, place and digest.
pub fn fingerprint_of(id: &str, pieces: &[Piece]) -> String {
    let mut hasher = Sha256::new();
    fingerprint::frame(&mut hasher, "dummyplane setup 1");
    fingerprint::frame(&mut hasher, id);
    for piece in pieces {
        fingerprint::frame(&mut hasher, &piece.path);
        fingerprint::frame(&mut hasher, &piece.entry);
        fingerprint::frame(&mut hasher, &piece.digest);
    }
    fingerprint::hex(hasher)
}

/// The pieces a file of the project is, at `path` (`place_of`), from its bytes: each setting of a settings file, or the
/// whole. None when no program loads a file there by itself; a command may still name it.
pub fn pieces_of(path: &str, bytes: &[u8]) -> Option<Vec<(Thing, Piece, String)>> {
    let whole = |what: Thing| {
        vec![(
            what,
            Piece {
                path: path.to_string(),
                entry: String::new(),
                digest: content(bytes),
            },
            String::new(),
        )]
    };
    // A place stands at the repository's root, or in a folder of it.
    let under = |at: &str| {
        path == at
            || path.ends_with(&format!("/{at}"))
            || path.starts_with(&format!("{at}/"))
            || path.contains(&format!("/{at}/"))
    };
    if under(OWN_SKILLS) {
        return Some(whole(Thing::Skill));
    }
    let place = PLACES.iter().find(|place| under(place.at))?;
    match place.how {
        Settings(format) => Some(match settings::take(format, bytes) {
            Some(entries) => entries
                .into_iter()
                .map(|entry| {
                    let piece = Piece {
                        path: path.to_string(),
                        entry: entry.place,
                        digest: entry.digest,
                    };
                    (entry.what, piece, entry.shown)
                })
                .collect(),
            None => whole(Thing::File),
        }),
        Folders(what) | Files(what, _) | Rest(what, _) | One(what) => Some(whole(what)),
    }
}

#[cfg(test)]
#[path = "timing_tests.rs"]
mod timing_tests;
