//! What a start of the app costs in git: terminals that start again and the Library page's list of folders, all at
//! once, on a git that slows down as more of it runs at the same time (as one does on a busy PC, a disk or an antivirus
//! shared by all). The git is a stand-in with that one rule, for the folders made here alone; the folders are made here.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, Instant};

use super::approval_tests::{P, Pc};
use super::folders::{self, Run};
use super::setup::{FAKE_GIT, FakeGit, Program};
use super::waiting;
use crate::sync::lock;

/// What a git call takes alone, and how long a look gives its git.
const WORK: Duration = Duration::from_millis(60);
const LIMIT: Duration = Duration::from_millis(1000);

/// A git that needs `WORK` of the machine for a call, shared by the calls that run at that moment. `peak` is the most calls
/// it ever ran at once.
fn busy_git(
    under: PathBuf,
    peak: Arc<AtomicUsize>,
    limit: Duration,
    work: Duration,
) -> Arc<FakeGit> {
    let active = Arc::new(AtomicUsize::new(0));
    Arc::new(FakeGit {
        under,
        limit,
        calls: AtomicUsize::new(0),
        missed: AtomicUsize::new(0),
        answer: Box::new(move |_: &Path, left: Duration| {
            let now = active.fetch_add(1, Ordering::SeqCst) + 1;
            peak.fetch_max(now, Ordering::SeqCst);
            let (began, tick) = (Instant::now(), Duration::from_millis(5));
            let mut remaining = work.as_secs_f64();
            let answered = loop {
                if remaining <= 0.0 {
                    break Some(Vec::new());
                }
                if began.elapsed() >= left {
                    break None;
                }
                std::thread::sleep(tick);
                remaining -= tick.as_secs_f64() / active.load(Ordering::SeqCst).max(1) as f64;
            };
            active.fetch_sub(1, Ordering::SeqCst);
            answered
        }),
    })
}

/// What one start cost.
#[derive(Debug)]
pub(super) struct Cost {
    pub(super) git_calls: usize,
    pub(super) not_in_time: usize,
    pub(super) peak: usize,
    pub(super) took: Duration,
}

/// `terminals` terminals start in the project's folder, the Library page lists the project's folders and `worktrees` of
/// them, at once.
pub(super) fn app_start(terminals: usize, worktrees: usize, limit: Duration) -> Cost {
    let pc = Pc::new();
    let runs: Vec<Run> = (0..worktrees)
        .map(|at| {
            let folder = pc.base.join(format!("tree-{at}"));
            std::fs::create_dir_all(folder.join(".git")).unwrap();
            Run {
                node: format!("node-{at}"),
                name: format!("agent {at}"),
                folder,
            }
        })
        .collect();
    let peak = Arc::new(AtomicUsize::new(0));
    let git = busy_git(pc.base.clone(), peak.clone(), limit, WORK);
    lock(&FAKE_GIT).push(git.clone());
    let began = Instant::now();
    std::thread::scope(|scope| {
        for _ in 0..terminals {
            scope.spawn(|| {
                let (approvals, db) = (&pc.approvals, &pc.db);
                waiting::look(
                    approvals,
                    db,
                    P,
                    &pc.project,
                    &pc.project,
                    Some(Program::Claude),
                )
            });
        }
        scope.spawn(|| folders::waiting_in(&pc.approvals, &pc.db, P, &pc.project, &runs));
    });
    let took = began.elapsed();
    lock(&FAKE_GIT).retain(|one| !Arc::ptr_eq(one, &git));
    Cost {
        git_calls: git.calls.load(Ordering::SeqCst),
        not_in_time: git.missed.load(Ordering::SeqCst),
        peak: peak.load(Ordering::SeqCst),
        took,
    }
}

#[test]
fn what_a_start_costs_in_git() {
    let cost = app_start(6, 12, LIMIT);
    eprintln!(
        "START 6 terminals and a list of 13 folders: {} git calls, {} looks not in time, {} at once at most, {:?}",
        cost.git_calls, cost.not_in_time, cost.peak, cost.took
    );
    // Before: 38 calls, 20 at once, 9 looks not in time.
    assert_eq!(cost.not_in_time, 0);
    assert!(cost.peak <= 6, "{} at once", cost.peak);
    assert!(cost.git_calls <= 30, "{} calls", cost.git_calls);
}

#[test]
fn a_look_waiting_for_its_turn_is_not_git_being_slow() {
    // Thirteen folders, two at a time: all of it takes far longer than the limit, each look alone well within it.
    let limit = Duration::from_millis(1000);
    let cost = app_start(0, 12, limit);
    assert_eq!(cost.not_in_time, 0);
    assert!(cost.took > limit, "{:?}", cost.took);
}

#[test]
fn a_git_that_does_not_answer_stays_not_known_for_everyone_who_shares_the_look() {
    let pc = Pc::new();
    pc.put("a/.claude/skills/one/SKILL.md", "x");
    let peak = Arc::new(AtomicUsize::new(0));
    // A git that never answers in time.
    let hung = Duration::from_secs(3600);
    let git = busy_git(pc.base.clone(), peak, Duration::from_millis(200), hung);
    lock(&FAKE_GIT).push(git.clone());
    let looked: Vec<_> = std::thread::scope(|scope| {
        let asked: Vec<_> = (0..5)
            .map(|_| {
                scope.spawn(|| {
                    let (approvals, db) = (&pc.approvals, &pc.db);
                    let at = Some(Program::Claude);
                    waiting::look(approvals, db, P, &pc.project, &pc.project, at).0
                })
            })
            .collect();
        asked.into_iter().map(|one| one.join().unwrap()).collect()
    });
    lock(&FAKE_GIT).retain(|one| !Arc::ptr_eq(one, &git));
    for waiting in looked {
        assert!(waiting.unanswered && !waiting.subfolders);
    }
    assert!(git.missed.load(Ordering::SeqCst) >= 1);
    // And it was asked for once or twice, not once for each of the five.
    assert!(git.calls.load(Ordering::SeqCst) <= 4);
}
