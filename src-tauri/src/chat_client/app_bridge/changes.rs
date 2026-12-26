//! What a browser may change, a command of the app's to each arm, as `reads` has what it may read. A change is judged like a
//! read and more strictly: it names a known project and never a folder, a save says which version it was made from (an older
//! one is refused, and the disk stays as it is), and what sets up the agents or runs by itself is changed at the PC alone.
//! The window hears of each that was made (`Done`), so that it says who changed what, with what its Undo needs.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Manager};

use super::places::{Known, Place, Word, outside, parts};
use super::reads::{Answer, off, project_file};
use super::repos::{Repo, names};
use super::{App, Asked, CallError, Named, Running, Told};
use crate::agents::full_auto as auto;
use crate::commands::full_auto::full_auto_turn_off;
use crate::commands::studio::project_root;
use crate::db::Db;
use crate::git::judged;
use crate::library::approvals::Approvals;
use crate::library::waiting;
use crate::local_path;
use crate::memory::{self, Fact};
use crate::notes::{self, RemoveOutcome};
use crate::repo;
use crate::review::ChangedFile;
use crate::skills::{self, CopyOutcome, DeleteOutcome, RestoreOutcome, Source};
use crate::studio::{self, WriteOutcome};
use crate::sync::lock;

/// A change as a browser asks it.
#[derive(Debug, Deserialize)]
#[serde(
    tag = "command",
    content = "args",
    rename_all = "snake_case",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum Change {
    /// `branch` and `stamps`, by path: what the person saw. An agent may have written since.
    RepoCommit {
        project_id: String,
        files: Vec<ChangedFile>,
        message: String,
        branch: Word,
        stamps: BTreeMap<String, String>,
    },
    RepoPush {
        project_id: String,
        branch: Word,
        target: Word,
        head: Word,
    },
    RepoSwitch {
        project_id: String,
        branch: Word,
    },
    RepoDiscard {
        project_id: String,
        file: ChangedFile,
        stamp: String,
    },

    /// Of a file that is there: a browser makes none.
    StudioWrite {
        project_id: String,
        path: String,
        content: String,
        expected: String,
    },
    NotesWrite {
        project_id: String,
        name: String,
        text: String,
        /// None: a new note.
        expected: Option<String>,
    },
    NotesRemove {
        project_id: String,
        name: String,
        expected: String,
    },
    /// Corrects a fact. Who learned it, and when, stays as the disk has it.
    MemoryWriteFact {
        project_id: String,
        name: String,
        about: String,
        text: String,
        expected: String,
    },
    MemoryRemoveFact {
        project_id: String,
        name: String,
        expected: String,
    },
    MemoryWriteInstructions {
        project_id: String,
        text: String,
        /// None: there are none yet.
        expected: Option<String>,
    },
    SkillsWrite {
        project_id: String,
        name: String,
        description: String,
        body: String,
        /// None: a new skill.
        expected: Option<String>,
    },
    SkillsDelete {
        project_id: String,
        name: String,
        expected: String,
    },
    SkillsRestore {
        project_id: String,
        name: String,
        kept: String,
    },
    SkillsCopy {
        project_id: String,
        name: String,
        from: Source,
        to: Source,
    },

    /// Never on: that takes the person at the PC.
    FullAutoTurnOff {},
}

impl Change {
    /// What it is about, for the log: never the text.
    pub fn about(&self) -> String {
        match self {
            Self::RepoCommit { files, .. } => {
                let paths: Vec<&str> = files.iter().map(|file| file.path.as_str()).collect();
                paths.join(", ")
            }
            Self::RepoPush { target, .. } => target.clone().into(),
            Self::RepoSwitch { branch, .. } => branch.clone().into(),
            Self::RepoDiscard { file, .. } => file.path.clone(),
            Self::StudioWrite { path, .. } => path.clone(),
            Self::NotesWrite { name, .. }
            | Self::NotesRemove { name, .. }
            | Self::MemoryWriteFact { name, .. }
            | Self::MemoryRemoveFact { name, .. }
            | Self::SkillsWrite { name, .. }
            | Self::SkillsDelete { name, .. }
            | Self::SkillsRestore { name, .. }
            | Self::SkillsCopy { name, .. } => name.clone(),
            Self::MemoryWriteInstructions { .. } | Self::FullAutoTurnOff {} => String::new(),
        }
    }

