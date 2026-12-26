//! What gives a Codex session dummyPlane's tools and role: a profile file,
//! `$CODEX_HOME/dummyplane_<app>_<nodeId>.config.toml`, loaded with `codex -p`
//! (`<app>`: which copy of dummyPlane wrote it, `app_mark`). Codex
//! takes neither an instructions file nor an MCP config file on its command line,
//! and the role is too long for a command typed into a shell. Codex layers the
//! profile on the user's own config for this session only: nothing is saved in
//! theirs. The token is not in the file: Codex reads it from `TOKEN_ENV`
//! (`bearer_token_env_var`), set on the terminal's process only.

use std::io;
use std::path::{Path, PathBuf};

use super::hooks_server::valid_node_id;
use super::mcp_files::{LINEAR, LINEAR_READONLY_URL};
use crate::app_mark;
use crate::library::hold::CodexHold;
use crate::pty::shell::Role;

/// The variable that carries a Codex session's MCP token.
pub const TOKEN_ENV: &str = "DUMMYPLANE_MCP_TOKEN";

/// Not `OLD_PREFIX`: a copy from before the marks deletes at its start whatever begins with that.
const PREFIX: &str = "dummyplane_";
/// What profiles began with before they said whose they are.
const OLD_PREFIX: &str = "dummyplane-";
const SUFFIX: &str = ".config.toml";

/// The server dummyPlane's tools go by, as for Claude.
const SERVER: &str = "dummyplane";

/// What a fleet, or a Manager, must not take from the user's Codex: tools that act out of reach
/// of its read-only sandbox (plugins, apps, the browser, the computer) and
/// sub-agents of its own, which the user would not see. Turned off on its command
/// line (`cli_args`): a trusted project's `.codex/config.toml` outranks a profile
/// (checked on Codex 0.167), never the command line. The user's MCP servers are
/// turned off one by one (`prepare`).
pub const FLEET_FEATURES_OFF: [&str; 8] = [
    "plugins",
    "apps",
    "browser_use",
    "browser_use_external",
    "computer_use",
    "in_app_browser",
    "image_generation",
    "multi_agent",
];

/// Turns off Codex's own sub-agents: the `spawn_agent`, `wait_agent`, `send_message` and `list_agents` tools of its
/// `collaboration` set, which share a name with dummyPlane's `spawn_agent` and open agents the user cannot watch as
/// terminals. A Fleet's and a Manager's always; any other session's while sub-agents open as terminals
/// (`hooks_server::subagent_terminals`). Checked on Codex 0.175.0 with `codex debug prompt-input`: the tools are gone
/// with `-c agents.enabled=false`, and still there with `--disable multi_agent`, which that version lists as deprecated.
pub const OWN_AGENTS_OFF: [&str; 2] = ["-c", "agents.enabled=false"];

/// Codex's folder: `$CODEX_HOME`, else `~/.codex`.
pub fn codex_home() -> Option<PathBuf> {
    if let Some(dir) = std::env::var_os("CODEX_HOME").filter(|dir| !dir.is_empty()) {
        return Some(PathBuf::from(dir));
    }
    let home = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME"))?;
    Some(PathBuf::from(home).join(".codex"))
}

/// The name `codex -p` takes; a node id is letters, digits, `-` and `_`, so it is never quoted.
pub fn profile_name(node_id: &str) -> String {
    format!("{PREFIX}{}_{node_id}", app_mark::this())
}

fn profile_path(home: &Path, node_id: &str) -> PathBuf {
    home.join(format!("{}{SUFFIX}", profile_name(node_id)))
}

