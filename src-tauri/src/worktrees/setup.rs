//! The setup commands a project declares in `.dummyplane/worktrees.json`, run in a new worktree only once the person
//! approved each by its exact text. The approvals are the app's own file, outside the repository, and the text is
//! compared again when a command is run: a changed one is asked again.

use std::collections::BTreeMap;
use std::path::Path;
use std::process::Command;
use std::sync::Mutex;
use std::time::Duration;

use serde::{Deserialize, Serialize};

/// The project's file about its worktrees, read in the project's folder.
pub const PROJECT_FILE: &str = ".dummyplane/worktrees.json";

/// How long one setup command may take: an install on a slow line.
const LIMIT: Duration = Duration::from_secs(900);

/// How much of a command's end is told.
const TOLD: usize = 4000;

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

/// The approved texts of each project, by its folder.
type Approvals = BTreeMap<String, Vec<String>>;

/// One read and write of the approvals at a time.
static APPROVALS: Mutex<()> = Mutex::new(());

pub fn project_file(project: &Path) -> Result<ProjectFile, String> {
    match std::fs::read_to_string(project.join(PROJECT_FILE)) {
        Ok(text) => {
            serde_json::from_str(&text).map_err(|err| format!("{PROJECT_FILE} is not valid: {err}"))
        }
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(ProjectFile::default()),
        Err(err) => Err(format!("{PROJECT_FILE} could not be read: {err}")),
    }
}

fn key(project: &Path) -> String {
    let real = std::fs::canonicalize(project).unwrap_or_else(|_| project.to_path_buf());
    real.to_string_lossy()
        .replace('\\', "/")
        .trim_end_matches('/')
        .to_lowercase()
}

/// A file that is not there, or that cannot be understood, approves nothing.
fn approvals(store: &Path) -> Approvals {
    std::fs::read_to_string(store)
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

/// The project's setup commands as they are written now, each with whether its text was approved. `store`: the app's
/// file of approvals.
pub fn setup_commands(project: &Path, store: &Path) -> Result<Vec<SetupCommand>, String> {
    let file = project_file(project)?;
    let approved = approvals(store).remove(&key(project)).unwrap_or_default();
    Ok(file
        .setup
        .into_iter()
        .filter(|command| !command.trim().is_empty())
        .map(|command| SetupCommand {
            approved: approved.contains(&command),
            command,
        })
        .collect())
}

/// Records the person's yes to `commands`, texts the project's file holds now.
pub fn approve_setup(project: &Path, store: &Path, commands: &[String]) -> Result<(), String> {
    let file = project_file(project)?;
    if let Some(gone) = commands
        .iter()
        .find(|command| !file.setup.contains(command))
    {
        return Err(format!(
            "{PROJECT_FILE} no longer holds this command, so it is not approved: {gone}"
        ));
    }
    let _one = crate::sync::lock(&APPROVALS);
    let mut all = approvals(store);
    let approved = all.entry(key(project)).or_default();
    for command in commands {
        if !approved.contains(command) {
            approved.push(command.clone());
        }
    }
    let text = serde_json::to_string_pretty(&all).map_err(|err| err.to_string())?;
    let written = store.with_extension("new");
    store
        .parent()
        .map_or(Ok(()), std::fs::create_dir_all)
        .and_then(|()| std::fs::write(&written, text))
        .and_then(|()| std::fs::rename(&written, store))
        .map_err(|err| format!("the approval could not be kept: {err}"))
}

/// `command` as the person would type it at this system's prompt.
fn shell(command: &str) -> Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let mut shell = Command::new("cmd");
        // `/S` takes the outer quotes off and leaves the command as written.
        shell.raw_arg("/D /S /C").raw_arg(format!("\"{command}\""));
        shell
    }
    #[cfg(not(windows))]
    {
        let mut shell = Command::new("sh");
        shell.args(["-c", command]);
        shell
    }
}

fn run(command: &str, worktree: &Path) -> Ran {
    let mut shell = shell(command);
    crate::process::hide_window(shell.current_dir(worktree));
    let (ok, output) = match crate::process::output_within(&mut shell, LIMIT) {
        Ok(out) => {
            let mut said = String::from_utf8_lossy(&out.stdout).into_owned();
            said.push_str(&String::from_utf8_lossy(&out.stderr));
            (out.status.success(), said)
        }
        Err(err) => (false, err.to_string()),
    };
    let from = output.len().saturating_sub(TOLD);
    let from = (from..=output.len())
        .find(|at| output.is_char_boundary(*at))
        .unwrap_or(0);
    Ran {
        command: command.to_string(),
        ok,
        output: output[from..].trim().to_string(),
    }
}

/// Runs the setup commands in `worktree`, in order, up to the first that fails. None runs unless all are approved.
pub fn run_setup(project: &Path, worktree: &Path, store: &Path) -> Result<Vec<Ran>, String> {
    let commands = setup_commands(project, store)?;
    if let Some(waiting) = commands.iter().find(|c| !c.approved) {
        return Err(format!(
            "This setup command is not approved as it is written: {}",
            waiting.command
        ));
    }
    let mut done = Vec::new();
    for command in commands {
        let ran = run(&command.command, worktree);
        let ok = ran.ok;
        done.push(ran);
        if !ok {
            break;
        }
    }
    Ok(done)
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
        assert_eq!(
            project_file(dir.path()).unwrap().branch_prefix.as_deref(),
            Some("team")
        );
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
        let all = [
            "echo one>one.txt".to_string(),
            "exit 3".into(),
            "echo two>two.txt".into(),
        ];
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
