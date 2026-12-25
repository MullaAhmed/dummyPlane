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
//! - a `git` it lets run is one of git's own commands, with no `-c` and none of git's variables that change its config,
//!   where it works or what it runs (`GIT_CONFIG_...`, `GIT_DIR`, `GIT_SSH_COMMAND`); none of the forms that run another
//!   command (`rebase -x`, `submodule foreach`, `bisect run`, `difftool -x`, `--upload-pack`, a template). A push is the
//!   plain form (`git push`, `git push <remote>`, `git push <remote> <branch>`, with `-u`), with only `cd` and git's own
//!   plain steps (`PUSH_STEPS`) beside it, in a repository whose own config makes it no force push and no mirror (read
//!   before it passes); `git config` that changes aliases, remotes, push or url rules, includes, hooks or the programs
//!   git runs, `send-pack`, and a command that may be an alias are refused;
//! - a git command that throws away uncommitted work (`git::discards`) runs only in the agent's own checkout or worktree
//!   (`may_discard`), and nothing takes a `.git`, or git's record of a worktree, away by hand;
//! - a `gh` it lets run is one of gh's own commands, by its whole list (`gh_kind`); refused are aliases and extensions,
//!   its config, every delete, archiving or renaming a repository, a forced change (a sync, a rebase of a pull request's
//!   branch, a label or release file written over), a merge or close that deletes the branch, one that runs something
//!   else (`copilot`, `codespace ssh`, git's own flags after `--`), and a `gh api` DELETE or write to branches or refs;
//! - every push, merge and workflow run it lets go, and everything else gh changes on GitHub, is written down (`acts`).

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

/// gh's own commands: any other word may be an alias or an extension, which runs what it was set to.
const GH_KNOWN: [&str; 32] = [
    "agent-task",
    "alias",
    "api",
    "attestation",
    "auth",
    "browse",
    "cache",
    "codespace",
    "completion",
    "config",
    "copilot",
    "extension",
    "gist",
    "gpg-key",
    "help",
    "issue",
    "label",
    "org",
    "pr",
    "preview",
    "project",
    "release",
    "repo",
    "ruleset",
    "run",
    "search",
    "secret",
    "ssh-key",
    "status",
    "variable",
    "version",
    "workflow",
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
    Some(
        statement_words(shell, command)?
            .into_iter()
            .filter_map(|(words, at)| Some(words[at?..].to_vec()))
            .collect(),
    )
}

