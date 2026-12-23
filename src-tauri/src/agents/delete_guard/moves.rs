//! Under Full auto, the moves and renames of a command (`mv`, PowerShell's `Move-Item` and `Rename-Item`, cmd's `move`
//! and `ren`, `git worktree move`, and the archivers that remove what they take: `zip -m`, `7z -sdel`,
//! `tar --remove-files`): what each takes and where it puts it, so that what is inside a place kept whole
//! does not leave it to be deleted from elsewhere (`full_auto::tree::check_move`). `robocopy /MOVE` and
//! `rsync --remove-source-files` are judged as deletes of their sources already (`tools`).

use super::git::git_call;
use super::{Cx, Guard, Resolved, Shell};

/// What a move names: its sources, and where they go (`None`: into the folder each is in, a rename).
#[derive(Debug, PartialEq, Eq)]
pub(super) struct Move {
    pub from: Vec<String>,
    pub to: Option<String>,
}

/// `mv [options] <from>... <to>`, `mv -t <to> <from>...`.
pub(super) fn bash_mv(args: &[String]) -> Move {
    let (mut target, mut names, mut options) = (None, Vec::new(), true);
    let mut at = 0;
    while let Some(arg) = args.get(at) {
        if options && arg == "--" {
            options = false;
        } else if options && (arg == "-t" || arg == "--target-directory") {
            target = args.get(at + 1).cloned();
            at += 1;
        } else if options && let Some(to) = arg.strip_prefix("--target-directory=") {
            target = Some(to.to_string());
        } else if options && (arg == "-S" || arg == "--suffix") {
            at += 1;
        } else if options && arg.starts_with('-') && arg.len() > 1 {
            if !arg.starts_with("--")
                && let Some(at_t) = arg.find('t')
                && at_t + 1 < arg.len()
            {
                target = Some(arg[at_t + 1..].to_string());
            }
        } else {
            names.push(arg.clone());
        }
        at += 1;
    }
    if target.is_none() {
        target = names.pop();
    }
    Move {
        from: names,
        to: target,
    }
}

/// PowerShell's `Move-Item` (`rename`: `Rename-Item`, whose second place is a new name in the same folder).
pub(super) fn ps_move(args: &[String], rename: bool) -> Move {
    let (mut from, mut to, mut positional) = (Vec::new(), None, 0);
    let mut at = 0;
    while let Some(arg) = args.get(at) {
        if arg.starts_with('-') && arg.len() > 1 {
            let (name, inline) = match arg.split_once(':') {
                Some((name, value)) => (name.to_ascii_lowercase(), Some(value.to_string())),
                None => (arg.to_ascii_lowercase(), None),
            };
            let mut value = || {
                inline.clone().or_else(|| {
                    at += 1;
                    args.get(at).cloned()
                })
            };
            let is = |full: &str, least: usize| name.len() > least && full.starts_with(&name[..]);
            if is("-literalpath", 1) || (is("-path", 1) && !name.starts_with("-pas")) {
                from.extend(value().into_iter().flat_map(split_list));
            } else if (!rename && is("-destination", 1) && !name.starts_with("-deb"))
                || (rename && is("-newname", 1))
            {
                to = value();
            } else if ["-filter", "-include", "-exclude", "-credential"]
                .iter()
                .any(|full| is(full, 1))
            {
                let _ = value();
            }
        } else {
            match positional {
                0 => from.extend(split_list(arg.clone())),
                1 => to = Some(arg.clone()),
                _ => {}
            }
            positional += 1;
        }
        at += 1;
    }
    Move {
        from,
        to: to.filter(|_| !rename),
    }
}

/// cmd's `move [/Y] <from>[,<from>...] <to>` (`rename`: `ren <from> <new name>`, in its own folder).
pub(super) fn cmd_move(args: &[String], rename: bool) -> Move {
    let mut names: Vec<String> = args
        .iter()
        .filter(|arg| !arg.starts_with('/'))
        .cloned()
        .collect();
    if rename {
        names.truncate(1);
        return Move {
            from: names,
            to: None,
        };
    }
    let to = names.pop();
    Move {
        from: names.into_iter().flat_map(split_list).collect(),
        to,
    }
}

/// `zip -m` (or `-rm` and the like) `<archive> <from>...`: what it puts in the archive it removes.
pub(super) fn zip_move(args: &[String]) -> Option<Move> {
    let moves = args.iter().any(|arg| {
        arg == "--move" || (arg.starts_with('-') && !arg.starts_with("--") && arg.contains('m'))
    });
    let mut names = args.iter().filter(|arg| !arg.starts_with('-'));
    let archive = names.next()?.clone();
    moves.then(|| Move {
        from: names.cloned().collect(),
        to: Some(archive),
    })
}

/// `7z a -sdel <archive> <from>...`: what it puts in the archive it removes.
pub(super) fn sevenz_move(args: &[String]) -> Option<Move> {
    if !args.iter().any(|arg| arg.eq_ignore_ascii_case("-sdel")) {
        return None;
    }
    let mut names = args.iter().filter(|arg| !arg.starts_with('-'));
    let _command = names.next()?;
    let archive = names.next()?.clone();
    Some(Move {
        from: names.cloned().collect(),
        to: Some(archive),
    })
}

