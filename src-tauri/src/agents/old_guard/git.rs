//! How a `git` command line is read: where it works (`-C`, `--work-tree`, `--git-dir`), which
//! subcommand it runs, and whether that subcommand changes the repository it works in.
//!
//! A text reading like the rest of the guard, not git: an alias, a `-c` that rewrites a command, or
//! a script that runs `git` is not followed.

/// A `git` command line: what comes before its subcommand, and the subcommand with its arguments.
#[derive(Debug, PartialEq, Eq)]
pub(super) struct GitCall<'a> {
    /// Every `-C <path>`, in order: each is relative to the one before it.
    pub dirs: Vec<&'a str>,
    pub git_dir: Option<&'a str>,
    pub work_tree: Option<&'a str>,
    /// The subcommand, as written.
    pub sub: &'a str,
    /// What follows the subcommand.
    pub args: &'a [String],
}

/// The options of git itself that take a value as the next word.
fn takes_next(option: &str) -> bool {
    matches!(
        option,
        "-C" | "-c"
            | "--git-dir"
            | "--work-tree"
            | "--namespace"
            | "--super-prefix"
            | "--config-env"
            | "--exec-path"
    )
}

/// `args` (what follows `git`) as a call, or none when it names no subcommand (`git --version`).
pub(super) fn git_call(args: &[String]) -> Option<GitCall<'_>> {
    let mut call = GitCall {
        dirs: Vec::new(),
        git_dir: None,
        work_tree: None,
        sub: "",
        args: &[],
    };
    let mut at = 0;
    while at < args.len() {
        let word = args[at].as_str();
        at += 1;
        if !word.starts_with('-') {
            call.sub = word;
            call.args = &args[at..];
            return Some(call);
        }
        if let Some((name, value)) = word.split_once('=') {
            match name {
                "--git-dir" => call.git_dir = Some(value),
                "--work-tree" => call.work_tree = Some(value),
                _ => {}
            }
        } else if takes_next(word) {
            let value = args.get(at).map(String::as_str)?;
            at += 1;
            match word {
                "-C" => call.dirs.push(value),
                "--git-dir" => call.git_dir = Some(value),
                "--work-tree" => call.work_tree = Some(value),
                _ => {}
            }
        }
    }
    None
}

/// Whether `word` is one of `flags`, or a bundle of short flags (`-vv`, `-fd`) holding one of the short ones.
fn has(args: &[String], flags: &[&str]) -> bool {
    args.iter().any(|arg| {
        let arg = arg.as_str();
        if flags.contains(&arg) {
            return true;
        }
        let long = arg.starts_with("--");
        // `--set-upstream-to=origin/x`
        if long {
            return arg
                .split_once('=')
                .is_some_and(|(name, _)| flags.contains(&name));
        }
        arg.len() > 2
            && arg.starts_with('-')
            && arg[1..]
                .chars()
                .any(|c| flags.contains(&format!("-{c}").as_str()))
    })
}

/// The first of `args` that is not an option: the action of `git stash`, `git worktree`, `git remote`.
fn action(args: &[String]) -> Option<&str> {
    args.iter()
        .map(String::as_str)
        .find(|arg| !arg.starts_with('-'))
}

/// Whether `args` of `git branch` or `git tag` (`listing`: the flags that list instead; `valued`: the
/// options that take the next word) make or change a ref: a delete, a move, a copy, a force, an upstream, or
/// a name with nothing that lists.
fn names_a_ref(args: &[String], changing: &[&str], listing: &[&str], valued: &[&str]) -> bool {
    if has(args, changing) {
        return true;
    }
    let mut lists = has(args, listing);
    let mut named = false;
    let mut skip = false;
    for arg in args {
        if skip {
            skip = false;
        } else if valued.contains(&arg.as_str()) {
            lists = true;
            skip = true;
        } else if !arg.starts_with('-') {
            named = true;
        }
    }
    named && !lists
}

/// Where `git worktree add` makes its worktree, as written. None for any other command, and for one with an option this
/// does not know, which may take the word after it.
pub(super) fn new_worktree<'a>(call: &GitCall<'a>) -> Option<&'a str> {
    let (action, rest) = call.args.split_first()?;
    if call.sub != "worktree" || action != "add" {
        return None;
    }
    let mut at = 0;
    while at < rest.len() {
        let word = rest[at].as_str();
        at += 1;
        match word {
            "--" => return rest.get(at).map(String::as_str),
            "-b" | "-B" | "--reason" => at += 1,
            "-f"
            | "--force"
            | "-d"
            | "--detach"
            | "--checkout"
            | "--no-checkout"
            | "--lock"
            | "--orphan"
            | "-q"
            | "--quiet"
            | "--track"
            | "--no-track"
            | "--guess-remote"
            | "--no-guess-remote"
            | "--relative-paths"
            | "--no-relative-paths" => {}
            _ if word.starts_with("--reason=") => {}
            // `-bname`
            _ if word.starts_with("-b") || word.starts_with("-B") => {}
            _ if word.starts_with('-') => return None,
            path => return Some(path),
        }
    }
    None
}

