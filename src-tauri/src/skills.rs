//! The project's skills (docs/design/skills.md): dummyPlane's own, in `.dummyplane/skills/<name>/SKILL.md`, and the
//! ones the project keeps in the CLIs' own folders (`.agents/skills/`, `.claude/skills/`, `.codex/skills/`,
//! `.gemini/skills/`, `.grok/skills/`). dummyPlane's are written and deleted here; the others are listed and read, and
//! a whole skill is copied from one folder to another only on the user's command, never over one of that name. Only
//! names and folder keys arrive here, never paths: each folder is confined to the project as the notes' is, a linked
//! skill is refused, a copy never follows a link nor takes a `.git`.
//!
//! A Claude launch takes dummyPlane's skills as a plugin of its own session (`session_plugin`, `--plugin-dir`); a
//! Codex or Gemini launch is told their names in its standing prompt (`prompt_block`) and reads them with dummyPlane's
//! `skill` tool.

use std::collections::BTreeSet;
use std::io::Read;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::notes;
use crate::studio::{self, WriteOutcome};

/// The file that makes a folder a skill.
pub const SKILL_FILE: &str = "SKILL.md";
/// The Agent Skills format's limits (agentskills.io), which every focus CLI reads.
pub const MAX_NAME_CHARS: usize = 64;
pub const MAX_DESCRIPTION_CHARS: usize = 1024;
/// A SKILL.md past this is no skill dummyPlane reads, lists or writes.
pub const MAX_SKILL_BYTES: u64 = 256 * 1024;
/// Skills listed per folder; the rest are counted as skipped.
pub const MAX_SKILLS: usize = 500;
/// What one copy takes at most, a skill's folder whole (`copy`, `session_plugin`).
pub const MAX_COPY_BYTES: u64 = 64 * 1024 * 1024;
pub const MAX_COPY_FILES: usize = 2000;
/// Files named beside a SKILL.md when a skill is read whole.
const MAX_LISTED_FILES: usize = 200;
/// The plugin a Claude session takes dummyPlane's skills in: Claude names each `dummyplane:<name>`.
pub const PLUGIN_NAME: &str = "dummyplane";
/// What the standing prompt's list says at most, the rest left to the `skills` tool.
const MAX_BLOCK_CHARS: usize = 4000;

/// Where a skill lives: dummyPlane's own folder, or one CLI's in the project.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Source {
    Dummyplane,
    Agents,
    Claude,
    Codex,
    Gemini,
    Grok,
}

impl Source {
    /// In the order they are listed: dummyPlane's first, then the folder every other CLI shares.
    pub const ALL: [Source; 6] = [
        Source::Dummyplane,
        Source::Agents,
        Source::Claude,
        Source::Codex,
        Source::Gemini,
        Source::Grok,
    ];

    /// The folder in the project, as the user sees it.
    pub fn folder(self) -> &'static str {
        match self {
            Source::Dummyplane => ".dummyplane/skills",
            Source::Agents => ".agents/skills",
            Source::Claude => ".claude/skills",
            Source::Codex => ".codex/skills",
            Source::Gemini => ".gemini/skills",
            Source::Grok => ".grok/skills",
        }
    }

    /// The key an agent's `skill` tool names it by.
    pub fn key(self) -> &'static str {
        match self {
            Source::Dummyplane => "dummyplane",
            Source::Agents => "agents",
            Source::Claude => "claude",
            Source::Codex => "codex",
            Source::Gemini => "gemini",
            Source::Grok => "grok",
        }
    }

    pub fn from_key(key: &str) -> Option<Source> {
        Source::ALL.into_iter().find(|source| source.key() == key)
    }
}

/// A skill as a list shows it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Skill {
    /// Its folder's name: what every call names it by.
    pub name: String,
    /// Its front matter's `description`; empty when it has none.
    pub description: String,
    pub source: Source,
    /// Files beside its SKILL.md (scripts, references), counted up to the copy's limit.
    pub extra_files: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillList {
    pub skills: Vec<Skill>,
    /// Folders left out: no readable SKILL.md, a name refused, or past the limits.
    pub skipped: u32,
}

