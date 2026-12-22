//! Gets the engine (`agents::engine`): one pinned version (`engine.json`), downloaded once, checked byte for byte against
//! the checksum built into the app, and only then unpacked. What is not the pinned archive is deleted, never unpacked
//! nor run. Each version has a folder of its own, which takes its name last: a folder that is there is whole. The
//! version before stays until the new one has run (`Depot::keep_only`).
//!
//! Errors are `engine-fetch: <why>`, where `why` starts with one word the interface reads: `offline`, `refused <status>`,
//! `cut`, `wrong`, `room <MB needed>` or `disk <detail>`.

use std::ffi::OsString;
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, MutexGuard, TryLockError};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use super::engine_remove::{gone, is_engine_name};
use crate::mission::warm::free_space;
use crate::sync::lock;

/// The engine's licence, which goes with every copy of it: its own archive does not hold one.
const LICENSE: &str = include_str!("../../../src/engine/ported/LICENSE");
/// The one engine this dummyPlane was made for, and where it comes from.
const PINNED: &str = include_str!("../../engine.json");
const PLATFORM: &str = if cfg!(target_os = "macos") {
    "macos"
} else {
    "windows"
};
const MB: u64 = 1024 * 1024;
/// What is left free on the disk, whatever the engine takes.
const KEPT_FREE: u64 = 500 * MB;
/// How long the other side may say nothing: a slow line goes on, a dead one is cut.
const SILENCE: Duration = Duration::from_secs(45);

#[derive(Deserialize)]
struct Pins {
    version: String,
    from: String,
    builds: std::collections::HashMap<String, Build>,
}

#[derive(Deserialize)]
struct Build {
    archive: String,
    size: u64,
    unpacked: u64,
    sha256: String,
}

/// The one engine this dummyPlane takes.
#[derive(Debug, Clone)]
pub struct Pinned {
    pub version: String,
    pub url: String,
    pub size: u64,
    /// What it takes once unpacked.
    pub unpacked: u64,
    pub sha256: String,
}

impl Pinned {
    /// This platform's, from `engine.json`.
    pub fn of_app() -> Self {
        let mut pins: Pins = serde_json::from_str(PINNED).expect("engine.json pins an engine");
        let build = pins
            .builds
            .remove(PLATFORM)
            .expect("engine.json has this platform's build");
        Self {
            version: pins.version,
            url: format!("{}{}", pins.from, build.archive),
            size: build.size,
            unpacked: build.unpacked,
            sha256: build.sha256,
        }
    }

    /// Its folder's name. Another archive of the same version is another engine.
    fn folder(&self) -> String {
        format!("{}-{}", self.version, &self.sha256[..8])
    }
}

/// How far it is, as the interface reads it. `share` is 0 to 1, none when it cannot be told.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Progress {
    pub step: Step,
    pub share: Option<f64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Step {
    Download,
    /// Checked, then unpacked.
    Check,
}

/// The engine pointed at by hand, to try one (`DUMMYPLANE_ENGINE_EXE`). A build made for others takes none: it would
/// run unchecked.
pub fn pointed_at(set: Option<OsString>, debug: bool) -> Option<PathBuf> {
    set.filter(|_| debug).map(PathBuf::from)
}

/// Where the engines are kept, each version in its own folder.
pub struct Depot {
    root: PathBuf,
    /// Held by the one download (or removal) under way.
    one: Mutex<()>,
    /// How far that download is, for the chat that joins it.
    now: Mutex<Option<Progress>>,
    /// A person waits for the engine now: a download made in the background stops being quiet.
    hurried: AtomicBool,
    /// The person removes the engine: a download made in the background lets go of it.
    leaving: AtomicBool,
}

/// What a download made in the background did.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Fetched {
    /// This version was there already.
    Here,
    /// Another download of it is under way: it is not run twice.
    Busy,
    /// This call fetched it.
    Got,
}

/// How a download goes about its work: the one made in the background runs at the lowest priority until a person waits
/// for it.
struct Pace<'a> {
    depot: &'a Depot,
    quiet: Option<Quiet>,
}

