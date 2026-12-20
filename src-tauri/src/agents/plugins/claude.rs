//! Claude Code's installed plugins and marketplaces, as `claude plugin list --json` and `claude plugin marketplace
//! list --json` print them. A list holds one row per install: a plugin installed for three projects has three.

use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};

use serde_json::Value;

use super::super::extensions::{Places, Plugin, Source, applies, read_json, same_path};
use super::{
    Can, Context, DESCRIPTION_SHOWN, Group, InstalledPlugin, Marketplace, NAME_SHOWN, Place,
    PluginsList, Ran, Runner, answer, args, ask, brings, line, shown_path, text, unavailable,
    without_userinfo,
};
use crate::error::AppResult;

const BUILT_IN: &str = "@builtin";
const SKILLS_DIR: &str = "@skills-dir";

pub(super) fn list(context: &Context, runner: &Runner) -> AppResult<PluginsList> {
    let (installed, marketplaces) = std::thread::scope(|scope| {
        let marketplaces = scope.spawn(|| ask(context.cli, runner, &args::marketplace_list()));
        let installed = installed(context, runner);
        (
            installed,
            marketplaces
                .join()
                .unwrap_or_else(|panic| std::panic::resume_unwind(panic)),
        )
    });
    let (installed, marketplaces) = (installed?, marketplaces?);
    let rows = rows(&installed).ok_or_else(|| unavailable(context.cli))?;
    let marketplaces = marketplaces
        .as_array()
        .ok_or_else(|| unavailable(context.cli))?;
    Ok(PluginsList {
        plugins: plugins(context, rows, marketplaces),
        marketplaces: marketplaces.iter().filter_map(marketplace).collect(),
    })
}

/// The installed rows, with the size of each one's data unless this CLI cannot say it.
fn installed(context: &Context, runner: &Runner) -> AppResult<Value> {
    let mut ran: Ran = runner(&args::claude_list(true))?;
    if !ran.ok && ran.stderr.to_lowercase().contains("unknown option") {
        ran = runner(&args::claude_list(false))?;
    }
    answer(context.cli, ran)
}

/// A list's rows: the whole answer, or its `installed` when it lists the catalogue too.
pub(super) fn rows(printed: &Value) -> Option<&Vec<Value>> {
    printed
        .as_array()
        .or_else(|| printed.get("installed")?.as_array())
}

/// An install counts here when it is the user's or an organisation's, or the open project's.
pub(super) fn counts_here(context: &Context, row: &Value) -> bool {
    let global = matches!(text(row, "scope"), None | Some("user" | "managed"));
    global || (context.in_project && applies(row, &context.cwd))
}

fn place(row: &Value) -> Place {
    match text(row, "scope") {
        Some("project") => Place::Shared,
        Some("local") => Place::Here,
        _ => Place::Everywhere,
    }
}

fn is_on(row: &Value) -> bool {
    row.get("enabled").and_then(Value::as_bool) == Some(true)
}

/// The settings files that count here, each with the place it switches for: the user's, then the open project's.
fn settings(context: &Context) -> Vec<(Source, Value)> {
    let places = Places {
        cwd: context.cwd.clone(),
        config: context.home.clone(),
        claude_json: context.home.join(".claude.json"),
        plugins: context.home.join("plugins"),
        hold: Default::default(),
    };
    let mut files = places.scoped_settings();
    files.retain(|(source, _)| context.in_project || *source == Source::User);
    files
}

/// What a settings file says of a plugin, if it says anything.
fn said<'a>(file: &'a Value, id: &str) -> Option<&'a Value> {
    file.get("enabledPlugins")?.get(id)
}

/// The plugin's entry in its marketplace's own list, where some declare what they bring (`lspServers`).
fn marketplace_entry(
    read: &mut HashMap<String, Option<Value>>,
    marketplaces: &[Value],
    id: &str,
) -> Option<Value> {
    let (name, marketplace) = id.split_once('@')?;
    let file = read.entry(marketplace.to_string()).or_insert_with(|| {
        let found = marketplaces
            .iter()
            .find(|m| text(m, "name") == Some(marketplace))?;
        let location = Path::new(text(found, "installLocation")?);
        if location.is_file() {
            read_json(location)
        } else {
            read_json(&location.join(".claude-plugin").join("marketplace.json"))
        }
    });
    file.as_ref()?
        .get("plugins")?
        .as_array()?
        .iter()
        .find(|entry| text(entry, "name") == Some(name))
        .cloned()
}

