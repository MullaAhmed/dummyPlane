//! The worktrees of a project, for the guard: they are made in one folder (`worktrees::home`), by dummyPlane's
//! `make_worktree` (`mission::make`), and an agent clears build output in the ones it made. By default that folder is
//! inside the project: an agent started in the project does not get the others' worktrees for its own with it
//! (`takes_others`).
//!
//! Where a worktree belongs is read from its `.git`, a small file, and only for a command that makes one, or that
//! deletes a tree. What cannot be read for sure makes no new worktree refused, and no delete let
//! through.

use std::io::Read;
use std::path::Path;

use serde_json::Value;

use super::git::{GitCall, new_worktree};
use super::{Cx, Guard, MAX_STARTS, Resolved, Verdict, assignment, show};
use crate::mission::MADE_BY;
use crate::worktrees::{home, scratch_files};

/// A linked worktree, as its `.git` tells.
pub(super) struct Linked {
    /// The checkout it belongs to.
    pub checkout: String,
    /// What git keeps of it: `<checkout>/.git/worktrees/<name>`.
    record: String,
}

/// What a call of Claude's own EnterWorktree gets: without a `path` it makes a worktree in `.claude/worktrees`, which
/// is refused in the session's own project. With one, it goes into a worktree that is there already.
pub(super) fn entered(json: &Value, scope: Option<&str>, windows: bool) -> Option<Verdict> {
    if json["tool_input"]["path"]
        .as_str()
        .is_some_and(|path| !path.trim().is_empty())
    {
        return None;
    }
    let cwd = json["cwd"].as_str();
    let guard = Guard::new(scope.or(cwd), cwd, None, &[], windows);
    let project = guard.own_project(guard.cwd.as_deref()?)?;
    Some(one_folder(
        "EnterWorktree makes its worktrees in .claude/worktrees",
        guard.homes_of(&project).first()?,
    ))
}

/// The refusal of a worktree made elsewhere than in `home`, the folder of the project's new ones.
fn one_folder(what: &str, home: &str) -> Verdict {
    Verdict {
        deny: true,
        reason: format!(
            "In dummyPlane, this worktree was refused: {what}, and every worktree of this project goes in {home}. Make it with the dummyplane make_worktree tool (arguments name, optional branch, optional base), which answers its path."
        ),
    }
}

/// Whether `path` is a link: a symbolic link, or a junction. One that is not there is none.
fn is_link(path: &str) -> bool {
    std::fs::symlink_metadata(path).is_ok_and(|meta| meta.file_type().is_symlink())
}

impl Guard {
    /// The folders where the agents of the project at `checkout` work, the one of its new worktrees first.
    pub(super) fn homes_of(&self, checkout: &str) -> Vec<String> {
        home::homes(Path::new(checkout))
            .iter()
            .filter_map(|home| match self.resolve(&home.to_string_lossy(), None) {
                Resolved::Path { path, glob: false } => Some(path),
                _ => None,
            })
            .collect()
    }

    /// The folders of the project's agents that are inside the one this session's agent was started in. An agent started
    /// in a worktree of such a folder has that worktree alone: none.
    fn shared_inside(&self) -> &[String] {
        self.shared.get_or_init(|| {
            let Some(scope) = self.scope.as_deref() else {
                return Vec::new();
            };
            let mut homes = (self.project_of(scope))
                .map(|project| self.homes_of(&project))
                .unwrap_or_default();
            homes.retain(|home| self.inside(home, scope) && !self.inside(scope, home));
            homes
        })
    }

    /// Whether `path` may be in a folder of worktrees, by its text alone.
    fn names_a_home(&self, path: &str) -> bool {
        let path = self.ascii_key(path);
        let bases = self.bases.get_or_init(|| {
            (home::chosen().bases().iter())
                .filter_map(|base| match self.resolve(base, None) {
                    Resolved::Path { path, glob: false } => Some(path),
                    _ => None,
                })
                .collect()
        });
        path.contains(".worktrees/")
            || path.contains("/.dummyplane/worktrees/")
            || bases.iter().any(|base| self.inside(&path, base))
    }

    /// Whether a delete of `path`, inside the folder this session's agent was started in, takes what other agents work
    /// in: the folder of the worktrees when it is there too, anything in it but what a build makes again in this
    /// agent's own worktrees and the scratch folders no other agent was heard to use. Asked, as beside the project.
    pub(super) fn takes_others(&self, path: &str) -> bool {
        for home in self.shared_inside() {
            if self.inside(path, home) {
                let rest = path.get(home.len()..).unwrap_or_default();
                let mut parts = rest.split('/').filter(|part| !part.is_empty());
                return match (parts.next(), parts.next()) {
                    (Some(folder), Some(name))
                        if folder.eq_ignore_ascii_case(scratch_files::SCRATCH) =>
                    {
                        scratch_files::of_another(Path::new(home), name, self.node.as_deref())
                    }
                    _ => !self.in_own_worktree(path),
                };
            }
            if self.inside(home, path) && Path::new(home).is_dir() {
                return true;
            }
        }
        false
    }