impl Pace<'_> {
    /// Called often. Ends the quiet when a person waits; stops a download in the background that the person's removal of
    /// the engine waits for.
    fn tick(&mut self) -> Result<(), String> {
        if self.quiet.is_none() {
            return Ok(());
        }
        if self.depot.hurried.load(Ordering::SeqCst) {
            self.quiet = None;
        } else if self.depot.leaving.load(Ordering::SeqCst) {
            return Err("engine-fetch: cut".into());
        }
        Ok(())
    }
}

/// The calling thread at the lowest priority, its disk reads and writes too, for as long as this lives (Windows: the
/// thread's background mode, which must end on the thread that began it). Elsewhere the download only runs on a thread
/// of its own.
struct Quiet;

#[cfg(windows)]
impl Quiet {
    fn begin() -> Option<Self> {
        use windows_sys::Win32::System::Threading::{
            GetCurrentThread, SetThreadPriority, THREAD_MODE_BACKGROUND_BEGIN,
        };
        // SAFETY: the pseudo handle of this very thread.
        let begun = unsafe { SetThreadPriority(GetCurrentThread(), THREAD_MODE_BACKGROUND_BEGIN) };
        (begun != 0).then_some(Self)
    }
}

#[cfg(windows)]
impl Drop for Quiet {
    fn drop(&mut self) {
        use windows_sys::Win32::System::Threading::{
            GetCurrentThread, SetThreadPriority, THREAD_MODE_BACKGROUND_END,
        };
        // SAFETY: as in `begin`.
        unsafe { SetThreadPriority(GetCurrentThread(), THREAD_MODE_BACKGROUND_END) };
    }
}

#[cfg(not(windows))]
impl Quiet {
    fn begin() -> Option<Self> {
        Some(Self)
    }
}

const fn wrong() -> &'static str {
    "engine-fetch: wrong"
}

fn disk(path: &Path, err: &dyn std::fmt::Display) -> String {
    format!("engine-fetch: disk {}: {err}", path.display())
}

impl Depot {
    pub fn new(root: PathBuf) -> Self {
        Self {
            root,
            one: Mutex::new(()),
            now: Mutex::new(None),
            hurried: AtomicBool::new(false),
            leaving: AtomicBool::new(false),
        }
    }

    /// `work` done while no engine is being got. A download made in the background lets go for it.
    pub fn alone<T>(&self, work: impl FnOnce() -> T) -> T {
        self.leaving.store(true, Ordering::SeqCst);
        let _one = lock(&self.one);
        self.leaving.store(false, Ordering::SeqCst);
        work()
    }

    /// The folder of this engine, when it is here and whole.
    pub fn installed(&self, pinned: &Pinned) -> Option<PathBuf> {
        let folder = self.root.join(pinned.folder());
        super::engine::program_in(&folder)
            .is_file()
            .then_some(folder)
    }

    /// Gets this engine, unless it is here, for a person who waits for it. Two calls at once get it once: the second joins
    /// the first, is told how far it is, and makes a download made in the background run at the speed of a person's.
    pub fn get(&self, pinned: &Pinned, mut told: impl FnMut(Progress)) -> Result<PathBuf, String> {
        self.hurried.store(true, Ordering::SeqCst);
        let _one = self.join(&mut told);
        self.fetch(pinned, &mut told, None)
    }

    /// Gets this engine in the background, unless it is here or another call is on it: at the lowest priority, and no
    /// less quiet than a person lets it be. A cut download leaves what it got, which the next try goes on from.
    pub fn get_quietly(&self, pinned: &Pinned) -> Result<Fetched, String> {
        if self.installed(pinned).is_some() {
            return Ok(Fetched::Here);
        }
        let _one = match self.one.try_lock() {
            Ok(one) => one,
            Err(TryLockError::Poisoned(one)) => one.into_inner(),
            Err(TryLockError::WouldBlock) => return Ok(Fetched::Busy),
        };
        self.hurried.store(false, Ordering::SeqCst);
        let quiet = Quiet::begin();
        let pace = Pace { depot: self, quiet };
        self.fetch(pinned, &mut |_| {}, Some(pace))
            .map(|_| Fetched::Got)
    }

