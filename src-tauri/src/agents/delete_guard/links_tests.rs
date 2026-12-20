//! The tests of where a delete leads through links. The folders and the links are real, in the temp folder; the commands
//! are only judged, but in the trial at the end, which is by hand.

use super::links::in_time;
use super::*;

/// The agent's folder `own`, with links out of it to `real` and into itself.
struct Linked {
    _parent: tempfile::TempDir,
    parent: String,
}

fn forward(path: &Path) -> String {
    path.to_string_lossy().replace('\\', "/")
}

/// A link at `at` to the folder `to`: a junction on Windows, which needs no right of its own.
fn link(at: &Path, to: &Path) {
    #[cfg(windows)]
    {
        let back = |path: &Path| path.to_string_lossy().replace('/', "\\");
        let done = std::process::Command::new("cmd")
            .args(["/c", "mklink", "/J", &back(at), &back(to)])
            .output()
            .unwrap();
        assert!(done.status.success(), "{done:?}");
    }
    #[cfg(not(windows))]
    std::os::unix::fs::symlink(to, at).unwrap();
}

impl Linked {
    fn new() -> Self {
        let parent = crate::mission::real_temp_dir();
        let at = |path: &str| parent.path().join(path);
        for folder in [
            "real/sub",
            "home",
            "own/dist/sub",
            "own/packages/a/dist",
            "own/packages/b",
        ] {
            std::fs::create_dir_all(at(folder)).unwrap();
        }
        for file in ["real/x.txt", "real/sub/y.txt", "own/dist/z.txt"] {
            std::fs::write(at(file), "x").unwrap();
        }
        for (name, to) in [
            ("own/node_modules", "real"),
            ("own/packages/a/node_modules", "real"),
            ("own/dist/inner", "real"),
            ("own/chain", "own/node_modules"),
            ("own/inside", "own/dist"),
            ("own/h", "home"),
            ("own/round", "own/round-2"),
            ("via", "own"),
        ] {
            if name == "own/round" {
                std::fs::create_dir(at(to)).unwrap();
                link(&at(name), &at(to));
                std::fs::remove_dir(at(to)).unwrap();
                link(&at(to), &at(name));
            } else {
                link(&at(name), &at(to));
            }
        }
        Linked {
            parent: forward(parent.path()),
            _parent: parent,
        }
    }

    fn guard(&self, folder: &str) -> Guard {
        let (folder, home) = (
            format!("{}/{folder}", self.parent),
            format!("{}/home", self.parent),
        );
        Guard::new(
            Some(&folder),
            Some(&folder),
            Some(&home),
            &[],
            cfg!(windows),
        )
    }

    fn judged(&self, shell: Shell, command: &str) -> Option<Verdict> {
        let command = command.replace("{p}", &self.parent);
        self.guard("own").check(shell, &command, &|_| Some(true))
    }

    #[track_caller]
    fn passes(&self, shell: Shell, command: &str) {
        assert_eq!(self.judged(shell, command), None, "{command}");
    }

    /// The command is asked about, told that the delete is at `there` and by which link.
    #[track_caller]
    fn asks(&self, shell: Shell, command: &str, there: &str, by: &str) {
        let verdict = (self.judged(shell, command)).unwrap_or_else(|| panic!("{command}: goes on"));
        assert!(!verdict.deny, "{command}: {}", verdict.reason);
        for told in [
            format!("{}/{there}", self.parent),
            format!("{}/{by} is a link", self.parent),
        ] {
            assert!(
                verdict.reason.contains(&told),
                "{command}: {told}: {}",
                verdict.reason
            );
        }
    }
}

