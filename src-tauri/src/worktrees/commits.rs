//! The commits a worktree's removal would leave held by nothing. Git keeps a commit while a branch, a tag or a remote
//! branch holds it; a worktree's own HEAD, its HEAD's reflog, its `refs/worktree/*`, `refs/bisect/*` and `refs/rewritten/*`, and its
//! `ORIG_HEAD` go with its folder and its record. Two kinds:
//!
//! - **held**: reachable from its HEAD, `refs/worktree/*`, `refs/bisect/*` or `refs/rewritten/*` and from nothing else. Work in progress:
//!   the removal is refused, saying so.
//! - **loose**: reachable only from its HEAD's reflog or `ORIG_HEAD`, what a rebase, an amend or a reset leaves behind.
//!   A commit whose change a kept commit has already (the same `git patch-id`: a rebase's pick, a cherry-pick) is
//!   superseded, and goes. The others cannot be told apart from lost work: they are kept under `refs/dummyplane/kept/`
//!   (`keep`), which no removal takes, and the person is told.

use std::io::Write;
use std::path::Path;
use std::process::Stdio;

use super::safe::git;

/// Where the loose commits of removed worktrees are kept.
pub const KEPT_REFS: &str = "refs/dummyplane/kept";

/// What holds a commit for good: those the removal leaves.
const HOLDERS: [&str; 4] = [
    "--branches",
    "--tags",
    "--remotes",
    "--glob=refs/dummyplane/*",
];

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Lost {
    /// Commits only the worktree's HEAD, `refs/worktree/*` or `refs/bisect/*` hold.
    pub held: usize,
    /// Commits only its reflog or `ORIG_HEAD` hold, whose change a kept commit has.
    pub superseded: usize,
    /// The tips of the other loose commits, to keep under `KEPT_REFS`.
    pub loose: Vec<String>,
    /// How many loose commits those tips hold.
    pub loose_count: usize,
}

/// `git` in `dir`, given `input` on its standard input (written beside, so a long answer never blocks it).
fn git_input(dir: &Path, args: &[&str], input: String) -> Result<String, String> {
    let mut child = crate::git::command(dir, crate::git::Asked::Unasked)?
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|err| format!("git not found: {err}"))?;
    let mut stdin = child.stdin.take().ok_or("git took no input")?;
    let writer = std::thread::spawn(move || stdin.write_all(input.as_bytes()));
    let output = child
        .wait_with_output()
        .map_err(|err| format!("git did not answer: {err}"))?;
    let _ = writer.join();
    if output.status.success() {
        Ok(String::from_utf8_lossy(&output.stdout).into_owned())
    } else {
        Err(crate::git::said(&output.stderr))
    }
}

fn lines(text: &str) -> Vec<String> {
    text.lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .map(str::to_string)
        .collect()
}

/// The commits reachable from `starts` that nothing kept holds, in `dir`.
fn unheld(dir: &Path, starts: &[String]) -> Result<Vec<String>, String> {
    if starts.is_empty() {
        return Ok(Vec::new());
    }
    // What holds for good, each tip negated: no pseudo-option is read from the standard input.
    let holders = git(
        dir,
        &[
            "for-each-ref",
            "--format=^%(objectname)",
            "refs/heads/",
            "refs/tags/",
            "refs/remotes/",
            "refs/dummyplane/",
        ],
    )?;
    let mut input = starts.join("\n");
    input.push('\n');
    input.push_str(&holders);
    input.push('\n');
    git_input(dir, &["rev-list", "--stdin"], input).map(|out| lines(&out))
}

/// `git patch-id --stable` of each of `commits` (merges have none), by commit.
fn patch_ids(
    dir: &Path,
    log_args: &[&str],
    input: Option<String>,
) -> Result<Vec<(String, String)>, String> {
    let patches = match input {
        Some(input) => git_input(dir, log_args, input)?,
        None => git(dir, log_args)?,
    };
    if patches.trim().is_empty() {
        return Ok(Vec::new());
    }
    let ids = git_input(dir, &["patch-id", "--stable"], patches)?;
    Ok(ids
        .lines()
        .filter_map(|line| line.split_once(' '))
        .map(|(id, commit)| (id.to_string(), commit.trim().to_string()))
        .collect())
}

