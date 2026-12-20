use super::*;

const IDENTITY: &str = "dev.dummyplane.test";

/// The app's two folders as an engine leaves them, and a folder of someone else's that nothing may touch.
struct Pc {
    _dir: tempfile::TempDir,
    local: PathBuf,
    data: PathBuf,
    elsewhere: PathBuf,
}

const BROWSERS: &str = "engine/home/tools/chrome-headless-shell/win64";

impl Pc {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let pc = Self {
            local: dir.path().join("Local").join(IDENTITY),
            data: dir.path().join("Roaming").join(IDENTITY),
            elsewhere: dir.path().join("elsewhere"),
            _dir: dir,
        };
        for file in [
            "engine-programs/0.1.16-44af39d6/t3.exe",
            "engine-programs/0.1.16-44af39d6/node_modules/a/b.js",
            "engine-programs/0.1.15-0badcafe.part/half",
            "engine-programs/0.1.14-12345678.old/t3.exe",
            "engine-programs/0.1.13-12345678.download",
        ] {
            write(&pc.local.join(file));
        }
        for file in [
            "engine/home/tools/chrome-headless-shell/win64/158.0.8127.88/chrome-headless-shell.exe",
            "engine/home/tools/chrome-headless-shell/win64/.install-abc/download.zip",
            "engine/home/userdata/state.sqlite",
            "dummyplane.db",
        ] {
            write(&pc.data.join(file));
        }
        write(&pc.elsewhere.join("keep.txt"));
        pc
    }

    fn remove(&self) -> Vec<PathBuf> {
        remove_downloads(&self.local, &self.data)
    }

    fn untouched(&self) {
        assert!(self.elsewhere.join("keep.txt").is_file(), "someone else's");
        assert!(
            self.data
                .join("engine/home/userdata/state.sqlite")
                .is_file(),
            "the chats"
        );
        assert!(self.data.join("dummyplane.db").is_file(), "the boards");
    }
}

fn write(file: &Path) {
    fs::create_dir_all(file.parent().unwrap()).unwrap();
    fs::write(file, "x").unwrap();
}

/// A junction on Windows, a symbolic link elsewhere: what `mklink /J` and `ln -s` make.
fn link(at: &Path, to: &Path) {
    #[cfg(windows)]
    {
        // `cmd` reads a forward slash as a switch.
        let plain = |path: &Path| path.components().collect::<PathBuf>();
        let made = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(plain(at))
            .arg(plain(to))
            .output()
            .unwrap();
        assert!(
            made.status.success(),
            "{}",
            String::from_utf8_lossy(&made.stderr)
        );
    }
    #[cfg(not(windows))]
    std::os::unix::fs::symlink(to, at).unwrap();
}

#[test]
fn the_programs_and_the_browser_go_and_the_chats_stay() {
    let pc = Pc::new();
    assert_eq!(pc.remove(), Vec::<PathBuf>::new());
    assert!(!pc.local.join("engine-programs").exists());
    assert!(
        !pc.data
            .join("engine/home/tools/chrome-headless-shell")
            .exists()
    );
    pc.untouched();
    // Run again on what is gone: nothing to say.
    assert_eq!(pc.remove(), Vec::<PathBuf>::new());
}

#[test]
fn what_is_not_named_as_the_engine_names_it_stays() {
    let pc = Pc::new();
    let others = [
        pc.local.join("engine-programs/notes-abcdefgh/a"),
        pc.local.join("engine-programs/1.0.0/a"),
        pc.local.join("engine-programs/keep.txt"),
        pc.local.join("EBWebView/a"),
        pc.data.join(BROWSERS).join("my-profile/a"),
        pc.data.join(BROWSERS).join("1.2.3/a"),
        pc.data.join("engine/home/tools/agent-device/1.0/a"),
    ];
    others.iter().for_each(|file| write(file));
    assert_eq!(pc.remove(), Vec::<PathBuf>::new());
    for file in &others {
        assert!(file.is_file(), "{}", file.display());
    }
    assert!(!pc.local.join("engine-programs/0.1.16-44af39d6").exists());
    assert!(!pc.data.join(BROWSERS).join("158.0.8127.88").exists());
}

#[test]
fn a_link_is_never_followed_wherever_it_stands() {
    let pc = Pc::new();
    // One that bears a version's name, one inside a version, and one inside the browser.
    let named = pc.local.join("engine-programs/0.1.12-deadbeef");
    link(&named, &pc.elsewhere);
    link(
        &pc.local.join("engine-programs/0.1.16-44af39d6/out"),
        &pc.elsewhere,
    );
    link(
        &pc.data.join(BROWSERS).join("158.0.8127.88/out"),
        &pc.elsewhere,
    );
    assert_eq!(pc.remove(), Vec::<PathBuf>::new());
    assert!(fs::symlink_metadata(&named).is_ok(), "the link stays");
    assert!(!pc.local.join("engine-programs/0.1.16-44af39d6").exists());
    pc.untouched();
}

