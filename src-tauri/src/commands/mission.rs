use std::path::Path;

use crate::error::{AppError, AppResult};
use crate::git::judged;
use crate::mission::{
    self, AgentBranch, Cleanup, HeldOpen, LandOutcome, Landing, Leftovers, LeftoversChosen, Made,
    MergeReport, Probe, ProbeAgent, Selection, SharedCommit, Worktree,
};
use crate::power::KeepAwake;
use crate::tickets::{self, ProjectChecks};

/// Git can take seconds on a large repository: off the async runtime.
async fn blocking<T: Send + 'static>(
    job: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> AppResult<T> {
    judged::blocking(job)
        .await
        .map_err(|err| AppError::Io(std::io::Error::other(err.to_string())))?
        .map_err(|err| {
            // In the log a tester sends.
            log::warn!("mission: {err}");
            AppError::InvalidInput(err)
        })
}

/// The mission's branch and worktree.
#[tauri::command]
pub async fn mission_prepare(project: String, name: String) -> AppResult<Worktree> {
    blocking(move || mission::prepare(Path::new(&project), &name)).await
}

/// The worktree an agent asks for (`make_worktree`), in the one folder of its project's: `folder` is the agent's own.
#[tauri::command]
pub async fn worktree_make(
    folder: String,
    node_id: String,
    name: String,
    branch: Option<String>,
    base: Option<String>,
    rust: Option<bool>,
) -> AppResult<Made> {
    blocking(move || {
        mission::make(
            Path::new(&folder),
            &node_id,
            &name,
            branch.as_deref(),
            base.as_deref(),
            rust.unwrap_or(false),
        )
    })
    .await
}

/// `warm_worktree` and the page's "Copy build files": the compiled dependencies of a worktree of `folder`'s project,
/// copied, waited for a minute at most.
#[tauri::command]
pub async fn worktree_warm(
    folder: String,
    worktree: Option<String>,
) -> AppResult<mission::warm::Warm> {
    blocking(move || mission::warm_worktree(Path::new(&folder), worktree.as_deref())).await
}

/// At the app's start, for each project: what a copy cut short by the app's closing left in its `.warm`.
#[tauri::command]
pub async fn worktree_clear_left_parts(projects: Vec<String>) -> AppResult<()> {
    blocking(move || {
        for project in projects {
            if let Ok((root, _)) = crate::worktrees::safe::locate(Path::new(&project)) {
                mission::warm::clear_left_parts(&root);
            }
        }
        Ok::<_, String>(())
    })
    .await
}

/// Whether `folder` holds a cargo workspace (its root, or a folder directly in it): an agent of a worktree there is told
/// of `warm_worktree`.
#[tauri::command]
pub fn worktree_has_rust(folder: String) -> bool {
    mission::warm::has_rust(Path::new(&folder))
}

/// How the copy of each given worktree of `project` stands, none started: for the page's buttons.
#[tauri::command]
pub async fn worktree_warm_states(
    project: String,
    worktrees: Vec<String>,
) -> AppResult<Vec<mission::warm::Warm>> {
    blocking(move || {
        Ok::<_, String>(
            worktrees
                .iter()
                .map(
                    |one| match mission::own_worktree(Path::new(&project), Some(one)) {
                        Ok((root, _, path)) => mission::warm::peek(&root, &path),
                        Err(why) => mission::warm::Warm::NotCopied { why },
                    },
                )
                .collect(),
        )
    })
    .await
}

/// `selection`: the skills and subagents of the agent's preset, the only ones its worktree takes of the project's
/// `.claude`; none, all of them.
#[tauri::command]
pub async fn mission_add_agent(
    project: String,
    mission: String,
    agent: String,
    selection: Option<Selection>,
) -> AppResult<Worktree> {
    blocking(move || mission::add_agent(Path::new(&project), &mission, &agent, selection.as_ref()))
        .await
}

/// `mission` and `agent` are the worktrees' paths; `message`, the squash's commit message; `since`, the head the
/// agent's last merge took in.
#[tauri::command]
pub async fn mission_merge(
    mission: String,
    agent: String,
    branch: String,
    message: String,
    since: Option<String>,
) -> AppResult<MergeReport> {
    blocking(move || {
        mission::merge_agent(
            Path::new(&mission),
            Path::new(&agent),
            &branch,
            &message,
            since.as_deref(),
        )
    })
    .await
}

/// `mission` and `agent` are the worktrees' paths; `since`, the head the agent's last merge took in: its worktree is
/// brought up to the mission's branch before its lane's next task, when all of its branch is in.
#[tauri::command]
pub async fn mission_sync_agent(
    mission: String,
    agent: String,
    branch: String,
    since: Option<String>,
) -> AppResult<mission::Synced> {
    blocking(move || {
        mission::sync_agent(
            Path::new(&mission),
            Path::new(&agent),
            &branch,
            since.as_deref(),
        )
    })
    .await
}

