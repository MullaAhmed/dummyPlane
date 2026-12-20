//! A copy of the chats' database to go back to. The engine keeps none, and an emptied database is one it takes for new:
//! every chat gone, with no word of it. A copy is taken while no engine runs, and kept only once the engine has started
//! on those very files, so that a damaged database never pushes a good copy out.

use std::fs;
use std::io::{ErrorKind, Read};
use std::path::{Path, PathBuf};

use crate::mission::warm::free_space;

/// The database, and the log that holds what is not in it yet: they are only whole together.
const FILES: [&str; 2] = ["statev2.sqlite", "statev2.sqlite-wal"];
/// How every SQLite database begins.
const HEADER: &[u8] = b"SQLite format 3\0";
/// What is left free on the disk, whatever the copies take.
const KEPT_FREE: u64 = 500 * 1024 * 1024;
/// The newest copy, the one before it, and the one that waits for the engine to start.
const NEWEST: &str = "1";
const BEFORE: &str = "2";
const PENDING: &str = "pending";

fn database(home: &Path) -> PathBuf {
    home.join("userdata").join(FILES[0])
}

/// Whether `path` holds a database; `None` when that cannot be told (another program holds it).
fn is_database(path: &Path) -> Option<bool> {
    let mut start = [0u8; HEADER.len()];
    match fs::File::open(path).and_then(|mut file| file.read_exact(&mut start)) {
        Ok(()) => Some(start == HEADER),
        Err(err) if matches!(err.kind(), ErrorKind::NotFound | ErrorKind::UnexpectedEof) => {
            Some(false)
        }
        Err(_) => None,
    }
}

/// The folder of the newest copy, when there is one.
pub fn newest(copies: &Path) -> Option<PathBuf> {
    let folder = copies.join(NEWEST);
    folder.join(FILES[0]).is_file().then_some(folder)
}

/// Whether the two folders hold the same files, by size and time: a copy keeps both.
fn same(userdata: &Path, copy: &Path) -> bool {
    let told = |path: PathBuf| {
        fs::metadata(path)
            .ok()
            .map(|meta| (meta.len(), meta.modified().ok()))
    };
    FILES
        .iter()
        .all(|name| told(userdata.join(name)) == told(copy.join(name)))
}

/// A file and the time it was last written, which `same` compares: not every system's copy keeps it.
fn copy(from: &Path, to: &Path) -> std::io::Result<()> {
    fs::copy(from, to)?;
    let written = fs::metadata(from)?.modified()?;
    fs::OpenOptions::new()
        .write(true)
        .open(to)?
        .set_modified(written)
}

/// A copy waiting to be kept (`keep`).
pub struct Pending(PathBuf);

/// Before a start, with no engine on `home`. An error when the database is gone, empty or none, while a copy of it
/// exists: the engine would begin an empty one in its place. A copy that cannot be made never stops a start.
pub fn take(home: &Path, copies: &Path) -> Result<Option<Pending>, String> {
    let database = database(home);
    match is_database(&database) {
        Some(true) => {}
        // Not to be told: the engine says what it finds, and nothing is copied.
        None => return Ok(None),
        Some(false) => {
            return match newest(copies) {
                Some(copy) => Err(format!(
                    "engine-failed: the chats' database is gone, empty or damaged ({}). A copy taken before is in {}: quit dummyPlane, delete the statev2.sqlite files in the database's folder (-wal and -shm too), put the copy's files there, and start again. To begin with no chats instead, delete {}.",
                    database.display(),
                    copy.display(),
                    copies.display()
                )),
                None => Ok(None),
            };
        }
    }
    let userdata = home.join("userdata");
    if newest(copies).is_some_and(|copy| same(&userdata, &copy)) {
        return Ok(None);
    }
    let pending = copies.join(PENDING);
    let copied = (|| -> std::io::Result<()> {
        remove(&pending)?;
        fs::create_dir_all(&pending)?;
        let size: u64 = FILES
            .iter()
            .filter_map(|name| fs::metadata(userdata.join(name)).ok())
            .map(|meta| meta.len())
            .sum();
        if free_space(&pending).is_some_and(|free| free < size + KEPT_FREE) {
            return Err(std::io::Error::other("not enough room on the disk"));
        }
        for name in FILES {
            if userdata.join(name).is_file() {
                copy(&userdata.join(name), &pending.join(name))?;
            }
        }
        Ok(())
    })();
    match copied {
        Ok(()) => Ok(Some(Pending(pending))),
        Err(err) => {
            log::warn!("no copy of the chats' database: {err}");
            let _ = remove(&pending);
            Ok(None)
        }
    }
}

