//! Gets the engine (`agents::engine`): one pinned version (`engine.json`), downloaded once, checked byte for byte against
//! the checksum built into the app, and only then unpacked. What is not the pinned archive is deleted, never unpacked
//! nor run. Each version has a folder of its own, which takes its name last: a folder that is there is whole. The
//! version before stays until the new one has run (`Depot::keep_only`).
//!
//! Errors are `engine-fetch: <why>`, where `why` starts with one word the interface reads: `offline`, `refused <status>`,
//! `cut`, `wrong`, `room <MB needed>` or `disk <detail>`.

use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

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

/// Where the engines are kept, each version in its own folder.
pub struct Depot {
    root: PathBuf,
    one: Mutex<()>,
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
        }
    }

    /// The folder of this engine, when it is here and whole.
    pub fn installed(&self, pinned: &Pinned) -> Option<PathBuf> {
        let folder = self.root.join(pinned.folder());
        super::engine::program_in(&folder)
            .is_file()
            .then_some(folder)
    }

    /// Gets this engine, unless it is here. Two calls at once get it once: the second waits for the first.
    pub fn get(&self, pinned: &Pinned, mut told: impl FnMut(Progress)) -> Result<PathBuf, String> {
        let _one = lock(&self.one);
        if let Some(folder) = self.installed(pinned) {
            return Ok(folder);
        }
        fs::create_dir_all(&self.root).map_err(|err| disk(&self.root, &err))?;
        let needed = pinned.size + pinned.unpacked + KEPT_FREE;
        if free_space(&self.root).is_some_and(|free| free < needed) {
            return Err(format!("engine-fetch: room {}", needed / MB));
        }
        let archive = self.root.join(format!("{}.download", pinned.folder()));
        let made = self.download_and_unpack(pinned, &archive, &mut told);
        // Whatever became of it, the archive is not kept: whole, it is unpacked; anything else is not the engine.
        if let Err(err) = fs::remove_file(&archive)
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
    ) -> Result<PathBuf, String> {
        let mut file = File::options()
            .create(true)
            .truncate(true)
            .read(true)
            .write(true)
            .open(archive)
            .map_err(|err| disk(archive, &err))?;
        tauri::async_runtime::block_on(download(pinned, &mut file, archive, told))?;
        told(Progress {
            step: Step::Check,
            share: None,
        });
        // What is on the disk is what is checked, and the same open file is what is unpacked.
        check(&mut file, pinned)?;
        let folder = self.root.join(pinned.folder());
        let part = self.root.join(format!("{}.part", pinned.folder()));
        clear(&part)?;
        // There, but not whole: something removed the program from it.
        clear(&folder)?;
        let unpacked = unpack(file, &part, &mut |share| {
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
            if name == kept || !is_ours(&name) {
                continue;
            }
            let path = entry.path();
            if path.is_file() {
                let _ = fs::remove_file(&path);
                continue;
            }
            // Renamed first: a folder whose program runs refuses, and so is never left half removed.
            let going = self
                .root
                .join(format!("{}.old", name.trim_end_matches(".old")));
            if (going == path || fs::rename(&path, &going).is_ok())
                && let Err(err) = fs::remove_dir_all(&going)
            {
                log::warn!("old engine not removed: {}: {err}", going.display());
            }
        }
    }
}

/// A name this module gives (`<version>-<8 of the checksum>`, with or without `.part`, `.old` or `.download`): nothing
/// else in the folder is ever touched.
fn is_ours(name: &str) -> bool {
    let name = [".part", ".old", ".download"]
        .iter()
        .find_map(|end| name.strip_suffix(end))
        .unwrap_or(name);
    name.rsplit_once('-').is_some_and(|(version, sum)| {
        sum.len() == 8
            && sum.bytes().all(|byte| byte.is_ascii_hexdigit())
            && version.starts_with(|first: char| first.is_ascii_digit())
            && version.contains('.')
    })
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

async fn download(
    pinned: &Pinned,
    file: &mut File,
    path: &Path,
    told: &mut impl FnMut(Progress),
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
    let mut answer = client.get(&pinned.url).send().await.map_err(failed)?;
    if !answer.status().is_success() {
        return Err(format!(
            "engine-fetch: refused {}",
            answer.status().as_u16()
        ));
    }
    let mut got = 0u64;
    let mut said = -1.0;
    while let Some(chunk) = answer.chunk().await.map_err(failed)? {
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

fn check(file: &mut File, pinned: &Pinned) -> Result<(), String> {
    let read = |err: std::io::Error| format!("engine-fetch: disk {err}");
    file.seek(SeekFrom::Start(0)).map_err(read)?;
    let mut sum = Sha256::new();
    let mut buffer = vec![0u8; 1024 * 1024];
    loop {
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
