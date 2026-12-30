//! The picture behind the Glass theme: the page cannot read a file the user picks (CSP `img-src 'self' data: blob:`,
//! no file-system plugin, no asset protocol), so the picture is copied here, into the app's own data folder, and read
//! back as bytes, which the page draws from a `blob:` URL. The page never gets a way to read any other file. The
//! three commands answer, in this order of checks:
//!
//! 1. `import_background` takes an absolute path on a local drive and applies every check of
//!    `output_image::read` (an image extension, a regular file, at most `MAX_BYTES`, an image's own first bytes),
//!    then refuses a GIF by the sniffed type, whatever the extension says: only PNG, JPEG and WebP may be a
//!    background. The copy's name is built here from the time (`bg-<unix millis>.<png|jpg|webp>`, the extension
//!    from the sniffed type), never from the user's file name, and only one custom background is kept: once the
//!    new file is written, every other `bg-*` file of the folder is deleted. It answers the bare file name.
//! 2. `read_background` takes that bare name, refuses anything but a name of the form above (no separator, no
//!    `..`), and answers the same frame as `read_output_image` (`Loaded::frame`), so the page decodes it with
//!    `decodeOutputImage`.
//! 3. `remove_background` takes the same kind of name and deletes the file; a file that is not there is fine.
//!
//! The logic lives in functions that take the folder as a path, so the tests need no app handle.

use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use tauri::ipc::Response;
use tauri::{AppHandle, Manager};

use super::output_image::{Kind, read};
use crate::error::{AppError, AppResult};

/// The most a background picture may weigh: a wallpaper is larger than a screenshot, and the page keeps the bytes
/// in memory for as long as the theme is on.
const MAX_BYTES: u64 = 25 * 1024 * 1024;

/// The folder of the app's data folder that holds the picture.
const FOLDER: &str = "backgrounds";

/// What every file this module writes begins with: the cleanup after an import deletes only files that carry it.
const PREFIX: &str = "bg-";

/// How many names an import tries for one millisecond before it gives up (it needs two imports in the same
/// millisecond to try a second one at all).
const MAX_ATTEMPTS: u32 = 1000;

const NOT_A_BACKGROUND: &str = "Only PNG, JPEG and WebP pictures can be a background";

fn refused(message: &str) -> AppError {
    AppError::InvalidInput(message.into())
}

/// The extension of the copy for a type; None for a type that cannot be a background (a GIF).
fn extension_of(kind: Kind) -> Option<&'static str> {
    match kind {
        Kind::Png => Some("png"),
        Kind::Jpeg => Some("jpg"),
        Kind::Webp => Some("webp"),
        Kind::Gif => None,
    }
}

/// Whether `name` is one this module may have written: `bg-<digits>.<ext>` or `bg-<digits>-<digits>.<ext>`, the
/// extension png, jpg or webp in lower case. Nothing else passes, so a name cannot hold a separator or `..`, and
/// the page can name no file of the folder that this module did not name first.
pub(crate) fn is_background_name(name: &str) -> bool {
    let Some(stem) = ["png", "jpg", "webp"]
        .iter()
        .find_map(|extension| name.strip_suffix(&format!(".{extension}")))
    else {
        return false;
    };
    let Some(numbers) = stem.strip_prefix(PREFIX) else {
        return false;
    };
    let mut parts = numbers.split('-');
    let (first, second, rest) = (parts.next(), parts.next(), parts.next());
    let digits = |part: &str| !part.is_empty() && part.bytes().all(|byte| byte.is_ascii_digit());
    first.is_some_and(digits) && second.is_none_or(digits) && rest.is_none()
}

/// The path of the background called `name` under `dir`, or `invalidInput` when `name` is not one this module writes.
fn resolve(dir: &Path, name: &str) -> AppResult<PathBuf> {
    if !is_background_name(name) {
        return Err(refused("Not the name of a background picture"));
    }
    Ok(dir.join(name))
}

