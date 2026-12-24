//! The cleanup on scratch repositories only: each test makes its own under the scratch folder (`scratch_root`), a new
//! name per run, and the code under test stops the test if it reaches anything outside it (`in_scratch`). One test per
//! refusal first, each checking the folder and the branch are still there; then what goes, and how it comes back.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, SystemTime};

use super::*;
use crate::git::test_repos::git;
use crate::worktrees::offer::Open;

const H: u64 = 3600;
const D: u64 = 24 * H;

/// Where the scratch repositories go: `DP_SWEEP_SCRATCH`, else `D:/temp/round-3/worktrees` on the PC this was written
/// on, else the system's temporary folder.
fn scratch_root() -> PathBuf {
    if let Ok(root) = std::env::var("DP_SWEEP_SCRATCH") {
        return PathBuf::from(root);
    }
    let here = Path::new("D:/temp/round-3/worktrees");
    let base = if here.is_dir() {
        here.to_path_buf()
    } else {
        std::env::temp_dir().join("dp-sweep")
    };
    std::fs::create_dir_all(&base).unwrap();
    dunce::canonicalize(base).unwrap()
}

/// Whether `path` is in a scratch folder of these tests: what the code under test may move or delete.
pub(crate) fn in_scratch(path: &Path) -> bool {
    let root = scratch_root();
    let plain = |p: &Path| p.to_string_lossy().replace('\\', "/").to_lowercase();
    let (path, root) = (plain(path), plain(&root));
    path.strip_prefix(&format!("{root}/"))
        .is_some_and(|rest| rest.starts_with("scratch-") && rest.contains('/'))
}

static NEXT: AtomicUsize = AtomicUsize::new(0);

/// A new folder for one test: `scratch-<pid>-<time>-<n>`, never one there already.
fn scratch() -> PathBuf {
    let stamp = SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_millis();
    let n = NEXT.fetch_add(1, Ordering::Relaxed);
    let dir = scratch_root().join(format!("scratch-{}-{stamp}-{n}", std::process::id()));
    assert!(!dir.exists());
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

const HOME: &str = "this app";

struct Repo {
    root: PathBuf,
    data: PathBuf,
    outside: PathBuf,
}

fn write(at: &Path, file: &str, text: &str) {
    let path = at.join(file);
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(path, text).unwrap();
}

fn commit(at: &Path, file: &str, text: &str, message: &str) {
    write(at, file, text);
    git(at, &["add", file]);
    git(at, &["commit", "-q", "-m", message]);
}

fn repo() -> Repo {
    safe::we_are(HOME.into());
    let dir = scratch();
    let root = dir.join("example-project");
    std::fs::create_dir(&root).unwrap();
    git(&root, &["init", "-q", "-b", "main"]);
    for (key, value) in [
        ("user.name", "t"),
        ("user.email", "t@t"),
        ("commit.gpgsign", "false"),
        ("core.autocrlf", "false"),
        ("core.longpaths", "true"),
    ] {
        git(&root, &["config", key, value]);
    }
    commit(
        &root,
        ".gitignore",
        "target/\nnode_modules/\n.env\nnotes/\n",
        "init",
    );
    commit(&root, "a.txt", "a\n", "a");
    let outside = dir.join("outside");
    write(&outside, "precious.txt", "keep me\n");
    Repo {
        data: dir.join("data"),
        root,
        outside,
    }
}

impl Repo {
    fn folder(&self) -> PathBuf {
        self.root
            .parent()
            .unwrap()
            .join("example-project.worktrees")
    }

    /// A worktree as the app makes it: in the folder, marked as this app's, from main.
    fn worktree(&self, name: &str) -> PathBuf {
        let path = self.folder().join(name);
        git(
            &self.root,
            &[
                "worktree",
                "add",
                "-q",
                "-b",
                name,
                &path.to_string_lossy(),
                "main",
            ],
        );
        let record = safe::record(&path).unwrap();
        safe::mark_ours(&record);
        clock::mark_base(&record, "main");
        clock::saw(&record, SystemTime::now());
        path
    }

    /// The project as seen a day or more ago: its first look is over.
    fn known_since(&self, days: u64) {
        let now = clock::secs(SystemTime::now());
        let mut state = record::State::default();
        state.projects.insert(
            record::key(&self.root),
            record::Project {
                first_seen: now - days * D,
                last_run: now - H,
                last_words: String::new(),
            },
        );
        record::write_state(&self.data, &state).unwrap();
    }

    fn has_branch(&self, name: &str) -> bool {
        std::process::Command::new("git")
            .arg("-C")
            .arg(&self.root)
            .args(["rev-parse", "--verify", "--quiet"])
            .arg(format!("refs/heads/{name}"))
            .output()
            .unwrap()
            .status
            .success()
    }

    fn run(&self, known: &Known, trigger: Trigger, world: &World) -> Swept {
        sweep(
            &self.root,
            None,
            known,
            &Saved::default(),
            &Rules::default(),
            trigger,
            world,
        )
        .unwrap()
    }
}

fn read() -> Known {
    Known {
        chats: Some(Vec::new()),
        missions: Vec::new(),
        launching: false,
        open: Vec::new(),
    }
}

/// The world `later` after now: by default four days, past both times.
fn world<'a>(repo: &'a Repo, later: u64) -> World<'a> {
    World {
        home: HOME,
        data: &repo.data,
        app_exe: None,
        now: SystemTime::now() + Duration::from_secs(later),
        clock_jumped: false,
        on_battery: false,
        drive_low: false,
        running: &[],
    }
}

