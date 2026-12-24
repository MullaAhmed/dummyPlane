//! The project's own skills, agents and commands, in a mission's worktrees.
//! `.claude/` is usually gitignored, so a fresh worktree has none of them: dummyPlane copies them in when it makes
//! the worktree. Copies, not links: a link must be removed before its folder is deleted, and an agent could write
//! through one into the user's own checkout. An agent on an agent preset gets only the skills and subagents its preset
//! names (`Selection`): the others are 42 MB or more of copies it cannot use.

use std::collections::HashSet;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::Stdio;

use serde::Deserialize;

use super::in_parallel;

/// The only folders of `.claude/` that reach a worktree: never `worktrees/` (the other worktrees), nor the settings
/// files (`settings.json`, `settings.local.json`), nor anything else the user or a tool keeps there.
const COPIED: [&str; 3] = ["skills", "agents", "commands"];

/// What an agent on an agent preset takes of the project's `.claude/`, instead of all of it: a preset is a fixed set of
/// what is on, so only the skills and the subagents it names are of use to its agent. A name is the one the edit panel
/// gives an item (`agents::extensions`): a skill's is the front matter's `name` of its `SKILL.md`, else its folder's, a
/// subagent's the front matter's `name` of its file, else the file's without `.md`. So `.claude/skills/<name>/` and
/// `.claude/agents/<name>.md` are taken for each name, and so is the one whose front matter says it is that name. Never
/// `.claude/commands/`: a preset has no list of commands, so a copy made for a preset takes none. A name that is no such
/// folder or file here is left out without a word: it is a plugin's or the user's own, which the CLI finds elsewhere.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(default)]
pub struct Selection {
    /// The preset's skills.
    pub skills: Vec<String>,
    /// The preset's subagents.
    pub agents: Vec<String>,
}

/// How much of a skill's or subagent's file is read to find its front matter: its name is among the first lines.
const FRONT: u64 = 16 * 1024;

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

/// An entry of `.claude/skills/` (a folder) or of `.claude/agents/` (a `.md` file), as a preset may name it.
struct Entry {
    /// The entry's own name in its folder.
    named: String,
    /// What its file name alone calls it: the folder's name, the file's without `.md`.
    id: String,
    /// A link (a symbolic link, a junction): reported when picked, never read nor followed.
    link: bool,
}

/// The `name` in the front matter of the Markdown file at `path`, from its first kilobytes.
fn front_name(path: &Path) -> Option<String> {
    let mut head = Vec::new();
    std::fs::File::open(path)
        .ok()?
        .take(FRONT)
        .read_to_end(&mut head)
        .ok()?;
    let mut front = crate::agents::extensions::front_matter(&String::from_utf8_lossy(&head));
    front.remove("name")
}

