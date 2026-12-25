//! The commands beside `rm` that delete a tree, judged as `rm -rf` of what they take:
//!
//! - `robocopy <from> <to> /MIR` (or `/PURGE`) takes what is in `<to>`; `/MOVE` and `/MOV` take what is in `<from>`.
//! - `rsync --delete` (and `--del`, `--delete-before`, `-after`, `-during`, `-delay`, `-excluded`) takes what is in
//!   its destination; `--remove-source-files` what is in its sources. A remote place is not this PC's.
//! - `git clean` (but `-n`) takes what is in the worktree it works in (`-C`, `--work-tree`, the folder it is in).
//! - `wsl …`, `wsl -e …`, `wsl -- …`: the command it runs, in Linux, where `/mnt/c/x` is `C:\x`.
//! - `rimraf`, `del-cli`, `rm-cli` take their paths; `shx rm` is `rm`; and so are they through `npx`, `bunx`, `pnpm dlx`,
//!   `pnpm exec`, `yarn dlx`, `npm exec` and the like.
//!
//! Under Full auto only, inline code given to an interpreter (`node -e`, `python -c`, `perl -e`, `ruby -e`) that names a
//! delete function is judged by the path it gives that function, written as a plain string; one it cannot read is
//! refused. So are a .NET delete call of PowerShell whose path is not read, and any `-EncodedCommand`.

use super::git::GitCall;
use super::shell::{assignment, command_name};
use super::{Cx, Guard, Resolved, Run, Shell, Verdict};

/// The tools that delete the paths they are given, trees and all.
const DELETERS: [&str; 4] = ["rimraf", "del-cli", "rm-cli", "shx"];

/// What a package runner runs: words of a command, or a script for a shell; and the folder it runs in when it is told
/// one.
pub(super) struct Runner {
    pub runs: Runs,
    pub dir: Option<String>,
}

pub(super) enum Runs {
    Words(Vec<String>),
    Script(String),
}

/// `<place>/*`: what a tool that empties a folder takes.
fn within(place: &str) -> String {
    format!("{}/*", place.trim_end_matches(['/', '\\']))
}

/// A switch of `robocopy` (`/MIR`, `//purge`, `/R:3`), in lower case, without its value.
fn robocopy_switch(arg: &str) -> Option<String> {
    let rest = arg.strip_prefix('/')?;
    let rest = rest.strip_prefix('/').unwrap_or(rest);
    let name = rest.split(':').next().unwrap_or_default();
    (!name.is_empty() && name.bytes().all(|b| b.is_ascii_alphanumeric()))
        .then(|| name.to_ascii_lowercase())
}

/// The options of `rsync` that take the next word as their value.
const RSYNC_VALUED: [&str; 40] = [
    "rsh",
    "filter",
    "exclude",
    "include",
    "exclude-from",
    "include-from",
    "files-from",
    "backup-dir",
    "suffix",
    "temp-dir",
    "log-file",
    "log-file-format",
    "chmod",
    "chown",
    "usermap",
    "groupmap",
    "port",
    "password-file",
    "partial-dir",
    "compare-dest",
    "copy-dest",
    "link-dest",
    "timeout",
    "contimeout",
    "bwlimit",
    "remote-option",
    "out-format",
    "max-size",
    "min-size",
    "max-delete",
    "modify-window",
    "iconv",
    "info",
    "debug",
    "block-size",
    "rsync-path",
    "sockopts",
    "compress-level",
    "address",
    "write-batch",
];

/// Whether an `rsync` place is on this PC: not `host:path`, `host::module` or `rsync://` (a drive's `D:` is).
fn local_place(place: &str) -> bool {
    if place.starts_with("rsync://") {
        return false;
    }
    match place.find(':') {
        None => true,
        Some(1) => place.as_bytes()[0].is_ascii_alphabetic() && !place[2..].starts_with(':'),
        Some(_) => false,
    }
}

/// A package's name without the version it is asked at (`rimraf@5`, `@scope/tool@1.2`).
fn without_version(word: &str) -> String {
    let from = usize::from(word.starts_with('@'));
    match word[from..].find('@') {
        Some(at) => word[..from + at].to_string(),
        None => word.to_string(),
    }
}