/// A skill read whole.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenedSkill {
    #[serde(flatten)]
    pub skill: Skill,
    /// Its instructions: the SKILL.md after its front matter.
    pub body: String,
    /// The whole SKILL.md.
    pub text: String,
    /// The SKILL.md's version, which a write or a delete is checked against.
    pub version: String,
    /// The files beside it, relative to its folder, with forward slashes.
    pub files: Vec<String>,
    /// Its folder on the disk, where an agent reads those files with its own tools.
    pub path: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum DeleteOutcome {
    /// Its folder was moved aside: `kept` brings it back (`restore`).
    Deleted { kept: String },
    /// Nothing was deleted; `disk` is the SKILL.md's version now, None when it is gone.
    Conflict { disk: Option<String> },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum CopyOutcome {
    Copied {
        files: u32,
    },
    /// The target folder already holds a skill of that name: nothing was copied.
    Exists,
}

/// A name dummyPlane writes a skill under: the Agent Skills format's, lowercase letters, digits and single hyphens,
/// neither first nor last, which is also a plain folder name everywhere.
pub fn is_valid_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= MAX_NAME_CHARS
        && !name.starts_with('-')
        && !name.ends_with('-')
        && !name.contains("--")
        && name
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
        && studio::is_plain_name(name)
}

/// A folder another tool made, listed, read and copied as it is: any plain folder name that is not hidden.
fn is_listed_name(name: &str) -> bool {
    name.chars().count() <= notes::MAX_NAME_CHARS
        && studio::is_plain_name(name)
        && !name.starts_with('.')
        && !name.contains(['/', '\\'])
        && !name.contains(char::is_control)
}

/// What a source's folder accepts as a skill's name.
fn name_fits(source: Source, name: &str) -> bool {
    match source {
        Source::Dummyplane => is_valid_name(name),
        _ => is_listed_name(name),
    }
}

fn refused(name: &str) -> String {
    format!("skill name refused: {name}")
}

// ---------------------------------------------------------------- SKILL.md

/// A SKILL.md's front matter (`name`, `description`) and its body. A file with no front matter is all body.
pub fn parse(text: &str) -> (Option<String>, Option<String>, String) {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let mut lines = text.split_inclusive('\n');
    let Some(first) = lines.next() else {
        return (None, None, String::new());
    };
    if first.trim_end() != "---" {
        return (None, None, text.to_string());
    }
    let mut front = Vec::new();
    let mut consumed = first.len();
    let mut closed = false;
    for line in lines.by_ref() {
        consumed += line.len();
        if line.trim_end() == "---" {
            closed = true;
            break;
        }
        front.push(line.trim_end_matches(['\r', '\n']));
    }
    if !closed {
        return (None, None, text.to_string());
    }
    let body = text[consumed..]
        .trim_start_matches(['\r', '\n'])
        .to_string();
    (
        front_value(&front, "name"),
        front_value(&front, "description"),
        body,
    )
}

/// A top-level key's value in simple YAML: plain, quoted, or a folded (`>`) or literal (`|`) block.
fn front_value(lines: &[&str], key: &str) -> Option<String> {
    let at = lines.iter().position(|line| {
        line.strip_prefix(key)
            .is_some_and(|rest| rest.trim_start().starts_with(':'))
    })?;
    let value = lines[at][key.len()..].trim_start()[1..].trim();
    if let Some(style) = value.chars().next().filter(|c| *c == '>' || *c == '|') {
        let block: Vec<&str> = lines[at + 1..]
            .iter()
            .take_while(|line| line.is_empty() || line.starts_with([' ', '\t']))
            .map(|line| line.trim())
            .collect();
        let joined = if style == '>' {
            block.join(" ")
        } else {
            block.join("\n")
        };
        return Some(joined.trim().to_string());
    }
    Some(unquoted(value))
}

