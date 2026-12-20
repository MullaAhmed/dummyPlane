//! What an item would run or read: its own file or folder, and everything in the repository its names lead to. A name is
//! looked for from the folder of the launch up to the repository's root, and every match counts, whichever one the CLI
//! would take: which copy wins is its business, what it could read is ours.

use std::path::{Path, PathBuf};

use serde_json::Value;

use super::file::{self, Content, PresetFile};
use super::fingerprint::{self, MAX_BYTES, Part, What};
use super::settings::canonical;
use super::setup::Piece;
use super::{Held, HeldWhy, ItemRef, Kind};
use crate::agents::extensions::front_matter;
use crate::{notes, skills};

/// The installed version of a plugin (`name@marketplace`), none when it is not installed.
pub type Installed<'a> = &'a dyn Fn(&str) -> Option<String>;

/// Where an item is looked at.
#[derive(Clone, Copy)]
pub struct At<'a> {
    /// The project's folder: the Library is read from it, whatever folder the launch uses.
    pub project: &'a Path,
    /// The folder of the launch: what the names lead to is read from it.
    pub folder: &'a Path,
    pub installed: Installed<'a>,
}

/// An item's own file or folder, and what its names lead to outside the Library.
#[derive(Debug, Clone, PartialEq)]
pub struct Found {
    pub parts: Vec<Part>,
    pub body: Body,
    /// The items of the Library it names, each once. One a fleet type names must be there; a skill of a preset may not.
    pub names: Vec<ItemRef>,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Body {
    File(Box<Content>),
    /// A skill's SKILL.md.
    Skill(String),
}

/// Where a file or a folder is with its links followed, written the short way. None when it is not there.
pub fn real(path: &Path) -> Option<PathBuf> {
    let real = std::fs::canonicalize(path).ok()?;
    let short = (real.to_str())
        .and_then(|text| text.strip_prefix(r"\\?\"))
        .filter(|rest| !rest.starts_with("UNC"))
        .map(PathBuf::from);
    Some(short.unwrap_or(real))
}

/// The folders a name is looked for in: `folder`, then each one above it up to the repository's root. Only `folder` when
/// it is in no repository. A link to a folder inside one is in it: the programs go by where a folder really is.
pub fn roots(folder: &Path) -> Vec<PathBuf> {
    up_to_the_root(folder)
        .or_else(|| up_to_the_root(&real(folder)?))
        .unwrap_or_else(|| vec![folder.to_path_buf()])
}

fn up_to_the_root(folder: &Path) -> Option<Vec<PathBuf>> {
    let mut found = Vec::new();
    for dir in folder.ancestors() {
        found.push(dir.to_path_buf());
        if dir.join(".git").exists() {
            return Some(found);
        }
    }
    None
}

/// The project's folder of this kind, when it does not lead out of the project.
fn shelf_of(kind: Kind, project: &Path) -> Option<PathBuf> {
    notes::folder_root(project, kind.folder(), false)
        .ok()
        .filter(|root| root.is_dir())
}

/// The keys the project's folder of this kind holds, sorted.
pub fn keys(kind: Kind, project: &Path) -> Vec<String> {
    let Some(root) = shelf_of(kind, project) else {
        return Vec::new();
    };
    let Ok(entries) = std::fs::read_dir(root) else {
        return Vec::new();
    };
    let mut found: Vec<String> = entries
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name().into_string().ok()?;
            let key = match kind {
                Kind::Skill => entry
                    .path()
                    .join(skills::SKILL_FILE)
                    .exists()
                    .then_some(name.as_str()),
                _ => name.strip_suffix(".json"),
            }?;
            skills::is_valid_name(key).then(|| key.to_string())
        })
        .collect();
    found.sort();
    found.truncate(skills::MAX_SKILLS);
    found
}

/// None when the project has no such item.
pub fn find(kind: Kind, key: &str, at: &At) -> Option<Result<Found, Held>> {
    if !skills::is_valid_name(key) {
        return None;
    }
    let root = shelf_of(kind, at.project)?;
    let path = match kind {
        Kind::Skill => root.join(key),
        _ => root.join(format!("{key}.json")),
    };
    // Nothing there, not even a link that leads nowhere.
    let link = path.symlink_metadata().ok()?.file_type().is_symlink();
    let shown = kind.path(key);
    if link {
        return Some(Err(Held::new(HeldWhy::Link, shown)));
    }
    Some(match kind {
        Kind::Skill => skill(&path, key, &shown),
        _ => from_file(kind, key, &path, &shown, at),
    })
}

fn skill(dir: &Path, key: &str, shown: &str) -> Result<Found, Held> {
    let folder = fingerprint::folder(dir, shown)?;
    let text = fingerprint::read_within(
        &dir.join(skills::SKILL_FILE),
        &format!("{shown}/{}", skills::SKILL_FILE),
        skills::MAX_SKILL_BYTES,
    )?;
    let text = String::from_utf8(text).map_err(|_| {
        Held::new(
            HeldWhy::Unreadable,
            format!("{shown}/{}", skills::SKILL_FILE),
        )
    })?;
    Ok(Found {
        parts: vec![Part {
            what: What::Item,
            name: key.to_string(),
            path: Some(shown.to_string()),
            digest: folder.digest(),
            pieces: folder.pieces(shown),
            files: folder.files.into_iter().map(|(file, _)| file).collect(),
        }],
        body: Body::Skill(text),
        names: Vec::new(),
    })
}

fn from_file(kind: Kind, key: &str, path: &Path, shown: &str, at: &At) -> Result<Found, Held> {
    let bytes = fingerprint::read_within(path, shown, MAX_FILE_BYTES)?;
    let content = file::read(kind, &bytes)?;
    let mut parts = vec![Part {
        what: What::Item,
        name: key.to_string(),
        path: Some(shown.to_string()),
        digest: fingerprint::content(&bytes),
        files: Vec::new(),
        pieces: vec![whole(shown, fingerprint::content(&bytes))],
    }];
    let names = named_by(&content);
    match &content {
        Content::Preset(preset) => parts.extend(of_preset(preset, at)?),
        Content::Fleet(_) => {}
        // The version here, or its author's while it is not installed: installing that very version changes nothing.
        Content::Plugin(plugin) => {
            let version = (at.installed)(&plugin.plugin).unwrap_or_else(|| plugin.release.clone());
            parts.push(plugin_part(&plugin.plugin, &version));
        }
    }
    Ok(Found {
        parts,
        body: Body::File(Box::new(content)),
        names,
    })
}

/// The items of the Library a file names, each once.
pub fn named_by(content: &Content) -> Vec<ItemRef> {
    let mut names: Vec<ItemRef> = match content {
        Content::Preset(preset) => preset
            .skills
            .iter()
            .filter_map(|name| name.strip_prefix(OWN_SKILL))
            .map(|name| ItemRef::new(Kind::Skill, name))
            .collect(),
        Content::Fleet(fleet) => fleet
            .roles
            .iter()
            .filter_map(|role| role.preset.as_deref())
            .map(|key| ItemRef::new(Kind::Preset, key))
            .collect(),
        Content::Plugin(_) => Vec::new(),
    };
    names.sort();
    names.dedup();
    names
}

/// A preset, a fleet type or a plugin's file past this is none.
const MAX_FILE_BYTES: u64 = 1024 * 1024;
/// How a preset names a skill of the Library.
const OWN_SKILL: &str = "dummyplane:";
/// The marketplace Claude files a plugin under when it sits in a `skills` folder.
const SKILLS_DIR: &str = "@skills-dir";

pub fn plugin_part(id: &str, version: &str) -> Part {
    let digest = fingerprint::sha256(version.as_bytes());
    Part {
        what: What::Plugin,
        name: id.to_string(),
        path: None,
        files: Vec::new(),
        pieces: vec![Piece {
            // No file of the project: no path can be empty.
            path: String::new(),
            entry: format!("plugin:{id}"),
            digest: digest.clone(),
        }],
        digest,
    }
}

fn whole(path: &str, digest: String) -> Piece {
    Piece {
        path: path.to_string(),
        entry: String::new(),
        digest,
    }
}

/// The repository as a launch in one folder reads it.
struct Repo {
    roots: Vec<PathBuf>,
    top: PathBuf,
    /// `top`, with its links followed: what a link in the repository must stay in.
    real_top: Option<PathBuf>,
}

impl Repo {
    fn of(folder: &Path) -> Repo {
        let roots = roots(folder);
        let top = roots
            .last()
            .cloned()
            .unwrap_or_else(|| folder.to_path_buf());
        Repo {
            real_top: std::fs::canonicalize(&top).ok(),
            roots,
            top,
        }
    }