/// Copies the picture at `source` into `dir` under a new name, deletes every other `bg-*` file of `dir`, and answers
/// the new name. `now_millis` is the time the name carries and `cap` the most the picture may weigh.
fn import_into(dir: &Path, source: &Path, now_millis: u64, cap: u64) -> AppResult<String> {
    // Before the disk is touched, as `read` does for any other extension.
    if source
        .extension()
        .is_some_and(|extension| extension.eq_ignore_ascii_case("gif"))
    {
        return Err(refused(NOT_A_BACKGROUND));
    }
    let loaded = read(source, cap)?;
    let Some(extension) = extension_of(loaded.kind) else {
        return Err(refused(NOT_A_BACKGROUND));
    };
    fs::create_dir_all(dir)?;
    let (name, mut file) = create_new_file(dir, now_millis, extension)?;
    if let Err(error) = file.write_all(&loaded.bytes).and_then(|()| file.sync_all()) {
        // No half-written picture is left to be read back.
        drop(file);
        let _ = fs::remove_file(dir.join(&name));
        return Err(error.into());
    }
    drop(file);
    delete_others(dir, &name);
    Ok(name)
}

/// Creates the file `bg-<now_millis>.<extension>` in `dir`, or `bg-<now_millis>-<n>.<extension>` with the first `n`
/// that is free, and answers its name and the open file. Never replaces a file that is there.
fn create_new_file(dir: &Path, now_millis: u64, extension: &str) -> AppResult<(String, fs::File)> {
    for attempt in 0..MAX_ATTEMPTS {
        let name = if attempt == 0 {
            format!("{PREFIX}{now_millis}.{extension}")
        } else {
            format!("{PREFIX}{now_millis}-{attempt}.{extension}")
        };
        match OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(dir.join(&name))
        {
            Ok(file) => return Ok((name, file)),
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {}
            Err(error) => return Err(error.into()),
        }
    }
    Err(AppError::Io(io::Error::other(
        "No free name for the background picture",
    )))
}

/// Deletes every file of `dir` that carries the prefix but is not `keep`. An old picture that cannot be deleted
/// (a file in use) is only logged: the new one is already written.
fn delete_others(dir: &Path, keep: &str) {
    let entries = match fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(error) => {
            log::warn!("Could not list the backgrounds folder: {error}");
            return;
        }
    };
    for entry in entries.flatten() {
        let file_name = entry.file_name();
        let Some(file_name) = file_name.to_str() else {
            continue;
        };
        if !file_name.starts_with(PREFIX) || file_name == keep {
            continue;
        }
        if !entry.file_type().is_ok_and(|kind| kind.is_file()) {
            continue;
        }
        if let Err(error) = fs::remove_file(entry.path()) {
            log::warn!("Could not delete the old background {file_name}: {error}");
        }
    }
}

/// The background called `name` in `dir`, as the frame `read_output_image` answers. A file that is not there reads
/// as not found, without the file's path.
fn read_from(dir: &Path, name: &str) -> AppResult<Vec<u8>> {
    let path = resolve(dir, name)?;
    match read(&path, MAX_BYTES) {
        Ok(loaded) => Ok(loaded.frame()),
        Err(AppError::NotFound(_)) => Err(AppError::NotFound(
            "The background picture is not there".into(),
        )),
        Err(error) => Err(error),
    }
}

/// The background called `name` in `dir` as a browser takes it: its type and its own bytes (web access,
/// `chat_client::remote`). The names `read_background` takes, and the same checks of the file.
pub(crate) fn picture(dir: &Path, name: &str) -> AppResult<(&'static str, Vec<u8>)> {
    let loaded = read(&resolve(dir, name)?, MAX_BYTES)?;
    let mime = match loaded.kind {
        Kind::Png => "image/png",
        Kind::Jpeg => "image/jpeg",
        Kind::Webp => "image/webp",
        Kind::Gif => return Err(refused(NOT_A_BACKGROUND)),
    };
    Ok((mime, loaded.bytes))
}

/// Deletes the background called `name` from `dir`. A file that is already gone is not an error.
fn remove_from(dir: &Path, name: &str) -> AppResult<()> {
    let path = resolve(dir, name)?;
    match fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error.into()),
    }
}

/// The folder that holds the picture, under the app's data folder.
pub(crate) fn folder(app: &AppHandle) -> AppResult<PathBuf> {
    app.path()
        .app_data_dir()
        .map(|dir| dir.join(FOLDER))
        .map_err(|err| AppError::NotFound(format!("Data folder not found: {err}")))
}

fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |since| u64::try_from(since.as_millis()).unwrap_or(0))
}

