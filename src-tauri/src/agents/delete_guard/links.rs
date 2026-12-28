//! Where a recursive delete really goes, for the guard: a link (a symbolic link, a junction) in the agent's own folder may
//! lead out of it, as a worktree's `node_modules` that is a junction to the user's own. `rm -rf node_modules/*` then
//! empties that one, though the text of its path stays inside.
//!
//! So what a delete names in the agent's own folder, or in the temp folder, is judged where its links lead. Removing a
//! link itself (`rm -rf node_modules`, `rd` of a junction) loses nothing, and goes on; but cmd's `del /s` goes into it all the
//! same. A tree is not searched for the links it holds: no shell follows those. All of it was tried on Windows 11 with Git
//! Bash, Windows PowerShell 5.1 and cmd (`links_tests::what_a_shell_does_to_a_link`). The disk is looked at beside the hook, which does not wait for a drive that does not answer: it asks.

use std::collections::HashMap;
use std::io::ErrorKind;
use std::path::Path;
use std::sync::mpsc;
use std::time::{Duration, Instant};

use super::{Cx, Exp, Guard, REMOVES, Resolved, Run, STARTED, Verdict, show};

/// How long one look at the disk may take, of the 2 s a hook has: past it the delete asks.
const LOOK: Duration = Duration::from_millis(500);
/// The links followed for one path: more go round in a circle.
const MAX_LINKS: usize = 16;
/// The names a wildcard may be held against.
const MAX_NAMES: usize = 4096;

/// What a command's looks found, so that many targets in one folder take one look.
#[derive(Default)]
pub(super) struct Looks {
    ways: HashMap<String, Way>,
    /// The last folder of the agent's own that was found to be where it says: thousands of targets in one take no more looks.
    plain: Option<String>,
    /// The disk did not answer in time once: it is not asked again for this command.
    late: bool,
}

/// Targets of a command that goes into a folder even where it is a link, written as what they are: with a `\\` after them.
pub(super) fn gone_into(targets: &mut [String]) {
    for target in targets {
        if !target.ends_with(['\\', '/']) {
            target.push('\\');
        }
    }
}

impl Looks {
    fn is_plain(&self, folder: &str) -> bool {
        self.plain.as_deref() == Some(folder)
    }
}

/// Where a folder is, its links followed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) enum Way {
    /// In the agent's own folder, or the temp folder: here.
    Own(String),
    /// Out of them, by this link.
    Out { link: String, path: String },
    /// Nobody can tell in time.
    Unsure,
}

/// `look`'s answer, if it comes within `wait`. A drive that does not answer keeps its thread, not the hook.
pub(super) fn in_time<T: Send + 'static>(
    wait: Duration,
    look: impl FnOnce() -> T + Send + 'static,
) -> Option<T> {
    let (tell, told) = mpsc::channel();
    let started = std::thread::Builder::new().spawn(move || {
        let _ = tell.send(look());
    });
    started.ok()?;
    told.recv_timeout(wait).ok()
}

/// Whether `path` exists, where the disk says so in time.
pub(super) fn exists(path: &str) -> Option<bool> {
    let path = path.to_string();
    in_time(LOOK, move || std::fs::symlink_metadata(path).is_ok())
}

/// Whether `path` is a folder, or a link to one. A disk that does not say so in time may hold one.
pub(super) fn is_folder(path: &str) -> bool {
    let path = path.to_string();
    in_time(LOOK, move || Path::new(&path).is_dir()).unwrap_or(true)
}

