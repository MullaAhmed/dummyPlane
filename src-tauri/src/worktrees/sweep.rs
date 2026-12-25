//! The cleanup that runs by itself: worktrees of the project's folders of worktrees (`home`) that are merged, clean and unused for the set
//! time are removed (their branch stays), and the build output of worktrees at rest goes sooner. The checks of
//! `offer` decide, with five more: this copy of the app made it, no program runs there, nothing ignored that no build
//! makes again is in it, it has a time of last use, and that time is old enough. Every check is made before anything
//! moves; in doubt it stays. Never `--force`, never a branch, never the project's own checkout, never a worktree
//! outside those folders.

use std::path::{Path, PathBuf};
use std::time::{Duration, Instant, SystemTime};

use serde::{Deserialize, Serialize};

use super::home;
use super::offer::{self, Known, Offer, Offers, Reason, Saved};
use super::safe::{
    self, TRASH_FOLDER, claim, delete_trash, forget, git, inside, listed_worktrees, locate, native,
    same_folder,
};

pub mod clock;
pub mod record;
pub mod running;
pub mod space;

pub use record::{Gone, Trigger, What};
use running::Running;

const HOUR: u64 = 3600;
const DAY: u64 = 24 * HOUR;
/// How long one worktree's size may be walked before it is said to be at least that.
const SIZING: Duration = Duration::from_secs(20);

/// The person's rules, from Settings › Worktrees.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Rules {
    pub on: bool,
    /// A worktree unused for this many days goes.
    pub worktree_days: u32,
    /// The build output of a worktree at rest this many hours goes; none, never.
    pub build_hours: Option<u32>,
}

impl Default for Rules {
    fn default() -> Self {
        Rules {
            on: true,
            worktree_days: 3,
            build_hours: Some(24),
        }
    }
}

/// What the run is told of the world around it: the tests give their own.
pub struct World<'a> {
    /// This copy of the app, by its data folder: only what it made is its own.
    pub home: &'a str,
    /// Where the log and the state are kept.
    pub data: &'a Path,
    /// The app's own program: a worktree it runs from stays.
    pub app_exe: Option<&'a Path>,
    pub now: SystemTime,
    /// The clock moved otherwise than time did since the app started: the run only looks.
    pub clock_jumped: bool,
    pub on_battery: bool,
    pub drive_low: bool,
    pub running: &'a [Running],
}

/// Why a worktree is kept by the cleanup, beyond `offer`'s reasons.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Hold {
    /// Another copy of dummyPlane made it, or nothing says this one did.
    NotOurs,
    /// A program runs from it or names it.
    Running,
    /// Ignored files that no build makes again: `.env`, notes.
    KeepsFiles { files: Vec<String>, count: usize },
    /// No time of last use yet: its clock starts now.
    NoTime,
    /// Commits only its reflog or `ORIG_HEAD` holds, that no kept commit has the change of: only a removal by hand
    /// keeps them under a ref of ours; the cleanup leaves the worktree.
    LooseCommits { count: usize },
}

/// Whether the cleanup can run at all in this build. False: no timer, no Clean up now, no build output, no low-drive
/// button; the page says it is not available yet and shows the sizes and the warning alone.
pub const AVAILABLE: bool = true;

/// One change of the rules the page asks for: the one field, never the whole rules (which the page may not know).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(tag = "field", content = "value", rename_all = "camelCase")]
pub enum RuleChange {
    On(bool),
    WorktreeDays(u32),
    BuildHours(Option<u32>),
}

/// The rules as they stand on disk (`stored`) with only `change` made to them. Refused when they cannot be read or
/// hold a value the page does not offer: a change never writes defaults over them, nor turns an off cleanup on.
pub fn change_rules(stored: Result<Rules, String>, change: RuleChange) -> Result<Rules, String> {
    let mut rules = stored
        .and_then(Rules::checked)
        .map_err(|why| format!("{why}: nothing was changed"))?;
    match change {
        RuleChange::On(on) => rules.on = on,
        RuleChange::WorktreeDays(days) => rules.worktree_days = days,
        RuleChange::BuildHours(hours) => rules.build_hours = hours,
    }
    rules.checked()
}

