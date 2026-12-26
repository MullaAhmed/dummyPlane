use std::path::Path;

use crate::error::{AppError, AppResult};
use crate::git::judged;
use crate::repo::{self, LogEntry, RepoState};
use crate::review::ChangedFile;

/// git off the async runtime; its errors are readable text.
async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> AppResult<T> {
    judged::blocking(work)
        .await
        .map_err(|err| AppError::Io(std::io::Error::other(err.to_string())))?
        .map_err(AppError::InvalidInput)
}

/// Branch, push target and changes of the project's repository.
#[tauri::command]
pub async fn repo_state(path: String) -> AppResult<RepoState> {
    blocking(move || repo::state(Path::new(&path))).await
}

#[tauri::command]
pub async fn repo_history(path: String) -> AppResult<Vec<LogEntry>> {
    blocking(move || repo::history(Path::new(&path))).await
}

/// Commits exactly `files`; the new commit's short hash.
#[tauri::command]
pub async fn repo_commit(
    path: String,
    files: Vec<ChangedFile>,
    message: String,
) -> AppResult<String> {
    blocking(move || repo::commit(Path::new(&path), &files, &message)).await
}

/// After the window's confirmation; refused if the file changed since.
#[tauri::command]
pub async fn repo_discard(path: String, file: ChangedFile, stamp: String) -> AppResult<()> {
    blocking(move || repo::discard(Path::new(&path), &file, &stamp)).await
}

/// The local branches the window's branch menu offers.
#[tauri::command]
pub async fn repo_branches(path: String) -> AppResult<Vec<String>> {
    blocking(move || repo::branches(Path::new(&path))).await
}

/// The window's branch menu, and nothing else: an existing local branch, never forced.
#[tauri::command]
pub async fn repo_switch(path: String, branch: String) -> AppResult<()> {
    blocking(move || repo::switch(Path::new(&path), &branch)).await
}

/// The window's Push button, and nothing else.
#[tauri::command]
pub async fn repo_push(
    path: String,
    branch: String,
    target: String,
    head: String,
) -> AppResult<()> {
    blocking(move || repo::push(Path::new(&path), &branch, &target, &head)).await
}
