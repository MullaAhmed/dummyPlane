//! Where what waits came from, for the question's last line: the newest commit that touched it, and how much of it is not
//! committed. Asked apart from the question, which never waits for it.

use std::collections::HashSet;
use std::path::Path;
use std::process::Command;
use std::time::Duration;

use serde::Serialize;

use super::parts::roots;
use crate::git::{self, Asked};
use crate::process::output_within;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Commit {
    /// Short.
    pub hash: String,
    pub subject: String,
    pub author: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct Origin {
    /// The newest commit that touched any of it; none when none of it is committed.
    pub commit: Option<Commit>,
    /// The files that are not as the last commit has them, those git does not follow included.
    pub uncommitted: usize,
}

/// More paths than a command line takes are not asked about: the first ones tell enough.
const MAX_PATHS: usize = 200;
const LIMIT: Duration = Duration::from_secs(10);

/// `paths`: as the pieces name them, from the repository's root. Nothing when git cannot say.
pub fn of(folder: &Path, paths: &[String]) -> Origin {
    let top = roots(folder).pop().unwrap_or_else(|| folder.to_path_buf());
    let paths: Vec<&str> = paths
        .iter()
        .map(String::as_str)
        // One above the repository is none of git's.
        .filter(|path| !path.is_empty() && !Path::new(path).is_absolute())
        .take(MAX_PATHS)
        .collect();
    if paths.is_empty() {
        return Origin::default();
    }
    let ask = |args: &[&str]| -> Option<String> {
        let mut command: Command = git::command(&top, Asked::Unasked).ok()?;
        // A path is a path, whatever signs are in it.
        command
            .env("GIT_LITERAL_PATHSPECS", "1")
            .args(args)
            .arg("--")
            .args(&paths);
        let output = output_within(&mut command, LIMIT).ok()?;
        output
            .status
            .success()
            .then(|| String::from_utf8_lossy(&output.stdout).into_owned())
    };
    let Some(followed) = ask(&["ls-files", "-z"]) else {
        return Origin::default();
    };
    let followed: HashSet<&str> = followed
        .split('\0')
        .filter(|path| !path.is_empty())
        .collect();
    let changed = ask(&["diff", "--name-only", "-z", "--no-ext-diff", "HEAD"]).map_or(0, |said| {
        said.split('\0').filter(|path| !path.is_empty()).count()
    });
    let commit = ask(&["log", "-1", "--format=%h%x00%s%x00%an"]).and_then(|said| {
        let mut words = said.trim_end_matches(['\r', '\n']).split('\0');
        Some(Commit {
            hash: words.next().filter(|hash| !hash.is_empty())?.to_string(),
            subject: words.next()?.to_string(),
            author: words.next()?.to_string(),
        })
    });
    let unknown = paths
        .iter()
        .filter(|path| !followed.contains(**path))
        .count();
    Origin {
        commit,
        uncommitted: unknown + changed,
    }
}
