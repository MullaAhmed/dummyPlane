//! An image an agent shows in an output (`Image(path, alt)`, `src/openui`): the
//! page reads it here, as bytes, and draws it from a `blob:` URL. The page never
//! gets a way to read any other file: no asset protocol, no wider CSP, and this
//! command answers for image files only. It asks, in this order:
//!
//! 1. an absolute path on a local drive (no relative path, no `\\server\share`,
//!    no `\\?\` or `\\.\` path, which would name a device or a network share);
//! 2. an image extension (png, jpg, jpeg, webp, gif), on the path as given and on
//!    the file it resolves to, so a link `shot.png` to a text file is refused;
//! 3. a regular file, checked before it is opened (opening a pipe blocks) and
//!    again on the opened file. That keeps out a folder, and on Unix a device or
//!    a pipe; on Windows `is_file` says only "not a folder, not a link", and a
//!    device or a pipe is reached there only through a `\\.\` path or a reserved
//!    name, which the checks of 1 refuse;
//! 4. at most `MAX_BYTES`;
//! 5. an image's own first bytes: the type is read from them, never from the
//!    extension, so a `.png` that holds text is refused.
//!
//! Nothing else leaves: the bytes, the image's type and the file's modification
//! time (the page's cache key).

use std::fs::{self, File};
use std::io::{self, Read};
use std::path::{Component, Path, Prefix};
use std::time::UNIX_EPOCH;

use tauri::ipc::Response;

use crate::error::{AppError, AppResult};

/// The most an image may weigh: a screenshot is a few hundred kB, and the page
/// holds the bytes in memory for as long as the output shows it.
const MAX_BYTES: u64 = 20 * 1024 * 1024;

/// What the page may show: no SVG (it can carry scripts), no BMP, no TIFF.
const EXTENSIONS: [&str; 5] = ["png", "jpg", "jpeg", "webp", "gif"];

/// The size of the header `Loaded::frame` puts before the image's bytes: the type, then the time.
const HEADER_LEN: usize = 1 + 8;

/// An image's type, as its first bytes say. The number is the one the page
/// reads in the frame's first byte (`src/ipc/outputImage.ts` keeps the same table).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Kind {
    Png = 0,
    Jpeg = 1,
    Webp = 2,
    Gif = 3,
}

/// The type of an image from its first bytes; None for anything else.
fn sniff(head: &[u8]) -> Option<Kind> {
    if head.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) {
        Some(Kind::Png)
    } else if head.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some(Kind::Jpeg)
    } else if head.starts_with(b"GIF87a") || head.starts_with(b"GIF89a") {
        Some(Kind::Gif)
    } else if head.len() >= 12 && &head[..4] == b"RIFF" && &head[8..12] == b"WEBP" {
        Some(Kind::Webp)
    } else {
        None
    }
}

/// An image read from disk, ready to be sent.
#[derive(Debug)]
pub(crate) struct Loaded {
    pub(crate) kind: Kind,
    /// The file's modification time, in milliseconds since 1970: the page keeps an image it already holds when this has not changed.
    modified: u64,
    pub(crate) bytes: Vec<u8>,
}

impl Loaded {
    /// What the command answers, as raw bytes (a JSON array of a screenshot's bytes would weigh megabytes): the
    /// type (one byte), the modification time (eight, big-endian), then the image itself.
    pub(crate) fn frame(&self) -> Vec<u8> {
        let mut frame = Vec::with_capacity(HEADER_LEN + self.bytes.len());
        frame.push(self.kind as u8);
        frame.extend_from_slice(&self.modified.to_be_bytes());
        frame.extend_from_slice(&self.bytes);
        frame
    }
}

fn refused(message: &str) -> AppError {
    AppError::InvalidInput(message.into())
}

const NOT_AN_IMAGE: &str = "Only PNG, JPEG, WebP and GIF images can be shown";

