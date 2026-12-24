//! When a worktree was last used, as its git record tells, and the branch it was made from. Only git and dummyPlane
//! write there: the worktree's own files are never read for it.

use std::path::Path;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use crate::worktrees::safe::git;

/// The file in a worktree's git record that holds when the app last saw it in use, in seconds since 1970.
pub const SEEN: &str = "dummyplane-seen";
/// The file in a worktree's git record that names the branch it was made from.
pub const BASE: &str = "dummyplane-base";

/// A time this far ahead of the clock is a clock that jumped, not a time.
const AHEAD: Duration = Duration::from_secs(5 * 60);

pub fn secs(time: SystemTime) -> u64 {
    time.duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs())
}

pub fn at(secs: u64) -> SystemTime {
    UNIX_EPOCH + Duration::from_secs(secs)
}

/// Writes that the worktree whose git record is `record` is used at `now`. Never a failure: without it the worktree
/// is only kept longer.
pub fn saw(record: &Path, now: SystemTime) {
    if let Err(err) = std::fs::write(record.join(SEEN), secs(now).to_string()) {
        log::warn!("worktrees: {} not marked as seen: {err}", record.display());
    }
}

/// Writes the branch the worktree was made from. Never a failure: without it "merged" is asked of main alone.
pub fn mark_base(record: &Path, branch: &str) {
    if let Err(err) = std::fs::write(record.join(BASE), branch) {
        log::warn!("worktrees: {} has no base written: {err}", record.display());
    }
}

pub fn base_of(record: &Path) -> Option<String> {
    std::fs::read_to_string(record.join(BASE))
        .ok()
        .map(|text| text.trim().to_string())
        .filter(|text| !text.is_empty())
}

/// Why no time can be told: a worktree without one is kept.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NoTime {
    /// The app never saw it: its clock starts now.
    NeverSeen,
    /// A time ahead of the clock: the clock jumped, and starts again now.
    Ahead,
}

/// When the worktree at `path` (git record `record`) was last used: the newest of the app's own mark and its HEAD's
/// last move (a commit, a checkout, a merge). With no mark of the app's, or a time ahead of `now`, none: the mark is set
/// to `now`, and the worktree waits its whole time from there.
pub fn last_used(record: &Path, path: &Path, now: SystemTime) -> Result<SystemTime, NoTime> {
    let Some(seen) = std::fs::read_to_string(record.join(SEEN))
        .ok()
        .and_then(|text| text.trim().parse::<u64>().ok())
    else {
        saw(record, now);
        return Err(NoTime::NeverSeen);
    };
    // The time of the reflog's entry (`HEAD@{1766000000}`), not of the commit it names.
    let moved = git(
        path,
        &["log", "-g", "-1", "--date=unix", "--format=%gd", "HEAD"],
    )
    .ok()
    .and_then(|text| {
        let (_, rest) = text.trim().split_once('{')?;
        rest.strip_suffix('}')?.parse::<u64>().ok()
    });
    // Not the index's time: a status refreshes it, the sweep's own included.
    let newest = moved.map_or(seen, |moved| moved.max(seen));
    if at(newest) > now + AHEAD {
        saw(record, now);
        return Err(NoTime::Ahead);
    }
    Ok(at(newest))
}
