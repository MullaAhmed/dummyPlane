use std::path::Path;

use crate::error::{AppError, AppResult};
use crate::git::{self, GitStatus, Worktree};

/// Branch and changed-file count of the project folder.
#[tauri::command]
pub async fn git_status(path: String) -> AppResult<Option<GitStatus>> {
    tauri::async_runtime::spawn_blocking(move || git::status(Path::new(&path)))
        .await
        .map_err(|err| AppError::Io(std::io::Error::other(err.to_string())))
}

/// The worktree an agent works in, and its branch: what its foot shows.
#[tauri::command]
pub async fn git_worktree(path: String) -> AppResult<Option<Worktree>> {
    tauri::async_runtime::spawn_blocking(move || git::worktree(Path::new(&path)))
        .await
        .map_err(|err| AppError::Io(std::io::Error::other(err.to_string())))
}
