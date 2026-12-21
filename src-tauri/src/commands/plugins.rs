//! Settings › Plugins (`agents::plugins`): the list, the search and one change at a time, each the CLI's own command
//! run in the open project's folder. Only the page calls them: no agent has a tool that reaches here.

use std::io;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;

use tauri::State;

use super::notes::project_root;
use crate::agents::claude_settings::config_dir_for;
use crate::agents::codex_profile::codex_home;
use crate::agents::extras::{self, LISTING_WARM};
use crate::agents::plugins::{self, Action, Cli, Context, Outcome, PluginSearch, PluginsList, Ran};
use crate::db::Db;
use crate::error::{AppError, AppResult};
use crate::process::{hide_window, output_within};
use crate::pty::shell::which_locate;

const LIST_LIMIT: Duration = Duration::from_secs(60);
/// A cold `codex plugin list` fetches its marketplaces: 2 min 42 s was seen.
const CODEX_LIST_LIMIT: Duration = Duration::from_secs(240);
const CHANGE_LIMIT: Duration = Duration::from_secs(300);
/// A change clones a repository with nobody there to answer git.
const NO_PROMPT: [(&str, &str); 1] = [("GIT_TERMINAL_PROMPT", "0")];

/// What a command of the page is run with.
pub(super) struct Target {
    context: Context,
    /// The active account's profile folder, for Claude Code.
    profile: Option<PathBuf>,
}

impl Target {
    pub(super) fn new(
        db: &Db,
        cli: Cli,
        project_id: Option<String>,
        config_dir: Option<String>,
    ) -> AppResult<Target> {
        let project = project_id.map(|id| project_root(db, &id)).transpose()?;
        let profile = match (cli, config_dir) {
            (Cli::Claude, Some(dir)) => Some(crate::accounts::checked_dir(&dir)?),
            _ => None,
        };
        let home = match cli {
            Cli::Claude => config_dir_for(profile.as_deref()),
            Cli::Codex => codex_home(),
        }
        .ok_or_else(|| AppError::NotFound("This PC has no home folder to read.".into()))?;
        Ok(Target {
            context: Context {
                cli,
                in_project: project.is_some(),
                cwd: project.unwrap_or_else(std::env::temp_dir),
                home,
            },
            profile,
        })
    }

    fn binary(&self) -> AppResult<PathBuf> {
        let (name, title) = match self.context.cli {
            Cli::Claude => ("claude", "Claude Code"),
            Cli::Codex => ("codex", "Codex"),
        };
        which_locate(name).ok_or_else(|| AppError::NotFound(format!("{title} is not installed.")))
    }

    fn call(
        &self,
        binary: &Path,
        args: &[String],
        limit: Duration,
        env: &[(&str, &str)],
    ) -> io::Result<Ran> {
        let mut command = Command::new(binary);
        command
            .args(args)
            .current_dir(&self.context.cwd)
            .envs(env.iter().copied());
        if let Some(profile) = &self.profile {
            command.env("CLAUDE_CONFIG_DIR", profile);
        }
        let output = output_within(hide_window(&mut command), limit)?;
        Ok(Ran {
            ok: output.status.success(),
            stdout: String::from_utf8_lossy(&output.stdout).into_owned(),
            stderr: String::from_utf8_lossy(&output.stderr).into_owned(),
        })
    }

    /// One change, on the calling thread.
    pub(super) fn change(&self, action: &Action) -> AppResult<Outcome> {
        let binary = self.binary()?;
        let runner = |args: &[String]| self.call(&binary, args, CHANGE_LIMIT, &NO_PROMPT);
        let outcome = plugins::run(&self.context, action, &runner);
        // Done or not, Codex may have changed what its kept listings said.
        if self.context.cli == Cli::Codex {
            extras::forget_listings();
        }
        outcome
    }

