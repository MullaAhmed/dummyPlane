//! The saved conversations of Claude, Gemini and Grok Build, checked before resuming one.

use std::path::{Path, PathBuf};

use crate::pty::shell::{Agent, ClaudeMode};

/// Past this length Claude Code shortens a folder name with a hash.
const MAX_FOLDER_NAME: usize = 200;

/// The folder of `<config>/projects` where Claude Code keeps the conversations
/// started in `cwd`: every UTF-16 unit that is not an ASCII letter or digit
/// becomes `-`. `None` for a path too long to name without Claude's hash.
pub fn project_folder(cwd: &Path) -> Option<String> {
    let units: Vec<u16> = cwd.to_string_lossy().encode_utf16().collect();
    if units.len() > MAX_FOLDER_NAME {
        return None;
    }
    Some(
        units
            .iter()
            .map(|&unit| match char::from_u32(u32::from(unit)) {
                Some(c) if c.is_ascii_alphanumeric() => c,
                _ => '-',
            })
            .collect(),
    )
}

/// How to start Claude: resuming a conversation that was never saved (an agent
/// that never got a message) or continuing in a folder without any makes
/// Claude fail back to the bare shell, so both start a new conversation under
/// the same id instead. When it cannot tell, the mode is kept.
pub fn launch_mode(
    mode: ClaudeMode,
    session: &str,
    cwd: &Path,
    config: Option<&Path>,
) -> ClaudeMode {
    if mode == ClaudeMode::New {
        return mode;
    }
    let Some(Ok(entries)) = config.map(|config| std::fs::read_dir(config.join("projects"))) else {
        return mode;
    };
    let folders: Vec<PathBuf> = entries
        .filter_map(Result::ok)
        .map(|entry| entry.path())
        .filter(|path| path.is_dir())
        .collect();
    let found = match mode {
        ClaudeMode::Resume => {
            let file = format!("{session}.jsonl");
            folders.iter().any(|folder| folder.join(&file).is_file())
        }
        _ => {
            let Some(name) = project_folder(cwd) else {
                return mode;
            };
            folders
                .iter()
                .filter(|folder| {
                    folder
                        .file_name()
                        .is_some_and(|folder| folder.to_string_lossy().eq_ignore_ascii_case(&name))
                })
                .any(|folder| holds_conversation(folder))
        }
    };
    if found { mode } else { ClaudeMode::New }
}

/// Gemini's and Grok Build's conversations, saved where each CLI keeps them, read from their docs and sources (neither
/// CLI is installed on the build machine): a launch that resumes one that was never saved (an agent that never got a
/// message) would fail back to the bare shell, as Claude's does, so it starts a new conversation under the same id.
/// When the store cannot be read, the mode is kept.
pub fn saved_session_mode(agent: Agent, mode: ClaudeMode, session: &str) -> ClaudeMode {
    match agent {
        Agent::Gemini => gemini_launch_mode(mode, session, gemini_dir().as_deref()),
        Agent::Grok => grok_launch_mode(mode, session, grok_dir().as_deref()),
        _ => mode,
    }
}

fn user_home() -> Option<PathBuf> {
    std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)
}

/// Gemini's folder: `$GEMINI_CLI_HOME/.gemini`, else `~/.gemini`.
fn gemini_dir() -> Option<PathBuf> {
    let home = std::env::var_os("GEMINI_CLI_HOME")
        .filter(|dir| !dir.is_empty())
        .map(PathBuf::from)
        .or_else(user_home)?;
    Some(home.join(".gemini"))
}

/// Grok Build's folder: `$GROK_HOME`, else `~/.grok`.
fn grok_dir() -> Option<PathBuf> {
    if let Some(dir) = std::env::var_os("GROK_HOME").filter(|dir| !dir.is_empty()) {
        return Some(PathBuf::from(dir));
    }
    Some(user_home()?.join(".grok"))
}