fn plugins(context: &Context, rows: &[Value], marketplaces: &[Value]) -> Vec<InstalledPlugin> {
    let mut by_id: BTreeMap<&str, Vec<&Value>> = BTreeMap::new();
    for row in rows {
        if let Some(id) = text(row, "id") {
            by_id.entry(id).or_default().push(row);
        }
    }
    let files = settings(context);
    let mut entries = HashMap::new();
    by_id
        .into_iter()
        .map(|(id, rows)| {
            let entry = marketplace_entry(&mut entries, marketplaces, id);
            plugin(context, id, &rows, &files, entry.as_ref())
        })
        .collect()
}

/// One plugin from its installs.
fn plugin(
    context: &Context,
    id: &str,
    rows: &[&Value],
    files: &[(Source, Value)],
    entry: Option<&Value>,
) -> InstalledPlugin {
    let here: Vec<&Value> = rows
        .iter()
        .copied()
        .filter(|row| counts_here(context, row))
        .collect();
    let on = rows.iter().any(|row| is_on(row));
    let built_in = id.ends_with(BUILT_IN);
    let group = if built_in {
        Group::BuiltIn
    } else if !here.is_empty() || on {
        Group::Here
    } else {
        Group::Elsewhere
    };
    // The narrowest install that counts here describes it.
    let chosen = here
        .iter()
        .copied()
        .min_by_key(|row| match text(row, "scope") {
            Some("local") => 0,
            Some("project") => 1,
            Some("managed") => 3,
            _ => 2,
        })
        .or_else(|| rows.iter().copied().find(|row| is_on(row)))
        .unwrap_or(rows[0]);

    let folder = text(chosen, "installPath").map(PathBuf::from);
    let manifest = Plugin::at(id, folder.clone(), Source::User, on).manifest;
    let from_manifest = |key: &str| manifest.as_ref().and_then(|m| text(m, key));
    let (plain, market) = id.split_once('@').unwrap_or((id, ""));

    let managed = here.iter().any(|row| text(row, "scope") == Some("managed"));
    let for_user = rows
        .iter()
        .any(|row| matches!(text(row, "scope"), None | Some("user")));
    let removable = !here.is_empty() && !built_in && !id.ends_with(SKILLS_DIR);
    let can = if managed {
        Can::default()
    } else {
        Can {
            switch_here: group == Group::Here && context.in_project,
            switch_everywhere: for_user || built_in,
            update: removable,
            remove: removable,
        }
    };

    let mut installs = Vec::new();
    for place in here.iter().map(|row| place(row)) {
        if !installs.contains(&place) {
            installs.push(place);
        }
    }
    let mut others: Vec<String> = Vec::new();
    for path in rows.iter().filter_map(|row| text(row, "projectPath")) {
        let open = context.in_project && same_path(Path::new(path), &context.cwd);
        let listed = others
            .iter()
            .any(|other| same_path(Path::new(other), Path::new(path)));
        if !open && !listed {
            others.push(shown_path(path));
        }
    }

    InstalledPlugin {
        id: id.to_string(),
        name: line(
            from_manifest("name")
                .or_else(|| text(chosen, "displayName"))
                .unwrap_or(plain),
            NAME_SHOWN,
        ),
        marketplace: market.to_string(),
        version: text(chosen, "version")
            .filter(|version| *version != "unknown")
            .map(|version| line(version, NAME_SHOWN)),
        description: from_manifest("description")
            .or_else(|| text(chosen, "summary"))
            .map(|said| line(said, DESCRIPTION_SHOWN))
            .filter(|said| !said.is_empty()),
        group,
        on,
        decided_by: files
            .iter()
            .rev()
            .find(|(_, file)| said(file, id).is_some())
            .map(|(source, _)| match source {
                Source::Project => Place::Shared,
                Source::Local => Place::Here,
                _ => Place::Everywhere,
            }),
        on_everywhere: if built_in {
            Some(on)
        } else if for_user {
            files
                .iter()
                .find(|(source, _)| *source == Source::User)
                .and_then(|(_, file)| said(file, id)?.as_bool())
        } else {
            None
        },
        installs,
        other_projects: others,
        brings: folder
            .as_deref()
            .map(|folder| brings::of(folder, manifest.as_ref(), entry))
            .unwrap_or_default(),
        installed_at: text(chosen, "installedAt").map(String::from),
        updated_at: text(chosen, "lastUpdated").map(String::from),
        folder: text(chosen, "installPath").map(shown_path),
        data_bytes: rows
            .iter()
            .filter_map(|row| row.get("dataDirSize")?.get("bytes")?.as_u64())
            .max()
            .unwrap_or(0),
        has_options: rows
            .iter()
            .any(|row| row.get("hasUserConfig").and_then(Value::as_bool) == Some(true)),
        can,
    }
}