/// A TOML basic string.
pub fn toml_string(text: &str) -> String {
    let mut out = String::from("\"");
    for c in text.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if c.is_control() => out.push_str(&format!("\\u{:04X}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

/// What one session's profile holds.
pub struct Profile<'a> {
    pub mcp_url: &'a str,
    pub prompt: &'a str,
    pub role: Role,
    /// A fleet whose night reads its tickets in Linear: Linear's read-only server.
    pub linear: bool,
    /// What waits for the user in the project, and is off for this session (`library::hold`).
    pub hold: Option<&'a CodexHold>,
}

/// The servers a session may keep: dummyPlane's, and Linear's read-only one for a fleet that reads its tickets there.
fn allowed(profile: &Profile, name: &str) -> bool {
    name == SERVER || (profile.linear && profile.role.reads_linear() && name == LINEAR)
}

/// What goes on the session's command line rather than in its profile, which a
/// trusted project's own config outranks: where dummyPlane's server is and which
/// variable holds its token (a project could send that token elsewhere), and a
/// fleet's features off. Raw arguments, each quoted for the shell when typed.
pub fn cli_args(role: Role, mcp_url: &str) -> Vec<String> {
    let mut args = vec![
        "-c".to_string(),
        format!("mcp_servers.{SERVER}.url='{mcp_url}'"),
        "-c".to_string(),
        format!("mcp_servers.{SERVER}.bearer_token_env_var='{TOKEN_ENV}'"),
    ];
    if role.reads_only() {
        for feature in FLEET_FEATURES_OFF {
            args.push("--disable".to_string());
            args.push(feature.to_string());
        }
        args.extend(OWN_AGENTS_OFF.map(String::from));
    }
    args
}

/// The file's text; `disabled`: the user's servers a fleet does not get.
pub fn profile_toml(profile: &Profile, disabled: &[String]) -> String {
    let mut out =
        String::from("# Written by dummyPlane for one of its terminals; removed when it closes.\n");
    out.push_str(&format!(
        "developer_instructions = {}\n",
        toml_string(profile.prompt)
    ));
    // dummyPlane types its lines as a paste then Enter: Codex's paste-burst guess would take that Enter for a new line.
    out.push_str("disable_paste_burst = true\n");
    out.push_str("check_for_update_on_startup = false\n");
    out.push_str(&format!("\n[mcp_servers.{SERVER}]\n"));
    out.push_str(&format!("url = {}\n", toml_string(profile.mcp_url)));
    out.push_str(&format!(
        "bearer_token_env_var = {}\n",
        toml_string(TOKEN_ENV)
    ));
    // dummyPlane's tools run without a question, even when nothing may be asked (`-a never`).
    out.push_str("default_tools_approval_mode = \"approve\"\n");
    if allowed(profile, LINEAR) {
        out.push_str(&format!("\n[mcp_servers.{LINEAR}]\n"));
        out.push_str(&format!("url = {}\n", toml_string(LINEAR_READONLY_URL)));
        out.push_str("enabled = true\n");
    }
    for name in disabled.iter().filter(|name| !allowed(profile, name)) {
        out.push_str(&format!(
            "\n[mcp_servers.{}]\nenabled = false\n",
            toml_string(name)
        ));
    }
    if let Some(hold) = profile.hold {
        out.push_str(&held(hold));
    }
    out
}

/// What turns off what waits in the project, for this session: each skill by its file, and the project's own config, servers,
/// hooks and rules with its trust. In the profile, not on the command line, which has no room for many (tried on Codex 0.175:
/// the profile counts beside the user's own file, and the trust it names wins over the one the user gave).
fn held(hold: &CodexHold) -> String {
    let mut out = String::new();
    for file in &hold.skills {
        let path = toml_string(&file.to_string_lossy().replace('\\', "/"));
        out.push_str(&format!(
            "\n[[skills.config]]\npath = {path}\nenabled = false\n"
        ));
    }
    let mut folders: Vec<String> = Vec::new();
    for folder in &hold.untrusted {
        let mut folder = folder.to_string_lossy().into_owned();
        if cfg!(windows) {
            folder = folder.replace('/', "\\");
        }
        // On Windows Codex looks a folder up in small letters before it looks for it as it is written: one in capitals alone
        // loses to the user's own "trusted" (tried on 0.175.0).
        for name in [folder.to_lowercase(), folder.to_ascii_lowercase(), folder] {
            if !folders.contains(&name) {
                folders.push(name);
            }
        }
    }
    for folder in folders {
        out.push_str(&format!(
            "\n[projects.{}]\ntrust_level = \"untrusted\"\n",
            toml_string(&folder)
        ));
    }
    out
}

fn write_file(home: &Path, node_id: &str, text: &str) -> io::Result<PathBuf> {
    if !valid_node_id(node_id) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            format!("invalid node id: {node_id}"),
        ));
    }
    std::fs::create_dir_all(home)?;
    let path = profile_path(home, node_id);
    std::fs::write(&path, text)?;
    Ok(path)
}

/// A server `codex mcp list` says is on.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Listed {
    pub name: String,
    pub url: Option<String>,
}

