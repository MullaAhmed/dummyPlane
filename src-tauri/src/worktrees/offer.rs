//! Whether a worktree may be offered for removal, with every reason it may not, and the removal of what was offered,
//! checked again at the click. A removal keeps the branch.

use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::{Deserialize, Serialize};

use super::safe::{
    self, Listed, Moved, git, in_parallel, inside, is_ancestor, listed_worktrees, live_name,
    locate, native, operation_under_way, same_folder,
};

pub(crate) mod files;
mod holders;
mod remove;
mod sizes;
pub use files::Ignored;
use files::{holds_submodule, shown, unsaved};
pub use holders::{Holder, used_by};
pub use remove::remove;
pub use sizes::{Rebuildable, rebuildable};

/// How many unsaved files an offer names: the others are counted.
const SHOWN_FILES: usize = 5;

/// A chat as the engine lists it.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Chat {
    pub title: String,
    #[serde(default)]
    pub worktree_path: Option<String>,
    #[serde(default)]
    pub branch: Option<String>,
    /// The folder of the engine's project the chat is in: a chat started in a worktree's folder has no worktree path.
    #[serde(default)]
    pub root: Option<String>,
}

/// A terminal open now, told live: the app saves a node a moment after it changes.
#[derive(Debug, Clone, Default, Deserialize)]
pub struct Open {
    pub node: String,
    pub who: String,
    pub folder: String,
}

/// What only the interface knows. `chats`: every one, the archived too; none when they could not be read, and unknown
/// is not unused. `missions`: the slugs of the missions a Fleet still holds. `launching`: one is being launched.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Known {
    pub chats: Option<Vec<Chat>>,
    #[serde(default)]
    pub missions: Vec<String>,
    #[serde(default)]
    pub launching: bool,
    #[serde(default)]
    pub open: Vec<Open>,
}

/// What the app saved: each node's id and payload, each project's name and folder.
#[derive(Debug, Clone, Default)]
pub struct Saved {
    pub nodes: Vec<(String, String)>,
    pub projects: Vec<(String, String)>,
}

/// Why a worktree is not offered.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Reason {
    InUse {
        by: Vec<String>,
    },
    Unsaved {
        files: Vec<String>,
        count: usize,
    },
    NotInMain {
        commits: usize,
    },
    MainBranch,
    Detached,
    Locked,
    UnderWay,
    Submodules,
    HoldsWorktree,
    /// Commits only its HEAD, `refs/worktree/*` or `refs/bisect/*` hold: work no branch has.
    LostCommits {
        commits: usize,
    },
    /// A link of another checkout of the project points into it.
    LinkedFrom {
        link: String,
    },
    Unreadable {
        what: String,
    },
    /// Nothing tells this copy of the app that the worktree is its own: another's agent may work in it. `marked`: an
    /// agent this copy has no card of made it; else nothing says who did.
    Stranger {
        marked: bool,
    },
    /// No longer what the person was shown.
    Changed,
}

