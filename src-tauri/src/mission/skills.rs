//! The project's own skills, agents and commands, in a mission's worktrees.
//! `.claude/` is usually gitignored, so a fresh worktree has none of them: dummyPlane copies them in when it makes
//! the worktree. Copies, not links: a link must be removed before its folder is deleted, and an agent could write
//! through one into the user's own checkout.

use std::collections::HashSet;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Stdio;

/// The only folders of `.claude/` that reach a worktree: never `worktrees/` (the other worktrees), nor the settings
/// files (`settings.json`, `settings.local.json`), nor anything else the user or a tool keeps there.
const COPIED: [&str; 3] = ["skills", "agents", "commands"];

/// How many of the files not copied a warning names: the others are counted.
const NAMED: usize = 5;

/// What a copy did.
#[derive(Debug, Default, PartialEq, Eq)]
pub(super) struct Copied {
    /// The files copied.
    pub files: usize,
    /// The links (symbolic links, junctions) left out, as git names them: never followed, never copied.
    pub links: Vec<String>,
    /// What could not be copied, each with why. Nothing is copied when git could not say which files it ignores.
    pub failed: Vec<String>,
}

/// What `walk` found in the project's folders.
#[derive(Default)]
struct Found {
    /// The regular files, relative to the project, as git names them (forward slashes).
    files: Vec<String>,
    links: Vec<String>,
    failed: Vec<String>,
}

/// The path git names (`a/b/c`) as a path of the platform.
fn local(named: &str) -> PathBuf {
    named.split('/').collect()
}

/// The regular files under `dir` (`named` as git names it, relative to the project), a link left out, as is a `.git` (a
/// repository nested in a skill would be one of its own in the worktree). Plain `std::fs` on absolute paths reaches
/// beyond Windows' 260 characters.
fn walk(root: &Path, named: &str, found: &mut Found) {
    let entries = match std::fs::read_dir(root.join(local(named))) {
        Ok(entries) => entries,
        Err(err) => {
            found.failed.push(format!("{named} ({err})"));
            return;
        }
    };
    for entry in entries {
        let entry = match entry {
            Ok(entry) => entry,
            Err(err) => {
                found.failed.push(format!("{named} ({err})"));
                continue;
            }
        };
        let Ok(name) = entry.file_name().into_string() else {
            found.failed.push(format!(
                "{named}/{} (its name is not text)",
                entry.file_name().to_string_lossy()
            ));
            continue;
        };
        if name == ".git" {
            continue;
        }
        let child = format!("{named}/{name}");
        // The entry's own type: a symbolic link or a junction is a link here, never what it points to.
        match entry.file_type() {
            Ok(kind) if kind.is_symlink() => found.links.push(child),
            Ok(kind) if kind.is_dir() => walk(root, &child, found),
            Ok(kind) if kind.is_file() => found.files.push(child),
            Ok(_) => {}
            Err(err) => found.failed.push(format!("{child} ({err})")),
        }
    }
}

/// Whether `path` is a link (a symbolic link, a junction). A path that is not there is none.
fn is_link(path: &Path) -> bool {
    std::fs::symlink_metadata(path).is_ok_and(|meta| meta.file_type().is_symlink())
}

/// Which of `files` (as git names them, relative to the worktree) git ignores there. Asked of git itself, in one call,
/// with every path as it is and none by pattern: a file the repository tracks is never one (a repository that tracks
/// its skills has them already, and a copy would show as a change), and neither is one no ignore rule covers. A file
/// in a folder that is not there yet is told by its folder's rules.
fn ignored_among(worktree: &Path, files: &[String]) -> Result<HashSet<String>, String> {
    let mut command = crate::git::command(worktree, crate::git::Asked::Unasked)?;
    command
        .args(["check-ignore", "-z", "--stdin"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = command
        .spawn()
        .map_err(|err| format!("git not found: {err}"))?;
    let input: Vec<u8> = files
        .iter()
        .flat_map(|file| file.bytes().chain([0]))
        .collect();
    let mut stdin = child
        .stdin
        .take()
        .ok_or_else(|| "git took no input".to_string())?;
    // Written beside the read of the answer: git answers as it reads, and a full pipe on either side would stop both.
    let writer = std::thread::spawn(move || stdin.write_all(&input));
    let output = child
        .wait_with_output()
        .map_err(|err| format!("git did not answer: {err}"))?;
    let _ = writer.join();
    // 0: some are ignored, 1: none is. Anything else is git failing.
    if !matches!(output.status.code(), Some(0 | 1)) {
        let said = String::from_utf8_lossy(&output.stderr);
        return Err(said
            .lines()
            .next()
            .unwrap_or("git failed")
            .trim()
            .to_string());
    }
    Ok(output
        .stdout
        .split(|byte| *byte == 0)
        .filter(|name| !name.is_empty())
        .map(|name| String::from_utf8_lossy(name).into_owned())
        .collect())
}

/// Copies `.claude/skills/`, `.claude/agents/` and `.claude/commands/` of the project at `root` into the new worktree
/// at `worktree`: each file that git ignores in the worktree and that is not there already, never over a file that is.
/// A folder is made only for a file about to go into it, so a copy holds no empty folder (the clean-up would keep it).
/// Never follows nor copies a link, and is never a failure of the launch: what was left out is logged (`Copied`).
pub(super) fn copy_into(root: &Path, worktree: &Path) -> Copied {
    let mut found = Found::default();
    let claude = root.join(".claude");
    // A `.claude` that is a link is not walked either: it may lead anywhere.
    if is_link(&claude) {
        found.links.push(".claude".to_string());
    } else {
        for name in COPIED {
            let top = claude.join(name);
            if is_link(&top) {
                found.links.push(format!(".claude/{name}"));
            } else if top.is_dir() {
                walk(root, &format!(".claude/{name}"), &mut found);
            }
        }
    }
    let mut done = Copied {
        links: found.links,
        failed: found.failed,
        ..Copied::default()
    };
    if !found.files.is_empty() {
        match ignored_among(worktree, &found.files) {
            Ok(ignored) => {
                for named in found.files.iter().filter(|named| ignored.contains(*named)) {
                    let (from, to) = (root.join(local(named)), worktree.join(local(named)));
                    if std::fs::symlink_metadata(&to).is_ok() {
                        continue;
                    }
                    let made = to.parent().map_or(Ok(()), std::fs::create_dir_all);
                    match made.and_then(|()| std::fs::copy(&from, &to)) {
                        Ok(_) => done.files += 1,
                        Err(err) => done.failed.push(format!("{named} ({err})")),
                    }
                }
            }
            Err(why) => done.failed.push(format!(
                ".claude ({} files: git could not say which it ignores: {why})",
                found.files.len()
            )),
        }
    }
    report(worktree, &done);
    done
}

/// Logs what a copy did: the files copied, what was left out as a link, and a warning for what failed, naming the first
/// few.
fn report(worktree: &Path, done: &Copied) {
    let shown = worktree.display();
    if done.files > 0 {
        log::info!(
            "mission: {shown}: {} of the project's .claude files copied",
            done.files
        );
    }
    if !done.links.is_empty() {
        log::info!(
            "mission: {shown}: not copied, a link is never followed: {}",
            done.links.join(", ")
        );
    }
    if !done.failed.is_empty() {
        let more = done.failed.len().saturating_sub(NAMED);
        let named = done.failed.iter().take(NAMED).cloned().collect::<Vec<_>>();
        let more = if more > 0 {
            format!(", and {more} more")
        } else {
            String::new()
        };
        log::warn!(
            "mission: {shown}: the project's .claude files not copied: {}{more}",
            named.join(", ")
        );
    }
}
