//! What a browser may read, a command of the app's to each arm, called as the function it is: no command is ever run by
//! its name. The arguments are typed here, not passed on: a place comes out by `Known::open` alone, and one the app's own
//! window gives that a browser may not (another Claude account's folder) is refused.

use std::path::PathBuf;
use std::sync::{Arc, LazyLock};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::async_runtime::Mutex;
use tauri::ipc::{InvokeResponseBody, IpcResponse, Response};
use tauri::{AppHandle, Manager, State};

use super::changes;
use super::places::{self, Known, Place, Word, is_shut, outside};
use super::repos::{Repo, names};
use super::{Asked, CallError};
use crate::agents::plugins::Cli;
use crate::commands::{
    self, agents, app, background, claude_sessions, full_auto, git, github, memory, mission, notes,
    output_image, plugins, project, pty, repo, review, skills, studio, tokens, workspace,
};
use crate::db::Db;
use crate::error::AppError;
use crate::git::judged;
use crate::pty::shell::Agent;
use crate::repo::RepoState;
use crate::review::ChangedFile;
use crate::studio::OpenedFile;
use crate::worktrees::commands as worktrees;

/// A read as a browser asks it, its arguments by the names the app's own page gives them.
#[derive(Debug, Deserialize)]
#[serde(
    tag = "command",
    content = "args",
    rename_all = "snake_case",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum Call {
    Ping {},
    Diagnostics {},
    TokenUsage {},
    FullAutoState {},
    ReadBackground {
        name: String,
    },
    ReadOutputImage {
        path: Place,
    },

    ListProjects {},
    ListWorkspaces {
        project_id: String,
    },
    ListClosedWorkspaces {
        project_id: String,
    },
    ProjectsOfNodes {
        node_ids: Vec<String>,
    },
    AgentNodes {
        project_id: String,
    },
    GetSetting {
        key: String,
    },
    AgentActivitySnapshot {},
    AgentUnheardSnapshot {},
    SubagentSnapshot {},
    PtyList {},
    GetScrollback {
        node_id: String,
    },
    AgentProcessSnapshot {},
    AgentProcesses {
        node_id: String,
    },
    ClaudeSessionLive {
        session_id: String,
    },
    ClaudeSessionInfo {
        session_id: String,
    },
    ClaudeSessionTurns {
        session_id: String,
        since: String,
    },
    ClaudeSessionsList {
        cwd: Place,
        words: Option<String>,
        limit: Option<usize>,
        engines: Option<bool>,
    },

    ListAgents {},
    ListShells {},
    ListOllamaModels {},
    NpmAvailable {},
    AgentModels {
        agent: Agent,
        cwd: Place,
    },
    ClaudeExtensions {
        cwd: Place,
        config_dir: OwnAccount,
    },
    ClaudeLaunchDefaults {
        cwd: Place,
        config_dir: OwnAccount,
    },
    ClaudeHooksOffBy {
        project: Place,
    },
    SubagentExtras {
        agent: Agent,
        cwd: Place,
        config_dir: OwnAccount,
    },
    GeminiExtensionLinked {},
    PluginsList {
        cli: Cli,
        project_id: Option<String>,
        config_dir: OwnAccount,
    },
    PluginsSearch {
        cli: Cli,
        project_id: Option<String>,
        config_dir: OwnAccount,
        query: Word,
        marketplace: Option<Word>,
    },

    StudioTree {
        project_id: String,
    },
    StudioRead {
        project_id: String,
        path: String,
    },
    StudioVersion {
        project_id: String,
        path: String,
    },
    GitStatus {
        path: Place,
    },
    GitWorktree {
        path: Place,
    },
    RepoState {
        path: Place,
    },
    RepoHistory {
        path: Place,
    },
    RepoBranches {
        path: Place,
    },
    ReviewChanges {
        path: Place,
        base: Option<Word>,
    },
    ReviewFileDiff {
        path: Place,
        file: ChangedFile,
        base: Option<Word>,
    },
    ReviewFiles {
        path: Place,
    },
    ReviewReadFile {
        path: Place,
        file: String,
    },
    ReviewDefaultBase {
        path: Place,
    },
    GithubDetectRepo {
        path: Place,
    },

    MemoryInstructions {
        project_id: String,
    },
    MemoryInstructionsVersion {
        project_id: String,
    },
    MemoryLearned {
        project_id: String,
    },
    NotesAll {
        project_id: String,
    },
    NotesRead {
        project_id: String,
        name: String,
    },
    NotesVersion {
        project_id: String,
        name: String,
    },
    SkillsList {
        project_id: String,
    },
    SkillsRead {
        project_id: String,
        source: String,
        name: String,
    },

    MissionBacklog {
        project: Place,
    },
    MissionChecks {
        project: Place,
    },
    MissionLanding {
        project: Place,
        worktree: Place,
        base: Option<Word>,
    },
    WorktreeHasRust {
        folder: Place,
    },
    WorktreeWarmStates {
        project: Place,
        worktrees: Vec<Place>,
    },
    WorktreesFolder {
        project: Place,
    },
    WorktreesSpace {
        project: Place,
        fresh: bool,
    },
    WorktreesBranches {
        project: Place,
    },
    WorktreesRebuildable {
        project: Place,
        worktree: Place,
    },
    WorktreesProjectFile {
        project: Place,
    },
    WorktreesSetupCommands {
        project: Place,
    },
    WorktreesCleanupAvailable {},
    WorktreesCleanupRules {},
}

