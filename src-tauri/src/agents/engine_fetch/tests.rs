use std::io::{BufRead, BufReader};
use std::net::TcpListener;
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};

use super::*;

/// A server on this PC that answers each request with `status`, says `length` bytes come, and sends `body`.
struct Server {
    url: String,
    asked: Arc<AtomicUsize>,
}

fn serve(status: &'static str, length: usize, body: Vec<u8>) -> Server {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/engine", listener.local_addr().unwrap());
    let asked = Arc::new(AtomicUsize::new(0));
    let count = asked.clone();
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else { return };
            count.fetch_add(1, Ordering::SeqCst);
            let mut reader = BufReader::new(stream.try_clone().unwrap());
            let mut line = String::new();
            while reader.read_line(&mut line).is_ok_and(|read| read > 2) {
                line.clear();
            }
            let mut answer = format!(
                "HTTP/1.1 {status}\r\nContent-Length: {length}\r\nConnection: close\r\n\r\n"
            )
            .into_bytes();
            answer.extend_from_slice(&body);
            let _ = stream.write_all(&answer);
        }
    });
    Server { url, asked }
}

/// A server that goes on from where it is asked to (`Range: bytes=N-`), says what it was asked, and may be slow or cut
/// its first answer short.
struct Ranged {
    url: String,
    asked: Arc<AtomicUsize>,
    /// The `Range` of each request: where it asked to begin, or none.
    ranges: Arc<std::sync::Mutex<Vec<Option<u64>>>>,
}

fn serve_ranged(body: Vec<u8>, first_cut_at: Option<usize>, pause: Duration) -> Ranged {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/engine", listener.local_addr().unwrap());
    let asked = Arc::new(AtomicUsize::new(0));
    let ranges = Arc::new(std::sync::Mutex::new(Vec::new()));
    let (count, seen) = (asked.clone(), ranges.clone());
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else { return };
            let first = count.fetch_add(1, Ordering::SeqCst) == 0;
            let (body, seen) = (body.clone(), seen.clone());
            std::thread::spawn(move || {
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut line = String::new();
                let mut from = None;
                while reader.read_line(&mut line).is_ok_and(|read| read > 2) {
                    if let Some(range) = line.to_ascii_lowercase().strip_prefix("range: bytes=") {
                        from = range.trim().trim_end_matches('-').parse::<u64>().ok();
                    }
                    line.clear();
                }
                seen.lock().unwrap().push(from);
                let start = from.map_or(0, |from| from as usize).min(body.len());
                let head = if from.is_some() {
                    format!(
                        "HTTP/1.1 206 Partial Content\r\nContent-Length: {}\r\nContent-Range: bytes {start}-{}/{}\r\nConnection: close\r\n\r\n",
                        body.len() - start,
                        body.len() - 1,
                        body.len()
                    )
                } else {
                    format!(
                        "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        body.len()
                    )
                };
                let _ = stream.write_all(head.as_bytes());
                let mut sent = &body[start..];
                if let Some(cut) = first_cut_at.filter(|_| first) {
                    sent = &sent[..cut.min(sent.len())];
                }
                let step = (sent.len() / 20).max(1);
                for piece in sent.chunks(step) {
                    if stream.write_all(piece).is_err() {
                        return;
                    }
                    std::thread::sleep(pause);
                }
                let _ = stream.flush();
            });
        }
    });
    Ranged { url, asked, ranges }
}

const PROGRAM: &str = if cfg!(windows) { "t3.exe" } else { "t3" };

/// An archive as the engine's are: everything in one folder.
#[cfg(not(target_os = "macos"))]
fn archive(files: &[(&str, &str)]) -> Vec<u8> {
    let mut writer = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let options = zip::write::SimpleFileOptions::default();
    for (name, text) in files {
        writer.start_file(*name, options).unwrap();
        writer.write_all(text.as_bytes()).unwrap();
    }
    writer.finish().unwrap().into_inner()
}

