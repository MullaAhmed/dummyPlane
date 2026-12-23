//! What a delete under Full auto must leave whole, read from this PC: the folders, never the switch.

use super::tree::Keep;

/// What a delete under Full auto must leave whole (`tree::Keep`): the agent's own folder (`scope`), the home folder, the
/// projects dummyPlane knows and their worktrees folder, the folders agents are at work in, and dummyPlane's own data, for
/// every identity of the app. A finished worktree no agent works in is no folder to keep.
pub fn keep_for(scope: Option<&str>) -> Keep {
    let (projects, app_dirs, busy) = super::known_folders();
    let mut keep: Vec<String> = scope.map(str::to_string).into_iter().collect();
    keep.extend(
        ["USERPROFILE", "HOME"]
            .iter()
            .filter_map(|name| std::env::var(name).ok()),
    );
    // Where other agents are at work now.
    keep.extend(busy);
    for project in &projects {
        keep.push(project.clone());
        keep.push(format!(
            "{}.worktrees",
            project.trim_end_matches(['/', '\\'])
        ));
    }
    let mut data: Vec<String> = app_dirs;
    data.extend(
        super::super::delete_guard::own::folders()
            .iter()
            .map(|folder| folder.to_string_lossy().to_string()),
    );
    // The system's own folders: nothing under them is a test folder or a finished worktree.
    data.extend(
        [
            "SystemRoot",
            "windir",
            "ProgramFiles",
            "ProgramFiles(x86)",
            "ProgramW6432",
            "ProgramData",
        ]
        .iter()
        .filter_map(|name| std::env::var(name).ok()),
    );
    // Every identity of the app: its folders in Roaming and Local, whatever build made them.
    for base in ["APPDATA", "LOCALAPPDATA"] {
        let Ok(base) = std::env::var(base) else {
            continue;
        };
        let Ok(entries) = std::fs::read_dir(&base) else {
            continue;
        };
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_lowercase();
            if name.starts_with("dev.dummyplane") || name == "dummyplane" {
                data.push(entry.path().to_string_lossy().to_string());
            }
        }
    }
    Keep { keep, data }
}
