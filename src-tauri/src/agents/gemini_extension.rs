//! What gives a Gemini session dummyPlane's tools, its role and its hooks: one extension, `dummyplane`, that the
//! person agrees to link once (`gemini extensions link <folder>`: Gemini puts it in `~/.gemini/extensions`, dummyPlane
//! never writes there). Gemini has no per-launch MCP file nor a per-session settings file a normal user can use
//! (its system settings must be owned by an administrator), so the extension is static and each launch gives it its
//! values through the terminal's environment (`session_env`) and picks it with `-e dummyplane`.
//!
//! Built from Gemini CLI 0.73.0's documentation, not run: Gemini is not installed on the build machine. Whether an
//! extension's `mcpServers` expand `$VAR` in `httpUrl` and `headers` from the environment its manifest declares
//! (`settings[].envVar`), whether its hooks run on Windows and whether `Notification` fires without
//! `general.enableNotifications` are the questions of AN-24; until it is run, the cells of the table say `probe`.

use std::io;
use std::path::{Path, PathBuf};

use serde_json::{Value, json};

/// The extension's name, and the MCP server's inside it (Gemini names a tool `mcp_<server>_<tool>`: no `_` here).
pub const NAME: &str = "dummyplane";

/// The environment each launch gives the extension.
pub const URL_ENV: &str = "DUMMYPLANE_MCP_URL";
pub const TOKEN_ENV: &str = "DUMMYPLANE_MCP_TOKEN";
pub const ROLE_ENV: &str = "DUMMYPLANE_ROLE_FILE";
pub const HOOK_URL_ENV: &str = "DUMMYPLANE_HOOK_URL";
pub const HOOK_TOKEN_ENV: &str = "DUMMYPLANE_HOOK_TOKEN";

const SCRIPT_NAME: &str = "dummyplane-hook.mjs";
const SCRIPT: &str = include_str!("gemini_hook.mjs");

/// The events the hook is told, with the name of each hook.
const EVENTS: [(&str, &str); 4] = [
    ("SessionStart", "dummyplane-role"),
    ("BeforeAgent", "dummyplane-working"),
    ("AfterAgent", "dummyplane-idle"),
    ("Notification", "dummyplane-waiting"),
];

/// The values of one launch, as the environment of its terminal.
pub struct SessionEnv<'a> {
    pub mcp_url: &'a str,
    pub mcp_token: &'a str,
    pub role_file: &'a Path,
    /// This node's route on the local server, without the token.
    pub hook_url: &'a str,
    pub hook_token: &'a str,
}

pub fn session_env(env: &SessionEnv) -> Vec<(String, String)> {
    [
        (URL_ENV, env.mcp_url.to_string()),
        (TOKEN_ENV, env.mcp_token.to_string()),
        (ROLE_ENV, env.role_file.display().to_string()),
        (HOOK_URL_ENV, env.hook_url.to_string()),
        (HOOK_TOKEN_ENV, env.hook_token.to_string()),
    ]
    .into_iter()
    .map(|(key, value)| (key.to_string(), value))
    .collect()
}

/// The manifest: dummyPlane's server over HTTP with the token from the environment (`trust`: its tools run without
/// a confirmation at every call, or a night stalls on every `step` and `report`), and the variables it reads.
pub fn manifest() -> Value {
    let setting = |name: &str, env: &str, sensitive: bool| {
        json!({
            "name": name,
            "description": "Set by dummyPlane when it starts a Gemini terminal; there is nothing to enter here.",
            "envVar": env,
            "sensitive": sensitive,
        })
    };
    json!({
        "name": NAME,
        "version": "1.0.0",
        "description": "dummyPlane's tools, role and activity hooks for the Gemini terminals it starts.",
        "mcpServers": {
            NAME: {
                "httpUrl": format!("${URL_ENV}"),
                "headers": { "Authorization": format!("Bearer ${TOKEN_ENV}") },
                "trust": true,
            }
        },
        "settings": [
            setting("dummyPlane MCP address", URL_ENV, false),
            setting("dummyPlane MCP token", TOKEN_ENV, true),
            setting("dummyPlane role file", ROLE_ENV, false),
            setting("dummyPlane hook address", HOOK_URL_ENV, false),
            setting("dummyPlane hook token", HOOK_TOKEN_ENV, true),
        ],
    })
}

