//! The worktree an agent asks for with the MCP tool `make_worktree`: in the one folder where the project's agents work
//! (`worktrees::home`), where the missions' are, so that none is made all over the disk.

use std::path::{Path, PathBuf};

use serde::Serialize;

use super::{Filling, On, add_worktree, branch_exists, git, native, no_commit, plain, same_folder};
use crate::worktrees::home;

/// A file of git's own folder of a worktree (`.git/worktrees/<name>`): the id of the node whose agent asked for it. The
/// delete guard reads it (`delete_guard`): an agent clears build output in a worktree of its own, in no other. It is
/// outside the worktree's files, outlives a restart of the app, and goes with the worktree.
pub const MADE_BY: &str = "dummyplane-made-by";

/// The branches of missions: the clean-up of leftovers takes any worktree on one for a past mission's (`survey`).
const MISSION_PREFIX: &str = "dummyplane/";

/// A worktree made for an agent.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Made {
    pub path: String,
    pub branch: String,
    /// The commit it starts from, short.
    pub commit: String,
    /// The `target` folders its Rust dependencies are being copied into, compiled already (`warm`): only when asked.
    pub filling: Vec<Filling>,
    /// It has a cargo workspace: its maker is told of `warm_worktree`.
    pub rust: bool,
}

/// The main checkout of the repository `folder` is in, also when `folder` is in a linked worktree of it: its worktrees
/// go with the project's, never in a folder of the worktree's own. Elsewhere than in an ordinary repository (a submodule, a
/// git folder kept apart), the root of the folder's own checkout.
fn main_checkout(folder: &Path) -> Result<PathBuf, String> {
    let outside = |_| format!("The folder {} is not a git repository.", folder.display());
    let args = ["rev-parse", "--path-format=absolute", "--git-common-dir"];
    let common = git(folder, &args).map_err(outside)?;
    // A git older than `--path-format` prints it back, then its answer.
    let common = native(common.lines().last().unwrap_or_default());
    if common.is_absolute()
        && common.file_name().is_some_and(|name| name == ".git")
        && let Some(root) = common.parent()
    {
        return Ok(root.to_path_buf());
    }
    git(folder, &["rev-parse", "--show-toplevel"])
        .map(|root| native(&root))
        .map_err(outside)
}

/// A folder's real path, without the `\\?\` Windows puts before it.
fn real(path: &Path) -> Option<PathBuf> {
    let real = std::fs::canonicalize(path).ok()?;
    let text = real.to_string_lossy();
    Some(match text.strip_prefix(r"\\?\") {
        Some(plain) if !plain.starts_with("UNC\\") => PathBuf::from(plain),
        _ => real.clone(),
    })
}

/// The main checkout of the project `folder` is in, only when files an agent cannot bend say so: the folder's own
/// checkout when its `.git` is a folder; else (a linked worktree) the checkout whose `.git/worktrees/<id>` the folder's
/// `.git` file names, and which names that file back. A submodule, and a folder whose `.git` points at a repository that
/// does not know it: none. As a real path, no junction in it (what Claude judges a read by, tried on 2.1.353).
fn verified_checkout(folder: &Path) -> Option<PathBuf> {
    let top = git(folder, &["rev-parse", "--show-toplevel"]).ok()?;
    let top = real(&native(&top))?;
    let dotgit = top.join(".git");
    if dotgit.is_dir() {
        return Some(top);
    }
    let pointer = std::fs::read_to_string(&dotgit).ok()?;
    let admin = real(&top.join(pointer.strip_prefix("gitdir:")?.trim()))?;
    let worktrees = admin.parent()?;
    let common = worktrees.parent()?;
    if worktrees.file_name()? != "worktrees" || common.file_name()? != ".git" {
        return None;
    }
    let back = std::fs::read_to_string(admin.join("gitdir")).ok()?;
    let named = real(&native(back.trim()))?;
    (named == real(&dotgit)?).then(|| common.parent().map(Path::to_path_buf))?
}

