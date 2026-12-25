//! The worktree an agent works in, told from its tool calls as the hooks name them. Its status line cannot say it:
//! worktrees stand in `<project>.worktrees`, outside the folder the agent was started in, and there Claude Code puts its
//! shell back in that folder after every command (`cd <worktree> && …`, each time).
//!
//! A call speaks for a worktree when it writes a file in it, or runs a command in it; what it only names (a file read,
//! a path in an argument) says nothing. One that works there (a commit, a build, an edit) weighs more than one that
//! reads (`git log`, `cat`): the place shown moves after two calls in a row for another worktree, work among them, or
//! three that only read, and one fewer before the agent has worked anywhere. A call that also works where the agent
//! already is keeps it there.
//!
//! The text of a call is read as it comes (`call_of`); the folders it names are looked up on the disk apart from the
//! hook's answer (`Call::find`), which no slow disk may hold up.

use std::collections::{HashMap, VecDeque};
use std::io::Read;

use serde_json::Value;

use super::delete_guard::shell::{Step, steps};

/// The calls in a row that move the place: with work among them, and only reading. One fewer before the first work.
const CALLS_AT_WORK: u8 = 2;
const CALLS_READING: u8 = 3;
/// A shell's call is heard before it runs and after: the ids kept, for it to count once.
const HEARD: usize = 64;
/// The project's notes are written in the main checkout by agents at work anywhere else.
const NOTES: &str = "/.dummyplane/";

/// A folder a call speaks for, and whether it works there or only reads.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Sign {
    folder: String,
    works: bool,
}

/// What one call says of the place its agent works in, as read from its text.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Call {
    id: Option<String>,
    /// Its conversation: another one starts over.
    session: Option<String>,
    /// The folder the agent was started in.
    home: String,
    /// The folder its shell stands in.
    cwd: Option<String>,
    /// It left the worktree it had entered (Claude's ExitWorktree).
    leaves: bool,
    signs: Vec<Sign>,
}

/// A checkout: its top folder, and the git folder every worktree of its repository shares.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Checkout {
    root: String,
    common: String,
}

/// A call whose folders were looked up: the checkouts it speaks for, those of the agent's project only.
#[derive(Debug)]
pub struct Found {
    id: Option<String>,
    session: Option<String>,
    home: Option<String>,
    stands: Option<String>,
    leaves: bool,
    /// The checkouts, and whether the call works in each.
    votes: Vec<(String, bool)>,
}

/// What `json`, a hook heard before or after a tool call, says of the agent's place. `home` is the folder the agent was
/// started in, `chat` a chat of the engine: one conversation for as long as it lives, whatever Claude names it. None for
/// a call of one of its built-in sub-agents, which may work elsewhere.
pub fn call_of(json: &Value, home: Option<&str>, chat: bool) -> Option<Call> {
    call_in(json, home, chat, cfg!(windows))
}

fn call_in(json: &Value, home: Option<&str>, chat: bool, windows: bool) -> Option<Call> {
    if !json["agent_id"].is_null() {
        return None;
    }
    let text = |key: &str| {
        json[key]
            .as_str()
            .filter(|text| !text.is_empty())
            .map(str::to_string)
    };
    let cwd = json["cwd"]
        .as_str()
        .and_then(|cwd| place(None, cwd, windows));
    let home = home
        .and_then(|home| place(None, home, windows))
        .or_else(|| cwd.clone())?;
    let tool = json["tool_name"].as_str().unwrap_or_default();
    let input = &json["tool_input"];
    let signs = match tool {
        "Edit" | "MultiEdit" | "Write" | "NotebookEdit" => ["file_path", "notebook_path"]
            .iter()
            .find_map(|field| input[field].as_str())
            .and_then(|file| place(None, file, windows))
            .and_then(written)
            .into_iter()
            .collect(),
        "Bash" | "PowerShell" => input["command"].as_str().map_or_else(Vec::new, |command| {
            signs_of(
                tool == "PowerShell",
                command,
                cwd.as_deref().unwrap_or(&home),
                windows,
            )
        }),
        _ => Vec::new(),
    };
    Some(Call {
        id: text("tool_use_id"),
        session: if chat { None } else { text("session_id") },
        home,
        cwd,
        leaves: tool == "ExitWorktree",
        signs,
    })
}