/// The folders of a CLI's store (`dir/<store>/*`): none when its home is there but the store is not (nothing was ever
/// saved), and `None` when even the home is not (it cannot be told).
fn store_folders(dir: &Path, store: &str) -> Option<Vec<PathBuf>> {
    match std::fs::read_dir(dir.join(store)) {
        Ok(entries) => Some(
            entries
                .filter_map(Result::ok)
                .map(|entry| entry.path())
                .filter(|path| path.is_dir())
                .collect(),
        ),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound && dir.is_dir() => Some(Vec::new()),
        Err(_) => None,
    }
}

/// Gemini keeps a conversation in `tmp/<project>/chats/session-<time>-<first 8 of its id>.json`. Its id is looked for
/// in the name, and in the first bytes of each file where the name does not carry it.
pub fn gemini_launch_mode(mode: ClaudeMode, session: &str, gemini: Option<&Path>) -> ClaudeMode {
    if mode != ClaudeMode::Resume {
        return mode;
    }
    let Some(projects) = gemini.and_then(|dir| store_folders(dir, "tmp")) else {
        return mode;
    };
    let short = session.get(..8).unwrap_or(session);
    let found = projects.iter().any(|project| {
        std::fs::read_dir(project.join("chats")).is_ok_and(|chats| {
            chats.filter_map(Result::ok).any(|chat| {
                chat.file_name().to_string_lossy().contains(short)
                    || file_head_has(&chat.path(), session)
            })
        })
    });
    if found { mode } else { ClaudeMode::New }
}

/// Grok keeps a conversation in `sessions/<encoded folder>/<id>/`. `-r` of an id it has not saved is an error, and `-s`
/// of one it has is too: the mode follows what is there.
pub fn grok_launch_mode(mode: ClaudeMode, session: &str, grok: Option<&Path>) -> ClaudeMode {
    if !matches!(mode, ClaudeMode::Resume | ClaudeMode::New) {
        return mode;
    }
    let Some(folders) = grok.and_then(|dir| store_folders(dir, "sessions")) else {
        return mode;
    };
    let found = folders.iter().any(|folder| folder.join(session).is_dir());
    match (mode, found) {
        (ClaudeMode::Resume, false) => ClaudeMode::New,
        (ClaudeMode::New, true) => ClaudeMode::Resume,
        _ => mode,
    }
}

/// Whether the first few KB of a file hold `needle`.
fn file_head_has(path: &Path, needle: &str) -> bool {
    use std::io::Read;
    let Ok(file) = std::fs::File::open(path) else {
        return false;
    };
    let mut head = Vec::new();
    let _ = file.take(4096).read_to_end(&mut head);
    String::from_utf8_lossy(&head).contains(needle)
}

