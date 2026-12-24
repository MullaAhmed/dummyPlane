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

use std::collections::HashSet;
use std::fs::File;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant, SystemTime};

use serde::Serialize;

use super::{git, in_parallel};
use crate::sync::lock;
use crate::worktrees::safe::is_real_dir;

/// The folder beside the worktrees where a `target` is put together before it goes in its worktree: on the same disk, so
/// that it goes in one rename.
const WARM_FOLDER: &str = ".warm";

/// A copy that would leave less than this on the disk is not made.
const KEEP_FREE: u64 = 20 * 1024 * 1024 * 1024;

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

/// Fills the `target` of each cargo workspace of the worktree at `worktree`, a folder of `dir`, from the one of the
/// project at `root`, in the background. Answers what is being filled, with its size: nothing without Rust, without
/// anything compiled there, or without the room.
pub(super) fn start(root: &Path, dir: &Path, worktree: &Path) -> Vec<Filling> {
    start_keeping(root, dir, worktree, KEEP_FREE)
}

fn start_keeping(root: &Path, dir: &Path, worktree: &Path, keep_free: u64) -> Vec<Filling> {
    // Their cargo builds elsewhere: a `target` in the worktree would be read by none.
    if ["CARGO_TARGET_DIR", "CARGO_BUILD_TARGET_DIR"]
        .iter()
        .any(|name| std::env::var_os(name).is_some())
    {
        return Vec::new();
    }
    let mut filling = Vec::new();
    let mut jobs = Vec::new();
    for folder in workspaces(root, worktree) {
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
            log::info!("{target} not filled: git does not ignore it");
            continue;
        }
        let name = worktree.file_name().unwrap_or_default().to_string_lossy();
        let job = Job {
            from: root.join(&folder),
            to: worktree.join(&folder),
            part: dir
                .join(WARM_FOLDER)
                .join(format!("{name}-{}", jobs.len() + 1)),
        };
        match job.plan().and_then(|plan| {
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
            Err(why) => log::info!("{target} of {name} not filled: {why}"),
        }
    }
    if !jobs.is_empty() {
        std::thread::spawn(move || {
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
                    Err(why) => log::warn!("target of {shown} not filled: {why}"),
                }
            }
        });
    }
    filling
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
        let failures = in_parallel(&plan.files, |file| {
            if stopped.load(Ordering::Relaxed) {
                return None;
            }
            let failure = if self.target().exists() {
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
            to: folder.join("proj.worktrees").join("x"),
            part: folder.join("proj.worktrees").join(WARM_FOLDER).join("x-1"),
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

    #[test]
    fn a_new_worktree_of_a_rust_project_is_filled_in_the_background() {
        let Some((parent, proj)) = rust_project() else {
            return;
        };
        let dir = parent.path().join("proj.worktrees");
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
        let dir = parent.path().join("proj.worktrees");
        assert_eq!(start(&proj, &dir, &proj), []);
        put(&proj, "Cargo.toml", "[package]\n");
        put(&proj, "Cargo.lock", LOCK);
        assert_eq!(start(&proj, &dir, &proj), []);
        assert!(!dir.exists());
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
        let made = super::super::make(&project, "real-run", &name, None, None).unwrap();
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
        let dir = base.path().join("proj.worktrees");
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
        let dir = base.path().join("proj.worktrees");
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