#[test]
fn a_folder_on_the_way_that_is_a_link_leaves_all_behind_it() {
    let pc = Pc::new();
    // The programs' folder, and the browser's `tools`, each moved elsewhere and linked back.
    for (at, away) in [
        (
            pc.local.join("engine-programs"),
            pc.elsewhere.join("programs"),
        ),
        (
            pc.data.join("engine/home/tools"),
            pc.elsewhere.join("tools"),
        ),
    ] {
        fs::rename(&at, &away).unwrap();
        link(&at, &away);
    }
    assert_eq!(pc.remove(), Vec::<PathBuf>::new());
    assert!(
        pc.elsewhere
            .join("programs/0.1.16-44af39d6/t3.exe")
            .is_file()
    );
    assert!(
        pc.elsewhere
            .join("tools/chrome-headless-shell/win64/158.0.8127.88/chrome-headless-shell.exe")
            .is_file()
    );
}

#[cfg(windows)]
#[test]
fn what_is_in_use_stays_whole_and_the_rest_goes() {
    use std::os::windows::fs::OpenOptionsExt;
    let pc = Pc::new();
    let held = fs::OpenOptions::new()
        .read(true)
        .share_mode(0)
        .open(pc.local.join("engine-programs/0.1.16-44af39d6/t3.exe"))
        .unwrap();
    let version = pc.local.join("engine-programs/0.1.16-44af39d6");
    assert_eq!(pc.remove(), [version.as_path()]);
    assert!(version.join("node_modules/a/b.js").is_file(), "whole");
    assert!(
        !pc.local
            .join("engine-programs/0.1.15-0badcafe.part")
            .exists()
    );
    assert!(!pc.data.join(BROWSERS).join("158.0.8127.88").exists());
    pc.untouched();
    drop(held);
    assert_eq!(pc.remove(), Vec::<PathBuf>::new());
    assert!(!version.exists());
}

/// The case the real engine showed: a program that runs does not keep its folder from being renamed.
#[cfg(windows)]
#[test]
fn a_folder_whose_program_runs_stays_whole() {
    let pc = Pc::new();
    let version = pc.local.join("engine-programs/0.1.16-44af39d6");
    let program = version.join("t3.exe");
    fs::copy(
        PathBuf::from(std::env::var_os("SystemRoot").unwrap()).join("System32/ping.exe"),
        &program,
    )
    .unwrap();
    let mut running = std::process::Command::new(&program)
        .args(["-n", "60", "127.0.0.1"])
        .stdout(std::process::Stdio::null())
        .spawn()
        .unwrap();
    let left = pc.remove();
    let whole = version.join("node_modules/a/b.js").is_file() && program.is_file();
    running.kill().unwrap();
    running.wait().unwrap();
    assert_eq!(left, [version.as_path()]);
    assert!(whole, "half removed from under a running program");
    assert_eq!(pc.remove(), Vec::<PathBuf>::new());
    assert!(!version.exists());
}

#[test]
fn it_is_said_whether_there_is_anything_to_remove() {
    let pc = Pc::new();
    let here = || has_downloads(&pc.local, &pc.data);
    assert!(here());
    // The browser alone is something to remove too.
    fs::remove_dir_all(pc.local.join("engine-programs")).unwrap();
    assert!(here());
    assert_eq!(pc.remove(), Vec::<PathBuf>::new());
    // The chats, the boards and what is not named as the engine names it are not.
    write(&pc.local.join("engine-programs/notes.txt"));
    assert!(!here());
    link(
        &pc.local.join("engine-programs/0.1.12-deadbeef"),
        &pc.elsewhere,
    );
    assert!(!here());
}

#[test]
fn the_uninstaller_must_name_the_apps_own_folders() {
    let pc = Pc::new();
    assert!(are_the_apps(IDENTITY, &pc.local, &pc.data));
    let parent = pc.local.parent().unwrap();
    for (identity, local, data) in [
        ("com.example.other", pc.local.as_path(), pc.data.as_path()),
        ("dev.dummyplane.app", &pc.local, &pc.data),
        (IDENTITY, parent, &pc.data),
        (IDENTITY, &pc.local, parent),
        (IDENTITY, Path::new(IDENTITY), &pc.data),
        ("", &pc.local, &pc.data),
    ] {
        assert!(!are_the_apps(identity, local, data), "{identity} {local:?}");
    }
}

#[test]
fn a_name_is_the_engines_only_in_its_own_shape() {
    for name in [
        "0.1.16-44af39d6",
        "0.1.16-44af39d6.part",
        "1.2.0-beta.1-0badcafe.old",
    ] {
        assert!(is_engine_name(name), "{name}");
    }
    for name in ["home", "1.0.0", "notes-abcdefgh", "v1.0-12345678", "..", ""] {
        assert!(!is_engine_name(name), "{name}");
    }
    for name in ["158.0.8127.88", "158.0.8127.88.old", ".install-x1"] {
        assert!(is_browser_name(name), "{name}");
    }
    for name in ["win64", "158.0.8127", "158..8127.88", "default", ".", ""] {
        assert!(!is_browser_name(name), "{name}");
    }
}