#[test]
fn what_is_behind_a_link_that_leads_out_is_asked_about() {
    let on = Linked::new();
    for (command, there) in [
        ("rm -rf node_modules/*", "real/*"),
        ("rm -rf node_modules/", "real"),
        ("rm -rf node_modules/.", "real"),
        ("rm -rf node_modules/sub", "real/sub"),
        ("rm -rf {p}/own/node_modules/sub", "real/sub"),
        ("rm -rf dist node_modules/sub", "real/sub"),
        ("cd node_modules && rm -rf *", "real/*"),
        ("D=node_modules/; rm -rf $D", "real"),
        ("rm -rf node_modules/$(date)", "real"),
        ("find node_modules/ -delete", "real"),
        ("rm -rf node_modules/../elsewhere", "elsewhere"),
    ] {
        on.asks(Shell::Bash, command, there, "own/node_modules");
    }
    let a = "own/packages/a/node_modules";
    on.asks(Shell::Bash, "rm -rf packages/*/node_modules/*", "real", a);
    on.asks(Shell::Bash, "rm -rf packages/a/*/", "real", a);
    on.asks(
        Shell::Bash,
        "rm -rf dist/inner/sub",
        "real/sub",
        "own/dist/inner",
    );
    // A link to a link: the one that leaves the folder is named.
    on.asks(
        Shell::Bash,
        "rm -rf chain/sub",
        "real/sub",
        "own/node_modules",
    );
    for command in [
        "Remove-Item -Recurse -Force node_modules\\*",
        "Remove-Item -Recurse -Force node_modules\\",
        "Get-ChildItem node_modules -Recurse | Remove-Item -Recurse -Force",
    ] {
        if cfg!(windows) {
            on.asks(Shell::PowerShell, command, "real", "own/node_modules");
        }
    }
    if cfg!(windows) {
        let command = r"rd /s /q node_modules\sub";
        on.asks(Shell::Cmd, command, "real/sub", "own/node_modules");
        // `del /s` goes into a link though nothing stands after its name.
        for command in [r"del /s /q node_modules", r"del /s /q node_modules\*.txt"] {
            on.asks(Shell::Cmd, command, "real", "own/node_modules");
        }
    }

    // Where nobody can answer, refused; and a link to the home folder is the home folder.
    let mut guard = on.guard("own");
    guard.unattended = true;
    let verdict = guard
        .check(Shell::Bash, "rm -rf node_modules/*", &|_| Some(true))
        .unwrap();
    assert!(verdict.deny && verdict.reason.contains("is a link"));
    let verdict = on.judged(Shell::Bash, "rm -rf h/*").unwrap();
    assert!(
        verdict.deny && verdict.reason.contains("your home folder"),
        "{}",
        verdict.reason
    );
}

#[test]
fn a_link_itself_and_what_stays_inside_go_on() {
    let on = Linked::new();
    for command in [
        "rm -rf node_modules",
        "rm -rf ./node_modules dist",
        "rm -rf {p}/own/node_modules",
        "rm -rf packages/*/node_modules",
        "rm -rf chain",
        "rm -rf dist",
        "rm -rf dist/*",
        "rm -rf inside/*",
        "rm -rf inside/sub",
        "rm -rf packages/*/dist/*",
        "rm -rf packages/b*/node_modules/*",
        "rm -rf missing/x",
        "rm -rf missing/*",
        "rm -rf *",
        "rm node_modules/x.txt",
    ] {
        on.passes(Shell::Bash, command);
    }
    on.passes(
        Shell::PowerShell,
        "Remove-Item -Recurse -Force node_modules",
    );
    on.passes(Shell::Cmd, "rd /s /q node_modules");
    on.passes(Shell::Cmd, r"del /s /q dist\*.txt");

    // Its own folder named through a link: one back into it by its full name is inside.
    let via = on.guard("via");
    for command in ["rm -rf inside/*", "rm -rf dist/sub"] {
        let verdict = via.check(Shell::Bash, command, &|_| Some(true));
        assert_eq!(verdict, None, "{command}");
    }
    let verdict = via.check(Shell::Bash, "rm -rf node_modules/*", &|_| Some(true));
    assert!(verdict.is_some());
}