    /// The linked worktree whose root is `folder`: its `.git` is a file, `gitdir: <repository>/.git/worktrees/<name>`.
    pub(super) fn linked(&self, folder: &str) -> Option<Linked> {
        let mut link = String::new();
        std::fs::File::open(format!("{folder}/.git"))
            .ok()?
            .take(1024)
            .read_to_string(&mut link)
            .ok()?;
        let target = link.lines().next()?.strip_prefix("gitdir:")?.trim();
        let Resolved::Path {
            path: record,
            glob: false,
        } = self.resolve(target, Some(folder))
        else {
            return None;
        };
        let at = self.ascii_key(&record).rfind("/.git/worktrees/")?;
        Some(Linked {
            checkout: record[..at].to_string(),
            record,
        })
    }

    /// `path` as `find` compares it: the places in it are those in `path`, where `key` may change its length.
    fn ascii_key(&self, path: &str) -> String {
        if self.windows {
            path.to_ascii_lowercase()
        } else {
            path.to_string()
        }
    }

    /// The main checkout of the repository `folder` is in. None where that is not certain: a folder that is not there
    /// yet, which may become a repository of its own, a submodule, a folder outside git.
    fn project_of(&self, folder: &str) -> Option<String> {
        if !Path::new(folder).is_dir() {
            return None;
        }
        let mut at = folder;
        while !self.is_root(at) {
            match std::fs::symlink_metadata(format!("{at}/.git")) {
                Ok(found) if found.is_dir() => return Some(at.to_string()),
                Ok(_) => return self.linked(at).map(|linked| linked.checkout),
                Err(_) => at = &at[..at.rfind('/')?],
            }
        }
        None
    }

    /// The session's own project, when a command run in `folder` works in it.
    fn own_project(&self, folder: &str) -> Option<String> {
        let own = self.project_of(self.scope.as_deref()?)?;
        (self.key(&self.project_of(folder)?) == self.key(&own)).then_some(own)
    }

    /// The refusal of a `git worktree add` of the session's project to another place than the one folder of its new ones.
    /// Only where both are certain, the repository it works in and the folder it makes: the rest goes on.
    pub(super) fn stray_worktree(
        &self,
        before: &[String],
        call: &GitCall,
        cx: &Cx,
    ) -> Option<Verdict> {
        let target = new_worktree(call)?;
        let told = |name: &str| {
            cx.vars.get(&self.key(name)).is_some()
                || before
                    .iter()
                    .any(|word| assignment(word).is_some_and(|(set, _)| set == name))
        };
        if call.git_dir.is_some()
            || call.work_tree.is_some()
            || call.dirs.len() > MAX_STARTS
            || told("GIT_DIR")
            || told("GIT_WORK_TREE")
        {
            return None;
        }
        let place = |text: &str, base: &str| match self.resolve_in(text, Some(base), &cx.vars) {
            Resolved::Path { path, glob: false } => Some(path),
            _ => None,
        };
        let mut dir = cx.cwd.clone()?;
        for each in &call.dirs {
            dir = place(each, &dir)?;
        }
        let path = place(target, &dir)?;
        let project = self.own_project(&dir)?;
        let home = self.homes_of(&project).into_iter().next()?;
        if self.inside(&path, &home) && self.key(&path) != self.key(&home) {
            // In the folder, but not inside a worktree that is there (`.claude/worktrees/x` typed in one).
            let first = home.len() + 1;
            let nested = path[first..]
                .find('/')
                .is_some_and(|end| Path::new(&format!("{}/.git", &path[..first + end])).exists());
            if !nested {
                return None;
            }
        }
        Some(one_folder(
            &format!("git worktree add would make it at {}", show(&path, false)),
            &home,
        ))
    }

    /// Whether `path` is below the root of a worktree this session's agent made with `make_worktree` (`MADE_BY`), and
    /// may be deleted as what a build makes again is. Never the root itself, what is git's or Claude's in it, what a
    /// link on the way leads to, nor another repository or worktree inside it: in doubt, no, and the user is asked.
    pub(super) fn in_own_worktree(&self, path: &str) -> bool {
        self.below_own_worktree(path).is_some()
    }

    fn below_own_worktree(&self, path: &str) -> Option<()> {
        let node = self.node.as_deref()?;
        if !self.names_a_home(path) {
            return None;
        }
        // The nearest checkout around it. One nearer than the worktree's root is another repository's: not a worktree
        // of a folder where agents work, and refused below.
        let mut end = path.rfind('/')?;
        while std::fs::symlink_metadata(format!("{}/.git", &path[..end])).is_err() {
            end = path[..end].rfind('/')?;
        }
        let (root, rest) = (&path[..end], &path[end + 1..]);
        let linked = self.linked(root)?;
        let above = self.key(&root[..root.rfind('/')?]);
        if !(self.homes_of(&linked.checkout).iter()).any(|home| self.key(home) == above) {
            return None;
        }
        let owner = std::fs::read_to_string(format!("{}/{MADE_BY}", linked.record)).ok()?;
        if owner.trim() != node || is_link(root) {
            return None;
        }
        let mut at = root.to_string();
        for part in rest.split('/') {
            // Windows drops the dots and spaces a name ends with: `.git.` is `.git` there.
            let name = part.trim_end_matches(['.', ' ']).to_ascii_lowercase();
            if name.is_empty() || matches!(name.as_str(), ".git" | ".claude") {
                return None;
            }
            at.push('/');
            at.push_str(part);
            if is_link(&at) || std::fs::symlink_metadata(format!("{at}/.git")).is_ok() {
                return None;
            }
        }
        Some(())
    }
}