fn unquoted(value: &str) -> String {
    if value.len() >= 2
        && value.starts_with('"')
        && value.ends_with('"')
        && let Ok(text) = serde_json::from_str::<String>(value)
    {
        return text;
    }
    if value.len() >= 2 && value.starts_with('\'') && value.ends_with('\'') {
        return value[1..value.len() - 1].replace("''", "'");
    }
    // A comment after a plain value.
    match value.find(" #") {
        Some(at) => value[..at].trim_end().to_string(),
        None => value.to_string(),
    }
}

/// A description on one line, quoted when YAML would read it otherwise.
fn yaml_scalar(text: &str) -> String {
    let plain = !text.is_empty()
        && !text.starts_with([
            ' ', '-', '?', ':', ',', '[', ']', '{', '}', '#', '&', '*', '!', '|', '>', '\'', '"',
            '%', '@', '`',
        ])
        && !text.ends_with(' ')
        && !text.contains(": ")
        && !text.contains(" #");
    if plain {
        text.to_string()
    } else {
        serde_json::to_string(text).unwrap_or_default()
    }
}

/// The SKILL.md dummyPlane writes: its front matter from the name and description, then the instructions.
#[cfg(test)]
pub fn skill_text(name: &str, description: &str, body: &str) -> String {
    skill_text_with(name, description, &[], body)
}

/// The same, keeping `kept`, the other lines of a front matter it replaces (`allowed-tools`, `license`…), after them.
fn skill_text_with(name: &str, description: &str, kept: &[String], body: &str) -> String {
    let description = description.split_whitespace().collect::<Vec<_>>().join(" ");
    let body = body.trim_matches(['\r', '\n']);
    let mut front = format!("name: {name}\ndescription: {}\n", yaml_scalar(&description));
    for line in kept {
        front.push_str(line);
        front.push('\n');
    }
    format!("---\n{front}---\n\n{body}\n")
}

/// A front matter's lines but its `name` and `description` (with their continuation lines), as they are.
fn other_front_lines(text: &str) -> Vec<String> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let mut lines = text.lines();
    if lines.next().map(str::trim_end) != Some("---") {
        return Vec::new();
    }
    let mut kept = Vec::new();
    let mut skipping = false;
    for line in lines {
        if line.trim_end() == "---" {
            return kept;
        }
        let top = line.starts_with(|c: char| c.is_ascii_alphanumeric() || c == '_' || c == '-')
            && !line.starts_with("- ")
            && line.contains(':');
        if top {
            let key = line.split(':').next().unwrap_or_default().trim();
            skipping = key == "name" || key == "description";
        }
        if !skipping {
            kept.push(line.to_string());
        }
    }
    // Never closed: no front matter at all.
    Vec::new()
}

// ---------------------------------------------------------------- folders

/// A source's folder in the project, which may not exist yet; one that leaves the project through a link is refused.
fn folder_of(project: &Path, source: Source, create: bool) -> Result<PathBuf, String> {
    notes::folder_root(project, source.folder(), create)
}

/// Whether the path is a link (a symbolic link, a junction).
fn is_link(path: &Path) -> bool {
    path.symlink_metadata()
        .is_ok_and(|meta| meta.file_type().is_symlink())
}

/// A skill's folder, which must exist, be a folder and not a link.
fn skill_dir(root: &Path, name: &str) -> Result<PathBuf, String> {
    let lexical = root.join(name);
    if is_link(&lexical) {
        return Err(format!("linked skill refused: {name}"));
    }
    let dir = studio::resolve(root, name)?;
    if !dir.is_dir() {
        return Err(format!("skill not found: {name}"));
    }
    Ok(dir)
}

