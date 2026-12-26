//! The client's files made small: each is compressed once, when it is first asked for, and kept.
//!
//! Only a file of the build, as it is on disk, is ever compressed. A page is not (its head is written for each server),
//! nor anything the engine or the door answers: compressed together, a secret and a text someone else chose show the one
//! through the length of the other (BREACH). What this module is given is a path in the bundle, never an answer.
//!
//! gzip, not brotli: a browser takes brotli over a secure connection only, so never over the Wi-Fi, and the build has gzip.

use std::collections::{HashMap, HashSet};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock, Mutex, OnceLock};
use std::time::SystemTime;

use flate2::Compression;
use flate2::write::GzEncoder;

use crate::sync::lock;

/// A smaller file fits in a packet or two either way.
const WORTH_IT: u64 = 1024;

/// The files of a build, as they were when its server started.
pub struct Files {
    root: PathBuf,
    /// By their path in it, `/` between its parts.
    all: HashSet<String>,
}

impl Files {
    pub fn of(root: &Path) -> Self {
        let mut all = HashSet::new();
        list(root, "", &mut all);
        Self {
            root: root.to_path_buf(),
            all,
        }
    }

    /// The file `parts` name, letter for letter. Never looked for on disk: Windows opens one file under many names (any
    /// case, a dot or a space at the end), and what is kept of a file is kept by its name.
    pub fn file(&self, parts: &[&str]) -> Option<PathBuf> {
        let name = parts.join("/");
        self.all.contains(&name).then(|| self.root.join(name))
    }

    pub fn names(&self) -> impl Iterator<Item = &str> {
        self.all.iter().map(String::as_str)
    }

    pub fn page(&self) -> PathBuf {
        self.root.join("index.html")
    }
}

fn list(folder: &Path, at: &str, into: &mut HashSet<String>) {
    for entry in std::fs::read_dir(folder).into_iter().flatten().flatten() {
        let (Ok(kind), Ok(name)) = (entry.file_type(), entry.file_name().into_string()) else {
            continue;
        };
        let name = format!("{at}{name}");
        if kind.is_dir() {
            list(&entry.path(), &format!("{name}/"), into);
        } else if kind.is_file() {
            into.insert(name);
        }
    }
}

struct Packed {
    len: u64,
    modified: Option<SystemTime>,
    /// None in it: the file is no smaller compressed, or could not be read.
    bytes: OnceLock<Option<Arc<Vec<u8>>>>,
}

/// By path, for every server of the client: they serve one build.
static PACKED: LazyLock<Mutex<HashMap<PathBuf, Arc<Packed>>>> = LazyLock::new(Mutex::default);

/// Whether files of this kind are compressed. Pictures, sounds and woff2 fonts are already; a page never is, see above.
pub fn packs(file: &Path) -> bool {
    matches!(
        file.extension().and_then(|e| e.to_str()).unwrap_or(""),
        "js" | "mjs" | "css" | "json" | "map" | "webmanifest" | "wasm" | "svg" | "ttf" | "otf"
    )
}

/// The file, gzipped, when that makes it smaller. A file replaced on disk is compressed anew.
pub fn gzipped(file: &Path) -> Option<Arc<Vec<u8>>> {
    let about = std::fs::metadata(file).ok()?;
    if !packs(file) || about.len() < WORTH_IT {
        return None;
    }
    let (len, modified) = (about.len(), about.modified().ok());
    let packed = {
        let mut all = lock(&PACKED);
        match all.get(file) {
            Some(held) if held.len == len && held.modified == modified => held.clone(),
            _ => {
                let new = Arc::new(Packed {
                    len,
                    modified,
                    bytes: OnceLock::new(),
                });
                all.insert(file.to_path_buf(), new.clone());
                new
            }
        }
    };
    // The list is not held meanwhile: others get their files, and one who wants this one waits for it.
    packed
        .bytes
        .get_or_init(|| smaller(&std::fs::read(file).ok()?))
        .clone()
}

/// `plain` gzipped, when it is worth it.
pub fn smaller(plain: &[u8]) -> Option<Arc<Vec<u8>>> {
    if (plain.len() as u64) < WORTH_IT {
        return None;
    }
    let small = gzip(plain).ok()?;
    (small.len() < plain.len()).then(|| Arc::new(small))
}

fn gzip(plain: &[u8]) -> std::io::Result<Vec<u8>> {
    let mut encoder = GzEncoder::new(Vec::new(), Compression::new(6));
    encoder.write_all(plain)?;
    encoder.finish()
}

/// Whether an `Accept-Encoding` takes gzip.
pub fn takes_gzip(accepted: Option<&str>) -> bool {
    accepted.unwrap_or("").split(',').any(|one| {
        let mut parts = one.split(';').map(str::trim);
        let name = parts.next().unwrap_or("");
        let refused = parts.any(|p| {
            p.to_ascii_lowercase()
                .strip_prefix("q=")
                .is_some_and(|q| q.trim().parse::<f32>().is_ok_and(|q| q <= 0.0))
        });
        name.eq_ignore_ascii_case("gzip") && !refused
    })
}

#[cfg(test)]
pub fn kept_under(folder: &Path) -> usize {
    lock(&PACKED)
        .keys()
        .filter(|f| f.starts_with(folder))
        .count()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;

    fn plain(small: &[u8]) -> Vec<u8> {
        let mut out = Vec::new();
        flate2::read::GzDecoder::new(small)
            .read_to_end(&mut out)
            .unwrap();
        out
    }

    #[test]
    fn a_file_is_compressed_once_and_anew_when_it_is_replaced() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("app.js");
        let code = "let answer = 42;\n".repeat(500);
        std::fs::write(&file, &code).unwrap();
        let first = gzipped(&file).unwrap();
        assert!(first.len() < code.len() / 10);
        assert_eq!(plain(&first), code.as_bytes());
        assert!(Arc::ptr_eq(&first, &gzipped(&file).unwrap()), "kept");
        let other = "let answer = 43;\n".repeat(600);
        std::fs::write(&file, &other).unwrap();
        assert_eq!(plain(&gzipped(&file).unwrap()), other.as_bytes());
    }

    #[test]
    fn a_page_a_picture_and_what_would_not_shrink_go_as_they_are() {
        let dir = tempfile::tempdir().unwrap();
        for name in ["index.html", "a.png", "b.woff2", "c", "d.mp3"] {
            let file = dir.path().join(name);
            std::fs::write(&file, "a".repeat(5000)).unwrap();
            assert!(gzipped(&file).is_none(), "{name}");
        }
        let short = dir.path().join("short.js");
        std::fs::write(&short, "a".repeat(100)).unwrap();
        assert!(gzipped(&short).is_none());
        // Hashes, one after another: nothing repeats.
        use sha2::{Digest, Sha256};
        let noise: Vec<u8> = (0u32..200)
            .flat_map(|n| Sha256::digest(n.to_le_bytes()).to_vec())
            .collect();
        let file = dir.path().join("noise.wasm");
        std::fs::write(&file, noise).unwrap();
        assert!(gzipped(&file).is_none());
        assert!(gzipped(&dir.path().join("gone.js")).is_none());
    }

    #[test]
    fn a_browser_says_whether_it_takes_gzip() {
        for yes in ["gzip", "gzip, deflate, br, zstd", "br;q=1.0, GZIP;q=0.5"] {
            assert!(takes_gzip(Some(yes)), "{yes}");
        }
        for no in ["", "br", "gzip;q=0", "gzip; q=0.0, br", "x-gzip-y"] {
            assert!(!takes_gzip(Some(no)), "{no}");
        }
        assert!(!takes_gzip(None));
    }
}
