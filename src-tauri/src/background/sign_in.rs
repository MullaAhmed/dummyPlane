//! dummyPlane started when the person signs in to Windows: one value under their own `Run` key, named after this build
//! (the test app has its own beside the released one's), which starts it with no window (`super::FLAG`). Written and
//! removed by the person's press alone, and only this copy's: another copy that is still there keeps its own.
//!
//! Windows has a switch of its own for each (Task Manager, Startup apps), under `StartupApproved`: read, so that Settings
//! says it, never written.

use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::links::exe_of_command;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum SignIn {
    Off,
    On,
    /// On here, turned off in Windows' own list.
    OffInWindows,
    /// Another copy of the same name starts then.
    OtherCopy,
    /// Not on this system.
    Unavailable,
}

/// The start-up entries of this Windows user.
pub trait Entries {
    /// The command under `name`, if any.
    fn read(&self, name: &str) -> Result<Option<String>, String>;
    fn write(&self, name: &str, command: &str) -> Result<(), String>;
    fn remove(&self, name: &str) -> Result<(), String>;
    /// What Windows noted of the person's own choice for `name`.
    fn approved(&self, name: &str) -> Option<Vec<u8>>;
    fn exists(&self, exe: &str) -> bool {
        Path::new(exe).exists()
    }
    const THERE: bool = true;
}

pub fn this_exe() -> PathBuf {
    std::env::current_exe().unwrap_or_default()
}

fn command(exe: &Path) -> String {
    format!("\"{}\" {}", exe.display(), super::FLAG)
}

/// Two paths of a program, as Windows compares them.
fn same_exe(a: &str, b: &str) -> bool {
    let norm = |path: &str| {
        path.replace('/', "\\")
            .trim_end_matches('\\')
            .to_lowercase()
    };
    norm(a) == norm(b)
}

/// Whose entry stands under `name`: None, this copy's (true) or another's that is still there (false). One whose program is
/// gone is nobody's.
fn owner<E: Entries>(entries: &E, name: &str, exe: &Path) -> Result<Option<bool>, String> {
    let Some(there) = entries
        .read(name)?
        .and_then(|command| exe_of_command(&command))
    else {
        return Ok(None);
    };
    if same_exe(&there, &exe.display().to_string()) {
        return Ok(Some(true));
    }
    Ok(entries.exists(&there).then_some(false))
}

pub fn state<E: Entries>(entries: &E, name: &str, exe: &Path) -> SignIn {
    if !E::THERE {
        return SignIn::Unavailable;
    }
    match owner(entries, name, exe) {
        Ok(None) => SignIn::Off,
        Ok(Some(false)) => SignIn::OtherCopy,
        // The first byte is odd once the person turned it off there.
        Ok(Some(true)) => match entries
            .approved(name)
            .and_then(|bytes| bytes.first().copied())
        {
            Some(first) if first % 2 == 1 => SignIn::OffInWindows,
            _ => SignIn::On,
        },
        Err(error) => {
            log::warn!("the start at sign-in could not be read: {error}");
            SignIn::Off
        }
    }
}

pub fn put<E: Entries>(entries: &E, name: &str, exe: &Path) -> Result<(), String> {
    if owner(entries, name, exe)? == Some(false) {
        return Err(format!(
            "Another copy of {name} already starts when you sign in: it is left as it is"
        ));
    }
    if exe.as_os_str().is_empty() {
        return Err("This program's own place is not known".into());
    }
    entries.write(name, &command(exe))
}

/// Removes this copy's entry; another's stays.
pub fn take_back<E: Entries>(entries: &E, name: &str, exe: &Path) -> Result<(), String> {
    match owner(entries, name, exe)? {
        Some(true) => entries.remove(name),
        _ => Ok(()),
    }
}

/// The real ones. No test makes it.
#[cfg(windows)]
pub fn registry() -> win::Registry {
    win::Registry
}

#[cfg(windows)]
pub mod win {
    use std::io::ErrorKind;

    use winreg::RegKey;
    use winreg::enums::{HKEY_CURRENT_USER, KEY_SET_VALUE};

    const RUN: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
    const APPROVED: &str =
        r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run";

    pub struct Registry;

    /// Not there is no failure.
    fn there<T>(read: std::io::Result<T>) -> Result<Option<T>, String> {
        match read {
            Ok(value) => Ok(Some(value)),
            Err(error) if error.kind() == ErrorKind::NotFound => Ok(None),
            Err(error) => Err(error.to_string()),
        }
    }

    impl super::Entries for Registry {
        fn read(&self, name: &str) -> Result<Option<String>, String> {
            match there(RegKey::predef(HKEY_CURRENT_USER).open_subkey(RUN))? {
                Some(run) => there(run.get_value(name)),
                None => Ok(None),
            }
        }
        fn write(&self, name: &str, command: &str) -> Result<(), String> {
            RegKey::predef(HKEY_CURRENT_USER)
                .create_subkey(RUN)
                .and_then(|(run, _)| run.set_value(name, &command))
                .map_err(|error| error.to_string())
        }
        fn remove(&self, name: &str) -> Result<(), String> {
            let run = RegKey::predef(HKEY_CURRENT_USER).open_subkey_with_flags(RUN, KEY_SET_VALUE);
            match there(run)? {
                Some(run) => there(run.delete_value(name)).map(|_| ()),
                None => Ok(()),
            }
        }
        fn approved(&self, name: &str) -> Option<Vec<u8>> {
            RegKey::predef(HKEY_CURRENT_USER)
                .open_subkey(APPROVED)
                .and_then(|key| key.get_raw_value(name))
                .ok()
                .map(|value| value.bytes.to_vec())
        }
    }
}

