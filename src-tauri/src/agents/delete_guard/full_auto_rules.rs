//! The rules Full auto adds to a command's reading (`pre_tool_use_full_auto`), each by what is known to be harmless,
//! never by a list of what is bad:
//!
//! - a recursive delete it lets through runs alone: every other statement of the command only moves about or prints
//!   (`cd`, `echo`, `ls`) or deletes, with no redirection, no substitution, nothing fed to it. Anything else could write
//!   or make a link between the check and the delete;
//! - it deletes with a tool that never goes through a link: Git Bash's `rm`, cmd's `rd` (`cmd /c rd /s /q`), git's own
//!   (`git clean`, `git rm`, `git worktree remove`). A link made after the check then deletes nothing but itself.
//!   PowerShell's `Remove-Item` (and its `rm`, `rd`, `del`), cmd's `del` and the other deleters are refused, with the
//!   form to use;
//! - a `git` it lets run is one of git's own commands, with no `-c` and no git variable set (`GIT_...`), none of the
//!   forms that run another command (`rebase -x`, `submodule foreach`, `bisect run`, `difftool -x`, `--upload-pack`,
//!   a template), and a push is the plain form (`git push`, `git push <remote>`, `git push <remote> <branch>`, with
//!   `-u`) in a repository whose own config makes it no force push and no mirror (read before it passes);
//!   `git config` that changes aliases, remotes, push or url rules, includes, hooks or the programs git runs,
//!   `send-pack`, and a command that may be an alias are refused;
//! - a `gh` it lets run reads, or posts: issues, comments, reviews, pull requests created or edited. Anything else is
//!   refused.

use super::Shell;
use super::shell::{CLOSE, ENTER, LEAVE, OPEN, command_at, command_name, statements};

