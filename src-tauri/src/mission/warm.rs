//! A new worktree's Rust dependencies, compiled already: what the main checkout's `target/debug` holds of them is
//! copied into the worktree's own `target`, so that its first cargo command compiles the project alone.
//!
//! - **Never the project's own crates.** A stale copy of one could stand for the worktree's and have its tests run the
//!   main checkout's code. So what is copied is chosen, not what is left out: cargo names the folder of each unit's
//!   fingerprint `<package>-<hash>` and puts the same hash in the names of all the unit makes, whatever its target is
//!   called. A hash is kept when its package comes from a registry or from git in `Cargo.lock`, the main checkout's and
//!   the worktree's, and no package of that name is local in either. Whatever has no such hash is not copied, and cargo
//!   makes it again.
//! - **Never a copy of a build under way.** The list is read while no cargo is at work in the main checkout: its lock
//!   files are taken for that moment, not for the copy, so a build there waits for less than a second. Once copied,
//!   every file is checked to be the one of the list: if a build wrote one meanwhile, the copy is dropped.
//! - **Never a half-filled `target`.** The copy is made beside the worktrees, in `.warm`, and renamed into place whole.
//!   A `target` a cargo command made first stays, and the copy is dropped.
//!
//! A shared target folder would need no copy, but cargo gives the same crate the same file names in two worktrees: one
//! ran the other's tests. All of it runs in the background, and what fails is logged: cargo then compiles as it would
//! have. A project without Rust costs the listing of its root folder.

use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Condvar, LazyLock, Mutex};
use std::time::{Duration, Instant, SystemTime};

use serde::Serialize;

use super::{git, in_parallel};
use crate::sync::lock;
use crate::worktrees::safe::is_real_dir;

/// The folder beside the worktrees where a `target` is put together before it goes in its worktree: on the same disk, so
/// that it goes in one rename.
const WARM_FOLDER: &str = ".warm";

/// A copy that would leave less than this on the disk is not made, nor goes on.
const KEEP_FREE: u64 = 20 * 1024 * 1024 * 1024;

/// How many files are copied between two looks at the disk's free space.
const FLOOR_EVERY: usize = 200;

/// How long a build of the main checkout is waited for, and how often it is looked at.
const BUILD_WAIT: Duration = Duration::from_secs(180);
const BUILD_POLL: Duration = Duration::from_secs(2);

/// What an app that was closed in the middle of a copy left in `.warm` goes with a later copy, past this age.
const ABANDONED: Duration = Duration::from_secs(3600);

/// The locks cargo takes in `target/debug`, by its version: 1.99 holds the last two while it builds, an older one the first.
const CARGO_LOCKS: [&str; 3] = [".cargo-lock", ".cargo-build-lock", ".cargo-artifact-lock"];

/// The folders of `target/debug` that hold what cargo makes of the dependencies. Not `incremental`, the project's own.
const FINGERPRINTS: &str = ".fingerprint";
const BUILD: &str = "build";
const DEPS: &str = "deps";

/// One copy at a time: a mission makes several worktrees at once, and they would only crowd the disk.
static TURN: Mutex<()> = Mutex::new(());

/// A `target` being filled.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Filling {
    /// From the worktree's root, with forward slashes: `src-tauri/target`.
    pub folder: String,
    pub bytes: u64,
}

/// A file to copy, as the list found it.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Item {
    /// From `target/debug`.
    path: PathBuf,
    len: u64,
    modified: SystemTime,
}

#[derive(Debug, Default)]
struct Plan {
    files: Vec<Item>,
    bytes: u64,
    /// The compiled units, by their fingerprints.
    units: usize,
}

/// One cargo workspace of the project to fill in the new worktree.
#[derive(Debug, Clone)]
struct Job {
    /// Its folder in the main checkout, and in the worktree.
    from: PathBuf,
    to: PathBuf,
    /// Where its copy is put together.
    part: PathBuf,
}

/// How the copy of a worktree stands: what `warm_worktree` and the page's button answer.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum Warm {
    /// No cargo workspace in the worktree.
    NoRust,
    /// cargo builds elsewhere (a target-dir is set): a `target` here would be read by none.
    Elsewhere,
    /// Each workspace has a `target` already: a cargo command runs or ran there. Nothing is done.
    Present,
    /// Being copied in the background: about `left` seconds to go.
    Copying { bytes: u64, left: u64 },
    /// In place.
    Copied { bytes: u64 },
    /// Not there yet, and it may be copied now (`peek`).
    Ready,
    /// Not copied, and why: cargo then compiles them all itself, slower, never wrong.
    NotCopied { why: String },
}

/// The copies under way and the last one's end, by worktree: a second caller gets the same copy's state.
struct Copy {
    bytes: u64,
    begun: Instant,
    done: Option<Result<(), String>>,
}

static COPIES: LazyLock<(Mutex<HashMap<String, Copy>>, Condvar)> =
    LazyLock::new(|| (Mutex::new(HashMap::new()), Condvar::new()));

/// What a copy is reckoned to move per second, for "go on in N s".
const RATE: u64 = 150 * 1024 * 1024;

fn copy_key(worktree: &Path) -> String {
    worktree.to_string_lossy().replace('\\', "/").to_lowercase()
}

/// Fills the `target` of each cargo workspace of the worktree at `worktree`, a folder of `dir`, from the one of the
/// project at `root`, in the background, when its maker asked for it (`make_worktree`'s `rust`). Answers what is being
/// filled, with its size: nothing without Rust, without anything compiled there, or without the room.
pub(super) fn start(root: &Path, dir: &Path, worktree: &Path) -> Vec<Filling> {
    match begin(root, dir, worktree, KEEP_FREE) {
        Ok(filling) => filling,
        Err(not) => {
            log::info!("{} not filled: {not:?}", worktree.display());
            Vec::new()
        }
    }
}

/// `warm_worktree`, and the page's button: starts the copy unless it is there, under way or not needed, and waits for
/// it `wait` at most. A second caller gets the same copy's state; a `target` the cleanup took is copied again.
pub fn warm(root: &Path, dir: &Path, worktree: &Path, wait: Duration) -> Warm {
    let key = copy_key(worktree);
    {
        let mut copies = lock(&COPIES.0);
        match copies.get(&key).map(|copy| copy.done.clone()) {
            Some(None) => {
                drop(copies);
                return wait_for(&key, wait);
            }
            Some(Some(Ok(()))) if !workspaces_without_target(root, worktree).is_empty() => {
                copies.remove(&key);
            }
            Some(Some(_)) => {
                let answer = settled(copies.get(&key).unwrap());
                copies.remove(&key);
                if matches!(answer, Warm::Copied { .. }) {
                    return Warm::Present;
                }
            }
            None => {}
        }
    }
    match begin(root, dir, worktree, KEEP_FREE) {
        Ok(_) => wait_for(&key, wait),
        Err(not) => not,
    }
}

/// How the copy of the worktree stands, without starting one: for the page's button. `Ready`: it may be copied now.
pub fn peek(root: &Path, worktree: &Path) -> Warm {
    if let Some(copy) = lock(&COPIES.0).get(&copy_key(worktree))
        && copy.done.is_none()
    {
        return settled(copy);
    }
    if !has_rust(worktree) {
        return Warm::NoRust;
    }
    let built = workspaces(root, worktree);
    if built.is_empty() {
        return Warm::NotCopied {
            why: "nothing is compiled in the project's own checkout".into(),
        };
    }
    let home = cargo_home();
    if built
        .iter()
        .any(|folder| builds_elsewhere(&worktree.join(folder), home.as_deref()))
    {
        return Warm::Elsewhere;
    }
    if workspaces_without_target(root, worktree).is_empty() {
        return Warm::Present;
    }
    Warm::Ready
}

