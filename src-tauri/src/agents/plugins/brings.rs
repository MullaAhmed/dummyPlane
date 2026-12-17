//! What a plugin brings, read from its folder (the CLIs' `details` has no JSON): its skills, commands, subagents,
//! MCP servers, hooks, language servers and output styles. A path its manifest names never leaves its folder.

use std::path::Path;

use serde_json::{Map, Value};

use super::super::extensions::{
    agent_files, command_files, inside, plugin_servers_in, plugin_skill_paths, read_json,
    skill_folders, style_files,
};
use super::{Brings, BringsKind, BroughtItem, DESCRIPTION_SHOWN, NAME_SHOWN, line};

/// More of one kind than this is not listed.
const MOST: usize = 200;

type Found = Vec<(String, Option<String>)>;

/// The kinds `root` brings something of, in the page's order. `entry` is its marketplace's own word on it.
pub(super) fn of(root: &Path, manifest: Option<&Value>, entry: Option<&Value>) -> Vec<Brings> {
    let (skill_dirs, command_paths) = plugin_skill_paths(manifest, root);
    let named = |names: Vec<String>| {
        names
            .into_iter()
            .map(|name| (name, None))
            .collect::<Found>()
    };
    let servers = plugin_servers_in(root, manifest);
    [
        (
            BringsKind::Skills,
            skill_dirs
                .iter()
                .flat_map(|dir| skill_folders(dir))
                .collect(),
        ),
        (
            BringsKind::Commands,
            command_paths
                .iter()
                .flat_map(|path| command_files(path))
                .collect(),
        ),
        (BringsKind::Agents, agent_files(&root.join("agents"))),
        (
            BringsKind::Servers,
            named(servers.keys().cloned().collect()),
        ),
        (BringsKind::Hooks, named(hooks(root, manifest))),
        (
            BringsKind::LanguageServers,
            named(language_servers(root, manifest, entry)),
        ),
        (
            BringsKind::OutputStyles,
            style_files(&root.join("output-styles")),
        ),
    ]
    .into_iter()
    .filter_map(|(kind, found)| brought(kind, found))
    .collect()
}

fn brought(kind: BringsKind, mut found: Found) -> Option<Brings> {
    found.sort_by_cached_key(|(name, _)| name.to_lowercase());
    let mut items: Vec<BroughtItem> = found
        .into_iter()
        .map(|(name, description)| BroughtItem {
            name: line(&name, NAME_SHOWN),
            description: description
                .map(|said| line(&said, DESCRIPTION_SHOWN))
                .filter(|said| !said.is_empty()),
        })
        .filter(|item| !item.name.is_empty())
        .collect();
    items.dedup_by(|a, b| a.name == b.name);
    items.truncate(MOST);
    (!items.is_empty()).then_some(Brings { kind, items })
}

/// The objects a manifest field holds: inline, or in the file or files it names inside the plugin.
fn declared(root: &Path, field: Option<&Value>) -> Vec<Value> {
    match field {
        Some(Value::Object(inline)) => vec![Value::Object(inline.clone())],
        Some(Value::String(path)) => inside(root, path)
            .and_then(|file| read_json(&file))
            .into_iter()
            .collect(),
        Some(Value::Array(list)) => list
            .iter()
            .flat_map(|one| declared(root, Some(one)))
            .collect(),
        _ => Vec::new(),
    }
}

/// A file's entries, under `key` or at its top level.
fn entries<'a>(value: &'a Value, key: &str) -> Option<&'a Map<String, Value>> {
    value.get(key).unwrap_or(value).as_object()
}

/// The events it hooks, each once.
fn hooks(root: &Path, manifest: Option<&Value>) -> Vec<String> {
    let mut files: Vec<Value> = read_json(&root.join("hooks").join("hooks.json"))
        .into_iter()
        .collect();
    files.extend(declared(root, manifest.and_then(|m| m.get("hooks"))));
    files
        .iter()
        .filter_map(|file| entries(file, "hooks"))
        .flatten()
        // An event holds a list of matchers: a `description` beside them is no event.
        .filter(|(_, matchers)| matchers.is_array())
        .map(|(event, _)| event.clone())
        .collect()
}

