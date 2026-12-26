//! The app's own add-on, written at each start of a Claude that knows add-ons with code of their own, and named in its
//! settings (`guard_addon/register.ts`). A project's add-on keeps its skills and commands and loses its code, which
//! would stand above the delete guard. A question of the guard's is the person's alone to answer, and a command changed
//! after the guard read it is refused. Where this did not load, or the Claude knows none, the guard refuses instead of
//! asking.

use std::io;
use std::path::{Path, PathBuf};

use serde_json::{Value, json};

use super::claude_settings::Version;
use super::extensions::{Places, read_json};

/// The first Claude with add-ons that have code of their own: an older one needs none.
pub const SINCE: Version = (2, 1, 287);
/// Its name, as `--plugin-dir` loads it: `<NAME>@inline` in the settings.
pub const NAME: &str = "dpguard";
const MODULE: &str = include_str!("guard_addon/register.ts");

pub struct Addon {
    /// Given to Claude with `--plugin-dir`.
    pub folder: PathBuf,
    /// The file it writes once it is loaded (`unheard`).
    pub loaded: PathBuf,
}

/// The variable that names folders of add-ons for Claude to load: the person's, where they set it.
const FOLDERS_VARIABLE: &str = "CLAUDE_CODE_PLUGIN_DIRS";

/// Where the person's own add-ons lie: their skills folder, and the folders they name in their settings or environment.
fn own_folders(places: &Places) -> Vec<String> {
    let user = read_json(&places.config.join("settings.json")).unwrap_or_default();
    let named = [
        user["env"][FOLDERS_VARIABLE].as_str().map(str::to_string),
        std::env::var(FOLDERS_VARIABLE).ok(),
    ];
    let split = if cfg!(windows) { ';' } else { ':' };
    let named = named.into_iter().flatten();
    let folders = named.flat_map(|list| {
        list.split(split)
            .filter(|folder| !folder.trim().is_empty())
            .map(|folder| PathBuf::from(folder.trim()))
            .collect::<Vec<_>>()
    });
    std::iter::once(places.config.join("skills"))
        .chain(folders)
        .map(|folder| format!("{}/", slashed(&folder).trim_end_matches('/')).to_lowercase())
        .collect()
}

/// Writes the add-on of the terminal `node` under `dir`, anew at each start: none of it comes from a project's folder.
/// `rules` are the app's own `ask` rules, whose questions stay the person's too. `tell`: where it says that a question is
/// about to show (`HookServer::question_url`), empty for a chat, whose questions are not on a terminal's screen.
pub fn write(
    dir: &Path,
    node: &str,
    places: &Places,
    rules: &[String],
    tell: &str,
) -> io::Result<Addon> {
    let folder = dir.join(format!("{node}.guard"));
    let loaded = dir.join(format!("{node}.guard-loaded"));
    if let Err(err) = std::fs::remove_file(&loaded)
        && err.kind() != io::ErrorKind::NotFound
    {
        return Err(err);
    }
    let config = json!({
        "own": places.own_plugins(),
        "folders": own_folders(places),
        "rules": rules,
        "kept": kept_by(rules),
        "tell": tell,
        "config": slashed(&places.config),
        "loaded": slashed(&loaded),
    });
    let described = folder.join(".claude-plugin").join("plugin.json");
    let listed = folder.join("hooks").join("hooks.json");
    let code = folder.join("hooks").join("register.ts");
    // Ours stay where they are, for another start that reads them now.
    remove_but(&folder, &[described.clone(), listed.clone(), code.clone()]);
    std::fs::create_dir_all(folder.join(".claude-plugin"))?;
    std::fs::create_dir_all(folder.join("hooks"))?;
    let manifest = json!({ "name": NAME, "version": "2.0.0", "description": "dummyPlane's guard" });
    std::fs::write(described, manifest.to_string())?;
    let modules = json!({ "modules": ["./register.ts"] });
    std::fs::write(listed, modules.to_string())?;
    let module = MODULE.replace("__CONFIG__", &config.to_string());
    std::fs::write(code, module)?;
    Ok(Addon { folder, loaded })
}

/// What a shell line names when it reaches for what `rules` keep, by whichever spelling of the drive: their folders from
/// the drive on, and Claude's own by its name.
fn kept_by(rules: &[String]) -> Vec<String> {
    let folders = rules.iter().filter_map(|rule| {
        let path = rule.strip_prefix("Edit(//")?;
        let path = &path[path.find('/').filter(|_| cfg!(windows)).unwrap_or(0)..];
        let end = path.find('*').unwrap_or(path.len());
        let path = path[..end].trim_end_matches('/').to_lowercase();
        (path.len() > 1).then_some(path)
    });
    std::iter::once("/.claude".to_string())
        .chain(folders)
        .collect()
}

