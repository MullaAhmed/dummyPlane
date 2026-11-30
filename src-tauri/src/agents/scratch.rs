//! A fleet type's scratch folder: where its agents build and share what nobody keeps (a harness, captures),
//! outside the repo so that no agent commits it; their reports are committed in the repo, under the reports folder. The type gives a template; the folder is
//! worked out here, in one place, for the Fleet's prompt (before its go-ahead) and for the mission's launch.

use std::path::{Component, MAIN_SEPARATOR, Path, PathBuf};

use crate::agents::presets::{TMP_TOKEN, tmp_folder};

/// What a template says for the mission's own folder: its slug, made safe for a path.
pub const MISSION_TOKEN: &str = "{mission}";

/// The folder the template names, `{tmp}` and `{mission}` replaced, or why it is refused (in words the Fleet reads).
/// - A blank template is `Ok(None)`: the type has no scratch folder.
/// - `{tmp}` is the project's folder under dummyPlane's own temp folder (`tmp_root/<project id>`).
/// - `{mission}` is the mission's slug, made safe the same way; with no mission it stays as written, which is how
///   the Fleet's prompt shows it before the go-ahead.
/// - `/` and `\` both separate; the path comes back with the OS's own.
/// - It must be absolute once expanded, hold no `..`, and lie outside the repo `project`.
///
/// Nothing is made on disk: the caller does that (`commands::fleet_types`, and the launch for `--add-dir`).
pub fn resolve(
    template: &str,
    project: &Path,
    project_id: &str,
    mission: Option<&str>,
    tmp_root: &Path,
) -> Result<Option<PathBuf>, String> {
    let template = template.trim();
    if template.is_empty() {
        return Ok(None);
    }
    // The template's own separators first, then the tokens: what they stand for is already the OS's.
    let separated: String = template
        .chars()
        .map(|c| {
            if matches!(c, '/' | '\\') {
                MAIN_SEPARATOR
            } else {
                c
            }
        })
        .collect();
    let tmp = tmp_folder(tmp_root, project_id);
    let expanded = separated
        .replace(TMP_TOKEN, &tmp.to_string_lossy())
        .replace(
            MISSION_TOKEN,
            &mission.map_or(MISSION_TOKEN.to_string(), safe),
        );
    let path = PathBuf::from(expanded);
    if !path.is_absolute() {
        return Err(format!(
            "The scratch folder \"{template}\" is not an absolute path: give a full path (C:\\…), or start it with {TMP_TOKEN}."
        ));
    }
    if path.components().any(|part| part == Component::ParentDir) {
        return Err(format!(
            "The scratch folder \"{template}\" may not climb out with \"..\": give a full path."
        ));
    }
    // Rebuilt from its parts: one separator each, no `.`.
    let path: PathBuf = path.components().collect();
    if inside(&path, project) {
        return Err(format!(
            "The scratch folder {} lies inside the repo ({}): its agents could commit it. Give a folder outside the repo, or start it with {TMP_TOKEN}.",
            path.display(),
            project.display()
        ));
    }
    Ok(Some(path))
}

/// The mission's slug as one folder name: ASCII letters and digits, `-` and `_` stay, anything else is `_`.
fn safe(slug: &str) -> String {
    let safe: String = slug
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect();
    if safe.is_empty() {
        "mission".into()
    } else {
        safe
    }
}

