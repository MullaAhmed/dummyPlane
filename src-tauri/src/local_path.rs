//! Paths of this PC, told before they are touched: to look at one on another machine (`\\host\share`) already sends that
//! machine the person's Windows login, and a link in a repository may lead there.

use std::ffi::OsString;
use std::path::{Component, Path, PathBuf, Prefix};

/// Links followed on the way to one place.
const LINKS_MOST: usize = 40;

/// A whole path on a drive of this PC, told by its text alone. No step up, no hidden stream (`file:stream`), no device.
pub fn plain(text: &str) -> Option<&Path> {
    let path = Path::new(text);
    let mut parts = path.components();
    if cfg!(windows) && !parts.next().is_some_and(is_drive) {
        return None;
    }
    if parts.next() != Some(Component::RootDir) {
        return None;
    }
    parts
        .all(|part| match part {
            Component::Normal(name) => !cfg!(windows) || !name.to_string_lossy().contains(':'),
            _ => false,
        })
        .then_some(path)
}

fn is_drive(part: Component) -> bool {
    matches!(part, Component::Prefix(p) if matches!(p.kind(), Prefix::Disk(_)))
}

/// Whether a text, as a config or a link writes it, names a place on another machine (or a device).
pub fn is_network(text: &str) -> bool {
    let text = text.trim().replace('"', "").replace('\\', "/");
    text.trim_start().starts_with("//")
}

/// The real place of `path`, which is there. Each link on the way is read and judged before it is followed: one that
/// leads to another machine is not.
pub fn real(path: &Path) -> Option<PathBuf> {
    look(path)?
}

/// As `real`, for what may not be there: `Some(None)` when nothing is, None when it may not be looked at.
pub fn look(path: &Path) -> Option<Option<PathBuf>> {
    let mut at = PathBuf::new();
    let mut left: Vec<OsString> = Vec::new();
    go(&mut at, &mut left, path)?;
    let mut links = 0;
    while let Some(name) = left.pop() {
        if name == ".." {
            at.pop();
            continue;
        }
        let next = at.join(&name);
        let meta = match next.symlink_metadata() {
            Ok(meta) => meta,
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Some(None),
            Err(_) => return None,
        };
        if !meta.is_symlink() {
            at = next;
            continue;
        }
        links += 1;
        if links > LINKS_MOST {
            return None;
        }
        let target = std::fs::read_link(&next).ok()?;
        go(&mut at, &mut left, dunce::simplified(&target))?;
    }
    // No link is left on it: this only gives each name as it is written on the disk.
    dunce::canonicalize(at).ok().map(Some)
}

/// From `at`, `path` is next: its names go on `left`, the first one last. None when it leads off this PC's drives.
fn go(at: &mut PathBuf, left: &mut Vec<OsString>, path: &Path) -> Option<()> {
    let mut names = Vec::new();
    for part in path.components() {
        match part {
            Component::Prefix(_) if is_drive(part) => *at = PathBuf::from(part.as_os_str()),
            Component::Prefix(_) => return None,
            // `\folder` is on the drive it stands on.
            Component::RootDir => {
                let drive = at.components().next().filter(|part| is_drive(*part));
                *at = drive.map_or_else(PathBuf::new, |part| PathBuf::from(part.as_os_str()));
                at.push(Component::RootDir);
            }
            Component::CurDir => {}
            Component::ParentDir => names.push(OsString::from("..")),
            Component::Normal(name) => names.push(name.to_os_string()),
        }
    }
    left.extend(names.into_iter().rev());
    at.has_root().then_some(())
}

/// The real place `path` has or would have, when it is not there: its nearest folder's, and the names left. None when it
/// may not be looked at.
pub fn place(path: &Path) -> Option<PathBuf> {
    for at in path.ancestors() {
        if let Some(real) = look(at)? {
            let left = path.strip_prefix(at).ok()?;
            return Some(real.join(left));
        }
    }
    None
}

/// Whether `path` is a file, its link followed only on this PC.
pub fn is_file(path: &Path) -> bool {
    path.symlink_metadata().is_ok_and(|meta| {
        meta.is_file() || (meta.is_symlink() && real(path).is_some_and(|real| real.is_file()))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(windows)]
    #[test]
    fn another_machine_s_path_is_refused_by_its_text() {
        for path in [
            r"\\host\share\app",
            "//host/share/app",
            r"\\?\UNC\host\share",
            r"\\?\C:\app",
            r"\\.\C:\app",
            r"C:app",
            r"\app",
            r"C:\app\file:stream",
            r"C:\app\..\other",
        ] {
            assert!(plain(path).is_none(), "{path}");
            let (mut at, mut left) = (PathBuf::from("C:\\"), Vec::new());
            let off = path.starts_with(r"\\") || path.starts_with("//");
            assert_eq!(
                go(&mut at, &mut left, Path::new(path)).is_none(),
                off || path == "C:app",
                "{path}"
            );
        }
        assert!(plain(r"C:\app\src").is_some() && plain("C:/app/src").is_some());
    }

    #[test]
    fn a_text_names_another_machine_however_it_is_written() {
        for text in [
            "//host/x",
            r"\\host\x",
            r#""\\\\host\\x""#,
            r#""/"/host/x"#,
            " //h",
            r"/\h\x",
        ] {
            assert!(is_network(text), "{text}");
        }
        for text in ["C:/x", "../x", "/x", "https://host/x", ""] {
            assert!(!is_network(text), "{text}");
        }
    }

    /// A junction on Windows, which needs no right of its own.
    fn link(at: &Path, to: &Path) {
        #[cfg(windows)]
        let done = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .args([at, to])
            .output()
            .unwrap()
            .status
            .success();
        #[cfg(unix)]
        let done = std::os::unix::fs::symlink(to, at).is_ok();
        assert!(done);
    }

    #[test]
    fn links_are_followed_one_by_one() {
        let dir = tempfile::tempdir().unwrap();
        let base = dunce::canonicalize(dir.path()).unwrap();
        std::fs::create_dir_all(base.join("far/deep")).unwrap();
        std::fs::write(base.join("far/deep/a.txt"), "x").unwrap();
        link(&base.join("one"), &base.join("far"));
        link(&base.join("two"), &base.join("one"));
        let there = Some(base.join("far").join("deep").join("a.txt"));
        assert_eq!(real(&base.join("two/deep/a.txt")), there);
        assert!(is_file(&base.join("two/deep/a.txt")) && !is_file(&base.join("two")));
        assert_eq!(real(&base.join("two/gone")), None);
        assert_eq!(look(&base.join("two/gone/a.txt")), Some(None));
        assert_eq!(look(Path::new("//dp-none.invalid/x")), None);
        assert_eq!(real(Path::new("two")), None);
        // One that leads to itself.
        link(&base.join("round"), &base.join("round"));
        assert_eq!(real(&base.join("round/x")), None);
    }
}