/// The state of a copy that ended.
fn settled(copy: &Copy) -> Warm {
    match &copy.done {
        Some(Ok(())) => Warm::Copied { bytes: copy.bytes },
        Some(Err(why)) => Warm::NotCopied { why: why.clone() },
        None => Warm::Copying {
            bytes: copy.bytes,
            left: (copy.bytes / RATE)
                .saturating_sub(copy.begun.elapsed().as_secs())
                .max(5),
        },
    }
}

fn wait_for(key: &str, wait: Duration) -> Warm {
    let (copies, ended) = &*COPIES;
    let until = Instant::now() + wait;
    let mut held = lock(copies);
    loop {
        let Some(copy) = held.get(key) else {
            return Warm::NotCopied {
                why: "the copy was lost".into(),
            };
        };
        let now = Instant::now();
        if copy.done.is_some() || now >= until {
            return settled(copy);
        }
        held = ended
            .wait_timeout(held, until - now)
            .map(|(guard, _)| guard)
            .unwrap_or_else(|poisoned| poisoned.into_inner().0);
    }
}

/// The workspaces of the worktree with no `target` yet.
fn workspaces_without_target(root: &Path, worktree: &Path) -> Vec<String> {
    workspaces(root, worktree)
        .into_iter()
        .filter(|folder| !worktree.join(folder).join("target").exists())
        .collect()
}

/// Whether the worktree has a cargo workspace (its root, or a folder directly in it), built or not.
pub(crate) fn has_rust(worktree: &Path) -> bool {
    worktree.join("Cargo.toml").is_file()
        || std::fs::read_dir(worktree)
            .into_iter()
            .flatten()
            .flatten()
            .any(|entry| {
                !entry.file_name().to_string_lossy().starts_with('.')
                    && entry.path().join("Cargo.toml").is_file()
            })
}

/// Whether cargo, started in `folder`, builds elsewhere than in its `target`: a target-dir in the environment or in a
/// cargo config of `folder`, its parents, or `cargo_home`. Only `build.target-dir` is read of these files: nothing else
/// of them is kept, logged or shown, and none is ever written.
fn builds_elsewhere(folder: &Path, cargo_home: Option<&Path>) -> bool {
    if ["CARGO_TARGET_DIR", "CARGO_BUILD_TARGET_DIR"]
        .iter()
        .any(|name| std::env::var_os(name).is_some())
    {
        return true;
    }
    let sets = |file: PathBuf| {
        std::fs::read_to_string(file)
            .ok()
            .and_then(|text| text.parse::<toml::Table>().ok())
            .is_some_and(|config| {
                config
                    .get("build")
                    .and_then(|build| build.as_table())
                    .is_some_and(|build| build.contains_key("target-dir"))
            })
    };
    let homes = cargo_home.map(Path::to_path_buf);
    folder
        .ancestors()
        .map(|at| at.join(".cargo"))
        .chain(homes)
        .any(|cargo| sets(cargo.join("config.toml")) || sets(cargo.join("config")))
}

/// The user's cargo folder, whose config may set a target-dir: `CARGO_HOME`, else `~/.cargo`. None in a test.
fn cargo_home() -> Option<PathBuf> {
    if cfg!(test) {
        return None;
    }
    std::env::var_os("CARGO_HOME")
        .map(PathBuf::from)
        .or_else(|| {
            std::env::var_os("USERPROFILE")
                .or_else(|| std::env::var_os("HOME"))
                .map(|home| PathBuf::from(home).join(".cargo"))
        })
}

/// Starts the copy of each workspace of the worktree with no `target` yet, in the background, registered in `COPIES`.
/// Err: why none starts.
fn begin(root: &Path, dir: &Path, worktree: &Path, keep_free: u64) -> Result<Vec<Filling>, Warm> {
    begin_with(root, dir, worktree, keep_free, cargo_home().as_deref())
}

fn begin_with(
    root: &Path,
    dir: &Path,
    worktree: &Path,
    keep_free: u64,
    cargo_home: Option<&Path>,
) -> Result<Vec<Filling>, Warm> {
    if !has_rust(worktree) {
        return Err(Warm::NoRust);
    }
    let built = workspaces(root, worktree);
    if built.is_empty() {
        return Err(Warm::NotCopied {
            why: "nothing is compiled in the project's own checkout".into(),
        });
    }
    if built
        .iter()
        .any(|folder| builds_elsewhere(&worktree.join(folder), cargo_home))
    {
        return Err(Warm::Elsewhere);
    }
    let todo = workspaces_without_target(root, worktree);
    if todo.is_empty() {
        return Err(Warm::Present);
    }
    let mut filling = Vec::new();
    let mut jobs = Vec::new();
    let mut why = Vec::new();
    let name = worktree
        .file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned();
    for folder in todo {
        let target = match folder.as_str() {
            "" => "target".to_string(),
            folder => format!("{folder}/target"),
        };
        // A `target` git does not ignore would be committed with the agent's work.
        if git(
            worktree,
            &["check-ignore", "-q", &format!("{target}/debug")],
        )
        .is_err()
        {
            why.push(format!("git does not ignore {target}"));
            continue;
        }
        let job = Job {
            from: root.join(&folder),
            to: worktree.join(&folder),
            part: dir
                .join(WARM_FOLDER)
                .join(format!("{name}-{}", jobs.len() + 1)),
        };
        match job
            .writes_inside()
            .and_then(|()| job.plan())
            .and_then(|plan| {
                room_for(free_space(dir), plan.bytes, keep_free)?;
                Ok(plan.bytes)
            }) {
            Ok(bytes) => {
                filling.push(Filling {
                    folder: target,
                    bytes,
                });
                jobs.push(job);
            }
            Err(err) => why.push(format!("{target}: {err}")),
        }
    }
    if jobs.is_empty() {
        return Err(Warm::NotCopied {
            why: why.join("; "),
        });
    }
    let key = copy_key(worktree);
    {
        let mut copies = lock(&COPIES.0);
        if copies.get(&key).is_some_and(|copy| copy.done.is_none()) {
            // Another caller began it meanwhile: its copy is the one.
            return Ok(filling);
        }
        copies.insert(
            key.clone(),
            Copy {
                bytes: filling.iter().map(|f| f.bytes).sum(),
                begun: Instant::now(),
                done: None,
            },
        );
    }
    std::thread::spawn(move || {
        let mut ended = Ok(());
        for job in jobs {
            let begun = Instant::now();
            let shown = job.to.display().to_string();
            match job.fill(keep_free) {
                Ok(plan) => log::info!(
                    "target of {shown} filled in {} s: {} compiled units, {} MB",
                    begun.elapsed().as_secs(),
                    plan.units,
                    plan.bytes / 1_000_000
                ),
                Err(why) => {
                    log::warn!("target of {shown} not filled: {why}");
                    ended = Err(why);
                }
            }
        }
        let (copies, done) = &*COPIES;
        if let Some(copy) = lock(copies).get_mut(&key) {
            copy.done = Some(ended);
        }
        done.notify_all();
    });
    Ok(filling)
}