/// What landing the mission would bring onto the user's branch, read-only: what the user is asked (`land`).
#[tauri::command]
pub async fn mission_landing(
    project: String,
    worktree: String,
    base: Option<String>,
) -> AppResult<Landing> {
    blocking(move || mission::landing(Path::new(&project), Path::new(&worktree), base.as_deref()))
        .await
}

/// The user's Land click, and only theirs: no tool of an agent reaches it.
#[tauri::command]
pub async fn mission_land(
    project: String,
    worktree: String,
    target: String,
    tip: String,
) -> AppResult<LandOutcome> {
    blocking(move || mission::land(Path::new(&project), Path::new(&worktree), &target, &tip)).await
}

/// What a merge reads first of each agent (`mission::probe_agents`), all at once: `mission` is the mission's worktree.
#[tauri::command]
pub async fn mission_probe(
    mission: String,
    agents: Vec<ProbeAgent>,
) -> AppResult<Vec<Option<Probe>>> {
    blocking(move || mission::probe_agents(Path::new(&mission), &agents)).await
}

/// Commits what a shared worktree holds on its own branch `branch`, as `message`, for the merge that follows: `worktree`
/// is its path. Never an empty commit, never an `.env*` (`mission::commit_shared`).
#[tauri::command]
pub async fn mission_commit_shared(
    worktree: String,
    branch: String,
    message: String,
) -> AppResult<SharedCommit> {
    blocking(move || mission::commit_shared(Path::new(&worktree), &branch, &message)).await
}

/// The project's `BACKLOG.md`.
#[tauri::command]
pub async fn mission_backlog(project: String) -> AppResult<String> {
    blocking(move || tickets::backlog(Path::new(&project))).await
}

/// The open issues with a label, as `gh` gives them.
#[tauri::command]
pub async fn mission_issues(project: String, label: String) -> AppResult<String> {
    blocking(move || tickets::github_issues(Path::new(&project), &label)).await
}

/// What the Overnight run dialog shows before the user leaves.
#[tauri::command]
pub async fn mission_checks(project: String) -> AppResult<ProjectChecks> {
    blocking(move || Ok(tickets::checks(Path::new(&project)))).await
}

/// Held while an overnight mission runs.
#[tauri::command]
pub fn set_keep_awake(awake: tauri::State<'_, KeepAwake>, on: bool) {
    awake.set(on);
}

/// An agent whose work is squashed into the mission's cleans up after itself: its worktree, then its branch while it
/// is still what the squash took in. What git refuses is kept, with why.
#[tauri::command]
pub async fn mission_remove_agent(
    project: String,
    mission: String,
    agent: AgentBranch,
) -> AppResult<Cleanup> {
    blocking(move || mission::remove_agent(Path::new(&project), &mission, &agent)).await
}

/// A launch that failed: what it created goes (final review H2).
#[tauri::command]
pub async fn mission_discard(project: String, trees: Vec<Worktree>) -> AppResult<Cleanup> {
    blocking(move || mission::discard(Path::new(&project), &trees)).await
}

/// « Nettoyer la mission »: never loses work (`mission::cleanup`). `base`, the user's branch the mission started from;
/// `open`, the terminals left open, whose worktrees stay.
#[tauri::command]
pub async fn mission_cleanup(
    project: String,
    mission: String,
    agents: Vec<AgentBranch>,
    base: Option<String>,
    open: Option<Vec<HeldOpen>>,
) -> AppResult<Cleanup> {
    blocking(move || {
        mission::cleanup(
            Path::new(&project),
            &mission,
            &agents,
            base.as_deref(),
            &open.unwrap_or_default(),
        )
    })
    .await
}

/// What "Clean up leftovers" would do in the project, read only (`mission::leftovers`): what the user is asked.
/// `live`, the slugs of the missions a Fleet still holds; `open`, every terminal's folder.
#[tauri::command]
pub async fn mission_leftovers(
    project: String,
    live: Vec<String>,
    open: Vec<HeldOpen>,
) -> AppResult<Leftovers> {
    blocking(move || mission::leftovers(Path::new(&project), &live, &open)).await
}

/// The user's "Clean up" click on the leftovers, and only theirs: no tool of an agent reaches it.
#[tauri::command]
pub async fn mission_clean_leftovers(
    project: String,
    live: Vec<String>,
    open: Vec<HeldOpen>,
    chosen: LeftoversChosen,
) -> AppResult<Cleanup> {
    blocking(move || mission::clean_leftovers(Path::new(&project), &live, &open, &chosen)).await
}