/// A SKILL.md read within its limit; None when it is missing, too big, binary or not UTF-8.
fn read_skill_file(dir: &Path) -> Option<String> {
    let path = dir.join(SKILL_FILE);
    if is_link(&path) {
        return None;
    }
    let meta = std::fs::metadata(&path).ok()?;
    if !meta.is_file() || meta.len() > MAX_SKILL_BYTES {
        return None;
    }
    let mut bytes = Vec::new();
    std::fs::File::open(&path)
        .ok()?
        .take(MAX_SKILL_BYTES + 1)
        .read_to_end(&mut bytes)
        .ok()?;
    if bytes.len() as u64 > MAX_SKILL_BYTES || bytes.contains(&0) {
        return None;
    }
    String::from_utf8(bytes).ok()
}

/// The regular files of a skill's folder, relative to it with forward slashes, sorted: links and `.git` left out.
/// `Err` past the copy's limits.
fn files_of(dir: &Path) -> Result<Vec<(String, u64)>, String> {
    fn walk(
        dir: &Path,
        prefix: &str,
        found: &mut Vec<(String, u64)>,
        bytes: &mut u64,
        depth: usize,
    ) -> Result<(), String> {
        if depth > 16 {
            return Err("skill folder too deep".into());
        }
        let entries = std::fs::read_dir(dir).map_err(|err| err.to_string())?;
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            if kind.is_symlink() || name.eq_ignore_ascii_case(".git") {
                continue;
            }
            let named = if prefix.is_empty() {
                name.clone()
            } else {
                format!("{prefix}/{name}")
            };
            if kind.is_dir() {
                walk(&entry.path(), &named, found, bytes, depth + 1)?;
            } else if kind.is_file() {
                let len = entry.metadata().map(|m| m.len()).unwrap_or(0);
                *bytes += len;
                found.push((named, len));
                if found.len() > MAX_COPY_FILES || *bytes > MAX_COPY_BYTES {
                    return Err(format!(
                        "skill folder over {MAX_COPY_FILES} files or {} MB",
                        MAX_COPY_BYTES / 1024 / 1024
                    ));
                }
            }
        }
        Ok(())
    }
    let mut found = Vec::new();
    walk(dir, "", &mut found, &mut 0, 0)?;
    found.sort();
    Ok(found)
}

/// The skill in `dir`, or None when it is no skill dummyPlane lists.
fn skill_at(dir: &Path, name: &str, source: Source) -> Option<Skill> {
    let text = read_skill_file(dir)?;
    let (_, description, _) = parse(&text);
    let extra = files_of(dir)
        .map(|files| files.len().saturating_sub(1))
        .unwrap_or(MAX_COPY_FILES);
    Some(Skill {
        name: name.to_string(),
        description: description.unwrap_or_default(),
        source,
        extra_files: extra as u32,
    })
}

/// The skills of one source's folder, sorted by name, and how many folders were left out.
pub fn list_source(project: &Path, source: Source) -> (Vec<Skill>, u32) {
    let Ok(root) = folder_of(project, source, false) else {
        return (Vec::new(), 0);
    };
    let entries = match std::fs::read_dir(&root) {
        Ok(entries) => entries,
        Err(_) => return (Vec::new(), 0),
    };
    let mut skills = Vec::new();
    let mut skipped = 0;
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let Ok(kind) = entry.file_type() else {
            continue;
        };
        // A file beside the skills (a README), or a hidden folder, is no skill and no loss.
        if !kind.is_dir() && !kind.is_symlink() || name.starts_with('.') {
            continue;
        }
        if kind.is_symlink() || !name_fits(source, &name) || skills.len() == MAX_SKILLS {
            skipped += 1;
            continue;
        }
        match skill_at(&entry.path(), &name, source) {
            Some(skill) => skills.push(skill),
            None => skipped += 1,
        }
    }
    skills.sort_by_key(|skill| (skill.name.to_lowercase(), skill.name.clone()));
    (skills, skipped)
}

/// Every skill of the project: dummyPlane's own first, then each folder's.
pub fn list(project: &Path) -> SkillList {
    let mut all = SkillList {
        skills: Vec::new(),
        skipped: 0,
    };
    for source in Source::ALL {
        let (skills, skipped) = list_source(project, source);
        all.skills.extend(skills);
        all.skipped += skipped;
    }
    all
}

