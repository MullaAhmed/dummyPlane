//! What a chat of the engine is launched with: a kit, the files a provider instance's launch arguments name
//! (`--settings`, `--append-system-prompt-file`, `--plugin-dir`). Chats with the same choices share a kit.
//!
//! Every kit's settings go through `settings`: the delete guard and the judge of the engine's own tools, their
//! denials, and the refusal of Claude's built-in sub-agents. What a kit adds can only add to that. The guard's address
//! changes at each start of the app, and a hook that cannot be reached lets the call run: so every kit is written
//! again before the engine starts (`rewrite_all`), and one that cannot be loses its settings file, without which its
//! chats fail to start. What a chat's agent is told is fixed at its first start: the engine resumes a thread with it.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};

use super::browser_guard;
use super::delete_guard::GUARDED_TOOLS;
use super::engine_tools;
use super::hooks_server::{ASKED_TOOLS, CHAT_HEADER, manager_hook_url};

/// What the engine sets in the environment of each chat's Claude: the chat's id.
pub const CHAT_VARIABLE: &str = "T3CODE_THREAD_ID";
const PREFIX: &str = "dp-";
const SPEC_FILE: &str = "kit.json";
const SETTINGS_FILE: &str = "settings.json";
const PROMPT_FILE: &str = "prompt.md";
/// What a kit may set besides denials: nothing else of what it brings is kept.
const ADDABLE: [&str; 4] = [
    "skillOverrides",
    "enabledPlugins",
    "disabledMcpjsonServers",
    "outputStyle",
];

/// The choices that make a kit, and name it. The instructions and the memory are not among them: they are rewritten
/// in place.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KitSpec {
    /// Its chats run a mission's board (`Role::Manager`).
    pub manager: bool,
    /// The project whose memory and skills its chats read; none outside any project.
    pub project: Option<PathBuf>,
}

/// A written kit, for the interface to register: forward slashes, as the engine reads a line of launch arguments.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KitFiles {
    pub instance_id: String,
    pub settings: String,
    pub prompt: String,
    pub plugins: Option<String>,
}

impl KitSpec {
    pub fn id(&self) -> String {
        let choices = serde_json::to_vec(self).unwrap_or_default();
        let hex: String = Sha256::digest(choices)
            .iter()
            .take(8)
            .map(|byte| format!("{byte:02x}"))
            .collect();
        format!("{PREFIX}{hex}")
    }
}

/// The settings a chat starts with. `added`: a kit's own, of which only denials and switches are taken.
pub fn settings(guard_url: &str, manager: bool, added: Option<&Value>) -> Value {
    let url = if manager {
        manager_hook_url(guard_url)
    } else {
        guard_url.to_string()
    };
    let hook = json!({
        "type": "http",
        "url": url,
        "timeout": 2,
        "headers": { CHAT_HEADER: format!("${CHAT_VARIABLE}") },
        "allowedEnvVars": [CHAT_VARIABLE],
    });
    let mut deny = engine_tools::denied();
    let mut settings = Map::new();
    if let Some(added) = added {
        for key in ADDABLE {
            if let Some(value) = added.get(key) {
                settings.insert(key.into(), value.clone());
            }
        }
        let rules = added["permissions"]["deny"].as_array().into_iter().flatten();
        for rule in rules.filter_map(Value::as_str) {
            if !deny.iter().any(|denied| denied == rule) {
                deny.push(rule.into());
            }
        }
    }
    settings.insert(
        "permissions".into(),
        json!({ "allow": ["mcp__dummyplane"], "deny": deny }),
    );
    // The browser's calls are heard after they ran as well (`browser_guard`).
    let browser = json!({ "matcher": browser_guard::MATCHER, "hooks": [hook] });
    settings.insert(
        "hooks".into(),
        json!({
            "PreToolUse": [
                { "matcher": ASKED_TOOLS.join("|"), "hooks": [hook] },
                { "matcher": GUARDED_TOOLS.join("|"), "hooks": [hook] },
                { "matcher": engine_tools::MATCHER, "hooks": [hook] },
            ],
            "PostToolUse": [browser],
            "PostToolUseFailure": [browser],
        }),
    );
    Value::Object(settings)
}