/// What a package runner (`npx`, `bunx`, `pnpm dlx`, `pnpm exec`, `yarn dlx`, `npm exec`; `pnpm` and `yarn` with a tool
/// that deletes) runs. None for anything else (`pnpm install`, `npm run build`).
pub(super) fn package_run(name: &str, args: &[String]) -> Option<Runner> {
    let name = [".cmd", ".ps1", ".bat"]
        .iter()
        .find_map(|end| name.strip_suffix(end))
        .unwrap_or(name);
    let mut dir = None;
    let runs = match name {
        "npx" | "bunx" | "pnpx" => exec_words(args, false)?,
        "bun" if args.first().is_some_and(|arg| arg == "x") => exec_words(&args[1..], false)?,
        "npm" | "pnpm" | "yarn" => {
            // The runner's own options before what it is told to do.
            let mut at = 0;
            while let Some(arg) = args.get(at) {
                let valued = match name {
                    "npm" => matches!(arg.as_str(), "--prefix" | "-w" | "--workspace"),
                    "pnpm" => matches!(arg.as_str(), "-C" | "--dir" | "-F" | "--filter"),
                    _ => arg == "--cwd",
                };
                if valued {
                    if matches!(arg.as_str(), "--prefix" | "-C" | "--dir" | "--cwd") {
                        dir = args.get(at + 1).cloned();
                    }
                    at += 2;
                } else if let Some(value) = ["--prefix=", "--dir=", "--cwd="]
                    .iter()
                    .find_map(|flag| arg.strip_prefix(flag))
                {
                    dir = Some(value.to_string());
                    at += 1;
                } else if arg.starts_with('-') {
                    at += 1;
                } else {
                    break;
                }
            }
            let sub = args.get(at)?.as_str();
            let rest = &args[at + 1..];
            match (name, sub) {
                ("npm", "exec" | "x") | ("yarn", "dlx") => exec_words(rest, false)?,
                ("pnpm", "dlx" | "exec") => exec_words(rest, true)?,
                ("yarn", "exec") => Runs::Script(rest.join(" ")),
                ("pnpm" | "yarn", "run")
                    if rest
                        .first()
                        .is_some_and(|tool| DELETERS.contains(&command_name(tool).as_str())) =>
                {
                    Runs::Words(rest.to_vec())
                }
                ("pnpm" | "yarn", tool) if DELETERS.contains(&command_name(tool).as_str()) => {
                    Runs::Words(args[at..].to_vec())
                }
                _ => return None,
            }
        }
        _ => return None,
    };
    Some(Runner { runs, dir })
}

/// What follows `npx` and its like: its options, then the command. `shell_mode`: `-c` makes the rest a script (`pnpm
/// exec -c`), else `-c` gives the script (`npx -c '…'`).
fn exec_words(args: &[String], shell_mode: bool) -> Option<Runs> {
    let mut at = 0;
    while let Some(arg) = args.get(at) {
        match arg.as_str() {
            "--" => {
                at += 1;
                break;
            }
            "-c" | "--shell-mode" if shell_mode => {
                return Some(Runs::Script(args[at + 1..].join(" ")));
            }
            "-c" | "--call" => return args.get(at + 1).cloned().map(Runs::Script),
            "-p" | "--package" | "--filter" | "-F" | "--resume-from" | "--reporter" => at += 2,
            arg if arg.starts_with("--call=") => {
                return Some(Runs::Script(arg["--call=".len()..].to_string()));
            }
            arg if arg.starts_with('-') => at += 1,
            _ => break,
        }
    }
    let first = args.get(at)?;
    let mut words = vec![without_version(first)];
    words.extend_from_slice(&args[at + 1..]);
    Some(Runs::Words(words))
}

/// The language of an interpreter that runs inline code, by its name.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Lang {
    Js,
    Python,
    Perl,
    Ruby,
}

fn lang_of(name: &str) -> Option<Lang> {
    match name {
        "node" | "nodejs" | "deno" | "bun" => Some(Lang::Js),
        "perl" => Some(Lang::Perl),
        "ruby" => Some(Lang::Ruby),
        _ if name == "py"
            || name.starts_with("python")
            || name.starts_with("pypy")
            || name == "pythonw" =>
        {
            Some(Lang::Python)
        }
        _ => None,
    }
}