/// A skill's folder as a person or an agent would write it: the project's path, the source's folder, the name.
fn shown_path(project: &Path, source: Source, name: &str) -> PathBuf {
    source
        .folder()
        .split('/')
        .fold(project.to_path_buf(), |path, part| path.join(part))
        .join(name)
}

/// One skill whole.
pub fn read(project: &Path, source: Source, name: &str) -> Result<OpenedSkill, String> {
    if !name_fits(source, name) {
        return Err(refused(name));
    }
    let root = folder_of(project, source, false)?;
    let dir = skill_dir(&root, name)?;
    let opened = studio::read(&root, &format!("{name}/{SKILL_FILE}"))
        .map_err(|_| format!("no readable {SKILL_FILE} in {}/{name}", source.folder()))?;
    if opened.text.len() as u64 > MAX_SKILL_BYTES {
        return Err(format!("{SKILL_FILE} too big: {name}"));
    }
    let (_, description, body) = parse(&opened.text);
    let files: Vec<String> = files_of(&dir)
        .unwrap_or_default()
        .into_iter()
        .map(|(file, _)| file)
        .filter(|file| file != SKILL_FILE)
        .collect();
    Ok(OpenedSkill {
        skill: Skill {
            name: name.to_string(),
            description: description.unwrap_or_default(),
            source,
            extra_files: files.len() as u32,
        },
        body,
        text: opened.text,
        version: opened.version,
        files: files.into_iter().take(MAX_LISTED_FILES).collect(),
        // Said as the project names it, not as the confinement resolved it (`\\?\` on Windows).
        path: shown_path(project, source, name)
            .to_string_lossy()
            .into_owned(),
    })
}

/// Writes a skill of dummyPlane's own if its SKILL.md still holds `expected` (None: no skill of that name yet).
pub fn write(
    project: &Path,
    name: &str,
    description: &str,
    body: &str,
    expected: Option<&str>,
) -> Result<WriteOutcome, String> {
    if !is_valid_name(name) {
        return Err(refused(name));
    }
    let description = description.trim();
    if description.is_empty() {
        return Err("a skill needs a description: when an agent should use it".into());
    }
    if description.chars().count() > MAX_DESCRIPTION_CHARS {
        return Err(format!(
            "description over {MAX_DESCRIPTION_CHARS} characters"
        ));
    }
    let root = folder_of(project, Source::Dummyplane, true)?;
    let file = format!("{name}/{SKILL_FILE}");
    // An edit keeps what the editor does not show of the front matter: a skill copied in may carry more keys.
    let kept = match expected {
        Some(_) => studio::read(&root, &file)
            .map(|opened| other_front_lines(&opened.text))
            .unwrap_or_default(),
        None => Vec::new(),
    };
    let text = skill_text_with(name, description, &kept, body);
    if text.len() as u64 > MAX_SKILL_BYTES {
        return Err(format!("{SKILL_FILE} over {} KB", MAX_SKILL_BYTES / 1024));
    }
    if is_link(&root.join(name)) {
        return Err(format!("linked skill refused: {name}"));
    }
    studio::write(&root, &file, &text, expected)
}

/// Where a deleted skill waits for its Undo until the app next starts (`clear_deleted`): no CLI reads skills there. Each in
/// a folder that says which copy of the app deleted it (`slot_name`).
pub(crate) const DELETED_DIR: &str = ".dummyplane/deleted-skills";

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum RestoreOutcome {
    Restored,
    /// A skill of that name was made meanwhile: the deleted one stays aside.
    Taken,
}

