//! The removal of what the person clicked. Nothing calls it but that click.

use std::path::{Path, PathBuf};

use super::{Known, Offer, Reason, Removal, Saved, offers, unsaved};
use crate::worktrees::home;
use crate::worktrees::safe::{
    self, Moved, claim, delete_trash, forget, git, kept_folder, locate, move_keepers, native,
    same_folder, take_away,
};

/// Takes one offered worktree away: what nothing makes again moved aside, its files read once more (a process at work
/// there may have written since), then its folder renamed out whole, to be deleted. Its branch stays. When it cannot go,
/// what was moved is put back: it stays as it was.
fn take(
    root: &Path,
    dir: &Path,
    offer: &Offer,
    moved: &mut Vec<Moved>,
    refs: &mut Vec<(String, Vec<String>)>,
) -> Result<PathBuf, Reason> {
    let path = native(&offer.path);
    let unreadable = |what: String| Reason::Unreadable { what };
    let unread = |err: String| unreadable(safe::first_line(&err));
    // Read now, whole: the offer's list may be cut.
    let found = unsaved(root, &path).map_err(unread)?;
    if !found.lost.is_empty() {
        return Err(Reason::Changed);
    }
    let folder = kept_folder(dir, &offer.name, &found.moves);
    let (files, failed) = move_keepers(&path, &folder, &found.moves);
    let gone = failed
        .map_or(Ok(()), |why| Err(unreadable(why)))
        .and_then(|()| {
            let after = unsaved(root, &path).map_err(unread)?;
            if !after.lost.is_empty() || !after.moves.is_empty() {
                return Err(Reason::Changed);
            }
            if git(&path, &["rev-parse", "--verify", "HEAD"]).ok() != offer.head {
                return Err(Reason::Changed);
            }
            // Read again at the last moment: what only this worktree holds is kept under a ref of ours, or keeps it.
            let lost = crate::worktrees::commits::lost(&path).map_err(unread)?;
            if lost.held > 0 {
                return Err(Reason::LostCommits { commits: lost.held });
            }
            if !lost.loose.is_empty() {
                let made = crate::worktrees::commits::keep(root, &offer.name, &lost.loose)
                    .map_err(unread)?;
                refs.push((offer.name.clone(), made));
            }
            take_away(dir, &offer.name, &path).map_err(unreadable)
        });
    // Where the worktree stays, its files go back; one that cannot is told where it is.
    let aside = match &gone {
        Ok(_) => files,
        Err(_) => files
            .into_iter()
            .filter(|file| {
                let file = file.trim_end_matches('/');
                std::fs::rename(folder.join(file), path.join(file)).is_err()
            })
            .collect(),
    };
    if !aside.is_empty() {
        moved.push(Moved {
            worktree: offer.name.clone(),
            folder: folder.to_string_lossy().into_owned(),
            count: aside.len(),
            files: aside.into_iter().take(safe::MOVED_NAMED).collect(),
        });
    }
    let trash = gone?;
    if let Err(err) = forget(root, &path) {
        log::warn!("worktrees: git's record of {} stays: {err}", offer.name);
    }
    Ok(trash)
}

type Agreed<'a> = (
    &'a Option<String>,
    &'a Option<String>,
    usize,
    Vec<(&'a str, bool)>,
);

/// What a removal is agreed to: the branch, its commit, and which ignored files are kept aside or go. A file's size may
/// move under a running program without changing what was agreed.
fn seen(offer: &Offer) -> Agreed<'_> {
    let files = offer
        .ignored
        .iter()
        .map(|file| (file.path.as_str(), file.copy));
    (
        &offer.branch,
        &offer.head,
        offer.ignored_count,
        files.collect(),
    )
}

/// The person's click on `chosen`, offers as they saw them: each is judged again now, and removed only when nothing
/// stands against it and it is what they saw.
pub fn remove(
    project: &Path,
    base: Option<&str>,
    known: &Known,
    saved: &Saved,
    chosen: &[Offer],
) -> Result<Removal, String> {
    let (root, _) = locate(project)?;
    let paths: Vec<PathBuf> = chosen.iter().map(|offer| native(&offer.path)).collect();
    // Never beside a mission's clean-up, or a second click, on the same folders.
    let Some(_held) = claim(&paths) else {
        return Err(crate::mission::CLEANUP_UNDER_WAY.to_string());
    };
    let now = offers(project, base, known, saved)?;
    let mut done = Removal::default();
    let mut trash = Vec::new();
    for shown in chosen {
        let found = now
            .worktrees
            .iter()
            .find(|offer| same_folder(&offer.path, Path::new(&shown.path)));
        let Some(mut offer) = found.cloned() else {
            let what = "it is not a worktree in this project's folder of worktrees".to_string();
            done.kept.push(Offer {
                reasons: vec![Reason::Unreadable { what }],
                ..shown.clone()
            });
            continue;
        };
        if seen(&offer) != seen(shown) {
            offer.reasons.push(Reason::Changed);
        }
        if offer.reasons.is_empty() {
            // Beside it, wherever it stands: a rename stays on its disk.
            let dir = home::home_of(&root, &native(&offer.path));
            let gone = dir
                .ok_or_else(|| Reason::Unreadable {
                    what: "it is in no folder of worktrees".to_string(),
                })
                .and_then(|dir| take(&root, &dir, &offer, &mut done.moved, &mut done.kept_refs));
            match gone {
                Ok(folder) => {
                    trash.push(folder);
                    done.removed.push(offer.name);
                    continue;
                }
                Err(why) => offer.reasons.push(why),
            }
        }
        done.kept.push(offer);
    }
    delete_trash(&trash);
    Ok(done)
}