/// The values the page offers: anything else read from the settings is not a rule, and the run only looks.
const WORKTREE_DAYS: [u32; 4] = [1, 3, 7, 14];
const BUILD_HOURS: [u32; 3] = [6, 24, 72];

impl Rules {
    /// The rules, when each value is one the page offers.
    pub fn checked(self) -> Result<Rules, String> {
        let days = WORKTREE_DAYS.contains(&self.worktree_days);
        let hours = self.build_hours.is_none_or(|h| BUILD_HOURS.contains(&h));
        if days && hours {
            Ok(self)
        } else {
            Err("the cleanup's settings hold a value the page does not offer".into())
        }
    }
}

/// What the cleanup will do with a worktree, and when.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Plan {
    pub name: String,
    pub path: String,
    pub branch: Option<String>,
    /// Seconds since 1970 it was last used; none, not known.
    pub last_used: Option<u64>,
    /// The whole worktree goes at this time (seconds since 1970); none, it is kept.
    pub worktree_at: Option<u64>,
    /// Its build output goes at this time; none, it stays.
    pub build_at: Option<u64>,
    /// Its build output went already, or there is none.
    pub no_build: bool,
    /// Why it stays, beyond `offer`'s reasons.
    pub holds: Vec<Hold>,
    /// The branch it was made from, when that one has its commits and main does not: the removal asks it of that one.
    pub merged_into: Option<String>,
    pub reasons: Vec<Reason>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Ran {
    /// Nothing was looked at: the cleanup is off, the PC is on battery, or the chats are not read.
    Skipped,
    /// Looked only: its first day in this project, the clock jumped, or a run with nothing due.
    Looked,
    /// Something went.
    Cleaned,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Swept {
    pub ran: Ran,
    /// Why it was skipped or only looked.
    pub why: Option<String>,
    /// True when this run was the project's first look: one quiet notice says what would go.
    pub first_look: bool,
    pub plans: Vec<Plan>,
    pub gone: Vec<Gone>,
    pub freed: u64,
    /// The worktrees kept, by name, with why the removal stopped at the last moment.
    pub stopped: Vec<(String, String)>,
}

impl Swept {
    fn skipped(why: &str) -> Swept {
        Swept {
            ran: Ran::Skipped,
            why: Some(why.to_string()),
            first_look: false,
            plans: Vec::new(),
            gone: Vec::new(),
            freed: 0,
            stopped: Vec::new(),
        }
    }
}

/// The reasons of `offer` that keep its build output too: someone works there, or it cannot be told.
fn keeps_build(reason: &Reason) -> bool {
    matches!(
        reason,
        Reason::InUse { .. }
            | Reason::Locked
            | Reason::UnderWay
            | Reason::Submodules
            | Reason::HoldsWorktree
            | Reason::Unreadable { .. }
            | Reason::Stranger { .. }
            | Reason::Changed
            | Reason::LinkedFrom { .. }
    )
}

/// The build folders of the worktree at `path` the cleanup may take by itself: a cargo `target` or a `node_modules`
/// proven so (`safe::rebuild_proof`), with nothing in it to keep. Any other, or one with something to keep, stays.
pub(crate) fn auto_build(path: &Path, rebuildable: &[String]) -> (Vec<String>, Vec<String>) {
    let (mut take, mut stay) = (Vec::new(), Vec::new());
    for entry in rebuildable {
        match safe::rebuild_proof(path, entry) {
            Some((safe::Built::Cargo | safe::Built::Node, inner)) if inner.is_empty() => {
                take.push(entry.clone())
            }
            _ => stay.push(entry.clone()),
        }
    }
    (take, stay)
}

/// Whether `record` says this copy of the app (`home`) made the worktree.
pub fn made_by(record: &Path, home: &str) -> bool {
    std::fs::read_to_string(record.join(safe::MADE_IN)).is_ok_and(|held| held == home)
}

/// A path the cleanup is about to move or delete: inside the project's folder of worktrees, never that folder itself,
/// and in a test inside the test's scratch folder. Anything else stops the run.
fn fenced(dir: &Path, path: &Path) -> Result<(), String> {
    let ok = inside(&path.to_string_lossy(), dir) && !same_folder(&path.to_string_lossy(), dir);
    #[cfg(test)]
    assert!(
        tests::in_scratch(path),
        "the cleanup reached {} outside its scratch folder",
        path.display()
    );
    if ok {
        Ok(())
    } else {
        Err(format!("{} is not in {}", path.display(), dir.display()))
    }
}

/// Finishes what an app closed in the middle of a removal left. Each removal writes its journal entry before its
/// folder goes to `.trash` (`safe::take_away`): a worktree git still lists whose path a journal entry names, and whose
/// folder is in `.trash`, leaves git's list. A worktree whose folder is only missing (a drive unplugged, a folder
/// renamed) is never forgotten: no journal names it. Then what is in `.trash` is deleted, and the journal entries of
/// what is done.
fn recover(root: &Path, dir: &Path, world: &World) -> Vec<Gone> {
    let trash = dir.join(TRASH_FOLDER);
    let journal = dir.join(safe::JOURNAL_FOLDER);
    let names = |folder: &Path| -> Vec<String> {
        std::fs::read_dir(folder)
            .map(|entries| {
                entries
                    .flatten()
                    .map(|e| e.file_name().to_string_lossy().into_owned())
                    .collect()
            })
            .unwrap_or_default()
    };
    let in_trash = names(&trash);
    let written: Vec<(String, String)> = names(&journal)
        .into_iter()
        .filter_map(|entry| {
            let trashed = entry.strip_suffix(".path")?.to_string();
            let path = std::fs::read_to_string(journal.join(&entry)).ok()?;
            Some((trashed, path))
        })
        .collect();
    let mut finished = Vec::new();
    let listed = listed_worktrees(root).unwrap_or_default();
    for (trashed, was) in &written {
        let Some(gone) = listed
            .iter()
            .find(|l| l.prunable && same_folder(&l.path, Path::new(was)))
        else {
            continue;
        };
        let path = native(&gone.path);
        let in_dir = path
            .parent()
            .is_some_and(|p| same_folder(&p.to_string_lossy(), dir));
        if in_dir && in_trash.contains(trashed) && !path.exists() && forget(root, &path).is_ok() {
            finished.push(Gone {
                at: clock::secs(world.now),
                trigger: Trigger::Restart,
                project: root.to_string_lossy().into_owned(),
                name: path
                    .file_name()
                    .map_or_else(String::new, |n| n.to_string_lossy().into_owned()),
                path: path.to_string_lossy().into_owned(),
                branch: gone.branch.clone(),
                head: None,
                base: None,
                what: What::Worktree,
                folders: Vec::new(),
                bytes: 0,
                committed: true,
            });
        }
    }
    let mut doomed = Vec::new();
    let mut claims = Vec::new();
    for name in &in_trash {
        let path = trash.join(name);
        if fenced(dir, &path).is_err() {
            continue;
        }
        // Never beside a removal under way in this app: it deletes its own.
        if let Some(held) = claim(std::slice::from_ref(&path)) {
            claims.push(held);
            doomed.push(path);
        }
    }
    delete_trash(&doomed);
    // A journal entry whose folder is gone from `.trash` and from git's list is done.
    let listed = listed_worktrees(root).unwrap_or_default();
    for (trashed, was) in &written {
        let in_trash = trash.join(trashed).exists();
        let done = !in_trash && !listed.iter().any(|l| same_folder(&l.path, Path::new(was)));
        // Killed before its rename: the worktree is listed and its folder in place. Not while a removal of this app
        // holds it (between its journal and its rename).
        let never_moved = !in_trash
            && Path::new(was).is_dir()
            && listed
                .iter()
                .any(|l| !l.prunable && same_folder(&l.path, Path::new(was)));
        let _held = if never_moved {
            claim(&[PathBuf::from(was)])
        } else {
            None
        };
        if done || _held.is_some() {
            let entry = journal.join(format!("{trashed}.path"));
            if fenced(dir, &entry).is_ok() {
                let _ = std::fs::remove_file(entry);
            }
        }
    }
    for gone in &finished {
        if let Err(err) = record::append(world.data, gone) {
            log::warn!("worktrees: not recorded: {err}");
        }
    }
    finished
}

/// The base branch `record` names, when main does not have `head` but that branch, still there, does.
fn base_has(root: &Path, record: &Path, head: Option<&str>) -> Option<String> {
    let base = clock::base_of(record)?;
    let head = head?;
    let local = base.strip_prefix("origin/").unwrap_or(&base).to_string();
    let exists = git(
        root,
        &[
            "rev-parse",
            "--verify",
            "--quiet",
            &format!("refs/heads/{local}^{{commit}}"),
        ],
    )
    .is_ok();
    (exists && offer::main_has(root, &local, head).ok()?).then_some(local)
}

/// What this run makes of a worktree: every reason it is kept, its time of last use, the branch it is merged into
/// when that is not main, and the build folders the cleanup may take by itself.
struct Judged {
    reasons: Vec<Reason>,
    holds: Vec<Hold>,
    used: Option<SystemTime>,
    merged_into: Option<String>,
    build: Vec<String>,
}

fn judge(root: &Path, offer: &Offer, world: &World) -> Judged {
    let path = native(&offer.path);
    let mut reasons = offer.reasons.clone();
    let mut holds = Vec::new();
    let Some(record) = safe::record(&path) else {
        reasons.push(Reason::Unreadable {
            what: "its git record cannot be read".into(),
        });
        return Judged {
            reasons,
            holds,
            used: None,
            merged_into: None,
            build: Vec::new(),
        };
    };
    if !made_by(&record, world.home) {
        holds.push(Hold::NotOurs);
    }
    // Merged into the branch it was made from counts as merged.
    let mut merged_into = None;
    if reasons
        .iter()
        .any(|r| matches!(r, Reason::NotInMain { .. }))
        && let Some(base) = base_has(root, &record, offer.head.as_deref())
    {
        reasons.retain(|r| !matches!(r, Reason::NotInMain { .. }));
        merged_into = Some(base);
    }
    if running::runs_in(&path, world.running, world.app_exe) {
        holds.push(Hold::Running);
    }
    let mut keeps: Vec<String> = offer
        .ignored
        .iter()
        .filter(|file| !file.copy)
        .map(|file| file.path.clone())
        .collect();
    let copies = offer.ignored.iter().filter(|file| file.copy).count();
    let mut count = offer.ignored_count.saturating_sub(copies);
    // By itself only a proven cargo target or node_modules goes: any other build folder keeps the worktree whole.
    let (build, stay) = auto_build(&path, &offer.rebuildable);
    let cut = offer.rebuildable_count > offer.rebuildable.len();
    count += stay.len() + usize::from(cut);
    keeps.extend(stay);
    if !keeps.is_empty() || offer.ignored_cut || count > 0 {
        holds.push(Hold::KeepsFiles {
            count: count.max(keeps.len()),
            files: keeps.into_iter().take(5).collect(),
        });
    }
    if offer.kept_commits > 0 {
        holds.push(Hold::LooseCommits {
            count: offer.kept_commits,
        });
    }
    if reasons.iter().any(|r| matches!(r, Reason::InUse { .. })) {
        clock::saw(&record, world.now);
    }
    let used = match clock::last_used(&record, &path, world.now) {
        Ok(used) => Some(used),
        Err(_) => {
            holds.push(Hold::NoTime);
            None
        }
    };
    Judged {
        reasons,
        holds,
        used,
        merged_into,
        build,
    }
}

/// What is due: when the whole worktree and its build output go, none for what stays.
fn plan_of(offer: &Offer, rules: &Rules, judged: Judged) -> Plan {
    let Judged {
        reasons,
        holds,
        used,
        merged_into,
        build,
    } = judged;
    let used_secs = used.map(clock::secs);
    let blocks_all = !reasons.is_empty() || !holds.is_empty();
    let blocks_build = reasons.iter().any(keeps_build)
        || holds
            .iter()
            .any(|h| matches!(h, Hold::NotOurs | Hold::Running | Hold::NoTime));
    let worktree_at = (!blocks_all)
        .then_some(used_secs)
        .flatten()
        .map(|used| used + u64::from(rules.worktree_days.max(1)) * DAY);
    let no_build = build.is_empty();
    let build_at = (!blocks_build && !no_build)
        .then_some(rules.build_hours.zip(used_secs))
        .flatten()
        .map(|(hours, used)| used + u64::from(hours.max(1)) * HOUR);
    Plan {
        name: offer.name.clone(),
        path: offer.path.clone(),
        branch: offer.branch.clone(),
        last_used: used_secs,
        worktree_at,
        build_at,
        no_build,
        holds,
        merged_into,
        reasons,
    }
}

/// The plan of every worktree of the project's folder, read only.
pub fn plans(
    project: &Path,
    base: Option<&str>,
    known: &Known,
    saved: &Saved,
    rules: &Rules,
    world: &World,
) -> Result<(PathBuf, Offers, Vec<Plan>), String> {
    let (root, _) = locate(project)?;
    let offers = offer::offers(project, base, known, saved)?;
    let plans = offers
        .worktrees
        .iter()
        .map(|offer| plan_of(offer, rules, judge(&root, offer, world)))
        .collect();
    Ok((root, offers, plans))
}

/// Whether a cargo build holds a `target` under `folder` (`target`, or a folder that holds one).
fn building(folder: &Path) -> bool {
    [folder.join("debug"), folder.join("release")]
        .iter()
        .any(|debug| matches!(crate::mission::warm::idle(debug), Ok(None)))
}

fn size_of(path: &Path) -> u64 {
    offer::files::size(path, Instant::now() + SIZING).0
}

/// The folder of worktrees `offer` stands in, with the fence round it.
fn beside(root: &Path, offer: &Offer) -> Result<PathBuf, String> {
    let path = native(&offer.path);
    let dir = home::home_of(root, &path)
        .ok_or_else(|| format!("{} is in no folder of worktrees", offer.path))?;
    fenced(&dir, &path).map(|()| dir)
}

/// Takes the build output of the worktree `offer` away: each folder a build makes again renamed whole into `.trash`
/// (Windows refuses it while a program holds a file there), then deleted with the trash, links as links.
fn take_build(
    root: &Path,
    dir: &Path,
    offer: &Offer,
    moved: &mut Vec<PathBuf>,
) -> Result<(Vec<String>, u64), String> {
    let path = native(&offer.path);
    let found = offer::files::unsaved(root, &path)?;
    // Proven again at the last moment, each one.
    let (take, _) = auto_build(&path, &found.rebuildable);
    let mut folders = Vec::new();
    let mut bytes = 0;
    let trash = safe::trash_in(dir)?;
    for entry in &take {
        let rel = entry.trim_end_matches('/');
        if rel.is_empty()
            || rel
                .split('/')
                .any(|part| part == ".." || part == "." || part == ".git")
        {
            continue;
        }
        let from = path.join(native(rel));
        fenced(dir, &from)?;
        if building(&from) {
            return Err("a cargo build works there".into());
        }
        let size = size_of(&from);
        let flat = rel.replace('/', "_");
        let to = (1..)
            .map(|n| trash.join(format!("{}--{flat}-{n}", offer.name)))
            .find(|to| std::fs::symlink_metadata(to).is_err())
            .expect("a free name in the trash");
        fenced(dir, &to)?;
        match std::fs::rename(&from, &to) {
            Ok(()) => {
                moved.push(to);
                folders.push(rel.to_string());
                bytes += size;
            }
            Err(err) => log::info!("worktrees: {} stays, held: {err}", from.display()),
        }
    }
    Ok((folders, bytes))
}

fn words(removed: usize, build: usize, freed: u64, kept: usize) -> String {
    let gb = freed as f64 / (1024.0 * 1024.0 * 1024.0);
    let mut parts = Vec::new();
    if removed > 0 {
        parts.push(format!("{removed} removed"));
    }
    if build > 0 {
        parts.push(format!(
            "{build} build output{}",
            if build == 1 { "" } else { "s" }
        ));
    }
    if freed > 0 {
        parts.push(format!("{gb:.1} GB freed"));
    }
    if kept > 0 {
        parts.push(format!("{kept} kept"));
    }
    if parts.is_empty() {
        "nothing to clean".into()
    } else {
        parts.join(" · ")
    }
}

/// One run of the cleanup on the project `project`. `trigger`: who asked; `rules`, the app's settings as Rust read
/// them, or why they could not be (then it only looks). Read first, whole; then, unless it only looks, each worktree
/// due is removed (`offer::remove`: read again, its folder renamed whole, git's record dropped, its branch kept) and
/// each build output due is taken away. The timer, the drive running low and both buttons come here alike: the button
/// only skips the off switch and the first day, for its one run, never a refusal nor the time.
pub fn sweep(
    project: &Path,
    base: Option<&str>,
    known: &Known,
    saved: &Saved,
    rules: Result<Rules, String>,
    trigger: Trigger,
    world: &World,
) -> Result<Swept, String> {
    if !AVAILABLE {
        return Ok(Swept::skipped("not available yet"));
    }
    let (root, _dir) = locate(project)?;
    #[cfg(test)]
    assert!(
        tests::in_scratch(&_dir),
        "the cleanup was run on {}",
        _dir.display()
    );
    let recovered = home::homes(&root)
        .iter()
        .flat_map(|dir| recover(&root, dir, world))
        .collect();
    // The hourly run on a drive under its low mark is told as the drive's.
    let trigger = if trigger == Trigger::Timer && world.drive_low {
        Trigger::LowDrive
    } else {
        trigger
    };
    let (rules, unread) = match rules.and_then(Rules::checked) {
        Ok(rules) => (rules, None),
        Err(why) => (Rules::default(), Some(why)),
    };
    if unread.is_none() && !rules.on && trigger != Trigger::Button {
        return Ok(Swept::skipped("off"));
    }
    if trigger == Trigger::Timer && world.on_battery && !world.drive_low {
        return Ok(Swept::skipped("on battery"));
    }
    // Who works where cannot be told: the engine is not connected yet, or its list could not be read.
    if known.chats.is_none() || known.launching {
        return Ok(Swept::skipped("the chats are not read yet"));
    }
    let now = clock::secs(world.now);
    let mut state = record::read_state(world.data);
    let key = record::key(&root);
    let first_look = !state.projects.contains_key(&key);
    let entry = state
        .projects
        .entry(key.clone())
        .or_insert(record::Project {
            first_seen: now,
            last_run: now,
            last_words: String::new(),
        });
    let clock_back = now < entry.last_run || now < entry.first_seen;
    let first_day = now < entry.first_seen.saturating_add(DAY);
    let why_look = if let Some(why) = &unread {
        Some(why.as_str())
    } else if world.clock_jumped || clock_back {
        Some("the clock moved")
    } else if trigger == Trigger::Button {
        None
    } else if first_day {
        Some("the first day only looks")
    } else {
        None
    };
    let (_, offers, plans) = plans(project, base, known, saved, &rules, world)?;
    let mut done = Swept {
        ran: Ran::Looked,
        why: why_look.map(str::to_string),
        first_look,
        plans: plans.clone(),
        gone: recovered,
        freed: 0,
        stopped: Vec::new(),
    };
    if why_look.is_some() {
        if !clock_back {
            entry.last_run = now;
        }
        entry.last_words = format!("Looked only: {}", why_look.unwrap_or_default());
        record::write_state(world.data, &state)?;
        return Ok(done);
    }
    let due_worktrees: Vec<&Offer> = plans
        .iter()
        .filter(|p| p.worktree_at.is_some_and(|at| at <= now))
        .filter_map(|p| offers.worktrees.iter().find(|o| o.path == p.path))
        .collect();
    let due_build: Vec<&Offer> = plans
        .iter()
        .filter(|p| {
            p.worktree_at.is_none_or(|at| at > now) && p.build_at.is_some_and(|at| at <= now)
        })
        .filter_map(|p| offers.worktrees.iter().find(|o| o.path == p.path))
        .collect();
    for offer in &due_worktrees {
        beside(&root, offer)?;
    }
    // Sized before they go: what the person is told was freed.
    let sizes: Vec<u64> = due_worktrees
        .iter()
        .map(|o| size_of(&native(&o.path)))
        .collect();
    let chosen: Vec<Offer> = due_worktrees.iter().map(|o| (*o).clone()).collect();
    // Read before they go: their git record goes with them.
    let bases: Vec<Option<String>> = chosen
        .iter()
        .map(|o| safe::record(&native(&o.path)).and_then(|r| clock::base_of(&r)))
        .collect();
    if !chosen.is_empty() {
        // Each asked again of the branch it was judged merged into: main, or the one it was made from.
        let mut removal = offer::Removal::default();
        let mut groups: Vec<(Option<String>, Vec<Offer>)> = Vec::new();
        for offer in &chosen {
            let into = plans
                .iter()
                .find(|p| p.path == offer.path)
                .and_then(|p| p.merged_into.clone());
            match groups.iter_mut().find(|(b, _)| *b == into) {
                Some((_, list)) => list.push(offer.clone()),
                None => groups.push((into, vec![offer.clone()])),
            }
        }
        for (into, list) in groups {
            let asked = into.as_deref().or(base);
            let one = offer::remove(project, asked, known, saved, &list)?;
            removal.removed.extend(one.removed);
            removal.kept.extend(one.kept);
            removal.moved.extend(one.moved);
        }
        for ((offer, bytes), base) in chosen.iter().zip(&sizes).zip(bases) {
            if removal.removed.contains(&offer.name) {
                done.gone.push(Gone {
                    at: now,
                    trigger,
                    project: root.to_string_lossy().into_owned(),
                    name: offer.name.clone(),
                    path: offer.path.clone(),
                    branch: offer.branch.clone(),
                    head: offer.head.clone(),
                    base,
                    what: What::Worktree,
                    folders: Vec::new(),
                    bytes: *bytes,
                    committed: offer.committed,
                });
                done.freed += bytes;
            }
        }
        for kept in removal.kept {
            let why = kept
                .reasons
                .iter()
                .map(|r| format!("{r:?}"))
                .collect::<Vec<_>>()
                .join(", ");
            done.stopped.push((kept.name, why));
        }
    }
    let mut moved = Vec::new();
    for offer in due_build {
        let path = native(&offer.path);
        let Some(_held) = claim(std::slice::from_ref(&path)) else {
            done.stopped
                .push((offer.name.clone(), "a clean-up is under way there".into()));
            continue;
        };
        // Read again at the last moment: someone may have come.
        let now_reasons = offer::offers(project, base, known, saved)?
            .worktrees
            .into_iter()
            .find(|o| o.path == offer.path)
            .map(|o| o.reasons);
        if now_reasons.is_none_or(|r| r.iter().any(keeps_build))
            || running::runs_in(&path, world.running, world.app_exe)
        {
            done.stopped
                .push((offer.name.clone(), "it changed since it was read".into()));
            continue;
        }
        match beside(&root, offer).and_then(|dir| take_build(&root, &dir, offer, &mut moved)) {
            Ok((folders, bytes)) if !folders.is_empty() => {
                done.freed += bytes;
                done.gone.push(Gone {
                    at: now,
                    trigger,
                    project: root.to_string_lossy().into_owned(),
                    name: offer.name.clone(),
                    path: offer.path.clone(),
                    branch: offer.branch.clone(),
                    head: offer.head.clone(),
                    base: None,
                    what: What::Build,
                    folders,
                    bytes,
                    committed: offer.committed,
                });
            }
            Ok(_) => {}
            Err(err) => done.stopped.push((offer.name.clone(), err)),
        }
    }
    delete_trash(&moved);
    for gone in &done.gone {
        space::forget_size(&native(&gone.path));
    }
    for gone in done.gone.iter().filter(|g| g.trigger != Trigger::Restart) {
        if let Err(err) = record::append(world.data, gone) {
            log::warn!("worktrees: not recorded: {err}");
        }
    }
    let removed = done
        .gone
        .iter()
        .filter(|g| g.what == What::Worktree && g.trigger != Trigger::Restart)
        .count();
    let build = done.gone.iter().filter(|g| g.what == What::Build).count();
    let kept = plans.len().saturating_sub(removed + build);
    if removed + build > 0 {
        done.ran = Ran::Cleaned;
    }
    let entry = state.projects.entry(key).or_default();
    entry.last_run = now;
    entry.last_words = words(removed, build, done.freed, kept);
    record::write_state(world.data, &state)?;
    Ok(done)
}

/// "Bring back": the worktree `name` again, on its branch as it stands, in the folder of worktrees.
pub fn bring_back(project: &Path, name: &str, branch: &str) -> Result<String, String> {
    let made = crate::mission::make(project, "", name, Some(branch), None, false)?;
    Ok(made.path)
}

#[cfg(test)]
pub(crate) mod tests;