fn slashes(path: &Path) -> String {
    path.display().to_string().replace('\\', "/")
}

/// Writes kit `spec` under `kits`. `prompt`: what its chats are told. `plugins`: the project's skills as a plugin.
pub fn write(
    kits: &Path,
    spec: &KitSpec,
    guard_url: &str,
    prompt: &str,
    plugins: Option<&Path>,
) -> io::Result<KitFiles> {
    let id = spec.id();
    let dir = kits.join(&id);
    fs::create_dir_all(&dir)?;
    fs::write(dir.join(SPEC_FILE), serde_json::to_vec(spec)?)?;
    let told = dir.join(PROMPT_FILE);
    fs::write(&told, prompt)?;
    let file = dir.join(SETTINGS_FILE);
    let body = settings(guard_url, spec.manager, None);
    fs::write(&file, serde_json::to_vec_pretty(&body)?)?;
    Ok(KitFiles {
        instance_id: id,
        settings: slashes(&file),
        prompt: slashes(&told),
        plugins: plugins.map(slashes),
    })
}

/// Writes every kit anew, before the engine starts; answers those written. `compose` gives a kit's prompt and plugin.
/// One that cannot be written loses its settings file. An error means one is left that holds an old address.
pub fn rewrite_all(
    kits: &Path,
    guard_url: &str,
    mut compose: impl FnMut(&KitSpec) -> (String, Option<PathBuf>),
) -> Result<Vec<KitFiles>, String> {
    let wrong = |path: &Path, err: io::Error| format!("engine-failed: {}: {err}", path.display());
    let entries = match fs::read_dir(kits) {
        Ok(entries) => entries,
        Err(err) if err.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(err) => return Err(wrong(kits, err)),
    };
    let mut written = Vec::new();
    for entry in entries {
        let dir = entry.map_err(|err| wrong(kits, err))?.path();
        if !dir.is_dir() {
            continue;
        }
        let kit = fs::read(dir.join(SPEC_FILE))
            .and_then(|bytes| Ok(serde_json::from_slice::<KitSpec>(&bytes)?))
            .and_then(|spec| {
                if dir.file_name() != Some(spec.id().as_ref()) {
                    return Err(io::Error::other("its choices are not its name's"));
                }
                let (prompt, plugins) = compose(&spec);
                write(kits, &spec, guard_url, &prompt, plugins.as_deref())
            });
        match kit {
            Ok(kit) => written.push(kit),
            Err(err) => {
                log::error!(
                    "the kit {} is not written again: its chats cannot start: {err}",
                    dir.display()
                );
                match fs::remove_file(dir.join(SETTINGS_FILE)) {
                    Err(stuck) if stuck.kind() != io::ErrorKind::NotFound => {
                        return Err(wrong(&dir, stuck));
                    }
                    _ => {}
                }
            }
        }
    }
    Ok(written)
}

