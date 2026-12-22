//! What an item would run or read, as a SHA-256: over each part's name, its path in the repository and its bytes. Never
//! a time nor an absolute path, so the same files in another worktree read the same.

use std::io::Read;
use std::path::Path;

use serde::Serialize;
use sha2::{Digest, Sha256};

use super::setup::Piece;
use super::{Held, HeldWhy, Kind};

/// What one check reads of a folder at most.
pub const MAX_FILES: usize = 2000;
pub const MAX_BYTES: u64 = 64 * 1024 * 1024;

/// What a part is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum What {
    /// The item's own file, or a skill's folder.
    Item,
    /// Another item of the Library it names, by that item's fingerprint.
    Library,
    Skill,
    Command,
    Subagent,
    /// A plugin: one kept in the project's skills folder by its files, an installed one by its version.
    Plugin,
    /// An entry of the project's `.mcp.json`.
    Server,
    /// A file of the repository that a server's command names.
    Program,
    /// A CLI's configuration file of the project, whole.
    Config,
}

/// One thing the fingerprint covers.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Part {
    pub what: What,
    /// The name the item gives it.
    pub name: String,
    /// Where it is, from the repository's root, with forward slashes; none for what is no file here.
    pub path: Option<String>,
    pub digest: String,
    /// A folder's files, from that folder.
    pub files: Vec<String>,
    /// What an approval keeps of it: each file, or the setting.
    #[serde(skip)]
    pub pieces: Vec<Piece>,
}

/// A folder's files with the SHA-256 of each, sorted by path.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Folder {
    pub files: Vec<(String, String)>,
}

impl Folder {
    /// Each file as a piece, the folder being at `path`.
    pub fn pieces(&self, path: &str) -> Vec<Piece> {
        let piece = |(file, digest): &(String, String)| Piece {
            path: format!("{path}/{file}"),
            entry: String::new(),
            digest: digest.clone(),
        };
        self.files.iter().map(piece).collect()
    }

    /// One digest for all of it: each path and each file's bytes.
    pub fn digest(&self) -> String {
        let mut hasher = Sha256::new();
        for (path, digest) in &self.files {
            frame(&mut hasher, path);
            frame(&mut hasher, digest);
        }
        hex(hasher)
    }
}

pub fn sha256(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hex(hasher)
}

/// The SHA-256 of a file's content. A text's line endings do not count: git writes them one way or the other as it checks
/// a file out, and the same file would read as another in the next worktree.
pub fn content(bytes: &[u8]) -> String {
    if bytes.contains(&0) || !bytes.contains(&b'\r') {
        return sha256(bytes);
    }
    let mut hasher = Sha256::new();
    let mut from = 0;
    // Each `\r` that a `\n` follows is left out, and nothing else. memchr finds them in optimized code even in a debug
    // build, where a walk byte by byte here took seconds.
    for at in memchr::memchr_iter(b'\r', bytes) {
        if bytes.get(at + 1) == Some(&b'\n') {
            hasher.update(&bytes[from..at]);
            from = at + 1;
        }
    }
    hasher.update(&bytes[from..]);
    hex(hasher)
}

pub(super) fn hex(hasher: Sha256) -> String {
    hasher
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

/// A text with its length before it: two texts side by side can never read as two others.
pub(super) fn frame(hasher: &mut Sha256, text: &str) {
    hasher.update((text.len() as u64).to_le_bytes());
    hasher.update(text.as_bytes());
}

/// The digest of one file's content, read whole; held past what one check reads.
pub fn file(path: &Path, shown: &str) -> Result<String, Held> {
    read_within(path, shown, MAX_BYTES).map(|bytes| content(&bytes))
}

/// The bytes of a regular file of at most `max` of them.
pub fn read_within(path: &Path, shown: &str, max: u64) -> Result<Vec<u8>, Held> {
    let unreadable = |_| Held::new(HeldWhy::Unreadable, shown);
    let mut bytes = Vec::new();
    std::fs::File::open(path)
        .map_err(unreadable)?
        .take(max + 1)
        .read_to_end(&mut bytes)
        .map_err(unreadable)?;
    if bytes.len() as u64 > max {
        return Err(Held::new(HeldWhy::TooBig, shown));
    }
    Ok(bytes)
}

/// Every file of `dir`, `shown` being how a refusal names it. Held on a link, a `.git`, an unreadable file, or past the
/// limits.
pub fn folder(dir: &Path, shown: &str) -> Result<Folder, Held> {
    folder_within(dir, shown, MAX_FILES, MAX_BYTES)
}

/// `folder` within other limits.
pub fn folder_within(
    dir: &Path,
    shown: &str,
    max_files: usize,
    max_bytes: u64,
) -> Result<Folder, Held> {
    let mut walk = Walk {
        files: Vec::new(),
        left: max_bytes,
        max_files,
        shown,
    };
    walk.enter(dir, "", 0)?;
    walk.files.sort();
    Ok(Folder { files: walk.files })
}

/// Deeper than any skill: past it, a folder is not followed.
const MAX_DEPTH: usize = 32;

struct Walk<'a> {
    files: Vec<(String, String)>,
    /// The bytes it may still read.
    left: u64,
    max_files: usize,
    shown: &'a str,
}