/// Where the app's page names another Claude account's folder: none, from a browser.
type OwnAccount = Option<Nobody>;

#[derive(Debug, Deserialize)]
pub enum Nobody {}

#[derive(Debug, PartialEq)]
pub enum Answer {
    Value(Value),
    Bytes(Vec<u8>),
}

type Answered = Result<Answer, CallError>;

fn plain(value: impl Serialize) -> Answered {
    serde_json::to_value(value)
        .map(Answer::Value)
        .map_err(|err| CallError::text(err.to_string()))
}

fn of<T: Serialize>(answer: Result<T, AppError>) -> Answered {
    plain(answer?)
}

fn bytes(answer: Result<Response, AppError>) -> Answered {
    match answer?.body() {
        Ok(InvokeResponseBody::Raw(bytes)) => Ok(Answer::Bytes(bytes)),
        Ok(InvokeResponseBody::Json(text)) => serde_json::from_str(&text)
            .map(Answer::Value)
            .map_err(|err| CallError::text(err.to_string())),
        Err(err) => Err(CallError::text(err.to_string())),
    }
}

/// A project's file as a browser reads it.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct BrowserFile {
    #[serde(flatten)]
    opened: OpenedFile,
    /// It sets up the agents: it is changed at the PC alone (`changes`).
    at_pc: bool,
}

/// `repo_state` as a browser has it.
#[derive(Serialize)]
struct BrowserState {
    #[serde(flatten)]
    state: RepoState,
    /// The repository is larger than the project: it is changed at the PC alone (`changes`).
    above: bool,
}

/// The rows of a project's agents, without the command a custom one runs: it may hold a key.
fn without_commands(mut rows: Vec<crate::db::nodes::AgentNode>) -> Result<Answer, CallError> {
    for row in &mut rows {
        let Ok(mut payload) = serde_json::from_str::<Value>(&row.payload_json) else {
            row.payload_json = "{}".into();
            continue;
        };
        if payload.get("command").is_some() {
            payload["command"] = "".into();
        }
        row.payload_json = payload.to_string();
    }
    plain(rows)
}

/// The repository around a browser's folder, looked at off the async runtime.
async fn repo_at(known: Known, place: Place) -> Result<Repo, CallError> {
    off(move || Repo::of(known, &place)).await?
}

/// Off the async runtime: it reads the disk.
pub(super) async fn off<T: Send + 'static>(
    work: impl FnOnce() -> T + Send + 'static,
) -> Result<T, CallError> {
    judged::blocking(work)
        .await
        .map_err(|err| CallError::text(err.to_string()))
}