/// What a `git push` takes away from the remote.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Loss {
    /// It may put other commits in the place of those there (`--force`, `--force-with-lease`, `+main`).
    Overwrites,
    /// It removes branches or tags there (`--delete`, `:name`, `--mirror`, `--prune`).
    Deletes,
}

/// What `git push <args>` takes away from the remote; none for a push that only adds, and for a dry run. As git does, a
/// long option may be cut short (`--del`), and short ones come in a bundle (`-uf`).
pub(super) fn push_loss(args: &[String]) -> Option<Loss> {
    let mut loss = None;
    // As the last of `--dry-run` and `--no-dry-run` says.
    let mut dry = false;
    let mut names = false;
    let mut at = 0;
    while at < args.len() {
        let word = args[at].as_str();
        at += 1;
        let cut = |whole: &str, least: usize| word.len() >= least && whole.starts_with(word);
        let found = if names || !word.starts_with('-') {
            match word.strip_prefix('+') {
                Some(_) => Some(Loss::Overwrites),
                // `:` alone is git's word for the branches both sides have.
                None => (word.len() > 1 && word.starts_with(':')).then_some(Loss::Deletes),
            }
        } else if word == "--" {
            names = true;
            None
        } else if cut("--dry-run", 4) {
            dry = true;
            None
        } else if cut("--no-dry-run", 8) {
            dry = false;
            None
        } else if cut("--delete", 4) || cut("--mirror", 3) || cut("--prune", 5) {
            Some(Loss::Deletes)
        } else if word.starts_with("--force") && !word.starts_with("--force-if") {
            Some(Loss::Overwrites)
        } else if word.starts_with("--") {
            let valued = ["--push-option", "--repo", "--receive-pack", "--exec"];
            at += usize::from(valued.contains(&word));
            None
        } else {
            let mut found = None;
            for (place, flag) in word.char_indices().skip(1) {
                match flag {
                    'n' => dry = true,
                    'f' => found = found.or(Some(Loss::Overwrites)),
                    'd' => found = Some(Loss::Deletes),
                    // Its value is the rest of the word, or the next one.
                    'o' => {
                        at += usize::from(place + 1 == word.len());
                        break;
                    }
                    _ => {}
                }
            }
            found
        };
        if found == Some(Loss::Deletes) || loss.is_none() {
            loss = found.or(loss);
        }
    }
    if dry {
        return None;
    }
    loss
}

/// Whether `git <sub> <args>` changes the repository it works in: its working tree, its index, its HEAD,
/// its branches, tags or stash, or its worktrees. Reading (`status`, `log`, `diff`, `show`, `rev-parse`,
/// `branch --list`, `stash list`, `worktree list`) does not.
pub(super) fn mutates(sub: &str, args: &[String]) -> bool {
    match sub.to_ascii_lowercase().as_str() {
        "checkout" | "switch" | "restore" | "merge" | "rebase" | "reset" | "commit" | "pull"
        | "cherry-pick" | "revert" | "am" | "apply" | "add" | "rm" | "mv" | "clean"
        | "update-ref" | "read-tree" | "checkout-index" | "sparse-checkout" | "bisect"
        | "filter-branch" => true,
        "stash" => !matches!(action(args), Some("list" | "show")),
        "worktree" => matches!(
            action(args),
            Some("add" | "remove" | "prune" | "move" | "lock" | "unlock" | "repair")
        ),
        "branch" => names_a_ref(
            args,
            &[
                "-d",
                "-D",
                "--delete",
                "-m",
                "-M",
                "--move",
                "-c",
                "-C",
                "--copy",
                "-f",
                "--force",
                "-u",
                "--set-upstream-to",
                "--unset-upstream",
                "--edit-description",
                "-t",
                "--track",
            ],
            &[
                "--list",
                "-l",
                "-a",
                "--all",
                "-r",
                "--remotes",
                "--show-current",
            ],
            &[
                "--contains",
                "--no-contains",
                "--merged",
                "--no-merged",
                "--points-at",
                "--format",
                "--sort",
                "--abbrev",
                "--column",
            ],
        ),
        "tag" => names_a_ref(
            args,
            &[
                "-d", "--delete", "-f", "--force", "-a", "-s", "-m", "-F", "-u",
            ],
            &["--list", "-l", "-n", "-v", "--verify"],
            &[
                "--contains",
                "--no-contains",
                "--merged",
                "--no-merged",
                "--points-at",
                "--format",
                "--sort",
                "--column",
            ],
        ),
        "symbolic-ref" => {
            action(args).is_some() && args.iter().filter(|a| !a.starts_with('-')).count() >= 2
        }
        "submodule" => !matches!(action(args), None | Some("status" | "summary" | "foreach")),
        _ => false,
    }
}