/// Deletes a skill of dummyPlane's own, its whole folder, if its SKILL.md still holds `expected`. The folder is moved
/// aside whole, never copied and removed: a move that fails deletes nothing.
pub fn delete(project: &Path, name: &str, expected: &str) -> Result<DeleteOutcome, String> {
    if !is_valid_name(name) {
        return Err(refused(name));
    }
    let root = folder_of(project, Source::Dummyplane, false)?;
    let file = format!("{name}/{SKILL_FILE}");
    let _writing = studio::writing();
    let disk = studio::version(&root, &file)?;
    if disk.as_deref() != Some(expected) {
        return Ok(DeleteOutcome::Conflict { disk });
    }
    let dir = skill_dir(&root, name)?;
    let aside = notes::folder_root(project, DELETED_DIR, true)?;
    // Git is told to leave it alone by a `.gitignore` of its own.
    let ignore = aside.join(".gitignore");
    if std::fs::symlink_metadata(&ignore).is_err() {
        std::fs::write(&ignore, "*\n").map_err(|err| err.to_string())?;
    }
    let kept = Uuid::new_v4().to_string();
    let slot = aside.join(slot_name(&kept));
    std::fs::create_dir(&slot).map_err(|err| err.to_string())?;
    if let Err(err) = std::fs::rename(&dir, slot.join(name)) {
        let _ = std::fs::remove_dir(&slot);
        return Err(err.to_string());
    }
    Ok(DeleteOutcome::Deleted { kept })
}

/// Takes back a skill that was just made: as `delete`, if its folder still holds that SKILL.md and nothing else. What was
/// put beside it since is somebody's work.
pub fn unmake(project: &Path, name: &str, expected: &str) -> Result<DeleteOutcome, String> {
    if !is_valid_name(name) {
        return Err(refused(name));
    }
    let root = folder_of(project, Source::Dummyplane, false)?;
    if let Ok(dir) = skill_dir(&root, name) {
        let entries = std::fs::read_dir(&dir).map_err(|err| err.to_string())?;
        if entries
            .flatten()
            .any(|entry| entry.file_name() != SKILL_FILE)
        {
            let disk = studio::version(&root, &format!("{name}/{SKILL_FILE}"))?;
            return Ok(DeleteOutcome::Conflict { disk });
        }
    }
    delete(project, name, expected)
}

/// Moves a deleted skill back, whole, unless its name is taken.
pub fn restore(project: &Path, name: &str, kept: &str) -> Result<RestoreOutcome, String> {
    if !is_valid_name(name) {
        return Err(refused(name));
    }
    // Only an id `delete` made: never a path.
    let kept = Uuid::parse_str(kept).map_err(|_| "no such deleted skill".to_string())?;
    let aside = notes::folder_root(project, DELETED_DIR, false)?;
    let slot = aside.join(slot_name(&kept.to_string()));
    let from = skill_dir(&slot, name)?;
    let to = folder_of(project, Source::Dummyplane, true)?.join(name);
    if to.symlink_metadata().is_ok() {
        return Ok(RestoreOutcome::Taken);
    }
    std::fs::rename(from, to).map_err(|err| err.to_string())?;
    let _ = std::fs::remove_dir(&slot);
    Ok(RestoreOutcome::Restored)
}

/// The folder of the deleted skill `kept`: this copy's, so that another's start leaves it (`app_mark`).
fn slot_name(kept: &str) -> String {
    format!("{}_{kept}", crate::app_mark::this())
}

/// Removes what past deletes of this copy left aside: their Undo went with the run of the app that offered it. Another
/// copy may run now and still offer its own; one that says no copy, of before the marks, may be anyone's and stays.
pub fn clear_deleted(project: &Path) {
    // A repository may hold a link under that name: only real folders, and only those `delete` named.
    let aside = project.join(DELETED_DIR);
    if aside.parent().is_none_or(is_link) || is_link(&aside) {
        return;
    }
    let Ok(entries) = std::fs::read_dir(&aside) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let ours = name
            .strip_prefix(&slot_name(""))
            .is_some_and(|kept| Uuid::parse_str(kept).is_ok());
        if ours && entry.file_type().is_ok_and(|kind| kind.is_dir()) {
            // Never follows a link inside: std removes the link, not what it leads to.
            let _ = std::fs::remove_dir_all(entry.path());
        }
    }
}

