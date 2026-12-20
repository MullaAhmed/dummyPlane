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
/// `rules` are the app's own `ask` rules, whose questions stay the person's too.
pub fn write(dir: &Path, node: &str, places: &Places, rules: &[String]) -> io::Result<Addon> {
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
        "loaded": slashed(&loaded),
    });
    std::fs::create_dir_all(folder.join(".claude-plugin"))?;
    std::fs::create_dir_all(folder.join("hooks"))?;
    let manifest = json!({ "name": NAME, "version": "1.0.0", "description": "dummyPlane's guard" });
    std::fs::write(
        folder.join(".claude-plugin").join("plugin.json"),
        manifest.to_string(),
    )?;
    let modules = json!({ "modules": ["./register.ts"] });
    std::fs::write(folder.join("hooks").join("hooks.json"), modules.to_string())?;
    let module = MODULE.replace("__CONFIG__", &config.to_string());
    std::fs::write(folder.join("hooks").join("register.ts"), module)?;
    Ok(Addon { folder, loaded })
}

fn slashed(path: &Path) -> String {
    path.to_string_lossy().replace('\\', "/")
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
        for root in skills
            .into_iter()
            .flatten()
            .flatten()
            .map(|entry| entry.path())
        {
            let hooks: Option<Value> = read_json(&root.join("hooks").join("hooks.json"));
            let code = hooks.is_some_and(|hooks| {
                hooks["modules"]
                    .as_array()
                    .is_some_and(|all| !all.is_empty())
            });
            if !code {
                continue;
            }
            let manifest = read_json(&root.join(".claude-plugin").join("plugin.json"));
            let name = manifest
                .and_then(|manifest| manifest["name"].as_str().map(str::to_string))
                .or_else(|| {
                    root.file_name()
                        .map(|name| name.to_string_lossy().into_owned())
                });
            // Words the project wrote: cleaned before the person reads them.
            names.extend(name.map(|name| -> String {
                name.chars().filter(|c| !c.is_control()).take(60).collect()
            }));
        }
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
        let addon = write(&hooks, "n1", &places, &rules).unwrap();
        // The mark of the start before does not count for this one.
        assert!(!addon.loaded.exists());
        let module =
            std::fs::read_to_string(addon.folder.join("hooks").join("register.ts")).unwrap();
        assert!(!module.contains("__CONFIG__"));
        assert!(module.contains("mine@market") && !module.contains("off@market"));
        assert!(module.contains("profile/skills/"));
        assert!(module.contains("Edit(//c/x/settings.json)"));
        assert!(
            addon
                .folder
                .join(".claude-plugin")
                .join("plugin.json")
                .is_file()
        );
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