/// The folders of the project at `root` that hold a cargo workspace someone built there, and that the worktree has too:
/// the root itself, or a folder directly in it (`src-tauri`).
fn workspaces(root: &Path, worktree: &Path) -> Vec<String> {
    let inside = std::fs::read_dir(root)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
        .filter_map(|entry| entry.file_name().into_string().ok())
        .filter(|name| !name.starts_with('.'));
    let mut found: Vec<String> = std::iter::once(String::new())
        .chain(inside)
        .filter(|folder| {
            let at = root.join(folder);
            at.join("Cargo.lock").is_file()
                && at.join("target/debug").join(FINGERPRINTS).is_dir()
                && worktree.join(folder).join("Cargo.toml").is_file()
        })
        .collect();
    found.sort();
    found
}

/// The names of the packages of a `Cargo.lock`: those that come from a registry or from git, and the local ones, which
/// have no source (the workspace's members, path dependencies, patched ones).
fn packages(lock: &str) -> (HashSet<String>, HashSet<String>) {
    let (mut sourced, mut local) = (HashSet::new(), HashSet::new());
    let mut name: Option<String> = None;
    let mut source = false;
    let mut package = false;
    let value = |line: &str, key: &str| {
        let rest = line.strip_prefix(key)?.trim_start().strip_prefix('=')?;
        Some(rest.trim().trim_matches('"').to_string())
    };
    for line in lock.lines().map(str::trim).chain(["[end]"]) {
        if line.starts_with('[') {
            if let Some(name) = name.take().filter(|_| package) {
                if source {
                    sourced.insert(name);
                } else {
                    local.insert(name);
                }
            }
            package = line == "[[package]]";
            source = false;
        } else if let Some(found) = value(line, "name") {
            name = Some(found);
        } else if value(line, "source").is_some() {
            source = true;
        }
    }
    (sourced, local)
}

/// `itoa-436a90c02accae2d` as its name and its hash.
fn split_hash(text: &str) -> Option<(&str, &str)> {
    let (name, hash) = text.rsplit_once('-')?;
    let is_hash = hash.len() == 16
        && hash
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b));
    (is_hash && !name.is_empty()).then_some((name, hash))
}

/// The entries of `folder` by name. A name that is not text is none of cargo's.
fn entries(folder: &Path) -> Result<Vec<(String, std::fs::DirEntry)>, String> {
    let read = std::fs::read_dir(folder).map_err(|err| format!("{}: {err}", folder.display()))?;
    Ok(read
        .flatten()
        .filter_map(|entry| Some((entry.file_name().into_string().ok()?, entry)))
        .collect())
}

/// The files under `folder` (from `debug`), added to `files`. False when it holds a link, which is not copied.
fn walk(debug: &Path, folder: &Path, files: &mut Vec<Item>) -> Result<bool, String> {
    for (name, entry) in entries(&debug.join(folder))? {
        let path = folder.join(name);
        let kind = entry.file_type().map_err(|err| err.to_string())?;
        if kind.is_symlink() || (kind.is_dir() && !walk(debug, &path, files)?) {
            return Ok(false);
        }
        if kind.is_file() {
            files.push(item(debug, path)?);
        }
    }
    Ok(true)
}

fn item(debug: &Path, path: PathBuf) -> Result<Item, String> {
    let full = debug.join(&path);
    let told = |err: std::io::Error| format!("{}: {err}", full.display());
    let meta = std::fs::metadata(&full).map_err(told)?;
    Ok(Item {
        len: meta.len(),
        modified: meta.modified().map_err(told)?,
        path,
    })
}

/// What to copy of `debug`, a `target/debug`: the units of the packages that are sourced in one of `locks` and local in
/// none, each whole or not at all.
fn plan_of(debug: &Path, locks: &[String]) -> Result<Plan, String> {
    let (mut sourced, mut local) = (HashSet::new(), HashSet::new());
    for lock in locks {
        let (theirs, own) = packages(lock);
        sourced.extend(theirs);
        local.extend(own);
    }
    let copied = |package: &str| sourced.contains(package) && !local.contains(package);
    let fingerprints = entries(&debug.join(FINGERPRINTS))?;
    let mut kept: HashSet<&str> = HashSet::new();
    let mut other: HashSet<&str> = HashSet::new();
    for (package, hash) in fingerprints.iter().filter_map(|(name, _)| split_hash(name)) {
        if copied(package) {
            kept.insert(hash);
        } else {
            other.insert(hash);
        }
    }
    kept.retain(|hash| !other.contains(hash));
    let mut files = Vec::new();
    // First what may hold a link: such a unit is left out of all three.
    for (name, _) in entries(&debug.join(BUILD)).unwrap_or_default() {
        let Some((_, hash)) = split_hash(&name).filter(|(_, hash)| kept.contains(hash)) else {
            continue;
        };
        let mut found = Vec::new();
        if walk(debug, &Path::new(BUILD).join(&name), &mut found)? {
            files.append(&mut found);
        } else {
            kept.remove(hash);
        }
    }
    let mut units = 0;
    for (name, _) in &fingerprints {
        if split_hash(name).is_some_and(|(_, hash)| kept.contains(hash)) {
            walk(debug, &Path::new(FINGERPRINTS).join(name), &mut files)?;
            units += 1;
        }
    }
    for (name, entry) in entries(&debug.join(DEPS))? {
        // `libitoa-436a90c02accae2d.rmeta`, `x-436a90c02accae2d.dll.lib`
        let stem = name.split('.').next().unwrap_or_default();
        if split_hash(stem).is_some_and(|(_, hash)| kept.contains(hash))
            && entry.file_type().is_ok_and(|kind| kind.is_file())
        {
            files.push(item(debug, Path::new(DEPS).join(&name))?);
        }
    }
    if units == 0 {
        return Err("nothing compiled to copy".to_string());
    }
    Ok(Plan {
        bytes: files.iter().map(|file| file.len).sum(),
        files,
        units,
    })
}

/// Cargo's locks on `debug`, taken as cargo takes them: no cargo is at work there while they are held. None when one is,
/// an error when there is none of them: a cargo whose locks this does not know.
pub(crate) fn idle(debug: &Path) -> Result<Option<Vec<File>>, String> {
    let mut held = Vec::new();
    for name in CARGO_LOCKS {
        let Ok(file) = File::options()
            .read(true)
            .write(true)
            .open(debug.join(name))
        else {
            continue;
        };
        match file.try_lock() {
            Ok(()) => held.push(file),
            Err(std::fs::TryLockError::WouldBlock) => return Ok(None),
            Err(std::fs::TryLockError::Error(err)) => return Err(format!("{name}: {err}")),
        }
    }
    if held.is_empty() {
        return Err("no lock of cargo's in it".to_string());
    }
    Ok(Some(held))
}

/// Refuses a copy of `bytes` that would leave less than `keep` of what is `free` on its disk, or of a disk that does not
/// say what is.
fn room_for(free: Option<u64>, bytes: u64, keep: u64) -> Result<(), String> {
    const MB: u64 = 1024 * 1024;
    match free {
        None => Err("the free space of the disk is not known".to_string()),
        Some(free) if free < bytes.saturating_add(keep) => Err(format!(
            "{} MB to copy, {} MB free: less than {} MB would be left",
            bytes / MB,
            free / MB,
            keep / MB
        )),
        Some(_) => Ok(()),
    }
}

/// The bytes the user may still write on the disk of `dir`, a folder that is there.
#[cfg(windows)]
pub(crate) fn free_space(dir: &Path) -> Option<u64> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
    let wide: Vec<u16> = dir.as_os_str().encode_wide().chain([0]).collect();
    let mut free = 0u64;
    // SAFETY: `wide` is a string ended by a zero, `free` is written by the call, and the two totals are not asked for.
    let told = unsafe {
        GetDiskFreeSpaceExW(
            wide.as_ptr(),
            &mut free,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
        )
    };
    (told != 0).then_some(free)
}