/// What reading the project of `folder` takes in, each as its real path: its main checkout (`verified_checkout`), first,
/// and the folders of its worktrees (`home::homes`: the one of the new ones, made or not yet, and the others that are
/// there), but one that is a junction to somewhere else. Never what git lists elsewhere: git names whatever folder a `.git/worktrees/<id>/gitdir` file says,
/// and one planted there would hand the user's own folders (`.ssh`, say) to a reader that asks about nothing.
/// None outside a repository.
pub fn project_folders(folder: &Path) -> Vec<PathBuf> {
    let Some(root) = verified_checkout(folder) else {
        return Vec::new();
    };
    let mut folders = vec![root.clone()];
    for (at, home) in home::homes(&root).into_iter().enumerate() {
        match (home.exists(), real(&home)) {
            (true, Some(real)) if same_folder(&real.to_string_lossy(), &home) => folders.push(real),
            // A junction to somewhere else, or one that cannot be read: nothing of it is read unasked.
            (true, _) => {}
            // None made yet: the rule waits for the first.
            (false, _) if at == 0 => folders.push(home),
            (false, _) => {}
        }
    }
    folders
}

/// Why git cannot take `branch` as the name of a branch an agent works on, if it cannot.
fn refused_branch(root: &Path, branch: &str) -> Option<String> {
    if branch.starts_with(MISSION_PREFIX) {
        return Some(format!(
            "The branches {MISSION_PREFIX}… are the missions' own: give another branch."
        ));
    }
    let valid = !branch.starts_with('-')
        && git(root, &["check-ref-format", &format!("refs/heads/{branch}")]).is_ok();
    (!valid).then(|| format!("{branch:?} is not a name git takes for a branch."))
}

/// Makes the worktree `name` of the project `folder` is in, for the agent of the node `node_id`. `branch`: the new
/// branch it is on (by default its name), or one that exists, taken as it stands. `base`: what a new branch starts
/// from, read in `folder`, by default the commit checked out there.
pub fn make(
    folder: &Path,
    node_id: &str,
    name: &str,
    branch: Option<&str>,
    base: Option<&str>,
    rust: bool,
) -> Result<Made, String> {
    let slug = plain(name);
    if slug.is_empty() {
        return Err("The name needs letters or digits: it names the folder.".to_string());
    }
    let root = main_checkout(folder)?;
    let dir = home::home(&root);
    let path = dir.join(&slug);
    crate::git::writable(&root).map_err(|err| {
        format!(
            "{err} Make this worktree with your own git: git worktree add \"{}\".",
            path.display()
        )
    })?;
    if let Some(refusal) = branch.and_then(|branch| refused_branch(&root, branch)) {
        return Err(refusal);
    }
    if path.exists() {
        return Err(format!(
            "The folder {} already exists: give another name, or work in it if it is yours.",
            path.display()
        ));
    }
    let on = branch.unwrap_or(&slug);
    let new = !branch_exists(&root, on);
    let (made, filling, record) = if !new {
        if branch.is_none() {
            return Err(format!(
                "The branch {on} already exists: give another name, or name a branch (branch {on} takes it as it stands)."
            ));
        }
        if base.is_some() {
            return Err(format!(
                "The branch {on} already exists: leave base out to take it as it stands, or name a new branch."
            ));
        }
        add_worktree(&root, &dir, &slug, On::Existing(on), None, rust)?
    } else {
        let from = commit_of(folder, base)?;
        let on = On::New {
            branch: on,
            from: &from,
        };
        add_worktree(&root, &dir, &slug, on, None, rust)?
    };
    let at = Path::new(&made.path);
    mark(at, record.as_deref(), node_id);
    if new {
        // The branch it is made from, by name: the base asked for when it is a local branch, else the folder's.
        let local = base
            .map(|b| b.strip_prefix("origin/").unwrap_or(b).to_string())
            .filter(|b| branch_exists(&root, b))
            .or_else(|| crate::worktrees::safe::current_branch(folder));
        if let (Some(branch), Some(record)) = (local, &record) {
            crate::worktrees::sweep::clock::mark_base(record, &branch);
        }
    }
    Ok(Made {
        commit: git(at, &["rev-parse", "--short", "HEAD"]).unwrap_or_default(),
        branch: made.branch,
        rust: super::warm::has_rust(Path::new(&made.path)),
        path: made.path,
        filling,
    })
}

/// How long `warm_worktree` holds its call open: past it, it answers how long the copy still takes.
/// Under the 60 s a CLI gives a tool (Codex cuts it off there).
pub const WARM_WAIT: std::time::Duration = std::time::Duration::from_secs(45);