/// A file written: its folder. None for a note of the project.
fn written(file: String) -> Option<Sign> {
    let folder = parent(&file)?;
    // The worktrees are in the same folder as the notes, unless the person chose another (`worktrees::home`).
    let note = file
        .rsplit_once(NOTES)
        .is_some_and(|(_, rest)| !rest.starts_with("worktrees/") || rest.contains("/.scratch/"));
    (!note).then(|| Sign {
        folder: folder.to_string(),
        works: true,
    })
}

/// The folders a command runs in, and what it does there. `cwd` is where the shell stands before it.
fn signs_of(powershell: bool, command: &str, cwd: &str, windows: bool) -> Vec<Sign> {
    let mut signs: Vec<Sign> = Vec::new();
    let mut sign = |folder: Option<String>, works: bool| {
        if let Some(folder) = folder {
            let sign = Sign { folder, works };
            if !signs.contains(&sign) {
                signs.push(sign);
            }
        }
    };
    let start = (Some(cwd.to_string()), false);
    // Where the next command runs, and whether the command itself said so (`cd`).
    let (mut dir, mut named) = start.clone();
    let mut outer = Vec::new();
    for step in steps(powershell, command) {
        let (name, args, files) = match step {
            Step::Enter => {
                outer.push((dir.clone(), named));
                continue;
            }
            Step::Leave => {
                (dir, named) = outer.pop().unwrap_or_else(|| start.clone());
                continue;
            }
            Step::Run { name, args, files } => (name, args, files),
        };
        for file in &files {
            // `2>&1` names no file.
            if file.bytes().all(|byte| byte.is_ascii_digit()) {
                continue;
            }
            let base = dir.as_deref().filter(|_| named);
            if let Some(found) = place(base, file, windows).and_then(written) {
                sign(Some(found.folder), true);
            }
        }
        match name.as_str() {
            "" => {}
            "cd" | "chdir" | "pushd" | "sl" | "set-location" | "push-location" => {
                let target = args.iter().find(|arg| !arg.starts_with('-'));
                dir = target.and_then(|target| place(dir.as_deref(), target, windows));
                named = true;
                sign(dir.clone(), false);
            }
            "popd" | "pop-location" => (dir, named) = start.clone(),
            "git" => {
                let (at, rest) = git_at(&args, dir.as_deref(), windows);
                sign(at, !git_reads(rest));
            }
            // It names no folder: only what belongs to a project says that the shell's is one it works in.
            _ if !named => {
                let own = runs_a_script(&name)
                    && script(&args)
                        .is_some_and(|file| file.contains(['/', '\\']) && !rooted(file, windows));
                if own || is_build(&name) {
                    sign(dir.clone(), true);
                }
            }
            _ => {
                // A script that stands elsewhere is run from here, which is no work here yet.
                let elsewhere = runs_a_script(&name)
                    && script(&args).is_some_and(|file| {
                        rooted(file, windows)
                            && place(None, file, windows)
                                .zip(dir.as_deref())
                                .is_none_or(|(file, dir)| !within(&file, dir, windows))
                    });
                sign(dir.clone(), !elsewhere && !reads(&name, &args));
            }
        }
    }
    signs
}

/// The folder a git command works in (`-C`), and its words from the subcommand on.
fn git_at<'a>(
    args: &'a [String],
    dir: Option<&str>,
    windows: bool,
) -> (Option<String>, &'a [String]) {
    let mut at = dir.map(str::to_string);
    let mut next = 0;
    while let Some(arg) = args.get(next).filter(|arg| arg.starts_with('-')) {
        let value = args.get(next + 1);
        next += match arg.as_str() {
            "-C" => {
                at = value.and_then(|folder| place(at.as_deref(), folder, windows));
                2
            }
            "-c" | "--git-dir" | "--work-tree" | "--namespace" => 2,
            _ => 1,
        };
    }
    (at, &args[next.min(args.len())..])
}

/// Whether a git command leaves the files, the index and the branches of its checkout as they are.
fn git_reads(words: &[String]) -> bool {
    let Some(name) = words.first() else {
        return true;
    };
    match name.as_str() {
        "stash" => words
            .get(1)
            .is_some_and(|word| word == "list" || word == "show"),
        name => matches!(
            name,
            "status"
                | "log"
                | "diff"
                | "show"
                | "grep"
                | "blame"
                | "branch"
                | "tag"
                | "fetch"
                | "remote"
                | "config"
                | "worktree"
                | "reflog"
                | "shortlog"
                | "describe"
                | "cherry"
                | "rev-parse"
                | "rev-list"
                | "ls-files"
                | "ls-tree"
                | "cat-file"
                | "merge-base"
                | "merge-tree"
                | "diff-tree"
                | "name-rev"
                | "show-ref"
                | "for-each-ref"
                | "check-ignore"
                | "count-objects"
        ),
    }
}