/// A delete that is of no tree, by a wildcard or of what is in a folder, goes through a link as one of a tree does.
#[test]
fn a_wildcard_goes_through_a_link_too() {
    let on = Linked::new();
    for command in [
        "rm node_modules/*",
        "rm -f ./node_modules/*.txt",
        "rm -f node_modules/$(date)",
        "cd node_modules && rm -f *",
        "rm -f inside/inner/*",
        "rm -f chain/*",
    ] {
        let verdict = on.judged(Shell::Bash, command);
        let reason = verdict
            .unwrap_or_else(|| panic!("{command}: goes on"))
            .reason;
        for told in ["/real", " is a link", "a delete that leaves"] {
            assert!(reason.contains(told), "{command}: {told}: {reason}");
        }
    }
    if cfg!(windows) {
        for (shell, command) in [
            (Shell::PowerShell, r"Remove-Item node_modules\*"),
            (
                Shell::PowerShell,
                r"Remove-Item node_modules -Include *.txt",
            ),
            (
                Shell::PowerShell,
                r"Get-ChildItem node_modules | Remove-Item",
            ),
            (Shell::Cmd, r"del /q node_modules\*"),
            (Shell::Cmd, r"del /q node_modules"),
        ] {
            on.asks(shell, command, "real", "own/node_modules");
        }
        on.passes(Shell::Cmd, r"del /q dist\*");
        on.passes(Shell::Cmd, r"del /q dist");
        on.passes(Shell::Cmd, r"del /q node_modules\x.txt");
    }
    for command in ["rm -f dist/*", "rm -f inside/*.txt", "rm -f node_modules"] {
        on.passes(Shell::Bash, command);
    }
}

/// The history goes by `.git/*` whatever leads there.
#[test]
fn all_of_the_history_is_the_history_through_a_link_or_a_cd_too() {
    let on = Linked::new();
    let at = |path: &str| Path::new(&on.parent).join(path);
    std::fs::create_dir(at("own/.git")).unwrap();
    link(&at("own/to-git"), &at("own/.git"));
    for command in [
        "rm -rf .git/*",
        "rm -rf to-git/*",
        "rm -f to-git/*",
        "cd .git && rm -rf *",
    ] {
        let verdict = on.judged(Shell::Bash, command);
        let reason = verdict
            .unwrap_or_else(|| panic!("{command}: goes on"))
            .reason;
        assert!(reason.contains("its git history"), "{command}: {reason}");
    }
    on.passes(Shell::Bash, "rm -f to-git/*.lock");
    on.passes(Shell::Bash, "rm -rf to-git");
}

#[test]
fn links_in_a_circle_and_a_disk_that_does_not_answer_ask() {
    let on = Linked::new();
    let verdict = on.judged(Shell::Bash, "rm -rf round/x").unwrap();
    assert!(
        !verdict.deny && verdict.reason.contains("could not see in time"),
        "{}",
        verdict.reason
    );

    let began = Instant::now();
    let slow = in_time(Duration::from_millis(50), || {
        std::thread::sleep(Duration::from_secs(5));
    });
    assert!(slow.is_none() && began.elapsed() < Duration::from_secs(3));
    assert_eq!(in_time(Duration::from_secs(5), || 7), Some(7));
}