/// The inline code an interpreter is given (`-e`, `--eval`, `-p`, `-c`, `deno eval`), each piece of it.
fn inline_pieces(lang: Lang, name: &str, args: &[String]) -> Vec<String> {
    let mut pieces = Vec::new();
    let mut at = 0;
    if name == "deno" {
        if args.first().is_none_or(|sub| sub != "eval") {
            return pieces;
        }
        at = 1;
    }
    while let Some(arg) = args.get(at) {
        at += 1;
        let short = arg.starts_with('-') && !arg.starts_with("--") && arg.len() > 1;
        match lang {
            Lang::Js => {
                if let Some(code) = ["--eval=", "--print="]
                    .iter()
                    .find_map(|flag| arg.strip_prefix(flag))
                {
                    pieces.push(code.to_string());
                } else if matches!(arg.as_str(), "-e" | "--eval" | "-p" | "--print" | "-pe")
                    || (name == "deno" && !arg.starts_with('-'))
                {
                    let code = if arg.starts_with('-') {
                        args.get(at).inspect(|_| at += 1)
                    } else {
                        Some(arg)
                    };
                    pieces.extend(code.cloned());
                    if name == "deno" {
                        break;
                    }
                } else if !arg.starts_with('-') {
                    break;
                }
            }
            Lang::Python => {
                // `-c` ends the options; `-m` and a script's name end them too.
                if short && arg.ends_with('c') && arg[1..].bytes().all(|b| b.is_ascii_alphabetic())
                {
                    pieces.extend(args.get(at).cloned());
                    break;
                }
                if !short || arg.contains('m') {
                    break;
                }
                // `-W` and `-X` take a value.
                if matches!(arg.as_str(), "-W" | "-X") {
                    at += 1;
                }
            }
            Lang::Perl | Lang::Ruby => {
                // `-e`, `-E` (Perl) and the bundles that end with one (`-le`, `-ne`); `-M…`, `-r…` hold their value.
                let ends = arg.ends_with('e') || (lang == Lang::Perl && arg.ends_with('E'));
                let bundle = short
                    && !arg.starts_with("-M")
                    && !arg.starts_with("-m")
                    && !arg.starts_with("-r")
                    && !arg.starts_with("-I");
                if bundle && ends {
                    pieces.extend(args.get(at).cloned());
                    at += 1;
                } else if !arg.starts_with('-') {
                    break;
                }
            }
        }
    }
    pieces
}

/// The functions of each language that delete files or trees.
fn deleters_of(lang: Lang) -> &'static [&'static str] {
    match lang {
        Lang::Js => &[
            "rmSync",
            "rmdirSync",
            "unlinkSync",
            "rm",
            "rmdir",
            "unlink",
            "rimraf",
            "rimrafSync",
            "removeSync",
            "remove",
            "emptyDir",
            "emptyDirSync",
            "deleteSync",
            "deleteAsync",
        ],
        Lang::Python => &["rmtree", "remove", "unlink", "rmdir", "removedirs"],
        Lang::Perl => &["rmtree", "remove_tree", "unlink", "rmdir"],
        Lang::Ruby => &[
            "rm_rf",
            "rm_r",
            "rm_f",
            "rm",
            "rmdir",
            "rmtree",
            "remove_dir",
            "remove_entry",
            "remove_entry_secure",
            "remove",
            "delete",
            "unlink",
        ],
    }
}

fn is_ident(c: char) -> bool {
    c.is_alphanumeric() || c == '_' || c == '$'
}