    /// The turn to get an engine, waited for while telling how far the one under way is.
    fn join(&self, told: &mut impl FnMut(Progress)) -> MutexGuard<'_, ()> {
        let mut said = None;
        loop {
            match self.one.try_lock() {
                Ok(one) => return one,
                Err(TryLockError::Poisoned(one)) => return one.into_inner(),
                Err(TryLockError::WouldBlock) => {
                    let now = lock(&self.now).clone();
                    if now.is_some() && now != said {
                        told(now.clone().expect("checked"));
                        said = now;
                    }
                    std::thread::sleep(Duration::from_millis(100));
                }
            }
        }
    }

    /// With the turn held: gets it, or finds it.
    fn fetch(
        &self,
        pinned: &Pinned,
        told: &mut impl FnMut(Progress),
        pace: Option<Pace<'_>>,
    ) -> Result<PathBuf, String> {
        if let Some(folder) = self.installed(pinned) {
            return Ok(folder);
        }
        fs::create_dir_all(&self.root).map_err(|err| disk(&self.root, &err))?;
        let needed = pinned.size + pinned.unpacked + KEPT_FREE;
        if free_space(&self.root).is_some_and(|free| free < needed) {
            return Err(format!("engine-fetch: room {}", needed / MB));
        }
        let archive = self.root.join(format!("{}.download", pinned.folder()));
        let mut pace = pace.unwrap_or(Pace {
            depot: self,
            quiet: None,
        });
        // Whoever joins is told what was said last.
        let mut told = |progress: Progress| {
            *lock(&self.now) = Some(progress.clone());
            told(progress);
        };
        let made = self.download_and_unpack(pinned, &archive, &mut told, &mut pace);
        *lock(&self.now) = None;
        // A download cut off keeps what it got, for the next try to go on from; whole, it is unpacked, and anything
        // else is not the engine.
        let cut = matches!(&made, Err(why) if why == "engine-fetch: cut" || why == "engine-fetch: offline");
        let got = fs::metadata(&archive).map_or(0, |found| found.len());
        if !(cut && got > 0 && got < pinned.size)
            && let Err(err) = fs::remove_file(&archive)
            && archive.exists()
        {
            log::warn!("{}: {err}", archive.display());
        }
        made
    }

    fn download_and_unpack(
        &self,
        pinned: &Pinned,
        archive: &Path,
        told: &mut impl FnMut(Progress),
        pace: &mut Pace<'_>,
    ) -> Result<PathBuf, String> {
        let mut file = File::options()
            .create(true)
            .truncate(false)
            .read(true)
            .write(true)
            .open(archive)
            .map_err(|err| disk(archive, &err))?;
        let have = file.metadata().map_err(|err| disk(archive, &err))?.len();
        // Longer than the engine is, or not the start of it: begun again. The checksum has the last word.
        if have != pinned.size {
            tauri::async_runtime::block_on(download(pinned, &mut file, have, archive, told, pace))?;
        }
        told(Progress {
            step: Step::Check,
            share: None,
        });
        // What is on the disk is what is checked, and the same open file is what is unpacked.
        check(&mut file, pinned, pace)?;
        let folder = self.root.join(pinned.folder());
        let part = self.root.join(format!("{}.part", pinned.folder()));
        clear(&part)?;
        // There, but not whole: something removed the program from it.
        clear(&folder)?;
        let unpacked = unpack(file, &part, &mut |share| {
            // Too late to stop, but not to hurry.
            let _ = pace.tick();
            told(Progress {
                step: Step::Check,
                share: Some(share),
            });
        })
        .and_then(|()| {
            let program = super::engine::program_in(&part);
            if !program.is_file() {
                return Err(disk(&program, &"the archive holds no engine"));
            }
            let licence = part.join("LICENSE");
            fs::write(&licence, LICENSE).map_err(|err| disk(&licence, &err))?;
            rename(&part, &folder)
        });
        if let Err(err) = unpacked {
            let _ = clear(&part);
            return Err(err);
        }
        Ok(folder)
    }

    /// Removes the other versions, and what a try that was cut left: called once this one has run. One still in use
    /// stays, whole, for the next time.
    pub fn keep_only(&self, pinned: &Pinned) {
        let _one = lock(&self.one);
        let kept = pinned.folder();
        let Ok(entries) = fs::read_dir(&self.root) else {
            return;
        };
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if name == kept || !is_engine_name(&name) {
                continue;
            }
            // One whose program runs stays whole, for the next time.
            let path = entry.path();
            if !entry.file_type().is_ok_and(|kind| kind.is_symlink()) && !gone(&path, path.is_dir())
            {
                log::warn!("old engine not removed: {}", path.display());
            }
        }
    }
}