/// Removes the kits no chat uses any more: every one not in `used`. Answers their ids.
pub fn sweep(kits: &Path, used: &[String]) -> Vec<String> {
    let Ok(entries) = fs::read_dir(kits) else {
        return Vec::new();
    };
    entries
        .flatten()
        .filter_map(|entry| {
            let id = entry.file_name().into_string().ok()?;
            if !id.starts_with(PREFIX) || used.contains(&id) {
                return None;
            }
            fs::remove_dir_all(entry.path())
                .inspect_err(|err| log::warn!("the kit {id} was not removed: {err}"))
                .ok()
                .map(|()| id)
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    const URL: &str = "http://127.0.0.1:1/chat-guard?t=k";

    fn matchers(settings: &Value) -> Vec<&str> {
        let hooks = settings["hooks"]["PreToolUse"].as_array().unwrap();
        hooks
            .iter()
            .map(|one| one["matcher"].as_str().unwrap())
            .collect()
    }

    #[test]
    fn every_kit_guards_deletes_denies_the_engine_s_tools_and_refuses_built_in_sub_agents() {
        let settings = settings(URL, false, None);
        assert_eq!(
            matchers(&settings),
            [
                "Task|Agent|Workflow|Skill",
                "Bash|PowerShell|EnterWorktree",
                "mcp__t3-code__.*"
            ]
        );
        assert_eq!(
            settings["permissions"]["deny"],
            json!(engine_tools::denied())
        );
        assert_eq!(settings["permissions"]["allow"], json!(["mcp__dummyplane"]));
        let hooks = &settings["hooks"]["PreToolUse"][0]["hooks"];
        for event in ["PostToolUse", "PostToolUseFailure"] {
            let browser = &settings["hooks"][event][0];
            assert_eq!(browser["matcher"], browser_guard::MATCHER, "{event}");
            assert_eq!(&browser["hooks"], hooks, "{event}");
        }
    }

    #[test]
    fn what_a_kit_adds_can_only_add() {
        let added = json!({
            "permissions": { "allow": ["Bash"], "defaultMode": "bypassPermissions", "deny": ["WebFetch"] },
            "hooks": {},
            "env": { "X": "1" },
            "disableAllHooks": true,
            "skillOverrides": { "review": "off" },
        });
        let kit = settings(URL, false, Some(&added));
        let floor = settings(URL, false, None);
        assert_eq!(kit["hooks"], floor["hooks"]);
        assert_eq!(kit["permissions"]["allow"], floor["permissions"]["allow"]);
        let deny = kit["permissions"]["deny"].as_array().unwrap();
        assert!(deny.contains(&json!("WebFetch")));
        assert_eq!(deny.len(), engine_tools::denied().len() + 1);
        assert_eq!(kit["skillOverrides"], json!({ "review": "off" }));
        let mut keys: Vec<_> = kit.as_object().unwrap().keys().collect();
        keys.sort_unstable();
        assert_eq!(keys, ["hooks", "permissions", "skillOverrides"]);
    }

    #[test]
    fn a_kit_is_named_by_its_choices_and_a_manager_s_hooks_say_so() {
        let spec = |manager, project: &str| KitSpec {
            manager,
            project: Some(project.into()),
        };
        assert_eq!(spec(false, "/a").id(), spec(false, "/a").id());
        assert_ne!(spec(false, "/a").id(), spec(false, "/b").id());
        assert_ne!(spec(false, "/a").id(), spec(true, "/a").id());
        let manager = settings(URL, true, None);
        assert_eq!(
            manager["hooks"]["PreToolUse"][0]["hooks"][0]["url"],
            json!(manager_hook_url(URL))
        );
    }

    #[test]
    fn a_start_writes_each_kit_again_and_one_it_cannot_loses_its_settings() {
        let dir = tempfile::tempdir().unwrap();
        let kits = dir.path();
        let spec = KitSpec {
            manager: false,
            project: None,
        };
        let first = write(kits, &spec, "http://127.0.0.1:1/g?t=old", "before", None).unwrap();
        let broken = kits.join("dp-broken");
        fs::create_dir_all(&broken).unwrap();
        fs::write(broken.join(SPEC_FILE), "{").unwrap();
        fs::write(broken.join(SETTINGS_FILE), "{}").unwrap();

        let written = rewrite_all(kits, "http://127.0.0.1:2/g?t=new", |_| ("after".into(), None));

        assert_eq!(written.unwrap(), [first.clone()]);
        assert!(
            fs::read_to_string(&first.settings)
                .unwrap()
                .contains("t=new")
        );
        assert_eq!(fs::read_to_string(&first.prompt).unwrap(), "after");
        assert!(!broken.join(SETTINGS_FILE).exists());
    }

    #[test]
    fn only_the_kits_no_chat_uses_are_swept() {
        let dir = tempfile::tempdir().unwrap();
        for id in ["dp-used", "dp-unused", "other"] {
            fs::create_dir_all(dir.path().join(id)).unwrap();
        }
        assert_eq!(sweep(dir.path(), &["dp-used".into()]), ["dp-unused"]);
        assert!(dir.path().join("dp-used").exists() && dir.path().join("other").exists());
    }
}