fn holds_conversation(folder: &Path) -> bool {
    std::fs::read_dir(folder).is_ok_and(|entries| {
        entries
            .filter_map(Result::ok)
            .any(|entry| entry.path().extension().is_some_and(|ext| ext == "jsonl"))
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pty::shell::ClaudeMode;
    use std::fs;
    use std::path::Path;

    const ID: &str = "0b9c4b5e-6f1a-4c39-9d2e-8f6c2d1a7e10";

    fn config_with(files: &[&str]) -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir_all(dir.path().join("projects")).unwrap();
        for file in files {
            let path = dir.path().join("projects").join(file);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, b"{}").unwrap();
        }
        dir
    }

    #[test]
    fn claude_names_a_project_folder_after_its_path() {
        assert_eq!(
            project_folder(Path::new(
                r"C:\Users\Spectrum\Documents\02_Code_Projects\dummyplane"
            ))
            .as_deref(),
            Some("C--Users-Spectrum-Documents-02-Code-Projects-dummyplane")
        );
        assert_eq!(
            project_folder(Path::new(r"C:\Dév\x")).as_deref(),
            Some("C--D-v-x")
        );
        assert_eq!(
            project_folder(&Path::new("C:\\").join("a".repeat(250))),
            None
        );
    }

    #[test]
    fn resumes_a_conversation_that_exists() {
        let config = config_with(&[&format!("C--code-app/{ID}.jsonl")]);
        let mode = launch_mode(
            ClaudeMode::Resume,
            ID,
            Path::new(r"C:\code\app"),
            Some(config.path()),
        );
        assert_eq!(mode, ClaudeMode::Resume);
    }

    #[test]
    fn starts_a_new_conversation_under_the_same_id_when_none_was_saved() {
        let config = config_with(&["C--code-app/other.jsonl"]);
        let mode = launch_mode(
            ClaudeMode::Resume,
            ID,
            Path::new(r"C:\code\app"),
            Some(config.path()),
        );
        assert_eq!(mode, ClaudeMode::New);
    }

    #[test]
    fn finds_a_conversation_saved_under_another_folder_case() {
        let config = config_with(&[&format!("c--code-app/{ID}.jsonl")]);
        let mode = launch_mode(
            ClaudeMode::Resume,
            ID,
            Path::new(r"C:\code\app"),
            Some(config.path()),
        );
        assert_eq!(mode, ClaudeMode::Resume);
    }

    #[test]
    fn continues_only_a_folder_that_has_a_conversation() {
        let config = config_with(&["C--code-app/x.jsonl", "c--code-lower/y.jsonl"]);
        let continued = |cwd: &str| {
            launch_mode(
                ClaudeMode::Continue,
                ID,
                Path::new(cwd),
                Some(config.path()),
            )
        };
        assert_eq!(continued(r"C:\code\app"), ClaudeMode::Continue);
        assert_eq!(continued(r"C:\code\lower"), ClaudeMode::Continue);
        assert_eq!(continued(r"C:\code\empty"), ClaudeMode::New);
    }

    #[test]
    fn keeps_the_mode_when_it_cannot_tell() {
        let app = Path::new(r"C:\code\app");
        assert_eq!(
            launch_mode(ClaudeMode::Resume, ID, app, None),
            ClaudeMode::Resume
        );
        let missing = Path::new(r"C:\no\such\config");
        assert_eq!(
            launch_mode(ClaudeMode::Resume, ID, app, Some(missing)),
            ClaudeMode::Resume
        );
        let long = Path::new("C:\\").join("a".repeat(250));
        let config = config_with(&[]);
        assert_eq!(
            launch_mode(ClaudeMode::Continue, ID, &long, Some(config.path())),
            ClaudeMode::Continue
        );
        assert_eq!(
            launch_mode(ClaudeMode::New, ID, app, Some(config.path())),
            ClaudeMode::New
        );
    }

    fn gemini_with(files: &[&str]) -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir_all(dir.path().join("tmp")).unwrap();
        for file in files {
            let path = dir.path().join("tmp").join(file);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, br#"{"sessionId":"x"}"#).unwrap();
        }
        dir
    }

    #[test]
    fn gemini_resumes_a_conversation_it_saved_and_starts_anew_under_the_same_id_otherwise() {
        let saved = gemini_with(&["abc123/chats/session-2026-12-09T10-00-0b9c4b5e.json"]);
        assert_eq!(
            gemini_launch_mode(ClaudeMode::Resume, ID, Some(saved.path())),
            ClaudeMode::Resume
        );
        let other = gemini_with(&["abc123/chats/session-2026-12-09T10-00-77777777.json"]);
        assert_eq!(
            gemini_launch_mode(ClaudeMode::Resume, ID, Some(other.path())),
            ClaudeMode::New
        );
        // Its folder holds chats but none yet: nothing saved.
        let empty = gemini_with(&[]);
        assert_eq!(
            gemini_launch_mode(ClaudeMode::Resume, ID, Some(empty.path())),
            ClaudeMode::New
        );
    }

    #[test]
    fn gemini_finds_its_conversation_in_the_file_where_the_name_does_not_carry_the_id() {
        let dir = tempfile::tempdir().unwrap();
        let chats = dir.path().join("tmp/abc123/chats");
        fs::create_dir_all(&chats).unwrap();
        fs::write(
            chats.join("session-renamed.json"),
            format!(r#"{{"sessionId":"{ID}","messages":[]}}"#),
        )
        .unwrap();
        assert_eq!(
            gemini_launch_mode(ClaudeMode::Resume, ID, Some(dir.path())),
            ClaudeMode::Resume
        );
    }

    #[test]
    fn gemini_keeps_the_mode_it_cannot_judge() {
        let none = tempfile::tempdir().unwrap();
        // Its folder has no `tmp`: it cannot be told whether it was ever used.
        assert_eq!(
            gemini_launch_mode(ClaudeMode::Resume, ID, Some(&none.path().join("missing"))),
            ClaudeMode::Resume
        );
        assert_eq!(
            gemini_launch_mode(ClaudeMode::Resume, ID, None),
            ClaudeMode::Resume
        );
        for mode in [ClaudeMode::New, ClaudeMode::Continue] {
            assert_eq!(gemini_launch_mode(mode, ID, Some(none.path())), mode);
        }
    }

    fn grok_with(sessions: &[&str]) -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        for session in sessions {
            fs::create_dir_all(dir.path().join("sessions").join(session)).unwrap();
        }
        dir
    }

    #[test]
    fn grok_resumes_a_session_it_saved_and_names_a_new_one_otherwise() {
        let saved = grok_with(&[&format!("D%3A%5Ccode%5Capp/{ID}")]);
        assert_eq!(
            grok_launch_mode(ClaudeMode::Resume, ID, Some(saved.path())),
            ClaudeMode::Resume
        );
        let other = grok_with(&["D%3A%5Ccode%5Capp/00000000-0000-4000-8000-000000000000"]);
        assert_eq!(
            grok_launch_mode(ClaudeMode::Resume, ID, Some(other.path())),
            ClaudeMode::New
        );
        // Its home is there and holds no sessions at all.
        let home = tempfile::tempdir().unwrap();
        assert_eq!(
            grok_launch_mode(ClaudeMode::Resume, ID, Some(home.path())),
            ClaudeMode::New
        );
    }

    #[test]
    fn grok_never_names_a_session_it_already_holds() {
        // `-s` of an id that has a session is an error: that conversation is resumed instead.
        let saved = grok_with(&[&format!("D%3A%5Ccode%5Capp/{ID}")]);
        assert_eq!(
            grok_launch_mode(ClaudeMode::New, ID, Some(saved.path())),
            ClaudeMode::Resume
        );
        let other = grok_with(&["x/00000000-0000-4000-8000-000000000000"]);
        assert_eq!(
            grok_launch_mode(ClaudeMode::New, ID, Some(other.path())),
            ClaudeMode::New
        );
    }

    #[test]
    fn grok_keeps_the_mode_it_cannot_judge() {
        let home = tempfile::tempdir().unwrap();
        assert_eq!(
            grok_launch_mode(ClaudeMode::Resume, ID, Some(&home.path().join("missing"))),
            ClaudeMode::Resume
        );
        assert_eq!(
            grok_launch_mode(ClaudeMode::Resume, ID, None),
            ClaudeMode::Resume
        );
        assert_eq!(
            grok_launch_mode(ClaudeMode::Continue, ID, Some(home.path())),
            ClaudeMode::Continue
        );
    }

    #[test]
    fn no_other_cli_has_its_mode_changed() {
        for agent in [Agent::Claude, Agent::Codex, Agent::Opencode, Agent::Shell] {
            assert_eq!(
                saved_session_mode(agent, ClaudeMode::Resume, ID),
                ClaudeMode::Resume
            );
        }
    }
}
