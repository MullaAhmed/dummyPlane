//! The setup commands a project declares in `.dummyplane/worktrees.json`, run in a new worktree only once the person
//! approved each by its exact text. The approvals are the app's own file, outside the repository, and the text is
//! compared again when a command is run: a changed one is asked again.

use std::path::Path;

use serde::{Deserialize, Serialize};

/// The project's file about its worktrees, read in its main checkout.
pub const PROJECT_FILE: &str = ".dummyplane/worktrees.json";

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ProjectFile {
    pub setup: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub base_branch: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub branch_prefix: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SetupCommand {
    pub command: String,
    pub approved: bool,
}

/// What a setup command did.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Ran {
    pub command: String,
    pub ok: bool,
    /// The end of what it printed.
    pub output: String,
}

pub fn project_file(_project: &Path) -> Result<ProjectFile, String> {
    Err("project_file is not written yet".into())
}

/// The project's setup commands as they are written now, each with whether its text was approved. `store`: the app's
/// file of approvals.
pub fn setup_commands(_project: &Path, _store: &Path) -> Result<Vec<SetupCommand>, String> {
    Err("setup_commands is not written yet".into())
}

/// Records the person's yes to `commands`, texts the project's file holds now.
pub fn approve_setup(_project: &Path, _store: &Path, _commands: &[String]) -> Result<(), String> {
    Err("approve_setup is not written yet".into())
}

/// Runs the setup commands in `worktree`, in order, up to the first that fails. None runs unless all are approved.
pub fn run_setup(_project: &Path, _worktree: &Path, _store: &Path) -> Result<Vec<Ran>, String> {
    Err("run_setup is not written yet".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn project(setup: &[&str]) -> (tempfile::TempDir, std::path::PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join(PROJECT_FILE);
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        write(dir.path(), setup);
        let store = dir.path().join("approvals.json");
        (dir, store)
    }

    fn write(project: &Path, setup: &[&str]) {
        let text = serde_json::json!({ "setup": setup, "branchPrefix": "team" });
        std::fs::write(project.join(PROJECT_FILE), text.to_string()).unwrap();
    }

    fn approved(project: &Path, store: &Path) -> Vec<bool> {
        let commands = setup_commands(project, store).unwrap();
        commands.into_iter().map(|c| c.approved).collect()
    }

    #[test]
    fn a_command_is_approved_by_its_exact_text_and_a_changed_one_is_asked_again() {
        let (dir, store) = project(&["echo one>one.txt", "echo two>two.txt"]);
        assert_eq!(project_file(dir.path()).unwrap().branch_prefix.as_deref(), Some("team"));
        assert_eq!(approved(dir.path(), &store), [false, false]);
        approve_setup(dir.path(), &store, &["echo one>one.txt".into()]).unwrap();
        assert_eq!(approved(dir.path(), &store), [true, false]);
        write(dir.path(), &["echo one>one.txt ", "echo two>two.txt"]);
        assert_eq!(approved(dir.path(), &store), [false, false]);
    }

    #[test]
    fn only_a_text_the_file_holds_now_can_be_approved_and_only_for_its_project() {
        let (dir, store) = project(&["echo one"]);
        assert!(approve_setup(dir.path(), &store, &["echo other".into()]).is_err());
        approve_setup(dir.path(), &store, &["echo one".into()]).unwrap();
        let (other, _) = project(&["echo one"]);
        assert_eq!(approved(other.path(), &store), [false]);
    }

    #[test]
    fn nothing_runs_until_every_command_is_approved_then_they_run_in_the_worktree() {
        let (dir, store) = project(&["echo one>one.txt", "exit 3", "echo two>two.txt"]);
        let worktree = tempfile::tempdir().unwrap();
        approve_setup(dir.path(), &store, &["echo one>one.txt".into()]).unwrap();
        assert!(run_setup(dir.path(), worktree.path(), &store).is_err());
        assert!(!worktree.path().join("one.txt").exists());
        let all = ["echo one>one.txt".to_string(), "exit 3".into(), "echo two>two.txt".into()];
        approve_setup(dir.path(), &store, &all).unwrap();
        let ran = run_setup(dir.path(), worktree.path(), &store).unwrap();
        assert_eq!(ran.iter().map(|r| r.ok).collect::<Vec<_>>(), [true, false]);
        assert!(worktree.path().join("one.txt").exists());
        assert!(!worktree.path().join("two.txt").exists());
        assert!(!dir.path().join("one.txt").exists());
    }

    #[test]
    fn a_project_with_no_file_has_no_commands_and_a_broken_file_is_said() {
        let dir = tempfile::tempdir().unwrap();
        let store = dir.path().join("approvals.json");
        assert_eq!(setup_commands(dir.path(), &store).unwrap(), []);
        std::fs::create_dir_all(dir.path().join(".dummyplane")).unwrap();
        std::fs::write(dir.path().join(PROJECT_FILE), "{ not json").unwrap();
        let why = setup_commands(dir.path(), &store).unwrap_err();
        assert!(why.contains("worktrees.json"), "{why}");
    }
}