/// Whether `path` is the repo or lies in it, read lexically (the folder may not exist yet), whatever the slashes
/// and the case (Windows). `C:\code\app2` is not inside `C:\code\app`.
fn inside(path: &Path, project: &Path) -> bool {
    let plain = |p: &Path| {
        let text = p.to_string_lossy().replace('\\', "/").to_lowercase();
        // A path as Windows writes it long (`\\?\C:\…`) is the same folder.
        let text = text.strip_prefix("//?/").unwrap_or(&text);
        text.trim_end_matches('/').to_string()
    };
    let (path, project) = (plain(path), plain(project));
    !project.is_empty() && (path == project || path.starts_with(&format!("{project}/")))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A temp root and a repo in the style of the OS the tests run on: a path is absolute only in its own.
    fn roots() -> (PathBuf, PathBuf) {
        if cfg!(windows) {
            (
                PathBuf::from(r"C:\Temp\dummyplane"),
                PathBuf::from(r"C:\code\app"),
            )
        } else {
            (PathBuf::from("/tmp/dummyplane"), PathBuf::from("/code/app"))
        }
    }

    fn resolved(template: &str, mission: Option<&str>) -> Result<Option<PathBuf>, String> {
        let (tmp, project) = roots();
        resolve(template, &project, "p1", mission, &tmp)
    }

    fn refused(template: &str) -> String {
        resolved(template, Some("m")).unwrap_err()
    }

    #[test]
    fn a_blank_template_is_no_scratch_folder() {
        for blank in ["", "   ", "\n\t "] {
            assert_eq!(resolved(blank, Some("m")), Ok(None));
        }
    }

    #[test]
    fn tmp_and_mission_expand_to_the_projects_folder_and_the_missions_slug() {
        let (tmp, _) = roots();
        let folder = tmp.join("p1").join("design-audit").join("m-1");
        assert_eq!(
            resolved("{tmp}/design-audit/{mission}", Some("m-1")),
            Ok(Some(folder))
        );
    }

    #[test]
    fn without_a_mission_its_token_stays_as_written() {
        let (tmp, _) = roots();
        let folder = tmp.join("p1").join("design-audit").join("{mission}");
        assert_eq!(
            resolved("{tmp}/design-audit/{mission}", None),
            Ok(Some(folder))
        );
    }

    #[test]
    fn either_slash_separates_and_the_result_has_the_os_s_own() {
        let (tmp, _) = roots();
        let folder = tmp.join("p1").join("a").join("b").join("c");
        for template in [
            "{tmp}/a/b/c",
            r"{tmp}\a\b\c",
            r"{tmp}\a/b\c",
            "{tmp}//a/./b/c/",
        ] {
            let got = resolved(template, Some("m")).unwrap().unwrap();
            assert_eq!(got, folder, "{template}");
            assert_eq!(got.to_string_lossy(), folder.to_string_lossy());
        }
    }

    #[test]
    fn the_project_s_id_is_made_safe_for_a_path() {
        let (tmp, project) = roots();
        let got = resolve("{tmp}/x", &project, "a b/../c", Some("m"), &tmp).unwrap();
        assert_eq!(got, Some(tmp.join("a_b____c").join("x")));
    }

    #[test]
    fn a_mission_s_slug_with_unsafe_characters_is_made_safe() {
        let (tmp, _) = roots();
        // Each character that is not ASCII, a digit, `-` or `_` becomes `_`: no separator, no `..` survives.
        assert_eq!(
            resolved("{tmp}/run_{mission}", Some("é a/b\\..c ")),
            Ok(Some(tmp.join("p1").join("run___a_b___c_")))
        );
        assert_eq!(
            resolved("{tmp}/{mission}", Some("../../etc")),
            Ok(Some(tmp.join("p1").join("______etc")))
        );
    }

    #[test]
    fn an_absolute_path_is_taken_as_given() {
        let (_, project) = roots();
        let outside = if cfg!(windows) {
            PathBuf::from(r"D:\scratch\reports")
        } else {
            PathBuf::from("/var/scratch/reports")
        };
        let template = outside.to_string_lossy().replace('\\', "/");
        assert_eq!(resolved(&template, Some("m")), Ok(Some(outside.clone())));
        // The repo's own drive, another folder.
        let sibling = project.parent().unwrap().join("scratch");
        assert_eq!(
            resolved(&sibling.to_string_lossy(), Some("m")),
            Ok(Some(sibling))
        );
    }

    #[test]
    fn a_relative_path_is_refused_with_the_way_out() {
        for template in ["scratch/out", r"scratch\out", "./out", "{mission}", "~/out"] {
            assert_eq!(
                refused(template),
                format!(
                    "The scratch folder \"{template}\" is not an absolute path: give a full path (C:\\…), or start it with {{tmp}}."
                )
            );
        }
        // The words the user typed, not the folder worked out.
        assert!(refused("  out  ").contains("\"out\""));
    }

    #[test]
    fn a_path_climbing_out_with_dots_is_refused() {
        for template in ["{tmp}/../x", r"{tmp}\x\..\..\y", "{tmp}/a/.."] {
            assert_eq!(
                refused(template),
                format!(
                    "The scratch folder \"{template}\" may not climb out with \"..\": give a full path."
                )
            );
        }
        // A dot-dot inside a name is a name.
        assert!(resolved("{tmp}/a..b", Some("m")).is_ok());
    }

    #[test]
    fn a_folder_in_the_repo_is_refused() {
        let (_, project) = roots();
        let repo = project.to_string_lossy().into_owned();
        for folder in [
            repo.clone(),
            format!("{repo}{MAIN_SEPARATOR}"),
            format!("{repo}{MAIN_SEPARATOR}out"),
            format!("{repo}{MAIN_SEPARATOR}out{MAIN_SEPARATOR}deep"),
            repo.replace('\\', "/"),
            format!("{}/out", repo.replace('\\', "/")),
            repo.to_uppercase(),
            format!("{}\\OUT", repo.to_lowercase()),
        ] {
            let text = refused(&folder);
            assert!(
                text.starts_with("The scratch folder ") && text.contains(" lies inside the repo ("),
                "{folder}: {text}"
            );
            assert!(
                text.ends_with(
                    "): its agents could commit it. Give a folder outside the repo, or start it with {tmp}."
                ),
                "{text}"
            );
            assert!(text.contains(&format!("({})", project.display())), "{text}");
        }
    }

    #[test]
    fn a_sibling_whose_name_starts_with_the_repo_s_is_outside_it() {
        let (_, project) = roots();
        let sibling = PathBuf::from(format!("{}2", project.display())).join("out");
        assert_eq!(
            resolved(&sibling.to_string_lossy(), Some("m")),
            Ok(Some(sibling))
        );
    }

    #[test]
    fn a_tmp_folder_inside_the_repo_is_refused_too() {
        // A temp folder that lies in the repo (a TEMP set to a folder of it) is no escape.
        let (_, project) = roots();
        let tmp = project.join("tmp");
        let text = resolve("{tmp}/x", &project, "p1", Some("m"), &tmp).unwrap_err();
        assert!(text.contains("lies inside the repo"), "{text}");
    }

    /// The lexical rule alone, in both styles, whatever the OS the tests run on.
    #[test]
    fn inside_reads_slashes_case_and_a_trailing_slash_alike() {
        let inside = |path: &str, repo: &str| inside(Path::new(path), Path::new(repo));
        assert!(inside(r"C:\code\app", r"C:\code\app"));
        assert!(inside(r"c:/CODE/app/out", r"C:\code\app\"));
        assert!(inside(r"C:\code\app\", r"C:\code\app"));
        assert!(inside(r"\\?\C:\code\app\out", r"C:\code\app"));
        assert!(inside("/code/app/out/deep", "/code/app"));
        assert!(inside("/code/app", "/code/app/"));
        assert!(!inside(r"C:\code\app2", r"C:\code\app"));
        assert!(!inside("/code/app-old/out", "/code/app"));
        assert!(!inside(r"C:\code", r"C:\code\app"));
        assert!(!inside(r"D:\code\app", r"C:\code\app"));
        // No repo, nothing to be inside.
        assert!(!inside("/code/app", ""));
    }

    #[test]
    fn the_refusals_name_the_template_as_written_and_end_without_a_stray_quote() {
        let text = refused("rel/ative");
        assert!(text.ends_with("or start it with {tmp}."));
        assert!(!text.contains("\"."), "{text}");
    }

    #[test]
    fn safe_keeps_ascii_letters_digits_dash_and_underscore() {
        assert_eq!(safe("Audit-2_x"), "Audit-2_x");
        assert_eq!(safe("é a/b"), "__a_b");
        assert_eq!(safe(""), "mission");
    }
}