/// The worktree is still there, whole, and its branch too.
fn kept(repo: &Repo, path: &Path, name: &str, swept: &Swept) {
    assert!(path.join("a.txt").is_file(), "{name} went: {swept:#?}");
    assert!(repo.has_branch(name));
    assert!(
        !swept
            .gone
            .iter()
            .any(|g| g.name == name && g.what == What::Worktree),
        "{swept:#?}"
    );
}

fn plan<'a>(swept: &'a Swept, name: &str) -> &'a Plan {
    swept.plans.iter().find(|p| p.name == name).unwrap()
}

// ---- Each refusal, before any removal. ----

#[test]
fn a_worktree_another_copy_of_the_app_made_stays() {
    let repo = repo();
    repo.known_since(10);
    let path = repo.worktree("theirs");
    std::fs::write(
        safe::record(&path).unwrap().join(safe::MADE_IN),
        "other app",
    )
    .unwrap();
    let swept = repo.run(&read(), Trigger::Timer, &world(&repo, 4 * D));
    kept(&repo, &path, "theirs", &swept);
    assert!(plan(&swept, "theirs").holds.contains(&Hold::NotOurs));
    // Nor its build output.
    assert!(plan(&swept, "theirs").build_at.is_none());
}

#[test]
fn two_copies_of_the_app_each_touch_only_their_own() {
    let repo = repo();
    repo.known_since(10);
    let path = repo.worktree("mine");
    let other = World {
        home: "another data folder",
        ..world(&repo, 4 * D)
    };
    let swept = repo.run(&read(), Trigger::Timer, &other);
    kept(&repo, &path, "mine", &swept);
    let swept = repo.run(&read(), Trigger::Timer, &world(&repo, 4 * D));
    assert!(!path.exists(), "{swept:#?}");
}

#[test]
fn a_worktree_an_open_terminal_or_agent_works_in_stays() {
    let repo = repo();
    repo.known_since(10);
    let path = repo.worktree("busy");
    let known = Known {
        open: vec![Open {
            node: "n1".into(),
            who: "Quill".into(),
            folder: path.to_string_lossy().into_owned(),
        }],
        ..read()
    };
    let swept = repo.run(&known, Trigger::Timer, &world(&repo, 4 * D));
    kept(&repo, &path, "busy", &swept);
    assert!(plan(&swept, "busy").build_at.is_none());
}

#[test]
fn a_worktree_an_engine_thread_stands_in_stays() {
    let repo = repo();
    repo.known_since(10);
    let path = repo.worktree("thread");
    let known = Known {
        chats: Some(vec![offer::Chat {
            title: "archived chat".into(),
            worktree_path: Some(path.to_string_lossy().into_owned()),
            branch: None,
        }]),
        ..read()
    };
    let swept = repo.run(&known, Trigger::Timer, &world(&repo, 4 * D));
    kept(&repo, &path, "thread", &swept);
}