/// The paths a piece of inline code gives the delete functions it names, each written as a plain string: `Err` when one
/// of them is not (a variable, an argument of the command, a string built at run time, a name that is not called).
fn delete_paths(lang: Lang, code: &str) -> Result<Vec<String>, ()> {
    let mut paths = Vec::new();
    for name in deleters_of(lang) {
        let mut from = 0;
        while let Some(found) = code[from..].find(name) {
            let start = from + found;
            let end = start + name.len();
            from = end;
            let before = code[..start].chars().next_back();
            let after = code[end..].chars().next();
            if before.is_some_and(is_ident) || after.is_some_and(is_ident) {
                continue;
            }
            let rest = code[end..].trim_start();
            let rest = match rest.strip_prefix('(') {
                Some(inside) => inside.trim_start(),
                // Perl and Ruby call without parentheses.
                None if matches!(lang, Lang::Perl | Lang::Ruby) => rest,
                None => return Err(()),
            };
            let (path, tail) = literal(lang, rest).ok_or(())?;
            let next = tail.trim_start().chars().next();
            if !next.is_none_or(|c| matches!(c, ',' | ')' | ';' | '\n')) {
                return Err(());
            }
            paths.push(path);
        }
    }
    Ok(paths)
}

/// A string written out at the start of `text`, and what follows it: none for one that is built when the code runs
/// (interpolation, an escape that is not a path's), or that the guard would read as something else (`$`, `%`).
fn literal(lang: Lang, text: &str) -> Option<(String, &str)> {
    let mut raw = false;
    let mut text = text;
    if lang == Lang::Python {
        let prefix = text
            .find(['\'', '"'])
            .filter(|at| *at <= 2)
            .map_or("", |at| &text[..at]);
        if prefix.to_ascii_lowercase().contains('f')
            || !prefix.chars().all(|c| "rRbBuU".contains(c))
        {
            return None;
        }
        raw = prefix.contains(['r', 'R']);
        text = &text[prefix.len()..];
    }
    let quote = text.chars().next()?;
    let quotes: &[char] = if lang == Lang::Js {
        &['\'', '"', '`']
    } else {
        &['\'', '"']
    };
    if !quotes.contains(&quote) || text[1..].starts_with([quote, quote]) {
        return None;
    }
    let mut value = String::new();
    let mut chars = text[1..].char_indices();
    while let Some((at, c)) = chars.next() {
        match c {
            '\\' => {
                let (_, next) = chars.next()?;
                if raw {
                    value.push('\\');
                    value.push(next);
                } else if next == '\\' || next == quote || next == '/' {
                    value.push(next);
                } else {
                    return None;
                }
            }
            c if c == quote => {
                let value = Some(value)
                    .filter(|value| !value.trim().is_empty() && !value.contains(['$', '%', '`']))?;
                return Some((value, &text[1 + at + 1..]));
            }
            // Interpolation: `${…}`, Ruby's `#{…}`, Perl's `@x` in double quotes.
            '{' if value.ends_with(['$', '#']) => return None,
            '@' if lang == Lang::Perl && quote == '"' => return None,
            c => value.push(c),
        }
    }
    None
}

/// The words of PowerShell that call a .NET delete: `[IO.Directory]::Delete(…)` and `[IO.File]::Delete(…)` are read
/// (`dotnet_delete`); any other (`.Delete(`, `DeleteDirectory(`, a type held in a variable) is not.
fn unread_dotnet(word: &str) -> bool {
    let lower = word.to_ascii_lowercase();
    let calls = [".delete(", "::delete(", "deletedirectory(", "deletefile("]
        .iter()
        .any(|call| lower.contains(call));
    let read = lower.starts_with('[')
        && (lower.contains("directory]::delete(") || lower.contains("file]::delete("))
        && lower.matches("delete").count() == 1;
    calls && !read
}

/// Whether `powershell` is given an encoded command.
fn encoded(args: &[String]) -> bool {
    args.iter().any(|arg| {
        let flag = arg.to_ascii_lowercase();
        let flag = flag.split(':').next().unwrap_or_default();
        flag.len() >= 2 && flag.starts_with('-') && "-encodedcommand".starts_with(flag)
            || flag == "-ec"
    })
}

impl Guard {
    /// `robocopy <from> <to> /MIR`: what is in `<to>` goes; `/MOVE`: what is in `<from>`.
    pub(super) fn robocopy(&self, shell: Shell, args: &[String], cx: &Cx, run: &mut Run) {
        let mut places = Vec::new();
        let (mut mirror, mut moves) = (false, false);
        for arg in args {
            match robocopy_switch(arg) {
                Some(switch) => {
                    mirror |= matches!(switch.as_str(), "mir" | "purge");
                    moves |= matches!(switch.as_str(), "move" | "mov");
                }
                None => places.push(arg.as_str()),
            }
        }
        let mut targets = Vec::new();
        if mirror && let Some(to) = places.get(1) {
            targets.push(within(to));
        }
        if moves && let Some(from) = places.first() {
            targets.push(within(from));
        }
        self.judge(shell, true, &targets, cx, run);
    }