impl Walk<'_> {
    fn enter(&mut self, dir: &Path, prefix: &str, depth: usize) -> Result<(), Held> {
        let named = |name: &str| format!("{}/{prefix}{name}", self.shown);
        let here = || Held::new(HeldWhy::Unreadable, named("").trim_end_matches('/'));
        if depth > MAX_DEPTH {
            return Err(Held::new(HeldWhy::TooBig, self.shown));
        }
        // Read in full first: the closures above borrow what the walk below changes.
        let mut entries = Vec::new();
        for entry in std::fs::read_dir(dir).map_err(|_| here())? {
            let entry = entry.map_err(|_| here())?;
            let name = entry.file_name();
            let Some(name) = name.to_str() else {
                return Err(Held::new(
                    HeldWhy::Unreadable,
                    named(&name.to_string_lossy()),
                ));
            };
            let kind = entry.file_type().map_err(|_| here())?;
            if kind.is_symlink() {
                return Err(Held::new(HeldWhy::Link, named(name)));
            }
            if name.eq_ignore_ascii_case(".git") {
                return Err(Held::new(HeldWhy::NestedGit, named(name)));
            }
            entries.push((name.to_string(), entry.path(), kind.is_dir(), named(name)));
        }
        for (name, path, is_dir, shown) in entries {
            if is_dir {
                self.enter(&path, &format!("{prefix}{name}/"), depth + 1)?;
                continue;
            }
            if self.files.len() == self.max_files {
                return Err(Held::new(HeldWhy::TooBig, self.shown));
            }
            let bytes = read_within(&path, &shown, self.left).map_err(|held| match held.why {
                HeldWhy::TooBig => Held::new(HeldWhy::TooBig, self.shown),
                _ => held,
            })?;
            self.left -= bytes.len() as u64;
            self.files
                .push((format!("{prefix}{name}"), content(&bytes)));
        }
        Ok(())
    }
}

/// An item's fingerprint: the same whatever the order of `parts`.
pub fn of(kind: Kind, key: &str, parts: &[Part]) -> String {
    let mut lines: Vec<(&str, &str, Option<&str>, &str)> = parts
        .iter()
        .map(|part| {
            (
                part.what.word(),
                part.name.as_str(),
                part.path.as_deref(),
                part.digest.as_str(),
            )
        })
        .collect();
    lines.sort();
    lines.dedup();
    let mut hasher = Sha256::new();
    frame(&mut hasher, "dummyplane library 1");
    frame(&mut hasher, kind.word());
    frame(&mut hasher, key);
    for (what, name, path, digest) in lines {
        frame(&mut hasher, what);
        frame(&mut hasher, name);
        frame(&mut hasher, if path.is_some() { "at" } else { "nowhere" });
        frame(&mut hasher, path.unwrap_or_default());
        frame(&mut hasher, digest);
    }
    hex(hasher)
}

impl What {
    /// Its word in a fingerprint: never changed, or every approval would be lost.
    fn word(self) -> &'static str {
        match self {
            What::Item => "item",
            What::Library => "library",
            What::Skill => "skill",
            What::Command => "command",
            What::Subagent => "subagent",
            What::Plugin => "plugin",
            What::Server => "server",
            What::Program => "program",
            What::Config => "config",
        }
    }
}

#[cfg(test)]
mod content_tests {
    use super::*;

    /// `content` as it walked byte by byte: approvals are kept by the digests it gave.
    fn byte_by_byte(bytes: &[u8]) -> String {
        if bytes.contains(&0) || !bytes.contains(&b'\r') {
            return sha256(bytes);
        }
        let mut hasher = Sha256::new();
        let mut from = 0;
        for (at, pair) in bytes.windows(2).enumerate() {
            if pair == b"\r\n" {
                hasher.update(&bytes[from..at]);
                from = at + 1;
            }
        }
        hasher.update(&bytes[from..]);
        hex(hasher)
    }

    #[test]
    fn a_digest_of_content_is_the_one_it_was() {
        let edges: [&[u8]; 16] = [
            b"",
            b"a",
            b"\r",
            b"\n",
            b"\r\n",
            b"\n\r",
            b"a\r",
            b"a\r\n",
            b"\r\r\n",
            b"a\r\r\nb",
            b"\r\n\r\n\r\n",
            b"a\nb\n",
            b"a\rb\r",
            b"\0",
            b"\0a\r\nb",
            b"a\r\nb\0",
        ];
        for bytes in edges {
            assert_eq!(content(bytes), byte_by_byte(bytes), "{bytes:?}");
        }
        // Short and long, so that the search's steps of 16 and 32 bytes are reached; every other one without a NUL,
        // which would leave the line ends as they are.
        let mut state = 0x2545_f491_4f6c_dd1d_u64;
        let mut next = move |below: usize| {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            (state % below as u64) as usize
        };
        for round in 0..5_000 {
            let letters: &[u8] = if round % 2 == 0 { b"a\r\n" } else { b"a\r\n\0" };
            let length = next(200);
            let bytes: Vec<u8> = (0..length).map(|_| letters[next(letters.len())]).collect();
            assert_eq!(content(&bytes), byte_by_byte(&bytes), "{bytes:?}");
        }
        // The SHA-256 of "a\nb\rc\n": the lone `\r` stays.
        assert_eq!(
            content(b"a\r\nb\rc\r\n"),
            "6f52afe4d39e9cf2a7c126277dd775264d5d47ac6af9ed8c6d2040c1839c45aa"
        );
    }
}