#[test]
fn a_worktree_a_program_runs_from_or_names_stays() {
    let repo = repo();
    repo.known_since(10);
    let path = repo.worktree("runs");
    let exe = Running {
        exe: Some(
            path.join("target/debug/app.exe")
                .to_string_lossy()
                .into_owned(),
        ),
        line: None,
    };
    let swept = repo.run(
        &read(),
        Trigger::Timer,
        &World {
            running: std::slice::from_ref(&exe),
            ..world(&repo, 4 * D)
        },
    );
    kept(&repo, &path, "runs", &swept);
    assert!(plan(&swept, "runs").holds.contains(&Hold::Running));
    let line = Running {
        exe: None,
        line: Some(format!("node vite --root \"{}\"", path.display())),
    };
    let swept = repo.run(
        &read(),
        Trigger::Timer,
        &World {
            running: std::slice::from_ref(&line),
            ..world(&repo, 4 * D)
        },
    );
    kept(&repo, &path, "runs", &swept);
}

#[test]
fn a_worktree_the_app_itself_runs_from_stays() {
    let repo = repo();
    repo.known_since(10);
    let path = repo.worktree("app");
    let exe = path.join("src-tauri/target/debug/dummyplane.exe");
    let swept = repo.run(
        &read(),
        Trigger::Timer,
        &World {
            app_exe: Some(&exe),
            ..world(&repo, 4 * D)
        },
    );
    kept(&repo, &path, "app", &swept);
}

#[cfg(windows)]
fn hidden(command: &mut std::process::Command) -> &mut std::process::Command {
    use std::os::windows::process::CommandExt;
    command.creation_flags(0x0800_0000)
}

#[cfg(windows)]
#[test]
fn a_worktree_a_program_works_in_stays_whole() {
    let repo = repo();
    repo.known_since(10);
    let path = repo.worktree("cwd");
    // A program whose working folder is in it, that names it nowhere.
    let mut child = hidden(std::process::Command::new("ping").args(["-n", "60", "127.0.0.1"]))
        .current_dir(path.join("."))
        .stdout(std::process::Stdio::null())
        .spawn()
        .unwrap();
    std::thread::sleep(Duration::from_millis(300));
    let swept = repo.run(&read(), Trigger::Timer, &world(&repo, 4 * D));
    child.kill().ok();
    child.wait().ok();
    kept(&repo, &path, "cwd", &swept);
}

#[cfg(windows)]
#[test]
fn a_worktree_with_a_file_held_open_stays_whole() {
    let repo = repo();
    repo.known_since(10);
    let path = repo.worktree("held");
    let held = std::fs::File::open(path.join("a.txt")).unwrap();
    let swept = repo.run(&read(), Trigger::Timer, &world(&repo, 4 * D));
    drop(held);
    kept(&repo, &path, "held", &swept);
    assert!(path.join(".git").is_file());
}

#[test]
fn uncommitted_or_untracked_files_keep_a_worktree() {
    let repo = repo();
    repo.known_since(10);
    let changed = repo.worktree("changed");
    write(&changed, "a.txt", "edited\n");
    let untracked = repo.worktree("untracked");
    write(&untracked, "new.txt", "mine\n");
    let swept = repo.run(&read(), Trigger::Timer, &world(&repo, 4 * D));
    kept(&repo, &changed, "changed", &swept);
    kept(&repo, &untracked, "untracked", &swept);
    assert!(untracked.join("new.txt").is_file());
}

#[test]
fn commits_neither_main_nor_its_base_has_keep_a_worktree() {
    let repo = repo();
    repo.known_since(10);
    let path = repo.worktree("ahead");
    commit(&path, "b.txt", "b\n", "work");
    let swept = repo.run(&read(), Trigger::Timer, &world(&repo, 4 * D));
    kept(&repo, &path, "ahead", &swept);
}