#[cfg(target_os = "macos")]
fn archive(files: &[(&str, &str)]) -> Vec<u8> {
    let gz = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
    let mut writer = tar::Builder::new(gz);
    for (name, text) in files {
        let mut header = tar::Header::new_gnu();
        header.set_size(text.len() as u64);
        header.set_mode(0o755);
        // Set by hand: `append_data` refuses the paths a test wants refused later.
        header.as_gnu_mut().unwrap().name[..name.len()].copy_from_slice(name.as_bytes());
        header.set_cksum();
        writer.append(&header, text.as_bytes()).unwrap();
    }
    writer.into_inner().unwrap().finish().unwrap()
}

fn engine(text: &str) -> Vec<u8> {
    archive(&[
        (&format!("t3-x/{PROGRAM}"), text),
        ("t3-x/node_modules/deep/file.js", "deep"),
    ])
}

fn sum(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

fn pinned(version: &str, bytes: &[u8], url: &str) -> Pinned {
    Pinned {
        version: version.into(),
        url: url.into(),
        size: bytes.len() as u64,
        unpacked: 1,
        sha256: sum(bytes),
    }
}

/// A depot in a folder of its own, not made yet, as on a new PC.
fn depot() -> (tempfile::TempDir, Depot) {
    let dir = tempfile::tempdir().unwrap();
    let depot = Depot::new(dir.path().join("engine"));
    (dir, depot)
}

fn names(depot: &Depot) -> Vec<String> {
    let mut names: Vec<String> = fs::read_dir(&depot.root)
        .map(|entries| {
            entries
                .flatten()
                .map(|entry| entry.file_name().to_string_lossy().into_owned())
                .collect()
        })
        .unwrap_or_default();
    names.sort();
    names
}

#[test]
fn the_engine_is_fetched_once_and_says_how_far_it_is() {
    let (_dir, depot) = depot();
    let bytes = engine("one");
    let server = serve("200 OK", bytes.len(), bytes.clone());
    let pinned = pinned("1.0.0", &bytes, &server.url);
    assert_eq!(depot.installed(&pinned), None);

    let mut told = Vec::new();
    let folder = depot.get(&pinned, |progress| told.push(progress)).unwrap();
    assert_eq!(fs::read_to_string(folder.join(PROGRAM)).unwrap(), "one");
    assert_eq!(
        fs::read_to_string(folder.join("node_modules/deep/file.js")).unwrap(),
        "deep"
    );
    // Its own archive holds no licence, and every copy must have it.
    assert!(
        fs::read_to_string(folder.join("LICENSE"))
            .unwrap()
            .contains("MIT License")
    );
    assert_eq!(depot.installed(&pinned), Some(folder.clone()));
    // Nothing else is left behind.
    assert_eq!(names(&depot), [pinned.folder()]);

    let last = told
        .iter()
        .rfind(|progress| progress.step == Step::Download)
        .unwrap();
    assert_eq!(last.share, Some(1.0));
    assert_eq!(
        told.last(),
        Some(&Progress {
            step: Step::Check,
            share: Some(1.0)
        })
    );

    assert_eq!(depot.get(&pinned, |_| {}), Ok(folder));
    assert_eq!(server.asked.load(Ordering::SeqCst), 1);
}

#[test]
fn another_file_is_deleted_and_never_unpacked() {
    let (_dir, depot) = depot();
    let real = engine("one");
    let mut other = real.clone();
    let middle = other.len() / 2;
    other[middle] ^= 1;
    for bytes in [other, engine("a longer one, of another length"), Vec::new()] {
        let server = serve("200 OK", bytes.len(), bytes.clone());
        let error = depot
            .get(&pinned("1.0.0", &real, &server.url), |_| {})
            .unwrap_err();
        let expected = if bytes.len() < real.len() {
            "engine-fetch: cut"
        } else {
            "engine-fetch: wrong"
        };
        assert_eq!(error, expected);
        assert_eq!(names(&depot), [""; 0]);
    }
}

#[test]
fn a_download_cut_or_refused_says_so_and_the_next_try_is_whole() {
    let (_dir, depot) = depot();
    let bytes = engine("one");
    let cut = serve("200 OK", bytes.len(), bytes[..bytes.len() / 2].to_vec());
    assert_eq!(
        depot.get(&pinned("1.0.0", &bytes, &cut.url), |_| {}),
        Err("engine-fetch: cut".into())
    );
    // What it got stays, for the next try to go on from.
    assert_eq!(
        names(&depot),
        [format!("{}.download", pinned("1.0.0", &bytes, "").folder())]
    );
    let refused = serve("404 Not Found", 4, b"none".to_vec());
    assert_eq!(
        depot.get(&pinned("1.0.0", &bytes, &refused.url), |_| {}),
        Err("engine-fetch: refused 404".into())
    );
    // Nobody listens there.
    let port = TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    let nowhere = format!("http://127.0.0.1:{port}/engine");
    assert_eq!(
        depot.get(&pinned("1.0.0", &bytes, &nowhere), |_| {}),
        Err("engine-fetch: offline".into())
    );
    assert_eq!(names(&depot), [""; 0]);

    let server = serve("200 OK", bytes.len(), bytes.clone());
    assert!(
        depot
            .get(&pinned("1.0.0", &bytes, &server.url), |_| {})
            .is_ok()
    );
}

#[test]
fn what_a_closed_app_left_half_done_is_never_taken_for_an_engine() {
    let (_dir, depot) = depot();
    let bytes = engine("one");
    let server = serve("200 OK", bytes.len(), bytes.clone());
    let pinned = pinned("1.0.0", &bytes, &server.url);
    let part = depot.root.join(format!("{}.part", pinned.folder()));
    fs::create_dir_all(&part).unwrap();
    fs::write(part.join(PROGRAM), "half").unwrap();
    fs::write(part.join("stray"), "from the cut try").unwrap();
    fs::write(
        depot.root.join(format!("{}.download", pinned.folder())),
        "half",
    )
    .unwrap();
    assert_eq!(depot.installed(&pinned), None);
    let folder = depot.get(&pinned, |_| {}).unwrap();
    assert_eq!(fs::read_to_string(folder.join(PROGRAM)).unwrap(), "one");
    assert!(!folder.join("stray").exists());
    assert_eq!(names(&depot), [pinned.folder()]);
}

#[test]
fn a_new_version_comes_beside_the_old_one_which_goes_only_when_told() {
    let (_dir, depot) = depot();
    let (old, new) = (engine("old"), engine("new"));
    let old_server = serve("200 OK", old.len(), old.clone());
    let old = pinned("1.0.0", &old, &old_server.url);
    let old_folder = depot.get(&old, |_| {}).unwrap();

    // The new one does not come: the old one is untouched.
    let cut = serve("200 OK", new.len(), new[..10].to_vec());
    assert!(depot.get(&pinned("1.1.0", &new, &cut.url), |_| {}).is_err());
    assert_eq!(depot.installed(&old), Some(old_folder.clone()));

    let new_server = serve("200 OK", new.len(), new.clone());
    let new = pinned("1.1.0", &new, &new_server.url);
    depot.get(&new, |_| {}).unwrap();
    assert!(depot.installed(&old).is_some());

    // What is not this module's own is never touched.
    for kept in ["home", "notes-abcdefgh", "1.0.0"] {
        fs::create_dir_all(depot.root.join(kept)).unwrap();
    }
    depot.keep_only(&new);
    assert_eq!(depot.installed(&old), None);
    assert_eq!(
        names(&depot),
        ["1.0.0", &new.folder(), "home", "notes-abcdefgh"]
    );
}

#[cfg(windows)]
#[test]
fn an_old_engine_still_in_use_stays_whole() {
    let (_dir, depot) = depot();
    let (old, new) = (engine("old"), engine("new"));
    let old_server = serve("200 OK", old.len(), old.clone());
    let new_server = serve("200 OK", new.len(), new.clone());
    let old = pinned("1.0.0", &old, &old_server.url);
    let new = pinned("1.1.0", &new, &new_server.url);
    let folder = depot.get(&old, |_| {}).unwrap();
    depot.get(&new, |_| {}).unwrap();
    let in_use = File::open(folder.join(PROGRAM)).unwrap();
    depot.keep_only(&new);
    assert_eq!(depot.installed(&old), Some(folder.clone()));
    assert!(folder.join("node_modules/deep/file.js").is_file());
    drop(in_use);
    depot.keep_only(&new);
    assert_eq!(names(&depot), [new.folder()]);
}

#[test]
fn an_archive_that_would_write_elsewhere_is_refused() {
    let (dir, depot) = depot();
    let name = format!("t3-x/{PROGRAM}");
    let bytes = archive(&[(&name, "one"), ("t3-x/../../../escaped", "out")]);
    let server = serve("200 OK", bytes.len(), bytes.clone());
    let error = depot
        .get(&pinned("1.0.0", &bytes, &server.url), |_| {})
        .unwrap_err();
    assert!(error.starts_with("engine-fetch: disk"), "{error}");
    assert_eq!(names(&depot), [""; 0]);
    assert!(!dir.path().join("escaped").exists());
}

#[test]
fn two_calls_at_once_fetch_it_once() {
    let (_dir, depot) = depot();
    let bytes = engine("one");
    let server = serve("200 OK", bytes.len(), bytes.clone());
    let pinned = pinned("1.0.0", &bytes, &server.url);
    std::thread::scope(|scope| {
        let both = [(); 2].map(|()| scope.spawn(|| depot.get(&pinned, |_| {})));
        for one in both {
            assert!(one.join().unwrap().is_ok());
        }
    });
    assert_eq!(server.asked.load(Ordering::SeqCst), 1);
}

#[test]
fn a_download_cut_goes_on_from_what_it_got() {
    let (_dir, depot) = depot();
    let bytes = engine("one, in a download that is cut once");
    let server = serve_ranged(bytes.clone(), Some(bytes.len() / 2), Duration::ZERO);
    let pinned = pinned("1.0.0", &bytes, &server.url);
    assert_eq!(depot.get(&pinned, |_| {}), Err("engine-fetch: cut".into()));
    let part = depot.root.join(format!("{}.download", pinned.folder()));
    let kept = fs::metadata(&part).unwrap().len();
    assert!(kept > 0 && kept < bytes.len() as u64, "{kept}");

    let folder = depot.get(&pinned, |_| {}).unwrap();
    assert_eq!(
        fs::read_to_string(folder.join(PROGRAM)).unwrap(),
        "one, in a download that is cut once"
    );
    // The second try asked for the rest only.
    assert_eq!(*server.ranges.lock().unwrap(), [None, Some(kept)]);
    assert_eq!(names(&depot), [pinned.folder()]);
}

#[test]
fn a_server_that_goes_on_from_nowhere_gives_the_whole_again() {
    let (_dir, depot) = depot();
    let bytes = engine("one");
    // This one answers 200 with all of it, whatever it is asked.
    let server = serve("200 OK", bytes.len(), bytes.clone());
    let pinned = pinned("1.0.0", &bytes, &server.url);
    fs::create_dir_all(&depot.root).unwrap();
    fs::write(
        depot.root.join(format!("{}.download", pinned.folder())),
        &bytes[..bytes.len() / 3],
    )
    .unwrap();
    let folder = depot.get(&pinned, |_| {}).unwrap();
    assert_eq!(fs::read_to_string(folder.join(PROGRAM)).unwrap(), "one");
    assert_eq!(server.asked.load(Ordering::SeqCst), 1);
    assert_eq!(names(&depot), [pinned.folder()]);
}

#[test]
fn what_was_kept_is_never_trusted_past_the_checksum() {
    let (_dir, depot) = depot();
    let bytes = engine("one");
    let server = serve_ranged(bytes.clone(), None, Duration::ZERO);
    let pinned = pinned("1.0.0", &bytes, &server.url);
    fs::create_dir_all(&depot.root).unwrap();
    // The right length of a start, with other bytes: it goes on, and is found wrong, and given up.
    let part = depot.root.join(format!("{}.download", pinned.folder()));
    fs::write(&part, vec![7u8; bytes.len() / 2]).unwrap();
    assert_eq!(
        depot.get(&pinned, |_| {}),
        Err("engine-fetch: wrong".into())
    );
    assert_eq!(names(&depot), [""; 0]);
    // The next try starts from nothing and is whole.
    assert!(depot.get(&pinned, |_| {}).is_ok());
}

#[test]
fn an_archive_whole_on_the_disk_is_checked_and_not_fetched_again() {
    let (_dir, depot) = depot();
    let bytes = engine("one");
    let server = serve("200 OK", bytes.len(), bytes.clone());
    let pinned = pinned("1.0.0", &bytes, &server.url);
    fs::create_dir_all(&depot.root).unwrap();
    fs::write(
        depot.root.join(format!("{}.download", pinned.folder())),
        &bytes,
    )
    .unwrap();
    assert!(depot.get(&pinned, |_| {}).is_ok());
    assert_eq!(server.asked.load(Ordering::SeqCst), 0);
}

/// Waits for `ready`, a second at most.
fn until(mut ready: impl FnMut() -> bool) -> bool {
    for _ in 0..200 {
        if ready() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    false
}

#[test]
fn a_download_in_the_background_runs_once_and_a_chat_joins_it() {
    let (_dir, depot) = depot();
    let bytes = engine("one, fetched ahead");
    let server = serve_ranged(bytes.clone(), None, Duration::from_millis(40));
    let pinned = pinned("1.0.0", &bytes, &server.url);
    std::thread::scope(|scope| {
        let ahead = scope.spawn(|| depot.get_quietly(&pinned));
        assert!(until(|| lock(&depot.now).is_some()));
        // Another call, in the background too, finds it on: it does not run a second.
        assert_eq!(depot.get_quietly(&pinned), Ok(Fetched::Busy));
        // A chat joins it, is told how far it is, and has it when it is over.
        let mut told = Vec::new();
        let joined = depot.get(&pinned, |progress| told.push(progress));
        assert!(joined.is_ok());
        assert!(!told.is_empty(), "the chat was told nothing");
        assert_eq!(ahead.join().unwrap(), Ok(Fetched::Got));
    });
    assert_eq!(server.asked.load(Ordering::SeqCst), 1);
    assert_eq!(depot.get_quietly(&pinned), Ok(Fetched::Here));
    assert_eq!(names(&depot), [pinned.folder()]);
    // Nothing is left to say of it.
    assert_eq!(*lock(&depot.now), None);
}

#[test]
fn a_chat_that_waits_makes_the_download_in_the_background_hurry() {
    let (_dir, depot) = depot();
    let bytes = engine("one, waited for");
    let server = serve_ranged(bytes.clone(), None, Duration::from_millis(30));
    let pinned = pinned("1.0.0", &bytes, &server.url);
    std::thread::scope(|scope| {
        let ahead = scope.spawn(|| depot.get_quietly(&pinned));
        assert!(until(|| lock(&depot.now).is_some()));
        assert!(!depot.hurried.load(Ordering::SeqCst));
        assert!(depot.get(&pinned, |_| {}).is_ok());
        assert!(depot.hurried.load(Ordering::SeqCst));
        assert!(ahead.join().unwrap().is_ok());
    });
}

#[test]
fn the_removal_of_the_engine_stops_a_download_in_the_background() {
    let (_dir, depot) = depot();
    let bytes = engine("one, removed while it comes");
    let server = serve_ranged(bytes.clone(), None, Duration::from_millis(100));
    let pinned = pinned("1.0.0", &bytes, &server.url);
    std::thread::scope(|scope| {
        let ahead = scope.spawn(|| depot.get_quietly(&pinned));
        assert!(until(|| lock(&depot.now).is_some()));
        let began = std::time::Instant::now();
        // It does not wait the two seconds the download would take.
        let found = depot.alone(|| depot.installed(&pinned));
        assert_eq!(found, None);
        assert!(
            began.elapsed() < Duration::from_millis(1500),
            "{:?}",
            began.elapsed()
        );
        assert_eq!(ahead.join().unwrap(), Err("engine-fetch: cut".into()));
    });
    // A removal takes what was kept with the rest.
    assert!(!depot.leaving.load(Ordering::SeqCst));
}

#[test]
fn a_download_in_the_background_that_fails_says_why_and_leaves_no_engine() {
    let (_dir, depot) = depot();
    let bytes = engine("one");
    let refused = serve("404 Not Found", 4, b"none".to_vec());
    assert_eq!(
        depot.get_quietly(&pinned("1.0.0", &bytes, &refused.url)),
        Err("engine-fetch: refused 404".into())
    );
    assert_eq!(names(&depot), [""; 0]);
}

#[test]
fn a_disk_too_full_is_said_before_anything_is_fetched() {
    let (_dir, depot) = depot();
    let bytes = engine("one");
    let server = serve("200 OK", bytes.len(), bytes.clone());
    let mut pinned = pinned("1.0.0", &bytes, &server.url);
    pinned.unpacked = 1 << 60;
    let error = depot.get(&pinned, |_| {}).unwrap_err();
    assert!(error.starts_with("engine-fetch: room "), "{error}");
    assert_eq!(server.asked.load(Ordering::SeqCst), 0);
}

#[test]
fn the_pinned_engine_is_one_exact_file_over_a_private_line() {
    let pinned = Pinned::of_app();
    assert!(
        pinned.url.starts_with("https://github.com/"),
        "{}",
        pinned.url
    );
    assert!(pinned.url.contains(&format!("-{}-", pinned.version)));
    // Never "the latest": that would change under us.
    assert!(pinned.url.contains(&format!("/v{}/", pinned.version)));
    assert_eq!(pinned.sha256.len(), 64);
    assert!(pinned.size > MB && pinned.unpacked > pinned.size);
    assert!(is_engine_name(&pinned.folder()));
}

/// The real archive, from a server on this PC: `DUMMYPLANE_ENGINE_ARCHIVE` is its path.
#[test]
#[ignore = "needs the engine's archive, and takes about a minute"]
fn the_real_engine_is_unpacked_and_runs() {
    let bytes = fs::read(std::env::var("DUMMYPLANE_ENGINE_ARCHIVE").unwrap()).unwrap();
    let server = serve("200 OK", bytes.len(), bytes);
    let (_dir, depot) = depot();
    let pinned = Pinned {
        url: server.url.clone(),
        ..Pinned::of_app()
    };
    let began = std::time::Instant::now();
    let folder = depot.get(&pinned, |_| {}).unwrap();
    eprintln!("fetched, checked and unpacked in {:?}", began.elapsed());
    let output = std::process::Command::new(folder.join(PROGRAM))
        .arg("--version")
        .output()
        .unwrap();
    let said = String::from_utf8_lossy(&output.stdout).into_owned();
    assert!(said.contains(&pinned.version), "{said}");
}

#[test]
fn a_build_made_for_others_runs_no_engine_pointed_at_by_hand() {
    let set = || Some(std::ffi::OsString::from("C:/else/t3.exe"));
    assert_eq!(
        pointed_at(set(), true),
        Some(PathBuf::from("C:/else/t3.exe"))
    );
    assert_eq!(pointed_at(set(), false), None);
    assert_eq!(pointed_at(None, true), None);
}