/// The engine started on what `pending` holds: it becomes the newest copy, the newest the one before.
pub fn keep(pending: Pending) {
    let Some(copies) = pending.0.parent() else {
        return;
    };
    let (newest, before) = (copies.join(NEWEST), copies.join(BEFORE));
    let kept = remove(&before)
        .and_then(|()| {
            if newest.is_dir() {
                fs::rename(&newest, &before)
            } else {
                Ok(())
            }
        })
        .and_then(|()| fs::rename(&pending.0, &newest));
    if let Err(err) = kept {
        log::warn!("the copy of the chats' database was not kept: {err}");
    }
}

/// A folder of copies, gone or not there.
fn remove(folder: &Path) -> std::io::Result<()> {
    match fs::remove_dir_all(folder) {
        Err(err) if err.kind() != std::io::ErrorKind::NotFound => Err(err),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Home {
        _dir: tempfile::TempDir,
        home: PathBuf,
        copies: PathBuf,
    }

    fn home() -> Home {
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path().join("home");
        fs::create_dir_all(home.join("userdata")).unwrap();
        let copies = dir.path().join("copies");
        Home {
            _dir: dir,
            home,
            copies,
        }
    }

    impl Home {
        fn write(&self, chats: &str) {
            let mut bytes = HEADER.to_vec();
            bytes.extend_from_slice(chats.as_bytes());
            fs::write(database(&self.home), bytes).unwrap();
            fs::write(self.home.join("userdata").join(FILES[1]), chats).unwrap();
        }

        fn copy_of(&self, folder: &str) -> Option<String> {
            fs::read_to_string(self.copies.join(folder).join(FILES[1])).ok()
        }

        fn started(&self) {
            keep(take(&self.home, &self.copies).unwrap().unwrap());
        }
    }

    #[test]
    fn a_copy_is_kept_only_once_the_engine_took_the_database_and_two_at_most() {
        let at = home();
        at.write("one");
        at.started();
        assert_eq!(at.copy_of(NEWEST).as_deref(), Some("one"));
        // Taken, but the engine did not start on it: the good copy stays where it is.
        at.write("damaged inside");
        assert!(take(&at.home, &at.copies).unwrap().is_some());
        assert_eq!(at.copy_of(NEWEST).as_deref(), Some("one"));
        at.write("two two");
        at.started();
        at.write("three three three");
        at.started();
        assert_eq!(at.copy_of(NEWEST).as_deref(), Some("three three three"));
        assert_eq!(at.copy_of(BEFORE).as_deref(), Some("two two"));
    }

    #[test]
    fn a_database_that_did_not_change_is_not_copied_again() {
        let at = home();
        at.write("one");
        at.started();
        assert!(take(&at.home, &at.copies).unwrap().is_none());
    }

    #[test]
    fn a_gone_emptied_or_overwritten_database_is_refused_while_a_copy_exists() {
        let at = home();
        assert!(take(&at.home, &at.copies).unwrap().is_none());
        fs::write(database(&at.home), "").unwrap();
        // Nothing to go back to: the engine says what it will of it.
        assert!(take(&at.home, &at.copies).unwrap().is_none());
        at.write("one");
        at.started();
        for hurt in [None, Some(b"".as_slice()), Some(&[0u8; 4096][..])] {
            match hurt {
                Some(bytes) => fs::write(database(&at.home), bytes).unwrap(),
                None => fs::remove_file(database(&at.home)).unwrap(),
            }
            let why = take(&at.home, &at.copies).err().unwrap();
            assert!(why.starts_with("engine-failed: "), "{why}");
            assert!(
                why.contains(&at.copies.join(NEWEST).display().to_string()),
                "{why}"
            );
            assert_eq!(at.copy_of(NEWEST).as_deref(), Some("one"));
        }
    }
}