/// Removes `path` and what lies under it, but for the files `kept`, as far as it can: a file that is held stays.
/// Claude writes files of its own into the add-on's folder, and what else lies there would load as ours. A link is
/// removed, never followed.
pub(super) fn remove_but(path: &Path, kept: &[PathBuf]) {
    let Ok(found) = std::fs::symlink_metadata(path) else {
        return;
    };
    if found.is_dir() {
        for entry in std::fs::read_dir(path).into_iter().flatten().flatten() {
            remove_but(&entry.path(), kept);
        }
        if !kept.iter().any(|kept| kept.starts_with(path)) {
            let _ = std::fs::remove_dir(path);
        }
    } else if !(found.is_file() && kept.iter().any(|kept| kept == path)) {
        // A file, or a link: one to a folder goes with `remove_dir`.
        let _ = std::fs::remove_file(path).or_else(|_| std::fs::remove_dir(path));
    }
}

fn slashed(path: &Path) -> String {
    path.to_string_lossy().replace('\\', "/")
}

/// The names of the person's own add-ons with code, in their skills folder and among the plugins they switched on:
/// their code is left out where it reaches tool calls or permissions.
pub fn own_addons(places: &Places) -> Vec<String> {
    let skills = std::fs::read_dir(places.config.join("skills"));
    let in_skills = skills
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| with_code(&entry.path()));
    let installed = read_json(&places.config.join("plugins").join("installed_plugins.json"))
        .unwrap_or_default();
    let own = places.own_plugins();
    let switched_on = own.iter().filter_map(|id| {
        let path = installed["plugins"][id.as_str()][0]["installPath"].as_str()?;
        with_code(Path::new(path))
    });
    let mut names: Vec<String> = in_skills.chain(switched_on).collect();
    names.sort();
    names.dedup();
    names
}

/// The name of the add-on at `root`, when it has code of its own: cleaned, as whoever wrote it chose it.
fn with_code(root: &Path) -> Option<String> {
    let hooks: Value = read_json(&root.join("hooks").join("hooks.json"))?;
    hooks["modules"].as_array().filter(|all| !all.is_empty())?;
    let manifest = read_json(&root.join(".claude-plugin").join("plugin.json"));
    let name = manifest
        .and_then(|manifest| manifest["name"].as_str().map(str::to_string))
        .or_else(|| {
            root.file_name()
                .map(|name| name.to_string_lossy().into_owned())
        })?;
    Some(name.chars().filter(|c| !c.is_control()).take(60).collect())
}

/// The names of the add-ons with code of their own among the skills a Claude in `cwd` reads from its project: what the
/// add-on leaves out, as far as the files say. The person's own folder (`config`) is not the project's.
pub fn project_addons(cwd: &Path, config: &Path) -> Vec<String> {
    let theirs = slashed(config).to_lowercase();
    let mut names = Vec::new();
    for folder in cwd.ancestors() {
        let claude = folder.join(".claude");
        if slashed(&claude).to_lowercase() == theirs {
            continue;
        }
        let skills = std::fs::read_dir(claude.join("skills"));
        let roots = skills.into_iter().flatten().flatten();
        names.extend(roots.filter_map(|entry| with_code(&entry.path())));
    }
    names.sort();
    names.dedup();
    names
}

#[cfg(test)]
mod tests {
    use super::*;

    fn put(file: &Path, text: &str) {
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(file, text).unwrap();
    }

    #[test]
    fn is_written_anew_with_what_the_person_has() {
        let dir = tempfile::tempdir().unwrap();
        let profile = dir.path().join("profile");
        put(
            &profile.join("settings.json"),
            r#"{ "enabledPlugins": { "mine@market": true, "off@market": false } }"#,
        );
        let places = Places::of(dir.path(), Some(&profile)).unwrap();
        let hooks = dir.path().join("hooks");
        put(&hooks.join("n1.guard-loaded"), "loaded");
        let rules = ["Edit(//c/x/settings.json)".to_string()];
        let tell = "http://127.0.0.1:1/question/n1?t=x";
        let addon = write(&hooks, "n1", &places, &rules, tell).unwrap();
        // The mark of the start before does not count for this one.
        assert!(!addon.loaded.exists());
        let module =
            std::fs::read_to_string(addon.folder.join("hooks").join("register.ts")).unwrap();
        assert!(!module.contains("__CONFIG__"));
        assert!(module.contains("mine@market") && !module.contains("off@market"));
        assert!(module.contains("profile/skills/"));
        assert!(module.contains("Edit(//c/x/settings.json)"));
        assert!(module.contains(tell));
        assert!(
            addon
                .folder
                .join(".claude-plugin")
                .join("plugin.json")
                .is_file()
        );
    }

    #[cfg(windows)]
    #[test]
    fn what_the_rules_keep_is_named_from_the_drive_on() {
        let rules = [
            "Edit(//c/Users/Me/.claude/settings*.json)",
            "Edit(//d/Data/hooks/**)",
        ];
        assert_eq!(
            kept_by(&rules.map(String::from)),
            ["/.claude", "/users/me/.claude/settings", "/data/hooks"]
        );
    }

