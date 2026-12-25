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

/// Whether `git <sub> <args>` throws away work that is in no commit: changes of the working tree or the index, files git
/// does not know, a stash. In doubt, yes: a `checkout` that names files is one.
pub(super) fn discards(sub: &str, args: &[String]) -> bool {
    let named = args.iter().filter(|arg| !arg.starts_with('-')).count();
    match sub.to_ascii_lowercase().as_str() {
        "reset" => has(args, &["--hard", "--merge"]),
        "checkout" => {
            let makes = has(args, &["-b", "-B", "--orphan"]);
            has(args, &["-f", "--force", "--", "--pathspec-from-file"])
                || (!makes && named >= 2)
                || args.iter().any(|arg| {
                    !arg.starts_with('-')
                        && (arg == "."
                            || arg.starts_with("./")
                            || arg.starts_with("../")
                            || arg.starts_with(":/")
                            || arg.starts_with(":(")
                            || arg.ends_with('/')
                            || arg.contains(['*', '\\']))
                })
        }
        "switch" => has(args, &["-f", "--force", "--discard-changes"]),
        "restore" => !has(args, &["-S", "--staged"]) || has(args, &["-W", "--worktree"]),
        "stash" => matches!(action(args), Some("drop" | "clear")),
        "clean" => !has(args, &["-n", "--dry-run"]),
        "rm" => has(args, &["-f", "--force"]),
        "checkout-index" | "read-tree" => true,
        _ => false,
    }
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

#[cfg(test)]
mod tests {
    use super::*;

    fn words(line: &str) -> Vec<String> {
        line.split_whitespace().map(str::to_string).collect()
    }

    #[test]
    fn what_throws_away_work_that_is_in_no_commit() {
        let throws = |line: &str| {
            let args = words(line);
            let call = git_call(&args).expect("a subcommand");
            discards(call.sub, call.args)
        };
        for line in [
            "reset --hard",
            "reset --hard HEAD~1",
            "-C D:/x reset --hard",
            "checkout .",
            "checkout -- a.txt",
            "checkout -f main",
            "checkout HEAD a.txt",
            "checkout src/",
            "switch --discard-changes main",
            "switch -f main",
            "restore a.txt",
            "restore -SW a.txt",
            "restore --staged --worktree a.txt",
            "stash drop",
            "stash clear",
            "clean -f",
            "clean -fd",
            "rm -rf src",
        ] {
            assert!(throws(line), "{line}");
        }
        for line in [
            "reset",
            "reset --soft HEAD~1",
            "checkout main",
            "checkout -b topic",
            "checkout -b topic origin/main",
            "switch main",
            "switch -c topic",
            "restore --staged a.txt",
            "stash",
            "stash pop",
            "stash list",
            "clean -nd",
            "rm --cached a.txt",
            "status",
            "commit -m x",
        ] {
            assert!(!throws(line), "{line}");
        }
    }

    fn call(line: &str) -> (Vec<String>, bool) {
        let args = words(line);
        let found = git_call(&args).expect("a subcommand");
        let changes = mutates(found.sub, found.args);
        (words(found.sub), changes)
    }

    #[test]
    fn the_options_before_the_subcommand_are_read() {
        let args =
            words("-C ../a -c core.x=1 -C b --git-dir=/g --work-tree /w --no-pager checkout main");
        let found = git_call(&args).unwrap();
        assert_eq!(found.dirs, vec!["../a", "b"]);
        assert_eq!(found.git_dir, Some("/g"));
        assert_eq!(found.work_tree, Some("/w"));
        assert_eq!((found.sub, found.args), ("checkout", &args[11..]));
        assert_eq!(git_call(&words("--version")), None);
        assert_eq!(git_call(&words("-C")), None);
    }

    #[test]
    fn the_folder_of_a_new_worktree_is_told_from_the_options_around_it() {
        let path = |line: &str| {
            let args = words(line);
            new_worktree(&git_call(&args).unwrap()).map(str::to_string)
        };
        for line in [
            "worktree add ../w",
            "worktree add ../w main",
            "worktree add -b x ../w main",
            "worktree add -bx ../w",
            "worktree add -B x --force --lock --reason why ../w",
            "worktree add --reason=why --no-checkout ../w",
            "worktree add -- ../w",
            "-C a worktree add --detach ../w abc",
        ] {
            assert_eq!(path(line).as_deref(), Some("../w"), "{line}");
        }
        for line in [
            "worktree add",
            "worktree add -b x",
            "worktree add --unheard-of y ../w",
            "worktree list",
            "worktree remove ../w",
            "worktree move a ../w",
            "add ../w",
        ] {
            assert_eq!(path(line), None, "{line}");
        }
    }

    #[test]
    fn a_push_that_takes_something_away_is_told_from_one_that_adds() {
        let loss = |line: &str| push_loss(&words(line));
        for line in [
            "--force",
            "-f origin main",
            "origin main -f",
            "-uf origin main",
            "--force-with-lease",
            "--force-with-lease=main:abc origin main",
            "origin +main",
            "origin +main:main",
            "origin HEAD:x +HEAD:y",
            "-- origin +main",
            "--tags --force",
        ] {
            assert_eq!(loss(line), Some(Loss::Overwrites), "{line}");
        }
        for line in [
            "origin --delete x",
            "--del origin x",
            "-d origin x",
            "origin :x",
            "origin :refs/tags/v1",
            "origin main :x",
            "--mirror origin",
            "--prune origin",
            "--force origin :x",
        ] {
            assert_eq!(loss(line), Some(Loss::Deletes), "{line}");
        }
        for line in [
            "",
            "origin main",
            "-u origin main",
            "origin HEAD:refs/heads/x",
            "origin :",
            "--follow-tags",
            "--force-if-includes origin main",
            "--no-force-with-lease origin main",
            "--progress origin main",
            "-o force origin main",
            "-ofd origin main",
            "--push-option :x origin main",
            "--repo --force-me main",
            "--dry-run --force origin main",
            "--force -n origin main",
            "--no-dry-run --dry-run --force origin main",
            "origin fix/force-delete",
        ] {
            assert_eq!(loss(line), None, "{line}");
        }
    }

    #[test]
    fn what_changes_the_repository_is_told_from_what_only_reads_it() {
        for line in [
            "checkout main",
            "switch -c x",
            "restore .",
            "merge x",
            "rebase main",
            "reset --hard",
            "commit -am x",
            "pull",
            "cherry-pick abc",
            "revert abc",
            "am x.patch",
            "apply x.patch",
            "add -A",
            "rm -r x",
            "mv a b",
            "clean -fdx",
            "stash",
            "stash push -m x",
            "stash pop",
            "stash drop",
            "stash clear",
            "branch -D x",
            "branch -d x",
            "branch -fD x",
            "branch -m old new",
            "branch -M x",
            "branch -c a b",
            "branch -f x HEAD",
            "branch newname",
            "branch newname main",
            "branch --set-upstream-to=origin/x",
            "branch -u origin/x",
            "branch --unset-upstream",
            "branch --delete x",
            "worktree add ../w",
            "worktree remove w",
            "worktree prune",
            "worktree move a b",
            "worktree lock w",
            "tag v1",
            "tag -a v1 -m x",
            "tag -d v1",
            "tag -f v1",
            "update-ref -d refs/heads/x",
            "symbolic-ref HEAD refs/heads/x",
            "submodule update --init",
            "bisect start",
            "CHECKOUT main",
        ] {
            assert!(call(line).1, "{line} changes the repository");
        }
        for line in [
            "status",
            "status -sb",
            "log --oneline -5",
            "diff HEAD~1",
            "show HEAD",
            "rev-parse --show-toplevel",
            "rev-list --count HEAD",
            "branch",
            "branch --list",
            "branch -l",
            "branch --list dummyplane/*",
            "branch -a",
            "branch -r",
            "branch -vv",
            "branch --show-current",
            "branch --contains abc",
            "branch --merged main",
            "branch --no-merged main",
            "branch --format=%(refname)",
            "branch -a --contains abc",
            "tag",
            "tag -l",
            "tag --list v*",
            "tag --contains abc",
            "stash list",
            "stash show -p",
            "worktree list",
            "worktree list --porcelain",
            "ls-files",
            "cat-file -p HEAD",
            "blame x",
            "grep foo",
            "for-each-ref refs/heads",
            "merge-base a b",
            "remote -v",
            "config --get user.name",
            "fetch",
            "describe --tags",
            "symbolic-ref HEAD",
            "submodule status",
            "reflog",
            "help",
        ] {
            assert!(!call(line).1, "{line} only reads");
        }
    }
}
