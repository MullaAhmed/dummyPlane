//! What a delete under Full auto must leave whole, read from this PC: the folders, never the switch.

use std::path::{Path, PathBuf};

use super::tree::{Keep, Kind, Open, plain, within};
use crate::worktrees::{home, scratch_files};

/// What a delete under Full auto must leave whole (`tree::Keep`).
///
/// - Neither the target nor inside it: the agent's own folder (`scope`), each project's folders of worktrees and of scratch files, the system's
///   Temp folder.
/// - Not inside it either: the home folder (but for what is in the system's Temp folder), the projects dummyPlane knows,
///   every git worktree that is still one (its `.git` is there, or git lists it), the folders agents are at work in,
///   dummyPlane's own data for every identity of the app, and the system's own folders.
///
/// And the only places where one may go (`Keep::open`): the system's Temp folder, the scratch files of a known project's
/// agents, and its leftover worktree folders. `node`: the agent that deletes.
pub fn keep_for(scope: Option<&str>, node: Option<&str>) -> Keep {
    let (projects, app_dirs, busy) = super::known_folders();
    let mut open: Vec<Open> = Vec::new();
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
    open.extend(
        except
            .iter()
            .cloned()
            .chain([std::env::temp_dir().to_string_lossy().to_string()])
            .filter(|temp| is_temp(temp, &[env("USERPROFILE"), env("HOME")]))
            .map(Open::Temp),
    );
    // Where other agents are at work now.
    inside.extend(busy.into_iter().map(|folder| (folder, Kind::Busy)));
    for project in &projects {
        let project = project.trim_end_matches(['/', '\\']);
        inside.push((project.to_string(), Kind::Project));
        let (worktrees, sure) = seen_worktrees(Path::new(project));
        for home in homes_of(Path::new(project)) {
            let scratch = home
                .join(scratch_files::SCRATCH)
                .to_string_lossy()
                .to_string();
            let home = home.to_string_lossy().to_string();
            keep.push((home.clone(), Kind::Worktrees));
            keep.push((scratch.clone(), Kind::Worktrees));
            open.push(Open::Scratch(scratch));
            // Where git's own list could not be read, no folder is known to be a leftover.
            if sure {
                open.push(Open::Leftovers(home.clone()));
            }
            homes.push(home);
        }
        inside.extend(
            worktrees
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
        open,
        node: node.map(str::to_string),
        at_work: super::agents_at_work(),
    }
}

/// Whether `temp`, as a variable names it, is a temp folder: not a drive, nor what holds a home folder (`homes`).
fn is_temp(temp: &str, homes: &[Option<String>]) -> bool {
    let real = std::fs::canonicalize(temp).unwrap_or_else(|_| PathBuf::from(temp));
    let temp = plain(&real);
    Path::new(&temp).is_absolute()
        && !temp.ends_with('/')
        && !(homes.iter().flatten()).any(|home| within(&plain(Path::new(home)), &temp))
}

/// The folders where the agents of `project` work, whether it was opened by its main checkout or by a folder of it.
fn homes_of(project: &Path) -> Vec<PathBuf> {
    let mut homes = home::homes(&home::project_of(project));
    for home in home::homes(project) {
        if !homes.contains(&home) {
            homes.push(home);
        }
    }
    homes
}

/// The git worktrees of `project` that are still ones: those git lists (each `.git/worktrees/<name>/gitdir` names the
/// worktree's `.git` file, absolute or relative to the folder it is in), and each folder of its worktrees folders that
/// has a `.git` of its own or an entry of its name in `.git/worktrees`. A folder is a leftover only when none of these
/// holds.
#[cfg(test)]
pub fn worktrees_of(project: &Path) -> Vec<PathBuf> {
    seen_worktrees(project).0
}

/// `worktrees_of`, and whether git's list was read whole: where it was not, any folder may still be one.
fn seen_worktrees(project: &Path) -> (Vec<PathBuf>, bool) {
    let mut found = Vec::new();
    let mut sure = true;
    let admin = home::project_of(project).join(".git").join("worktrees");
    let mut entries: Vec<String> = Vec::new();
    let listed = std::fs::read_dir(&admin);
    if listed
        .as_ref()
        .is_err_and(|err| err.kind() != std::io::ErrorKind::NotFound)
    {
        sure = false;
    }
    if let Ok(listed) = listed {
        for entry in listed {
            let Ok(entry) = entry else {
                sure = false;
                continue;
            };
            entries.push(entry.file_name().to_string_lossy().to_lowercase());
            let text = match std::fs::read_to_string(entry.path().join("gitdir")) {
                Ok(text) => text,
                Err(err) => {
                    sure &= err.kind() == std::io::ErrorKind::NotFound;
                    continue;
                }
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
    for home in homes_of(project) {
        for entry in std::fs::read_dir(home).into_iter().flatten().flatten() {
            let name = entry.file_name().to_string_lossy().to_lowercase();
            // git names its entry after the folder, with a number after it when that name is taken.
            let named = entries.iter().any(|admin| {
                admin == &name
                    || admin.strip_prefix(&name).is_some_and(|rest| {
                        !rest.is_empty() && rest.bytes().all(|b| b.is_ascii_digit())
                    })
            });
            // Its `.git` is there, or cannot be told not to be.
            let has_git = std::fs::symlink_metadata(entry.path().join(".git"))
                .map_or_else(|err| err.kind() != std::io::ErrorKind::NotFound, |_| true);
            if named || (has_git && entry.file_type().is_ok_and(|kind| !kind.is_file())) {
                found.push(entry.path());
            }
        }
    }
    (found, sure)
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    /// A variable that names a drive, or what holds the home folder, opens nothing.
    #[test]
    fn only_a_folder_of_its_own_is_taken_for_a_temp_folder() {
        let homes = [Some("C:/Users/someone".to_string()), None];
        for no in ["C:/", "C:\\", "C:/Users", "C:/Users/someone", ""] {
            assert!(!is_temp(no, &homes), "{no}");
        }
        for yes in ["C:/Users/someone/AppData/Local/Temp", "D:/temp"] {
            assert!(is_temp(yes, &homes), "{yes}");
        }
    }
}
