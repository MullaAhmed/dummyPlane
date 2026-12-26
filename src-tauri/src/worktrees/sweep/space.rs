//! The room the worktrees take, for Settings: each one's size and its build output's, the drive's free space, the
//! worktrees made elsewhere than the folder of worktrees (listed, never touched). Read only. A size is walked at most
//! `SIZING` and kept an hour: a large `node_modules` takes seconds to walk.

use std::collections::HashMap;
use std::path::Path;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

use serde::Serialize;

use crate::worktrees::offer::files::{size, unsaved};
use crate::worktrees::safe::{in_parallel, listed_worktrees, locate, native, same_folder};

const SIZING: Duration = Duration::from_secs(20);
const KEPT_FOR: Duration = Duration::from_secs(3600);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Size {
    pub bytes: u64,
    /// Of it, the build output the cleanup takes by itself (`auto_build`): what "Free" and the row promise.
    pub build: u64,
    /// Of it, build output that stays all the same (another tool's, or with something to keep in it): shown, never
    /// promised.
    pub kept_build: u64,
    /// The walk was cut: at least that much.
    pub at_least: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Sized {
    pub name: String,
    pub path: String,
    pub branch: Option<String>,
    pub size: Size,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Space {
    /// The worktrees of the folders of worktrees.
    pub worktrees: Vec<Sized>,
    /// The others git lists, the project's own checkout aside.
    pub elsewhere: Vec<Sized>,
    pub total: Size,
    /// The drive of the folder of worktrees: free and whole, none when it does not say.
    pub free: Option<u64>,
    pub capacity: Option<u64>,
}

static SIZES: LazyLock<Mutex<HashMap<String, (Instant, Size)>>> = LazyLock::new(Default::default);

fn key(path: &Path) -> String {
    path.to_string_lossy().replace('\\', "/").to_lowercase()
}

/// The size of the worktree at `path` of the project at `root`, and of its build output; an hour old at most unless
/// `fresh`.
pub fn size_of(root: &Path, path: &Path, fresh: bool) -> Size {
    if !fresh
        && let Some((when, size)) = crate::sync::lock(&SIZES).get(&key(path))
        && when.elapsed() < KEPT_FOR
    {
        return *size;
    }
    let until = Instant::now() + SIZING;
    let (bytes, cut) = size(path, until);
    let read = unsaved(root, path);
    let whole = read.is_ok();
    let build_entries = read.map(|found| found.rebuildable).unwrap_or_default();
    let (take, stay) = super::auto_build(path, &build_entries);
    let mut build_cut = false;
    let mut sum = |entries: &[String]| {
        let mut total = 0;
        for entry in entries {
            let (b, c) = size(&path.join(native(entry.trim_end_matches('/'))), until);
            total += b;
            build_cut |= c;
        }
        total
    };
    let build = sum(&take);
    let kept_build = sum(&stay);
    let found = Size {
        bytes,
        build,
        kept_build,
        at_least: cut || build_cut,
    };
    // One git did not answer for (a browser's call, about a worktree it may not see) is not kept for the window.
    if whole || crate::git::judged::current().is_none() {
        crate::sync::lock(&SIZES).insert(key(path), (Instant::now(), found));
    }
    found
}

/// Forgets the size of `path`: it changed (a removal).
pub fn forget_size(path: &Path) {
    crate::sync::lock(&SIZES).remove(&key(path));
}

/// The drive's whole size, as Windows tells it.
#[cfg(windows)]
fn capacity(dir: &Path) -> Option<u64> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
    let wide: Vec<u16> = dir.as_os_str().encode_wide().chain([0]).collect();
    let mut total = 0u64;
    // SAFETY: `wide` ends in a zero; only the total is asked for.
    let told = unsafe {
        GetDiskFreeSpaceExW(
            wide.as_ptr(),
            std::ptr::null_mut(),
            &mut total,
            std::ptr::null_mut(),
        )
    };
    (told != 0).then_some(total)
}

#[cfg(not(windows))]
fn capacity(_dir: &Path) -> Option<u64> {
    None
}

/// The nearest folder of `path` that is there: the folder of worktrees may not be made yet.
fn existing(path: &Path) -> Option<&Path> {
    path.ancestors().find(|p| p.exists())
}

/// The space of the project `project`'s worktrees, read only. `fresh`: walk every size again.
pub fn space(project: &Path, fresh: bool) -> Result<Space, String> {
    let (root, dir) = locate(project)?;
    let homes = crate::worktrees::home::homes(&root);
    let listed = listed_worktrees(&root)?;
    let others: Vec<_> = listed
        .iter()
        .filter(|l| !same_folder(&l.path, &root) && !l.prunable)
        .collect();
    let sized = in_parallel(&others, |l| {
        let path = native(&l.path);
        let inside = path.parent().is_some_and(|p| {
            homes
                .iter()
                .any(|home| same_folder(&p.to_string_lossy(), home))
        });
        (
            inside,
            Sized {
                name: path
                    .file_name()
                    .map_or_else(String::new, |n| n.to_string_lossy().into_owned()),
                path: path.to_string_lossy().into_owned(),
                branch: l.branch.clone(),
                size: size_of(&root, &path, fresh),
            },
        )
    });
    let (mut worktrees, mut elsewhere) = (Vec::new(), Vec::new());
    for (inside, one) in sized {
        if inside {
            worktrees.push(one);
        } else {
            elsewhere.push(one);
        }
    }
    let total = worktrees.iter().fold(
        Size {
            bytes: 0,
            build: 0,
            kept_build: 0,
            at_least: false,
        },
        |sum, one| Size {
            bytes: sum.bytes + one.size.bytes,
            build: sum.build + one.size.build,
            kept_build: sum.kept_build + one.size.kept_build,
            at_least: sum.at_least || one.size.at_least,
        },
    );
    let drive = existing(&dir).unwrap_or(&root);
    Ok(Space {
        worktrees,
        elsewhere,
        total,
        free: crate::mission::warm::free_space(drive),
        capacity: capacity(drive),
    })
}