/// What a statement beside a delete may be: moving about, printing, listing.
const BESIDE: [&str; 16] = [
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

/// What a git config key may not be changed to under Full auto: it would change what a later push does, or what git runs.
const PUSH_KEYS: [&str; 15] = [
    "alias.",
    "remote.",
    "push.",
    "url.",
    "branch.",
    "include.",
    "includeif.",
    "core.hookspath",
    "core.sshcommand",
    "core.gitproxy",
    "core.fsmonitor",
    "core.editor",
    "sequence.editor",
    "diff.external",
    "credential.helper",
];

/// The `gh` commands that read or post, by command and subcommand: nothing else runs under Full auto.
const GH_ALLOWED: [(&str, &[&str]); 9] = [
    (
        "issue",
        &["create", "comment", "edit", "view", "list", "status"],
    ),
    (
        "pr",
        &[
            "create", "edit", "comment", "review", "view", "list", "status", "diff", "checks",
        ],
    ),
    ("run", &["view", "list", "watch"]),
    ("repo", &["view"]),
    ("release", &["view", "list"]),
    ("workflow", &["view", "list"]),
    ("label", &["list"]),
    ("auth", &["status"]),
    ("search", &["issues", "prs", "repos", "code", "commits"]),
];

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

/// Why a command that deletes outside its folder may not go on: it does more than delete, or deletes with a tool
/// that may go through a link.
pub(super) fn not_alone(json: &serde_json::Value, windows: bool) -> Option<String> {
    for (shell, command) in readings(json, windows) {
        if let Some(why) = alone(shell, &command, 0) {
            return Some(why);
        }
    }
    None
}

/// `not_alone` for one reading (`depth`: how deep inside `cmd /c` it is).
fn alone(shell: Shell, command: &str, depth: u8) -> Option<String> {
    let Some(commands) = commands(shell, command) else {
        return Some(NOT_ALONE.to_string());
    };
    for words in commands {
        let name = command_name(&words[0]);
        if BESIDE.contains(&name.as_str()) {
            continue;
        }
        let deletes = match (shell, name.as_str()) {
            (Shell::Bash, "rm" | "rmdir") | (Shell::Cmd, "rd" | "rmdir") => true,
            (Shell::Bash | Shell::PowerShell, "cmd") if depth == 0 => {
                match super::forms::cmd_c_script(&words[1..]) {
                    Some(script) => match alone(Shell::Cmd, &script, depth + 1) {
                        None => true,
                        why => return why,
                    },
                    None => false,
                }
            }
            (_, "git") => super::git::git_call(&words[1..]).is_some_and(|call| {
                let sub = call.sub.to_ascii_lowercase();
                sub == "clean"
                    || sub == "rm"
                    || (sub == "worktree" && call.args.first().is_some_and(|word| word == "remove"))
            }),
            _ => false,
        };
        if deletes {
            continue;
        }
        let follows = matches!(
            name.as_str(),
            "remove-item" | "ri" | "rm" | "rmdir" | "rd" | "del" | "erase" | "rimraf"
        );
        return Some(if follows {
            format!("{FOLLOWS} Here it deletes with `{}`.", super::clip(&name))
        } else {
            format!("{NOT_ALONE} Here it also runs `{}`.", super::clip(&name))
        });
    }
    None
}

const NOT_ALONE: &str = "In dummyPlane, this command was stopped: under Full auto, a delete outside your folder runs alone, so that nothing else in the command can write or make a link between dummyPlane's check and the delete. Instead: run the delete as a command of its own (`rm -rf <path>` in Bash, `cmd /c rd /s /q <path>` in PowerShell, with cd or echo at most), and the rest apart.";

const FOLLOWS: &str = "In dummyPlane, this command was stopped: under Full auto, a delete outside your folder runs only with a tool that never goes through a link, so that a link made after dummyPlane's check deletes nothing but itself. PowerShell's Remove-Item (and its rm, rd, del), cmd's del and other deleters are not such tools. Instead: delete it with `rm -rf <path>` in Bash, or `cmd /c rd /s /q <path>` in PowerShell, as a command of its own.";

/// Whether `text` names one of git's variables (`GIT_DIR`, `GIT_CONFIG_COUNT`, `$env:GIT_SSH_COMMAND`): set or read.
fn names_git_variable(text: &str) -> bool {
    let lower = text.to_ascii_lowercase();
    let bytes = lower.as_bytes();
    let word = |byte: u8| byte.is_ascii_alphanumeric() || byte == b'_';
    lower.match_indices("git_").any(|(at, _)| {
        (at == 0 || !word(bytes[at - 1])) && bytes.get(at + 4).is_some_and(|next| word(*next))
    })
}

/// Whether `text` holds `name` where a word starts (`"git "` in `cd x && git push`, not in `digit `).
fn mentions(text: &str, name: &str) -> bool {
    let bytes = text.as_bytes();
    text.match_indices(name).any(|(at, _)| {
        at == 0
            || !(bytes[at - 1].is_ascii_alphanumeric()
                || bytes[at - 1] == b'_'
                || bytes[at - 1] == b'-')
    })
}

/// Why a command's `git` or `gh` may not go on under Full auto.
pub(super) fn pushes(json: &serde_json::Value, windows: bool) -> Option<String> {
    for (shell, command) in readings(json, windows) {
        if names_git_variable(&command) {
            return refused(
                "git's own variables (`GIT_...`) are not set: they change what git does and where it pushes",
            );
        }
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
                    mentions(&lower, "git ")
                        || mentions(&lower, "gh ")
                        || lower.contains("send-pack")
                        || ["git", "gh"].contains(&command_name(word).as_str())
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

const PUSH_UNREAD: &str = "In dummyPlane, this command was stopped: under Full auto, git and gh run only as commands of their own, where dummyPlane reads them. Instead: run git or gh directly, as a command of its own.";

/// A push whose folder the command does not tell (`cd "$x"`, `git -C "$(...)"`).
pub(super) const PUSH_FOLDER_UNKNOWN: &str = "In dummyPlane, this command was stopped: under Full auto, a push runs where dummyPlane can read the repository's own config, and this command does not say which folder that is. Instead: push plainly on a branch, from the repository's folder written out in full (`git -C D:/... push origin <branch>`).";

fn refused(what: &str) -> Option<String> {
    Some(format!(
        "In dummyPlane, this command was stopped: under Full auto, {what}. Do not retry it or go round it. Instead: push plainly on a branch (`git push origin <branch>`); a push that replaces or deletes what is on the remote, or anything else git or gh would do for you here, is the user's to make: say in your report what you wanted done."
    ))
}

/// Why a plain push in `folder` may not pass, by the repository's own config (its files, includes and the user's
/// config, as git reads them): a remote set to mirror, or a push rule that forces (`+`) or deletes (`:<ref>`).
pub(super) fn repository_pushes(folder: &str) -> Option<String> {
    let mut command = std::process::Command::new("git");
    command.args([
        "-C",
        folder,
        "config",
        "--get-regexp",
        r"^remote\..*\.(mirror|push)$",
    ]);
    crate::process::hide_window(&mut command);
    let read = crate::process::output_within(&mut command, std::time::Duration::from_secs(3));
    let output = match read {
        Ok(output) if output.status.code() == Some(1) => return None,
        Ok(output) if output.status.success() => output,
        _ => {
            return refused(&format!(
                "a push passes only once the repository's own config is read, and that of {folder} could not be"
            ));
        }
    };
    pushes_by_config(&String::from_utf8_lossy(&output.stdout))
}

/// `repository_pushes`, from what `git config --get-regexp` printed.
pub(super) fn pushes_by_config(listed: &str) -> Option<String> {
    for line in listed.lines() {
        let (key, value) = line.split_once(' ').unwrap_or((line, ""));
        let (key, value) = (key.to_ascii_lowercase(), value.trim());
        if key.ends_with(".mirror")
            && !["false", "no", "off", "0"].contains(&value.to_ascii_lowercase().as_str())
        {
            return refused(&format!(
                "a remote set to mirror (`{}`) is not pushed to: a plain push would replace and delete what is on it",
                super::clip(&key)
            ));
        }
        if key.ends_with(".push") && (value.contains('+') || value.starts_with(':')) {
            return refused(&format!(
                "the repository's push rule `{}` forces or deletes on the remote",
                super::clip(value)
            ));
        }
    }
    None
}

fn git(args: &[String]) -> Option<String> {
    let mut at = 0;
    // Git's options before its command.
    while let Some(word) = args.get(at) {
        // `-c` sets a value; `-C` (a capital) names a folder.
        if word.starts_with("-c") || word.to_ascii_lowercase().starts_with("--config-env") {
            return refused("git runs with no setting given on its command line (`-c`)");
        }
        if word.to_ascii_lowercase().starts_with("--exec-path") {
            return refused("git runs its own programs (`--exec-path`)");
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
    if let Some(why) = runs_another(&sub, rest) {
        return refused(why);
    }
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
            if rest.iter().any(|word| word == "-e" || word == "--edit") {
                return refused("git's config is not edited in an editor");
            }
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

/// Why git's command `sub` with `args` would run another command, if it would: `rebase -x`, `submodule foreach`,
/// `bisect run`, `difftool -x`, `--upload-pack`, `--receive-pack`, `--exec`, a template or settings for a new repository.
fn runs_another(sub: &str, args: &[String]) -> Option<&'static str> {
    let short = |word: &String, letter: char| {
        word.starts_with('-') && !word.starts_with("--") && word.contains(letter)
    };
    let long = |word: &String, names: &[&str]| {
        let lower = word.to_ascii_lowercase();
        names
            .iter()
            .any(|name| lower == *name || lower.starts_with(&format!("{name}=")))
    };
    if args.iter().any(|word| {
        long(
            word,
            &["--upload-pack", "--receive-pack", "--exec", "--template"],
        )
    }) {
        return Some(
            "git runs no command of the agent's through its options (`--exec`, `--upload-pack`, `--receive-pack`, `--template`)",
        );
    }
    let first = args
        .iter()
        .find(|word| !word.starts_with('-'))
        .map(String::as_str);
    match sub {
        "rebase" if args.iter().any(|word| short(word, 'x')) => {
            Some("git runs no command between commits (`rebase -x`)")
        }
        "difftool" | "mergetool"
            if args
                .iter()
                .any(|word| short(word, 'x') || long(word, &["--extcmd"])) =>
        {
            Some("git runs no command of the agent's to compare (`difftool -x`)")
        }
        "submodule" if first == Some("foreach") => {
            Some("git runs no command in each submodule (`submodule foreach`)")
        }
        "bisect" if first == Some("run") => Some("git runs no command to bisect (`bisect run`)"),
        "clone" if args.iter().any(|word| short(word, 'u')) => {
            Some("git runs no command of the agent's through its options (`clone -u`)")
        }
        "clone" | "init"
            if args
                .iter()
                .any(|word| short(word, 'c') || long(word, &["--config"])) =>
        {
            Some("a new repository is made with no settings of its own (`-c`, `--config`)")
        }
        _ => None,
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
    let first = args.first().map(String::as_str).unwrap_or_default();
    if first != "api" {
        if args.is_empty() || ["--version", "--help", "-h", "version", "help"].contains(&first) {
            return None;
        }
        let sub = args.get(1).map(String::as_str).unwrap_or_default();
        let allowed = GH_ALLOWED
            .iter()
            .any(|(command, subs)| *command == first && subs.contains(&sub));
        return (!allowed)
            .then(|| {
                refused(&format!(
                    "gh only reads and posts here (issues, comments, reviews, pull requests created or edited), and `gh {} {}` is not one of those",
                    super::clip(first),
                    super::clip(sub)
                ))
            })
            .flatten();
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