/// A marketplace of the list: every one Claude Code lists can be updated and removed.
fn marketplace(row: &Value) -> Option<Marketplace> {
    let name = text(row, "name")?;
    let repo = text(row, "repo");
    let address = text(row, "url").map(without_userinfo);
    let source = repo
        .map(String::from)
        .or_else(|| address.clone())
        .or_else(|| text(row, "path").map(shown_path))
        .map(|source| match text(row, "ref") {
            Some(reference) => format!("{source}#{reference}"),
            None => source,
        });
    let url = match text(row, "source") {
        Some("github") => repo.map(|repo| format!("https://github.com/{repo}")),
        Some("git" | "url") => address
            .filter(|address| address.starts_with("https://"))
            .map(|address| address.strip_suffix(".git").unwrap_or(&address).to_string()),
        _ => None,
    };
    Some(Marketplace {
        name: line(name, NAME_SHOWN),
        source: source.map(|source| line(&source, DESCRIPTION_SHOWN)),
        url: url.map(|url| line(&url, DESCRIPTION_SHOWN)),
        own: true,
    })
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::super::testing::*;
    use super::super::{BringsKind, Cli, list as list_all};
    use super::*;

    fn read(context: &Context, installed: Value, marketplaces: Value) -> PluginsList {
        let runner = move |args: &[String]| {
            Ok(printed(if args[1] == "marketplace" {
                marketplaces.clone()
            } else {
                installed.clone()
            }))
        };
        list_all(context, &runner).unwrap()
    }

    fn one<'a>(list: &'a PluginsList, id: &str) -> &'a InstalledPlugin {
        list.plugins.iter().find(|p| p.id == id).unwrap()
    }

    #[test]
    fn a_plugin_installed_twice_is_one_row_with_both_places() {
        let f = fixture(Cli::Claude);
        let cwd = f.context.cwd.to_string_lossy().into_owned();
        put_json(
            &f.context.home.join("settings.json"),
            json!({ "enabledPlugins": { "alpha@lab": false } }),
        );
        put_json(
            &f.context.cwd.join(".claude").join("settings.local.json"),
            json!({ "enabledPlugins": { "alpha@lab": true } }),
        );
        let list = read(
            &f.context,
            json!([
                { "id": "alpha@lab", "version": "1.0.0", "scope": "user", "enabled": true,
                  "dataDirSize": { "bytes": 5 } },
                { "id": "alpha@lab", "version": "2.0.0", "scope": "local", "enabled": true,
                  "projectPath": cwd, "hasUserConfig": true },
                { "id": "alpha@lab", "scope": "project", "enabled": true, "projectPath": "/elsewhere" },
            ]),
            json!([]),
        );
        let alpha = one(&list, "alpha@lab");
        assert_eq!(alpha.group, Group::Here);
        assert_eq!(alpha.installs, [Place::Everywhere, Place::Here]);
        assert_eq!(alpha.other_projects, ["/elsewhere"]);
        assert_eq!(
            alpha.version.as_deref(),
            Some("2.0.0"),
            "the narrowest describes it"
        );
        assert_eq!(alpha.decided_by, Some(Place::Here));
        assert_eq!(alpha.on_everywhere, Some(false));
        assert_eq!((alpha.data_bytes, alpha.has_options), (5, true));
        assert_eq!(
            alpha.can,
            Can {
                switch_here: true,
                switch_everywhere: true,
                update: true,
                remove: true
            }
        );
    }

    #[test]
    fn a_plugin_of_another_project_is_elsewhere_and_only_read() {
        let f = fixture(Cli::Claude);
        let list = read(
            &f.context,
            json!([{ "id": "beta@lab", "scope": "local", "enabled": false, "projectPath": "/other" }]),
            json!([]),
        );
        let beta = one(&list, "beta@lab");
        assert_eq!((beta.group, beta.on), (Group::Elsewhere, false));
        assert_eq!(beta.can, Can::default());
        assert!(beta.installs.is_empty());
    }

    #[test]
    fn with_no_project_nothing_of_a_folder_counts_and_nothing_is_switched_here() {
        let mut f = fixture(Cli::Claude);
        f.context.in_project = false;
        let cwd = f.context.cwd.to_string_lossy().into_owned();
        put_json(
            &f.context.cwd.join(".claude").join("settings.json"),
            json!({ "enabledPlugins": { "alpha@lab": true } }),
        );
        let list = read(
            &f.context,
            json!([
                { "id": "alpha@lab", "scope": "user", "enabled": true },
                { "id": "beta@lab", "scope": "project", "enabled": false, "projectPath": cwd },
            ]),
            json!([]),
        );
        let alpha = one(&list, "alpha@lab");
        assert_eq!(alpha.decided_by, None);
        assert!(!alpha.can.switch_here && alpha.can.switch_everywhere);
        assert_eq!(one(&list, "beta@lab").group, Group::Elsewhere);
    }

    #[test]
    fn built_in_managed_and_folder_plugins_can_do_less() {
        let f = fixture(Cli::Claude);
        let list = read(
            &f.context,
            json!([
                { "id": "chrome@builtin", "scope": "user", "enabled": true, "displayName": "Chrome",
                  "summary": "Browse" },
                { "id": "corp@lab", "scope": "managed", "enabled": true },
                { "id": "mine@skills-dir", "scope": "user", "enabled": true },
            ]),
            json!([]),
        );
        let chrome = one(&list, "chrome@builtin");
        assert_eq!(
            (chrome.group, chrome.name.as_str()),
            (Group::BuiltIn, "Chrome")
        );
        assert_eq!(chrome.description.as_deref(), Some("Browse"));
        assert_eq!(chrome.on_everywhere, Some(true));
        assert_eq!(
            chrome.can,
            Can {
                switch_everywhere: true,
                ..Can::default()
            }
        );
        assert_eq!(one(&list, "corp@lab").can, Can::default());
        assert_eq!(
            one(&list, "mine@skills-dir").can,
            Can {
                switch_here: true,
                switch_everywhere: true,
                ..Can::default()
            }
        );
    }

    #[test]
    fn a_plugin_is_named_by_its_manifest_and_brings_what_its_marketplace_declares() {
        let f = fixture(Cli::Claude);
        let folder = f.root.path().join("rust-lsp");
        put_json(
            &folder.join(".claude-plugin").join("plugin.json"),
            json!({ "name": "Rust LSP", "description": "Rust\u{1b} help" }),
        );
        let market = f.root.path().join("market");
        put_json(
            &market.join(".claude-plugin").join("marketplace.json"),
            json!({ "plugins": [{ "name": "rust-lsp", "lspServers": { "rust-analyzer": {} } }] }),
        );
        let list = read(
            &f.context,
            json!([{ "id": "rust-lsp@lab", "scope": "user", "enabled": true,
                     "installPath": folder.to_string_lossy() }]),
            json!([{ "name": "lab", "source": "directory", "path": "x",
                     "installLocation": market.to_string_lossy() }]),
        );
        let plugin = one(&list, "rust-lsp@lab");
        assert_eq!(plugin.name, "Rust LSP");
        assert_eq!(plugin.description.as_deref(), Some("Rust help"));
        assert_eq!(plugin.brings.len(), 1);
        assert_eq!(plugin.brings[0].kind, BringsKind::LanguageServers);
        assert_eq!(plugin.brings[0].items[0].name, "rust-analyzer");
    }

    #[test]
    fn a_marketplace_says_its_source_and_its_page_without_a_token() {
        let f = fixture(Cli::Claude);
        let list = read(
            &f.context,
            json!([]),
            json!([
                { "name": "hub", "source": "github", "repo": "acme/tools", "ref": "v2" },
                { "name": "git", "source": "git", "url": "https://t0ken@example.com/a/b.git" },
                { "name": "ssh", "source": "git", "url": "git@example.com:a/b.git" },
                { "name": "dir", "source": "directory", "path": "/m" },
            ]),
        );
        let said: Vec<(&str, Option<&str>, Option<&str>)> = list
            .marketplaces
            .iter()
            .map(|m| (m.name.as_str(), m.source.as_deref(), m.url.as_deref()))
            .collect();
        assert_eq!(
            said,
            [
                ("dir", Some("/m"), None),
                (
                    "git",
                    Some("https://example.com/a/b.git"),
                    Some("https://example.com/a/b")
                ),
                (
                    "hub",
                    Some("acme/tools#v2"),
                    Some("https://github.com/acme/tools")
                ),
                ("ssh", Some("git@example.com:a/b.git"), None),
            ]
        );
    }

    #[test]
    fn a_cli_without_data_size_is_asked_again_without_it() {
        let f = fixture(Cli::Claude);
        let runner = |args: &[String]| {
            Ok(if args.contains(&"--data-size".to_string()) {
                refused("error: unknown option '--data-size'")
            } else if args[1] == "marketplace" {
                printed(json!([]))
            } else {
                printed(json!([{ "id": "alpha@lab", "scope": "user" }]))
            })
        };
        assert_eq!(list_all(&f.context, &runner).unwrap().plugins.len(), 1);
    }
}