#[test]
fn merged_into_the_branch_it_was_made_from_counts_as_merged() {
    let repo = repo();
    repo.known_since(10);
    git(&repo.root, &["branch", "integration"]);
    let path = repo.worktree("joined");
    clock::mark_base(&safe::record(&path).unwrap(), "integration");
    commit(&path, "b.txt", "b\n", "work");
    // In integration, not in main.
    let join = repo.worktree("join-place");
    git(&join, &["checkout", "-q", "integration"]);
    git(&join, &["merge", "-q", "--ff-only", "joined"]);
    git(&join, &["checkout", "-q", "join-place"]);
    let swept = repo.run(&read(), Trigger::Timer, &world(&repo, 4 * D));
    assert!(!path.exists(), "{swept:#?}");
    assert!(repo.has_branch("joined"));
}

#[test]
fn a_locked_worktree_stays() {
    let repo = repo();
    repo.known_since(10);
    let path = repo.worktree("locked");
    git(&repo.root, &["worktree", "lock", &path.to_string_lossy()]);
    let swept = repo.run(&read(), Trigger::Timer, &world(&repo, 4 * D));
    kept(&repo, &path, "locked", &swept);
    assert!(plan(&swept, "locked").build_at.is_none());
}

#[test]
fn a_detached_worktree_stays() {
    let repo = repo();
    repo.known_since(10);
    let path = repo.worktree("detached");
    git(&path, &["checkout", "-q", "--detach"]);
    let swept = repo.run(&read(), Trigger::Timer, &world(&repo, 4 * D));
    assert!(path.join("a.txt").is_file(), "{swept:#?}");
}

#[test]
fn a_worktree_in_the_middle_of_a_merge_stays() {
    let repo = repo();
    repo.known_since(10);
    let path = repo.worktree("merging");
    commit(&repo.root, "c.txt", "main\n", "main side");
    commit(&path, "c.txt", "mine\n", "my side");
    let out = std::process::Command::new("git")
        .arg("-C")
        .arg(&path)
        .args(["merge", "main"])
        .output()
        .unwrap();
    assert!(!out.status.success());
    let swept = repo.run(&read(), Trigger::Timer, &world(&repo, 4 * D));
    kept(&repo, &path, "merging", &swept);
    assert!(plan(&swept, "merging").build_at.is_none());
}

#[test]
fn a_worktree_with_a_submodule_checked_out_stays() {
    let repo = repo();
    repo.known_since(10);
    let sub = repo.root.parent().unwrap().join("sub");
    std::fs::create_dir(&sub).unwrap();
    git(&sub, &["init", "-q", "-b", "main"]);
    git(
        &sub,
        &[
            "-c",
            "user.name=t",
            "-c",
            "user.email=t@t",
            "commit",
            "-q",
            "--allow-empty",
            "-m",
            "s",
        ],
    );
    let path = repo.worktree("with-sub");
    git(
        &path,
        &[
            "-c",
            "protocol.file.allow=always",
            "submodule",
            "add",
            "-q",
            &sub.to_string_lossy(),
            "sub",
        ],
    );
    git(&path, &["commit", "-q", "-m", "sub"]);
    git(&repo.root, &["merge", "-q", "--ff-only", "with-sub"]);
    let swept = repo.run(&read(), Trigger::Timer, &world(&repo, 4 * D));
    kept(&repo, &path, "with-sub", &swept);
}

#[test]
fn a_worktree_holding_another_stays() {
    let repo = repo();
    repo.known_since(10);
    let path = repo.worktree("outer");
    let inner = path.join("inner");
    git(
        &repo.root,
        &[
            "worktree",
            "add",
            "-q",
            "-b",
            "inner",
            &inner.to_string_lossy(),
            "main",
        ],
    );
    let swept = repo.run(&read(), Trigger::Timer, &world(&repo, 4 * D));
    kept(&repo, &path, "outer", &swept);
}

#[test]
fn ignored_files_no_build_makes_again_keep_a_worktree_but_not_its_build_output() {
    let repo = repo();
    repo.known_since(10);
    let path = repo.worktree("env");
    write(&path, ".env", "SECRET=1\n");
    write(&path, "notes/plan.md", "mine\n");
    write(&path, "target/debug/big.bin", "build\n");
    let swept = repo.run(&read(), Trigger::Timer, &world(&repo, 4 * D));
    kept(&repo, &path, "env", &swept);
    assert!(
        matches!(plan(&swept, "env").holds[..], [Hold::KeepsFiles { .. }]),
        "{swept:#?}"
    );
    assert_eq!(
        std::fs::read_to_string(path.join(".env")).unwrap(),
        "SECRET=1\n"
    );
    assert!(path.join("notes/plan.md").is_file());
    assert!(!path.join("target").exists(), "{swept:#?}");
}