/// Copies `files` of `from` into a new folder `to`, made beside it under a temporary name and renamed once whole.
fn copy_files(from: &Path, files: &[(String, u64)], to: &Path) -> Result<(), String> {
    let parent = to.parent().ok_or("no folder to copy into")?;
    let temporary = parent.join(format!(".dummyplane-copy-{}", Uuid::new_v4()));
    let copied = (|| -> std::io::Result<()> {
        std::fs::create_dir_all(&temporary)?;
        for (file, _) in files {
            let target = temporary.join(file);
            if let Some(folder) = target.parent() {
                std::fs::create_dir_all(folder)?;
            }
            std::fs::copy(from.join(file), target)?;
        }
        std::fs::rename(&temporary, to)
    })();
    if let Err(err) = copied {
        let _ = std::fs::remove_dir_all(&temporary);
        return Err(err.to_string());
    }
    Ok(())
}

/// Copies a skill's whole folder from one source's folder to another's, never over one of that name.
pub fn copy(project: &Path, name: &str, from: Source, to: Source) -> Result<CopyOutcome, String> {
    if from == to {
        return Err("a skill is copied to another folder".into());
    }
    if !name_fits(from, name) || !name_fits(to, name) {
        return Err(refused(name));
    }
    let source_root = folder_of(project, from, false)?;
    let source = skill_dir(&source_root, name)?;
    if read_skill_file(&source).is_none() {
        return Err(format!(
            "no readable {SKILL_FILE} in {}/{name}",
            from.folder()
        ));
    }
    let files = files_of(&source)?;
    let target_root = folder_of(project, to, true)?;
    let target = studio::resolve(&target_root, name)?;
    if target.symlink_metadata().is_ok() {
        return Ok(CopyOutcome::Exists);
    }
    copy_files(&source, &files, &target)?;
    Ok(CopyOutcome::Copied {
        files: files.len() as u32,
    })
}

// ---------------------------------------------------------------- launches

/// The folder holding the project's `.dummyplane/` for a session started in `cwd`: the nearest one up to the
/// repository's root, or, in a linked git worktree (a Fleet's), its main checkout's. Used where only a folder is known
/// (the edit panel's lists); a launch asks the node's project first.
pub fn project_for_cwd(cwd: &Path) -> Option<PathBuf> {
    for dir in cwd.ancestors() {
        if dir.join(".dummyplane").is_dir() {
            return Some(dir.to_path_buf());
        }
        let git = dir.join(".git");
        if git.is_dir() {
            return None;
        }
        if git.is_file() {
            let text = std::fs::read_to_string(&git).ok()?;
            let gitdir = PathBuf::from(text.trim().strip_prefix("gitdir:")?.trim());
            // `<main>/.git/worktrees/<name>`: the main checkout is three folders up.
            let main = gitdir.parent()?.parent()?.parent()?;
            return main
                .join(".dummyplane")
                .is_dir()
                .then(|| main.to_path_buf());
        }
    }
    None
}

/// dummyPlane's skills as Claude names them in a session plugin: `dummyplane:<name>`.
pub fn plugin_skill_id(name: &str) -> String {
    format!("{PLUGIN_NAME}:{name}")
}