    /// `rsync --delete … <to>`: what is in `<to>` goes; `--remove-source-files`: what is in its sources.
    pub(super) fn rsync(&self, shell: Shell, args: &[String], cx: &Cx, run: &mut Run) {
        let mut places = Vec::new();
        let (mut delete, mut sources) = (false, false);
        let mut options = true;
        let mut at = 0;
        while let Some(arg) = args.get(at) {
            at += 1;
            if options && arg == "--" {
                options = false;
            } else if options && let Some(long) = arg.strip_prefix("--") {
                let (name, valued) = match long.split_once('=') {
                    Some((name, _)) => (name, true),
                    None => (long, false),
                };
                delete |= name == "del" || name.starts_with("delete");
                sources |= name == "remove-source-files";
                if !valued && RSYNC_VALUED.contains(&name) {
                    at += 1;
                }
            } else if options && arg.starts_with('-') && arg.len() > 1 {
                // `-e`, `-f`, `-T`, `-B` and `-M` take a value: the rest of the word, or the next one.
                if let Some(letter) = arg[1..].find(['e', 'f', 'T', 'B', 'M'])
                    && letter + 2 == arg.len()
                {
                    at += 1;
                }
            } else {
                places.push(arg.as_str());
            }
        }
        let Some((to, from)) = places.split_last().filter(|_| places.len() >= 2) else {
            return;
        };
        let mut targets = Vec::new();
        if delete && local_place(to) {
            targets.push(within(to));
        }
        if sources {
            targets.extend(
                from.iter()
                    .filter(|from| local_place(from))
                    .map(|from| within(from)),
            );
        }
        self.judge(shell, true, &targets, cx, run);
    }

    /// `git clean`: what is in the worktree it works in goes, unless it only says what would (`-n`).
    pub(super) fn git_clean(
        &self,
        shell: Shell,
        before: &[String],
        call: &GitCall,
        cx: &Cx,
        run: &mut Run,
    ) {
        if call.sub != "clean" {
            return;
        }
        let dry = call.args.iter().any(|arg| {
            arg == "--dry-run"
                || (arg.starts_with('-') && !arg.starts_with("--") && arg.contains('n'))
        });
        if dry {
            return;
        }
        let place = |text: &str, base: Option<&str>| match self.resolve_in(text, base, &cx.vars) {
            Resolved::Path { path, glob: false } => Some(path),
            _ => None,
        };
        let mut dir = cx.cwd.clone();
        for each in &call.dirs {
            dir = place(each, dir.as_deref());
        }
        let work_tree = call.work_tree.or_else(|| {
            before.iter().find_map(|word| match assignment(word) {
                Some(("GIT_WORK_TREE", value)) => Some(value),
                _ => None,
            })
        });
        if let Some(work_tree) = work_tree {
            dir = place(work_tree, dir.as_deref());
        }
        // A worktree nothing tells is judged as a delete whose target cannot be worked out.
        let mut there = cx.child();
        there.cwd = dir;
        run.spares_ignored = !call
            .args
            .iter()
            .any(|arg| arg.starts_with('-') && !arg.starts_with("--") && arg.contains(['x', 'X']));
        self.judge(shell, true, &["*".to_string()], &there, run);
        run.spares_ignored = false;
    }