/// `tar ... --remove-files <from>...`: what it puts in the archive (`-f`, `--file`) it removes.
pub(super) fn tar_move(args: &[String]) -> Option<Move> {
    if !args.iter().any(|arg| arg == "--remove-files") {
        return None;
    }
    let (mut archive, mut from, mut dir) = (None, Vec::new(), None::<String>);
    let mut at = 0;
    while let Some(arg) = args.get(at) {
        if let Some(file) = arg.strip_prefix("--file=") {
            archive = Some(file.to_string());
        } else if arg == "--file" || arg == "-C" || arg == "--directory" {
            if arg == "--file" {
                archive = args.get(at + 1).cloned();
            } else {
                dir = args.get(at + 1).cloned();
            }
            at += 1;
        } else if arg.starts_with("--") {
        } else if (arg.starts_with('-') || at == 0)
            && arg
                .trim_start_matches('-')
                .bytes()
                .all(|b| b.is_ascii_alphabetic())
        {
            // Bundled letters (`czf`, `-cvf`): an `f` takes the next word as the archive.
            if arg.contains('f') {
                archive = args.get(at + 1).cloned();
                at += 1;
            }
        } else {
            // What follows `-C <folder>` is read in that folder.
            let absolute =
                arg.starts_with(['/', '\\', '~']) || arg.as_bytes().get(1) == Some(&b':');
            from.push(match &dir {
                Some(dir) if !absolute => format!("{}/{arg}", dir.trim_end_matches(['/', '\\'])),
                _ => arg.clone(),
            });
        }
        at += 1;
    }
    Some(Move { from, to: archive })
}

fn split_list(text: String) -> Vec<String> {
    text.split(',')
        .map(|part| part.trim().trim_matches(['"', '\'']).to_string())
        .filter(|part| !part.is_empty())
        .collect()
}

impl Guard {
    /// Under Full auto, writes down each move the statement makes (`moved`), each place as far as it can be told.
    pub(super) fn moves(&self, shell: Shell, name: &str, args: &[String], cx: &Cx) {
        let (found, base) = match (shell, name) {
            (Shell::Bash, "mv") => (bash_mv(args), cx.cwd.clone()),
            (Shell::PowerShell, "move-item" | "mi" | "move" | "mv") => {
                (ps_move(args, false), cx.cwd.clone())
            }
            (Shell::PowerShell, "rename-item" | "rni" | "ren") => {
                (ps_move(args, true), cx.cwd.clone())
            }
            (Shell::Cmd, "move") => (cmd_move(args, false), cx.cwd.clone()),
            (Shell::Cmd, "ren" | "rename") => (cmd_move(args, true), cx.cwd.clone()),
            (_, "zip") => match zip_move(args) {
                Some(found) => (found, cx.cwd.clone()),
                None => return,
            },
            (_, "7z" | "7za" | "7zr") => match sevenz_move(args) {
                Some(found) => (found, cx.cwd.clone()),
                None => return,
            },
            (_, "tar") => match tar_move(args) {
                Some(found) => (found, cx.cwd.clone()),
                None => return,
            },
            (_, "git") => {
                let Some(call) = git_call(args) else { return };
                if !call.sub.eq_ignore_ascii_case("worktree")
                    || call.args.first().map(String::as_str) != Some("move")
                {
                    return;
                }
                let mut dir = cx.cwd.clone();
                for each in &call.dirs {
                    dir = dir.and_then(|dir| self.place_of(each, Some(&dir), cx));
                }
                let names: Vec<String> = call.args[1..]
                    .iter()
                    .filter(|arg| !arg.starts_with('-'))
                    .cloned()
                    .collect();
                (
                    Move {
                        from: names.first().cloned().into_iter().collect(),
                        to: names.get(1).cloned(),
                    },
                    dir,
                )
            }
            _ => return,
        };
        for from in &found.from {
            let source = base
                .as_deref()
                .and_then(|base| self.place_of(from, Some(base), cx))
                .or_else(|| self.place_of(from, None, cx));
            let to = match &found.to {
                Some(to) => base
                    .as_deref()
                    .and_then(|base| self.place_of(to, Some(base), cx))
                    .or_else(|| self.place_of(to, None, cx)),
                // A rename stays in its own folder.
                None => source
                    .as_deref()
                    .and_then(|source| source.rsplit_once('/'))
                    .map(|(folder, _)| folder.to_string()),
            };
            self.moved.borrow_mut().push((source, to));
        }
    }

    /// The place a path of a move names: the folder a wildcard or an unknown end stands in.
    fn place_of(&self, text: &str, base: Option<&str>, cx: &Cx) -> Option<String> {
        match self.resolve_in(text, base, &cx.vars) {
            Resolved::Path { path, .. } => Some(path),
            Resolved::Below { folder, .. } => Some(folder),
            _ => None,
        }
    }
}