/// Copies the picture the user chose into the app's data folder and answers its bare file name (never a path),
/// the one `read_background` and `remove_background` take. It keeps one background: the one before is deleted.
/// Refuses with `invalidInput` (not an absolute local path, not a PNG, JPEG or WebP), `notFound` or `tooLarge`.
#[tauri::command]
pub async fn import_background(app: AppHandle, path: String) -> AppResult<String> {
    let dir = folder(&app)?;
    // Off the async runtime's threads: a wallpaper is read and written whole.
    tauri::async_runtime::spawn_blocking(move || {
        import_into(&dir, Path::new(&path), now_millis(), MAX_BYTES)
    })
    .await
    .map_err(|error| AppError::Io(io::Error::other(error.to_string())))?
}

/// Reads a background back. Answers the raw bytes of `Loaded::frame`, the frame of `read_output_image`; refuses with
/// `invalidInput` (a name that is not one this module writes) or `notFound`.
#[tauri::command]
pub async fn read_background(app: AppHandle, name: String) -> AppResult<Response> {
    let dir = folder(&app)?;
    let frame = tauri::async_runtime::spawn_blocking(move || read_from(&dir, &name))
        .await
        .map_err(|error| AppError::Io(io::Error::other(error.to_string())))??;
    Ok(Response::new(frame))
}