impl Guard {
    /// The verdict on a target that is `path`: where its links lead, when it is named in the agent's own folder.
    pub(super) fn judge_path_led(
        &self,
        target: &str,
        path: &str,
        glob: bool,
        cx: &Cx,
        run: &mut Run,
    ) -> Option<Verdict> {
        let here = path.rsplit_once('/').map(|(above, _)| above);
        let simple = !glob && !target.contains(['$', '%', '`', '(', '[']) && !target.contains("..");
        if simple
            && !target.ends_with(['/', '\\', '.'])
            && here.is_some_and(|at| run.links.is_plain(at))
        {
            return self.judge_there(target, path, glob, run);
        }
        if !self.is_own(path) {
            return self.judge_there(target, path, glob, run);
        }
        let written = self.written(target, cx);
        let text = written.as_deref().unwrap_or_default();
        // `link/..` is the folder above what the link leads to.
        let (path, by) = match self.past_dots(text, cx, run) {
            Some(Way::Out { link, path }) => return self.led_out(target, &link, &path, glob, run),
            Some(Way::Unsure) => return Some(self.unsure(path)),
            Some(Way::Own(there)) => (there, Vec::new()),
            None => (path.to_string(), later_globs(text)),
        };
        // What removes the link itself follows none of its own name; a `/` after it, or a `*`, goes into it.
        let into = glob || text.ends_with(['/', '\\']) || text.ends_with("/.");
        let way = if into {
            self.way(&path, &by, run)
        } else {
            match path
                .rsplit_once('/')
                .filter(|(above, _)| self.is_own(above))
            {
                None => Way::Own(path.clone()),
                Some((above, name)) => match self.way(above, &[], run) {
                    Way::Own(there) => Way::Own(format!("{there}/{name}")),
                    Way::Out { link, path } => Way::Out {
                        link,
                        path: format!("{path}/{name}"),
                    },
                    Way::Unsure => Way::Unsure,
                },
            }
        };
        match way {
            Way::Own(there) => self.judge_there(target, &there, glob, run),
            Way::Out { link, path } => self.led_out(target, &link, &path, glob, run),
            Way::Unsure => Some(self.unsure(text)),
        }
    }

    /// The same for something below `folder` that is not known yet.
    pub(super) fn judge_below_led(
        &self,
        folder: &str,
        bare: bool,
        target: &str,
        run: &mut Run,
    ) -> Option<Verdict> {
        if run.links.is_plain(folder) || !self.is_own(folder) {
            return self.judge_below(folder, bare, target);
        }
        match self.way(folder, &[], run) {
            Way::Own(there) => self.judge_below(&there, bare, target),
            Way::Out { link, path } => {
                (self.judge_below(&path, bare, target)).map(|verdict| by_link(verdict, &link))
            }
            Way::Unsure => Some(self.unsure(target)),
        }
    }

    fn led_out(
        &self,
        target: &str,
        link: &str,
        path: &str,
        glob: bool,
        run: &mut Run,
    ) -> Option<Verdict> {
        (self.judge_there(target, path, glob, run)).map(|verdict| by_link(verdict, link))
    }

    /// The verdict on `target`, its links followed to `path`. `.git/*` is all that the history is, as the folder is, also
    /// where a link or a `cd` leads there.
    fn judge_there(&self, target: &str, path: &str, glob: bool, run: &mut Run) -> Option<Verdict> {
        let name = target
            .trim_end_matches(['/', '\\'])
            .rsplit(['/', '\\'])
            .next();
        let all = name.is_some_and(|name| !name.is_empty() && name.bytes().all(|at| at == b'*'));
        self.judge_path(path, glob && !(all && path.ends_with("/.git")), run)
    }

    /// The agent's own folders: where it was started, and the temp folder.
    fn own(&self) -> impl Iterator<Item = &String> {
        self.scope.iter().chain(&self.temps)
    }

    fn is_own(&self, path: &str) -> bool {
        self.own().any(|own| self.inside(path, own))
    }

    /// A target with its variables filled in, when all of them are known.
    fn written(&self, target: &str, cx: &Cx) -> Option<String> {
        match self.expand(&self.plain(target.trim()), cx.cwd.as_deref(), &cx.vars) {
            Exp::Known(text) => Some(text),
            Exp::Partial { .. } => None,
        }
    }

    /// Where `text` leads when it goes into a folder and back out (`a/../b`): the text alone would say `b`, a link at `a`
    /// says beside what it leads to. None when it does not.
    fn past_dots(&self, text: &str, cx: &Cx, run: &mut Run) -> Option<Way> {
        let parts: Vec<&str> = text.split('/').collect();
        let up = (1..parts.len()).find(|&at| {
            parts[at] == ".."
                && !matches!(parts[at - 1], "" | "." | "..")
                && !is_glob(parts[at - 1])
        })?;
        let Resolved::Path {
            path: into,
            glob: false,
        } = self.resolve_known(&parts[..up].join("/"), cx.cwd.as_deref())
        else {
            return None;
        };
        if !self.is_own(&into) {
            return None;
        }
        let rest = parts[up..].join("/");
        let after = |there: &str| match self.resolve_known(&format!("{there}/{rest}"), None) {
            Resolved::Path { path, .. } => Some(path),
            _ => None,
        };
        Some(match self.way(&into, &[], run) {
            Way::Unsure => Way::Unsure,
            Way::Own(there) => Way::Own(after(&there)?),
            Way::Out { link, path } => Way::Out {
                link,
                path: after(&path)?,
            },
        })
    }

