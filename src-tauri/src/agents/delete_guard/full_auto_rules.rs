//! The rules Full auto adds to a command's reading (`pre_tool_use_full_auto`), each by what is known to be harmless,
//! never by a list of what is bad:
//!
//! - a recursive delete it lets through runs alone: every other statement of the command only moves about or prints
//!   (`cd`, `echo`, `ls`) or deletes, with no redirection, no substitution, nothing fed to it. Anything else could write
//!   or make a link between the check and the delete;
//! - a `git` it lets run is one of git's own commands, with no `-c`, and a push is the plain form (`git push`,
//!   `git push <remote>`, `git push <remote> <branch>`, with `-u`); `git config` that changes aliases, remotes, push or
//!   url rules, `send-pack`, a command that may be an alias, and a `gh api` that writes are refused.

use super::Shell;
use super::shell::{CLOSE, ENTER, LEAVE, OPEN, command_at, command_name, statements};

/// What a statement beside a delete may be: moving about, printing, listing, deleting.
const ALONE: [&str; 23] = [
    "rm",
    "rmdir",
    "rd",
    "del",
    "erase",
    "remove-item",
    "ri",
    "cd",
    "chdir",
    "set-location",
    "sl",
    "pushd",
    "popd",
    "echo",
    "write-output",
    "write-host",
    "pwd",
    "true",
    ":",
    "ls",
    "dir",
    "test",
    "[",
];

/// Git's own commands that neither push nor change how a push goes (an unknown word may be an alias).
const GIT_OWN: [&str; 58] = [
    "add",
    "am",
    "annotate",
    "apply",
    "archive",
    "bisect",
    "blame",
    "branch",
    "bundle",
    "cat-file",
    "check-ignore",
    "checkout",
    "cherry",
    "cherry-pick",
    "clean",
    "clone",
    "commit",
    "count-objects",
    "describe",
    "diff",
    "diff-tree",
    "difftool",
    "fetch",
    "for-each-ref",
    "format-patch",
    "fsck",
    "gc",
    "grep",
    "hash-object",
    "help",
    "init",
    "log",
    "ls-files",
    "ls-remote",
    "ls-tree",
    "merge",
    "merge-base",
    "mv",
    "name-rev",
    "notes",
    "pull",
    "range-diff",
    "rebase",
    "reflog",
    "remote",
    "reset",
    "restore",
    "rev-list",
    "rev-parse",
    "revert",
    "rm",
    "shortlog",
    "show",
    "show-ref",
    "sparse-checkout",
    "stash",
    "status",
    "switch",
];

/// What a git config key may not be changed to under Full auto: it would change what a later push does.
const PUSH_KEYS: [&str; 5] = ["alias.", "remote.", "push.", "url.", "branch."];

/// The readings of a call's command, as `decide_inner` makes them.
fn readings(json: &serde_json::Value, windows: bool) -> Vec<(Shell, String)> {
    let shells: &[Shell] = match json["tool_name"].as_str() {
        Some("Bash") => &[Shell::Bash],
        Some("PowerShell") => &[Shell::PowerShell],
        _ if windows => &[Shell::Bash, Shell::PowerShell],
        _ => &[Shell::Bash],
    };
    shells
        .iter()
        .flat_map(|shell| {
            super::COMMAND_FIELDS.iter().filter_map(move |field| {
                Some((
                    *shell,
                    super::command_of(&json["tool_input"], field, *shell)?,
                ))
            })
        })
        .collect()
}

/// The words of each statement that runs something, from where its command starts; `None` where a statement does more
/// than run a command with its words (a redirection, input fed to it, a substitution).
fn commands(shell: Shell, command: &str) -> Option<Vec<Vec<String>>> {
    let mut out = Vec::new();
    for statement in statements(shell, command) {
        let words = &statement.words;
        if words.is_empty() || [ENTER, LEAVE, OPEN, CLOSE].contains(&words[0].as_str()) {
            continue;
        }
        if !statement.files.is_empty() || statement.text_in {
            return None;
        }
        if words.iter().any(|word| {
            word.contains("$(") || word.contains('`') || word.contains("<(") || word.contains(">(")
        }) {
            return None;
        }
        let Some(at) = command_at(shell, words) else {
            continue;
        };
        out.push(words[at..].to_vec());
    }
    Some(out)
}

/// Why a command that deletes outside its folder may not go on: it does more than delete.
pub(super) fn not_alone(json: &serde_json::Value, windows: bool) -> Option<String> {
    for (shell, command) in readings(json, windows) {
        let Some(commands) = commands(shell, &command) else {
            return Some(NOT_ALONE.to_string());
        };
        for words in commands {
            let name = command_name(&words[0]);
            if !ALONE.contains(&name.as_str()) {
                return Some(format!(
                    "{NOT_ALONE} Here it also runs `{}`.",
                    super::clip(&name)
                ));
            }
        }
    }
    None
}

const NOT_ALONE: &str = "In dummyPlane, this command was stopped: under Full auto, a delete outside your folder runs alone, so that nothing else in the command can write or make a link between dummyPlane's check and the delete. Do not retry it as it is: run the delete as a command of its own (rm, Remove-Item or rd, with cd or echo at most), and the rest apart.";