    /// A path as the fingerprint says it: from the root, with forward slashes.
    fn shown(&self, path: &Path) -> String {
        path.strip_prefix(&self.top)
            .unwrap_or(path)
            .components()
            .map(|part| part.as_os_str().to_string_lossy())
            .collect::<Vec<_>>()
            .join("/")
    }

    /// Held when `path` is a link that leaves the repository; one that stays inside reads as what it leads to.
    fn inside(&self, path: &Path) -> Result<(), Held> {
        let link = path
            .symlink_metadata()
            .is_ok_and(|meta| meta.file_type().is_symlink());
        if !link {
            return Ok(());
        }
        let stays = match (std::fs::canonicalize(path), &self.real_top) {
            (Ok(real), Some(top)) => real.starts_with(top),
            _ => false,
        };
        stays
            .then_some(())
            .ok_or_else(|| Held::new(HeldWhy::Link, self.shown(path)))
    }

    fn folder_part(&self, what: What, name: &str, dir: &Path) -> Result<Part, Held> {
        self.inside(dir)?;
        let shown = self.shown(dir);
        let folder = fingerprint::folder(dir, &shown)?;
        Ok(Part {
            what,
            name: name.to_string(),
            digest: folder.digest(),
            pieces: folder.pieces(&shown),
            files: folder.files.into_iter().map(|(file, _)| file).collect(),
            path: Some(shown),
        })
    }