#[test]
fn a_worktree_used_lately_stays() {
    let repo = repo();
    repo.known_since(10);
    let path = repo.worktree("recent");
    write(&path, "target/x.bin", "b\n");
    let swept = repo.run(&read(), Trigger::Timer, &world(&repo, 6 * H));
    assert!(path.join("target/x.bin").is_file(), "{swept:#?}");
    let swept = repo.run(&read(), Trigger::Timer, &world(&repo, 2 * D));
    kept(&repo, &path, "recent", &swept);
}

#[test]
fn a_worktree_never_seen_stays_and_its_clock_starts() {
    let repo = repo();
    repo.known_since(10);
    let path = repo.worktree("unseen");
    let record = safe::record(&path).unwrap();
    std::fs::remove_file(record.join(clock::SEEN)).unwrap();
    let swept = repo.run(&read(), Trigger::Timer, &world(&repo, 30 * D));
    kept(&repo, &path, "unseen", &swept);
    assert!(record.join(clock::SEEN).is_file());
}

#[test]
fn a_time_of_use_ahead_of_the_clock_keeps_a_worktree() {
    let repo = repo();
    repo.known_since(10);
    let path = repo.worktree("future");
    let record = safe::record(&path).unwrap();
    clock::saw(&record, SystemTime::now() + Duration::from_secs(400 * D));
    let swept = repo.run(&read(), Trigger::Timer, &world(&repo, 4 * D));
    kept(&repo, &path, "future", &swept);
}

#[test]
fn a_clock_that_jumped_or_went_back_only_looks() {
    let repo = repo();
    repo.known_since(10);
    let path = repo.worktree("jump");
    let swept = repo.run(
        &read(),
        Trigger::Timer,
        &World {
            clock_jumped: true,
            ..world(&repo, 4 * D)
        },
    );
    assert_eq!(swept.ran, Ran::Looked);
    kept(&repo, &path, "jump", &swept);
    // A last run later than now: the clock went back.
    let mut state = record::read_state(&repo.data);
    state
        .projects
        .values_mut()
        .for_each(|p| p.last_run = clock::secs(SystemTime::now()) + 40 * D);
    record::write_state(&repo.data, &state).unwrap();
    let swept = repo.run(&read(), Trigger::Timer, &world(&repo, 4 * D));
    assert_eq!(swept.ran, Ran::Looked);
    kept(&repo, &path, "jump", &swept);
}

#[test]
fn nothing_goes_while_the_chats_are_not_read_or_a_mission_launches() {
    let repo = repo();
    repo.known_since(10);
    let path = repo.worktree("waits");
    let unread = Known {
        chats: None,
        ..read()
    };
    let swept = repo.run(&unread, Trigger::Button, &world(&repo, 4 * D));
    assert_eq!(swept.ran, Ran::Skipped);
    kept(&repo, &path, "waits", &swept);
    let launching = Known {
        launching: true,
        ..read()
    };
    let swept = repo.run(&launching, Trigger::Button, &world(&repo, 4 * D));
    assert_eq!(swept.ran, Ran::Skipped);
    kept(&repo, &path, "waits", &swept);
}

#[test]
fn the_first_day_only_looks_unless_the_person_asks() {
    let repo = repo();
    let path = repo.worktree("first");
    let swept = repo.run(&read(), Trigger::Timer, &world(&repo, 4 * D));
    assert!(swept.first_look);
    assert_eq!(swept.ran, Ran::Looked);
    kept(&repo, &path, "first", &swept);
    // What would go is told.
    assert!(plan(&swept, "first").worktree_at.is_some());
    let swept = repo.run(&read(), Trigger::Button, &world(&repo, 4 * D));
    assert!(!swept.first_look);
    assert!(!path.exists(), "{swept:#?}");
}