/// Runs the script its first word names.
fn runs_a_script(name: &str) -> bool {
    matches!(
        name,
        "python"
            | "python3"
            | "py"
            | "node"
            | "bash"
            | "sh"
            | "pwsh"
            | "powershell"
            | "source"
            | "."
    )
}

fn script(args: &[String]) -> Option<&str> {
    args.iter()
        .find(|arg| !arg.starts_with('-'))
        .map(String::as_str)
}

/// The tools that run on the project their folder holds.
fn is_build(name: &str) -> bool {
    matches!(
        name,
        "cargo"
            | "pnpm"
            | "npm"
            | "npx"
            | "bun"
            | "bunx"
            | "yarn"
            | "tsc"
            | "vite"
            | "vitest"
            | "make"
            | "pytest"
    )
}

/// Whether a command only reads, waits or shows, or moves files about whose place its words alone do not tell.
fn reads(name: &str, args: &[String]) -> bool {
    if name == "sed" {
        return !args
            .iter()
            .any(|arg| arg.starts_with("-i") || arg == "--in-place");
    }
    // PowerShell's own, by their verb, and what starts with a variable or an expression.
    if let Some((verb, _)) = name.split_once('-')
        && matches!(
            verb,
            "get"
                | "select"
                | "where"
                | "foreach"
                | "format"
                | "test"
                | "write"
                | "measure"
                | "sort"
                | "group"
                | "start"
                | "stop"
                | "compare"
                | "convertfrom"
                | "convertto"
                | "resolve"
                | "join"
        )
    {
        return true;
    }
    name.starts_with(['$', '(', '[', '{', '}', '@', '%', '?'])
        || matches!(
            name,
            "cat"
                | "head"
                | "tail"
                | "grep"
                | "egrep"
                | "rg"
                | "ls"
                | "dir"
                | "find"
                | "fd"
                | "wc"
                | "stat"
                | "file"
                | "diff"
                | "cmp"
                | "echo"
                | "printf"
                | "sort"
                | "uniq"
                | "cut"
                | "awk"
                | "tr"
                | "nl"
                | "tac"
                | "column"
                | "less"
                | "more"
                | "seq"
                | "jq"
                | "xargs"
                | "tee"
                | "basename"
                | "dirname"
                | "realpath"
                | "md5sum"
                | "sha256sum"
                | "date"
                | "du"
                | "df"
                | "pwd"
                | "which"
                | "type"
                | "test"
                | "sleep"
                | "true"
                | "false"
                | ":"
                | "wait"
                | "kill"
                | "ps"
                | "tasklist"
                | "netstat"
                | "export"
                | "set"
                | "local"
                | "unset"
                | "read"
                | "return"
                | "exit"
                | "break"
                | "continue"
                | "for"
                | "foreach"
                | "in"
                | "done"
                | "fi"
                | "if"
                | "case"
                | "esac"
                | "mkdir"
                | "rmdir"
                | "cp"
                | "mv"
                | "rm"
                | "ln"
                | "touch"
                | "start"
        )
}

/// Whether `path` starts from a root, and so says the same wherever it is written.
fn rooted(path: &str, windows: bool) -> bool {
    path.starts_with('/') || (windows && path.as_bytes().get(1) == Some(&b':'))
}