    /// The project whose notes, memory or skills it writes, and in which folders of it.
    fn writes_in(&self) -> Option<(&str, Vec<&'static str>)> {
        let own = Source::Dummyplane.folder();
        Some(match self {
            Self::NotesWrite { project_id, .. } | Self::NotesRemove { project_id, .. } => {
                (project_id, vec![notes::NOTES_FOLDER])
            }
            Self::MemoryWriteFact { project_id, .. }
            | Self::MemoryRemoveFact { project_id, .. } => {
                (project_id, vec![memory::LEARNED_FOLDER])
            }
            Self::MemoryWriteInstructions { project_id, .. } => {
                (project_id, vec![memory::MEMORY_FOLDER])
            }
            Self::SkillsWrite { project_id, .. } => (project_id, vec![own]),
            Self::SkillsDelete { project_id, .. } | Self::SkillsRestore { project_id, .. } => {
                (project_id, vec![own, skills::DELETED_DIR])
            }
            Self::SkillsCopy { project_id, to, .. } => (project_id, vec![to.folder()]),
            _ => return None,
        })
    }
}

/// The changes that wait for a later stage: boards kept with GitHub, and the Library.
pub const LATER: [&str; 7] = [
    "github_create_issue",
    "github_set_issue_state",
    "github_move_project_item",
    "library_share",
    "library_share_preview",
    "library_unshare",
    "library_copy",
];

/// A change that was made, as the window hears it: what it was, and what was there before.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "did", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Done {
    Committed {
        project_id: String,
        hash: String,
    },
    Pushed {
        project_id: String,
        target: String,
    },
    Switched {
        project_id: String,
        branch: String,
    },
    Discarded {
        project_id: String,
        path: String,
    },
    FileSaved {
        project_id: String,
        path: String,
        before: String,
        version: String,
    },
    NoteSaved {
        project_id: String,
        name: String,
        before: Option<String>,
        version: String,
    },
    NoteRemoved {
        project_id: String,
        name: String,
        text: String,
    },
    FactSaved {
        project_id: String,
        before: Fact,
        version: String,
    },
    FactRemoved {
        project_id: String,
        fact: Fact,
    },
    InstructionsSaved {
        project_id: String,
        before: Option<String>,
        version: String,
    },
    SkillSaved {
        project_id: String,
        name: String,
        /// Its description and its text.
        before: Option<(String, String)>,
        version: String,
    },
    SkillDeleted {
        project_id: String,
        name: String,
        kept: String,
    },
    SkillRestored {
        project_id: String,
        name: String,
    },
    SkillCopied {
        project_id: String,
        name: String,
        to: Source,
    },
    FullAutoOff {},
}

type Made = Result<(Value, Option<Done>), CallError>;

fn made(answer: impl Serialize, done: Option<Done>) -> Made {
    let answer = serde_json::to_value(answer).map_err(|err| CallError::text(err.to_string()))?;
    Ok((answer, done))
}

/// Makes `change` for `browser`, tells the window, then answers. One whose page has left is not made.
pub async fn answer(app: &AppHandle, change: Change, browser: Named, asked: Asked) {
    if asked.gone() {
        return;
    }
    // Git runs for a repository that was judged alone (`Repo::run`).
    let work = judged::judged(std::sync::Arc::new(judged::Nowhere), run(app, change));
    let answer = work.await.map(|(answer, done)| {
        if let Some(change) = done {
            Running(app.clone()).told(Told::Changed { browser, change });
        }
        Answer::Value(answer)
    });
    asked.answer(answer);
}

async fn run(app: &AppHandle, change: Change) -> Made {
    if matches!(change, Change::FullAutoTurnOff {}) {
        let was = auto::is_on();
        let now = full_auto_turn_off(app.clone());
        return made(now, was.then_some(Done::FullAutoOff {}));
    }
    let db = app.state::<Db>();
    make(Known::of(&db)?, &db, &app.state::<Approvals>(), change).await
}

