//! Which repository git works in, said to it rather than found by it. For the app's own window git looks for itself, as in
//! a terminal. For a browser it may not: the repository is judged first, and git is given what was judged, on every call,
//! so that nothing changed since, and nothing read another way, leads it elsewhere.
//!
//! The judge goes with the work: from the call (`judged`), to the thread it runs on (`blocking`), to the threads that one
//! starts (`under`). `command` and `read_git` ask it; with none, git looks for itself.
//!
//! Told where to run, git no longer asks who owns the folder (`safe.directory`): a browser may read a repository of
//! another owner's that git refuses to the window. Its programs stay off all the same, and its files are still a known
//! project's.

use std::cell::RefCell;
use std::path::{Path, PathBuf};
use std::sync::Arc;

/// A repository's places, all judged.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Spot {
    /// Its git folder; a linked worktree's own.
    pub git: PathBuf,
    /// The one its worktrees share: the same as `git` in a main checkout.
    pub common: PathBuf,
    /// Where its files start.
    pub root: PathBuf,
}

pub(crate) trait Judge: Send + Sync {
    /// The repository around `dir`, or why git may not run there.
    fn spot(&self, dir: &Path) -> Result<Arc<Spot>, String>;
}

/// Lets git run nowhere: for work that has no business with it.
pub(crate) struct Nowhere;

impl Judge for Nowhere {
    fn spot(&self, _dir: &Path) -> Result<Arc<Spot>, String> {
        Err("git does not run for this call.".into())
    }
}

type Held = Option<Arc<dyn Judge>>;

thread_local! {
    static JUDGE: RefCell<Held> = const { RefCell::new(None) };
}

/// The judge of the work this thread does now, to hand to another thread (`under`).
pub(crate) fn current() -> Held {
    JUDGE.with_borrow(Clone::clone)
}

/// `work`, on this thread, with `judge` in place of the one there; that one comes back after it, a panic included.
pub(crate) fn under<T>(judge: Held, work: impl FnOnce() -> T) -> T {
    struct Back(Held);
    impl Drop for Back {
        fn drop(&mut self) {
            JUDGE.set(self.0.take());
        }
    }
    let _back = Back(JUDGE.replace(judge));
    work()
}

/// `work` with `judge`, on whichever thread it goes on.
pub(crate) async fn judged<F: Future>(judge: Arc<dyn Judge>, work: F) -> F::Output {
    let mut work = Box::pin(work);
    std::future::poll_fn(move |cx| under(Some(judge.clone()), || work.as_mut().poll(cx))).await
}

/// `spawn_blocking`, the judge going along. Any command that runs git goes off the async runtime by this one.
pub(crate) async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> T + Send + 'static,
) -> Result<T, tauri::Error> {
    let judge = current();
    tauri::async_runtime::spawn_blocking(move || under(judge, work)).await
}

/// What git is told of the repository around `dir`: nothing when it looks for itself.
pub(super) fn places(dir: &Path) -> Result<Vec<(&'static str, PathBuf)>, String> {
    let Some(judge) = current() else {
        return Ok(Vec::new());
    };
    let spot = judge.spot(dir)?;
    Ok(vec![
        ("GIT_DIR", spot.git.clone()),
        ("GIT_COMMON_DIR", spot.common.clone()),
        ("GIT_WORK_TREE", spot.root.clone()),
    ])
}

#[cfg(test)]
mod tests {
    use super::*;

    struct One(Arc<Spot>);

    impl Judge for One {
        fn spot(&self, _dir: &Path) -> Result<Arc<Spot>, String> {
            Ok(self.0.clone())
        }
    }

    fn one(name: &str) -> Arc<dyn Judge> {
        let at = PathBuf::from(name);
        Arc::new(One(Arc::new(Spot {
            git: at.clone(),
            common: at.clone(),
            root: at,
        })))
    }

    fn here() -> Option<PathBuf> {
        let places = places(Path::new("x")).unwrap();
        places.first().map(|(_, at)| at.clone())
    }

    #[test]
    fn the_judge_goes_with_the_work_and_no_further() {
        assert_eq!(here(), None);
        let seen = tauri::async_runtime::block_on(judged(one("a"), async {
            let first = here();
            let threads = blocking(|| {
                let parallel = crate::worktrees::safe::in_parallel(&[1, 2, 3], |_| here());
                (here(), parallel)
            });
            let threads = threads.await.unwrap();
            let inner = judged(one("b"), blocking(here)).await.unwrap();
            (first, threads, inner, here())
        }));
        let (a, b) = (Some(PathBuf::from("a")), Some(PathBuf::from("b")));
        assert_eq!(
            seen,
            (a.clone(), (a.clone(), vec![a.clone(); 3]), b, a.clone())
        );
        assert_eq!(here(), None);
        let broke = std::panic::catch_unwind(|| under(Some(one("a")), || panic!("x")));
        assert!(broke.is_err() && here().is_none());
        assert!(under(Some(Arc::new(Nowhere)), || places(Path::new("x"))).is_err());
    }

    /// A command that left the runtime by another way would lose its judge, and git would look for itself.
    #[test]
    fn every_command_that_runs_git_takes_its_judge_along() {
        let source = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
        for file in [
            "commands/git.rs",
            "commands/github.rs",
            "commands/mission.rs",
            "commands/notes.rs",
            "commands/repo.rs",
            "commands/review.rs",
            "commands/studio.rs",
            "worktrees/commands.rs",
        ] {
            let text = std::fs::read_to_string(source.join(file)).unwrap();
            assert!(text.contains("judged::blocking("), "{file}");
            assert!(!text.contains("spawn_blocking("), "{file}");
        }
    }
}