/// The hooks: each runs the script under node with the event's name. The script's path is absolute (the extension is
/// linked in place), in double quotes, which PowerShell and a POSIX shell both read.
pub fn hooks_json(script: &Path) -> Value {
    let script = script.display().to_string();
    let hooks: serde_json::Map<String, Value> = EVENTS
        .iter()
        .map(|(event, name)| {
            let hook = json!({
                "name": name,
                "type": "command",
                "command": format!("node \"{script}\" {event}"),
                "timeout": 5000,
            });
            (event.to_string(), json!([{ "hooks": [hook] }]))
        })
        .collect();
    json!({ "hooks": hooks })
}

/// Makes the extension's folder `<root>/dummyplane` (its three files, each rewritten only when it differs), and
/// answers it: what `gemini extensions link` is given.
pub fn write(root: &Path) -> io::Result<PathBuf> {
    let dir = root.join(NAME);
    let hooks = dir.join("hooks");
    std::fs::create_dir_all(&hooks)?;
    let script = hooks.join(SCRIPT_NAME);
    keep(&dir.join("gemini-extension.json"), &pretty(&manifest())?)?;
    keep(&hooks.join("hooks.json"), &pretty(&hooks_json(&script))?)?;
    keep(&script, SCRIPT)?;
    Ok(dir)
}

fn pretty(value: &Value) -> io::Result<String> {
    serde_json::to_string_pretty(value)
        .map(|text| text + "\n")
        .map_err(io::Error::other)
}

fn keep(path: &Path, text: &str) -> io::Result<()> {
    if std::fs::read_to_string(path).is_ok_and(|old| old == text) {
        return Ok(());
    }
    std::fs::write(path, text)
}

/// Gemini's home: `$GEMINI_CLI_HOME`, else the user's (it makes `.gemini` inside).
fn gemini_home() -> Option<PathBuf> {
    if let Some(dir) = std::env::var_os("GEMINI_CLI_HOME").filter(|dir| !dir.is_empty()) {
        return Some(PathBuf::from(dir));
    }
    std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)
}

/// Gemini's own folder (`.gemini` in its home): where it keeps its conversations and its extensions.
pub fn gemini_dir() -> Option<PathBuf> {
    gemini_home().map(|home| home.join(".gemini"))
}

/// Whether the extension is in Gemini's extensions folder, linked or installed. Read only: dummyPlane never writes
/// there; that is `gemini extensions link`'s own doing, once the person has agreed.
pub fn linked() -> bool {
    gemini_home().is_some_and(|home| linked_in(&home))
}

