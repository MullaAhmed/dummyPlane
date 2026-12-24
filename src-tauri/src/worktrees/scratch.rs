//! Scratch folders for the tests of what removes worktrees: each test makes its own under the scratch root
//! (`DP_SWEEP_SCRATCH`, else `D:/temp/round-3/worktrees` on the PC this was written on, else the system's temporary
//! folder), a new name per run, never one there already. Nothing here deletes.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::SystemTime;

pub(crate) fn scratch_root() -> PathBuf {
    if let Ok(root) = std::env::var("DP_SWEEP_SCRATCH") {
        return PathBuf::from(root);
    }
    let here = Path::new("D:/temp/round-3/worktrees");
    let base = if here.is_dir() {
        here.to_path_buf()
    } else {
        std::env::temp_dir().join("dp-sweep")
    };
    std::fs::create_dir_all(&base).unwrap();
    dunce::canonicalize(base).unwrap()
}

/// Whether `path` is inside a scratch folder of these tests.
pub(crate) fn in_scratch(path: &Path) -> bool {
    let plain = |p: &Path| p.to_string_lossy().replace('\\', "/").to_lowercase();
    let (path, root) = (plain(path), plain(&scratch_root()));
    path.strip_prefix(&format!("{root}/"))
        .is_some_and(|rest| rest.starts_with("scratch-") && rest.contains('/'))
}

static NEXT: AtomicUsize = AtomicUsize::new(0);

/// A new folder for one test: `scratch-<pid>-<time>-<n>`.
pub(crate) fn scratch() -> PathBuf {
    let stamp = SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_millis();
    let n = NEXT.fetch_add(1, Ordering::Relaxed);
    let dir = scratch_root().join(format!("scratch-{}-{stamp}-{n}", std::process::id()));
    assert!(!dir.exists());
    std::fs::create_dir_all(&dir).unwrap();
    dir
}