/// The plugin a Claude session takes dummyPlane's skills in: `<base>/<node>/`, with its manifest and a copy of each
/// skill `on` keeps (asked by `dummyplane:<name>`). None when it takes none. The copies are the node's own, made anew at
/// each start: what anything else put there (an add-on's code would load from it) does not stay. Past the copy's
/// limit in all, the rest is left out and logged.
pub fn session_plugin(
    base: &Path,
    node_id: &str,
    project: &Path,
    on: impl Fn(&str) -> bool,
) -> Result<Option<PathBuf>, String> {
    let dir = base.join(node_id);
    let (skills, _) = list_source(project, Source::Dummyplane);
    let Ok(root) = folder_of(project, Source::Dummyplane, false) else {
        return Ok(None);
    };
    let mut taken = Vec::new();
    let mut bytes = 0;
    for skill in skills
        .iter()
        .filter(|skill| on(&plugin_skill_id(&skill.name)))
    {
        let Ok(source) = skill_dir(&root, &skill.name) else {
            continue;
        };
        let Ok(files) = files_of(&source) else {
            log::warn!(
                "skill {} left out of {node_id}'s session: past the copy's limits",
                skill.name
            );
            continue;
        };
        let size: u64 = files.iter().map(|(_, len)| len).sum();
        if bytes + size > MAX_COPY_BYTES {
            log::warn!(
                "skill {} left out of {node_id}'s session: its skills are over {} MB",
                skill.name,
                MAX_COPY_BYTES / 1024 / 1024
            );
            continue;
        }
        bytes += size;
        taken.push((skill.name.clone(), source, files));
    }
    if taken.is_empty() {
        if dir.exists() {
            std::fs::remove_dir_all(&dir).map_err(|err| err.to_string())?;
        }
        return Ok(None);
    }
    if dir.exists() {
        std::fs::remove_dir_all(&dir).map_err(|err| err.to_string())?;
    }
    let manifest = serde_json::json!({
        "name": PLUGIN_NAME,
        "description": "This project's skills, kept by dummyPlane in .dummyplane/skills.",
    });
    let made = (|| -> Result<(), String> {
        let meta = dir.join(".claude-plugin");
        std::fs::create_dir_all(&meta).map_err(|err| err.to_string())?;
        std::fs::write(meta.join("plugin.json"), manifest.to_string())
            .map_err(|err| err.to_string())?;
        let skills_dir = dir.join("skills");
        std::fs::create_dir_all(&skills_dir).map_err(|err| err.to_string())?;
        for (name, source, files) in &taken {
            copy_files(source, files, &skills_dir.join(name))?;
        }
        Ok(())
    })();
    if let Err(err) = made {
        let _ = std::fs::remove_dir_all(&dir);
        return Err(err);
    }
    Ok(Some(dir))
}

/// Every session plugin left by a past run of the app: its sessions ended with it.
pub fn clear_sessions(base: &Path) {
    let Ok(entries) = std::fs::read_dir(base) else {
        return;
    };
    for entry in entries.flatten() {
        if entry.file_type().is_ok_and(|kind| kind.is_dir()) {
            let _ = std::fs::remove_dir_all(entry.path());
        }
    }
}

/// What a session without the plugin is told of dummyPlane's skills, after its role and the memory: each name and
/// description, and how to read one. None when the project has none.
/// `without`: those this start goes without (`library::hold`).
pub fn prompt_block(project: &Path, without: &BTreeSet<String>) -> Option<String> {
    let (mut skills, _) = list_source(project, Source::Dummyplane);
    skills.retain(|skill| !without.contains(&skill.name));
    if skills.is_empty() {
        return None;
    }
    let mut block = String::from(
        "This project's skills (.dummyplane/skills), each a procedure for one kind of work. Before you do that kind of work, read the skill whole with the skill tool (argument name) and follow it; the skills tool lists every skill of the project, in its other folders too.\n",
    );
    let total = skills.len();
    for (index, skill) in skills.iter().enumerate() {
        let line = if skill.description.is_empty() {
            format!("- {}\n", skill.name)
        } else {
            format!("- {}: {}\n", skill.name, skill.description)
        };
        if block.len() + line.len() > MAX_BLOCK_CHARS {
            block.push_str(&format!(
                "[{} more: call skills for the rest.]\n",
                total - index
            ));
            break;
        }
        block.push_str(&line);
    }
    Some(block.trim_end().to_string())
}

/// The text after `prompt`: the skills' block on its own paragraph, or the prompt as it is.
pub fn with_block(prompt: &str, block: Option<&str>) -> String {
    match block {
        Some(block) if !block.is_empty() => format!("{prompt}\n\n{block}"),
        _ => prompt.to_string(),
    }
}

#[cfg(test)]
mod tests;