    fn file_part(&self, what: What, name: &str, path: &Path) -> Result<Part, Held> {
        self.inside(path)?;
        let shown = self.shown(path);
        let digest = fingerprint::file(path, &shown)?;
        Ok(Part {
            what,
            name: name.to_string(),
            pieces: vec![whole(&shown, digest.clone())],
            digest,
            path: Some(shown),
            files: Vec::new(),
        })
    }

    /// The folders of `base` (`.claude/skills`) that are a skill named in `names`, by the folder's name or by its
    /// SKILL.md's, or a plugin kept there (`<name>@skills-dir`).
    fn skills(&self, base: &str, names: &[String], plugins: &[String]) -> Result<Vec<Part>, Held> {
        let mut found = Vec::new();
        for dir in self.entries(base)? {
            let folder_name = file_name(&dir);
            let front = front_name(&dir.join(skills::SKILL_FILE));
            let manifest = read_json(&dir.join(".claude-plugin").join("plugin.json"));
            let plugin = manifest.as_ref().and_then(|m| m.get("name")?.as_str());
            for name in names {
                if same(name, &folder_name) || front.as_deref().is_some_and(|f| same(name, f)) {
                    found.push(self.folder_part(What::Skill, name, &dir)?);
                }
            }
            for id in plugins {
                let Some(name) = id.strip_suffix(SKILLS_DIR) else {
                    continue;
                };
                if same(name, &folder_name) || plugin.is_some_and(|p| same(name, p)) {
                    found.push(self.folder_part(What::Plugin, id, &dir)?);
                }
            }
        }
        Ok(found)
    }