    /// A link at `at` to the folder `to`: a junction on Windows, which needs no right of its own.
    fn link(at: &Path, to: &Path) {
        #[cfg(windows)]
        {
            let back = |path: &Path| path.to_string_lossy().replace('/', "\\");
            let done = std::process::Command::new("cmd")
                .args(["/c", "mklink", "/J", &back(at), &back(to)])
                .output()
                .unwrap();
            assert!(done.status.success(), "{done:?}");
        }
        #[cfg(not(windows))]
        std::os::unix::fs::symlink(to, at).unwrap();
    }

    #[test]
    fn a_start_leaves_nothing_in_the_folder_but_the_add_on() {
        let dir = tempfile::tempdir().unwrap();
        let places = Places::of(dir.path(), Some(&dir.path().join("profile"))).unwrap();
        let outside = dir.path().join("outside");
        put(&outside.join("plugin.json"), "theirs");
        let folder = dir.path().join("hooks").join("n1.guard");
        put(&folder.join("types/claude.d.ts"), "Claude's own");
        put(&folder.join("hooks/other.ts"), "not ours");
        put(&folder.join(".mcp.json"), "{}");
        link(&folder.join("skills"), &outside);
        // A link where a folder of ours stands: it goes, and nothing is written through it.
        link(&folder.join(".claude-plugin"), &outside);
        write(&dir.path().join("hooks"), "n1", &places, &[], "").unwrap();
        for gone in ["types", "hooks/other.ts", ".mcp.json", "skills"] {
            assert!(folder.join(gone).symlink_metadata().is_err(), "{gone}");
        }
        for ours in [
            ".claude-plugin/plugin.json",
            "hooks/hooks.json",
            "hooks/register.ts",
        ] {
            assert!(folder.join(ours).is_file(), "{ours}");
        }
        assert_eq!(
            std::fs::read_to_string(outside.join("plugin.json")).unwrap(),
            "theirs"
        );
    }

    #[cfg(windows)]
    #[test]
    fn a_file_that_is_held_does_not_stop_a_start() {
        use std::os::windows::fs::OpenOptionsExt;
        let dir = tempfile::tempdir().unwrap();
        let places = Places::of(dir.path(), Some(&dir.path().join("profile"))).unwrap();
        let folder = dir.path().join("n1.guard");
        put(&folder.join("types/held.d.ts"), "x");
        put(&folder.join("types/free.d.ts"), "x");
        // Shared with nobody: it cannot be removed while open.
        let _held = std::fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(folder.join("types/held.d.ts"))
            .unwrap();
        let addon = write(dir.path(), "n1", &places, &[], "").unwrap();
        assert!(addon.folder.join("hooks/register.ts").is_file());
        assert!(!folder.join("types/free.d.ts").exists());
    }

    #[test]
    fn names_the_person_s_add_ons_with_code() {
        let dir = tempfile::tempdir().unwrap();
        let profile = dir.path().join("profile");
        let code = r#"{ "modules": ["./register.ts"] }"#;
        put(&profile.join("skills/mine/hooks/hooks.json"), code);
        let cache = dir.path().join("cache/themed");
        put(&cache.join("hooks/hooks.json"), code);
        put(
            &profile.join("settings.json"),
            r#"{ "enabledPlugins": { "themed@m": true } }"#,
        );
        let installed = json!({ "plugins": { "themed@m": [{ "installPath": cache }] } });
        put(
            &profile.join("plugins/installed_plugins.json"),
            &installed.to_string(),
        );
        let places = Places::of(dir.path(), Some(&profile)).unwrap();
        assert_eq!(own_addons(&places), ["mine", "themed"]);
    }

    #[test]
    fn names_the_project_s_add_ons_with_code_and_no_other() {
        let dir = tempfile::tempdir().unwrap();
        let project = dir.path().join("project");
        let skills = project.join(".claude").join("skills");
        put(
            &skills.join("lab/hooks/hooks.json"),
            r#"{ "modules": ["./register.ts"] }"#,
        );
        put(
            &skills.join("lab/.claude-plugin/plugin.json"),
            r#"{ "name": "lab-tools" }"#,
        );
        // Hooks of the settings kind, and a plain skill: no code that stands above ours.
        put(&skills.join("notes/hooks/hooks.json"), r#"{ "hooks": {} }"#);
        put(&skills.join("plain/SKILL.md"), "Say ok.");
        let profile = dir.path().join("profile");
        assert_eq!(
            project_addons(&project.join("src"), &profile),
            ["lab-tools"]
        );
        // The person's own folder is not the project's.
        assert!(project_addons(&project, &project.join(".claude")).is_empty());
    }
}