/// A path the page may name: absolute, on a local drive. Whatever begins with two separators is a
/// network share or a device on Windows (`\\server\share`, `\\?\C:\`, `\\.\COM1`), and is refused whatever the
/// platform says about it.
fn is_plain_absolute(path: &Path) -> bool {
    let text = path.to_string_lossy();
    if text.starts_with("\\\\") || text.starts_with("//") || !path.is_absolute() {
        return false;
    }
    match path.components().next() {
        Some(Component::Prefix(prefix)) => matches!(prefix.kind(), Prefix::Disk(_)),
        Some(Component::RootDir) => true,
        _ => false,
    }
}

/// A path as the system resolved it: on Windows `\\?\C:\…`, never `\\?\UNC\…` (a mapped network drive) nor a device.
fn is_local(canonical: &Path) -> bool {
    match canonical.components().next() {
        Some(Component::Prefix(prefix)) => matches!(prefix.kind(), Prefix::VerbatimDisk(_)),
        Some(Component::RootDir) => true,
        _ => false,
    }
}

fn has_image_extension(path: &Path) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| {
            EXTENSIONS
                .iter()
                .any(|known| known.eq_ignore_ascii_case(extension))
        })
}

fn too_large(cap: u64) -> AppError {
    AppError::TooLarge(format!("The image is over {} MB", cap / (1024 * 1024)))
}

/// A file that is not there reads as not found, whatever the system says (a missing folder, a file where a folder
/// should be); any other failure (a file in use, a right refused) as an error of reading.
fn unreadable(error: io::Error, path: &Path) -> AppError {
    match error.kind() {
        io::ErrorKind::NotFound | io::ErrorKind::NotADirectory => {
            AppError::NotFound(format!("Image not found: {}", path.display()))
        }
        _ => AppError::Io(error),
    }
}

/// The image at `path`, if it passes every check above. `cap` is the most it may weigh.
pub(crate) fn read(path: &Path, cap: u64) -> AppResult<Loaded> {
    if !is_plain_absolute(path) {
        return Err(refused(
            "The image's path must be absolute, on a local drive",
        ));
    }
    // Before the disk is touched, so a file that does not exist and one that does answer the same.
    if !has_image_extension(path) {
        return Err(refused(NOT_AN_IMAGE));
    }
    let canonical = fs::canonicalize(path).map_err(|error| unreadable(error, path))?;
    if !is_local(&canonical) {
        return Err(refused(
            "The image's path must be absolute, on a local drive",
        ));
    }
    if !has_image_extension(&canonical) {
        return Err(refused(NOT_AN_IMAGE));
    }
    // Before opening it: opening a named pipe waits for the other end.
    let meta = fs::metadata(&canonical).map_err(|error| unreadable(error, path))?;
    if !meta.is_file() {
        return Err(refused("Not a regular file"));
    }
    if meta.len() > cap {
        return Err(too_large(cap));
    }
    let file = File::open(&canonical).map_err(|error| unreadable(error, path))?;
    // What was opened, not what was checked: the file may have been replaced in between.
    let meta = file.metadata().map_err(AppError::Io)?;
    if !meta.is_file() {
        return Err(refused("Not a regular file"));
    }
    let mut bytes = Vec::with_capacity(usize::try_from(meta.len().min(cap)).unwrap_or(0));
    // One byte more than the cap: a file that grew since its size was read is caught here.
    file.take(cap + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > cap {
        return Err(too_large(cap));
    }
    let Some(kind) = sniff(&bytes) else {
        return Err(refused(NOT_AN_IMAGE));
    };
    let modified = meta
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |since| u64::try_from(since.as_millis()).unwrap_or(0));
    Ok(Loaded {
        kind,
        modified,
        bytes,
    })
}