/// `path` written one way, `/` between its folders and `.` and `..` worked out, from `base` where it is relative. None
/// where the shell fills some of it in, or where nothing says what it is relative to.
fn place(base: Option<&str>, path: &str, windows: bool) -> Option<String> {
    let path = if windows {
        path.replace('\\', "/")
    } else {
        path.to_string()
    };
    if path.is_empty() || path.contains(['$', '`', '*', '?']) || path.starts_with(['~', '(', '@']) {
        return None;
    }
    let bytes = path.as_bytes();
    let letter = |at: usize| bytes.get(at).is_some_and(u8::is_ascii_alphabetic);
    let ends = |at: usize| bytes.get(at).is_none_or(|byte| *byte == b'/');
    let full = if windows && letter(0) && bytes.get(1) == Some(&b':') {
        // `D:temp` is relative to a folder nothing names.
        if !ends(2) {
            return None;
        }
        path
    } else if windows && bytes[0] == b'/' && letter(1) && ends(2) {
        // Git Bash's `/d/x` is `D:/x`.
        format!("{}:{}", bytes[1] as char, &path[2..])
    } else if windows && bytes[0] == b'/' {
        return None;
    } else if bytes[0] == b'/' {
        path
    } else {
        format!("{}/{path}", base?)
    };
    let mut parts: Vec<&str> = Vec::new();
    for part in full.split('/') {
        match part {
            "" | "." => {}
            ".." => {
                if parts.len() > usize::from(windows) {
                    parts.pop();
                }
            }
            part => parts.push(part),
        }
    }
    let path = parts.join("/");
    Some(if windows {
        path[..1].to_ascii_uppercase() + &path[1..]
    } else {
        format!("/{path}")
    })
}

fn parent(path: &str) -> Option<&str> {
    path.rfind('/').map(|at| &path[..at])
}

/// Whether `path` is `folder` or stands in it.
fn within(path: &str, folder: &str, windows: bool) -> bool {
    let (path, folder) = if windows {
        (path.to_lowercase(), folder.to_lowercase())
    } else {
        (path.to_string(), folder.to_string())
    };
    path.strip_prefix(&folder)
        .is_some_and(|rest| rest.is_empty() || rest.starts_with('/'))
}

/// Whether two paths name one folder: an agent writes `d:/Code` for `D:/code`, which Windows takes as one.
fn same(one: &str, other: &str) -> bool {
    within(one, other, cfg!(windows)) && one.len() == other.len()
}

/// The checkout `folder` is in, whether the folder is there or not: the nearest one above it that holds a `.git`, a
/// folder of its own or the small file of a linked worktree or a submodule. No git runs for it.
fn checkout_of(folder: &str) -> Option<Checkout> {
    let windows = cfg!(windows);
    let mut at = folder;
    loop {
        let git = format!("{at}/.git");
        match std::fs::metadata(&git) {
            Ok(found) if found.is_dir() => {
                return Some(Checkout {
                    root: at.to_string(),
                    common: git,
                });
            }
            Ok(_) => {
                let mut link = String::new();
                std::fs::File::open(&git)
                    .ok()?
                    .take(1024)
                    .read_to_string(&mut link)
                    .ok()?;
                let target = link.lines().next()?.strip_prefix("gitdir:")?.trim();
                let own = place(Some(at), target, windows)?;
                // `<git folder>/worktrees/<name>` is a linked worktree's; a submodule's is its own.
                let common = parent(&own)
                    .and_then(|worktrees| worktrees.strip_suffix("/worktrees"))
                    .map(str::to_string);
                return Some(Checkout {
                    root: at.to_string(),
                    common: common.unwrap_or(own),
                });
            }
            Err(_) => at = parent(at)?,
        }
    }
}

impl Call {
    /// Its conversation; none for a chat's.
    pub fn session(&self) -> Option<&str> {
        self.session.as_deref()
    }

    /// Its folders' checkouts, read from the disk.
    pub fn find(self) -> Found {
        self.find_with(checkout_of)
    }

    fn find_with(self, checkout_of: impl Fn(&str) -> Option<Checkout>) -> Found {
        let windows = cfg!(windows);
        let own = checkout_of(&self.home);
        // The folder of the whole project: its main checkout's, whichever of its worktrees the agent started in.
        let project = own
            .as_ref()
            .map(|own| own.common.strip_suffix("/.git").unwrap_or(&own.root))
            .unwrap_or(&self.home);
        // Another repository is none of its places (a throwaway one, a clone it reads), but for one inside the project.
        let root_of = |folder: &str| {
            let found = checkout_of(folder)?;
            let ours = own
                .as_ref()
                .is_some_and(|own| same(&own.common, &found.common))
                || within(&found.common, project, windows);
            ours.then_some(found.root)
        };
        let mut votes: Vec<(String, bool)> = Vec::new();
        for sign in &self.signs {
            let Some(root) = root_of(&sign.folder) else {
                continue;
            };
            votes.push((root, sign.works));
        }
        Found {
            stands: self.cwd.as_deref().and_then(root_of),
            home: own.as_ref().map(|own| own.root.clone()),
            id: self.id,
            session: self.session,
            leaves: self.leaves,
            votes,
        }
    }
}