    /// The Markdown files under `base` that are named, by their own name or (a subagent's) their front matter's.
    fn markdown(&self, base: &str, what: What, names: &[String]) -> Result<Vec<Part>, Held> {
        let mut found = Vec::new();
        let mut left: Vec<PathBuf> = self.entries(base)?;
        let mut seen = 0;
        while let Some(path) = left.pop() {
            seen += 1;
            if seen > fingerprint::MAX_FILES {
                return Err(Held::new(HeldWhy::TooBig, base));
            }
            if path.is_dir() {
                // Checked before it is followed: a link out of the repository could hold anything.
                self.inside(&path)?;
                let entries = std::fs::read_dir(&path)
                    .map_err(|_| Held::new(HeldWhy::Unreadable, self.shown(&path)))?;
                left.extend(entries.flatten().map(|entry| entry.path()));
                continue;
            }
            if path
                .extension()
                .is_none_or(|ext| !ext.eq_ignore_ascii_case("md"))
            {
                continue;
            }
            let stem = path
                .file_stem()
                .map(|stem| stem.to_string_lossy().into_owned())
                .unwrap_or_default();
            let front = (what == What::Subagent)
                .then(|| front_name(&path))
                .flatten();
            for name in names {
                // A command in a folder is also asked for as `folder:name`.
                let last = name.rsplit(':').next().unwrap_or(name);
                let by_file = same(name, &stem) || (what == What::Command && same(last, &stem));
                if by_file || front.as_deref().is_some_and(|f| same(name, f)) {
                    found.push(self.file_part(what, name, &path)?);
                }
            }
        }
        Ok(found)
    }

    /// What `base` holds in each folder of the repository a launch looks in.
    fn entries(&self, base: &str) -> Result<Vec<PathBuf>, Held> {
        let mut found = Vec::new();
        for root in &self.roots {
            let dir = base
                .split('/')
                .fold(root.clone(), |path, part| path.join(part));
            if dir.symlink_metadata().is_err() {
                continue;
            }
            for step in [dir.parent(), Some(dir.as_path())].into_iter().flatten() {
                self.inside(step)?;
            }
            let entries = std::fs::read_dir(&dir)
                .map_err(|_| Held::new(HeldWhy::Unreadable, self.shown(&dir)))?;
            found.extend(entries.flatten().map(|entry| entry.path()));
        }
        Ok(found)
    }