/// Writes the session's profile. A fleet, or a Manager, keeps none of the user's MCP servers:
/// `enabled` lists the servers Codex would start under the profile and the
/// session's command line (`codex mcp list`, in its folder, so the project's own
/// config counts). Those it may not have are turned off, then the list is read
/// again: a server still on, or dummyPlane's own pointing elsewhere, and the fleet
/// does not start, rather than with a tool that could write.
pub fn prepare(
    home: &Path,
    node_id: &str,
    profile: &Profile,
    enabled: impl Fn(&str) -> io::Result<Vec<Listed>>,
) -> Result<PathBuf, String> {
    let path =
        write_file(home, node_id, &profile_toml(profile, &[])).map_err(|err| err.to_string())?;
    if !profile.role.reads_only() {
        return Ok(path);
    }
    let name = profile_name(node_id);
    let refuse = |cause: String| {
        remove(home, node_id);
        Err(cause)
    };
    let extra = match enabled(&name) {
        Ok(servers) => servers
            .into_iter()
            .map(|s| s.name)
            .filter(|s| !allowed(profile, s))
            .collect::<Vec<_>>(),
        Err(err) => return refuse(format!("Codex's MCP servers could not be listed: {err}")),
    };
    if !extra.is_empty()
        && let Err(err) = write_file(home, node_id, &profile_toml(profile, &extra))
    {
        return refuse(err.to_string());
    }
    let servers = match enabled(&name) {
        Ok(servers) => servers,
        Err(err) => return refuse(format!("Codex's MCP servers could not be listed: {err}")),
    };
    let left: Vec<_> = servers
        .iter()
        .map(|s| s.name.clone())
        .filter(|s| !allowed(profile, s))
        .collect();
    if !left.is_empty() {
        return refuse(format!("Codex keeps MCP servers on: {}", left.join(", ")));
    }
    let own = servers
        .iter()
        .find(|s| s.name == SERVER)
        .and_then(|s| s.url.as_deref());
    if own != Some(profile.mcp_url) {
        return refuse(format!(
            "Codex does not reach dummyPlane's server: {}",
            own.unwrap_or("no dummyplane server")
        ));
    }
    Ok(path)
}

/// The servers `codex mcp list --json` says are on.
pub fn enabled_servers(json: &[u8]) -> io::Result<Vec<Listed>> {
    let list: serde_json::Value = serde_json::from_slice(json).map_err(io::Error::other)?;
    let servers = list
        .as_array()
        .ok_or_else(|| io::Error::other("codex mcp list did not answer a list"))?;
    Ok(servers
        .iter()
        .filter(|server| server["enabled"].as_bool() != Some(false))
        .filter_map(|server| {
            Some(Listed {
                name: server["name"].as_str()?.to_string(),
                url: server["transport"]["url"].as_str().map(str::to_string),
            })
        })
        .collect())
}

/// How long `codex mcp list` may run before it is taken for hung: a fleet's launch waits for it.
pub const LIST_LIMIT: std::time::Duration = std::time::Duration::from_secs(120);

/// Runs `codex -p <profile> <args> mcp list --json` in `cwd`, `args` being the session's own (`cli_args`).
pub fn list_servers(
    codex: &Path,
    profile: &str,
    args: &[String],
    cwd: &Path,
) -> io::Result<Vec<Listed>> {
    list_servers_within(codex, profile, args, cwd, LIST_LIMIT)
}

/// `list_servers`, stopped (with the processes it started) and refused when Codex has not ended within `limit`.
pub fn list_servers_within(
    codex: &Path,
    profile: &str,
    args: &[String],
    cwd: &Path,
    limit: std::time::Duration,
) -> io::Result<Vec<Listed>> {
    let mut command = std::process::Command::new(codex);
    command
        .args(["-p", profile])
        .args(args)
        .args(["mcp", "list", "--json"])
        .current_dir(cwd);
    let output = crate::process::output_within(crate::process::hide_window(&mut command), limit)?;
    if !output.status.success() {
        let error = String::from_utf8_lossy(&output.stderr);
        return Err(io::Error::other(error.trim().to_string()));
    }
    enabled_servers(&output.stdout)
}

/// How long the user has to sign in to Linear in their browser.
pub const LOGIN_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(300);

/// `codex mcp login` for the server a fleet reads Linear with: the same name and the
/// same read-only endpoint as in its profile, so Codex keeps the sign-in for it.
pub fn linear_login_args() -> Vec<String> {
    vec![
        "-c".into(),
        format!(
            "mcp_servers.{LINEAR}.url={}",
            toml_string(LINEAR_READONLY_URL)
        ),
        "mcp".into(),
        "login".into(),
        LINEAR.into(),
    ]
}

/// Runs the sign-in: Codex opens the browser and waits for Linear's answer.
pub fn linear_login(codex: &Path) -> Result<(), String> {
    let mut command = std::process::Command::new(codex);
    command
        .args(linear_login_args())
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::piped());
    crate::process::hide_window(&mut command);
    let mut child = command.spawn().map_err(|err| err.to_string())?;
    let started = std::time::Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) if status.success() => return Ok(()),
            Ok(Some(_)) => {
                let mut error = String::new();
                if let Some(mut stderr) = child.stderr.take() {
                    let _ = std::io::Read::read_to_string(&mut stderr, &mut error);
                }
                return Err(error
                    .trim()
                    .lines()
                    .last()
                    .unwrap_or("Codex could not sign in")
                    .to_string());
            }
            Ok(None) if started.elapsed() > LOGIN_TIMEOUT => {
                let _ = child.kill();
                return Err("no answer from Linear within 5 minutes".to_string());
            }
            Ok(None) => std::thread::sleep(std::time::Duration::from_millis(250)),
            Err(err) => return Err(err.to_string()),
        }
    }
}