#[test]
fn off_or_on_battery_nothing_runs_but_a_low_drive_runs_on_battery() {
    let repo = repo();
    repo.known_since(10);
    let path = repo.worktree("power");
    let off = Rules {
        on: false,
        ..Rules::default()
    };
    let swept = sweep(
        &repo.root,
        None,
        &read(),
        &Saved::default(),
        &off,
        Trigger::Timer,
        &world(&repo, 4 * D),
    )
    .unwrap();
    assert_eq!(swept.ran, Ran::Skipped);
    let swept = repo.run(
        &read(),
        Trigger::Timer,
        &World {
            on_battery: true,
            ..world(&repo, 4 * D)
        },
    );
    assert_eq!(swept.ran, Ran::Skipped);
    kept(&repo, &path, "power", &swept);
    let swept = repo.run(
        &read(),
        Trigger::Timer,
        &World {
            on_battery: true,
            drive_low: true,
            ..world(&repo, 4 * D)
        },
    );
    assert!(!path.exists(), "{swept:#?}");
    assert_eq!(
        record::gone_since(&repo.data, &repo.root, 0)[0].trigger,
        Trigger::LowDrive
    );
}

#[test]
fn the_cleanup_cannot_reach_outside_its_scratch_folder() {
    assert!(!in_scratch(Path::new("D:/Projects/dummyPlane.worktrees/x")));
    assert!(!in_scratch(&scratch_root()));
    assert!(!in_scratch(&scratch_root().join("scratch-1")));
    assert!(in_scratch(&scratch_root().join("scratch-1").join("x")));
    let dir = scratch();
    let fence = std::panic::catch_unwind(|| fenced(&dir, Path::new("C:/Windows/x")));
    assert!(fence.is_err());
}

// ---- What goes, and how it comes back. ----

#[test]
fn a_merged_unused_worktree_goes_its_branch_stays_and_it_comes_back() {
    let repo = repo();
    repo.known_since(10);
    let path = repo.worktree("done");
    write(&path, "target/debug/x.bin", "b\n");
    let swept = repo.run(&read(), Trigger::Timer, &world(&repo, 4 * D));
    assert_eq!(swept.ran, Ran::Cleaned);
    assert!(!path.exists());
    assert!(repo.has_branch("done"));
    let gone = record::gone_since(&repo.data, &repo.root, 0);
    assert_eq!(gone.len(), 1);
    assert_eq!(gone[0].what, What::Worktree);
    assert_eq!(gone[0].branch.as_deref(), Some("done"));
    assert_eq!(gone[0].base.as_deref(), Some("main"));
    assert!(!repo.folder().join(TRASH_FOLDER).join("done").exists());
    let back = bring_back(&repo.root, "done", "done").unwrap();
    assert!(Path::new(&back).join("a.txt").is_file());
}

#[test]
fn build_output_of_a_resting_worktree_goes_after_a_day_the_worktree_stays() {
    let repo = repo();
    repo.known_since(10);
    let path = repo.worktree("resting");
    commit(&path, "b.txt", "b\n", "unmerged work");
    write(&path, "target/debug/big.bin", "build\n");
    write(&path, "node_modules/x/index.js", "x\n");
    let swept = repo.run(&read(), Trigger::Timer, &world(&repo, 25 * H));
    assert!(path.join("b.txt").is_file());
    assert!(!path.join("target").exists(), "{swept:#?}");
    assert!(!path.join("node_modules").exists());
    let gone = record::gone_since(&repo.data, &repo.root, 0);
    assert_eq!(gone[0].what, What::Build);
}

#[test]
fn build_output_a_cargo_build_holds_stays() {
    let repo = repo();
    repo.known_since(10);
    let path = repo.worktree("building");
    commit(&path, "b.txt", "b\n", "unmerged work");
    write(&path, "target/debug/.cargo-lock", "");
    let lock = std::fs::File::options()
        .read(true)
        .write(true)
        .open(path.join("target/debug/.cargo-lock"))
        .unwrap();
    lock.lock().unwrap();
    let swept = repo.run(&read(), Trigger::Timer, &world(&repo, 25 * H));
    assert!(path.join("target/debug").is_dir(), "{swept:#?}");
    drop(lock);
}