/// The words of each statement, with where its command starts (`None`: only assignments); `None` as `commands`.
fn statement_words(shell: Shell, command: &str) -> Option<Vec<(Vec<String>, Option<usize>)>> {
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
        out.push((words.clone(), command_at(shell, words)));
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
    let Some(statements) = statement_words(shell, command) else {
        return Some(NOT_ALONE.to_string());
    };
    for (all, at) in statements {
        let Some(at) = at else { continue };
        let words = &all[at..];
        let name = command_name(&words[0]);
        if BESIDE.contains(&name.as_str()) {
            continue;
        }
        // A program by its bare name, with nothing set before it: `./rm` or `PATH=... rm` is another program.
        if at > 0 || words[0].contains(['/', '\\']) {
            return Some(format!(
                "{NOT_ALONE} Here it runs `{}` with something before it or by a path.",
                super::clip(&words[0])
            ));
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

/// git's variables that change its config, where it works or what it runs (`GIT_CONFIG_...` are all of that family).
const GIT_RISKY: [&str; 13] = [
    "git_config",
    "git_editor",
    "git_sequence_editor",
    "git_ssh",
    "git_ssh_command",
    "git_external_diff",
    "git_proxy_command",
    "git_askpass",
    "git_exec_path",
    "git_template_dir",
    "git_dir",
    "git_work_tree",
    "git_common_dir",
];

/// Whether `text` sets one of git's variables that change its config, where it works or what it runs (`GIT_DIR=`,
/// `export GIT_CONFIG_COUNT=1`, `$env:GIT_SSH_COMMAND = ...`, `set GIT_EDITOR=`, `Set-Item env:GIT_...`). Reading one,
/// or setting another (`GIT_TERMINAL_PROMPT=0`, `GIT_PAGER=cat`), is not.
fn sets_git_variable(text: &str) -> bool {
    let lower = text.to_ascii_lowercase();
    let bytes = lower.as_bytes();
    let word = |byte: u8| byte.is_ascii_alphanumeric() || byte == b'_';
    let by_cmdlet = [
        "set-item",
        "new-item",
        "setenvironmentvariable",
        "set-content",
    ]
    .iter()
    .any(|cmdlet| lower.contains(cmdlet));
    lower.match_indices("git_").any(|(at, _)| {
        if at > 0 && word(bytes[at - 1]) {
            return false;
        }
        let end = at + lower[at..].bytes().take_while(|byte| word(*byte)).count();
        let name = &lower[at..end];
        let risky = GIT_RISKY.iter().any(|risky| {
            name == *risky || (*risky == "git_config" && name.starts_with("git_config"))
        });
        if !risky {
            return false;
        }
        let after = lower[end..].trim_start();
        (after.starts_with('=') && !after.starts_with("==")) || by_cmdlet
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

/// Whether `text` (in lower case) may name the program `name`, as a word of its own: not `gitignore`, `digit` or
/// `though `. What is fed or substituted is no text anyone reads whole, so in doubt, yes: after an escape (`\ngit`,
/// `%0agit`), a `$` or a `-` (`${x:-git}`) the letters before it are no part of a word.
fn names_program(text: &str, name: &str) -> bool {
    let bytes = text.as_bytes();
    let word = |byte: u8| byte.is_ascii_alphanumeric() || byte == b'_';
    text.match_indices(name).any(|(at, _)| {
        let near = &bytes[at.saturating_sub(4)..at];
        let begins = !near.last().is_some_and(|byte| word(*byte))
            || near
                .iter()
                .any(|byte| matches!(byte, b'\\' | b'%' | b'`' | b'$' | b'&'));
        let ends =
            name.ends_with(' ') || !bytes.get(at + name.len()).is_some_and(|byte| word(*byte));
        begins && ends
    })
}

/// What deletes, moves or empties what it is given.
const TAKERS: [&str; 24] = [
    "rm",
    "rmdir",
    "rd",
    "ri",
    "del",
    "erase",
    "unlink",
    "remove-item",
    "clear-content",
    "clc",
    "mv",
    "mi",
    "move",
    "move-item",
    "ren",
    "rename",
    "rni",
    "rename-item",
    "shred",
    "truncate",
    "rimraf",
    "trash",
    "del-cli",
    "rm-cli",
];

/// What runs code given in its words, or runs a command on what it finds.
const RUNNERS: [&str; 19] = [
    "bash",
    "sh",
    "zsh",
    "dash",
    "ksh",
    "cmd",
    "powershell",
    "pwsh",
    "eval",
    "iex",
    "invoke-expression",
    "python",
    "python3",
    "py",
    "node",
    "perl",
    "ruby",
    "find",
    "xargs",
];

/// Whether a command deletes, moves or empties a `.git` by its name. Without it a worktree in use, or a repository, looks
/// like a leftover folder, which may be deleted unasked (`tree`).
fn takes_git_file(words: &[String]) -> bool {
    let name = command_name(&words[0]);
    let is_git = |path: &str| {
        // Windows drops the dots and spaces a name ends with.
        path.trim_matches(['"', '\''])
            .trim_end_matches(['/', '\\', '.', ' ', '*'])
            .rsplit(['/', '\\', ':'])
            .next()
            .is_some_and(|last| last.eq_ignore_ascii_case(".git"))
    };
    if TAKERS.contains(&name.as_str()) {
        // `a,b/.git`, `-LiteralPath:D:/x/.git`
        return words[1..]
            .iter()
            .any(|word| word.split([',', '=']).any(is_git));
    }
    if !RUNNERS.contains(&name.as_str()) {
        return false;
    }
    let text = words[1..].join(" ").to_ascii_lowercase();
    let named = text.match_indices(".git").any(|(at, _)| {
        !text[at + 4..]
            .chars()
            .next()
            .is_some_and(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-'))
    });
    const VERBS: [&str; 11] = [
        "rm", "rd ", "del", "unlink", "remove", "erase", "mv", "move", "rename", "ren ", "truncate",
    ];
    named && VERBS.iter().any(|verb| text.contains(verb))
}

const GIT_FILE: &str = "In dummyPlane, this command was stopped: under Full auto, a repository's or a worktree's `.git` is not deleted, moved or emptied by hand: without it a folder in use looks like a leftover, which may then be deleted. Do not retry it or go round it. Instead: remove a worktree you made with `git worktree remove <path>`, or say in your report what you wanted removed.";

/// What may stand beside a push in its command: moving about.
const PUSH_BESIDE: [&str; 6] = [
    "cd",
    "chdir",
    "pushd",
    "set-location",
    "sl",
    "push-location",
];

/// git's own steps that may stand before a push: each is read by `git` as any git command is (no `-c`, no variable).
const PUSH_STEPS: [&str; 10] = [
    "add", "commit", "status", "diff", "log", "fetch", "switch", "branch", "pull", "stash",
];

/// Why a push may not go on beside the rest of its command: under Full auto it runs alone, with only `cd` and git's own
/// plain steps (`PUSH_STEPS`) before it, with no variable set and nothing written, so that nothing changes what the repository's config says between
/// dummyPlane's reading and the push.
fn push_not_alone(shell: Shell, command: &str) -> Option<String> {
    let statements = statement_words(shell, command)?;
    let mut push = false;
    let mut other: Option<String> = None;
    for (words, at) in statements {
        let Some(at) = at else {
            other.get_or_insert_with(|| "a variable set".into());
            continue;
        };
        if at > 0 {
            other.get_or_insert_with(|| "something set before the command".into());
        }
        let name = command_name(&words[at]);
        let pushes = name == "git"
            && super::git::git_call(&words[at + 1..])
                .is_some_and(|call| call.sub.eq_ignore_ascii_case("push"));
        // git's own plain steps before a push may each run in a call of their own anyway.
        let plain_git = name == "git"
            && super::git::git_call(&words[at + 1..])
                .is_some_and(|call| PUSH_STEPS.contains(&call.sub.to_ascii_lowercase().as_str()));
        if pushes {
            push = true;
        } else if !PUSH_BESIDE.contains(&name.as_str()) && !plain_git {
            let shown = match words.get(at + 1) {
                Some(next) if name == "git" => format!("{name} {next}"),
                _ => name.clone(),
            };
            other.get_or_insert_with(|| format!("`{}`", super::clip(&shown)));
        }
    }
    let other = other.filter(|_| push)?;
    Some(format!(
        "In dummyPlane, this command was stopped: under Full auto, a push runs alone in its command, with only cd and git's own add, commit, status, diff, log, fetch, switch, branch, pull or stash beside it, and this one has {other} too. Instead: run the rest first, then push in a command of its own (`git push origin <branch>`)."
    ))
}

/// Why a command's `git` or `gh` may not go on under Full auto.
pub(super) fn pushes(json: &serde_json::Value, windows: bool) -> Option<String> {
    for (shell, command) in readings(json, windows) {
        if let Some(why) = push_not_alone(shell, &command) {
            return Some(why);
        }
        if sets_git_variable(&command) {
            return refused(
                "git's variables that change its config, where it works or what it runs (`GIT_CONFIG_...`, `GIT_DIR`, `GIT_SSH_COMMAND`, `GIT_EDITOR` and the like) are not set",
            );
        }
        let Some(commands) = commands(shell, &command) else {
            // What is fed or substituted is not read: only refused where it may run git or gh.
            let lower = command.to_ascii_lowercase();
            if names_program(&lower, "git") || names_program(&lower, "gh ") {
                return Some(PUSH_UNREAD.to_string());
            }
            continue;
        };
        for words in commands {
            if takes_git_file(&words) {
                return Some(GIT_FILE.to_string());
            }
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

/// A gh command refused under Full auto, with what to do instead.
fn gh_refused(what: &str) -> Option<String> {
    Some(format!(
        "In dummyPlane, this command was stopped: under Full auto, {what}. Do not retry it or go round it. Instead: go on with your work without it (gh still reads, posts, merges, reruns and the like); this one is the user's to make: say in your report what you wanted done."
    ))
}

fn refused(what: &str) -> Option<String> {
    Some(format!(
        "In dummyPlane, this command was stopped: under Full auto, {what}. Do not retry it or go round it. Instead: push plainly on a branch (`git push origin <branch>`); a push that replaces or deletes what is on the remote, or anything else git or gh would do for you here, is the user's to make: say in your report what you wanted done."
    ))
}

/// Why a plain push in `folder` may not pass, by the repository's own config (its files, includes and the user's
/// config, as git reads them): a remote set to mirror, or a push rule that forces (`+`) or deletes (`:<ref>`).
///
/// It is read as the app has it, and as the agent's own shell has it, with what its start-up files set (Git Bash's
/// login files; PowerShell's profile for a PowerShell call): both must say the push is plain.
pub(super) fn repository_pushes(folder: &str, powershell: bool) -> Option<String> {
    const KEYS: &str = r"^remote\..*\.(mirror|push)$";
    let mut reads: Vec<std::process::Command> = Vec::new();
    let mut plain = std::process::Command::new("git");
    plain.args(["-C", folder, "config", "--get-regexp", KEYS]);
    reads.push(plain);
    if cfg!(windows) {
        if let Some(bash) = crate::pty::shell::which_locate("git")
            .and_then(|git| crate::pty::shell::find_git_bash(&git))
        {
            let mut shell = std::process::Command::new(bash);
            shell.args([
                "-lc",
                r#"git -C "$DP_FULL_AUTO_FOLDER" config --get-regexp "$DP_FULL_AUTO_KEYS""#,
            ]);
            reads.push(shell);
        }
        if powershell {
            let mut shell = std::process::Command::new("powershell.exe");
            shell.args([
                "-NoLogo",
                "-NonInteractive",
                "-Command",
                "git -C $env:DP_FULL_AUTO_FOLDER config --get-regexp $env:DP_FULL_AUTO_KEYS; exit $LASTEXITCODE",
            ]);
            reads.push(shell);
        }
    }
    for mut command in reads {
        command
            .env("DP_FULL_AUTO_FOLDER", folder)
            .env("DP_FULL_AUTO_KEYS", KEYS);
        crate::process::hide_window(&mut command);
        let read = crate::process::output_within(&mut command, std::time::Duration::from_secs(5));
        let output = match read {
            Ok(output) if output.status.code() == Some(1) => continue,
            Ok(output) if output.status.success() => output,
            _ => {
                return refused(&format!(
                    "a push passes only once the repository's own config is read, and that of {folder} could not be"
                ));
            }
        };
        if let Some(why) = pushes_by_config(&String::from_utf8_lossy(&output.stdout)) {
            return Some(why);
        }
    }
    None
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
        "worktree" if rest.iter().any(|word| word.eq_ignore_ascii_case("prune")) => refused(
            "git's records of worktrees are not cleared (`git worktree prune`): a folder with no record looks like a leftover, which may then be deleted",
        ),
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
        // Tags go plainly too: a tag on the remote is not replaced without a force.
        if [
            "-u",
            "--set-upstream",
            "--tags",
            "--follow-tags",
            "-n",
            "--dry-run",
            "-q",
            "--quiet",
            "-v",
            "--verbose",
        ]
        .contains(&word.as_str())
        {
            continue;
        }
        if word.starts_with('-') {
            return refused(&format!(
                "a push runs in its plain form only (`{}` is not)",
                super::clip(word)
            ));
        }
        if word.contains(['$', '`', '{']) {
            return refused(
                "a push names its remote and branch written out, not a value only known when it runs",
            );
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
    // `-R <owner/repo>` may stand before the command.
    let mut rest = args;
    while let Some(word) = rest.first() {
        if word == "-R" || word == "--repo" {
            rest = rest.get(2..).unwrap_or_default();
        } else if word.starts_with("--repo=") || (word.starts_with("-R") && word.len() > 2) {
            rest = &rest[1..];
        } else {
            break;
        }
    }
    let args = rest;
    let first = args.first().map(String::as_str).unwrap_or_default();
    if args.is_empty() || first.starts_with('-') {
        return None;
    }
    let sub = args.get(1).map(String::as_str).unwrap_or_default();
    let has = |flags: &[&str]| {
        args.iter().skip(2).any(|word| {
            flags.iter().any(|flag| {
                word == flag || (flag.starts_with("--") && word.starts_with(&format!("{flag}=")))
            })
        })
    };
    let why = match (first, sub) {
        (command, _) if !GH_KNOWN.contains(&command) => Some(format!(
            "`gh {}` is not one of gh's own commands, and may be an alias or an extension",
            super::clip(command)
        )),
        ("alias", "set" | "import") | ("extension", "install" | "upgrade" | "exec") => Some(
            "gh's aliases and extensions are not set or run: they run what they were set to".into(),
        ),
        ("config", "set") => {
            Some("gh's config is not changed: it names the programs gh runs".into())
        }
        ("repo", "delete" | "archive" | "rename") | ("release", "delete" | "delete-asset") => {
            Some(format!("`gh {first} {sub}` removes what is on GitHub"))
        }
        ("repo", "sync") if has(&["--force"]) => {
            Some("a forced sync replaces a branch on GitHub".into())
        }
        ("pr", "merge" | "close") if has(&["-d", "--delete-branch"]) => {
            Some("a remote branch is not deleted".into())
        }
        ("repo", "edit") if has(&["--visibility", "--default-branch"]) => {
            Some("a repository's visibility and default branch are not changed".into())
        }
        ("pr", "merge") if has(&["--admin"]) => {
            Some("a merge does not go past branch protection (`--admin`)".into())
        }
        ("secret" | "variable" | "issue" | "label" | "gist" | "ruleset", "delete" | "remove") => {
            Some(format!("`gh {first} {sub}` removes what is on GitHub"))
        }
        ("cache", "delete") if has(&["--all", "-a"]) => {
            Some("the caches are not all deleted".into())
        }
        ("api", _) => api_writes(&args[1..]).or_else(|| api_unread(&args[1..])),
        _ => None,
    };
    why.or_else(|| gh_strict(first, &args[1..]))
        .and_then(|why| gh_refused(&why))
}

/// What one of gh's commands does.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum GhKind {
    /// It reads, or changes this PC alone.
    Reads,
    /// It changes something on GitHub: written down.
    Acts,
    Merges,
    RunsWorkflow,
    /// It deletes, or changes by force.
    Removes,
    /// It runs a program or a command dummyPlane does not read.
    RunsAnother,
}

/// gh's commands with no command of their own under them.
const GH_ALONE: [&str; 9] = [
    "api",
    "browse",
    "completion",
    "copilot",
    "help",
    "status",
    "version",
    "attestation",
    "search",
];

/// The kind of `gh <first> <sub>`, by gh's own list (`gh reference`, 2.98.0); none for a word that is not on it.
/// `third` is the word after, for the few with commands under them.
fn gh_kind(first: &str, sub: &str, third: &str) -> Option<GhKind> {
    use GhKind::{Acts, Merges, Reads, Removes, RunsAnother, RunsWorkflow};
    // gh takes `ls` for list and `new` for create.
    let short = |word: &str| match word {
        "ls" => "list".to_string(),
        "new" => "create".to_string(),
        "remove" => "delete".to_string(),
        word => word.to_string(),
    };
    let (sub, third) = (short(sub), short(third));
    Some(match (first, sub.as_str()) {
        ("copilot", _) => RunsAnother,
        (first, _) if GH_ALONE.contains(&first) => Reads,
        // The aliases and extensions of this PC: none is taken away either.
        ("alias" | "extension", "delete") => Removes,
        ("alias", "list") | ("extension", "list" | "search" | "browse" | "create") => Reads,
        ("agent-task", "create") => Acts,
        ("agent-task", "list" | "view") => Reads,
        ("auth", "login" | "logout" | "refresh" | "setup-git" | "status" | "switch" | "token") => {
            Reads
        }
        ("config", "get" | "list" | "clear-cache") | ("org", "list") | ("preview", "prompter") => {
            Reads
        }
        ("cache", "list") => Reads,
        ("codespace", "ssh") => RunsAnother,
        ("codespace", "code" | "jupyter" | "list" | "logs" | "view") => Reads,
        ("codespace", "ports") if matches!(third.as_str(), "" | "forward") => Reads,
        ("codespace", "ports") if third == "visibility" => Acts,
        ("codespace", "cp" | "create" | "edit" | "rebuild" | "stop") => Acts,
        ("gist", "clone" | "list" | "view") => Reads,
        ("gist", "create" | "edit" | "rename") => Acts,
        ("gpg-key" | "ssh-key", "list") => Reads,
        ("gpg-key" | "ssh-key", "add") => Acts,
        ("issue", "list" | "status" | "view") => Reads,
        (
            "issue",
            "close" | "comment" | "create" | "develop" | "edit" | "lock" | "pin" | "reopen"
            | "transfer" | "unlock" | "unpin",
        ) => Acts,
        ("label", "list") => Reads,
        ("label", "clone" | "create" | "edit") => Acts,
        ("pr", "checkout" | "checks" | "diff" | "list" | "status" | "view") => Reads,
        ("pr", "merge") => Merges,
        (
            "pr",
            "close" | "comment" | "create" | "edit" | "lock" | "ready" | "reopen" | "revert"
            | "review" | "unlock" | "update-branch",
        ) => Acts,
        ("project", "field-list" | "item-list" | "list" | "view") => Reads,
        (
            "project",
            "close" | "copy" | "create" | "edit" | "field-create" | "item-add" | "item-archive"
            | "item-create" | "item-edit" | "link" | "mark-template" | "unlink",
        ) => Acts,
        ("release", "download" | "list" | "verify" | "verify-asset" | "view") => Reads,
        ("release", "create" | "edit" | "upload") => Acts,
        ("repo", "autolink" | "deploy-key") => match third.as_str() {
            "" | "list" | "view" => Reads,
            "create" | "add" => Acts,
            "delete" => Removes,
            _ => return None,
        },
        (
            "repo",
            "clone" | "gitignore" | "license" | "list" | "read-dir" | "read-file" | "set-default"
            | "view",
        ) => Reads,
        ("repo", "create" | "edit" | "fork" | "sync" | "unarchive") => Acts,
        ("ruleset", "check" | "list" | "view") => Reads,
        ("run", "download" | "list" | "view" | "watch") => Reads,
        ("run", "rerun") => RunsWorkflow,
        ("run", "cancel") => Acts,
        ("secret", "list") | ("variable", "get" | "list") => Reads,
        ("secret" | "variable", "set") => Acts,
        ("workflow", "list" | "view") => Reads,
        ("workflow", "run") => RunsWorkflow,
        ("workflow", "disable" | "enable") => Acts,
        // Every delete, of any of them: a run, a project, its items and fields, a codespace, a cache, a key.
        (_, sub) if sub == "delete" || sub.ends_with("-delete") => Removes,
        _ => return None,
    })
}

/// The words of a gh command after its first, with `-R <repo>` taken out wherever it stands before the command's own
/// words.
fn gh_words(rest: &[String]) -> Vec<&str> {
    let mut out: Vec<&str> = Vec::new();
    let mut words = rest.iter();
    while let Some(word) = words.next() {
        if out.is_empty() && (word == "-R" || word == "--repo") {
            words.next();
        } else if out.is_empty()
            && (word.starts_with("--repo=") || (word.starts_with("-R") && word.len() > 2))
        {
        } else {
            out.push(word);
        }
    }
    out
}

/// Whether `words` give the flag `short` (bundled with others too: `-sd`) or `long`. `valued`: the short flags that
/// take the rest of their word, or the next one, as a value.
fn has_flag(words: &[&str], short: Option<char>, long: &[&str], valued: &str) -> bool {
    let mut at = 0;
    while let Some(word) = words.get(at) {
        at += 1;
        if let Some(name) = word.strip_prefix("--") {
            let name = name.split('=').next().unwrap_or_default();
            if long.contains(&name) {
                return true;
            }
        } else if let Some(letters) = word.strip_prefix('-') {
            for (index, letter) in letters.char_indices() {
                if Some(letter) == short {
                    return true;
                }
                if valued.contains(letter) {
                    // Its value is the next word where nothing follows the letter.
                    if index + letter.len_utf8() == letters.len() {
                        at += 1;
                    }
                    break;
                }
            }
        }
    }
    false
}

/// Why `gh <first> <rest>` may not go on, by gh's whole list of commands: every delete and forced change is refused, and
/// so is a word that is not one of gh's.
fn gh_strict(first: &str, rest: &[String]) -> Option<String> {
    let words = gh_words(rest);
    let sub = words.first().copied().unwrap_or_default();
    // Its help, whatever command it is of.
    if sub.is_empty() || matches!(sub, "--help" | "-h") {
        return (first == "copilot").then(|| "`gh copilot` runs another agent".into());
    }
    let third = words
        .get(1)
        .copied()
        .filter(|word| !word.starts_with('-'))
        .unwrap_or_default();
    let shown = super::clip(&format!("{first} {sub}"));
    let Some(kind) = gh_kind(first, sub, third) else {
        return Some(format!(
            "`gh {shown}` is not one of gh's own commands dummyPlane knows"
        ));
    };
    let own = &words[1..];
    let flag =
        |short: Option<char>, long: &[&str], valued: &str| has_flag(own, short, long, valued);
    let why = match (first, sub) {
        _ if kind == GhKind::Removes => {
            let shown = match third {
                "" => shown.clone(),
                third if matches!(sub, "autolink" | "deploy-key") => format!("{shown} {third}"),
                _ => shown.clone(),
            };
            Some(format!("`gh {shown}` deletes, and nothing is deleted with gh"))
        }
        _ if kind == GhKind::RunsAnother => Some(format!(
            "`gh {shown}` runs something dummyPlane does not read"
        )),
        ("pr", "merge") if flag(Some('d'), &["delete-branch", "admin"], "AbFt") => {
            Some("a merge deletes no branch and does not go past branch protection".into())
        }
        ("pr", "close") if flag(Some('d'), &["delete-branch"], "c") => {
            Some("a remote branch is not deleted".into())
        }
        ("pr", "update-branch") if flag(None, &["rebase"], "") => {
            Some("a pull request's branch is not rewritten on GitHub (`--rebase`)".into())
        }
        ("repo", "sync") if flag(None, &["force"], "bs") => {
            Some("a forced sync replaces a branch on GitHub".into())
        }
        ("repo", "edit")
            if flag(
                None,
                &["visibility", "default-branch", "delete-branch-on-merge"],
                "dh",
            ) =>
        {
            Some(
                "a repository's visibility, default branch and deleting of merged branches are not changed"
                    .into(),
            )
        }
        ("release", "upload") if flag(None, &["clobber"], "") => {
            Some("a release's files are not written over (`--clobber`)".into())
        }
        ("gist", "edit") if flag(Some('r'), &["remove"], "adf") => {
            Some("a gist's file is not deleted (`--remove`)".into())
        }
        ("label", "create" | "new" | "clone") if flag(Some('f'), &["force"], "cd") => {
            Some("a label is not written over (`--force`)".into())
        }
        ("repo" | "gist", "clone" | "fork") if own.contains(&"--") => {
            Some("a clone takes no flags for git (after `--`)".into())
        }
        _ => None,
    };
    // Those a value could turn into one of the forms above: they are written out.
    let checked = matches!(
        (first, sub),
        ("pr", "merge" | "close" | "update-branch")
            | ("repo", "sync" | "edit" | "clone" | "fork")
            | ("release", "upload")
            | ("gist", "edit" | "clone")
            | ("label", "create" | "new" | "clone")
    );
    why.or_else(|| {
        (checked && own.iter().any(|word| is_unknown(word))).then(|| {
            format!("`gh {shown}` runs with its words written out, not with a value only known when it runs")
        })
    })
}

/// Whether a word is, or may become, other words when the command runs: a variable, a splat, a brace list.
fn is_unknown(word: &str) -> bool {
    word.contains(['$', '`'])
        || (word.starts_with('@') && word.len() > 1)
        || (word.contains('{') && word.contains(','))
}

/// One `gh api` call, its flags read as gh reads them.
#[derive(Debug, Default)]
struct ApiCall {
    method: Option<String>,
    path: Option<String>,
    fields: Vec<String>,
    headers: Vec<String>,
    /// A body from a file.
    input: bool,
    /// A word outside a field's value that is only known when the command runs.
    unknown: bool,
}

fn api_call(args: &[String]) -> ApiCall {
    let mut call = ApiCall::default();
    let mut at = 0;
    while let Some(word) = args.get(at) {
        at += 1;
        let mut set = |name: &str, value: &str| {
            match name {
                "X" | "method" => call.method = Some(value.to_ascii_uppercase()),
                "f" | "F" | "field" | "raw-field" => call.fields.push(value.to_string()),
                "H" | "header" => call.headers.push(value.to_ascii_lowercase()),
                "input" => call.input = true,
                _ => {}
            }
            call.unknown |= !matches!(
                name,
                "f" | "F" | "field" | "raw-field" | "q" | "jq" | "t" | "template"
            ) && is_unknown(value);
        };
        if let Some(long) = word.strip_prefix("--") {
            let (name, given) = match long.split_once('=') {
                Some((name, value)) => (name, Some(value.to_string())),
                None => (long, None),
            };
            let takes = [
                "method",
                "field",
                "raw-field",
                "header",
                "input",
                "jq",
                "template",
                "preview",
                "cache",
                "hostname",
            ];
            if takes.contains(&name) {
                let value = given.unwrap_or_else(|| {
                    at += 1;
                    args.get(at - 1).cloned().unwrap_or_default()
                });
                set(name, &value);
            } else {
                call.unknown |= is_unknown(word);
            }
        } else if let Some(letters) = word.strip_prefix('-').filter(|rest| !rest.is_empty()) {
            let valued = letters
                .char_indices()
                .find(|(_, letter)| "XfFHqtp".contains(*letter));
            match valued {
                Some((index, letter)) => {
                    let rest = &letters[index + 1..];
                    let value = if rest.is_empty() {
                        at += 1;
                        args.get(at - 1).cloned().unwrap_or_default()
                    } else {
                        rest.trim_start_matches('=').to_string()
                    };
                    set(&letter.to_string(), &value);
                }
                None => call.unknown |= is_unknown(word),
            }
        } else {
            call.unknown |= is_unknown(word);
            if call.path.is_none() {
                // A whole address names the same place as its path.
                let lower = word.to_ascii_lowercase();
                let path = match lower.split_once("://") {
                    Some((_, rest)) => rest.split_once('/').map_or("", |(_, path)| path),
                    None => lower.trim_start_matches('/'),
                };
                let path = path.split(['?', '#']).next().unwrap_or_default();
                let path = path.strip_prefix("api/").unwrap_or(path);
                call.path = Some(path.trim_matches('/').to_string());
            }
        }
    }
    call
}

/// Why a `gh api` call may not go on that `api_writes` let through: read flag by flag, as gh does.
fn api_unread(args: &[String]) -> Option<String> {
    let call = api_call(args);
    if call.unknown {
        return Some(
            "`gh api` runs with its address and method written out, not with a value only known when it runs"
                .into(),
        );
    }
    if call
        .headers
        .iter()
        .any(|header| header.contains("method-override"))
    {
        return Some("`gh api` names its method with `-X` alone".into());
    }
    let path = call.path.clone().unwrap_or_default();
    // Read again with every value in its place: a header's is not the address.
    let mut plain: Vec<String> = vec![path.clone()];
    if let Some(method) = &call.method {
        plain.extend(["-X".to_string(), method.clone()]);
    }
    for field in &call.fields {
        plain.extend(["-f".to_string(), field.clone()]);
    }
    if call.input {
        plain.extend(["--input".to_string(), "x".to_string()]);
    }
    if let Some(why) = api_writes(&plain) {
        return Some(why);
    }
    if path == "graphql" {
        let unread = call.fields.iter().any(|field| {
            field
                .strip_prefix("query=")
                .is_some_and(|query| query.trim_start().starts_with('$') || !query.contains('{'))
        });
        return unread.then(|| {
            "a GraphQL call is read before it runs, and this one's query is a value only known when it runs"
                .into()
        });
    }
    let method = call.method.as_deref().unwrap_or("GET");
    (!["GET", "HEAD", "POST", "PATCH", "PUT"].contains(&method))
        .then(|| "`gh api` runs with a method dummyPlane knows".into())
}

/// Whether a `gh api` call changes something: any method but GET and HEAD, given or by its fields, and a GraphQL
/// mutation.
fn api_acts(args: &[String]) -> bool {
    let call = api_call(args);
    if call.path.as_deref() == Some("graphql") {
        return call
            .fields
            .iter()
            .any(|field| field.to_ascii_lowercase().contains("mutation"));
    }
    match call.method.as_deref() {
        Some(method) => !["GET", "HEAD"].contains(&method),
        None => call.input || !call.fields.is_empty(),
    }
}

/// What a command that goes on does in the person's name with git and gh, to be written down: each push, merge and
/// workflow run, and each other change gh makes on GitHub.
pub(super) fn acts(json: &serde_json::Value, windows: bool) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for (shell, command) in readings(json, windows) {
        for words in commands(shell, &command).unwrap_or_default() {
            let what = match command_name(&words[0]).as_str() {
                "git" => super::git::git_call(&words[1..]).and_then(|call| {
                    match call.sub.to_ascii_lowercase().as_str() {
                        "push" => Some("pushed"),
                        "merge"
                            if !call
                                .args
                                .iter()
                                .any(|arg| arg == "--abort" || arg == "--quit") =>
                        {
                            Some("merged")
                        }
                        _ => None,
                    }
                }),
                "gh" => gh_acts(&words[1..]),
                _ => None,
            };
            if let Some(what) = what {
                let line = format!("{what} (`{}`)", super::clip(&said(&words)));
                if !out.contains(&line) {
                    out.push(line);
                }
            }
        }
    }
    out
}

fn gh_acts(args: &[String]) -> Option<&'static str> {
    let words = gh_words(args);
    let first = words.first().copied()?;
    let rest: Vec<String> = words[1..].iter().map(ToString::to_string).collect();
    if first == "api" {
        return api_acts(&rest).then_some("acted on GitHub");
    }
    let own = gh_words(&rest);
    let word = |at: usize| own.get(at).copied().unwrap_or_default();
    match gh_kind(first, word(0), word(1))? {
        GhKind::Reads => None,
        GhKind::Merges => Some("merged"),
        GhKind::RunsWorkflow => Some("ran a workflow"),
        GhKind::Acts | GhKind::Removes | GhKind::RunsAnother => Some("acted on GitHub"),
    }
}

/// The words of a command as the note shows them: no secret's value, no name and password in an address.
fn said(words: &[String]) -> String {
    let mut out: Vec<String> = Vec::new();
    let secret = command_name(&words[0]) == "gh"
        && words
            .iter()
            .any(|word| matches!(word.as_str(), "secret" | "variable"));
    for word in words {
        if secret && out.len() >= 3 {
            if !word.starts_with('-') && out.len() == 3 {
                out.push(word.clone());
            }
            out.push("...".into());
            break;
        }
        out.push(match word.split_once("://") {
            Some((scheme, rest)) => {
                let (host, path) = rest.split_once('/').unwrap_or((rest, ""));
                match host.rsplit_once('@') {
                    Some((_, host)) => format!("{scheme}://{host}/{path}"),
                    None => word.clone(),
                }
            }
            None => word.clone(),
        });
    }
    out.join(" ")
}

/// The GraphQL mutations `gh api graphql` may run under Full auto: adding comments, reviews, issues and pull requests.
const GRAPHQL_POSTS: [&str; 11] = [
    "addcomment",
    "addpullrequestreview",
    "addpullrequestreviewcomment",
    "addpullrequestreviewthread",
    "addpullrequestreviewthreadreply",
    "submitpullrequestreview",
    "createissue",
    "createpullrequest",
    "addreaction",
    "addlabelstolabelable",
    "requestreviews",
];

/// Why a `gh api` call may not go on: a DELETE; a PATCH or PUT of a repository; a write to its refs, branches or
/// contents; a GraphQL mutation but those that add comments, reviews, issues and pull requests.
fn api_writes(args: &[String]) -> Option<String> {
    let (mut method, mut fields, mut path) = (None, false, None);
    let (mut queries, mut unread) = (Vec::<String>::new(), false);
    let mut query_of = |field: &str| {
        if let Some(query) = field.strip_prefix("query=") {
            unread |= query.starts_with('@');
            queries.push(query.to_ascii_lowercase());
        }
    };
    let mut words = args.iter();
    while let Some(word) = words.next() {
        let lower = word.to_ascii_lowercase();
        if lower == "-x" || lower == "--method" {
            method = words.next().map(|method| method.to_ascii_uppercase());
        } else if let Some(given) = lower
            .strip_prefix("--method=")
            .or_else(|| lower.strip_prefix("-x"))
            .filter(|rest| !rest.is_empty())
        {
            method = Some(given.to_ascii_uppercase());
        } else if ["-f", "-F", "--field", "--raw-field"].contains(&word.as_str()) {
            fields = true;
            if let Some(field) = words.next() {
                query_of(field);
            }
        } else if let Some(field) = ["--field=", "--raw-field="]
            .iter()
            .find_map(|prefix| word.strip_prefix(prefix))
        {
            fields = true;
            query_of(field);
        } else if word == "--input" || lower.starts_with("--input=") {
            fields = true;
            query_of("query=@");
            if word == "--input" {
                words.next();
            }
        } else if !word.starts_with('-') && path.is_none() {
            path = Some(lower.trim_start_matches('/').to_string());
        }
    }
    let path = path.unwrap_or_default();
    if path == "graphql" {
        if unread {
            return Some(
                "a GraphQL call is read before it runs, and this one's query is in a file".into(),
            );
        }
        for query in &queries {
            let Some(at) = query.find("mutation") else {
                continue;
            };
            if let Some(name) = mutation_not_posting(&query[at..]) {
                return Some(format!(
                    "a GraphQL mutation runs only to add comments, reviews, issues and pull requests, and `{}` is not one of those",
                    super::clip(&name)
                ));
            }
        }
        return None;
    }
    let method = method.unwrap_or_else(|| if fields { "POST".into() } else { "GET".into() });
    if method == "GET" {
        return None;
    }
    if method == "DELETE" {
        return Some("`gh api` deletes nothing".into());
    }
    let parts: Vec<&str> = path.split('/').collect();
    let repository = parts.first() == Some(&"repos") && parts.len() <= 3;
    let changes = ["git/refs", "/branches", "/contents", "/merge-upstream"]
        .iter()
        .any(|part| path.contains(part));
    let puts = method == "PATCH" || method == "PUT";
    ((puts && repository) || changes)
        .then(|| "`gh api` changes no repository, branch, ref or file on GitHub".into())
}

/// The first field of a GraphQL mutation called with arguments (`name(`) that is not one of `GRAPHQL_POSTS`.
fn mutation_not_posting(body: &str) -> Option<String> {
    // The operation's own name and variables stand before its first `{`.
    let body = &body[body.find('{')?..];
    let bytes = body.as_bytes();
    let mut start: Option<usize> = None;
    for index in 0..=bytes.len() {
        let inside = bytes
            .get(index)
            .is_some_and(|byte| byte.is_ascii_alphanumeric() || *byte == b'_');
        if inside {
            start.get_or_insert(index);
            continue;
        }
        if let Some(from) = start.take() {
            let name = &body[from..index];
            let called = body[index..].trim_start().starts_with('(');
            if called && name != "mutation" && !GRAPHQL_POSTS.contains(&name) {
                return Some(name.to_string());
            }
        }
    }
    None
}