/// A worktree as the person is shown it: no `reasons`, it may be removed.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Offer {
    pub name: String,
    pub path: String,
    pub branch: Option<String>,
    pub head: Option<String>,
    /// False when nothing was ever committed on the branch: it is not "merged".
    pub committed: bool,
    /// The ignored files and folders a build makes again, which go with the worktree (`rebuildable` sizes them).
    pub rebuildable: Vec<String>,
    pub rebuildable_count: usize,
    /// The ignored files nothing makes again: a removal keeps them aside, the copies of the project's own excepted.
    pub ignored: Vec<Ignored>,
    pub ignored_count: usize,
    /// The list above is cut: there are more than it names.
    pub ignored_cut: bool,
    /// Commits only its reflog or `ORIG_HEAD` hold that no kept commit has the change of: a removal keeps them under
    /// `refs/dummyplane/kept/` (`commits::keep`).
    #[serde(default)]
    pub kept_commits: usize,
    #[serde(skip_deserializing)]
    pub reasons: Vec<Reason>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Offers {
    /// The branch "main has it" was asked of; none when the repository has none to ask.
    pub main: Option<String>,
    /// Where a removal keeps the ignored files it moves.
    pub kept_folder: String,
    pub worktrees: Vec<Offer>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Removal {
    pub removed: Vec<String>,
    pub kept: Vec<Offer>,
    pub moved: Vec<Moved>,
    /// The refs that keep commits only a removed worktree's reflog held (`commits::keep`), by worktree.
    #[serde(default)]
    pub kept_refs: Vec<(String, Vec<String>)>,
}

/// The local branch the project merges into: `base` when the person picked one, else the remote's default one, else
/// `main` or `master`. A picked one that is not there is not replaced by another.
pub(super) fn main_branch(root: &Path, base: Option<&str>) -> Result<String, String> {
    let exists = |name: &String| {
        let commit = format!("refs/heads/{name}^{{commit}}");
        git(root, &["rev-parse", "--verify", "--quiet", &commit]).is_ok()
    };
    if let Some(base) = base {
        let local = base.strip_prefix("origin/").unwrap_or(base).to_string();
        return if exists(&local) {
            Ok(local)
        } else {
            Err(format!("there is no local branch {base} to compare with"))
        };
    }
    let origin = git(
        root,
        &[
            "symbolic-ref",
            "--quiet",
            "--short",
            "refs/remotes/origin/HEAD",
        ],
    )
    .ok()
    .and_then(|name| name.strip_prefix("origin/").map(str::to_string));
    origin
        .into_iter()
        .chain(["main".to_string(), "master".to_string()])
        .find(exists)
        .ok_or_else(|| "there is no main branch to compare with".to_string())
}

/// Whether `main` has all that `head` holds: it is one of its ancestors, or merging it would change nothing (it was
/// squashed or cherry-picked in).
pub(crate) fn main_has(root: &Path, main: &str, head: &str) -> Result<bool, String> {
    let main = format!("refs/heads/{main}");
    if is_ancestor(root, head, &main) {
        return Ok(true);
    }
    let tree = git(root, &["rev-parse", &format!("{main}^{{tree}}")])?;
    let merged = crate::git::command(root, crate::git::Asked::Unasked)?
        .args(["merge-tree", "--write-tree", &main, head])
        .output()
        .map_err(|err| format!("git not found: {err}"))?;
    match merged.status.code() {
        Some(0) => Ok(String::from_utf8_lossy(&merged.stdout).lines().next() == Some(&tree)),
        // A conflict: main does not have it as it is.
        Some(1) => Ok(false),
        _ => Err(crate::git::lacks(&merged.stderr).unwrap_or_else(|| {
            "git could not compare it with main (git 2.38 or later can)".to_string()
        })),
    }
}

/// Whether anything was ever committed on `branch`, as its own log tells; true where there is no log to tell.
fn committed(root: &Path, branch: &str) -> bool {
    let name = format!("refs/heads/{branch}");
    match git(root, &["reflog", "show", "--format=%gs", &name]) {
        Ok(log) if !log.is_empty() => log.lines().any(|line| !line.starts_with("branch: Created")),
        _ => true,
    }
}

/// What every worktree of one question is judged against.
struct Question<'a> {
    root: &'a Path,
    main: Result<String, String>,
    listed: &'a [Listed],
    holders: Vec<Holder>,
    known: &'a Known,
    saved: &'a Saved,
    /// The links of the project's checkouts, or why they could not be read.
    links: super::links::Links,
    /// For the page alone (`page`): of a worktree that stays, `kept_commits` is not asked nor its ignored files sized.
    page: bool,
}