/// The worktree `worktree` (its path, or its name in the project's folder of worktrees; by default the one `folder` is
/// in) as `warm_worktree` and the page may copy into: a worktree of the project `folder` is in, in a folder of its
/// worktrees, that this copy of the app made. Answers the project's checkout, that folder, and its path.
pub fn own_worktree(
    folder: &Path,
    worktree: Option<&str>,
) -> Result<(PathBuf, PathBuf, PathBuf), String> {
    let root = main_checkout(folder)?;
    let path = match worktree.map(str::trim).filter(|w| !w.is_empty()) {
        Some(given) if Path::new(given).is_absolute() => native(given),
        Some(name) => home::home_with(&root, name).join(name),
        None => native(&git(folder, &["rev-parse", "--show-toplevel"])?),
    };
    let shown = path.display().to_string();
    let Some(dir) = home::home_of(&root, &path) else {
        return Err(format!(
            "{shown} is not in this project's folder of worktrees ({}): only those are copied into.",
            home::home(&root).display()
        ));
    };
    let listed = crate::worktrees::safe::listed_worktrees(&root)?;
    if !listed
        .iter()
        .any(|l| !l.prunable && same_folder(&l.path, &path))
    {
        return Err(format!(
            "{shown} is not a worktree git lists for this project."
        ));
    }
    if !crate::worktrees::safe::record(&path)
        .is_some_and(|record| crate::worktrees::safe::made_here(&record))
    {
        return Err(format!(
            "{shown} was not made by this dummyPlane: nothing is copied into it."
        ));
    }
    Ok((root, dir, path))
}

/// `warm_worktree`: the copy of the worktree's compiled dependencies, waited for `WARM_WAIT` at most.
pub fn warm_worktree(folder: &Path, worktree: Option<&str>) -> Result<super::warm::Warm, String> {
    let (root, dir, path) = own_worktree(folder, worktree)?;
    Ok(super::warm::warm(&root, &dir, &path, WARM_WAIT))
}

/// The commit `base` names in `folder`, the one checked out there without it. A commit, not a name: a new branch made
/// from `origin/main` by its name would follow it.
fn commit_of(folder: &Path, base: Option<&str>) -> Result<String, String> {
    let asked = base.unwrap_or("HEAD");
    let commit = format!("{asked}^{{commit}}");
    let found = (!asked.starts_with('-'))
        .then(|| git(folder, &["rev-parse", "--verify", "--quiet", &commit]).ok())
        .flatten();
    found.ok_or_else(|| match base {
        Some(base) => format!("Nothing in this repository is named {base:?}: give a branch, a tag or a commit as base."),
        None => no_commit().replace("launch the mission", "make the worktree"),
    })
}

/// Writes whose worktree it is (`MADE_BY`), in `record`, git's own folder of it. Never a failure: without it the guard
/// only asks more often.
fn mark(worktree: &Path, record: Option<&Path>, node_id: &str) {
    let marked = record
        .ok_or_else(|| "git does not say where its own folder is".to_string())
        .and_then(|record| {
            std::fs::write(record.join(MADE_BY), node_id).map_err(|err| err.to_string())
        });
    if let Err(err) = marked {
        log::warn!(
            "the worktree {} is not marked as {node_id}'s: {err}",
            worktree.display()
        );
    }
}

#[cfg(test)]
mod tests {
    use super::super::tests::{commit, project, run, same};
    use super::*;

    /// Made again once the person fetched the files it lacked: the first try leaves no branch in the way.
    #[test]
    fn a_worktree_a_partial_clone_could_not_fill_is_made_again() {
        use crate::git::test_repos::git;
        if std::process::Command::new("git")
            .arg("--version")
            .output()
            .is_err()
        {
            return; // git is not installed on this machine
        }
        let dir = crate::mission::real_temp_dir();
        let (from, part) = (dir.path().join("from"), dir.path().join("part"));
        std::fs::create_dir_all(&from).unwrap();
        git(&from, &["init", "-q", "-b", "main"]);
        git(&from, &["config", "uploadpack.allowFilter", "true"]);
        git(&from, &["config", "uploadpack.allowAnySHA1InWant", "true"]);
        for text in ["one", "two"] {
            std::fs::write(from.join("a.txt"), text).unwrap();
            git(&from, &["add", "a.txt"]);
            let name = ["-c", "user.name=t", "-c", "user.email=t@t"];
            let args = ["-c", "commit.gpgsign=false", "commit", "-q", "-m", text];
            git(&from, &[&name[..], &args[..]].concat());
        }
        let slashed = |path: &Path| path.to_string_lossy().replace('\\', "/");
        let url = format!("file:///{}", slashed(&from).trim_start_matches('/'));
        let clone = ["clone", "-q", "--filter=blob:none", &url, &slashed(&part)];
        git(dir.path(), &clone);
        let make = || make(&part, "node", "fix", None, Some("HEAD~1"), false);
        let why = make().map(|made| made.path).unwrap_err();
        assert!(why.contains("partial clone"), "{why}");
        git(&part, &["fetch", "-q", "--refetch", "--no-filter"]);
        let made = make().unwrap();
        let text = std::fs::read_to_string(Path::new(&made.path).join("a.txt"));
        assert_eq!(text.unwrap(), "one");
    }