#[cfg(not(windows))]
pub(crate) fn free_space(dir: &Path) -> Option<u64> {
    let output = std::process::Command::new("df")
        .arg("-Pk")
        .arg(dir)
        .output()
        .ok()?;
    free_of_df(&String::from_utf8_lossy(&output.stdout))
}

/// The free bytes `df -Pk` tells: the number before the percentage, whatever spaces the names around them hold.
#[cfg(any(test, not(windows)))]
fn free_of_df(output: &str) -> Option<u64> {
    let words: Vec<&str> = output.lines().last()?.split_whitespace().collect();
    let percent = words.iter().position(|word| {
        word.strip_suffix('%')
            .is_some_and(|number| number.parse::<u32>().is_ok())
    })?;
    let blocks: u64 = words.get(percent.checked_sub(1)?)?.parse().ok()?;
    blocks.checked_mul(1024)
}

/// Copies a file with its time of change, which cargo reads: `std::fs::copy` keeps it on Windows only. Never a hard
/// link: a linker that writes in place would change the main checkout's.
fn copy(from: &Path, to: &Path, modified: SystemTime) -> std::io::Result<()> {
    std::fs::copy(from, to)?;
    if cfg!(not(windows)) {
        File::open(to)?.set_modified(modified)?;
    }
    Ok(())
}

impl Job {
    fn debug(&self) -> PathBuf {
        self.from.join("target").join("debug")
    }

    fn target(&self) -> PathBuf {
        self.to.join("target")
    }

    fn plan(&self) -> Result<Plan, String> {
        let locks: Vec<String> = [&self.from, &self.to]
            .iter()
            .filter_map(|folder| std::fs::read_to_string(folder.join("Cargo.lock")).ok())
            .collect();
        plan_of(&self.debug(), &locks)
    }

    /// Waits for the main checkout to have no cargo at work, then does `read` while none can start.
    fn while_idle<T>(
        &self,
        wait: Duration,
        read: impl FnOnce() -> Result<T, String>,
    ) -> Result<T, String> {
        let begun = Instant::now();
        loop {
            if let Some(_held) = idle(&self.debug())? {
                return read();
            }
            if self.target().exists() {
                return Err(TAKEN.to_string());
            }
            if begun.elapsed() >= wait {
                return Err("the main checkout is being built".to_string());
            }
            std::thread::sleep(BUILD_POLL.min(wait));
        }
    }

    /// Fills the worktree's `target`, or leaves it as it is and says why.
    fn fill(&self, keep_free: u64) -> Result<Plan, String> {
        self.writes_inside()?;
        let _turn = lock(&TURN);
        if let Some(warm) = self.part.parent() {
            // What stands in it is deleted without asking whose it is: never through a link, where it is another's.
            if std::fs::symlink_metadata(warm).is_ok() && !is_real_dir(warm) {
                return Err(format!("{} is a link to another folder", warm.display()));
            }
            clear_abandoned(warm);
        }
        let filled = self
            .put_together(keep_free, BUILD_WAIT)
            .and_then(|plan| self.put_in_place().map(|()| plan));
        if self.part.exists()
            && let Err(err) = std::fs::remove_dir_all(&self.part)
        {
            log::warn!("{} not deleted: {err}", self.part.display());
        }
        // Only when it is empty: another copy may be in it.
        let _ = self.part.parent().map(std::fs::remove_dir);
        filled
    }

    /// The workspace folder the `target` goes in is the worktree's own: a real folder, not a link (a junction, a
    /// symbolic link) that would have the copy written into another project. Its real place is read, never the path.
    fn writes_inside(&self) -> Result<(), String> {
        let shown = self.to.display();
        if !is_real_dir(&self.to) {
            return Err(format!(
                "{shown} is a link or no folder: nothing is written through it"
            ));
        }
        let real = |path: &Path| {
            std::fs::canonicalize(path).map_err(|err| format!("{}: {err}", path.display()))
        };
        let parent = self
            .to
            .parent()
            .ok_or_else(|| format!("{shown} has no parent"))?;
        let expected = real(parent)?.join(self.to.file_name().unwrap_or_default());
        if !crate::worktrees::safe::same_folder(&real(&self.to)?.to_string_lossy(), &expected) {
            return Err(format!(
                "{shown} leads elsewhere: nothing is written through it"
            ));
        }
        Ok(())
    }

    /// Renames the copy into the worktree, whole: onto a `target` that is there, the rename fails. Tried again for a few
    /// seconds, as an antivirus still reading a file of the copy refuses it on Windows.
    fn put_in_place(&self) -> Result<(), String> {
        let mut tries = 0;
        loop {
            let Err(err) = std::fs::rename(self.part.join("target"), self.target()) else {
                return Ok(());
            };
            if self.target().exists() {
                return Err(TAKEN.to_string());
            }
            tries += 1;
            if !self.to.exists() || tries == 20 {
                return Err(format!("not put in place: {err}"));
            }
            std::thread::sleep(Duration::from_millis(500));
        }
    }

    /// Copies what `plan` lists into `part`, and checks that it is what the main checkout still holds.
    fn put_together(&self, keep_free: u64, wait: Duration) -> Result<Plan, String> {
        let told = |err: std::io::Error| err.to_string();
        if self.target().exists() {
            return Err(TAKEN.to_string());
        }
        let debug = self.debug();
        let plan = self.while_idle(wait, || self.plan())?;
        let to = self.part.join("target").join("debug");
        if self.part.exists() {
            std::fs::remove_dir_all(&self.part).map_err(told)?;
        }
        std::fs::create_dir_all(&to).map_err(told)?;
        room_for(free_space(&to), plan.bytes, keep_free)?;
        let folders: HashSet<&Path> = plan.files.iter().filter_map(|f| f.path.parent()).collect();
        for folder in folders {
            std::fs::create_dir_all(to.join(folder)).map_err(told)?;
        }
        // Cargo writes it in the `target` it makes: backups leave such a folder out.
        let tag = "CACHEDIR.TAG";
        let _ = std::fs::copy(
            self.from.join("target").join(tag),
            self.part.join("target").join(tag),
        );
        let stopped = AtomicBool::new(false);
        let done = AtomicUsize::new(0);
        let failures = in_parallel(&plan.files, |file| {
            if stopped.load(Ordering::Relaxed) {
                return None;
            }
            // The floor, checked again as it goes: something else may fill the disk meanwhile.
            let low = done.fetch_add(1, Ordering::Relaxed) % FLOOR_EVERY == FLOOR_EVERY - 1
                && free_space(&to).is_none_or(|free| free < keep_free);
            let failure = if low {
                Some(format!(
                    "the disk would be left with less than {} GB",
                    keep_free / (1024 * 1024 * 1024)
                ))
            } else if self.target().exists() {
                Some(TAKEN.to_string())
            } else {
                copy(&debug.join(&file.path), &to.join(&file.path), file.modified)
                    .err()
                    .map(|err| format!("{}: {err}", file.path.display()))
            };
            if failure.is_some() {
                stopped.store(true, Ordering::Relaxed);
            }
            failure
        });
        if let Some(failure) = failures.into_iter().flatten().next() {
            return Err(failure);
        }
        self.while_idle(wait, || unchanged(&debug, &plan.files))?;
        Ok(plan)
    }
}