#[cfg(windows)]
fn junction(link: &Path, target: &Path) {
    let native = |p: &Path| p.to_string_lossy().replace('/', "\\");
    let out = hidden(
        std::process::Command::new("cmd")
            .args(["/c", "mklink", "/J"])
            .arg(native(link))
            .arg(native(target)),
    )
    .output()
    .unwrap();
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
}

#[cfg(windows)]
#[test]
fn a_junction_leading_out_is_removed_as_a_link_never_followed() {
    let repo = repo();
    repo.known_since(10);
    // Inside build output, at its top, and as the build folder itself.
    let deep = repo.worktree("deep");
    commit(&deep, "b.txt", "b\n", "unmerged");
    std::fs::create_dir_all(deep.join("target/debug")).unwrap();
    junction(&deep.join("target/debug/out"), &repo.outside);
    let top = repo.worktree("top");
    commit(&top, "b.txt", "b\n", "unmerged");
    std::fs::create_dir_all(top.join("node_modules")).unwrap();
    junction(&top.join("node_modules/pkg"), &repo.outside);
    let whole = repo.worktree("whole");
    commit(&whole, "b.txt", "b\n", "unmerged");
    junction(&whole.join("node_modules"), &repo.outside);
    let swept = repo.run(&read(), Trigger::Timer, &world(&repo, 25 * H));
    for path in [&deep, &top, &whole] {
        assert!(path.join("b.txt").is_file(), "{swept:#?}");
    }
    assert!(!deep.join("target").exists(), "{swept:#?}");
    assert!(!top.join("node_modules").exists(), "{swept:#?}");
    assert!(
        std::fs::symlink_metadata(whole.join("node_modules")).is_err(),
        "{swept:#?}"
    );
    assert_eq!(
        std::fs::read_to_string(repo.outside.join("precious.txt")).unwrap(),
        "keep me\n"
    );
    // And with the whole worktree.
    let merged = repo.worktree("merged-link");
    std::fs::create_dir_all(merged.join("target")).unwrap();
    junction(&merged.join("target/out"), &repo.outside);
    let swept = repo.run(&read(), Trigger::Timer, &world(&repo, 4 * D));
    assert!(!merged.exists(), "{swept:#?}");
    assert_eq!(
        std::fs::read_to_string(repo.outside.join("precious.txt")).unwrap(),
        "keep me\n"
    );
}

#[test]
fn paths_past_260_characters_go_too() {
    let repo = repo();
    repo.known_since(10);
    let path = repo.worktree("long");
    let mut deep = String::from("target");
    while path.join(&deep).to_string_lossy().len() < 300 {
        deep.push_str("/a-rather-long-folder-name");
    }
    write(&path, &format!("{deep}/x.bin"), "b\n");
    let rest = repo.worktree("long-build");
    commit(&rest, "b.txt", "b\n", "unmerged");
    write(&rest, &format!("{deep}/x.bin"), "b\n");
    let swept = repo.run(&read(), Trigger::Timer, &world(&repo, 4 * D));
    assert!(!path.exists(), "{swept:#?}");
    assert!(!rest.join("target").exists(), "{swept:#?}");
    assert!(rest.join("b.txt").is_file());
}

#[test]
fn a_removal_cut_short_is_finished_at_the_next_run() {
    let repo = repo();
    repo.known_since(10);
    let path = repo.worktree("cut");
    // What an app killed after the rename and before git forgot it leaves.
    let trash = repo.folder().join(TRASH_FOLDER);
    std::fs::create_dir_all(&trash).unwrap();
    std::fs::rename(&path, trash.join("cut")).unwrap();
    let swept = repo.run(&read(), Trigger::Timer, &world(&repo, H));
    assert!(
        swept
            .gone
            .iter()
            .any(|g| g.name == "cut" && g.trigger == Trigger::Restart),
        "{swept:#?}"
    );
    assert!(!trash.join("cut").exists());
    let listed = listed_worktrees(&repo.root).unwrap();
    assert!(!listed.iter().any(|l| l.path.ends_with("/cut")));
    assert!(repo.has_branch("cut"));
    assert!(!swept.plans.iter().any(|p| p.name == "cut"));
}


#[path = "review_tests.rs"]
mod review_tests;
