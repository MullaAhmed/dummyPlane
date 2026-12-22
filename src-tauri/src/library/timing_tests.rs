//! How long the steps of a new chat's start take on a real folder, given in `DP_TIMING_FOLDER`. It measures and
//! asserts no time. That folder is only read: the kit is written under `DP_TIMING_KITS`, or the system's temporary
//! folder without it. A child of `setup`, to time git's part of a look by itself.
//!
//! `DP_TIMING_FOLDER=<folder> cargo test --lib timing -- --ignored --nocapture`

use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use super::{
    Answer, GIT_LIMIT, OWN_SKILLS, PLACES, Repo, Scan, is_home, look, look_within, skills_in,
    skills_under,
};
use crate::agents::chat_kit::{self, KitSpec};
use crate::agents::claude_settings;
use crate::db::Db;
use crate::library::approvals::{self, Approvals};
use crate::library::hold::{self, Way};
use crate::library::settings::Thing;
use crate::library::setup::Program;
use crate::skills;

const RUNS: usize = 3;
/// Long enough to hear how long git takes when it is past the app's own limit.
const PATIENT: Duration = Duration::from_secs(120);

fn ms(since: Instant) -> f64 {
    since.elapsed().as_secs_f64() * 1000.0
}

fn median(step: &str, runs: &[f64]) {
    let mut sorted = runs.to_vec();
    sorted.sort_by(f64::total_cmp);
    let each: Vec<String> = runs.iter().map(|one| format!("{one:.1}")).collect();
    eprintln!(
        "TIMING {step}: runs [{}] median {:.1} ms",
        each.join(", "),
        sorted[sorted.len() / 2]
    );
}

fn timed<T>(step: &str, mut what: impl FnMut() -> T, said: impl Fn(&T) -> String) {
    let runs: Vec<f64> = (1..=RUNS)
        .map(|run| {
            let began = Instant::now();
            let got = what();
            let took = ms(began);
            eprintln!("  {step} run {run}: {took:.1} ms, {}", said(&got));
            took
        })
        .collect();
    median(step, &runs);
}

/// The files under `dir` and their bytes.
fn counted(dir: &Path) -> (usize, u64) {
    let (mut files, mut bytes) = (0, 0);
    for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        if entry.file_type().is_ok_and(|kind| kind.is_dir()) {
            let (more, size) = counted(&entry.path());
            files += more;
            bytes += size;
        } else {
            files += 1;
            bytes += entry.metadata().map_or(0, |file| file.len());
        }
    }
    (files, bytes)
}

/// Where the folder scan's time goes: the calls of `look_within` for a repository's own folder, each timed.
fn scan_parts(folder: &Path, run: usize) {
    let repo = Repo::of(folder);
    let mut scan = Scan::new(&repo);
    let mut parts = Vec::new();
    for (above, root) in repo.roots.iter().enumerate() {
        let own = is_home(root);
        for place in PLACES {
            if !own || place.at == ".mcp.json" {
                let began = Instant::now();
                scan.place(place, root, above > 0);
                parts.push((ms(began), place.at));
            }
        }
    }
    let began = Instant::now();
    scan.of_the_main_checkout();
    parts.push((ms(began), "(the main checkout's)"));
    let began = Instant::now();
    scan.folders(
        Thing::Skill,
        &folder.join(".dummyplane").join("skills"),
        OWN_SKILLS,
        &[Program::Claude],
    );
    parts.push((ms(began), "(dummyPlane's own skills)"));
    let files = scan.files.len();
    let bytes: u64 = (scan.files.iter())
        .map(|file| std::fs::metadata(&file.path).map_or(0, |found| found.len()))
        .sum();
    let began = Instant::now();
    let setup = scan.finish(Answer::Whole, false);
    parts.push((ms(began), "(finish: read and fingerprint)"));
    let all: f64 = parts.iter().map(|(took, _)| took).sum();
    parts.sort_by(|a, b| b.0.total_cmp(&a.0));
    let most: Vec<String> = (parts.iter().take(6))
        .map(|(took, at)| format!("{at} {took:.1}"))
        .collect();
    eprintln!(
        "  scan parts run {run}: {all:.1} ms over {} folders up, files read {files} ({bytes} bytes); most, in ms: {}",
        repo.roots.len(),
        most.join("; ")
    );
    if run == 1 {
        for unit in &setup.units {
            eprintln!(
                "    unit {} {} ({} pieces)",
                unit.what.word(),
                unit.path,
                unit.pieces.len()
            );
        }
    }
}