pub fn linked_in(home: &Path) -> bool {
    home.join(".gemini").join("extensions").join(NAME).exists()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_server_is_named_without_an_underscore_and_trusted_with_its_token_from_the_environment() {
        let manifest = manifest();
        assert_eq!(manifest["name"], NAME);
        assert!(
            !NAME.contains('_'),
            "Gemini names its tools mcp_<server>_<tool>"
        );
        let server = &manifest["mcpServers"][NAME];
        assert_eq!(server["httpUrl"], "$DUMMYPLANE_MCP_URL");
        assert_eq!(
            server["headers"]["Authorization"],
            "Bearer $DUMMYPLANE_MCP_TOKEN"
        );
        assert_eq!(server["trust"], true);
        // The token is a variable's name, never a value, in a file left on disk.
        assert!(!manifest.to_string().contains("tok-"));
    }

    #[test]
    fn every_variable_the_launch_sets_is_declared_and_every_declared_one_is_set() {
        let declared: Vec<String> = manifest()["settings"]
            .as_array()
            .unwrap()
            .iter()
            .map(|s| s["envVar"].as_str().unwrap().to_string())
            .collect();
        let set: Vec<String> = session_env(&SessionEnv {
            mcp_url: "http://127.0.0.1:1/mcp",
            mcp_token: "tok-secret",
            role_file: Path::new("C:/data/mcp/n1.md"),
            hook_url: "http://127.0.0.1:1/hook/gemini/n1",
            hook_token: "hook-secret",
        })
        .into_iter()
        .map(|(key, _)| key)
        .collect();
        assert_eq!(declared, set);
        // Only the two secrets are marked so.
        let secret = |s: &Value| s["sensitive"] == true;
        let secrets = manifest()["settings"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|s| secret(s))
            .count();
        assert_eq!(secrets, 2);
    }

    #[test]
    fn a_hook_runs_the_script_for_each_event_it_is_told_in_quotes() {
        let hooks = hooks_json(Path::new(
            "C:/data/gemini extension/hooks/dummyplane-hook.mjs",
        ));
        for (event, name) in EVENTS {
            let hook = &hooks["hooks"][event][0]["hooks"][0];
            assert_eq!(hook["name"], name);
            assert_eq!(hook["type"], "command");
            assert_eq!(
                hook["command"],
                format!("node \"C:/data/gemini extension/hooks/dummyplane-hook.mjs\" {event}")
            );
        }
        // The four events dummyPlane's route reads (`activity::gemini_activity`) and the role: nothing else is hooked.
        assert_eq!(hooks["hooks"].as_object().unwrap().len(), 4);
    }

    #[test]
    fn the_script_answers_json_whatever_happens_and_reads_only_what_the_launch_gave_it() {
        assert!(SCRIPT.contains("DUMMYPLANE_ROLE_FILE"));
        assert!(SCRIPT.contains("DUMMYPLANE_HOOK_URL"));
        assert!(SCRIPT.contains("DUMMYPLANE_HOOK_TOKEN"));
        assert!(SCRIPT.contains("additionalContext"));
        // A failed post or a missing file must not stop the session.
        assert!(SCRIPT.contains("catch"));
    }

    #[test]
    fn the_folder_is_written_whole_and_left_alone_when_it_is_up_to_date() {
        let root = tempfile::tempdir().unwrap();
        let dir = write(root.path()).unwrap();
        assert_eq!(dir, root.path().join(NAME));
        for file in [
            "gemini-extension.json",
            "hooks/hooks.json",
            "hooks/dummyplane-hook.mjs",
        ] {
            assert!(dir.join(file).is_file(), "{file}");
        }
        let hooks: Value =
            serde_json::from_str(&std::fs::read_to_string(dir.join("hooks/hooks.json")).unwrap())
                .unwrap();
        let command = hooks["hooks"]["Notification"][0]["hooks"][0]["command"]
            .as_str()
            .unwrap();
        assert!(command.contains(&dir.join("hooks").join(SCRIPT_NAME).display().to_string()));
        let before = std::fs::metadata(dir.join("gemini-extension.json"))
            .unwrap()
            .modified()
            .unwrap();
        write(root.path()).unwrap();
        let after = std::fs::metadata(dir.join("gemini-extension.json"))
            .unwrap()
            .modified()
            .unwrap();
        assert_eq!(before, after, "an up-to-date file is not rewritten");
        // A changed one is made again.
        std::fs::write(dir.join("hooks/hooks.json"), "{}").unwrap();
        write(root.path()).unwrap();
        assert!(
            std::fs::read_to_string(dir.join("hooks/hooks.json"))
                .unwrap()
                .contains("Notification")
        );
    }

    #[test]
    fn it_is_linked_when_gemini_has_it_in_its_extensions_folder() {
        let home = tempfile::tempdir().unwrap();
        assert!(!linked_in(home.path()));
        std::fs::create_dir_all(home.path().join(".gemini/extensions").join(NAME)).unwrap();
        assert!(linked_in(home.path()));
    }
}