/// Deletes a background. Refuses a name that is not one this module writes; a file that is not there is fine.
#[tauri::command]
pub async fn remove_background(app: AppHandle, name: String) -> AppResult<()> {
    let dir = folder(&app)?;
    tauri::async_runtime::spawn_blocking(move || remove_from(&dir, &name))
        .await
        .map_err(|error| AppError::Io(io::Error::other(error.to_string())))?
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The smallest bytes `sniff` takes for each type: a real image's first bytes, then filler.
    fn png() -> Vec<u8> {
        let mut bytes = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];
        bytes.extend_from_slice(b"rest of the image");
        bytes
    }

    fn jpeg() -> Vec<u8> {
        let mut bytes = vec![0xFF, 0xD8, 0xFF, 0xE0];
        bytes.extend_from_slice(b"jfif");
        bytes
    }

    fn webp() -> Vec<u8> {
        let mut bytes = b"RIFF".to_vec();
        bytes.extend_from_slice(&[4, 0, 0, 0]);
        bytes.extend_from_slice(b"WEBPVP8 ");
        bytes
    }

    fn gif() -> Vec<u8> {
        let mut bytes = b"GIF89a".to_vec();
        bytes.extend_from_slice(&[1, 0, 1, 0]);
        bytes
    }

    fn write(dir: &Path, name: &str, bytes: &[u8]) -> PathBuf {
        let path = dir.join(name);
        fs::write(&path, bytes).unwrap();
        path
    }

    /// The names of the files in `dir`, sorted.
    fn names(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(dir)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().into_string().unwrap())
            .collect();
        names.sort();
        names
    }

    fn kind_of<T: std::fmt::Debug>(result: AppResult<T>) -> &'static str {
        result.expect_err("the call is refused").kind()
    }

    #[test]
    fn imports_a_png_and_a_jpeg_under_a_name_built_here() {
        let source = tempfile::tempdir().unwrap();
        let store = tempfile::tempdir().unwrap();
        let dir = store.path().join("backgrounds");

        let jpeg_path = write(source.path(), "Holiday Photo.JPEG", &jpeg());
        let name = import_into(&dir, &jpeg_path, 1_765_961_234_567, MAX_BYTES).unwrap();
        assert_eq!(name, "bg-1765961234567.jpg");
        assert!(is_background_name(&name));
        assert_eq!(fs::read(dir.join(&name)).unwrap(), jpeg());

        // A second folder, so the cleanup of the first import does not hide this one.
        let other = store.path().join("other");
        let png_path = write(source.path(), "WALL.PNG", &png());
        let name = import_into(&other, &png_path, 5, MAX_BYTES).unwrap();
        assert_eq!(name, "bg-5.png");
        assert_eq!(fs::read(other.join(&name)).unwrap(), png());

        let webp_path = write(source.path(), "wall.webp", &webp());
        let name = import_into(&other, &webp_path, 6, MAX_BYTES).unwrap();
        assert_eq!(name, "bg-6.webp");
    }

    #[test]
    fn takes_the_extension_from_the_bytes_not_from_the_file_name() {
        let source = tempfile::tempdir().unwrap();
        let store = tempfile::tempdir().unwrap();
        // A PNG saved as .jpg is a PNG; a JPEG saved as .webp is a JPEG.
        let path = write(source.path(), "lies.jpg", &png());
        let name = import_into(store.path(), &path, 1, MAX_BYTES).unwrap();
        assert_eq!(name, "bg-1.png");
        let path = write(source.path(), "lies.webp", &jpeg());
        let name = import_into(store.path(), &path, 2, MAX_BYTES).unwrap();
        assert_eq!(name, "bg-2.jpg");
    }

    #[test]
    fn refuses_a_gif_by_its_bytes_and_by_its_extension() {
        let source = tempfile::tempdir().unwrap();
        let store = tempfile::tempdir().unwrap();
        let dir = store.path().join("backgrounds");
        for (name, bytes) in [
            // A GIF with an image extension is caught by its first bytes.
            ("anim.png", gif()),
            ("anim.webp", gif()),
            // A GIF named like one, and a PNG named .gif, by the extension.
            ("anim.gif", gif()),
            ("anim.GIF", gif()),
            ("still.gif", png()),
        ] {
            let path = write(source.path(), name, &bytes);
            assert_eq!(
                kind_of(import_into(&dir, &path, 1, MAX_BYTES)),
                "invalidInput",
                "{name}"
            );
        }
        // Nothing was written, not even the folder.
        assert!(!dir.exists());
    }

    #[test]
    fn refuses_bytes_that_are_not_an_image_and_a_name_that_is_not_one() {
        let source = tempfile::tempdir().unwrap();
        let store = tempfile::tempdir().unwrap();
        let text = write(
            source.path(),
            "text.png",
            b"just some text, named like an image",
        );
        assert_eq!(
            kind_of(import_into(store.path(), &text, 1, MAX_BYTES)),
            "invalidInput"
        );
        let svg = write(source.path(), "pic.svg", &png());
        assert_eq!(
            kind_of(import_into(store.path(), &svg, 1, MAX_BYTES)),
            "invalidInput"
        );
        assert_eq!(
            kind_of(import_into(
                store.path(),
                Path::new("relative.png"),
                1,
                MAX_BYTES
            )),
            "invalidInput"
        );
        assert!(names(store.path()).is_empty());
    }

    #[test]
    fn refuses_a_picture_past_the_cap_and_takes_one_at_it() {
        let source = tempfile::tempdir().unwrap();
        let store = tempfile::tempdir().unwrap();
        let mut at_cap = png();
        at_cap.resize(100, 0);
        let path = write(source.path(), "exact.png", &at_cap);
        assert!(import_into(store.path(), &path, 1, 100).is_ok());
        let mut over = png();
        over.resize(101, 0);
        let path = write(source.path(), "over.png", &over);
        assert_eq!(
            kind_of(import_into(store.path(), &path, 2, 100)),
            "tooLarge"
        );
        // The refused picture does not cost the one that was kept.
        assert_eq!(names(store.path()), ["bg-1.png"]);
    }

    #[test]
    fn a_second_import_deletes_the_first_and_leaves_other_files() {
        let source = tempfile::tempdir().unwrap();
        let store = tempfile::tempdir().unwrap();
        let dir = store.path().join("backgrounds");
        let path = write(source.path(), "a.png", &png());
        let first = import_into(&dir, &path, 1000, MAX_BYTES).unwrap();
        write(&dir, "keep.txt", b"not a background");
        fs::create_dir(dir.join("bg-folder")).unwrap();
        let path = write(source.path(), "b.jpg", &jpeg());
        let second = import_into(&dir, &path, 2000, MAX_BYTES).unwrap();
        assert!(!dir.join(&first).exists(), "the first picture is gone");
        assert!(dir.join(&second).exists());
        assert_eq!(names(&dir), ["bg-2000.jpg", "bg-folder", "keep.txt"]);
    }

    #[test]
    fn takes_a_free_name_when_two_imports_share_a_millisecond() {
        let source = tempfile::tempdir().unwrap();
        let store = tempfile::tempdir().unwrap();
        let path = write(source.path(), "a.png", &png());
        let first = import_into(store.path(), &path, 1000, MAX_BYTES).unwrap();
        let second = import_into(store.path(), &path, 1000, MAX_BYTES).unwrap();
        assert_eq!(first, "bg-1000.png");
        assert_eq!(second, "bg-1000-1.png");
        assert!(is_background_name(&second));
        assert_eq!(names(store.path()), ["bg-1000-1.png"]);
    }

    #[test]
    fn knows_the_names_it_writes_and_no_other() {
        for name in [
            "bg-1.png",
            "bg-1765961234567.jpg",
            "bg-1765961234567.webp",
            "bg-1000-1.png",
            "bg-17-200.jpg",
        ] {
            assert!(is_background_name(name), "{name}");
        }
        for name in [
            "",
            "bg-.png",
            "bg-1-.png",
            "bg--1.png",
            "bg-1-2-3.png",
            "bg-1.gif",
            "bg-1.jpeg",
            "bg-1.PNG",
            "BG-1.png",
            "bg-1",
            "bg-1.png.txt",
            "bg-1.png ",
            "bg-1.png\n",
            "foo.png",
            "bg-a.png",
            "bg-１.png",
            "../bg-1.png",
            "a/bg-1.png",
            "a\\bg-1.png",
            "bg-1/../x.png",
            "bg-1.png/",
            "/bg-1.png",
            "C:bg-1.png",
        ] {
            assert!(!is_background_name(name), "{name:?}");
        }
    }

    #[test]
    fn reads_back_what_was_imported_in_the_frame_of_an_output_image() {
        let source = tempfile::tempdir().unwrap();
        let store = tempfile::tempdir().unwrap();
        let path = write(source.path(), "a.jpeg", &jpeg());
        let name = import_into(store.path(), &path, 1, MAX_BYTES).unwrap();
        let frame = read_from(store.path(), &name).unwrap();
        assert_eq!(frame[0], 1, "the type byte of a JPEG");
        assert_eq!(&frame[9..], jpeg().as_slice());
    }

    #[test]
    fn refuses_to_read_a_name_that_is_not_a_background_s() {
        let store = tempfile::tempdir().unwrap();
        let dir = store.path().join("backgrounds");
        fs::create_dir(&dir).unwrap();
        // Files a bad name would reach: one beside the folder, one inside it.
        write(store.path(), "x.png", &png());
        write(&dir, "foo.png", &png());
        write(&dir, "bg-1.gif", &gif());
        for name in ["../x.png", "a/bg-1.png", "bg-1.gif", "foo.png", ""] {
            assert_eq!(kind_of(read_from(&dir, name)), "invalidInput", "{name}");
        }
    }

    #[test]
    fn reads_a_missing_background_as_not_found_without_its_path() {
        let store = tempfile::tempdir().unwrap();
        let error = read_from(store.path(), "bg-1.png").unwrap_err();
        assert_eq!(error.kind(), "notFound");
        assert!(
            !error
                .to_string()
                .contains(&store.path().to_string_lossy().to_string())
        );
        // A folder that is not there either.
        assert_eq!(
            kind_of(read_from(&store.path().join("gone"), "bg-1.png")),
            "notFound"
        );
    }

    #[test]
    fn removes_a_background_and_takes_a_missing_one_in_its_stride() {
        let store = tempfile::tempdir().unwrap();
        write(store.path(), "bg-1.png", &png());
        write(store.path(), "keep.png", &png());
        remove_from(store.path(), "bg-1.png").unwrap();
        assert_eq!(names(store.path()), ["keep.png"]);
        // Already gone, and a folder that is not there: both fine.
        remove_from(store.path(), "bg-1.png").unwrap();
        remove_from(&store.path().join("gone"), "bg-2.png").unwrap();
    }

    #[test]
    fn removes_no_file_a_bad_name_points_at() {
        let store = tempfile::tempdir().unwrap();
        let dir = store.path().join("backgrounds");
        fs::create_dir(&dir).unwrap();
        write(store.path(), "x.png", &png());
        write(&dir, "foo.png", &png());
        for name in ["../x.png", "foo.png", "bg-1.gif", "a/bg-1.png"] {
            assert_eq!(kind_of(remove_from(&dir, name)), "invalidInput", "{name}");
        }
        assert_eq!(names(store.path()), ["backgrounds", "x.png"]);
        assert_eq!(names(&dir), ["foo.png"]);
    }
}
