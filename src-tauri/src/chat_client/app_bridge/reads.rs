//! What a browser may read, a command of the app's to each arm, called as the function it is: no command is ever run by
//! its name. The arguments are typed here, not passed on: a place comes out by `Known::open` alone, and one the app's own
//! window gives that a browser may not (another Claude account's folder) is refused.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::ipc::{InvokeResponseBody, IpcResponse, Response};
use tauri::{AppHandle, Manager, State};

use super::CallError;
use super::places::{self, Known, Place, Word};
use crate::agents::plugins::Cli;
use crate::commands::{
    self, agents, app, background, claude_sessions, engine_remove, full_auto, git, github, memory,
    mission, notes, output_image, plugins, project, pty, repo, review, skills, studio, tokens,
    workspace,
};
use crate::db::Db;
use crate::error::AppError;
use crate::pty::shell::Agent;
use crate::review::ChangedFile;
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
    EngineOnThisPc {},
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

/// A saved conversation of a known project's, and no other of this PC's.
fn session(known: &Known, id: &str) -> Option<crate::agents::claude_sessions::ClaudeSession> {
    claude_sessions::claude_session_info(id.to_string())
        .filter(|found| found.cwd.as_deref().is_some_and(|cwd| known.has(cwd)))
}

pub async fn run(app: &AppHandle, call: Call) -> Answered {
    let db = || -> State<'_, Db> { app.state() };
    // Looked up at each call: a project taken off the list is open no more.
    let known = || Known::of(&db()).map_err(CallError::from);
    let word = |w: Option<Word>| w.map(String::from);
    match call {
        Call::Ping {} => plain(commands::ping()),
        Call::Diagnostics {} => of(app::diagnostics(app.clone()).await),
        Call::TokenUsage {} => of(tokens::token_usage().await),
        Call::FullAutoState {} => plain(full_auto::full_auto_state()),
        Call::EngineOnThisPc {} => {
            plain(engine_remove::engine_on_this_pc(app.clone()).map_err(CallError::text)?)
        }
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
        Call::AgentNodes { project_id } => of(workspace::agent_nodes(db(), project_id).await),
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
            let cwd = known()?.open(&cwd)?;
            plain(claude_sessions::claude_sessions_list(Some(cwd), words, limit, engines).await)
        }

        Call::ListAgents {} => of(pty::list_agents().await),
        Call::ListShells {} => of(pty::list_shells().await),
        Call::ListOllamaModels {} => of(pty::list_ollama_models().await),
        Call::NpmAvailable {} => of(pty::npm_available().await),
        Call::AgentModels { agent, cwd } => {
            of(agents::agent_models(agent, known()?.open(&cwd)?).await)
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

        Call::StudioTree { project_id } => of(studio::studio_tree(db(), project_id).await),
        Call::StudioRead { project_id, path } => {
            of(studio::studio_read(db(), project_id, path).await)
        }
        Call::StudioVersion { project_id, path } => {
            of(studio::studio_version(db(), project_id, path).await)
        }
        Call::GitStatus { path } => of(git::git_status(known()?.open(&path)?).await),
        Call::GitWorktree { path } => of(git::git_worktree(known()?.open(&path)?).await),
        Call::RepoState { path } => of(repo::repo_state(known()?.open(&path)?).await),
        Call::RepoHistory { path } => of(repo::repo_history(known()?.open(&path)?).await),
        Call::RepoBranches { path } => of(repo::repo_branches(known()?.open(&path)?).await),
        Call::ReviewChanges { path, base } => {
            of(review::review_changes(known()?.open(&path)?, word(base)).await)
        }
        Call::ReviewFileDiff { path, file, base } => {
            of(review::review_file_diff(known()?.open(&path)?, file, word(base)).await)
        }
        Call::ReviewFiles { path } => of(review::review_files(known()?.open(&path)?).await),
        Call::ReviewReadFile { path, file } => {
            of(review::review_read_file(known()?.open(&path)?, file).await)
        }
        Call::ReviewDefaultBase { path } => {
            of(review::review_default_base(known()?.open(&path)?).await)
        }
        Call::GithubDetectRepo { path } => {
            of(github::github_detect_repo(known()?.open(&path)?).await)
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
            of(mission::mission_backlog(known()?.open(&project)?).await)
        }
        Call::MissionChecks { project } => {
            of(mission::mission_checks(known()?.open(&project)?).await)
        }
        Call::MissionLanding {
            project,
            worktree,
            base,
        } => {
            let known = known()?;
            let (project, worktree) = (known.open(&project)?, known.open(&worktree)?);
            of(mission::mission_landing(project, worktree, word(base)).await)
        }
        Call::WorktreeHasRust { folder } => {
            plain(mission::worktree_has_rust(known()?.open(&folder)?))
        }
        Call::WorktreeWarmStates { project, worktrees } => {
            let known = known()?;
            let (project, trees) = (known.open(&project)?, known.open_all(&worktrees)?);
            of(mission::worktree_warm_states(project, trees).await)
        }
        Call::WorktreesFolder { project } => {
            of(worktrees::worktrees_folder(known()?.open(&project)?).await)
        }
        Call::WorktreesSpace { project, fresh } => {
            of(worktrees::worktrees_space(app.clone(), known()?.open(&project)?, fresh).await)
        }
        Call::WorktreesBranches { project } => {
            of(worktrees::worktrees_branches(known()?.open(&project)?).await)
        }
        Call::WorktreesRebuildable { project, worktree } => {
            let known = known()?;
            let (project, worktree) = (known.open(&project)?, known.open(&worktree)?);
            of(worktrees::worktrees_rebuildable(project, worktree).await)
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