/// The project's folder, when it is one of this PC's.
pub fn root_of(known: &Known, db: &Db, project: &str) -> Result<PathBuf, CallError> {
    known
        .open_path(&project_root(db, project)?)
        .map(PathBuf::from)
}

/// The project's own repository, looked at off the async runtime. One that reaches above the project is another's too: a
/// commit, a push or a switch there is done at the PC.
async fn repo_of(known: Known, root: &Path) -> Result<Repo, CallError> {
    let place = Place::from(root);
    let repo = off(move || Repo::of(known, &place)).await??;
    if repo.reaches_above() {
        return Err(CallError::door(
            "outside",
            "The repository is larger than this project: do this on the PC.",
        ));
    }
    Ok(repo)
}

/// Off the async runtime; its errors are readable text.
async fn disk<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, CallError> {
    off(work).await?.map_err(CallError::text)
}

/// Folders and files that set up the agents, or run by themselves: a browser reads them, and changes none.
const SETUP_FOLDERS: [&str; 19] = [
    ".agents",
    ".aider",
    ".claude",
    ".codex",
    ".cursor",
    ".devcontainer",
    ".dummyplane",
    ".gemini",
    ".githooks",
    ".grok",
    ".husky",
    ".idea",
    ".lefthook",
    ".lefthook-local",
    ".opencode",
    ".overcommit",
    ".qwen",
    ".vscode",
    ".zed",
];
const SETUP_FILES: [&str; 6] = [
    ".aider.conf.yml",
    ".gitconfig",
    ".mcp.json",
    "opencode.json",
    "opencode.jsonc",
    "prek.toml",
];
/// The programs that run at a commit or a push, by the name of their config: with or without a dot before it, in any of
/// the forms they read (`SETUP_FORMS`).
const HOOK_TOOLS: [&str; 8] = [
    "huskyrc",
    "lefthook",
    "lefthook-local",
    "lint-staged",
    "lintstagedrc",
    "overcommit",
    "pre-commit-config",
    "simple-git-hooks",
];
const SETUP_FORMS: [&str; 12] = [
    "", "cjs", "cts", "js", "json", "json5", "jsonc", "mjs", "mts", "toml", "yaml", "yml",
];

fn is_hook_tool(name: &str) -> bool {
    let name = name.strip_prefix('.').unwrap_or(name);
    let (stem, forms) = name.split_once('.').unwrap_or((name, ""));
    // `lint-staged.config.js` too.
    let form = forms.rsplit('.').next().unwrap_or_default();
    HOOK_TOOLS.contains(&stem) && SETUP_FORMS.contains(&form)
}

/// Whether what is at `names` in a project is its setup. In any folder: a program may be started in each.
fn is_setup(names: &[String]) -> bool {
    let names: Vec<String> = names.iter().map(|name| name.to_lowercase()).collect();
    names
        .iter()
        .any(|name| SETUP_FOLDERS.contains(&name.as_str()))
        || names
            .last()
            .is_some_and(|name| SETUP_FILES.contains(&name.as_str()) || is_hook_tool(name))
}

/// Whether `file` of the project at `top`, both as they really are, is its setup.
fn sets_up(top: &Path, file: &Path) -> Result<bool, CallError> {
    let (at, top) = (parts(file), parts(top));
    at.strip_prefix(top.as_slice())
        .map(is_setup)
        .ok_or_else(outside)
}

fn only_at_the_pc(path: &str) -> CallError {
    CallError::door(
        "outside",
        &format!("{path} sets up agents or runs by itself: change it on the PC."),
    )
}

/// What of a folder a browser reads and changes nothing of, whatever the change: its setup, its repository's hooks, and
/// what git takes its settings from.
struct AtPc {
    top: PathBuf,
    hooks: Option<PathBuf>,
    included: Vec<PathBuf>,
}

/// Whether the page is told that `file` is changed at the PC: by the rule that refuses it. True where that cannot be known.
pub async fn is_at_the_pc(known: Known, top: PathBuf, path: &str, file: PathBuf) -> bool {
    let judged = async {
        let place = Place::from(top.as_path());
        let repo = off(move || Repo::of(known, &place)).await??;
        AtPc::of(&repo, top).await?.holds(path, &file)
    };
    judged.await.unwrap_or(true)
}