/// The held commits of the worktree at `path` alone: quick, where telling the loose ones apart reads the changes of
/// every kept commit of a month or more. Read only.
pub fn held(path: &Path) -> Result<Vec<String>, String> {
    let mut held_starts = vec!["HEAD".to_string()];
    held_starts.extend(lines(&git(
        path,
        &[
            "for-each-ref",
            "--format=%(objectname)",
            "refs/worktree/",
            "refs/bisect/",
            "refs/rewritten/",
        ],
    )?));
    unheld(path, &held_starts)
}

/// What a removal of the worktree at `path` would leave held by nothing (`Lost`). Read only.
pub fn lost(path: &Path) -> Result<Lost, String> {
    let held = held(path)?;
    let mut loose_starts =
        lines(&git(path, &["reflog", "show", "--format=%H", "HEAD"]).unwrap_or_default());
    if let Ok(orig) = git(
        path,
        &["rev-parse", "--verify", "--quiet", "ORIG_HEAD^{commit}"],
    ) {
        loose_starts.push(orig);
    }
    loose_starts.sort();
    loose_starts.dedup();
    let mut loose = unheld(path, &loose_starts)?;
    loose.retain(|commit| !held.contains(commit));
    if loose.is_empty() {
        return Ok(Lost {
            held: held.len(),
            ..Lost::default()
        });
    }
    // The changes the kept history has, since a little before the oldest loose commit.
    let oldest = git_input(
        path,
        &["log", "--no-walk=unsorted", "--stdin", "--format=%ct"],
        loose.join("\n") + "\n",
    )?
    .lines()
    .filter_map(|line| line.trim().parse::<u64>().ok())
    .min()
    .unwrap_or(0);
    let since = format!("--since={}", oldest.saturating_sub(30 * 86_400));
    let mut kept_args = vec![
        "log",
        "-p",
        "--no-merges",
        "--format=commit %H",
        "--max-count=5000",
        &since,
    ];
    kept_args.extend(HOLDERS);
    let kept: std::collections::HashSet<String> = patch_ids(path, &kept_args, None)?
        .into_iter()
        .map(|(id, _)| id)
        .collect();
    let loose_ids = patch_ids(
        path,
        &[
            "log",
            "-p",
            "--no-walk=unsorted",
            "--stdin",
            "--format=commit %H",
        ],
        Some(loose.join("\n") + "\n"),
    )?;
    let superseded: Vec<String> = loose_ids
        .iter()
        .filter(|(id, _)| kept.contains(id))
        .map(|(_, commit)| commit.clone())
        .collect();
    loose.retain(|commit| !superseded.contains(commit));
    let loose_count = loose.len();
    let tips = if loose.is_empty() {
        Vec::new()
    } else {
        let mut args = vec!["merge-base", "--independent"];
        args.extend(loose.iter().map(String::as_str));
        lines(&git(path, &args)?)
    };
    Ok(Lost {
        held: held.len(),
        superseded: superseded.len(),
        loose: tips,
        loose_count,
    })
}

/// Keeps the loose commits `tips` of the worktree `name` under `refs/dummyplane/kept/<name>/<short sha>`, shared by
/// every worktree of the repository at `dir`: what its removal would have left held by nothing. The refs made.
/// The one git command, run in the project's checkout, that brings a kept commit (`kept`, a ref `keep` made) back on
/// a branch of its own: `git branch rescued-<worktree>-<sha12> <ref>`.
pub fn bring_back(kept: &str) -> String {
    let tail = kept.strip_prefix(&format!("{KEPT_REFS}/")).unwrap_or(kept);
    format!("git branch rescued-{} {kept}", tail.replace('/', "-"))
}

pub fn keep(dir: &Path, name: &str, tips: &[String]) -> Result<Vec<String>, String> {
    let safe: String = name
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '-'
            }
        })
        .collect();
    let mut made = Vec::new();
    for tip in tips {
        let short = tip.get(..12).unwrap_or(tip);
        let name = format!("{KEPT_REFS}/{safe}/{short}");
        git(dir, &["update-ref", &name, tip])?;
        made.push(name);
    }
    Ok(made)
}
