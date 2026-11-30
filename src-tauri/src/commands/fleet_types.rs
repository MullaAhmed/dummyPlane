//! Fleet types (`src/fleetTypes`): what the interface asks of the backend for them.

use std::path::Path;

use crate::agents::{presets, scratch};
use crate::error::{AppError, AppResult};

/// The scratch folder a fleet type's template names for a project and a mission (`scratch::resolve`), as a path,
/// or none when the template is blank; a template that cannot be used is refused in the words the Fleet reads.
/// With `create`, the folder is made too (a mission's, never before there is one): nothing else is written.
#[tauri::command]
pub async fn fleet_scratch_folder(
    project: String,
    project_id: String,
    template: String,
    mission: Option<String>,
    create: bool,
) -> AppResult<Option<String>> {
    tauri::async_runtime::spawn_blocking(move || {
        scratch_folder(
            Path::new(&project),
            &project_id,
            &template,
            mission.as_deref(),
            create,
            &presets::tmp_root(),
        )
    })
    .await
    .map_err(|err| AppError::Io(std::io::Error::other(err.to_string())))?
}

/// `fleet_scratch_folder` under `tmp_root`.
fn scratch_folder(
    project: &Path,
    project_id: &str,
    template: &str,
    mission: Option<&str>,
    create: bool,
    tmp_root: &Path,
) -> AppResult<Option<String>> {
    if create && mission.is_none() {
        return Err(AppError::InvalidInput(
            "a scratch folder is made only for a mission".into(),
        ));
    }
    let folder = scratch::resolve(template, project, project_id, mission, tmp_root)
        .map_err(AppError::InvalidInput)?;
    let Some(folder) = folder else {
        return Ok(None);
    };
    if create {
        std::fs::create_dir_all(&folder)?;
    }
    Ok(Some(folder.to_string_lossy().into_owned()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn repo() -> std::path::PathBuf {
        if cfg!(windows) {
            r"C:\code\app".into()
        } else {
            "/code/app".into()
        }
    }

    #[test]
    fn a_blank_template_is_no_folder_and_makes_none() {
        let tmp = tempfile::tempdir().unwrap();
        for create in [false, true] {
            assert_eq!(
                scratch_folder(&repo(), "p1", "  ", Some("m"), create, tmp.path()).unwrap(),
                None
            );
        }
        assert_eq!(std::fs::read_dir(tmp.path()).unwrap().count(), 0);
    }

    #[test]
    fn it_names_the_folder_without_making_it_unless_asked() {
        let tmp = tempfile::tempdir().unwrap();
        let wanted = tmp.path().join("p1").join("audit").join("m");
        let template = "{tmp}/audit/{mission}";
        let named = scratch_folder(&repo(), "p1", template, Some("m"), false, tmp.path())
            .unwrap()
            .unwrap();
        assert_eq!(Path::new(&named), wanted);
        assert!(!wanted.exists());
        let made = scratch_folder(&repo(), "p1", template, Some("m"), true, tmp.path())
            .unwrap()
            .unwrap();
        assert_eq!(made, named);
        assert!(wanted.is_dir());
        // Asked again, it is the same folder and what it holds stays.
        std::fs::write(wanted.join("kept.txt"), "x").unwrap();
        scratch_folder(&repo(), "p1", template, Some("m"), true, tmp.path()).unwrap();
        assert!(wanted.join("kept.txt").is_file());
    }

    #[test]
    fn before_a_mission_the_token_shows_and_nothing_is_made() {
        let tmp = tempfile::tempdir().unwrap();
        let named = scratch_folder(&repo(), "p1", "{tmp}/a/{mission}", None, false, tmp.path())
            .unwrap()
            .unwrap();
        assert_eq!(
            Path::new(&named),
            tmp.path().join("p1").join("a").join("{mission}")
        );
        assert!(!tmp.path().join("p1").exists());
    }

    #[test]
    fn a_folder_is_made_only_for_a_mission() {
        let tmp = tempfile::tempdir().unwrap();
        let err = scratch_folder(&repo(), "p1", "{tmp}/a", None, true, tmp.path()).unwrap_err();
        assert_eq!(err.kind(), "invalidInput");
        assert_eq!(
            err.to_string(),
            "a scratch folder is made only for a mission"
        );
        assert_eq!(std::fs::read_dir(tmp.path()).unwrap().count(), 0);
    }

    #[test]
    fn a_refused_template_is_invalid_input_with_its_sentence_and_makes_nothing() {
        let tmp = tempfile::tempdir().unwrap();
        for create in [false, true] {
            let err = scratch_folder(&repo(), "p1", "relative/out", Some("m"), create, tmp.path())
                .unwrap_err();
            assert_eq!(err.kind(), "invalidInput");
            assert!(
                err.to_string()
                    .starts_with("The scratch folder \"relative/out\" is not an absolute path"),
                "{err}"
            );
        }
        let inside = repo().join("out");
        let err = scratch_folder(
            &repo(),
            "p1",
            &inside.to_string_lossy(),
            Some("m"),
            true,
            tmp.path(),
        )
        .unwrap_err();
        assert_eq!(err.kind(), "invalidInput");
        assert!(err.to_string().contains("lies inside the repo"), "{err}");
        assert_eq!(std::fs::read_dir(tmp.path()).unwrap().count(), 0);
    }

    #[test]
    fn a_folder_that_cannot_be_made_is_an_io_error() {
        let tmp = tempfile::tempdir().unwrap();
        // A file where the folder's parent should be.
        std::fs::write(tmp.path().join("p1"), "a file").unwrap();
        let err =
            scratch_folder(&repo(), "p1", "{tmp}/a", Some("m"), true, tmp.path()).unwrap_err();
        assert_eq!(err.kind(), "io");
    }
}