/// What each shell does to a link, as it was tried: whether it loses what is behind the link, or beside it.
fn tried() -> Vec<(Shell, &'static str, bool)> {
    let mut tried = Vec::new();
    for (script, loses) in [
        ("rm -rf node_modules", false),
        ("rm -rf node_modules/", cfg!(windows)),
        ("rm -rf node_modules/.", false),
        ("rm -rf node_modules/*", true),
        ("rm -rf dist", false),
        ("rm -rf */", cfg!(windows)),
        ("rm -rf node_modules/../elsewhere", true),
        ("find node_modules -delete", false),
        ("find node_modules/ -delete", true),
        ("find dist -delete", false),
        ("git init -q && git clean -ffdxq", false),
    ] {
        tried.push((Shell::Bash, script, loses));
    }
    if cfg!(windows) {
        for (script, loses) in [
            ("Remove-Item -Recurse -Force node_modules", false),
            ("Remove-Item -Recurse -Force node_modules\\", false),
            ("Remove-Item -Recurse -Force node_modules\\*", true),
            ("Remove-Item -Recurse -Force dist", false),
            (
                "Get-ChildItem node_modules | Remove-Item -Recurse -Force",
                true,
            ),
            (
                "[System.IO.Directory]::Delete(\"$PWD\\node_modules\", $true)",
                false,
            ),
            (
                "[System.IO.Directory]::Delete(\"$PWD\\dist\", $true)",
                false,
            ),
        ] {
            tried.push((Shell::PowerShell, script, loses));
        }
        for (script, loses) in [
            (r"rd /s /q node_modules", false),
            (r"rd /s /q node_modules\", true),
            (r"rd /s /q dist", false),
            (r"del /s /q node_modules", true),
            (r"del /s /q dist", false),
        ] {
            tried.push((Shell::Cmd, script, loses));
        }
    }
    tried
}

#[test]
fn every_form_that_was_seen_to_lose_what_is_behind_a_link_asks() {
    let on = Linked::new();
    for (shell, script, loses) in tried() {
        if loses {
            assert!(on.judged(shell, script).is_some(), "{script}: goes on");
        }
    }
    // A folder looked at once takes no more looks; a link in it still does.
    for command in [
        "rm -rf dist/sub dist/inner/",
        "rm -rf dist/sub; rm -rf ./dist/inner/$x",
        "rm -rf dist/sub dist/z.txt dist/inner/sub",
        "rm -rf dist/$x; rm -rf dist/inner/*",
    ] {
        on.asks(Shell::Bash, command, "real", "own/dist/inner");
    }
}

/// What each shell does to a link, by hand: `cargo test what_a_shell_does_to_a_link -- --ignored --nocapture`. All of it is in
/// a temp folder made here. Says what is left of the folder behind the link.
#[test]
#[ignore = "runs the shells' own deletes, in a temp folder"]
fn what_a_shell_does_to_a_link() {
    let mut other = Vec::new();
    for (shell, script, loses) in tried() {
        let (program, args) = match shell {
            Shell::Bash if cfg!(windows) => ("C:/Program Files/Git/bin/bash.exe", vec!["-c"]),
            Shell::Bash => ("bash", vec!["-c"]),
            Shell::PowerShell => ("powershell", vec!["-NoProfile", "-Command"]),
            Shell::Cmd => ("cmd", vec!["/c"]),
        };
        let on = Linked::new();
        let at = |path: &str| Path::new(&on.parent).join(path);
        std::fs::create_dir(at("elsewhere")).unwrap();
        let done = std::process::Command::new(program)
            .args(args)
            .arg(script)
            .current_dir(at("own"))
            .output()
            .unwrap();
        let left = |path: &str| if at(path).exists() { "kept" } else { "LOST" };
        let all = ["real/x.txt", "real/sub/y.txt", "elsewhere"];
        if all.iter().any(|path| !at(path).exists()) != loses {
            other.push(script);
        }
        println!(
            "TRIED {script:<62} behind the link: {} {}; beside it: {}; the link: {}; exit {:?} {}",
            left("real/x.txt"),
            left("real/sub/y.txt"),
            left("elsewhere"),
            if std::fs::symlink_metadata(at("own/node_modules")).is_ok() {
                "there"
            } else {
                "gone"
            },
            done.status.code(),
            String::from_utf8_lossy(&done.stderr)
                .chars()
                .take(90)
                .collect::<String>()
                .replace(['\r', '\n'], " "),
        );
    }
    assert!(other.is_empty(), "not as it was tried: {other:?}");
}