#[test]
#[ignore = "a timing, run by hand on a folder of your own"]
fn timing_of_a_new_chats_start() {
    let Some(folder) = std::env::var_os("DP_TIMING_FOLDER") else {
        return;
    };
    let folder = dunce::canonicalize(folder).unwrap();
    eprintln!("TIMING folder: {}", folder.display());

    // The look. Its first run is the process's first: git's version and the repository's config are read too.
    timed(
        "setup::look",
        || look(&folder, &folder, false),
        |setup| {
            format!(
                "units {}, git {}",
                setup.units.len(),
                if setup.unanswered {
                    "did NOT answer in time"
                } else {
                    "answered (or no repository)"
                }
            )
        },
    );
    timed(
        "git part (skills_under, 5 s limit)",
        || skills_under(&folder, Instant::now() + GIT_LIMIT),
        |(found, whole)| format!("skills folders {}, whole {whole}", found.len()),
    );
    timed(
        "git part (skills_under, no real limit)",
        || skills_under(&folder, Instant::now() + PATIENT),
        |(found, whole)| format!("skills folders {}, whole {whole}", found.len()),
    );
    timed(
        "git ls-files of the top repository alone",
        || skills_in(&folder, Instant::now() + PATIENT),
        |found| {
            format!(
                "nested repositories it would ask {}, whole {}",
                found.repos.len(),
                found.whole
            )
        },
    );
    // No time for git: it is not asked. The folders it named last are still read.
    timed(
        "look without git (folder scan)",
        || look_within(&folder, &folder, false, Duration::ZERO),
        |setup| format!("units {}", setup.units.len()),
    );

    for run in 1..=RUNS {
        scan_parts(&folder, run);
    }

    // The hold of a Claude start, with approvals that hold nothing: all of the project's setup waits.
    let db = Db::open_in_memory().unwrap();
    db.with(|conn| {
        conn.execute(
            "INSERT INTO projects (id, name, path, position, created_at, last_opened_at)
             VALUES ('p1', 'example-project', ?1, 0, 0, 0)",
            [folder.to_string_lossy()],
        )?;
        eprintln!(
            "TIMING first day still to come: {}",
            approvals::is_before(conn, "p1")?
        );
        Ok(())
    })
    .unwrap();
    let approved = Approvals::default();
    timed(
        "hold::for_start (Claude)",
        || {
            let start = hold::Start {
                project_id: Some("p1"),
                project: &folder,
                folder: &folder,
                program: Program::Claude,
                own_settings: None,
                style: None,
                added: &[],
            };
            hold::for_start(&approved, &db, start)
        },
        |held| {
            let way = match held.way {
                Way::Free => "Free",
                Way::Claude(_) => "Claude",
                Way::Codex(_) => "Codex",
                Way::Not(_) => "Not",
            };
            format!(
                "way {way}, goes without {}, fault {}, unsearched {}",
                held.without.len(),
                held.fault,
                held.unsearched
            )
        },
    );

    // The skills into a kit, as a chat's start does: a new kit first, then the same one again.
    let kits = std::env::var_os("DP_TIMING_KITS")
        .map_or_else(std::env::temp_dir, PathBuf::from)
        .join(format!("timing-{}", uuid::Uuid::new_v4()));
    let spec = KitSpec {
        project: Some(folder.clone()),
        choices: None,
        held: None,
        ..KitSpec::default()
    };
    let (mut aside, mut brought, mut whole) = (Vec::new(), Vec::new(), Vec::new());
    for run in 1..=RUNS {
        let began = Instant::now();
        let kit = chat_kit::own_kit(&kits, &spec).unwrap();
        let staged = skills::session_plugin(&kit, chat_kit::STAGING, &folder, |_| true).unwrap();
        aside.push(ms(began));
        let second = Instant::now();
        let live = chat_kit::plugin_folder(&kits, &spec);
        chat_kit::sync_plugin(staged.as_deref(), &live).unwrap();
        brought.push(ms(second));
        whole.push(ms(began));
        let (files, bytes) = counted(&live.join("skills"));
        eprintln!(
            "  skills copy run {run}: {:.1} ms, files {files}, bytes {bytes}",
            whole[run - 1]
        );
    }
    median("skills copy: session_plugin (to staging)", &aside);
    median("skills copy: sync_plugin (to the kit)", &brought);
    median("skills copy: both", &whole);

    // Asked once for each state of the file and folder: the first call starts `claude --version`.
    timed(
        "claude_here",
        || claude_settings::claude_here(&folder),
        |version| format!("version {version:?}"),
    );
}