/// The language servers, by name: `.lsp.json`, the manifest's `lspServers` and its marketplace's.
fn language_servers(root: &Path, manifest: Option<&Value>, entry: Option<&Value>) -> Vec<String> {
    let mut files: Vec<Value> = read_json(&root.join(".lsp.json")).into_iter().collect();
    for said in [manifest, entry].into_iter().flatten() {
        files.extend(declared(root, said.get("lspServers")));
    }
    files
        .iter()
        .filter_map(|file| entries(file, "lspServers"))
        .flatten()
        .filter(|(_, server)| server.is_object())
        .map(|(name, _)| name.clone())
        .collect()
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::super::testing::{put, put_json};
    use super::*;

    fn said(found: &[Brings]) -> Vec<(BringsKind, Vec<&str>)> {
        found
            .iter()
            .map(|b| (b.kind, b.items.iter().map(|i| i.name.as_str()).collect()))
            .collect()
    }

    #[test]
    fn every_kind_is_read_from_the_folder_in_the_pages_order() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        put(
            &root.join("skills/deploy/SKILL.md"),
            "---\nname: deploy\ndescription: Ships\n---\n",
        );
        put(&root.join("commands/check.md"), "# Checks it\n");
        put(
            &root.join("agents/reviewer.md"),
            "---\ndescription: Reviews\n---\n",
        );
        put(&root.join("agents/README.md"), "About the agents");
        put_json(
            &root.join(".mcp.json"),
            json!({ "docs": { "command": "x" } }),
        );
        put_json(
            &root.join("hooks/hooks.json"),
            json!({ "description": "d", "hooks": { "SessionStart": [], "Stop": [] } }),
        );
        put_json(
            &root.join(".lsp.json"),
            json!({ "gopls": { "command": "gopls" } }),
        );
        put(&root.join("output-styles/terse.md"), "Be terse.");
        let found = of(root, None, None);
        assert_eq!(
            said(&found),
            [
                (BringsKind::Skills, vec!["deploy"]),
                (BringsKind::Commands, vec!["check"]),
                (BringsKind::Agents, vec!["reviewer"]),
                (BringsKind::Servers, vec!["docs"]),
                (BringsKind::Hooks, vec!["SessionStart", "Stop"]),
                (BringsKind::LanguageServers, vec!["gopls"]),
                (BringsKind::OutputStyles, vec!["terse"]),
            ]
        );
        assert_eq!(found[0].items[0].description.as_deref(), Some("Ships"));
    }

    #[test]
    fn a_manifest_declares_inline_or_in_files_and_an_event_is_said_once() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        put_json(&root.join("hooks/hooks.json"), json!({ "Stop": [] }));
        put_json(
            &root.join("more.json"),
            json!({ "hooks": { "Stop": [], "PreToolUse": [] } }),
        );
        let manifest = json!({
            "hooks": ["./more.json", { "Notification": [] }],
            "lspServers": { "tsserver": {} },
        });
        assert_eq!(
            said(&of(root, Some(&manifest), None)),
            [
                (
                    BringsKind::Hooks,
                    vec!["Notification", "PreToolUse", "Stop"]
                ),
                (BringsKind::LanguageServers, vec!["tsserver"]),
            ]
        );
    }

    #[test]
    fn a_path_of_a_manifest_never_leaves_the_plugin() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("plugin");
        std::fs::create_dir_all(&root).unwrap();
        let outside = dir.path().join("outside.json");
        put_json(
            &outside,
            json!({ "hooks": { "Stop": [] }, "mcpServers": { "x": {} }, "lspServers": { "y": {} } }),
        );
        put(
            &dir.path().join("skills/secret/SKILL.md"),
            "---\nname: s\n---\n",
        );
        for path in ["../outside.json", &outside.to_string_lossy()] {
            let manifest = json!({
                "hooks": path, "mcpServers": path, "lspServers": path,
                "skills": "../skills", "commands": path,
            });
            assert!(of(&root, Some(&manifest), None).is_empty(), "{path}");
        }
    }
}