impl AtPc {
    async fn of(repo: &Repo, top: PathBuf) -> Result<Self, CallError> {
        let folder = top.clone();
        let hooks = repo.run(off(move || repo::hooks(&folder))).await?;
        Ok(Self {
            top,
            hooks,
            included: repo.included(),
        })
    }

    /// Whether `file`, where it really is or would be, is among it, or `path` from the top, as it is named: a link in the
    /// setup leads elsewhere, and is read there all the same.
    fn holds(&self, path: &str, file: &Path) -> Result<bool, CallError> {
        let (hooks, at) = (self.hooks.as_ref(), parts(file));
        Ok(is_setup(&names(path))
            || sets_up(&self.top, file)?
            || hooks.is_some_and(|hooks| at.starts_with(&parts(hooks)))
            || self.included.iter().any(|one| parts(one) == at))
    }
}

/// Saves a file as it was judged: where it really is, neither shut, nor setup, nor among the repository's hooks.
async fn save_file(
    known: Known,
    db: &Db,
    project_id: String,
    path: String,
    content: String,
    expected: String,
) -> Made {
    let root = root_of(&known, db, &project_id)?;
    let gone = || made(WriteOutcome::Conflict { disk: None }, None);
    let Some(file) = project_file(&known, db, &project_id, &path)? else {
        return gone();
    };
    let repo = {
        let place = Place::from(root.as_path());
        off(move || Repo::of(known, &place)).await??
    };
    if AtPc::of(&repo, root.clone()).await?.holds(&path, &file)? {
        return Err(only_at_the_pc(&path));
    }
    let named = path.clone();
    let (outcome, before) = disk(move || {
        let before = studio::read(&root, &named)?;
        let outcome = studio::write(&root, &named, &content, Some(&expected))?;
        Ok((outcome, before.text))
    })
    .await?;
    let done = saved(&outcome).map(|version| Done::FileSaved {
        project_id,
        path,
        before,
        version,
    });
    made(outcome, done)
}

/// The version a save made; none when it was refused.
fn saved(outcome: &WriteOutcome) -> Option<String> {
    match outcome {
        WriteOutcome::Saved { version } => Some(version.clone()),
        WriteOutcome::Conflict { .. } => None,
    }
}

fn fact_named(root: &Path, name: &str) -> Result<Option<Fact>, String> {
    let all = memory::learned(root)?.facts;
    Ok(all.into_iter().find(|fact| fact.name == name))
}

/// One change of a skill at a time: a copy goes with the very text that was found approved.
static SKILLS: Mutex<()> = Mutex::new(());

fn waits_at_the_pc() -> CallError {
    CallError::door(
        "outside",
        "This skill is not approved as it stands: approve it on the PC, then copy it.",
    )
}