fn clear(folder: &Path) -> Result<(), String> {
    match fs::remove_dir_all(folder) {
        Err(err) if err.kind() != std::io::ErrorKind::NotFound => Err(disk(folder, &err)),
        _ => Ok(()),
    }
}

/// An antivirus reads what was just written, and holds it for a moment.
fn rename(from: &Path, to: &Path) -> Result<(), String> {
    let mut tries = 0;
    loop {
        match fs::rename(from, to) {
            Ok(()) => return Ok(()),
            Err(err) if tries >= 40 => return Err(disk(to, &err)),
            Err(_) => std::thread::sleep(Duration::from_millis(250)),
        }
        tries += 1;
    }
}

/// What `answer` of a request from byte `from` is: where its body goes on. A server that sends it all again, or what is
/// not where it was asked to start, is not trusted to go on.
fn goes_on_from(answer: &reqwest::Response, from: u64) -> bool {
    answer.status() == reqwest::StatusCode::PARTIAL_CONTENT
        && answer
            .headers()
            .get(reqwest::header::CONTENT_RANGE)
            .and_then(|value| value.to_str().ok())
            .is_some_and(|range| range.starts_with(&format!("bytes {from}-")))
}

/// Fetches the archive into `file`, which holds its first `have` bytes: from there on when the server goes on from there,
/// else from the start.
async fn download(
    pinned: &Pinned,
    file: &mut File,
    have: u64,
    path: &Path,
    told: &mut impl FnMut(Progress),
    pace: &mut Pace<'_>,
) -> Result<(), String> {
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        let _ = rustls::crypto::ring::default_provider().install_default();
    }
    let failed = |err: reqwest::Error| {
        log::warn!("the engine's download: {err:?}");
        if err.is_connect() || err.is_request() {
            "engine-fetch: offline".to_string()
        } else {
            "engine-fetch: cut".to_string()
        }
    };
    let client = reqwest::Client::builder()
        .user_agent("dummyPlane")
        .connect_timeout(Duration::from_secs(30))
        .read_timeout(SILENCE)
        // The checksum is what protects the engine; this keeps what is fetched from being seen or slowed on the way.
        .https_only(pinned.url.starts_with("https:"))
        .build()
        .map_err(failed)?;
    let from = if have > 0 && have < pinned.size {
        have
    } else {
        0
    };
    let mut asking = client.get(&pinned.url);
    if from > 0 {
        asking = asking.header(reqwest::header::RANGE, format!("bytes={from}-"));
    }
    let mut answer = asking.send().await.map_err(failed)?;
    let mut got = 0u64;
    if from > 0 && goes_on_from(&answer, from) {
        file.seek(SeekFrom::End(0))
            .map_err(|err| disk(path, &err))?;
        got = from;
    } else {
        if from > 0 && answer.status() != reqwest::StatusCode::OK {
            // Not what was asked for (or no longer the same file): the whole of it again.
            answer = client.get(&pinned.url).send().await.map_err(failed)?;
        }
        if answer.status().is_success() {
            file.set_len(0).map_err(|err| disk(path, &err))?;
            file.seek(SeekFrom::Start(0))
                .map_err(|err| disk(path, &err))?;
        }
    }
    if !answer.status().is_success() {
        return Err(format!(
            "engine-fetch: refused {}",
            answer.status().as_u16()
        ));
    }
    let mut said = -1.0;
    while let Some(chunk) = answer.chunk().await.map_err(failed)? {
        pace.tick()?;
        got += chunk.len() as u64;
        if got > pinned.size {
            return Err(wrong().into());
        }
        file.write_all(&chunk).map_err(|err| disk(path, &err))?;
        let share = got as f64 / pinned.size.max(1) as f64;
        if share - said >= 0.005 || got == pinned.size {
            said = share;
            told(Progress {
                step: Step::Download,
                share: Some(share),
            });
        }
    }
    if got < pinned.size {
        return Err("engine-fetch: cut".into());
    }
    file.flush().map_err(|err| disk(path, &err))
}