/// Where a file of a project's really is, by its path from the project's folder: none when it is not there. Its folder is
/// judged first.
pub(super) fn project_file(
    known: &Known,
    db: &Db,
    project: &str,
    path: &str,
) -> Result<Option<PathBuf>, CallError> {
    let root = studio::project_root(db, project)?;
    if names(path).iter().any(|name| name == "..") || is_shut(&names(path)) {
        return Err(outside());
    }
    let file = root.join(path);
    let folder = file.parent().ok_or_else(outside)?;
    if folder.symlink_metadata().is_err() {
        return Ok(None);
    }
    let folder = PathBuf::from(known.open_path(folder)?);
    let there = folder.join(file.file_name().ok_or_else(outside)?);
    if there.symlink_metadata().is_err() {
        return Ok(None);
    }
    known.open_path(&there).map(|real| Some(real.into()))
}

/// The reads that keep the PC busy: one at a time of each, whoever asks.
fn turn_of(call: &Call) -> Option<&'static Mutex<()>> {
    static TURNS: LazyLock<[Mutex<()>; 12]> = LazyLock::new(Default::default);
    let at = match call {
        Call::ReviewChanges { .. } => 0,
        Call::ReviewFiles { .. } => 1,
        Call::ReviewFileDiff { .. } => 2,
        Call::RepoState { .. } => 3,
        Call::RepoHistory { .. } => 4,
        Call::StudioTree { .. } => 5,
        Call::ClaudeSessionsList { .. } => 6,
        Call::ClaudeSessionTurns { .. } => 7,
        Call::WorktreesSpace { .. } => 8,
        Call::WorktreesBranches { .. } | Call::WorktreesRebuildable { .. } => 9,
        Call::PluginsList { .. } | Call::PluginsSearch { .. } | Call::SubagentExtras { .. } => 10,
        Call::TokenUsage {} | Call::Diagnostics {} => 11,
        _ => return None,
    };
    Some(&TURNS[at])
}

/// Runs `call` for `asked`, in its turn. A page that left while it waited is not worked for.
pub async fn answer(app: &AppHandle, call: Call, asked: Asked) {
    let _turn = match turn_of(&call) {
        Some(turn) => Some(turn.lock().await),
        None => None,
    };
    if !asked.gone() {
        // Git runs for a repository that was judged alone (`Repo::run`), and for no other call.
        asked.answer(judged::judged(Arc::new(judged::Nowhere), run(app, call)).await);
    }
}

/// A saved conversation of a known project's, and no other of this PC's.
fn session(known: &Known, id: &str) -> Option<crate::agents::claude_sessions::ClaudeSession> {
    claude_sessions::claude_session_info(id.to_string())
        .filter(|found| found.cwd.as_deref().is_some_and(|cwd| known.has(cwd)))
}

