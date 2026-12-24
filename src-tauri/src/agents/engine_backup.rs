//! Copies of the chats' database to go back to. The engine keeps none, and an emptied database is one it takes for new:
//! every chat gone, with no word of it. A copy is taken while no engine runs, and kept only once the engine has started
//! on those very files and they read through, so that a damaged database never pushes a good copy out. A start that
//! the database stops is answered by the person: a copy takes its place, or they begin with no chats. Either way what
//! was there is moved into a folder of its own, and nothing is deleted.

use std::fs;
use std::io::{self, ErrorKind, Read};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use rusqlite::{Connection, ErrorCode, OpenFlags};
use serde::Serialize;

use crate::mission::warm::free_space;

/// The database, and the log that holds what is not in it yet: they are only whole together.
const FILES: [&str; 2] = ["statev2.sqlite", "statev2.sqlite-wal"];
/// The log's index, which SQLite builds again: moved aside with them, never copied.
const INDEX: &str = "statev2.sqlite-shm";
/// How every SQLite database begins.
const HEADER: &[u8] = b"SQLite format 3\0";
/// What is left free on the disk, whatever the copies take.
const KEPT_FREE: u64 = 500 * 1024 * 1024;
/// The copies kept, the newest first.
const SLOTS: [&str; 3] = ["1", "2", "3"];
/// The copy that waits for the engine to start.
const PENDING: &str = "pending";
/// There once the copy brought back was refused too: the one before it is offered then.
const TRIED: &str = "tried";
/// There once an engine has started on this home: from then on its database holds what the person did.
const STARTED: &str = "started";
/// There once the person was told that no copy was made: they are not told again until one was.
const TOLD: &str = "told";

/// Why a start made no copy.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Missed {
    /// `room`, `damaged` (the database does not read through) or `failed`.
    pub why: &'static str,
    pub detail: String,
}

impl Missed {
    fn of(err: &io::Error) -> Self {
        let why = if err.kind() == ErrorKind::StorageFull {
            "room"
        } else {
            "failed"
        };
        Self {
            why,
            detail: err.to_string(),
        }
    }
}

/// What a start has to keep, or to say, once the engine runs.
#[derive(Default)]
pub struct Taken {
    pending: Option<PathBuf>,
    missed: Option<Missed>,
}

/// The copy to go back to.
pub struct Offer {
    folder: PathBuf,
    /// When what it holds was last written, in ms since 1970.
    pub at_ms: u64,
}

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

/// The copies that hold a database, the newest first.
fn good(copies: &Path) -> Vec<PathBuf> {
    SLOTS
        .iter()
        .map(|slot| copies.join(slot))
        .filter(|folder| is_database(&folder.join(FILES[0])) == Some(true))
        .collect()
}