#[cfg(not(windows))]
pub struct NoRegistry;

#[cfg(not(windows))]
pub fn registry() -> NoRegistry {
    NoRegistry
}

#[cfg(not(windows))]
impl Entries for NoRegistry {
    fn read(&self, _: &str) -> Result<Option<String>, String> {
        Ok(None)
    }
    fn write(&self, _: &str, _: &str) -> Result<(), String> {
        Err("Only on Windows".into())
    }
    fn remove(&self, _: &str) -> Result<(), String> {
        Ok(())
    }
    fn approved(&self, _: &str) -> Option<Vec<u8>> {
        None
    }
    const THERE: bool = false;
}

#[cfg(test)]
mod tests {
    use std::cell::RefCell;
    use std::collections::BTreeMap;

    use super::*;

    /// A stand-in: no test touches this PC's registry.
    #[derive(Default)]
    struct Fake {
        run: RefCell<BTreeMap<String, String>>,
        approved: BTreeMap<String, Vec<u8>>,
        gone: Vec<String>,
        locked: bool,
    }

    impl Entries for Fake {
        fn read(&self, name: &str) -> Result<Option<String>, String> {
            Ok(self.run.borrow().get(name).cloned())
        }
        fn write(&self, name: &str, command: &str) -> Result<(), String> {
            if self.locked {
                return Err("denied".into());
            }
            self.run.borrow_mut().insert(name.into(), command.into());
            Ok(())
        }
        fn remove(&self, name: &str) -> Result<(), String> {
            self.run.borrow_mut().remove(name);
            Ok(())
        }
        fn approved(&self, name: &str) -> Option<Vec<u8>> {
            self.approved.get(name).cloned()
        }
        fn exists(&self, exe: &str) -> bool {
            !self.gone.iter().any(|gone| gone == exe)
        }
    }

    const NAME: &str = "dummyPlane";
    fn exe() -> &'static Path {
        Path::new(r"C:\Apps\dummyPlane\dummyplane.exe")
    }

    #[test]
    fn it_is_written_with_the_flag_read_back_and_taken_back() {
        let entries = Fake::default();
        assert_eq!(state(&entries, NAME, exe()), SignIn::Off);
        put(&entries, NAME, exe()).unwrap();
        assert_eq!(
            entries.run.borrow()[NAME],
            r#""C:\Apps\dummyPlane\dummyplane.exe" --background"#
        );
        assert_eq!(state(&entries, NAME, exe()), SignIn::On);
        take_back(&entries, NAME, exe()).unwrap();
        assert!(entries.run.borrow().is_empty());
        take_back(&entries, NAME, exe()).unwrap();
    }

    #[test]
    fn the_test_app_and_the_released_one_each_have_their_own() {
        let entries = Fake::default();
        let test = Path::new(r"D:\src\target\debug\dummyplane.exe");
        put(&entries, NAME, exe()).unwrap();
        put(&entries, "dummyPlane TEST", test).unwrap();
        take_back(&entries, "dummyPlane TEST", test).unwrap();
        assert_eq!(state(&entries, NAME, exe()), SignIn::On);
        assert_eq!(state(&entries, "dummyPlane TEST", test), SignIn::Off);
    }

    #[test]
    fn another_copy_of_the_same_name_keeps_its_own_until_it_is_gone() {
        let other = r"D:\other\dummyplane.exe";
        let mut entries = Fake::default();
        entries
            .run
            .borrow_mut()
            .insert(NAME.into(), format!("\"{other}\" --background"));
        assert_eq!(state(&entries, NAME, exe()), SignIn::OtherCopy);
        assert!(
            put(&entries, NAME, exe())
                .unwrap_err()
                .contains("Another copy")
        );
        take_back(&entries, NAME, exe()).unwrap();
        assert!(entries.run.borrow()[NAME].contains(other));
        entries.gone.push(other.into());
        assert_eq!(state(&entries, NAME, exe()), SignIn::Off);
        put(&entries, NAME, exe()).unwrap();
        assert_eq!(state(&entries, NAME, exe()), SignIn::On);
    }

    #[test]
    fn what_the_person_turned_off_in_windows_is_said() {
        let mut entries = Fake::default();
        put(&entries, NAME, exe()).unwrap();
        for (bytes, said) in [
            (vec![2, 0, 0], SignIn::On),
            (vec![3, 0, 0], SignIn::OffInWindows),
            (vec![], SignIn::On),
        ] {
            entries.approved.insert(NAME.into(), bytes);
            assert_eq!(state(&entries, NAME, exe()), said);
        }
    }

    #[test]
    fn one_program_is_told_from_another_as_windows_does() {
        assert!(same_exe(r"C:\X\App.exe", "c:/x/app.exe"));
        assert!(!same_exe(r"C:\X\App.exe", r"C:\Y\App.exe"));
    }

    #[test]
    fn a_refused_write_is_told_and_an_unknown_program_never_written() {
        let locked = Fake {
            locked: true,
            ..Fake::default()
        };
        assert_eq!(put(&locked, NAME, exe()).unwrap_err(), "denied");
        let entries = Fake::default();
        assert!(put(&entries, NAME, Path::new("")).is_err());
        assert!(entries.run.borrow().is_empty());
    }
}