/// Whether `debug` still holds each of `files` as it was listed.
fn unchanged(debug: &Path, files: &[Item]) -> Result<(), String> {
    match files
        .iter()
        .find(|file| item(debug, file.path.clone()).ok().as_ref() != Some(*file))
    {
        Some(file) => Err(format!(
            "{} changed while it was copied",
            file.path.display()
        )),
        None => Ok(()),
    }
}

const TAKEN: &str = "a cargo command made its target first";

/// At the app's start: what a copy cut short by the app's closing left in the `.warm` of the project `root`, by the
/// same rule as before a copy (`clear_abandoned`). Nothing in a folder of worktrees that is a link or is not there.
pub fn clear_left_parts(root: &Path) {
    // A copy of this run is never one an app left: at the start there is none, and none is touched.
    if lock(&COPIES.0).values().any(|copy| copy.done.is_none()) {
        return;
    }
    let _turn = lock(&TURN);
    for dir in crate::worktrees::home::homes(root) {
        if !is_real_dir(&dir) {
            continue;
        }
        let warm = dir.join(WARM_FOLDER);
        clear_abandoned(&warm);
        // Only when it is empty.
        let _ = std::fs::remove_dir(&warm);
    }
}

/// Deletes the copies an app closed in the middle of them left in `warm`: only folders named as a copy is
/// (`<worktree>-<n>`), never a link, a file or anything else put there.
fn clear_abandoned(warm: &Path) {
    if !is_real_dir(warm) {
        return;
    }
    for (name, entry) in entries(warm).unwrap_or_default() {
        let copy = name.rsplit_once('-').is_some_and(|(worktree, n)| {
            !worktree.is_empty() && !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit())
        });
        if !copy || !is_real_dir(&entry.path()) {
            continue;
        }
        let old = entry
            .metadata()
            .and_then(|meta| meta.modified())
            .is_ok_and(|at| at.elapsed().is_ok_and(|age| age > ABANDONED));
        if old && let Err(err) = std::fs::remove_dir_all(entry.path()) {
            log::warn!("{name} in {} not deleted: {err}", warm.display());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::tests::{commit, project, run};
    use super::*;

    const LOCK: &str = r#"# This file is automatically @generated by Cargo.
version = 4

[[package]]
name = "app"
version = "0.1.0"
dependencies = [
 "itoa",
 "my-helper",
]

[[package]]
name = "forked"
version = "1.0.0"

[[package]]
name = "from-git"
version = "0.2.0"
source = "git+https://example.com/from-git#0123456789abcdef"

[[package]]
name = "itoa"
version = "1.0.0"
source = "registry+https://github.com/rust-lang/crates.io-index"
checksum = "00"

[[package]]
name = "md-5"
version = "0.10.0"
source = "registry+https://github.com/rust-lang/crates.io-index"

[[package]]
name = "my-helper"
version = "0.1.0"

[[patch.unused]]
name = "never-used"
version = "1.0.0"
"#;

    const H: [&str; 9] = [
        "00000000000000a0",
        "00000000000000a1",
        "00000000000000a2",
        "00000000000000a3",
        "00000000000000a4",
        "00000000000000a5",
        "00000000000000a6",
        "00000000000000a7",
        "00000000000000a8",
    ];

    fn put(folder: &Path, path: &str, text: &str) {
        let full = folder.join(path);
        std::fs::create_dir_all(full.parent().unwrap()).unwrap();
        std::fs::write(full, text).unwrap();
    }

    /// What cargo leaves in `target/debug`, with the names it gives: `app`, the project's own, whose targets are named
    /// otherwise than it is, `my-helper` a path dependency, `forked` a patched crate, the rest from elsewhere.
    fn fill_target(debug: &Path) {
        for (hash, package, made) in [
            // The project's: its library, its tests, a bin, an example, its build script, each by another name.
            (
                H[0],
                "app",
                &[
                    "deps/libapp_lib-@.rlib",
                    "deps/app_lib-@.d",
                    "deps/app_lib-@.exe",
                ][..],
            ),
            (
                H[1],
                "app",
                &["deps/serve-@.exe", "deps/serve-@.serve.0abc.rcgu.o"],
            ),
            (
                H[2],
                "app",
                &[
                    "build/app-@/build-script-build.exe",
                    "build/app-@/out/gen.rs",
                ],
            ),
            (H[3], "my-helper", &["deps/libmy_helper-@.rmeta"]),
            (H[4], "forked", &["deps/libforked-@.rlib"]),
            (
                H[5],
                "itoa",
                &[
                    "deps/libitoa-@.rlib",
                    "deps/libitoa-@.rmeta",
                    "deps/itoa-@.d",
                ],
            ),
            // A library that has not its package's name, with a build script.
            (
                H[6],
                "md-5",
                &[
                    "deps/libmd5-@.rlib",
                    "build/md-5-@/output",
                    "build/md-5-@/out/a/b.rs",
                ],
            ),
            (
                H[7],
                "from-git",
                &["deps/from_git-@.dll", "deps/from_git-@.dll.lib"],
            ),
            // Of a crate the lock no longer names.
            (H[8], "long-gone", &["deps/liblong_gone-@.rlib"]),
        ] {
            put(
                debug,
                &format!("{FINGERPRINTS}/{package}-{hash}/invoked.timestamp"),
                "t",
            );
            for path in made {
                put(debug, &path.replace('@', hash), package);
            }
        }
        for path in [
            "app.exe",
            "libapp_lib.rlib",
            "incremental/app-1x/s-1/a.o",
            "examples/demo.exe",
            "deps/libapp_lib.rlib",
            "deps/libno_fingerprint-00000000000000ff.rlib",
            "deps/libitoa-shorthash.rlib",
            ".cargo-lock",
            ".cargo-build-lock",
        ] {
            put(debug, path, "x");
        }
    }

    fn listed(plan: &Plan) -> Vec<String> {
        let mut paths: Vec<String> = plan
            .files
            .iter()
            .map(|file| file.path.to_string_lossy().replace('\\', "/"))
            .collect();
        paths.sort();
        paths
    }

    fn copied() -> Vec<String> {
        let mut paths = vec![
            format!(".fingerprint/from-git-{}/invoked.timestamp", H[7]),
            format!(".fingerprint/itoa-{}/invoked.timestamp", H[5]),
            format!(".fingerprint/md-5-{}/invoked.timestamp", H[6]),
            format!("build/md-5-{}/out/a/b.rs", H[6]),
            format!("build/md-5-{}/output", H[6]),
            format!("deps/from_git-{}.dll", H[7]),
            format!("deps/from_git-{}.dll.lib", H[7]),
            format!("deps/itoa-{}.d", H[5]),
            format!("deps/libitoa-{}.rlib", H[5]),
            format!("deps/libitoa-{}.rmeta", H[5]),
            format!("deps/libmd5-{}.rlib", H[6]),
        ];
        paths.sort();
        paths
    }

    #[test]
    fn a_lockfile_tells_the_local_packages_from_the_others() {
        let (sourced, local) = packages(LOCK);
        let set = |names: &[&str]| names.iter().map(|name| name.to_string()).collect();
        assert_eq!(sourced, set(&["from-git", "itoa", "md-5"]));
        assert_eq!(local, set(&["app", "forked", "my-helper"]));
    }

    #[test]
    fn nothing_of_the_projects_own_crates_is_copied() {
        let tmp = tempfile::tempdir().unwrap();
        fill_target(tmp.path());
        let plan = plan_of(tmp.path(), &[LOCK.to_string()]).unwrap();
        assert_eq!(listed(&plan), copied());
        assert_eq!(plan.units, 3);
        // A crate that is local in the worktree's lock is left out too, though the main checkout has it from elsewhere.
        let theirs = "[[package]]\nname = \"itoa\"\nversion = \"1.0.0\"\n".to_string();
        let plan = plan_of(tmp.path(), &[LOCK.to_string(), theirs]).unwrap();
        assert!(!listed(&plan).iter().any(|path| path.contains("itoa")));
        // Nor is a hash two packages share, should one be the project's.
        put(tmp.path(), &format!("{FINGERPRINTS}/app-{}/x", H[6]), "x");
        let plan = plan_of(tmp.path(), &[LOCK.to_string()]).unwrap();
        assert!(!listed(&plan).iter().any(|path| path.contains("md")));
        // Without a lockfile nothing tells them apart.
        assert!(plan_of(tmp.path(), &[]).is_err());
    }

    fn job(folder: &Path) -> Job {
        let job = Job {
            from: folder.join("proj"),
            to: folder
                .join("proj")
                .join(".dummyplane")
                .join("worktrees")
                .join("x"),
            part: folder
                .join("proj")
                .join(".dummyplane")
                .join("worktrees")
                .join(WARM_FOLDER)
                .join("x-1"),
        };
        put(&job.from, "Cargo.lock", LOCK);
        put(&job.from, "target/CACHEDIR.TAG", "tag");
        fill_target(&job.debug());
        std::fs::create_dir_all(&job.to).unwrap();
        job
    }

    fn files_under(folder: &Path) -> Vec<String> {
        let mut found = Vec::new();
        walk(folder, Path::new(""), &mut found).unwrap();
        listed(&Plan {
            files: found,
            ..Plan::default()
        })
    }

    #[test]
    fn a_target_is_filled_whole_with_its_times_kept() {
        let tmp = tempfile::tempdir().unwrap();
        let job = job(tmp.path());
        let rlib = format!("deps/libitoa-{}.rlib", H[5]);
        let old = SystemTime::UNIX_EPOCH + Duration::from_secs(1_700_000_000);
        File::options()
            .write(true)
            .open(job.debug().join(&rlib))
            .unwrap()
            .set_modified(old)
            .unwrap();
        job.fill(0).unwrap();
        assert_eq!(files_under(&job.target().join("debug")), copied());
        assert!(job.target().join("CACHEDIR.TAG").is_file());
        let made = job.target().join("debug").join(&rlib);
        assert_eq!(std::fs::metadata(&made).unwrap().modified().unwrap(), old);
        // A copy, not a link: what is written there is the worktree's alone.
        std::fs::write(&made, "theirs").unwrap();
        assert_eq!(
            std::fs::read_to_string(job.debug().join(&rlib)).unwrap(),
            "itoa"
        );
        assert!(!job.part.parent().unwrap().exists());
    }

    #[test]
    fn a_target_a_cargo_command_made_first_stays() {
        let tmp = tempfile::tempdir().unwrap();
        let job = job(tmp.path());
        put(&job.target(), "debug/mine.txt", "mine");
        assert_eq!(job.fill(0).unwrap_err(), TAKEN);
        // Made while the copy was: it is put in place onto nothing.
        std::fs::create_dir_all(job.part.join("target/debug/deps")).unwrap();
        assert_eq!(job.put_in_place().unwrap_err(), TAKEN);
        assert_eq!(files_under(&job.target()), ["debug/mine.txt"]);
    }

    #[test]
    fn a_build_under_way_is_never_copied() {
        let tmp = tempfile::tempdir().unwrap();
        let job = job(tmp.path());
        let wait = Duration::from_millis(50);
        for name in [".cargo-lock", ".cargo-build-lock"] {
            let building = File::options()
                .read(true)
                .write(true)
                .open(job.debug().join(name))
                .unwrap();
            building.lock().unwrap();
            assert_eq!(
                job.put_together(0, wait).unwrap_err(),
                "the main checkout is being built",
                "{name}"
            );
            drop(building);
            job.put_together(0, wait).unwrap();
        }
        // A cargo whose locks are not known may be at work.
        for name in [".cargo-lock", ".cargo-build-lock"] {
            std::fs::remove_file(job.debug().join(name)).unwrap();
        }
        assert!(job.put_together(0, wait).is_err());
    }

    #[test]
    fn a_file_a_build_wrote_meanwhile_drops_the_copy() {
        let tmp = tempfile::tempdir().unwrap();
        let job = job(tmp.path());
        let plan = job.plan().unwrap();
        assert_eq!(unchanged(&job.debug(), &plan.files), Ok(()));
        let rlib = job.debug().join(format!("deps/libitoa-{}.rlib", H[5]));
        std::fs::write(&rlib, "rebuilt").unwrap();
        assert!(unchanged(&job.debug(), &plan.files).is_err());
        std::fs::remove_file(&rlib).unwrap();
        assert!(unchanged(&job.debug(), &plan.files).is_err());
    }

    #[test]
    fn a_disk_that_would_be_left_short_gets_no_copy() {
        assert!(room_for(Some(100), 80, 20).is_ok());
        assert!(room_for(Some(99), 80, 20).is_err());
        assert!(room_for(None, 1, 0).is_err());
        assert!(room_for(Some(5), 1, u64::MAX).is_err());
        let tmp = tempfile::tempdir().unwrap();
        assert!(free_space(tmp.path()).unwrap() > 0);
        let job = job(tmp.path());
        assert!(job.fill(u64::MAX).is_err());
        assert!(!job.target().exists() && !job.part.exists());
        assert_eq!(
            free_of_df(
                "Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/disk 1 1000 400 600 40% /Volumes/My Disk\n"
            ),
            Some(600 * 1024)
        );
        assert_eq!(free_of_df("df: no such folder"), None);
    }

    /// The project as a repository: its workspace in `src-tauri`, built, `target` ignored.
    fn rust_project() -> Option<(tempfile::TempDir, PathBuf)> {
        let (parent, proj) = project()?;
        std::fs::create_dir(proj.join("src-tauri")).unwrap();
        commit(&proj, "src-tauri/Cargo.toml", "[package]\n", "manifest");
        commit(&proj, "src-tauri/Cargo.lock", LOCK, "lock");
        fill_target(&proj.join("src-tauri/target/debug"));
        Some((parent, proj))
    }

    fn start_keeping(root: &Path, dir: &Path, worktree: &Path, keep_free: u64) -> Vec<Filling> {
        begin_with(root, dir, worktree, keep_free, None).unwrap_or_default()
    }

    #[test]
    fn a_new_worktree_of_a_rust_project_is_filled_in_the_background() {
        let Some((parent, proj)) = rust_project() else {
            return;
        };
        let dir = parent
            .path()
            .join("proj")
            .join(".dummyplane")
            .join("worktrees");
        let add = |name: &str| {
            let path = dir.join(name);
            run(
                &proj,
                &["worktree", "add", "-q", &path.to_string_lossy(), "-b", name],
            );
            path
        };
        // Not ignored, it would be committed with the agent's work.
        assert_eq!(start_keeping(&proj, &dir, &add("seen"), 0), []);
        commit(&proj, ".gitignore", "target/\n", "ignore");
        let path = add("warm");
        let filling = start_keeping(&proj, &dir, &path, 0);
        assert_eq!(filling.len(), 1);
        assert_eq!(filling[0].folder, "src-tauri/target");
        assert!(filling[0].bytes > 0);
        let target = path.join("src-tauri/target");
        let begun = Instant::now();
        while !target.exists() && begun.elapsed() < Duration::from_secs(60) {
            std::thread::sleep(Duration::from_millis(20));
        }
        assert_eq!(files_under(&target.join("debug")), copied());
        assert_eq!(run(&path, &["status", "--porcelain"]), "");
    }

    #[test]
    fn a_project_without_rust_or_never_built_is_left_alone() {
        let Some((parent, proj)) = project() else {
            return;
        };
        let dir = parent
            .path()
            .join("proj")
            .join(".dummyplane")
            .join("worktrees");
        assert_eq!(start(&proj, &dir, &proj), []);
        put(&proj, "Cargo.toml", "[package]\n");
        put(&proj, "Cargo.lock", LOCK);
        assert_eq!(start(&proj, &dir, &proj), []);
        assert!(!dir.exists());
    }

    /// A Rust project with `target` ignored, built, and a worktree of it made by this app (`make`, no copy asked).
    fn made_worktree(name: &str) -> Option<(tempfile::TempDir, PathBuf, PathBuf)> {
        crate::worktrees::safe::we_are("this app".into());
        let (parent, proj) = rust_project()?;
        commit(&proj, ".gitignore", "target/\n", "ignore");
        let made = super::super::make(&proj, "n1", name, None, None, false).unwrap();
        Some((parent, proj, PathBuf::from(made.path)))
    }

    fn worktrees_of(proj: &Path) -> PathBuf {
        crate::worktrees::home::home(proj)
    }

    #[test]
    fn no_worktree_is_copied_into_unless_its_maker_asks() {
        let Some((_parent, proj, path)) = made_worktree("cold") else {
            return;
        };
        std::thread::sleep(Duration::from_millis(500));
        assert!(!path.join("src-tauri/target").exists());
        assert!(!worktrees_of(&proj).join(WARM_FOLDER).exists());
        let made = super::super::make(&proj, "n1", "asked", None, None, true).unwrap();
        assert!(made.rust);
        assert_eq!(made.filling.len(), 1, "{made:?}");
        // Every other path that makes a worktree passes false: the one call of `start` is behind `rust`.
        let source = include_str!("../mission.rs");
        assert_eq!(source.matches("warm::start(").count(), 1);
        let at = source.find("warm::start(").unwrap();
        assert!(source[..at].trim_end().ends_with("let filling = if rust {"));
        for file in [
            include_str!("agent_worktree.rs"),
            include_str!("../worktrees/sweep.rs"),
        ] {
            assert!(!file.contains("warm::start("));
        }
    }

    #[test]
    fn warm_worktree_copies_once_and_a_second_caller_gets_the_same_copy() {
        let Some((_parent, proj, path)) = made_worktree("warm-me") else {
            return;
        };
        let dir = worktrees_of(&proj);
        assert_eq!(peek(&proj, &path), Warm::Ready);
        // Held back while another copy has the turn: the callers are told how long, and share it.
        let turn = lock(&TURN);
        let first = warm(&proj, &dir, &path, Duration::from_millis(50));
        assert!(
            matches!(first, Warm::Copying { left, .. } if left >= 5),
            "{first:?}"
        );
        let second = warm(&proj, &dir, &path, Duration::from_millis(50));
        assert!(matches!(second, Warm::Copying { .. }), "{second:?}");
        assert!(matches!(peek(&proj, &path), Warm::Copying { .. }));
        drop(turn);
        let done = warm(&proj, &dir, &path, Duration::from_secs(60));
        assert!(
            matches!(done, Warm::Copied { bytes } if bytes > 0),
            "{done:?}"
        );
        assert_eq!(files_under(&path.join("src-tauri/target/debug")), copied());
        // There now: nothing is done again, and so for a target cargo made.
        assert_eq!(
            warm(&proj, &dir, &path, Duration::from_secs(1)),
            Warm::Present
        );
        assert_eq!(peek(&proj, &path), Warm::Present);
    }

    #[test]
    fn a_target_the_cleanup_took_comes_back_only_when_asked() {
        let Some((_parent, proj, path)) = made_worktree("taken") else {
            return;
        };
        let dir = worktrees_of(&proj);
        assert!(matches!(
            warm(&proj, &dir, &path, Duration::from_secs(60)),
            Warm::Copied { .. }
        ));
        // What the cleanup does: the target goes whole.
        std::fs::rename(path.join("src-tauri/target"), dir.join("taken-target")).unwrap();
        std::thread::sleep(Duration::from_millis(300));
        assert!(!path.join("src-tauri/target").exists());
        assert_eq!(peek(&proj, &path), Warm::Ready);
        assert!(matches!(
            warm(&proj, &dir, &path, Duration::from_secs(60)),
            Warm::Copied { .. }
        ));
        assert!(path.join("src-tauri/target/debug").is_dir());
    }

    #[test]
    fn no_rust_a_target_dir_elsewhere_or_too_little_room_copies_nothing_and_says_why() {
        let Some((parent, proj, path)) = made_worktree("why-not") else {
            return;
        };
        let dir = worktrees_of(&proj);
        // A cargo config of the worktree, or of the user's cargo folder, sets target-dir.
        put(
            &path,
            "src-tauri/.cargo/config.toml",
            "[build]\ntarget-dir = \"D:/elsewhere\"\n",
        );
        assert_eq!(
            begin_with(&proj, &dir, &path, 0, None),
            Err(Warm::Elsewhere)
        );
        std::fs::remove_file(path.join("src-tauri/.cargo/config.toml")).unwrap();
        let home = parent.path().join("cargo-home");
        put(
            &home,
            "config.toml",
            "[build]\ntarget-dir = \"D:/elsewhere\"\n[registries.secret]\ntoken = \"t\"\n",
        );
        assert_eq!(
            begin_with(&proj, &dir, &path, 0, Some(&home)),
            Err(Warm::Elsewhere)
        );
        put(&home, "config.toml", "[net]\nretry = 2\n");
        assert!(!builds_elsewhere(&path.join("src-tauri"), Some(&home)));
        // The floor: never under it, before the copy.
        assert!(matches!(
            begin_with(&proj, &dir, &path, u64::MAX, None),
            Err(Warm::NotCopied { .. })
        ));
        assert!(!path.join("src-tauri/target").exists());
        // No cargo workspace at all.
        let plain = parent.path().join("plain");
        std::fs::create_dir_all(&plain).unwrap();
        assert!(!has_rust(&plain));
        assert_eq!(begin_with(&proj, &dir, &plain, 0, None), Err(Warm::NoRust));
    }

    #[test]
    fn warm_worktree_takes_only_a_worktree_of_the_callers_project_this_app_made() {
        let Some((parent, proj, path)) = made_worktree("mine") else {
            return;
        };
        let (_, _, found) = super::super::own_worktree(&path, None).unwrap();
        assert!(crate::worktrees::safe::same_folder(
            &found.to_string_lossy(),
            &path
        ));
        assert!(super::super::own_worktree(&proj, Some("mine")).is_ok());
        // Not in the folder of worktrees, not listed, or not made by this app.
        assert!(super::super::own_worktree(&proj, Some(&proj.to_string_lossy())).is_err());
        assert!(super::super::own_worktree(&proj, Some("nobody")).is_err());
        let other = worktrees_of(&proj).join("by-hand");
        run(
            &proj,
            &[
                "worktree",
                "add",
                "-q",
                &other.to_string_lossy(),
                "-b",
                "by-hand",
            ],
        );
        let refused = super::super::own_worktree(&proj, Some("by-hand")).unwrap_err();
        assert!(refused.contains("not made by this dummyPlane"), "{refused}");
        let elsewhere = parent.path().join("elsewhere");
        run(
            &proj,
            &[
                "worktree",
                "add",
                "-q",
                &elsewhere.to_string_lossy(),
                "-b",
                "elsewhere",
            ],
        );
        assert!(super::super::own_worktree(&proj, Some(&elsewhere.to_string_lossy())).is_err());
    }

    /// At the app's start: a part past the hour goes; a young one, a link, a file and a folder of another name stay.
    #[cfg(windows)]
    #[test]
    fn what_a_closed_app_left_in_warm_is_cleared_at_the_start_by_the_same_rule() {
        use std::os::windows::fs::OpenOptionsExt;
        let Some((parent, proj)) = project() else {
            return;
        };
        let warm = crate::worktrees::home::home(&proj).join(WARM_FOLDER);
        let aged = |folder: &Path| {
            let dir = std::fs::OpenOptions::new()
                .write(true)
                .custom_flags(0x0200_0000)
                .open(folder)
                .unwrap();
            dir.set_modified(SystemTime::now() - Duration::from_secs(2 * 3600))
                .unwrap();
        };
        put(&warm, "old-1/target/debug/x", "x");
        aged(&warm.join("old-1"));
        put(&warm, "young-1/target/debug/x", "x");
        put(&warm, "notes/mine.txt", "mine");
        aged(&warm.join("notes"));
        put(&warm, "file-2", "a file");
        let outside = parent.path().join("outside");
        put(&outside, "precious.txt", "keep");
        aged(&outside);
        let mut command = std::process::Command::new("cmd");
        std::os::windows::process::CommandExt::creation_flags(&mut command, 0x0800_0000);
        let made = command
            .args(["/c", "mklink", "/J"])
            .arg(warm.join("link-3"))
            .arg(&outside)
            .output()
            .unwrap();
        assert!(made.status.success());
        clear_left_parts(&proj);
        assert!(!warm.join("old-1").exists());
        assert!(warm.join("young-1/target/debug/x").is_file());
        assert!(warm.join("notes/mine.txt").is_file());
        assert!(warm.join("file-2").is_file());
        assert!(outside.join("precious.txt").is_file());
        // A project with no folder of worktrees: nothing is made.
        let (_other_parent, other) = project().unwrap();
        clear_left_parts(&other);
        assert!(!crate::worktrees::home::home(&other).exists());
    }

    /// The real thing, by hand: makes the worktree `DUMMYPLANE_WARM_NAME` of the project `DUMMYPLANE_WARM_PROJECT` and
    /// waits for its `target`. `cargo test --lib real_worktree -- --ignored --nocapture`.
    #[test]
    #[ignore = "makes a worktree of a real project, and copies gigabytes"]
    fn a_real_worktree_is_filled() {
        let told = |name: &str| std::env::var(name).ok();
        let (Some(project), Some(name)) = (
            told("DUMMYPLANE_WARM_PROJECT"),
            told("DUMMYPLANE_WARM_NAME"),
        ) else {
            return;
        };
        let project = PathBuf::from(project);
        let begun = Instant::now();
        let made = super::super::make(&project, "real-run", &name, None, None, true).unwrap();
        println!("answered in {:?}: {made:?}", begun.elapsed());
        for filling in &made.filling {
            let target = Path::new(&made.path).join(&filling.folder);
            while !target.exists() && begun.elapsed() < Duration::from_secs(600) {
                std::thread::sleep(Duration::from_millis(200));
            }
            println!("{} there after {:?}", filling.folder, begun.elapsed());
            assert!(target.exists());
        }
    }

    #[cfg(windows)]
    fn junction(link: &Path, target: &Path) {
        let out = std::process::Command::new("cmd")
            .args(["/c", "mklink", "/J"])
            .arg(link)
            .arg(target)
            .output()
            .unwrap();
        assert!(out.status.success());
    }

    /// Its time of change set back two hours: past `ABANDONED`.
    #[cfg(windows)]
    fn age(folder: &Path) {
        use std::os::windows::fs::OpenOptionsExt;
        const BACKUP_SEMANTICS: u32 = 0x0200_0000;
        File::options()
            .write(true)
            .custom_flags(BACKUP_SEMANTICS)
            .open(folder)
            .unwrap()
            .set_modified(SystemTime::now() - 2 * ABANDONED)
            .unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn a_warm_folder_that_is_a_link_deletes_nothing_of_what_it_points_to() {
        let base = tempfile::tempdir().unwrap();
        let outside = base.path().join("outside");
        for folder in ["old-photos-1", "wt-1"] {
            std::fs::create_dir_all(outside.join(folder)).unwrap();
            std::fs::write(outside.join(folder).join("mine.txt"), "mine").unwrap();
            age(&outside.join(folder));
        }
        let dir = base
            .path()
            .join("proj")
            .join(".dummyplane")
            .join("worktrees");
        std::fs::create_dir_all(dir.join("wt")).unwrap();
        junction(&dir.join(WARM_FOLDER), &outside);
        let job = Job {
            from: base.path().join("proj"),
            to: dir.join("wt"),
            part: dir.join(WARM_FOLDER).join("wt-1"),
        };
        assert!(job.fill(0).unwrap_err().contains("is a link"));
        clear_abandoned(&dir.join(WARM_FOLDER));
        for folder in ["old-photos-1", "wt-1"] {
            assert!(outside.join(folder).join("mine.txt").is_file(), "{folder}");
        }
    }

    #[cfg(windows)]
    #[test]
    fn only_an_abandoned_copy_is_cleared_and_nothing_else_put_there() {
        let base = tempfile::tempdir().unwrap();
        let warm = base.path().join(WARM_FOLDER);
        let outside = base.path().join("outside");
        for folder in [warm.join("wt-1"), warm.join("notes"), outside.clone()] {
            std::fs::create_dir_all(&folder).unwrap();
            std::fs::write(folder.join("a.txt"), "a").unwrap();
            age(&folder);
        }
        junction(&warm.join("linked-2"), &outside);
        clear_abandoned(&warm);
        assert!(!warm.join("wt-1").exists());
        assert!(warm.join("notes/a.txt").is_file());
        assert!(outside.join("a.txt").is_file());
    }

    #[cfg(windows)]
    #[test]
    fn a_trash_folder_that_is_a_link_is_never_emptied_and_takes_nothing() {
        use crate::worktrees::safe::{TRASH_FOLDER, delete_trash, take_away, trash_in};
        let base = tempfile::tempdir().unwrap();
        let outside = base.path().join("outside");
        std::fs::create_dir_all(outside.join("photos")).unwrap();
        std::fs::write(outside.join("photos/mine.txt"), "mine").unwrap();
        let dir = base
            .path()
            .join("proj")
            .join(".dummyplane")
            .join("worktrees");
        std::fs::create_dir_all(dir.join("wt")).unwrap();
        let trash = dir.join(TRASH_FOLDER);
        junction(&trash, &outside);
        delete_trash(&[trash.join("photos")]);
        assert!(outside.join("photos/mine.txt").is_file());
        assert!(trash_in(&dir).is_err());
        assert!(take_away(&dir, "wt", &dir.join("wt")).is_err());
        assert!(dir.join("wt").is_dir());
    }
}

#[cfg(all(test, windows))]
#[path = "warm_review4.rs"]
mod review4;