/// The newest good copy, or the one before it once the newest was brought back and refused.
pub fn offered(copies: &Path) -> Option<Offer> {
    let good = good(copies);
    let tried = copies.join(TRIED).exists();
    let folder = good.get(usize::from(tried && good.len() > 1))?.clone();
    let at_ms = FILES
        .iter()
        .filter_map(|name| {
            fs::metadata(folder.join(name))
                .and_then(|meta| meta.modified())
                .ok()
        })
        .filter_map(|written| written.duration_since(UNIX_EPOCH).ok())
        .map(|since| u64::try_from(since.as_millis()).unwrap_or(u64::MAX))
        .max()
        .unwrap_or(0);
    Some(Offer { folder, at_ms })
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
fn copy(from: &Path, to: &Path) -> io::Result<()> {
    fs::copy(from, to)?;
    let written = fs::metadata(from)?.modified()?;
    fs::OpenOptions::new()
        .write(true)
        .open(to)?
        .set_modified(written)
}

/// The bytes of a database and its log in `folder`.
fn size(folder: &Path) -> u64 {
    FILES
        .iter()
        .filter_map(|name| fs::metadata(folder.join(name)).ok())
        .map(|meta| meta.len())
        .sum()
}

/// Before a start, with no engine on `home`. An error when the database is gone, empty or none, while a good copy of it
/// exists: the engine would begin an empty one in its place, and say nothing. So too, with no copy, for a file that is
/// there and is no database, once an engine has started here: before that, a start cut short may have left it, with
/// nothing lost. A copy that cannot be made never stops a start.
pub fn take(home: &Path, copies: &Path) -> Result<Taken, String> {
    let database = database(home);
    match is_database(&database) {
        Some(true) => {}
        // Not to be told: the engine says what it finds, and nothing is copied.
        None => return Ok(Taken::default()),
        Some(false)
            if good(copies).is_empty() && !(database.exists() && copies.join(STARTED).exists()) =>
        {
            return Ok(Taken::default());
        }
        Some(false) => {
            return Err(format!(
                "the chats' database is gone, empty or damaged ({})",
                database.display()
            ));
        }
    }
    let userdata = home.join("userdata");
    if good(copies)
        .first()
        .is_some_and(|newest| same(&userdata, newest))
    {
        return Ok(Taken::default());
    }
    let pending = copies.join(PENDING);
    Ok(match copy_into(&userdata, copies, &pending) {
        Ok(()) => Taken {
            pending: Some(pending),
            missed: None,
        },
        Err(missed) => {
            log::warn!("no copy of the chats' database: {}", missed.detail);
            let _ = remove(&pending);
            Taken {
                pending: None,
                missed: Some(missed),
            }
        }
    })
}

fn copy_into(userdata: &Path, copies: &Path, pending: &Path) -> Result<(), Missed> {
    remove(pending)
        .and_then(|()| fs::create_dir_all(pending))
        .map_err(|err| Missed::of(&err))?;
    if let Some(free) = free_space(pending) {
        make_room(copies, free, size(userdata).saturating_add(KEPT_FREE))?;
    }
    for name in FILES {
        if userdata.join(name).is_file() {
            copy(&userdata.join(name), &pending.join(name)).map_err(|err| Missed::of(&err))?;
        }
    }
    Ok(())
}

/// Sees that `need` bytes are free where `free` are. Older copies go, the oldest first, only when that gives the room,
/// and never the newest good one.
fn make_room(copies: &Path, mut free: u64, need: u64) -> Result<(), Missed> {
    if free >= need {
        return Ok(());
    }
    let older: Vec<PathBuf> = good(copies).into_iter().skip(1).rev().collect();
    let gained: u64 = older.iter().map(|folder| size(folder)).sum();
    if free.saturating_add(gained) < need {
        const MB: u64 = 1024 * 1024;
        return Err(Missed {
            why: "room",
            detail: format!(
                "not enough room on the disk: {} MB free, {} MB needed",
                free / MB,
                need / MB
            ),
        });
    }
    for folder in older {
        if free >= need {
            break;
        }
        free += size(&folder);
        remove(&folder).map_err(|err| Missed::of(&err))?;
    }
    Ok(())
}

/// Whether the copy's database reads through, by SQLite's quick check. The copy's two files are not written, and what
/// the look adds beside them is removed. Only damage counts: what this SQLite cannot judge is as the engine took it.
fn read_through(folder: &Path) -> Result<(), String> {
    let had_log = folder.join(FILES[1]).exists();
    let looked =
        Connection::open_with_flags(folder.join(FILES[0]), OpenFlags::SQLITE_OPEN_READ_ONLY)
            .and_then(|db| {
                db.query_row("PRAGMA quick_check(1)", [], |row| row.get::<_, String>(0))
            });
    let _ = fs::remove_file(folder.join(INDEX));
    if !had_log {
        let _ = fs::remove_file(folder.join(FILES[1]));
    }
    match looked {
        Ok(answer) if answer == "ok" => Ok(()),
        Ok(answer) => Err(answer),
        Err(err)
            if matches!(
                err.sqlite_error_code(),
                Some(ErrorCode::DatabaseCorrupt | ErrorCode::NotADatabase)
            ) =>
        {
            Err(err.to_string())
        }
        Err(err) => {
            log::warn!("the copy of the chats' database was not checked: {err}");
            Ok(())
        }
    }
}

/// Whether the chats' database is there, as one.
pub fn has_database(home: &Path) -> bool {
    is_database(&database(home)) == Some(true)
}

/// Notes that an engine started on this home: whatever was tried before it is over.
pub fn started(copies: &Path) {
    let _ = fs::remove_file(copies.join(TRIED));
    let _ = fs::create_dir_all(copies).and_then(|()| fs::write(copies.join(STARTED), ""));
}

/// The engine started on what was `taken`: it becomes the newest copy when it reads through. Why there is none, when
/// there is none. It reads the whole copy (0.3 s for 200 MB, seconds on a busy PC): nobody may wait for it to use the engine.
pub fn keep(copies: &Path, taken: Taken) -> Option<Missed> {
    started(copies);
    let Some(pending) = taken.pending else {
        return taken.missed;
    };
    if let Err(detail) = read_through(&pending) {
        log::warn!("the chats' database does not read through: {detail}");
        let _ = remove(&pending);
        return Some(Missed {
            why: "damaged",
            detail,
        });
    }
    match rotate(copies, &pending) {
        Ok(()) => {
            let _ = fs::remove_file(copies.join(TOLD));
            None
        }
        Err(err) => {
            log::warn!("the copy of the chats' database was not kept: {err}");
            Some(Missed::of(&err))
        }
    }
}

/// `pending` becomes the newest copy and the others move on, the oldest of three going.
fn rotate(copies: &Path, pending: &Path) -> io::Result<()> {
    let [first, second, third] = SLOTS.map(|slot| copies.join(slot));
    // A place that is free takes what comes before it: nothing has to move on past it.
    if first.is_dir() {
        if second.is_dir() {
            remove(&third)?;
            fs::rename(&second, &third)?;
        }
        fs::rename(&first, &second)?;
    }
    fs::rename(pending, first)
}

/// Whether the person has not been told of a missing copy since the last one that was made.
pub fn untold(copies: &Path) -> bool {
    !copies.join(TOLD).exists()
}

pub fn told(copies: &Path) {
    let _ = fs::create_dir_all(copies).and_then(|()| fs::write(copies.join(TOLD), ""));
}

/// The copy brought back was refused: the next offer is the one before it.
pub fn tried(copies: &Path) {
    let _ = fs::write(copies.join(TRIED), "");
}

/// A folder of its own under `aside`, named for the moment.
fn dated(aside: &Path) -> io::Result<PathBuf> {
    let now: String = Connection::open_in_memory()
        .and_then(|db| {
            db.query_row(
                "SELECT strftime('%Y-%m-%d_%H-%M-%S', 'now', 'localtime')",
                [],
                |row| row.get(0),
            )
        })
        .map_err(io::Error::other)?;
    fs::create_dir_all(aside)?;
    let mut number = 1;
    loop {
        let folder = aside.join(if number == 1 {
            now.clone()
        } else {
            format!("{now}_{number}")
        });
        match fs::create_dir(&folder) {
            Ok(()) => return Ok(folder),
            Err(err) if err.kind() == ErrorKind::AlreadyExists => number += 1,
            Err(err) => return Err(err),
        }
    }
}

/// The database's files, moved into `into`: the database first, so that whatever stops this midway leaves one that is
/// refused, never one short of its log.
fn move_database(home: &Path, into: &Path) -> io::Result<()> {
    let userdata = home.join("userdata");
    for name in [FILES[0], FILES[1], INDEX] {
        match fs::rename(userdata.join(name), into.join(name)) {
            Err(err) if err.kind() != ErrorKind::NotFound => return Err(err),
            _ => {}
        }
    }
    Ok(())
}

/// Puts the copy on offer in the database's place. What was there, and the copies refused before this one, are moved
/// into a dated folder under `aside`.
pub fn restore(home: &Path, copies: &Path, aside: &Path) -> io::Result<()> {
    let offer = offered(copies).ok_or_else(|| io::Error::other("there is no copy"))?;
    let folder = dated(aside)?;
    move_database(home, &folder)?;
    for slot in SLOTS {
        let at = copies.join(slot);
        if at == offer.folder {
            break;
        }
        if at.is_dir() {
            fs::rename(at, folder.join(format!("copy-{slot}")))?;
        }
    }
    // Moved up, so that the newest left is in the first place.
    let left: Vec<PathBuf> = SLOTS
        .iter()
        .map(|slot| copies.join(slot))
        .filter(|at| at.is_dir())
        .collect();
    for (slot, at) in SLOTS.iter().zip(left) {
        let up = copies.join(slot);
        if at != up {
            fs::rename(at, up)?;
        }
    }
    let userdata = home.join("userdata");
    fs::create_dir_all(&userdata)?;
    let from = copies.join(SLOTS[0]);
    // The log first, the database last: until that one is there, a start is refused.
    for name in [FILES[1], FILES[0]] {
        if from.join(name).is_file() {
            let part = userdata.join(format!("{name}.restoring"));
            copy(&from.join(name), &part)?;
            fs::rename(part, userdata.join(name))?;
        }
    }
    Ok(())
}

/// Begins with no chats: the database and its copies are moved into a dated folder under `aside`. The copies too, as a
/// database that is gone is refused while one is there.
pub fn anew(home: &Path, copies: &Path, aside: &Path) -> io::Result<()> {
    let folder = dated(aside)?;
    move_database(home, &folder)?;
    for name in SLOTS.into_iter().chain([PENDING]) {
        let at = copies.join(name);
        if at.is_dir() {
            fs::rename(at, folder.join(format!("copy-{name}")))?;
        }
    }
    let _ = fs::remove_file(copies.join(TRIED));
    // A new beginning: there is nothing here yet whose loss would be news.
    let _ = fs::remove_file(copies.join(STARTED));
    Ok(())
}

/// A folder of a copy, gone or not there.
fn remove(folder: &Path) -> io::Result<()> {
    match fs::remove_dir_all(folder) {
        Err(err) if err.kind() != ErrorKind::NotFound => Err(err),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use std::cell::Cell;
    use std::time::Duration;

    use super::*;

    struct Home {
        dir: tempfile::TempDir,
        home: PathBuf,
        copies: PathBuf,
        /// The second the next write is stamped with: a file system's clock may not tell two quick writes apart.
        clock: Cell<u64>,
    }

    fn home() -> Home {
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path().join("home");
        fs::create_dir_all(home.join("userdata")).unwrap();
        let copies = dir.path().join("copies");
        Home {
            dir,
            home,
            copies,
            clock: Cell::new(1),
        }
    }

    fn chats_in(database: &Path) -> String {
        let db = Connection::open_with_flags(database, OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
        db.query_row("SELECT name FROM chats LIMIT 1", [], |row| row.get(0))
            .unwrap()
    }

    fn stamp(path: &Path, second: u64) {
        let file = fs::OpenOptions::new().write(true).open(path).unwrap();
        file.set_modified(UNIX_EPOCH + Duration::from_secs(second))
            .unwrap();
    }

    impl Home {
        /// A database of `rows` chats named `name`, in place of whatever was there.
        fn database_of(&self, name: &str, rows: u32) {
            let path = database(&self.home);
            let _ = fs::remove_file(&path);
            let mut db = Connection::open(&path).unwrap();
            db.execute_batch("CREATE TABLE chats(name TEXT)").unwrap();
            let all = db.transaction().unwrap();
            for _ in 0..rows {
                all.execute("INSERT INTO chats VALUES (?1)", [name])
                    .unwrap();
            }
            all.commit().unwrap();
            drop(db);
            stamp(&path, self.clock.replace(self.clock.get() + 1));
        }

        fn write(&self, name: &str) {
            self.database_of(name, 1);
        }

        fn started(&self) -> Option<Missed> {
            keep(&self.copies, take(&self.home, &self.copies).unwrap())
        }

        fn kept(&self) -> [Option<String>; 3] {
            SLOTS.map(|slot| {
                let path = self.copies.join(slot).join(FILES[0]);
                path.is_file().then(|| chats_in(&path))
            })
        }

        fn aside(&self) -> PathBuf {
            self.dir.path().join("set-aside")
        }

        fn set_aside(&self) -> Vec<PathBuf> {
            let mut all: Vec<PathBuf> = fs::read_dir(self.aside())
                .unwrap()
                .map(|entry| entry.unwrap().path())
                .collect();
            all.sort();
            all
        }
    }

    fn names(all: [&str; 3]) -> [Option<String>; 3] {
        all.map(|name| (!name.is_empty()).then(|| name.to_string()))
    }

    #[test]
    fn the_last_three_databases_the_engine_started_on_are_kept() {
        let at = home();
        for name in ["one", "two", "three", "four"] {
            at.write(name);
            assert_eq!(at.started(), None);
        }
        assert_eq!(at.kept(), names(["four", "three", "two"]));
        // Taken, but the engine did not start on it: the good copies stay where they are.
        at.write("never started");
        assert!(take(&at.home, &at.copies).unwrap().pending.is_some());
        assert_eq!(at.kept(), names(["four", "three", "two"]));
    }

    #[test]
    fn a_database_that_did_not_change_is_not_copied_again() {
        let at = home();
        at.write("one");
        at.started();
        assert!(take(&at.home, &at.copies).unwrap().pending.is_none());
    }

    #[test]
    fn a_log_is_copied_with_its_database_and_the_check_leaves_both_as_they_are() {
        let at = home();
        let db = Connection::open(database(&at.home)).unwrap();
        db.execute_batch(
            "PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; CREATE TABLE chats(name TEXT); INSERT INTO chats VALUES ('in the log')",
        )
        .unwrap();
        // Still open: what it wrote is in the log, as after an engine that was killed.
        assert_eq!(at.started(), None);
        assert!(at.copies.join("1").join(FILES[1]).is_file());
        assert!(take(&at.home, &at.copies).unwrap().pending.is_none());
        drop(db);
    }

    #[test]
    fn a_database_that_does_not_read_through_pushes_no_copy_out() {
        let at = home();
        at.write("good");
        at.started();
        at.database_of("a chat with a name long enough to fill some pages", 2000);
        let path = database(&at.home);
        let mut bytes = fs::read(&path).unwrap();
        // A page in the middle, overwritten: the file still begins as a database.
        bytes[2 * 4096..3 * 4096].fill(0xAA);
        fs::write(&path, bytes).unwrap();
        assert_eq!(at.started().unwrap().why, "damaged");
        assert_eq!(at.kept(), names(["good", "", ""]));
    }

    #[test]
    fn a_gone_emptied_or_overwritten_database_is_refused_while_a_copy_exists() {
        let at = home();
        assert!(take(&at.home, &at.copies).is_ok());
        fs::write(database(&at.home), "").unwrap();
        // Nothing to go back to: the engine says what it will of it.
        assert!(take(&at.home, &at.copies).is_ok());
        at.write("one");
        at.started();
        for hurt in [None, Some(&b""[..]), Some(&[0u8; 4096][..])] {
            match hurt {
                Some(bytes) => fs::write(database(&at.home), bytes).unwrap(),
                None => fs::remove_file(database(&at.home)).unwrap(),
            }
            assert!(take(&at.home, &at.copies).is_err());
            assert_eq!(at.kept(), names(["one", "", ""]));
        }
    }

    #[test]
    fn with_no_copy_yet_an_emptied_database_is_refused_once_an_engine_has_started_here() {
        let at = home();
        // A first start cut short leaves an empty file, with nothing lost.
        fs::write(database(&at.home), "").unwrap();
        assert!(take(&at.home, &at.copies).is_ok());
        // It started once, with no copy to show for it: the first run, or a disk too full.
        keep(&at.copies, Taken::default());
        assert!(take(&at.home, &at.copies).is_err());
        assert!(offered(&at.copies).is_none());
        anew(&at.home, &at.copies, &at.aside()).unwrap();
        assert!(take(&at.home, &at.copies).is_ok());
        // Begun anew, nothing has started on it yet.
        fs::write(database(&at.home), "").unwrap();
        assert!(take(&at.home, &at.copies).is_ok());
    }

    #[test]
    fn older_copies_make_room_only_when_that_is_enough_and_the_newest_stays() {
        let at = home();
        for name in ["one", "two", "three"] {
            at.write(name);
            at.started();
        }
        let each = size(&at.copies.join("1"));
        let missed = make_room(&at.copies, 10, 10 + 2 * each + 1).unwrap_err();
        assert_eq!(missed.why, "room");
        assert_eq!(at.kept(), names(["three", "two", "one"]));
        make_room(&at.copies, 10, 10 + each).unwrap();
        assert_eq!(at.kept(), names(["three", "two", ""]));
        assert!(make_room(&at.copies, 10, 10 + 2 * each).is_err());
        make_room(&at.copies, 10, 10 + each).unwrap();
        assert_eq!(at.kept(), names(["three", "", ""]));
        assert!(make_room(&at.copies, 10, 11).is_err());
        assert_eq!(at.kept(), names(["three", "", ""]));
    }

    #[test]
    fn the_copy_takes_the_databases_place_and_an_older_one_when_it_is_refused() {
        let at = home();
        for name in ["one", "two", "three"] {
            at.write(name);
            at.started();
        }
        fs::write(database(&at.home), "hurt").unwrap();
        assert_eq!(offered(&at.copies).unwrap().at_ms, 3000);

        restore(&at.home, &at.copies, &at.aside()).unwrap();
        assert_eq!(chats_in(&database(&at.home)), "three");
        assert_eq!(at.kept(), names(["three", "two", "one"]));
        assert_eq!(fs::read(at.set_aside()[0].join(FILES[0])).unwrap(), b"hurt");

        // The engine refused that one too.
        tried(&at.copies);
        assert_eq!(offered(&at.copies).unwrap().at_ms, 2000);
        restore(&at.home, &at.copies, &at.aside()).unwrap();
        assert_eq!(chats_in(&database(&at.home)), "two");
        assert_eq!(at.kept(), names(["two", "one", ""]));
        let aside = at.set_aside();
        assert_eq!(aside.len(), 2);
        assert_eq!(chats_in(&aside[1].join("copy-1").join(FILES[0])), "three");
        // A start that works ends it.
        assert_eq!(at.started(), None);
        assert_eq!(offered(&at.copies).unwrap().at_ms, 2000);
    }

    #[test]
    fn beginning_anew_moves_the_database_and_its_copies_aside_and_deletes_neither() {
        let at = home();
        at.write("one");
        at.started();
        fs::write(database(&at.home), "hurt").unwrap();
        anew(&at.home, &at.copies, &at.aside()).unwrap();
        assert!(!database(&at.home).exists());
        assert!(offered(&at.copies).is_none());
        assert!(take(&at.home, &at.copies).is_ok());
        let folder = &at.set_aside()[0];
        assert_eq!(fs::read(folder.join(FILES[0])).unwrap(), b"hurt");
        assert_eq!(chats_in(&folder.join("copy-1").join(FILES[0])), "one");
    }

    #[test]
    fn a_missing_copy_is_news_once_until_one_is_made() {
        let at = home();
        assert!(untold(&at.copies));
        told(&at.copies);
        assert!(!untold(&at.copies));
        at.write("one");
        at.started();
        assert!(untold(&at.copies));
    }
}
