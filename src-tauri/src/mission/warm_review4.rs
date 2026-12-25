//! Review 4 probes (2026-12-24, D:/temp/round-3/worktrees/REVIEW-4.md): a child of `warm`, on scratch folders under
//! DP_SWEEP_SCRATCH only (no TempDir, nothing deleted by the test itself). Each asserts the SAFE outcome. Uncommitted.

use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use super::*;

const HASH: &str = "00000000000000b5";
const LOCK: &str = "version = 4\n\n[[package]]\nname = \"app\"\nversion = \"0.1.0\"\n\n[[package]]\nname = \"itoa\"\nversion = \"1.0.0\"\nsource = \"registry+https://github.com/rust-lang/crates.io-index\"\n";

fn scratch(tag: &str) -> PathBuf {
    let root = crate::worktrees::scratch::scratch_root();
    let stamp = SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let dir = root.join(format!("scratch-{}-{stamp}-{tag}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn put(at: &Path, rel: &str, text: &str) {
    let path = at.join(rel);
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(path, text).unwrap();
}

fn junction(link: &Path, target: &Path) {
    let native = |p: &Path| p.to_string_lossy().replace('/', "\\");
    let mut command = std::process::Command::new("cmd");
    // No window on the person's screen.
    std::os::windows::process::CommandExt::creation_flags(&mut command, 0x0800_0000);
    let out = command
        .args(["/c", "mklink", "/J"])
        .arg(native(link))
        .arg(native(target))
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
}

/// A folder's time of change set back two hours (a folder opened with backup semantics).
fn age(folder: &Path) {
    use std::os::windows::fs::OpenOptionsExt;
    let dir = std::fs::OpenOptions::new()
        .write(true)
        .custom_flags(0x0200_0000)
        .open(folder)
        .unwrap();
    dir.set_modified(SystemTime::now() - Duration::from_secs(2 * 3600))
        .unwrap();
}

/// A built main checkout `proj` (one registry crate) and an empty worktree folder beside it.
fn job_in(base: &Path) -> Job {
    let from = base.join("proj");
    put(&from, "Cargo.lock", LOCK);
    let debug = from.join("target/debug");
    put(
        &debug,
        &format!(".fingerprint/itoa-{HASH}/invoked.timestamp"),
        "t",
    );
    put(&debug, &format!("deps/libitoa-{HASH}.rlib"), "rlib");
    put(&debug, ".cargo-lock", "");
    let to = base.join("proj.worktrees").join("wt");
    std::fs::create_dir_all(&to).unwrap();
    Job {
        from,
        to,
        part: base.join("proj.worktrees").join(WARM_FOLDER).join("wt-1"),
    }
}

#[test]
fn w1_a_warm_folder_that_is_a_link_deletes_nothing_it_points_to() {
    let base = scratch("w1");
    let outside = base.join("outside");
    put(&outside, "old-photos/photo.jpg", "jpg\n");
    put(&outside, "wt-1/precious.txt", "keep\n");
    age(&outside.join("old-photos"));
    let job = job_in(&base);
    junction(&base.join("proj.worktrees").join(WARM_FOLDER), &outside);
    let filled = job.fill(0);
    let photo = outside.join("old-photos/photo.jpg").is_file();
    let precious = outside.join("wt-1/precious.txt").is_file();
    eprintln!("PROBE w1: fill={filled:?} old-photos kept={photo} wt-1/precious kept={precious}");
    assert!(
        photo && precious,
        "a .warm that is a junction let the copy delete folders outside: photo={photo} precious={precious}"
    );
}

#[test]
fn w2_a_workspace_folder_that_is_a_link_gets_no_target_written_through_it() {
    let base = scratch("w2");
    let other = base.join("other-project");
    std::fs::create_dir_all(other.join("src-tauri")).unwrap();
    let mut job = job_in(&base);
    // The worktree's workspace folder is a junction into another project's.
    junction(&job.to.join("src-tauri"), &other.join("src-tauri"));
    job.to = job.to.join("src-tauri");
    let filled = job.fill(0);
    let through = other.join("src-tauri/target").exists();
    eprintln!("PROBE w2: fill={filled:?} target written into the other project={through}");
    assert!(
        !through,
        "the copy wrote a target through a link into another project"
    );
}

#[test]
fn w3_the_copy_never_deletes_a_target_or_a_folder_of_the_worktree() {
    let base = scratch("w3");
    let job = job_in(&base);
    put(&job.to, "target/debug/mine.txt", "mine\n");
    let filled = job.fill(0);
    assert!(job.to.join("target/debug/mine.txt").is_file(), "{filled:?}");
}