    /// `wsl …`: the command it runs, as Bash reads it, from the folder it starts in.
    pub(super) fn wsl(&self, args: &[String], cx: &Cx, depth: u8, run: &mut Run) {
        let mut there = cx.child();
        let mut at = 0;
        while let Some(arg) = args.get(at) {
            at += 1;
            match arg.as_str() {
                "-d" | "--distribution" | "-u" | "--user" | "--shell-type" => at += 1,
                "--system" => {}
                "--cd" => {
                    there.cwd = args.get(at).and_then(|folder| {
                        if folder.starts_with('~') {
                            return None;
                        }
                        match self.resolve_in(folder, cx.cwd.as_deref(), &cx.vars) {
                            Resolved::Path { path, glob: false } => Some(path),
                            _ => None,
                        }
                    });
                    at += 1;
                }
                "-e" | "--exec" => {
                    self.command(
                        Shell::Bash,
                        &args[at..],
                        None,
                        &mut there,
                        depth + 1,
                        false,
                        run,
                    );
                    return;
                }
                "--" => {
                    self.scan(
                        Shell::Bash,
                        &args[at..].join(" "),
                        &mut there,
                        depth + 1,
                        run,
                    );
                    return;
                }
                // `--list`, `--install` and the rest manage WSL itself.
                arg if arg.starts_with('-') => return,
                _ => {
                    self.scan(
                        Shell::Bash,
                        &args[at - 1..].join(" "),
                        &mut there,
                        depth + 1,
                        run,
                    );
                    return;
                }
            }
        }
    }

    /// `rimraf <paths>`, `del-cli <paths>`, `rm-cli <paths>`: each goes, tree and all.
    pub(super) fn deleter(&self, shell: Shell, args: &[String], cx: &Cx, run: &mut Run) {
        let mut targets = Vec::new();
        let mut options = true;
        for arg in args {
            if options && arg == "--" {
                options = false;
            } else if options && arg.starts_with('-') && arg.len() > 1 {
                if matches!(arg.as_str(), "--dry-run" | "-d") {
                    return;
                }
            } else {
                targets.push(arg.clone());
            }
        }
        self.judge(shell, true, &targets, cx, run);
    }

    /// What a package runner runs (`npx rimraf dist`), read as that command, in the folder it is told to run in.
    #[allow(clippy::too_many_arguments)]
    pub(super) fn package_runner(
        &self,
        shell: Shell,
        runner: Runner,
        cx: &Cx,
        depth: u8,
        reach: bool,
        run: &mut Run,
    ) {
        let mut there = cx.child();
        if let Some(dir) = runner.dir {
            there.cwd = match self.resolve_in(&dir, cx.cwd.as_deref(), &cx.vars) {
                Resolved::Path { path, glob: false } => Some(path),
                _ => None,
            };
        }
        match runner.runs {
            Runs::Words(words) => {
                self.command(shell, &words, None, &mut there, depth + 1, reach, run)
            }
            Runs::Script(script) => self.scan(Shell::Bash, &script, &mut there, depth + 1, run),
        }
    }

    /// Under Full auto: the inline code of an interpreter, a .NET delete of PowerShell, an encoded command.
    pub(super) fn inline_code(
        &self,
        shell: Shell,
        name: &str,
        words: &[String],
        cx: &Cx,
        run: &mut Run,
    ) {
        let args = words.get(1..).unwrap_or_default();
        if matches!(name, "powershell" | "pwsh") && encoded(args) {
            run.found.add(refused(
                "it runs an encoded PowerShell command, which Full auto does not run unread. Do not retry it: run the command as plain text (-Command)",
            ));
            return;
        }
        if shell == Shell::PowerShell && words.iter().any(|word| unread_dotnet(word)) {
            run.found.add(refused(
                "it calls a .NET delete whose path could not be read before it runs, and Full auto runs only the deletes it can check. Do not retry it as it is: delete with Remove-Item and the path written out in full",
            ));
            return;
        }
        let Some(lang) = lang_of(name) else { return };
        for piece in inline_pieces(lang, name, args) {
            match delete_paths(lang, &piece) {
                Ok(paths) => self.judge(shell, true, &paths, cx, run),
                Err(()) => {
                    run.found.add(refused(&format!(
                        "the code it gives `{name}` deletes something whose path could not be read before it runs, and Full auto runs only the deletes it can check. Do not retry it as it is: delete with rm or Remove-Item and the path written out in full, or write the path in the code as a plain string"
                    )));
                    return;
                }
            }
        }
    }
}

fn refused(why: &str) -> Verdict {
    Verdict {
        deny: true,
        reason: format!("In dummyPlane, this command was stopped: {why}."),
    }
}