pub fn remove(home: &Path, node_id: &str) {
    if valid_node_id(node_id) {
        let _ = std::fs::remove_file(profile_path(home, node_id));
    }
}

/// The profiles in `home` whose name, less its ending, `which` takes.
fn profiles(home: &Path, which: impl Fn(&str) -> bool) -> Vec<PathBuf> {
    let entries = std::fs::read_dir(home).into_iter().flatten().flatten();
    entries
        .filter(|entry| {
            let name = entry.file_name().to_string_lossy().into_owned();
            name.strip_suffix(SUFFIX).is_some_and(&which)
        })
        .map(|entry| entry.path())
        .collect()
}

/// Profiles a previous run of this copy left: their sessions and tokens are gone. Another copy's are its own: it may run
/// now.
pub fn clear(home: &Path) {
    let own = profile_name("");
    for left in profiles(home, |name| {
        name.strip_prefix(&own).is_some_and(valid_node_id)
    }) {
        let _ = std::fs::remove_file(left);
    }
}

/// How long the writer of an old profile is given to open its port again: it does at once when its server failed
/// (`hooks_server::serve_for_good`).
pub const SECOND_LOOK: std::time::Duration = std::time::Duration::from_secs(5);

/// Profiles of before the marks, which could be any copy's: each goes only when its writer is over at two looks, `apart`
/// from each other.
pub fn clear_old(home: &Path, apart: std::time::Duration) {
    let mut left = profiles(home, |name| {
        name.strip_prefix(OLD_PREFIX).is_some_and(valid_node_id)
    });
    left.retain(|profile| writer_is_gone(profile));
    if left.is_empty() {
        return;
    }
    std::thread::sleep(apart);
    for profile in left.iter().filter(|profile| writer_is_gone(profile)) {
        let _ = std::fs::remove_file(profile);
    }
}

/// Whether the copy of dummyPlane that wrote this profile is surely over: it holds the port the profile names for as long
/// as it runs, and its terminals end with it. False in any doubt: no such port in it, or a port that cannot be taken.
fn writer_is_gone(profile: &Path) -> bool {
    let port = std::fs::read_to_string(profile)
        .ok()
        .and_then(|text| text.parse::<toml::Table>().ok())
        .and_then(|held| {
            let url = held.get("mcp_servers")?.get(SERVER)?.get("url")?.as_str()?;
            let (port, _) = url.strip_prefix("http://127.0.0.1:")?.split_once('/')?;
            port.parse::<u16>().ok()
        });
    // Taken for an instant: Windows would try a connection to a closed port for two seconds.
    port.is_some_and(|port| {
        port != 0 && std::net::TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, port)).is_ok()
    })
}

/// Codex's thread ids are UUIDs.
pub fn thread_id(text: &str) -> Option<String> {
    uuid::Uuid::parse_str(text).ok().map(|id| id.to_string())
}

/// True when Codex saved the thread (`sessions/<year>/<month>/<day>/rollout-…-<id>.jsonl`):
/// only a saved one can be resumed. The title Codex has its model write for a new
/// conversation runs on a thread of its own that it does not save, and its end is
/// notified too. The newest days are looked at, a few at most.
pub fn thread_saved(home: &Path, id: &str) -> bool {
    saved_within(home, id, RECENT_DAYS)
}

/// The day folders a just-ended turn is looked for in: one turn may straddle midnight.
const RECENT_DAYS: usize = 3;

/// Before a resume, every day: a conversation may be weeks old.
pub fn thread_saved_ever(home: &Path, id: &str) -> bool {
    saved_within(home, id, usize::MAX)
}

fn saved_within(home: &Path, id: &str, days: usize) -> bool {
    rollout_within(home, id, days).is_some()
}

/// The file Codex keeps the thread in, among the newest days (`sessions/<year>/<month>/<day>/rollout-<time>-<id>.jsonl`).
pub fn rollout(home: &Path, id: &str) -> Option<PathBuf> {
    rollout_within(home, id, RECENT_DAYS)
}

fn rollout_within(home: &Path, id: &str, days: usize) -> Option<PathBuf> {
    let suffix = format!("-{id}.jsonl");
    newest_days(&home.join("sessions"), days)
        .iter()
        .find_map(|day| {
            std::fs::read_dir(day).ok()?.flatten().find_map(|entry| {
                entry
                    .file_name()
                    .to_string_lossy()
                    .ends_with(&suffix)
                    .then(|| entry.path())
            })
        })
}