/// Every reason against the worktree `listed`, not the first alone.
fn judge(question: &Question, listed: &Listed) -> Offer {
    let path = native(&listed.path);
    let branch = listed.branch.clone();
    let mut offer = Offer {
        name: name_of(&path),
        path: path.to_string_lossy().into_owned(),
        branch: branch.clone(),
        committed: branch
            .as_deref()
            .is_none_or(|b| committed(question.root, b)),
        ..Offer::default()
    };
    let reasons = &mut offer.reasons;
    let unreadable = |what: String| Reason::Unreadable { what };
    if listed.prunable || !path.exists() {
        reasons.push(unreadable("its folder is not there".to_string()));
        return offer;
    }
    offer.head = git(&path, &["rev-parse", "--verify", "HEAD"]).ok();
    if listed.locked {
        reasons.push(Reason::Locked);
    }
    if operation_under_way(&path) {
        reasons.push(Reason::UnderWay);
    }
    match (&branch, &question.main) {
        (None, _) => reasons.push(Reason::Detached),
        (Some(branch), Ok(main)) if branch == main => reasons.push(Reason::MainBranch),
        _ => {}
    }
    match (&question.main, &offer.head) {
        (Err(what), _) => reasons.push(unreadable(what.clone())),
        (_, None) => reasons.push(unreadable("its commit cannot be read".to_string())),
        (Ok(main), Some(head)) => match main_has(question.root, main, head) {
            Ok(true) => {}
            Ok(false) => {
                let range = format!("refs/heads/{main}..{head}");
                let commits = git(question.root, &["rev-list", "--count", &range])
                    .ok()
                    .and_then(|count| count.parse().ok())
                    .unwrap_or(0);
                reasons.push(Reason::NotInMain { commits });
            }
            Err(what) => reasons.push(unreadable(what)),
        },
    }
    let mut files = None;
    match shown(question.root, &path) {
        Ok(mut found) => {
            offer.rebuildable_count = found.rebuildable.len();
            offer.rebuildable = found
                .rebuildable
                .iter()
                .take(files::LISTED)
                .cloned()
                .collect();
            if !found.lost.is_empty() {
                let count = found.lost.len();
                let files = found.lost.drain(..).take(SHOWN_FILES).collect();
                reasons.push(Reason::Unsaved { files, count });
            }
            files = Some(found);
        }
        Err(err) => reasons.push(unreadable(safe::first_line(&err))),
    }
    match holds_submodule(&path) {
        Ok(true) => reasons.push(Reason::Submodules),
        Ok(false) => {}
        Err(err) => reasons.push(unreadable(safe::first_line(&err))),
    }
    let mut kept_commits = 0;
    let lost = if question.page {
        super::commits::held(&path).map(|held| (held.len(), 0))
    } else {
        super::commits::lost(&path).map(|lost| (lost.held, lost.loose_count))
    };
    match lost {
        Ok((held, loose)) => {
            if held > 0 {
                reasons.push(Reason::LostCommits { commits: held });
            }
            kept_commits = loose;
        }
        Err(err) => reasons.push(unreadable(safe::first_line(&err))),
    }
    match super::links::into(&question.links, &path) {
        Ok(Some(link)) => reasons.push(Reason::LinkedFrom {
            link: link.at.to_string_lossy().into_owned(),
        }),
        Ok(None) => {}
        Err(what) => reasons.push(unreadable(what)),
    }
    let holds_another = question
        .listed
        .iter()
        .any(|other| other.path != listed.path && inside(&other.path, &path));
    if holds_another {
        reasons.push(Reason::HoldsWorktree);
    }
    let mut by = used_by(&path, branch.as_deref(), &question.holders);
    let record = safe::record(&path);
    let maker = record
        .as_deref()
        .and_then(|record| holders::maker(record, question.saved, &question.known.open));
    // The app has its maker's card: after that card is closed, the worktree is still known as this app's.
    if maker.is_some()
        && let Some(record) = &record
    {
        safe::mark_ours(record);
    }
    let mission = question.known.missions.iter().find(|slug| {
        let slug = std::slice::from_ref(*slug);
        let short = branch
            .as_deref()
            .and_then(|b| b.strip_prefix("dummyplane/"));
        live_name(&offer.name, slug) || short.is_some_and(|short| live_name(short, slug))
    });
    for who in maker
        .into_iter()
        .chain(mission.map(|slug| format!("the mission {slug}")))
    {
        if !by.contains(&who) {
            by.push(who);
        }
    }
    if !by.is_empty() {
        reasons.push(Reason::InUse { by });
    } else if !record.as_deref().is_some_and(safe::made_here) {
        // Nobody is seen in it, and it is not known as this app's: kept, as who works there cannot be told.
        let marked = record.is_some_and(|record| record.join(crate::mission::MADE_BY).is_file());
        reasons.push(Reason::Stranger { marked });
    }
    if question.known.chats.is_none() && holders::any_engine_chat(question.saved) {
        reasons.push(unreadable("the chats' list could not be read".to_string()));
    }
    if question.known.launching {
        reasons.push(unreadable("a mission is being launched".to_string()));
    }
    // Said beside one that may go, and nowhere else.
    if question.page && reasons.is_empty() {
        match super::commits::lost(&path) {
            Ok(lost) => kept_commits = lost.loose_count,
            Err(err) => reasons.push(unreadable(safe::first_line(&err))),
        }
    }
    offer.kept_commits = kept_commits;
    if let Some(found) = files {
        let stays = question.page && !reasons.is_empty();
        let within = if stays {
            Duration::ZERO
        } else {
            files::SIZED_WITHIN
        };
        (offer.ignored, offer.ignored_count) = files::ignored(&path, &found, within);
        offer.ignored_cut = offer.ignored_count > offer.ignored.len();
    }
    offer
}