    #[test]
    fn a_worktree_goes_in_the_one_folder_on_a_branch_of_its_name() {
        let Some((parent, proj)) = project() else {
            return;
        };
        let made = make(&proj, "n1", "Warm cache", None, None, false).unwrap();
        let home = parent
            .path()
            .join("proj")
            .join(".dummyplane")
            .join("worktrees");
        assert!(same(&made.path, home.join("warm-cache")));
        assert_eq!(made.branch, "warm-cache");
        let at = Path::new(&made.path);
        assert_eq!(run(at, &["branch", "--show-current"]), "warm-cache");
        assert_eq!(made.commit, run(&proj, &["rev-parse", "--short", "HEAD"]));
        // Whose it is stays out of its files, and goes with it.
        assert_eq!(run(at, &["status", "--porcelain", "--ignored"]), "");
        let mark = proj.join(".git/worktrees/warm-cache").join(MADE_BY);
        assert_eq!(std::fs::read_to_string(&mark).unwrap(), "n1");
        run(&proj, &["worktree", "remove", &made.path]);
        assert!(!mark.exists());
    }

    #[test]
    fn reading_a_project_takes_in_its_checkout_and_its_worktrees_folder_and_nothing_git_lists_elsewhere()
     {
        let Some((parent, proj)) = project() else {
            return;
        };
        let inside = make(&proj, "n1", "first", None, None, false).unwrap();
        // A worktree git lists outside the folder, and an entry planted by hand that names the user's own folder.
        let elsewhere = parent.path().join("elsewhere");
        run(
            &proj,
            &["worktree", "add", "-b", "away", elsewhere.to_str().unwrap()],
        );
        let secrets = parent.path().join("secrets");
        std::fs::create_dir_all(secrets.join(".git")).unwrap();
        let planted = proj.join(".git/worktrees/planted");
        std::fs::create_dir_all(&planted).unwrap();
        std::fs::write(
            planted.join("gitdir"),
            format!("{}/.git\n", secrets.display()),
        )
        .unwrap();
        std::fs::write(planted.join("HEAD"), "ref: refs/heads/main\n").unwrap();
        std::fs::write(planted.join("commondir"), "../..\n").unwrap();
        let listed = git(&proj, &["worktree", "list", "--porcelain"]).unwrap();
        assert!(listed.contains("elsewhere"), "{listed}");
        let home = parent
            .path()
            .join("proj")
            .join(".dummyplane")
            .join("worktrees");
        // The same from the checkout and from a worktree of it.
        for folder in [proj.as_path(), Path::new(&inside.path)] {
            let folders = project_folders(folder);
            assert_eq!(folders.len(), 2, "{folders:?}");
            assert!(
                same(&folders[0], &proj) && same(&folders[1], &home),
                "{folders:?}"
            );
        }
        assert_eq!(project_folders(parent.path()), Vec::<PathBuf>::new());
    }

    #[test]
    fn a_folder_whose_git_file_names_a_repository_that_does_not_name_it_back_reads_nothing_of_it() {
        let Some((parent, proj)) = project() else {
            return;
        };
        let made = make(&proj, "n1", "first", None, None, false).unwrap();
        let forged = parent.path().join("forged");
        std::fs::create_dir(&forged).unwrap();
        std::fs::copy(Path::new(&made.path).join(".git"), forged.join(".git")).unwrap();
        assert_eq!(project_folders(&forged), Vec::<PathBuf>::new());
        assert_eq!(project_folders(Path::new(&made.path)).len(), 2);
    }