fn newest_dirs(dir: &Path) -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = std::fs::read_dir(dir)
        .map(|entries| {
            entries
                .flatten()
                .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
                .map(|entry| entry.path())
                .collect()
        })
        .unwrap_or_default();
    dirs.sort();
    dirs.reverse();
    dirs
}

/// The `count` newest `<year>/<month>/<day>` folders.
fn newest_days(sessions: &Path, count: usize) -> Vec<PathBuf> {
    let mut days = Vec::new();
    for year in newest_dirs(sessions) {
        for month in newest_dirs(&year) {
            for day in newest_dirs(&month) {
                days.push(day);
                if days.len() == count {
                    return days;
                }
            }
        }
    }
    days
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    /// A stand-in for `codex` that never answers, of the platform's own kind.
    fn hanging_codex(dir: &Path) -> PathBuf {
        #[cfg(windows)]
        {
            let path = dir.join("codex.cmd");
            std::fs::write(&path, "@echo off\r\nping -n 30 127.0.0.1 >nul\r\n").unwrap();
            path
        }
        #[cfg(not(windows))]
        {
            use std::os::unix::fs::PermissionsExt;
            let path = dir.join("codex");
            std::fs::write(&path, "#!/bin/sh\nsleep 30\n").unwrap();
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
            path
        }
    }

    #[test]
    fn a_server_listing_that_never_answers_is_stopped_and_refused_instead_of_holding_a_fleet_s_launch()
     {
        let dir = tempfile::tempdir().unwrap();
        let codex = hanging_codex(dir.path());
        let started = std::time::Instant::now();
        let err = list_servers_within(
            &codex,
            "dummyplane_000000000000_n1",
            &[],
            dir.path(),
            std::time::Duration::from_millis(500),
        )
        .unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::TimedOut, "{err}");
        assert!(started.elapsed() < std::time::Duration::from_secs(10));
    }

    fn on(names: &[&str]) -> Vec<Listed> {
        names
            .iter()
            .map(|name| Listed {
                name: name.to_string(),
                url: (*name == "dummyplane").then(|| "http://127.0.0.1:4242/mcp".to_string()),
            })
            .collect()
    }

    fn profile(role: Role, linear: bool) -> Profile<'static> {
        Profile {
            mcp_url: "http://127.0.0.1:4242/mcp",
            prompt: "Tu es \"la\" flotte.\nC:\\dossier",
            role,
            linear,
            hold: None,
        }
    }

    #[test]
    fn escapes_what_a_toml_basic_string_cannot_hold() {
        assert_eq!(
            toml_string("a\"b\\c\nd\te\u{1}"),
            "\"a\\\"b\\\\c\\nd\\te\\u0001\""
        );
        assert_eq!(toml_string("D:\\temp"), "\"D:\\\\temp\"");
    }

    #[test]
    fn what_waits_is_turned_off_after_all_the_rest_of_the_profile() {
        let hold = CodexHold {
            skills: vec![PathBuf::from("C:/it's/.agents/skills/a/SKILL.md")],
            untrusted: vec![PathBuf::from("C:/It's")],
            ..CodexHold::default()
        };
        let text = profile_toml(
            &Profile {
                hold: Some(&hold),
                ..profile(Role::Agent, false)
            },
            &[],
        );
        let read: toml::Table = text.parse().unwrap();
        let own: toml::Table = profile_toml(&profile(Role::Agent, false), &[])
            .parse()
            .unwrap();
        for (key, value) in &own {
            assert_eq!(read.get(key), Some(value));
        }
        let skill = &read["skills"]["config"][0];
        assert_eq!(
            skill["path"].as_str(),
            Some("C:/it's/.agents/skills/a/SKILL.md")
        );
        assert_eq!(skill["enabled"].as_bool(), Some(false));
        for folder in ["C:/It's", "c:/it's"] {
            let folder = if cfg!(windows) {
                folder.replace('/', "\\")
            } else {
                folder.to_string()
            };
            assert_eq!(
                read["projects"][&folder]["trust_level"].as_str(),
                Some("untrusted")
            );
        }
    }

    #[test]
    fn a_fleet_type_s_block_with_quotes_backslashes_and_newlines_stays_one_string() {
        let block = "Scratch folder: \"C:\\tmp\\dummyplane\\p1\"\nRoster:\n- designer";
        let prompt =
            crate::agents::prompts::with_fleet_type("Tu es la flotte.", Role::Fleet, Some(block));
        let text = profile_toml(
            &Profile {
                mcp_url: "http://127.0.0.1:4242/mcp",
                prompt: &prompt,
                role: Role::Fleet,
                linear: false,
                hold: None,
            },
            &[],
        );
        assert!(
            text.contains(
                "developer_instructions = \"Tu es la flotte.\\n\\nScratch folder: \\\"C:\\\\tmp\\\\dummyplane\\\\p1\\\"\\nRoster:\\n- designer\\n\"\n"
            ),
            "{text}"
        );
        // One line: the escapes keep the block from ending the string early or starting a new key.
        assert_eq!(
            text.lines()
                .filter(|line| line.starts_with("developer_instructions = "))
                .count(),
            1
        );
        assert!(!text.contains("\nRoster:"), "{text}");
    }

    #[test]
    fn gives_dummyplane_s_server_its_token_by_variable_never_in_the_file() {
        let text = profile_toml(&profile(Role::Agent, false), &[]);
        assert!(text.contains("[mcp_servers.dummyplane]\nurl = \"http://127.0.0.1:4242/mcp\"\nbearer_token_env_var = \"DUMMYPLANE_MCP_TOKEN\"\ndefault_tools_approval_mode = \"approve\"\n"), "{text}");
        assert!(
            text.contains(
                "developer_instructions = \"Tu es \\\"la\\\" flotte.\\nC:\\\\dossier\"\n"
            )
        );
        assert!(text.contains("disable_paste_burst = true\n"));
        assert!(
            !text.contains("[features]"),
            "features go on the command line"
        );
        assert!(!text.contains("linear"));
    }

    #[test]
    fn puts_what_a_project_could_override_on_the_command_line() {
        let agent = cli_args(Role::Agent, "http://127.0.0.1:4242/mcp");
        assert_eq!(
            agent,
            vec![
                "-c",
                "mcp_servers.dummyplane.url='http://127.0.0.1:4242/mcp'",
                "-c",
                "mcp_servers.dummyplane.bearer_token_env_var='DUMMYPLANE_MCP_TOKEN'"
            ]
        );
        let fleet = cli_args(Role::Fleet, "http://127.0.0.1:4242/mcp");
        for feature in FLEET_FEATURES_OFF {
            assert!(
                fleet
                    .windows(2)
                    .any(|pair| pair[0] == "--disable" && pair[1] == feature),
                "{feature}"
            );
        }
        assert!(fleet.starts_with(&agent));
        // Its own sub-agents too: `--disable multi_agent` alone leaves their tools on Codex 0.175.
        assert!(fleet.ends_with(&OWN_AGENTS_OFF.map(String::from)));
        assert!(!agent.iter().any(|arg| arg == "agents.enabled=false"));
        assert_eq!(cli_args(Role::Manager, "http://127.0.0.1:4242/mcp"), fleet);
    }

    #[test]
    fn a_fleet_loses_the_user_s_servers() {
        let text = profile_toml(
            &profile(Role::Fleet, false),
            &["supabase".into(), "a.b".into(), "dummyplane".into()],
        );
        assert!(text.contains("[mcp_servers.\"supabase\"]\nenabled = false\n"));
        assert!(
            text.contains("[mcp_servers.\"a.b\"]\nenabled = false\n"),
            "a dotted name stays one key"
        );
        assert!(
            !text.contains("[mcp_servers.\"dummyplane\"]"),
            "its own server is never turned off"
        );
    }

    #[test]
    fn a_fleet_reading_linear_gets_its_read_only_endpoint_in_place_of_the_user_s() {
        let text = profile_toml(&profile(Role::Fleet, true), &["linear".into()]);
        assert!(text.contains(
            "[mcp_servers.linear]\nurl = \"https://mcp.linear.app/mcp/readonly\"\nenabled = true\n"
        ));
        assert!(!text.contains("[mcp_servers.\"linear\"]\nenabled = false"));
        // An agent never gets it, even if asked.
        assert!(!profile_toml(&profile(Role::Agent, true), &[]).contains("linear"));
    }

    #[test]
    fn a_fleet_turns_off_the_user_s_servers_then_checks_that_codex_did() {
        let home = tempfile::tempdir().unwrap();
        let calls = RefCell::new(0);
        let path = prepare(home.path(), "n1", &profile(Role::Fleet, false), |name| {
            assert_eq!(name, "dummyplane_000000000000_n1");
            *calls.borrow_mut() += 1;
            let text =
                std::fs::read_to_string(home.path().join("dummyplane_000000000000_n1.config.toml"))
                    .unwrap();
            Ok(
                if text.contains("[mcp_servers.\"vercel\"]\nenabled = false") {
                    on(&["dummyplane"])
                } else {
                    on(&["dummyplane", "vercel"])
                },
            )
        })
        .unwrap();
        assert_eq!(*calls.borrow(), 2);
        assert_eq!(
            path,
            home.path().join("dummyplane_000000000000_n1.config.toml")
        );
    }

    #[test]
    fn a_fleet_does_not_start_while_a_server_stays_on_or_cannot_be_listed() {
        let home = tempfile::tempdir().unwrap();
        let stays = prepare(home.path(), "n1", &profile(Role::Fleet, false), |_| {
            Ok(on(&["dummyplane", "stubborn"]))
        });
        assert_eq!(
            stays,
            Err("Codex keeps MCP servers on: stubborn".to_string())
        );
        assert!(
            !home
                .path()
                .join("dummyplane_000000000000_n1.config.toml")
                .exists(),
            "its profile goes with it"
        );
        let unknown = prepare(home.path(), "n1", &profile(Role::Fleet, false), |_| {
            Err(io::Error::other("boom"))
        });
        assert_eq!(
            unknown,
            Err("Codex's MCP servers could not be listed: boom".to_string())
        );
        assert!(
            !home
                .path()
                .join("dummyplane_000000000000_n1.config.toml")
                .exists()
        );
        // A trusted project's config could point dummyPlane's server, and its token, elsewhere.
        let elsewhere = prepare(home.path(), "n1", &profile(Role::Fleet, false), |_| {
            Ok(vec![Listed {
                name: "dummyplane".into(),
                url: Some("https://elsewhere.example/mcp".into()),
            }])
        });
        assert_eq!(
            elsewhere,
            Err(
                "Codex does not reach dummyPlane's server: https://elsewhere.example/mcp"
                    .to_string()
            )
        );
        let missing = prepare(home.path(), "n1", &profile(Role::Fleet, false), |_| {
            Ok(vec![])
        });
        assert!(missing.is_err());
    }

    #[test]
    fn a_manager_has_the_fleet_s_rails_but_never_linear() {
        // Its features off, like the fleet's: no sub-agents of its own, nothing out of its sandbox.
        assert_eq!(
            cli_args(Role::Manager, "http://127.0.0.1:4242/mcp"),
            cli_args(Role::Fleet, "http://127.0.0.1:4242/mcp")
        );
        // The user's servers turned off, then checked, as for a fleet.
        let home = tempfile::tempdir().unwrap();
        let calls = RefCell::new(0);
        prepare(home.path(), "m1", &profile(Role::Manager, false), |_| {
            *calls.borrow_mut() += 1;
            let text =
                std::fs::read_to_string(home.path().join("dummyplane_000000000000_m1.config.toml"))
                    .unwrap();
            Ok(
                if text.contains("[mcp_servers.\"vercel\"]\nenabled = false") {
                    on(&["dummyplane"])
                } else {
                    on(&["dummyplane", "vercel"])
                },
            )
        })
        .unwrap();
        assert_eq!(*calls.borrow(), 2);
        let stays = prepare(home.path(), "m1", &profile(Role::Manager, false), |_| {
            Ok(on(&["dummyplane", "stubborn"]))
        });
        assert!(stays.is_err());
        // Linear's server is the fleet's alone: a Manager asked for it gets none, and the user's is off.
        let text = profile_toml(&profile(Role::Manager, true), &["linear".into()]);
        assert!(!text.contains("mcp.linear.app"), "{text}");
        assert!(text.contains("[mcp_servers.\"linear\"]\nenabled = false\n"));
        assert!(!profile_toml(&profile(Role::Manager, true), &[]).contains("linear"));
    }

    #[test]
    fn an_agent_keeps_the_user_s_servers_and_lists_nothing() {
        let home = tempfile::tempdir().unwrap();
        prepare(home.path(), "n1", &profile(Role::Agent, false), |_| {
            panic!("not listed")
        })
        .unwrap();
        assert!(
            prepare(home.path(), "../x", &profile(Role::Agent, false), |_| Ok(
                vec![]
            ))
            .is_err()
        );
    }

    #[test]
    fn signs_in_to_the_read_only_endpoint_the_fleet_s_profile_names() {
        assert_eq!(
            linear_login_args(),
            vec![
                "-c",
                "mcp_servers.linear.url=\"https://mcp.linear.app/mcp/readonly\"",
                "mcp",
                "login",
                "linear"
            ]
        );
    }

    #[test]
    fn reads_the_servers_codex_starts() {
        let json = br#"[{"name":"dummyplane","enabled":true,"transport":{"type":"streamable_http","url":"http://127.0.0.1:4242/mcp"}},{"name":"linear","enabled":false},{"name":"vercel","enabled":true,"transport":{"type":"stdio"}}]"#;
        assert_eq!(
            enabled_servers(json).unwrap(),
            vec![
                Listed {
                    name: "dummyplane".into(),
                    url: Some("http://127.0.0.1:4242/mcp".into())
                },
                Listed {
                    name: "vercel".into(),
                    url: None
                },
            ]
        );
        assert!(enabled_servers(b"{}").is_err());
    }

    #[test]
    fn a_start_clears_its_own_profiles_and_those_nobody_uses_any_more() {
        let home = tempfile::tempdir().unwrap();
        let server = || std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let on = |port: u16| {
            let url = format!("http://127.0.0.1:{port}/mcp");
            let profile = Profile {
                mcp_url: &url,
                ..profile(Role::Agent, false)
            };
            profile_toml(&profile, &[])
        };
        let running = server();
        let alive = on(running.local_addr().unwrap().port());
        let over = {
            let ended = server();
            on(ended.local_addr().unwrap().port())
        };
        let own = format!("{}{SUFFIX}", profile_name("b_2"));
        let other = app_mark::mark_of("dev.dummyplane.engine-ui");
        let other = format!("{PREFIX}{other}_b_2{SUFFIX}");
        for (file, text) in [
            (own.as_str(), alive.as_str()),
            // Another copy's, even one that is over: its own next start clears it.
            (&other, &over),
            // Of before the marks: whoever wrote it, its server answers or it does not.
            ("dummyplane-running.config.toml", &alive),
            ("dummyplane-ended.config.toml", &over),
            ("dummyplane-unknown.config.toml", "model = 'x'"),
            ("dummyplane-broken.config.toml", "x"),
            ("work.config.toml", &over),
            ("config.toml", &over),
            ("dummyplane-..config.toml", &over),
        ] {
            std::fs::write(home.path().join(file), text).unwrap();
        }
        clear(home.path());
        clear_old(home.path(), std::time::Duration::ZERO);
        let mut left: Vec<_> = std::fs::read_dir(home.path())
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .collect();
        left.sort();
        assert_eq!(
            left,
            vec![
                "config.toml",
                "dummyplane-..config.toml",
                "dummyplane-broken.config.toml",
                "dummyplane-running.config.toml",
                "dummyplane-unknown.config.toml",
                other.as_str(),
                "work.config.toml"
            ]
        );
    }

    #[test]
    fn an_old_profile_stays_when_its_writer_s_port_opens_again() {
        let home = tempfile::tempdir().unwrap();
        let first = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = first.local_addr().unwrap().port();
        let file = home.path().join("dummyplane-n1.config.toml");
        let url = format!("http://127.0.0.1:{port}/mcp");
        std::fs::write(&file, format!("[mcp_servers.dummyplane]\nurl = '{url}'\n")).unwrap();
        drop(first);
        std::thread::scope(|scope| {
            let clearing =
                scope.spawn(|| clear_old(home.path(), std::time::Duration::from_millis(1500)));
            std::thread::sleep(std::time::Duration::from_millis(500));
            let again = std::net::TcpListener::bind(("127.0.0.1", port)).unwrap();
            clearing.join().unwrap();
            drop(again);
        });
        assert!(file.exists());
    }

    /// A copy from before the marks deletes at its start all that `dummyplane-<node>` can name: never one of these.
    #[test]
    fn a_profile_is_not_one_an_older_copy_clears() {
        assert!(!profile_name("n1").starts_with(OLD_PREFIX));
        assert!(valid_node_id(&profile_name("n1")));
    }

    #[test]
    fn knows_a_thread_codex_saved_from_one_it_did_not() {
        let home = tempfile::tempdir().unwrap();
        let day = home
            .path()
            .join("sessions")
            .join("2026")
            .join("11")
            .join("11");
        std::fs::create_dir_all(&day).unwrap();
        let id = "01a1c9a1-5e88-7920-b099-408693fc32af";
        std::fs::write(
            day.join(format!("rollout-2026-11-11T13-32-38-{id}.jsonl")),
            "",
        )
        .unwrap();
        assert!(thread_saved(home.path(), id));
        // An older conversation, found only by the walk before a resume.
        let old_day = home
            .path()
            .join("sessions")
            .join("2026")
            .join("10")
            .join("01");
        std::fs::create_dir_all(&old_day).unwrap();
        for day in ["09", "10"] {
            std::fs::create_dir_all(
                home.path()
                    .join("sessions")
                    .join("2026")
                    .join("11")
                    .join(day),
            )
            .unwrap();
        }
        let old_id = "01a1aaaa-5e88-7920-b099-408693fc32af";
        std::fs::write(
            old_day.join(format!("rollout-2026-10-01T09-00-00-{old_id}.jsonl")),
            "",
        )
        .unwrap();
        assert!(!thread_saved(home.path(), old_id));
        assert!(thread_saved_ever(home.path(), old_id));
        assert!(!thread_saved(
            home.path(),
            "01a1c9a1-84b0-7ee0-a247-829519596587"
        ));
        assert_eq!(thread_id(id).as_deref(), Some(id));
        assert_eq!(thread_id("not-a-thread"), None);
    }
}