    /// Where `folder`, one of the agent's own, is once every link on the way is followed, its own too; and the folders that
    /// `globs`, a wildcard's name and those after it, go through below it.
    fn way(&self, folder: &str, globs: &[String], run: &mut Run) -> Way {
        let asked = format!("{folder}\n{}", globs.join("/"));
        if let Some(way) = run.links.ways.get(&asked) {
            return way.clone();
        }
        if run.links.late {
            return Way::Unsure;
        }
        let wait = self.deadline.map_or(LOOK, |due| {
            due.saturating_duration_since(Instant::now()).min(LOOK)
        });
        let eyes = Eyes {
            guard: Guard::new(None, None, None, &[], self.windows),
            own: self.own().cloned().collect(),
            scope: self.scope.clone(),
        };
        let (from, names) = (folder.to_string(), globs.to_vec());
        let way = in_time(wait, move || eyes.look(&from, &names));
        run.links.late = way.is_none();
        let way = way.unwrap_or(Way::Unsure);
        if matches!(&way, Way::Own(there) if there == folder) && globs.is_empty() {
            run.links.plain = Some(folder.to_string());
        }
        run.links.ways.insert(asked, way.clone());
        way
    }

    fn unsure(&self, target: &str) -> Verdict {
        let target = super::clip(target);
        let why = "dummyPlane could not see in time whether a link on its way leads out of the agent's own folder";
        if self.unattended {
            Verdict {
                deny: true,
                reason: format!(
                    "In dummyPlane, this recursive delete was stopped: it removes `{target}`, and {why}, and nobody can approve it in this session. Do not retry it: {}",
                    super::INSTEAD
                ),
            }
        } else {
            Verdict {
                deny: false,
                reason: format!(
                    "dummyPlane asks before a recursive delete it cannot check, as {why}{REMOVES}`{target}`.{STARTED}{}. The user approves it only if that really is meant to go. If it is refused or goes unanswered, do not retry it: {}",
                    show(self.scope.as_deref().unwrap_or_default(), false),
                    super::INSTEAD
                ),
            }
        }
    }
}

/// `verdict` with the link that brought the delete there.
fn by_link(mut verdict: Verdict, link: &str) -> Verdict {
    verdict.reason.push_str(&format!(
        " The path is in the agent's own folder, but {} is a link, and this is where it leads. Removing the link itself, with no slash after it, is free.",
        show(link, false)
    ));
    verdict
}

fn is_glob(name: &str) -> bool {
    name.contains(['*', '?', '[', '{'])
}

/// The names of `text` from its first wildcard on, when a wildcard is not the last thing it says: the shell goes into what
/// that one matches (`packages/*/node_modules/*`, `*/`).
fn later_globs(text: &str) -> Vec<String> {
    let parts: Vec<&str> = text.split(['/', '\\']).collect();
    let first = parts.iter().position(|part| is_glob(part));
    let names = first.map_or(&[][..], |at| &parts[at..]);
    if names.len() < 2 {
        return Vec::new();
    }
    names.iter().map(|name| (*name).to_string()).collect()
}

/// What looks at the disk, on a thread of its own.
struct Eyes {
    /// For how paths are written and compared here; it has no folder of its own.
    guard: Guard,
    own: Vec<String>,
    scope: Option<String>,
}

impl Eyes {
    fn look(mut self, folder: &str, globs: &[String]) -> Way {
        // Its own folder may itself be named through a link: one back into it names it in full.
        let full = self.scope.as_deref().and_then(|scope| {
            let full = std::fs::canonicalize(scope).ok()?;
            self.path_of(full.to_str()?, None)
        });
        self.own.extend(full.clone());
        let way = match self.follow(folder) {
            Way::Own(there) if !globs.is_empty() => {
                let mut names = 0;
                self.through(&there, globs, &mut names)
                    .unwrap_or(Way::Own(there))
            }
            way => way,
        };
        match (way, full, &self.scope) {
            // Said as the agent's folder is known, which the rules compare with.
            (Way::Own(there), Some(full), Some(scope))
                if self.guard.inside(&there, &full) && !self.guard.inside(&there, scope) =>
            {
                let below = there.split('/').skip(full.split('/').count());
                Way::Own(
                    std::iter::once(scope.as_str())
                        .chain(below)
                        .collect::<Vec<_>>()
                        .join("/"),
                )
            }
            (way, ..) => way,
        }
    }