/// Every worktree in the project's folders of worktrees (`home::homes`), read only. `base`: the branch the project merges into, none
/// for its default one.
pub fn offers(
    project: &Path,
    base: Option<&str>,
    known: &Known,
    saved: &Saved,
) -> Result<Offers, String> {
    asked(project, base, known, saved, false)
}

/// A worktree by what git's list alone says of it: nothing is read in it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Named {
    pub name: String,
    pub path: String,
    pub branch: Option<String>,
}

/// The worktrees `offers` judges, by name alone: at once, however many they are and however busy the PC is. The page
/// shows them while they are judged.
pub fn names(project: &Path) -> Result<Vec<Named>, String> {
    let (root, _) = locate(project)?;
    let listed = listed_worktrees(&root)?;
    Ok(ours(&root, &listed)
        .into_iter()
        .map(|one| {
            let path = native(&one.path);
            Named {
                name: name_of(&path),
                path: path.to_string_lossy().into_owned(),
                branch: one.branch.clone(),
            }
        })
        .collect())
}

fn name_of(path: &Path) -> String {
    path.file_name()
        .map_or_else(String::new, |name| name.to_string_lossy().into_owned())
}

/// Those of `listed` that stand in the project's folders of worktrees (`home::homes`).
fn ours<'a>(root: &Path, listed: &'a [Listed]) -> Vec<&'a Listed> {
    let homes = super::home::homes(root);
    listed
        .iter()
        .filter(|l| {
            let parent = PathBuf::from(&l.path)
                .parent()
                .map(|p| p.to_string_lossy().into_owned());
            parent.is_some_and(|p| homes.iter().any(|home| same_folder(&p, home)))
                && !same_folder(&l.path, root)
        })
        .collect()
}

/// The same for the page's list: of a worktree that stays, the commits a removal would keep aside are not counted, as
/// nothing says them there, and its ignored files are told by name alone. Both take seconds.
pub fn page(
    project: &Path,
    base: Option<&str>,
    known: &Known,
    saved: &Saved,
) -> Result<Offers, String> {
    asked(project, base, known, saved, true)
}

fn asked(
    project: &Path,
    base: Option<&str>,
    known: &Known,
    saved: &Saved,
    page: bool,
) -> Result<Offers, String> {
    let (root, dir) = locate(project)?;
    let listed = listed_worktrees(&root)?;
    let question = Question {
        root: &root,
        main: main_branch(&root, base),
        listed: &listed,
        holders: holders::holders(known, saved),
        known,
        saved,
        links: super::links::links_of(&super::links::checkouts(&listed)),
        page,
    };
    let ours = ours(&root, &listed);
    let worktrees = in_parallel(&ours, |listed| judge(&question, listed));
    Ok(Offers {
        main: question.main.ok(),
        kept_folder: dir.join(safe::KEPT_FOLDER).to_string_lossy().into_owned(),
        worktrees,
    })
}

#[cfg(test)]
mod tests;