fn check(file: &mut File, pinned: &Pinned, pace: &mut Pace<'_>) -> Result<(), String> {
    let read = |err: std::io::Error| format!("engine-fetch: disk {err}");
    file.seek(SeekFrom::Start(0)).map_err(read)?;
    let mut sum = Sha256::new();
    let mut buffer = vec![0u8; 1024 * 1024];
    loop {
        pace.tick()?;
        let count = file.read(&mut buffer).map_err(read)?;
        if count == 0 {
            break;
        }
        sum.update(&buffer[..count]);
    }
    file.seek(SeekFrom::Start(0)).map_err(read)?;
    let found: String = sum
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    if found == pinned.sha256 {
        Ok(())
    } else {
        log::error!("the engine's archive is not the pinned one: {found}");
        Err(wrong().into())
    }
}

/// Unpacks the archive in `to`, without the one folder that holds it all. A path that would leave `to` refuses it all.
#[cfg(not(target_os = "macos"))]
fn unpack(file: File, to: &Path, told: &mut impl FnMut(f64)) -> Result<(), String> {
    let mut archive = zip::ZipArchive::new(file).map_err(|err| disk(to, &err))?;
    let count = archive.len();
    for index in 0..count {
        let mut entry = archive.by_index(index).map_err(|err| disk(to, &err))?;
        let inside = entry
            .enclosed_name()
            .ok_or_else(|| disk(to, &"a path that leaves its folder"))?;
        let path = to.join(inside.components().skip(1).collect::<PathBuf>());
        if entry.is_dir() {
            fs::create_dir_all(&path).map_err(|err| disk(&path, &err))?;
        } else {
            if let Some(parent) = path.parent() {
                fs::create_dir_all(parent).map_err(|err| disk(parent, &err))?;
            }
            let mut out = File::create(&path).map_err(|err| disk(&path, &err))?;
            std::io::copy(&mut entry, &mut out).map_err(|err| disk(&path, &err))?;
            // On the disk before the folder takes its name: a PC cut off would leave an engine that looks whole.
            out.sync_all().map_err(|err| disk(&path, &err))?;
        }
        if index % 50 == 0 {
            told(index as f64 / count as f64);
        }
    }
    told(1.0);
    Ok(())
}

#[cfg(target_os = "macos")]
fn unpack(file: File, to: &Path, told: &mut impl FnMut(f64)) -> Result<(), String> {
    let mut archive = tar::Archive::new(flate2::read::GzDecoder::new(file));
    fs::create_dir_all(to).map_err(|err| disk(to, &err))?;
    for entry in archive.entries().map_err(|err| disk(to, &err))? {
        let mut entry = entry.map_err(|err| disk(to, &err))?;
        let name = entry.path().map_err(|err| disk(to, &err))?.into_owned();
        let inside: PathBuf = name.components().skip(1).collect();
        if inside
            .components()
            .any(|part| !matches!(part, std::path::Component::Normal(_)))
        {
            return Err(disk(to, &"a path that leaves its folder"));
        }
        if inside.as_os_str().is_empty() {
            continue;
        }
        let path = to.join(inside);
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).map_err(|err| disk(parent, &err))?;
        }
        entry.unpack(&path).map_err(|err| disk(&path, &err))?;
        // On the disk before the folder takes its name: a PC cut off would leave an engine that looks whole.
        if entry.header().entry_type().is_file() {
            File::open(&path)
                .and_then(|file| file.sync_all())
                .map_err(|err| disk(&path, &err))?;
        }
    }
    told(1.0);
    Ok(())
}

#[cfg(test)]
mod tests;