    /// The files of the repository that a command's words name, from each folder a launch looks in: a launch in a subfolder
    /// reads the same ones as one at the root, and any nearer.
    fn programs(&self, name: &str, words: &[String]) -> Result<Vec<Part>, Held> {
        let mut found: Vec<Part> = Vec::new();
        let split = |c: char| c.is_whitespace() || matches!(c, '"' | '\'' | '=' | ';' | ',');
        for word in words
            .iter()
            .flat_map(|word| std::iter::once(word.as_str()).chain(word.split(split)))
        {
            if word.is_empty() || word.split(['/', '\\']).any(|part| part == "..") {
                continue;
            }
            for root in &self.roots {
                let path = root.join(word);
                if !path.starts_with(&self.top) || !path.is_file() {
                    continue;
                }
                let part = self.file_part(What::Program, name, &path)?;
                if !found.contains(&part) {
                    found.push(part);
                }
            }
        }
        Ok(found)
    }
}

pub fn of_preset(preset: &PresetFile, at: &At) -> Result<Vec<Part>, Held> {
    let repo = Repo::of(at.folder);
    let mut parts = Vec::new();
    let plain: Vec<String> = preset
        .skills
        .iter()
        .filter(|name| !name.starts_with(OWN_SKILL))
        .cloned()
        .collect();
    match preset.agent.as_str() {
        "claude" => {
            if !plain.is_empty() || !preset.plugins.is_empty() {
                parts.extend(repo.skills(".claude/skills", &plain, &preset.plugins)?);
            }
            if !plain.is_empty() {
                parts.extend(repo.markdown(".claude/commands", What::Command, &plain)?);
            }
            if !preset.subagents.is_empty() {
                parts.extend(repo.markdown(".claude/agents", What::Subagent, &preset.subagents)?);
            }
            for id in preset.plugins.iter().filter(|id| !id.ends_with(SKILLS_DIR)) {
                if let Some(version) = (at.installed)(id) {
                    parts.push(plugin_part(id, &version));
                }
            }
            if !preset.mcp_servers.is_empty() {
                parts.extend(servers(&repo, &preset.mcp_servers)?);
            }
        }
        "codex" => {
            if !plain.is_empty() {
                for base in [".agents/skills", ".codex/skills"] {
                    parts.extend(repo.skills(base, &plain, &[])?);
                }
            }
            // Its servers, plugins and their switches, in a format this does not take apart: the whole file.
            if !preset.mcp_servers.is_empty() || !preset.plugins.is_empty() {
                for root in &repo.roots {
                    let config = root.join(".codex").join("config.toml");
                    if config.symlink_metadata().is_ok() {
                        parts.push(repo.file_part(What::Config, "codex", &config)?);
                    }
                }
            }
        }
        // A Gemini or Grok preset names nothing a launch would look for.
        _ => {}
    }
    for server in &preset.carried_mcp_servers {
        let words: Vec<String> = std::iter::once(&server.command)
            .chain(&server.args)
            .cloned()
            .collect();
        parts.extend(repo.programs(&server.name, &words)?);
    }
    Ok(parts)
}

/// The entries of the repository's `.mcp.json` files a preset names, each with the files its command names.
fn servers(repo: &Repo, names: &[String]) -> Result<Vec<Part>, Held> {
    let mut parts = Vec::new();
    for root in &repo.roots {
        let path = root.join(".mcp.json");
        if path.symlink_metadata().is_err() {
            continue;
        }
        repo.inside(&path)?;
        let shown = repo.shown(&path);
        let bytes = fingerprint::read_within(&path, &shown, MAX_BYTES)?;
        let unreadable = || Held::new(HeldWhy::Unreadable, shown.clone());
        let text = std::str::from_utf8(&bytes).map_err(|_| unreadable())?;
        let file: Value =
            serde_json::from_str(text.trim_start_matches('\u{feff}')).map_err(|_| unreadable())?;
        let Some(entries) = file.get("mcpServers").and_then(Value::as_object) else {
            continue;
        };
        for name in names {
            let Some((key, server)) = entries.iter().find(|(key, _)| same(key, name)) else {
                continue;
            };
            // As JSON says it, without the spaces it was written with.
            let digest = fingerprint::sha256(canonical(server).as_bytes());
            parts.push(Part {
                what: What::Server,
                name: name.clone(),
                path: Some(shown.clone()),
                files: Vec::new(),
                pieces: vec![Piece {
                    path: shown.clone(),
                    entry: format!("mcpServers.{key}"),
                    digest: digest.clone(),
                }],
                digest,
            });
            let command = server.get("command").and_then(Value::as_str);
            let args = server.get("args").and_then(Value::as_array);
            let words: Vec<String> = command
                .into_iter()
                .chain(args.into_iter().flatten().filter_map(Value::as_str))
                .map(String::from)
                .collect();
            parts.extend(repo.programs(name, &words)?);
        }
    }
    Ok(parts)
}

fn same(a: &str, b: &str) -> bool {
    a.trim().to_lowercase() == b.trim().to_lowercase()
}

fn file_name(path: &Path) -> String {
    path.file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default()
}

/// The `name` of a Markdown file's front matter, however big the file: a name is among its first lines.
fn front_name(path: &Path) -> Option<String> {
    use std::io::Read;
    let mut bytes = Vec::new();
    std::fs::File::open(path)
        .ok()?
        .take(64 * 1024)
        .read_to_end(&mut bytes)
        .ok()?;
    front_matter(&String::from_utf8_lossy(&bytes)).remove("name")
}

fn read_json(path: &Path) -> Option<Value> {
    let text = std::fs::read_to_string(path).ok()?;
    serde_json::from_str(text.trim_start_matches('\u{feff}')).ok()
}
