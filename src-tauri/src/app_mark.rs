//! Which copy of dummyPlane this is, for what it leaves where other copies leave theirs too (`~/.codex`, a project's
//! folder): several run at once, the installed app and a build under trial, and a start may sweep only what its own past
//! runs left. Worktrees say it by the data folder instead (`worktrees::safe`).

use std::sync::OnceLock;

use sha2::{Digest, Sha256};

static THIS: OnceLock<String> = OnceLock::new();

/// Names this copy by its identifier, once, before anything is swept or written. One identifier runs once at a time
/// (the single-instance plugin).
pub fn we_are(identifier: &str) {
    let _ = THIS.set(mark_of(identifier));
}

/// This copy's mark; in a test, which is no copy, one of its own.
pub fn this() -> &'static str {
    THIS.get().map_or("000000000000", String::as_str)
}

/// Twelve letters and digits: of one length, so that no copy's mark begins another's.
pub fn mark_of(identifier: &str) -> String {
    Sha256::digest(identifier)
        .iter()
        .take(6)
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_copy_has_a_mark_of_its_own_and_always_the_same() {
        let (installed, trial) = (
            mark_of("dev.dummyplane.app"),
            mark_of("dev.dummyplane.engine-ui"),
        );
        assert_ne!(installed, trial);
        assert_eq!(installed, mark_of("dev.dummyplane.app"));
        for mark in [installed.as_str(), &trial, this()] {
            assert_eq!(mark.len(), 12);
            assert!(mark.bytes().all(|b| b.is_ascii_alphanumeric()), "{mark}");
        }
    }
}