    #[cfg(windows)]
    #[test]
    fn a_worktrees_folder_that_is_a_junction_elsewhere_is_not_taken() {
        let Some((parent, proj)) = project() else {
            return;
        };
        let elsewhere = parent.path().join("elsewhere");
        std::fs::create_dir(&elsewhere).unwrap();
        std::fs::create_dir(proj.join(".dummyplane")).unwrap();
        let link = proj.join(".dummyplane").join("worktrees");
        let made = std::process::Command::new("cmd")
            .args(["/c", "mklink", "/J"])
            .arg(&link)
            .arg(&elsewhere)
            .output()
            .unwrap();
        assert!(made.status.success(), "{made:?}");
        let folders = project_folders(&proj);
        assert_eq!(folders.len(), 1, "{folders:?}");
        assert!(same(&folders[0], &proj));
    }

    #[test]
    fn from_a_linked_worktree_the_folder_is_still_the_projects() {
        let Some((parent, proj)) = project() else {
            return;
        };
        let first = make(&proj, "n1", "first", None, None, false).unwrap();
        let inside = Path::new(&first.path).join("sub");
        std::fs::create_dir(&inside).unwrap();
        commit(Path::new(&first.path), "b.txt", "b\n", "on first");
        let home = parent
            .path()
            .join("proj")
            .join(".dummyplane")
            .join("worktrees");
        for (folder, name) in [(Path::new(&first.path), "second"), (&inside, "third")] {
            let made = make(folder, "n1", name, None, None, false).unwrap();
            assert!(same(&made.path, home.join(name)), "{}", made.path);
            // From what its maker works on, not from the project's checkout.
            assert!(Path::new(&made.path).join("b.txt").exists());
        }
        assert!(!home.join("first.worktrees").exists());
    }

    #[test]
    fn the_branch_and_the_base_are_the_ones_asked_for() {
        let Some((_parent, proj)) = project() else {
            return;
        };
        run(&proj, &["tag", "v1"]);
        commit(&proj, "b.txt", "b\n", "second");
        let made = make(&proj, "n1", "old", Some("feat/old"), Some("v1"), false).unwrap();
        assert_eq!(made.branch, "feat/old");
        assert!(!Path::new(&made.path).join("b.txt").exists());
        // A branch that exists is taken as it stands.
        run(&proj, &["branch", "topic", "v1"]);
        let taken = make(&proj, "n1", "review", Some("topic"), None, false).unwrap();
        assert_eq!(taken.branch, "topic");
        assert_eq!(
            run(Path::new(&taken.path), &["branch", "--show-current"]),
            "topic"
        );
        let refused = make(&proj, "n1", "again", Some("topic"), Some("main"), false).unwrap_err();
        assert!(refused.contains("leave base out"), "{refused}");
        // One another worktree has checked out is git's to refuse.
        assert!(make(&proj, "n1", "again", Some("topic"), None, false).is_err());
    }

    #[test]
    fn what_cannot_be_made_is_refused_with_why() {
        let Some((parent, proj)) = project() else {
            return;
        };
        make(&proj, "n1", "taken", None, None, false).unwrap();
        run(&proj, &["branch", "left-over"]);
        for (name, branch, base, why) in [
            ("taken", None, None, "already exists"),
            ("Taken!", Some("other"), None, "already exists"),
            (
                "left-over",
                None,
                None,
                "The branch left-over already exists",
            ),
            ("..", None, None, "needs letters"),
            ("x", Some("dummyplane/x"), None, "missions'"),
            ("x", Some("-f"), None, "not a name git takes"),
            ("x", Some("a b"), None, "not a name git takes"),
            ("x", None, Some("nowhere"), "named \"nowhere\""),
            ("x", None, Some("--all"), "named \"--all\""),
        ] {
            let refused = make(&proj, "n1", name, branch, base, false).unwrap_err();
            assert!(refused.contains(why), "{name}: {refused}");
        }
        let home = parent
            .path()
            .join("proj")
            .join(".dummyplane")
            .join("worktrees");
        assert!(!home.join("x").exists());
        let plain = parent.path().join("plain");
        std::fs::create_dir(&plain).unwrap();
        let refused = make(&plain, "n1", "x", None, None, false).unwrap_err();
        assert!(refused.contains("is not a git repository"), "{refused}");
    }

    /// The clean-up of past missions' leftovers takes the worktrees on their branches: never an agent's own.
    #[test]
    fn the_clean_up_of_leftovers_leaves_an_agents_worktree_alone() {
        let Some((_parent, proj)) = project() else {
            return;
        };
        let made = make(&proj, "n1", "mine", None, None, false).unwrap();
        let found = super::super::leftovers(&proj, &[], &[]).unwrap();
        assert!(found.worktrees.is_empty() && found.strays.is_empty());
        assert!(Path::new(&made.path).exists());
    }
}
