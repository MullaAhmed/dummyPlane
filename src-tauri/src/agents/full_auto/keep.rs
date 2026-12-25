//! What a delete under Full auto must leave whole, read from this PC: the folders, never the switch.

use std::path::{Path, PathBuf};

use super::tree::{Keep, Kind};
use crate::worktrees::{home, scratch_files};

/// What a delete under Full auto must leave whole (`tree::Keep`).
///
/// - Neither the target nor inside it: the agent's own folder (`scope`), each project's folders of worktrees and of scratch files, the system's
///   Temp folder.
/// - Not inside it either: the home folder (but for what is in the system's Temp folder), the projects dummyPlane knows,
///   every git worktree that is still one (its `.git` is there, or git lists it), the folders agents are at work in,
///   dummyPlane's own data for every identity of the app, and the system's own folders.
///
/// A leftover worktree folder whose git worktree is gone, and a scratch place such as a test folder, are no folder to keep.
pub fn keep_for(scope: Option<&str>) -> Keep {
    let (projects, app_dirs, busy) = super::known_folders();
    let env = |name: &str| {
        std::env::var(name)
            .ok()
            .filter(|value| !value.trim().is_empty())
    };
    let mut keep: Vec<(String, Kind)> = scope
        .map(|scope| (scope.to_string(), Kind::Own))
        .into_iter()
        .collect();
    let mut inside: Vec<(String, Kind)> = Vec::new();
    let mut homes: Vec<String> = Vec::new();
    for name in ["USERPROFILE", "HOME"] {
        inside.extend(env(name).map(|home| (home, Kind::Home)));
    }
    // The system's Temp folder: what is in it goes, the folder itself stays.
    let mut except: Vec<String> = ["TEMP", "TMP"]
        .iter()
        .filter_map(|name| env(name))
        .collect();
    except.extend(env("LOCALAPPDATA").map(|local| format!("{local}/Temp")));
    keep.extend(except.iter().map(|temp| (temp.clone(), Kind::System)));
    // Where other agents are at work now.
    inside.extend(busy.into_iter().map(|folder| (folder, Kind::Busy)));
    for project in &projects {
        let project = project.trim_end_matches(['/', '\\']);
        inside.push((project.to_string(), Kind::Project));
        for home in home::homes(Path::new(project)) {
            let scratch = home
                .join(scratch_files::SCRATCH)
                .to_string_lossy()
                .to_string();
            let home = home.to_string_lossy().to_string();
            keep.push((home.clone(), Kind::Worktrees));
            keep.push((scratch, Kind::Worktrees));
            homes.push(home);
        }
        inside.extend(
            worktrees_of(Path::new(project))
                .into_iter()
                .map(|folder| (folder.to_string_lossy().to_string(), Kind::Worktree)),
        );
    }
    let mut data: Vec<String> = app_dirs;
    data.extend(
        super::super::delete_guard::own::folders()
            .iter()
            .map(|folder| folder.to_string_lossy().to_string()),
    );
    // Every identity of the app: its folders in Roaming and Local, whatever build made them.
    for base in ["APPDATA", "LOCALAPPDATA"] {
        let Some(base) = env(base) else {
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
    inside.extend(data.into_iter().map(|folder| (folder, Kind::Data)));
    // The system's own folders: nothing under them is a test folder or a leftover worktree.
    for name in [
        "SystemRoot",
        "windir",
        "ProgramFiles",
        "ProgramFiles(x86)",
        "ProgramW6432",
        "ProgramData",
    ] {
        inside.extend(env(name).map(|folder| (folder, Kind::System)));
    }
    Keep {
        keep,
        inside,
        except,
        homes,
    }
}

/// The git worktrees of `project` that are still ones: those git lists (each `.git/worktrees/<name>/gitdir` names the
/// worktree's `.git` file, absolute or relative to the folder it is in), and each folder of its worktrees folders that
/// has a `.git` of its own or an entry of its name in `.git/worktrees`. A folder is a leftover only when none of these
/// holds.
pub fn worktrees_of(project: &Path) -> Vec<PathBuf> {
    let mut found = Vec::new();
    let admin = project.join(".git").join("worktrees");
    let mut entries: Vec<String> = Vec::new();
    if let Ok(listed) = std::fs::read_dir(&admin) {
        for entry in listed.flatten() {
            entries.push(entry.file_name().to_string_lossy().to_lowercase());
            let Ok(text) = std::fs::read_to_string(entry.path().join("gitdir")) else {
                continue;
            };
            let gitfile = PathBuf::from(text.trim());
            let gitfile = if gitfile.is_absolute() {
                gitfile
            } else {
                entry.path().join(gitfile)
            };
            if let Some(folder) = gitfile.parent() {
                found.push(std::fs::canonicalize(folder).unwrap_or_else(|_| folder.to_path_buf()));
            }
        }
    }
    for home in home::homes(project) {
        for entry in std::fs::read_dir(home).into_iter().flatten().flatten() {
            let name = entry.file_name().to_string_lossy().to_lowercase();
            // git names its entry after the folder, with a number after it when that name is taken.
            let named = entries.iter().any(|admin| {
                admin == &name
                    || admin.strip_prefix(&name).is_some_and(|rest| {
                        !rest.is_empty() && rest.bytes().all(|b| b.is_ascii_digit())
                    })
            });
            if named || std::fs::symlink_metadata(entry.path().join(".git")).is_ok() {
                found.push(entry.path());
            }
        }
    }
    found
}