/// Adds to `found` the entries of `.claude/<kind>/` that `names` picks: `kind` is "skills" (its folders, walked) or
/// "agents" (its `.md` files). An entry is picked by the name of its folder or file, and, only when a name is left that
/// no file name answers to, by the `name` of its front matter, which is how the edit panel names an item. The names
/// only pick among the entries the folder lists: no path is ever made of one, so a name that is a path (`..`, `a/b`)
/// picks nothing.
fn pick(root: &Path, kind: &str, names: &[String], found: &mut Found) {
    let wanted: HashSet<&str> = names
        .iter()
        .map(|name| name.trim())
        .filter(|name| !name.is_empty())
        .collect();
    if wanted.is_empty() {
        return;
    }
    let dir = root.join(".claude").join(kind);
    if is_link(&dir) {
        found.links.push(format!(".claude/{kind}"));
        return;
    }
    // A folder that is not there holds nothing to take.
    let Ok(listing) = std::fs::read_dir(&dir) else {
        return;
    };
    let skills = kind == "skills";
    let mut entries: Vec<Entry> = listing
        .flatten()
        .filter_map(|entry| {
            let named = entry.file_name().into_string().ok()?;
            let ty = entry.file_type().ok()?;
            let id = if skills {
                (ty.is_dir() || ty.is_symlink()).then(|| named.clone())
            } else {
                named
                    .strip_suffix(".md")
                    .filter(|_| ty.is_file() || ty.is_symlink())
                    .map(str::to_string)
            };
            // A repository nested in a skill would be one of its own in the worktree (`walk`).
            id.filter(|_| named != ".git").map(|id| Entry {
                named,
                id,
                link: ty.is_symlink(),
            })
        })
        .collect();
    entries.sort_by(|a, b| a.named.cmp(&b.named));
    let unmet = wanted
        .iter()
        .any(|name| !entries.iter().any(|entry| entry.id == *name));
    for entry in &entries {
        let file = dir.join(&entry.named);
        let by_front = || {
            let markdown = if skills {
                file.join("SKILL.md")
            } else {
                file.clone()
            };
            front_name(&markdown).is_some_and(|name| wanted.contains(name.trim()))
        };
        if !(wanted.contains(entry.id.as_str()) || (unmet && !entry.link && by_front())) {
            continue;
        }
        let named = format!(".claude/{kind}/{}", entry.named);
        if entry.link {
            found.links.push(named);
        } else if skills {
            walk(root, &named, found);
        } else {
            found.files.push(named);
        }
    }
}

/// What `copy_into` takes of `.claude/` at `root`: all of `skills/`, `agents/` and `commands/`, or what `selection` names.
fn find(root: &Path, selection: Option<&Selection>) -> Found {
    let mut found = Found::default();
    let claude = root.join(".claude");
    // A `.claude` that is a link is not walked either: it may lead anywhere.
    if is_link(&claude) {
        found.links.push(".claude".to_string());
        return found;
    }
    let Some(selection) = selection else {
        for name in COPIED {
            let top = claude.join(name);
            if is_link(&top) {
                found.links.push(format!(".claude/{name}"));
            } else if top.is_dir() {
                walk(root, &format!(".claude/{name}"), &mut found);
            }
        }
        return found;
    };
    pick(root, "skills", &selection.skills, &mut found);
    pick(root, "agents", &selection.agents, &mut found);
    found
}

/// Copies `.claude/skills/`, `.claude/agents/` and `.claude/commands/` of the project at `root` into the new worktree
/// at `worktree`, or only what `selection` names (an agent on a preset: `Selection`; none: all three): each file that
/// git ignores in the worktree and that is not there already, never over a file that is. A folder is made only for a
/// file about to go into it, so a copy holds no empty folder (the clean-up would keep it). Never follows nor copies a
/// link, and is never a failure of the launch: what was left out is logged (`Copied`).
pub(super) fn copy_into(root: &Path, worktree: &Path, selection: Option<&Selection>) -> Copied {
    let found = find(root, selection);
    let mut done = Copied {
        links: found.links,
        failed: found.failed,
        ..Copied::default()
    };
    if !found.files.is_empty() {
        match ignored_among(worktree, &found.files) {
            Ok(ignored) => {
                let wanted: Vec<&String> = found
                    .files
                    .iter()
                    .filter(|named| ignored.contains(*named))
                    .collect();
                // Several at once, each file its own: one after another, they were most of a worktree's making.
                let copied = in_parallel(&wanted, |named| {
                    let (from, to) = (root.join(local(named)), worktree.join(local(named)));
                    if std::fs::symlink_metadata(&to).is_ok() {
                        return None;
                    }
                    let made = to.parent().map_or(Ok(()), std::fs::create_dir_all);
                    let copied = made.and_then(|()| std::fs::copy(&from, &to));
                    Some(copied.map_err(|err| format!("{named} ({err})")))
                });
                for one in copied.into_iter().flatten() {
                    match one {
                        Ok(_) => done.files += 1,
                        Err(why) => done.failed.push(why),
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