    /// A listing's command. Codex's are kept a while and shared with a sub-agent's launch: a cold one is slow.
    fn read(&self, binary: &Path, args: &[String]) -> io::Result<Ran> {
        if self.context.cli == Cli::Claude {
            return self.call(binary, args, LIST_LIMIT, &[]);
        }
        let args: Vec<&str> = args.iter().map(String::as_str).collect();
        let listed = extras::run_cached_within(
            binary,
            &args,
            &self.context.cwd,
            LISTING_WARM,
            CODEX_LIST_LIMIT,
        );
        match listed {
            Ok(stdout) => Ok(Ran {
                ok: true,
                stdout,
                stderr: String::new(),
            }),
            // Codex ran and refused: the error is what it printed.
            Err(err) if err.kind() == io::ErrorKind::Other => Ok(Ran {
                ok: false,
                stdout: String::new(),
                stderr: err.to_string(),
            }),
            Err(err) => Err(err),
        }
    }
}

pub(super) async fn on_a_thread<T: Send + 'static>(
    work: impl FnOnce() -> AppResult<T> + Send + 'static,
) -> AppResult<T> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|err| AppError::Io(io::Error::other(err.to_string())))?
}

#[tauri::command]
pub async fn plugins_list(
    db: State<'_, Db>,
    cli: Cli,
    project_id: Option<String>,
    config_dir: Option<String>,
) -> AppResult<PluginsList> {
    let target = Target::new(&db, cli, project_id, config_dir)?;
    on_a_thread(move || {
        let binary = target.binary()?;
        plugins::list(&target.context, &|args: &[String]| {
            target.read(&binary, args)
        })
    })
    .await
}

#[tauri::command]
pub async fn plugins_search(
    db: State<'_, Db>,
    cli: Cli,
    project_id: Option<String>,
    config_dir: Option<String>,
    query: String,
    marketplace: Option<String>,
) -> AppResult<PluginSearch> {
    let target = Target::new(&db, cli, project_id, config_dir)?;
    on_a_thread(move || {
        let binary = target.binary()?;
        let runner = |args: &[String]| target.read(&binary, args);
        plugins::search(&target.context, &runner, &query, marketplace.as_deref())
    })
    .await
}

/// One change, on the user's click.
#[tauri::command]
pub async fn plugins_run(
    db: State<'_, Db>,
    cli: Cli,
    project_id: Option<String>,
    config_dir: Option<String>,
    action: Action,
) -> AppResult<Outcome> {
    let target = Target::new(&db, cli, project_id, config_dir)?;
    on_a_thread(move || target.change(&action)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A stand-in for a CLI that prints its profile folder and git's prompt setting, then fails.
    fn fake_cli(dir: &Path) -> PathBuf {
        #[cfg(windows)]
        {
            let path = dir.join("claude.cmd");
            std::fs::write(
                &path,
                "@echo off\r\necho %CLAUDE_CONFIG_DIR%#%GIT_TERMINAL_PROMPT%#%2\r\necho why 1>&2\r\nexit /b 1\r\n",
            )
            .unwrap();
            path
        }
        #[cfg(not(windows))]
        {
            use std::os::unix::fs::PermissionsExt;
            let path = dir.join("claude");
            std::fs::write(
                &path,
                "#!/bin/sh\necho \"$CLAUDE_CONFIG_DIR#$GIT_TERMINAL_PROMPT#$2\"\necho why >&2\nexit 1\n",
            )
            .unwrap();
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
            path
        }
    }

    #[test]
    fn a_failed_command_keeps_what_it_printed_and_ran_under_the_profile() {
        let dir = tempfile::tempdir().unwrap();
        let profile = dir.path().join("profile");
        let target = Target {
            context: Context {
                cli: Cli::Claude,
                cwd: dir.path().to_path_buf(),
                in_project: true,
                home: profile.clone(),
            },
            profile: Some(profile.clone()),
        };
        let args = ["plugin".to_string(), "list".to_string()];
        let ran = target
            .call(&fake_cli(dir.path()), &args, LIST_LIMIT, &NO_PROMPT)
            .unwrap();
        assert!(!ran.ok);
        assert_eq!(ran.stdout.trim(), format!("{}#0#list", profile.display()));
        assert_eq!(ran.stderr.trim(), "why");
    }
}