/// Why a command's `git` or `gh` may not go on under Full auto.
pub(super) fn pushes(json: &serde_json::Value, windows: bool) -> Option<String> {
    for (shell, command) in readings(json, windows) {
        let Some(commands) = commands(shell, &command) else {
            // What is fed or substituted is not read: only refused where it may run git or gh.
            let lower = command.to_ascii_lowercase();
            if lower.contains("git") || lower.contains("gh ") {
                return Some(PUSH_UNREAD.to_string());
            }
            continue;
        };
        for words in commands {
            let name = command_name(&words[0]);
            let why = match name.as_str() {
                "git" => git(&words[1..]),
                "gh" => gh(&words[1..]),
                // A shell, an interpreter or a runner given git or gh to run.
                _ if words.iter().skip(1).any(|word| {
                    let lower = word.to_ascii_lowercase();
                    lower.contains("git ")
                        || lower.contains("gh api")
                        || lower.contains("send-pack")
                }) =>
                {
                    Some(PUSH_UNREAD.to_string())
                }
                _ => None,
            };
            if why.is_some() {
                return why;
            }
        }
    }
    None
}

const PUSH_UNREAD: &str = "In dummyPlane, this command was stopped: under Full auto, git and gh run only as commands of their own, where dummyPlane reads them. Do not retry it as it is: run git or gh directly.";

fn refused(what: &str) -> Option<String> {
    Some(format!(
        "In dummyPlane, this command was stopped: under Full auto, {what}. Do not retry it or go round it: a push that replaces or deletes what is on the remote is the user's to make; say what you wanted to push."
    ))
}

fn git(args: &[String]) -> Option<String> {
    let mut at = 0;
    // Git's options before its command.
    while let Some(word) = args.get(at) {
        let lower = word.to_ascii_lowercase();
        if lower == "-c"
            || lower.starts_with("-c") && lower.len() > 2
            || lower.starts_with("--config-env")
        {
            return refused("git runs with no setting given on its command line (`-c`)");
        }
        if !word.starts_with('-') {
            break;
        }
        // Those that take a value after them.
        if [
            "-C",
            "--git-dir",
            "--work-tree",
            "--namespace",
            "--exec-path",
        ]
        .contains(&word.as_str())
        {
            at += 1;
        }
        at += 1;
    }
    let sub = args.get(at)?;
    let rest = &args[at + 1..];
    let sub = sub.to_ascii_lowercase();
    if GIT_OWN.contains(&sub.as_str()) {
        return None;
    }
    match sub.as_str() {
        "push" => push(rest),
        "config" => {
            let changes = rest.iter().any(|word| {
                let lower = word.to_ascii_lowercase();
                PUSH_KEYS.iter().any(|key| lower.starts_with(key))
            });
            let reads = rest.iter().any(|word| {
                [
                    "--get",
                    "--get-all",
                    "--list",
                    "-l",
                    "--get-regexp",
                    "get",
                    "list",
                ]
                .contains(&word.as_str())
            });
            (changes && !reads)
                .then(|| refused("git's aliases, remotes, push and url rules are not changed"))
                .flatten()
        }
        "tag" => rest
            .iter()
            .any(|word| word == "-d" || word == "--delete")
            .then(|| refused("tags are not deleted"))
            .flatten(),
        "worktree" | "submodule" | "version" => None,
        _ => refused(&format!(
            "`git {}` is not one of git's own commands dummyPlane knows, and may be an alias",
            super::clip(&sub)
        )),
    }
}

/// A push in its plain form: `git push`, `git push <remote>`, `git push <remote> <branch>`, with `-u` or
/// `--set-upstream`. A branch name, not a refspec: no `:`, no `+`, no `^`.
fn push(args: &[String]) -> Option<String> {
    let mut names = 0;
    for word in args {
        if word == "-u" || word == "--set-upstream" {
            continue;
        }
        if word.starts_with('-') {
            return refused(&format!(
                "a push runs in its plain form only (`{}` is not)",
                super::clip(word)
            ));
        }
        if word.contains([':', '+', '^', '*']) {
            return refused("a push names a branch, not a refspec");
        }
        names += 1;
    }
    if names > 2 {
        return refused("a push names one remote and one branch at most");
    }
    None
}

fn gh(args: &[String]) -> Option<String> {
    if args.first().map(String::as_str) != Some("api") {
        return None;
    }
    let mut writes = false;
    let mut words = args.iter().skip(1).peekable();
    while let Some(word) = words.next() {
        let lower = word.to_ascii_lowercase();
        let method = if lower == "-x" || lower == "--method" {
            words.next().map(|method| method.to_ascii_uppercase())
        } else {
            lower
                .strip_prefix("--method=")
                .or_else(|| lower.strip_prefix("-x"))
                .filter(|rest| !rest.is_empty())
                .map(str::to_ascii_uppercase)
        };
        if method.is_some_and(|method| method != "GET") {
            writes = true;
        }
        if ["-f", "-F", "--field", "--raw-field", "--input"].contains(&word.as_str())
            || ["--field=", "--raw-field=", "--input="]
                .iter()
                .any(|prefix| lower.starts_with(prefix))
        {
            writes = true;
        }
    }
    writes.then(|| refused("`gh api` only reads")).flatten()
}