    /// `text`, written by the system, as the guard writes a path.
    fn path_of(&self, text: &str, base: Option<&str>) -> Option<String> {
        let plain = self.guard.plain(text);
        // `\\?\Volume{…}`: a drive with no letter.
        let named = plain.starts_with('/') || plain.as_bytes().get(1) == Some(&b':');
        if text.starts_with(r"\\?\") && !named {
            return Some(format!("/{plain}"));
        }
        match self.guard.resolve_known(&plain, base) {
            Resolved::Path { path, glob: false } => Some(path),
            _ => None,
        }
    }

    fn follow(&self, folder: &str) -> Way {
        let mut path = folder.to_string();
        for _ in 0..MAX_LINKS {
            let Some(base) = (self.own.iter())
                .filter(|own| self.guard.inside(&path, own))
                .map(|own| own.matches('/').count())
                .max()
            else {
                return Way::Unsure;
            };
            let ends = (path.match_indices('/').map(|(at, _)| at).skip(base + 1))
                .chain((path.matches('/').count() > base).then_some(path.len()));
            let mut link = None;
            for end in ends {
                match std::fs::symlink_metadata(&path[..end]) {
                    Ok(found) if found.file_type().is_symlink() => {
                        link = Some(end);
                        break;
                    }
                    Ok(_) => {}
                    // Not there: nothing to follow, and nothing to lose.
                    Err(err)
                        if matches!(
                            err.kind(),
                            ErrorKind::NotFound
                                | ErrorKind::NotADirectory
                                | ErrorKind::InvalidFilename
                                | ErrorKind::InvalidInput
                        ) =>
                    {
                        break;
                    }
                    Err(_) => return Way::Unsure,
                }
            }
            let Some(end) = link else {
                return Way::Own(path);
            };
            let link = path[..end].to_string();
            let above = link.rsplit_once('/').map(|(above, _)| above);
            let Some(to) = std::fs::read_link(&link)
                .ok()
                .and_then(|to| self.path_of(&to.to_string_lossy(), above))
            else {
                return Way::Unsure;
            };
            path = format!("{to}{}", &path[end..]);
            if !self.own.iter().any(|own| self.guard.inside(&path, own)) {
                return Way::Out { link, path };
            }
        }
        Way::Unsure
    }

    /// The first way out that `names` (a wildcard, and the names after it) go through below `folder`. The last of them is
    /// what is removed, so a link there goes as a link; an empty one is what stands after a last `/`.
    fn through(&self, folder: &str, names: &[String], seen: &mut usize) -> Option<Way> {
        let (name, rest) = names.split_first()?;
        if rest.is_empty() {
            return None;
        }
        let found: Vec<String> = if is_glob(name) {
            // A folder that cannot be listed gives the wildcard nothing.
            std::fs::read_dir(folder)
                .ok()?
                .flatten()
                .filter_map(|entry| entry.file_name().into_string().ok())
                .filter(|entry| {
                    *seen += 1;
                    matches(name, entry, self.guard.windows)
                })
                .take(MAX_NAMES)
                .collect()
        } else {
            vec![name.clone()]
        };
        if *seen > MAX_NAMES {
            return Some(Way::Unsure);
        }
        for entry in found {
            match self.follow(&format!("{folder}/{entry}")) {
                Way::Own(there) => {
                    if let Some(way) = self.through(&there, rest, seen) {
                        return Some(way);
                    }
                }
                way => return Some(way),
            }
        }
        None
    }
}

/// Whether a wildcard takes `name`. One with a list in it (`[ab]*`, `{a,b}`) is taken to.
fn matches(pattern: &str, name: &str, windows: bool) -> bool {
    if pattern.contains(['[', '{']) {
        return true;
    }
    let letters = |text: &str| -> Vec<char> {
        if windows {
            text.to_lowercase().chars().collect()
        } else {
            text.chars().collect()
        }
    };
    let (pattern, name) = (letters(pattern), letters(name));
    let (mut at, mut on) = (0, 0);
    let mut star: Option<(usize, usize)> = None;
    while on < name.len() {
        match pattern.get(at) {
            Some('*') => {
                star = Some((at, on));
                at += 1;
            }
            Some(&one) if one == '?' || one == name[on] => {
                at += 1;
                on += 1;
            }
            _ => {
                let Some((from, taken)) = star else {
                    return false;
                };
                star = Some((from, taken + 1));
                at = from + 1;
                on = taken + 1;
            }
        }
    }
    pattern[at..].iter().all(|one| *one == '*')
}