/// Everything but Full auto, which is the app's own.
async fn make(known: Known, db: &Db, approvals: &Approvals, change: Change) -> Made {
    let root = |project: &str| root_of(&known, db, project);
    if let Some((project, folders)) = change.writes_in() {
        let root = root(project)?;
        let plain = move || {
            // Notes and memory are the main checkout's, also from a worktree; skills are this folder's own.
            [notes::kept_in(&root), root].iter().all(|base| {
                let mut ways = folders.iter();
                ways.all(|folder| notes::is_plain_way(base, folder))
            })
        };
        if !off(plain).await? {
            return Err(CallError::door(
                "outside",
                "A folder on the way to it is a link to another one: change it on the PC.",
            ));
        }
    }
    match change {
        Change::RepoCommit {
            project_id,
            files,
            message,
            branch,
            stamps,
        } => {
            let repo = repo_of(known.clone(), &root(&project_id)?).await?;
            for file in &files {
                repo.change(file)?;
            }
            let now = repo
                .run(crate::commands::repo::repo_state(repo.dir.clone()))
                .await?;
            let as_seen = |file: &ChangedFile| {
                now.files.contains(file)
                    && now.stamps.contains_key(&file.path)
                    && now.stamps.get(&file.path) == stamps.get(&file.path)
            };
            if now.branch != String::from(branch) || !files.iter().all(as_seen) {
                return Err(CallError::text(
                    "The branch or a file changed since you looked: nothing was committed. Look again, then commit."
                        .into(),
                ));
            }
            let commit = crate::commands::repo::repo_commit(repo.dir.clone(), files, message);
            let hash = repo.run(commit).await?;
            made(
                &hash,
                Some(Done::Committed {
                    project_id,
                    hash: hash.clone(),
                }),
            )
        }
        Change::RepoPush {
            project_id,
            branch,
            target,
            head,
        } => {
            let repo = repo_of(known.clone(), &root(&project_id)?).await?;
            let target = String::from(target);
            let push = crate::commands::repo::repo_push(
                repo.dir.clone(),
                branch.into(),
                target.clone(),
                head.into(),
            );
            repo.run(push).await?;
            made((), Some(Done::Pushed { project_id, target }))
        }
        Change::RepoSwitch { project_id, branch } => {
            let repo = repo_of(known.clone(), &root(&project_id)?).await?;
            let branch = String::from(branch);
            let switch = crate::commands::repo::repo_switch(repo.dir.clone(), branch.clone());
            repo.run(switch).await?;
            made((), Some(Done::Switched { project_id, branch }))
        }
        Change::RepoDiscard {
            project_id,
            file,
            stamp,
        } => {
            let repo = repo_of(known.clone(), &root(&project_id)?).await?;
            repo.change(&file)?;
            // Put back, a file is changed too: to what was committed, or to nothing. A renamed one is two.
            let kept = AtPc::of(&repo, repo.root.clone()).await?;
            for path in std::iter::once(&file.path).chain(&file.old_path) {
                let there = local_path::place(&repo.root.join(path)).ok_or_else(outside)?;
                if kept.holds(path, &there)? {
                    return Err(only_at_the_pc(path));
                }
            }
            let path = file.path.clone();
            let discard = crate::commands::repo::repo_discard(repo.dir.clone(), file, stamp);
            repo.run(discard).await?;
            made((), Some(Done::Discarded { project_id, path }))
        }

        Change::StudioWrite {
            project_id,
            path,
            content,
            expected,
        } => save_file(known.clone(), db, project_id, path, content, expected).await,
        Change::NotesWrite {
            project_id,
            name,
            text,
            expected,
        } => {
            let (root, note) = (root(&project_id)?, name.clone());
            let (outcome, before) = disk(move || {
                let before = match &expected {
                    Some(_) => notes::version(&root, &note)?
                        .map(|_| notes::read(&root, &note))
                        .transpose()?,
                    None => None,
                };
                let outcome = notes::write(&root, &note, &text, expected.as_deref())?;
                Ok((outcome, before.map(|opened| opened.text)))
            })
            .await?;
            let done = saved(&outcome).map(|version| Done::NoteSaved {
                project_id,
                name,
                before,
                version,
            });
            made(outcome, done)
        }
        Change::NotesRemove {
            project_id,
            name,
            expected,
        } => {
            let (root, note) = (root(&project_id)?, name.clone());
            let outcome = disk(move || notes::remove(&root, &note, Some(&expected))).await?;
            let done = match &outcome {
                RemoveOutcome::Removed { text } => Some(Done::NoteRemoved {
                    project_id,
                    name,
                    text: text.clone(),
                }),
                RemoveOutcome::Conflict { .. } => None,
            };
            made(outcome, done)
        }
        Change::MemoryWriteFact {
            project_id,
            name,
            about,
            text,
            expected,
        } => {
            let root = root(&project_id)?;
            let (outcome, before) = disk(move || {
                let Some(fact) = fact_named(&root, &name)? else {
                    return Ok((WriteOutcome::Conflict { disk: None }, None));
                };
                let (by, at) = (&fact.by, &fact.at);
                let outcome =
                    memory::write_fact(&root, &name, by, at, &about, &text, Some(&expected))?;
                Ok((outcome, Some(fact)))
            })
            .await?;
            let done = saved(&outcome)
                .zip(before)
                .map(|(version, before)| Done::FactSaved {
                    project_id,
                    before,
                    version,
                });
            made(outcome, done)
        }
        Change::MemoryRemoveFact {
            project_id,
            name,
            expected,
        } => {
            let root = root(&project_id)?;
            let (outcome, fact) = disk(move || {
                let fact = fact_named(&root, &name)?;
                Ok((memory::remove_fact(&root, &name, Some(&expected))?, fact))
            })
            .await?;
            let done = match (&outcome, fact) {
                (RemoveOutcome::Removed { .. }, Some(fact)) => {
                    Some(Done::FactRemoved { project_id, fact })
                }
                _ => None,
            };
            made(outcome, done)
        }
        Change::MemoryWriteInstructions {
            project_id,
            text,
            expected,
        } => {
            let root = root(&project_id)?;
            let (outcome, before) = disk(move || {
                let before = memory::instructions(&root)?;
                let outcome = memory::write_instructions(&root, &text, expected.as_deref())?;
                Ok((outcome, before.map(|opened| opened.text)))
            })
            .await?;
            let done = saved(&outcome).map(|version| Done::InstructionsSaved {
                project_id,
                before,
                version,
            });
            made(outcome, done)
        }

        // Written plainly, never as the person's own approval: a skill that changed waits for them at the PC.
        Change::SkillsWrite {
            project_id,
            name,
            description,
            body,
            expected,
        } => {
            let (root, skill) = (root(&project_id)?, name.clone());
            let (outcome, before) = disk(move || {
                let _one = lock(&SKILLS);
                let before = match &expected {
                    Some(_) => Some(skills::read(&root, Source::Dummyplane, &skill)?),
                    None => None,
                };
                let outcome =
                    skills::write(&root, &skill, &description, &body, expected.as_deref())?;
                Ok((outcome, before.map(|one| (one.skill.description, one.body))))
            })
            .await?;
            let done = saved(&outcome).map(|version| Done::SkillSaved {
                project_id,
                name,
                before,
                version,
            });
            made(outcome, done)
        }
        Change::SkillsDelete {
            project_id,
            name,
            expected,
        } => {
            let (root, skill) = (root(&project_id)?, name.clone());
            let outcome = disk(move || {
                let _one = lock(&SKILLS);
                skills::delete(&root, &skill, &expected)
            })
            .await?;
            let done = match &outcome {
                DeleteOutcome::Deleted { kept } => Some(Done::SkillDeleted {
                    project_id,
                    name,
                    kept: kept.clone(),
                }),
                DeleteOutcome::Conflict { .. } => None,
            };
            made(outcome, done)
        }
        Change::SkillsRestore {
            project_id,
            name,
            kept,
        } => {
            let (root, skill) = (root(&project_id)?, name.clone());
            let outcome = disk(move || {
                let _one = lock(&SKILLS);
                skills::restore(&root, &skill, &kept)
            })
            .await?;
            let done = (outcome == RestoreOutcome::Restored)
                .then_some(Done::SkillRestored { project_id, name });
            made(outcome, done)
        }
        Change::SkillsCopy {
            project_id,
            name,
            from,
            to,
        } => {
            let (root, skill) = (root(&project_id)?, name.clone());
            // Another agent's folder is read by programs that ask nobody (OpenCode, Cursor): what waits for an approval
            // would reach them by the copy. dummyPlane's own skills wait in turn.
            let approved = (to != Source::Dummyplane).then(|| approvals.of(db, &project_id).0);
            let outcome = off(move || {
                let _one = lock(&SKILLS);
                if approved
                    .is_some_and(|known| !waiting::is_approved_skill(&known, &root, &skill, from))
                {
                    return Err(waits_at_the_pc());
                }
                skills::copy(&root, &skill, from, to).map_err(CallError::text)
            })
            .await??;
            let done = matches!(outcome, CopyOutcome::Copied { .. }).then_some(Done::SkillCopied {
                project_id,
                name,
                to,
            });
            made(outcome, done)
        }

        Change::FullAutoTurnOff {} => unreachable!("the app turns it off (`run`)"),
    }
}

#[cfg(test)]
#[path = "changes_tests.rs"]
mod tests;