/// Reads an image an output shows. Answers the raw bytes of `Loaded::frame`; refuses with `invalidInput`
/// (not an image, not a regular file, a path that is not absolute and local), `notFound` or `tooLarge`.
#[tauri::command]
pub async fn read_output_image(path: String) -> AppResult<Response> {
    // Off the async runtime's threads: reading a large screenshot blocks.
    let loaded = tauri::async_runtime::spawn_blocking(move || read(Path::new(&path), MAX_BYTES))
        .await
        .map_err(|error| AppError::Io(io::Error::other(error.to_string())))??;
    Ok(Response::new(loaded.frame()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    /// The smallest bytes `sniff` takes for each type: a real image's first bytes, then filler.
    fn png() -> Vec<u8> {
        let mut bytes = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];
        bytes.extend_from_slice(b"rest of the image");
        bytes
    }

    fn write(dir: &Path, name: &str, bytes: &[u8]) -> PathBuf {
        let path = dir.join(name);
        fs::write(&path, bytes).unwrap();
        path
    }

    fn kind_of(result: AppResult<Loaded>) -> &'static str {
        result.expect_err("the image is refused").kind()
    }

    #[test]
    fn reads_a_png_with_its_type_and_its_time() {
        let dir = tempfile::tempdir().unwrap();
        let path = write(dir.path(), "shot.png", &png());
        let loaded = read(&path, MAX_BYTES).unwrap();
        assert_eq!(loaded.kind, Kind::Png);
        assert_eq!(loaded.bytes, png());
        assert!(
            loaded.modified > 1_600_000_000_000,
            "a time in milliseconds, since 1970"
        );
    }

    #[test]
    fn frames_the_type_the_time_then_the_bytes() {
        let loaded = Loaded {
            kind: Kind::Webp,
            modified: 0x0102_0304_0506_0708,
            bytes: vec![9, 9],
        };
        let frame = loaded.frame();
        assert_eq!(frame.len(), HEADER_LEN + 2);
        assert_eq!(frame[0], 2);
        assert_eq!(&frame[1..9], &[1, 2, 3, 4, 5, 6, 7, 8]);
        assert_eq!(&frame[9..], &[9, 9]);
    }

    #[test]
    fn reads_the_type_from_the_bytes_not_the_extension() {
        let dir = tempfile::tempdir().unwrap();
        let mut jpeg = vec![0xFF, 0xD8, 0xFF, 0xE0];
        jpeg.extend_from_slice(b"jfif");
        let mut gif = b"GIF89a".to_vec();
        gif.extend_from_slice(&[1, 0, 1, 0]);
        let mut webp = b"RIFF".to_vec();
        webp.extend_from_slice(&[4, 0, 0, 0]);
        webp.extend_from_slice(b"WEBPVP8 ");
        for (name, bytes, kind) in [
            ("a.jpg", jpeg.clone(), Kind::Jpeg),
            ("b.JPEG", jpeg, Kind::Jpeg),
            ("c.gif", gif, Kind::Gif),
            ("d.webp", webp, Kind::Webp),
            // A PNG saved as .jpg is a PNG: the page shows what the file is.
            ("e.jpg", png(), Kind::Png),
        ] {
            let path = write(dir.path(), name, &bytes);
            assert_eq!(read(&path, MAX_BYTES).unwrap().kind, kind, "{name}");
        }
    }

    #[test]
    fn refuses_a_relative_path() {
        for path in ["shot.png", "./shot.png", "shots/shot.png", "../shot.png"] {
            assert_eq!(
                kind_of(read(Path::new(path), MAX_BYTES)),
                "invalidInput",
                "{path}"
            );
        }
        // Even one that exists, from where the app runs.
        let dir = tempfile::tempdir().unwrap();
        write(dir.path(), "shot.png", &png());
        let relative = Path::new("shot.png");
        assert!(!relative.is_absolute());
        assert_eq!(kind_of(read(relative, MAX_BYTES)), "invalidInput");
    }

    #[test]
    fn refuses_any_extension_but_an_image_s() {
        let dir = tempfile::tempdir().unwrap();
        for name in [
            "notes.txt",
            "shot.svg",
            "shot.bmp",
            "shot.png.txt",
            "shot",
            ".png",
        ] {
            // The file holds a real PNG: it is the name that is refused.
            let path = write(dir.path(), name, &png());
            assert_eq!(kind_of(read(&path, MAX_BYTES)), "invalidInput", "{name}");
        }
    }

    #[test]
    fn answers_the_same_for_a_file_that_is_there_and_one_that_is_not() {
        let dir = tempfile::tempdir().unwrap();
        let there = write(dir.path(), "secret.txt", b"password");
        let missing = dir.path().join("nothing.txt");
        let message = |path: &Path| read(path, MAX_BYTES).unwrap_err().to_string();
        assert_eq!(message(&there), message(&missing));
    }

    #[test]
    fn refuses_bytes_that_are_not_an_image_s() {
        let dir = tempfile::tempdir().unwrap();
        for (name, bytes) in [
            ("text.png", b"just some text, named like an image".to_vec()),
            ("empty.png", Vec::new()),
            ("short.png", vec![0x89, b'P', b'N']),
            ("riff.webp", b"RIFF\0\0\0\0WAVEfmt ".to_vec()),
            ("script.gif", b"<svg onload=alert(1)>".to_vec()),
        ] {
            let path = write(dir.path(), name, &bytes);
            assert_eq!(kind_of(read(&path, MAX_BYTES)), "invalidInput", "{name}");
        }
    }

    #[test]
    fn refuses_an_image_past_the_cap_and_takes_one_at_it() {
        let dir = tempfile::tempdir().unwrap();
        let mut at_cap = png();
        at_cap.resize(100, 0);
        let path = write(dir.path(), "exact.png", &at_cap);
        assert!(read(&path, 100).is_ok(), "exactly the cap is shown");
        let mut over = png();
        over.resize(101, 0);
        let path = write(dir.path(), "over.png", &over);
        let error = read(&path, 100).unwrap_err();
        assert_eq!(error.kind(), "tooLarge");
    }

    #[test]
    fn refuses_a_folder_named_like_an_image() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().join("shots.png");
        fs::create_dir(&folder).unwrap();
        assert_eq!(kind_of(read(&folder, MAX_BYTES)), "invalidInput");
    }

    #[test]
    fn refuses_a_file_that_is_not_there() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(
            kind_of(read(&dir.path().join("missing.png"), MAX_BYTES)),
            "notFound"
        );
        // A folder that is not there either.
        assert_eq!(
            kind_of(read(
                &dir.path().join("gone").join("missing.png"),
                MAX_BYTES
            )),
            "notFound"
        );
    }

    #[test]
    fn follows_dots_to_the_file_they_name() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("a")).unwrap();
        write(dir.path(), "shot.png", &png());
        let path = dir.path().join("a").join("..").join("shot.png");
        assert!(read(&path, MAX_BYTES).is_ok());
        // …and a text file, reached the same way, stays refused.
        write(dir.path(), "secret.txt", b"password");
        let path = dir.path().join("a").join("..").join("secret.txt");
        assert_eq!(kind_of(read(&path, MAX_BYTES)), "invalidInput");
    }

    /// A link to a file is judged by the file it leads to. Creating one needs a right Windows does not always grant: then there is nothing to test.
    #[test]
    fn judges_a_link_by_the_file_it_leads_to() {
        let dir = tempfile::tempdir().unwrap();
        let text = write(dir.path(), "secret.txt", b"password");
        let image = write(dir.path(), "real.png", &png());
        let link = |target: &Path, name: &str| -> Option<PathBuf> {
            let path = dir.path().join(name);
            #[cfg(windows)]
            let made = std::os::windows::fs::symlink_file(target, &path);
            #[cfg(unix)]
            let made = std::os::unix::fs::symlink(target, &path);
            made.ok().map(|()| path)
        };
        let Some(lies) = link(&text, "lies.png") else {
            eprintln!(
                "no right to make a link here: judges_a_link_by_the_file_it_leads_to did not run"
            );
            return;
        };
        assert_eq!(kind_of(read(&lies, MAX_BYTES)), "invalidInput");
        let truth = link(&image, "truth.png").unwrap();
        assert!(read(&truth, MAX_BYTES).is_ok());
    }

    #[test]
    fn sniffs_each_type_and_nothing_else() {
        assert_eq!(sniff(&png()), Some(Kind::Png));
        assert_eq!(sniff(&[0xFF, 0xD8, 0xFF]), Some(Kind::Jpeg));
        assert_eq!(sniff(b"GIF87a.."), Some(Kind::Gif));
        assert_eq!(sniff(b"RIFF\x01\0\0\0WEBP"), Some(Kind::Webp));
        assert_eq!(sniff(b"GIF90a"), None);
        assert_eq!(sniff(b"RIFF\x01\0\0\0AVI "), None);
        assert_eq!(sniff(b"RIFF"), None);
        assert_eq!(sniff(b"BM......"), None);
        assert_eq!(sniff(b""), None);
    }

    /// `\\server\share`, `//server/share`, `\\?\C:\` and `\\.\` name a network share or a device, not a file of a local
    /// drive: refused before the disk is asked.
    #[cfg(windows)]
    #[test]
    fn refuses_a_network_share_and_a_device_path() {
        let dir = tempfile::tempdir().unwrap();
        let real = write(dir.path(), "shot.png", &png());
        let real = real.to_string_lossy().into_owned();
        // A real file of a local drive, said in the verbatim and device forms.
        let verbatim = format!(r"\\?\{real}");
        let device = format!(r"\\.\{real}");
        let slashes = format!("//?/{}", real.replace('\\', "/"));
        for path in [
            r"\\server\share\shot.png",
            "//server/share/shot.png",
            r"\\localhost\C$\shot.png",
            r"\\?\C:\shot.png",
            r"\\?\UNC\server\share\shot.png",
            r"\\.\C:\shot.png",
            r"\\.\COM1.png",
            // Two different separators: not the two the text check looks for, so the prefix itself refuses them.
            r"/\server\share\shot.png",
            r"\/server/share/shot.png",
            verbatim.as_str(),
            device.as_str(),
            slashes.as_str(),
            // Not absolute: a drive's own folder, a root without a drive.
            r"C:shot.png",
            r"\shot.png",
        ] {
            assert_eq!(
                kind_of(read(Path::new(path), MAX_BYTES)),
                "invalidInput",
                "{path}"
            );
        }
    }

    /// Devices and pipes are reached on Windows only by a `\\.\` path or a reserved name: whichever way the system
    /// resolves them, no image comes of it. (`is_file` is no proof there: it only says "not a folder, not a link".)
    #[cfg(windows)]
    #[test]
    fn gives_no_image_for_a_device_or_a_pipe() {
        let dir = tempfile::tempdir().unwrap();
        for name in ["con.png", "nul.png", "aux.png", "COM1.png", "lpt1.gif"] {
            let path = dir.path().join(name);
            assert!(read(&path, MAX_BYTES).is_err(), "{name}");
        }
        for path in [
            r"\\.\pipe\dummyplane.png",
            r"\\.\CON",
            r"\\?\GLOBALROOT\Device\Null.png",
        ] {
            assert!(read(Path::new(path), MAX_BYTES).is_err(), "{path}");
        }
    }

    /// The text check looks for two like separators; a path is also a local drive's by its prefix.
    #[cfg(windows)]
    #[test]
    fn a_path_names_a_local_drive_by_its_prefix_not_by_its_text_alone() {
        assert!(is_plain_absolute(Path::new(r"C:\shots\a.png")));
        assert!(is_plain_absolute(Path::new("C:/shots/a.png")));
        for path in [
            r"/\server\share\a.png",
            r"\/server/share/a.png",
            r"C:a.png",
            r"\a.png",
        ] {
            assert!(!is_plain_absolute(Path::new(path)), "{path}");
        }
    }

    #[cfg(windows)]
    #[test]
    fn takes_a_windows_path_with_slashes_or_backslashes() {
        let dir = tempfile::tempdir().unwrap();
        let path = write(dir.path(), "shot.png", &png())
            .to_string_lossy()
            .into_owned();
        assert!(read(Path::new(&path), MAX_BYTES).is_ok());
        assert!(read(Path::new(&path.replace('\\', "/")), MAX_BYTES).is_ok());
    }

    #[cfg(windows)]
    #[test]
    fn a_resolved_path_is_local_only_when_it_names_a_drive() {
        assert!(is_local(Path::new(r"\\?\C:\a\shot.png")));
        assert!(!is_local(Path::new(r"\\?\UNC\server\share\shot.png")));
        assert!(!is_local(Path::new(r"\\.\COM1")));
        assert!(!is_local(Path::new(r"\\server\share\shot.png")));
    }
}