impl Found {
    /// The checkout it speaks for, and whether it works there. One it shares with `at`, where the agent is, speaks for
    /// `at`; several it only reads in speak for none.
    fn vote(&self, at: Option<&str>) -> Option<(&str, bool)> {
        [true, false].into_iter().find_map(|works| {
            let roots: Vec<&str> = self
                .votes
                .iter()
                .filter(|(_, working)| *working == works)
                .map(|(root, _)| root.as_str())
                .collect();
            let last = *roots.last()?;
            let shared = roots
                .iter()
                .find(|root| at.is_some_and(|at| same(root, at)));
            let one = roots.iter().all(|root| same(root, last));
            match shared {
                Some(root) => Some((*root, works)),
                None => (works || one).then_some((last, works)),
            }
        })
    }
}

/// Another worktree than the one shown, and the calls in a row that spoke for it.
struct Rival {
    root: String,
    calls: u8,
    works: bool,
}

/// Where one agent works, as its calls have said so far.
#[derive(Default)]
struct Agent {
    session: Option<String>,
    /// The checkout it works in, its own folder's at first.
    at: Option<String>,
    /// It has worked somewhere: one more call is asked of another worktree.
    settled: bool,
    /// Its place was told since it started.
    told: bool,
    /// The checkout its shell stood in at the last call.
    stood: Option<String>,
    rival: Option<Rival>,
    heard: VecDeque<String>,
}

impl Agent {
    /// The place it moved to, or its first one told. None while nothing changes.
    fn hear(&mut self, call: Found) -> Option<String> {
        let before = self.at.clone();
        // The shell itself moved and stayed (a worktree it entered, a `cd` inside its project). Not back to its own
        // folder: Claude Code puts it back there by itself.
        let is = |known: &Option<String>, root: &str| {
            known.as_deref().is_some_and(|known| same(known, root))
        };
        if let Some(stands) = call.stands.as_deref()
            && !is(&self.stood, stands)
        {
            if !is(&call.home, stands) {
                self.move_to(call.stands.clone());
            }
            self.stood.clone_from(&call.stands);
        }
        let again = call.id.as_ref().is_some_and(|id| self.heard.contains(id));
        if !again {
            if let Some(id) = &call.id {
                self.heard.push_back(id.clone());
                if self.heard.len() > HEARD {
                    self.heard.pop_front();
                }
            }
            if call.leaves {
                self.move_to(call.home.clone());
            } else if let Some((root, works)) = call.vote(self.at.as_deref()) {
                self.count(root, works);
            }
        }
        let moved = self.at != before;
        let first = self.settled && !self.told;
        if !moved && !first {
            return None;
        }
        self.told = true;
        self.at.clone()
    }

    fn move_to(&mut self, root: Option<String>) {
        self.at = root;
        self.settled = true;
        self.rival = None;
    }

    fn count(&mut self, root: &str, works: bool) {
        if self.at.as_deref().is_some_and(|at| same(at, root)) {
            self.rival = None;
            self.settled |= works;
            return;
        }
        let before = self.rival.take().filter(|rival| same(&rival.root, root));
        let rival = Rival {
            root: root.to_string(),
            calls: before.as_ref().map_or(1, |rival| rival.calls + 1),
            works: works || before.is_some_and(|rival| rival.works),
        };
        let enough = if rival.works {
            CALLS_AT_WORK
        } else {
            CALLS_READING
        } - u8::from(!self.settled);
        if rival.calls >= enough {
            self.move_to(Some(rival.root));
        } else {
            self.rival = Some(rival);
        }
    }
}

/// Where each agent works, by its node.
#[derive(Default)]
pub struct Workplaces(HashMap<String, Agent>);

impl Workplaces {
    /// What `call` of `node`'s agent changes: the top folder of the checkout it works in now.
    pub fn hear(&mut self, node: &str, call: Found) -> Option<String> {
        let known = self
            .0
            .get(node)
            .is_some_and(|agent| agent.session == call.session);
        if !known {
            let agent = Agent {
                session: call.session.clone(),
                at: call.home.clone(),
                stood: call.home.clone(),
                ..Agent::default()
            };
            self.0.insert(node.to_string(), agent);
        }
        self.0.get_mut(node)?.hear(call)
    }

    /// Its process ended: the next one starts over.
    pub fn forget(&mut self, node: &str) {
        self.0.remove(node);
    }
}

#[cfg(test)]
#[path = "workplace_tests.rs"]
mod tests;