async fn run(app: &AppHandle, call: Call) -> Answered {
    let db = || -> State<'_, Db> { app.state() };
    // Looked up at each call: a project taken off the list is open no more.
    let known = || Known::of(&db()).map_err(CallError::from);
    let word = |w: Option<Word>| w.map(String::from);
    match call {
        Call::Ping {} => plain(commands::ping()),
        Call::Diagnostics {} => of(app::diagnostics(app.clone()).await),
        Call::TokenUsage {} => of(tokens::token_usage().await),
        Call::FullAutoState {} => plain(full_auto::full_auto_state()),
        Call::ReadBackground { name } => {
            bytes(background::read_background(app.clone(), name).await)
        }
        Call::ReadOutputImage { path } => {
            bytes(output_image::read_output_image(known()?.open(&path)?).await)
        }

        Call::ListProjects {} => of(project::list_projects(db(), app.state(), app.state()).await),
        Call::ListWorkspaces { project_id } => {
            of(workspace::list_workspaces(db(), project_id).await)
        }
        Call::ListClosedWorkspaces { project_id } => {
            of(workspace::list_closed_workspaces(db(), project_id).await)
        }
        Call::ProjectsOfNodes { node_ids } => {
            of(workspace::projects_of_nodes(db(), node_ids).await)
        }
        Call::AgentNodes { project_id } => {
            without_commands(workspace::agent_nodes(db(), project_id).await?)
        }
        Call::GetSetting { key } => of(workspace::get_setting(db(), places::setting(key)?).await),
        Call::AgentActivitySnapshot {} => of(agents::agent_activity_snapshot(app.state()).await),
        Call::AgentUnheardSnapshot {} => of(agents::agent_unheard_snapshot(app.state()).await),
        Call::SubagentSnapshot {} => of(agents::subagent_snapshot(app.state()).await),
        Call::PtyList {} => of(pty::pty_list(app.state()).await),
        Call::GetScrollback { node_id } => {
            bytes(pty::get_scrollback(app.state(), db(), node_id).await)
        }
        Call::AgentProcessSnapshot {} => of(pty::agent_process_snapshot(app.state()).await),
        Call::AgentProcesses { node_id } => of(pty::agent_processes(app.clone(), node_id).await),
        Call::ClaudeSessionLive { session_id } => {
            plain(claude_sessions::claude_session_live(session_id).await)
        }
        Call::ClaudeSessionInfo { session_id } => plain(session(&known()?, &session_id)),
        Call::ClaudeSessionTurns { session_id, since } => match session(&known()?, &session_id) {
            Some(_) => plain(claude_sessions::claude_session_turns(session_id, since).await),
            None => plain(()),
        },
        Call::ClaudeSessionsList {
            cwd,
            words,
            limit,
            engines,
        } => {
            let known = known()?;
            let cwd = known.open(&cwd)?;
            // Claude names a folder's sessions by its path with every sign made a dash: another project's may share it.
            let keep = move |cwd: &str| known.has(cwd);
            plain(
                claude_sessions::sessions_kept(Some(cwd), words, limit, engines, Some(keep)).await,
            )
        }

        Call::ListAgents {} => of(pty::list_agents().await),
        Call::ListShells {} => of(pty::list_shells().await),
        Call::ListOllamaModels {} => of(pty::list_ollama_models().await),
        Call::NpmAvailable {} => of(pty::npm_available().await),
        Call::AgentModels { agent, cwd } => {
            // Claude's list is the model proxy's: no folder is read for it.
            let cwd = match agent {
                Agent::Claude => String::new(),
                _ => known()?.open(&cwd)?,
            };
            of(agents::agent_models(app.clone(), agent, cwd).await)
        }
        Call::ClaudeExtensions {
            cwd,
            config_dir: None,
        } => of(agents::claude_extensions(known()?.open(&cwd)?, None).await),
        Call::ClaudeLaunchDefaults {
            cwd,
            config_dir: None,
        } => of(agents::claude_launch_defaults(known()?.open(&cwd)?, None).await),
        Call::ClaudeHooksOffBy { project } => {
            of(agents::claude_hooks_off_by(known()?.open(&project)?.into()).await)
        }
        Call::SubagentExtras {
            agent,
            cwd,
            config_dir: None,
        } => of(agents::subagent_extras(agent, known()?.open(&cwd)?, None).await),
        Call::GeminiExtensionLinked {} => plain(agents::gemini_extension_linked()),
        Call::PluginsList {
            cli,
            project_id,
            config_dir: None,
        } => of(plugins::plugins_list(db(), cli, project_id, None).await),
        Call::PluginsSearch {
            cli,
            project_id,
            config_dir: None,
            query,
            marketplace,
        } => {
            let marketplace = word(marketplace);
            of(
                plugins::plugins_search(db(), cli, project_id, None, query.into(), marketplace)
                    .await,
            )
        }

        Call::StudioTree { project_id } => {
            let known = known()?;
            let root = studio::project_root(&db(), &project_id)?;
            let place = Place::from(root.as_path());
            let repo = repo_at(known, place).await?;
            let mut tree = repo.run(studio::studio_tree(db(), project_id)).await?;
            tree.entries.retain(|entry| !is_shut(&names(&entry.path)));
            plain(tree)
        }
        Call::StudioRead { project_id, path } => {
            let known = known()?;
            let file = project_file(&known, &db(), &project_id, &path)?.ok_or_else(outside)?;
            let root = changes::root_of(&known, &db(), &project_id)?;
            let at_pc = changes::is_at_the_pc(known, root, &path, file).await;
            let opened = studio::studio_read(db(), project_id, path).await?;
            plain(BrowserFile { opened, at_pc })
        }
        Call::StudioVersion { project_id, path } => {
            if project_file(&known()?, &db(), &project_id, &path)?.is_none() {
                return plain(None::<String>);
            }
            of(studio::studio_version(db(), project_id, path).await)
        }
        Call::GitStatus { path } => {
            let repo = repo_at(known()?, path).await?;
            of(repo.run(git::git_status(repo.dir.clone())).await)
        }
        Call::GitWorktree { path } => {
            let repo = repo_at(known()?, path).await?;
            of(repo.run(git::git_worktree(repo.dir.clone())).await)
        }
        Call::RepoState { path } => {
            let repo = repo_at(known()?, path).await?;
            plain(BrowserState {
                above: repo.reaches_above(),
                state: repo.state(repo.run(repo::repo_state(repo.dir.clone())).await?),
            })
        }
        Call::RepoHistory { path } => {
            let repo = repo_at(known()?, path).await?;
            of(repo.run(repo::repo_history(repo.dir.clone())).await)
        }
        Call::RepoBranches { path } => {
            let repo = repo_at(known()?, path).await?;
            of(repo.run(repo::repo_branches(repo.dir.clone())).await)
        }
        Call::ReviewChanges { path, base } => {
            let repo = repo_at(known()?, path).await?;
            plain(
                repo.changes(
                    repo.run(review::review_changes(repo.dir.clone(), word(base)))
                        .await?,
                ),
            )
        }
        Call::ReviewFileDiff { path, file, base } => {
            let repo = repo_at(known()?, path).await?;
            repo.change(&file)?;
            of(repo
                .run(review::review_file_diff(repo.dir.clone(), file, word(base)))
                .await)
        }
        Call::ReviewFiles { path } => {
            let repo = repo_at(known()?, path).await?;
            plain(repo.list(repo.run(review::review_files(repo.dir.clone())).await?))
        }
        Call::ReviewReadFile { path, file } => {
            let repo = repo_at(known()?, path).await?;
            plain(off(move || repo.read(&file)).await??)
        }
        Call::ReviewDefaultBase { path } => {
            let repo = repo_at(known()?, path).await?;
            of(repo
                .run(review::review_default_base(repo.dir.clone()))
                .await)
        }
        Call::GithubDetectRepo { path } => {
            let repo = repo_at(known()?, path).await?;
            of(repo.run(github::github_detect_repo(repo.dir.clone())).await)
        }

        Call::MemoryInstructions { project_id } => {
            of(memory::memory_instructions(db(), project_id).await)
        }
        Call::MemoryInstructionsVersion { project_id } => {
            of(memory::memory_instructions_version(db(), project_id).await)
        }
        Call::MemoryLearned { project_id } => of(memory::memory_learned(db(), project_id).await),
        Call::NotesAll { project_id } => of(notes::notes_all(db(), project_id).await),
        Call::NotesRead { project_id, name } => of(notes::notes_read(db(), project_id, name).await),
        Call::NotesVersion { project_id, name } => {
            of(notes::notes_version(db(), project_id, name).await)
        }
        Call::SkillsList { project_id } => of(skills::skills_list(db(), project_id).await),
        Call::SkillsRead {
            project_id,
            source,
            name,
        } => of(skills::skills_read(db(), project_id, source, name).await),

        Call::MissionBacklog { project } => {
            let repo = repo_at(known()?, project).await?;
            of(repo.run(mission::mission_backlog(repo.dir.clone())).await)
        }
        Call::MissionChecks { project } => {
            let repo = repo_at(known()?, project).await?;
            of(repo.run(mission::mission_checks(repo.dir.clone())).await)
        }
        Call::MissionLanding {
            project,
            worktree,
            base,
        } => {
            let known = known()?;
            let repo = repo_at(known.clone(), project).await?;
            let worktree = known.open(&worktree)?;
            let landing = mission::mission_landing(repo.dir.clone(), worktree, word(base));
            of(repo.run(landing).await)
        }
        Call::WorktreeHasRust { folder } => {
            plain(mission::worktree_has_rust(known()?.open(&folder)?))
        }
        Call::WorktreeWarmStates { project, worktrees } => {
            let known = known()?;
            let trees = known.open_all(&worktrees)?;
            let repo = repo_at(known, project).await?;
            of(repo
                .run(mission::worktree_warm_states(repo.dir.clone(), trees))
                .await)
        }
        Call::WorktreesFolder { project } => {
            // The folder is told by the main checkout the project's `.git` names, which is judged first.
            let repo = repo_at(known()?, project).await?;
            of(worktrees::worktrees_folder(repo.dir).await)
        }
        Call::WorktreesSpace { project, fresh } => {
            let repo = repo_at(known()?, project).await?;
            of(repo
                .run(worktrees::worktrees_space(
                    app.clone(),
                    repo.dir.clone(),
                    fresh,
                ))
                .await)
        }
        Call::WorktreesBranches { project } => {
            let repo = repo_at(known()?, project).await?;
            of(repo
                .run(worktrees::worktrees_branches(repo.dir.clone()))
                .await)
        }
        Call::WorktreesRebuildable { project, worktree } => {
            let known = known()?;
            let worktree = known.open(&worktree)?;
            let repo = repo_at(known, project).await?;
            of(repo
                .run(worktrees::worktrees_rebuildable(repo.dir.clone(), worktree))
                .await)
        }
        Call::WorktreesProjectFile { project } => {
            of(worktrees::worktrees_project_file(known()?.open(&project)?).await)
        }
        Call::WorktreesSetupCommands { project } => {
            of(worktrees::worktrees_setup_commands(app.clone(), known()?.open(&project)?).await)
        }
        Call::WorktreesCleanupAvailable {} => plain(worktrees::worktrees_cleanup_available()),
        Call::WorktreesCleanupRules {} => {
            of(worktrees::worktrees_cleanup_rules(app.clone(), db()).await)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::nodes::AgentNode;
    use crate::db::projects;

    #[test]
    fn a_project_s_file_is_judged_before_it_is_looked_at() {
        let dir = tempfile::tempdir().unwrap();
        let app = dir.path().join("app");
        std::fs::create_dir_all(app.join("src")).unwrap();
        for file in ["app/src/a.rs", "app/.env", "app/key.pem", "out.txt"] {
            std::fs::write(dir.path().join(file), "x").unwrap();
        }
        let db = Db::open_in_memory().unwrap();
        let project = db
            .with(|conn| projects::create(conn, &app.to_string_lossy()))
            .unwrap();
        let known = Known::of(&db).unwrap();
        let there = |path: &str| {
            project_file(&known, &db, &project.id, path)
                .map(|file| file.is_some())
                .map_err(|e| e.kind)
        };
        assert_eq!(there("src/a.rs"), Ok(true));
        assert_eq!(there("src/gone.rs"), Ok(false));
        assert_eq!(there("gone/a.rs"), Ok(false));
        for shut in [
            ".env",
            "SRC/../.env",
            "key.pem",
            ".git/config",
            "../out.txt",
        ] {
            assert_eq!(there(shut), Err("outside"), "{shut}");
        }
    }

    #[test]
    fn a_custom_agent_s_command_stays_at_the_pc() {
        let row = |payload: &str| AgentNode {
            id: "n1".into(),
            workspace_id: "w1".into(),
            kind: "terminal".into(),
            payload_json: payload.into(),
        };
        let custom = r#"{"title":"Mine","agent":"custom","command":"tool --key SECRET"}"#;
        let answer = without_commands(vec![row(custom), row("SECRET {")]).unwrap();
        let Answer::Value(rows) = answer else {
            panic!("bytes");
        };
        let payload: Value =
            serde_json::from_str(rows[0]["payloadJson"].as_str().unwrap()).unwrap();
        assert_eq!(payload["title"], "Mine");
        assert_eq!(payload["command"], "");
        assert!(!rows.to_string().contains("SECRET"));
    }
}
