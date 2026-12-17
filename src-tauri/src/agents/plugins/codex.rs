//! Codex's installed plugins and marketplaces, as `codex plugin list --json` and `codex plugin marketplace list
//! --json` print them (0.175). It has no command to switch nor to update one, and no installs per project.

use std::path::{Path, PathBuf};

use serde_json::Value;

use super::super::extensions::read_json;
use super::{
    Can, Context, DESCRIPTION_SHOWN, Group, InstalledPlugin, Marketplace, NAME_SHOWN, Place,
    PluginsList, Runner, args, ask, brings, line, shown_path, text, unavailable, without_userinfo,
};
use crate::error::AppResult;

/// The install policy of a plugin that comes with Codex.
const BY_DEFAULT: &str = "INSTALLED_BY_DEFAULT";

pub(super) fn list(context: &Context, runner: &Runner) -> AppResult<PluginsList> {
    let (plugins, marketplaces) = std::thread::scope(|scope| {
        let marketplaces = scope.spawn(|| ask(context.cli, runner, &args::marketplace_list()));
        let plugins = ask(context.cli, runner, &args::codex_list());
        (
            plugins,
            marketplaces
                .join()
                .unwrap_or_else(|panic| std::panic::resume_unwind(panic)),
        )
    });
    let (plugins, marketplaces) = (plugins?, marketplaces?);
    let listed = |value: &Value, key: &str| {
        value
            .get(key)
            .and_then(Value::as_array)
            .cloned()
            .ok_or_else(|| unavailable(context.cli))
    };
    Ok(PluginsList {
        plugins: listed(&plugins, "installed")?
            .iter()
            .filter(|row| row.get("installed").and_then(Value::as_bool) != Some(false))
            .filter_map(|row| plugin(context, row))
            .collect(),
        marketplaces: listed(&marketplaces, "marketplaces")?
            .iter()
            .filter_map(marketplace)
            .collect(),
    })
}

/// Where its files are: its local source, else Codex's cache of it.
fn folder(context: &Context, row: &Value, name: &str, marketplace: &str) -> Option<PathBuf> {
    let local = row
        .get("source")
        .filter(|source| text(source, "source") == Some("local"))
        .and_then(|source| text(source, "path"))
        .map(PathBuf::from)
        .filter(|path| path.is_dir());
    local.or_else(|| {
        // Parts of a path from the CLI's answer: plain names only.
        let version = text(row, "version")?;
        let plain =
            |part: &str| !matches!(part, "" | "." | "..") && !part.contains(['/', '\\', ':']);
        if !(args::is_name(marketplace) && args::is_name(name) && plain(version)) {
            return None;
        }
        let cached = context
            .home
            .join("plugins")
            .join("cache")
            .join(marketplace)
            .join(name)
            .join(version);
        cached.is_dir().then_some(cached)
    })
}

fn manifest(folder: &Path) -> Option<Value> {
    read_json(&folder.join(".codex-plugin").join("plugin.json"))
}

fn plugin(context: &Context, row: &Value) -> Option<InstalledPlugin> {
    let id = text(row, "pluginId")?;
    let (plain, at) = id.split_once('@').unwrap_or((id, ""));
    let name = text(row, "name").unwrap_or(plain);
    let marketplace = text(row, "marketplaceName").unwrap_or(at);
    let folder = folder(context, row, name, marketplace);
    let manifest = folder.as_deref().and_then(manifest);
    let shown = manifest
        .as_ref()
        .and_then(|m| {
            m.get("interface")
                .and_then(|i| text(i, "displayName"))
                .or_else(|| text(m, "name"))
        })
        .unwrap_or(name);
    let built_in = text(row, "installPolicy") == Some(BY_DEFAULT);
    Some(InstalledPlugin {
        id: id.to_string(),
        name: line(shown, NAME_SHOWN),
        marketplace: line(marketplace, NAME_SHOWN),
        version: text(row, "version").map(|version| line(version, NAME_SHOWN)),
        description: manifest
            .as_ref()
            .and_then(|m| text(m, "description"))
            .map(|said| line(said, DESCRIPTION_SHOWN))
            .filter(|said| !said.is_empty()),
        group: if built_in {
            Group::BuiltIn
        } else {
            Group::Here
        },
        on: row.get("enabled").and_then(Value::as_bool) == Some(true),
        decided_by: None,
        on_everywhere: None,
        installs: vec![Place::Everywhere],
        other_projects: Vec::new(),
        brings: folder
            .as_deref()
            .map(|folder| brings::of(folder, manifest.as_ref(), None))
            .unwrap_or_default(),
        installed_at: None,
        updated_at: None,
        folder: folder.map(|folder| shown_path(&folder.to_string_lossy())),
        data_bytes: 0,
        has_options: false,
        can: Can {
            remove: !built_in,
            ..Can::default()
        },
    })
}

/// One with no source of its own comes with Codex: it is neither updated nor removed.
fn marketplace(row: &Value) -> Option<Marketplace> {
    let name = text(row, "name")?;
    let source = row
        .get("marketplaceSource")
        .filter(|source| source.is_object());
    let address = source
        .and_then(|source| text(source, "source"))
        .map(|address| without_userinfo(&shown_path(address)));
    let url = address
        .as_deref()
        .filter(|address| address.starts_with("https://"))
        .map(|address| address.strip_suffix(".git").unwrap_or(address));
    Some(Marketplace {
        name: line(name, NAME_SHOWN),
        url: url.map(|url| line(url, DESCRIPTION_SHOWN)),
        source: address.map(|address| line(&address, DESCRIPTION_SHOWN)),
        own: source.is_some(),
    })
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::super::testing::*;
    use super::super::{BringsKind, Cli, list as list_all};
    use super::*;

    #[test]
    fn a_codex_plugin_is_read_from_its_folder_and_can_only_be_removed() {
        let f = fixture(Cli::Codex);
        let cached = f.context.home.join("plugins/cache/lab/alpha/1.0.0");
        put_json(
            &cached.join(".codex-plugin").join("plugin.json"),
            json!({ "name": "alpha", "description": "Does it", "interface": { "displayName": "Alpha" },
                    "mcpServers": "./servers.json" }),
        );
        put_json(
            &cached.join("servers.json"),
            json!({ "mcpServers": { "docs": { "url": "https://example.com" } } }),
        );
        let plugins = json!({ "installed": [
            { "pluginId": "alpha@lab", "name": "alpha", "marketplaceName": "lab", "version": "1.0.0",
              "installed": true, "enabled": false, "source": { "source": "remote" } },
            { "pluginId": "base@openai", "name": "base", "marketplaceName": "openai", "version": "..",
              "installed": true, "enabled": true, "installPolicy": "INSTALLED_BY_DEFAULT" },
        ] });
        let marketplaces = json!({ "marketplaces": [
            { "name": "lab", "root": "/r", "marketplaceSource":
                { "sourceType": "git", "source": "https://example.com/acme/lab.git" } },
            { "name": "openai", "root": "/o" },
        ] });
        let runner = |args: &[String]| {
            Ok(printed(if args[1] == "marketplace" {
                marketplaces.clone()
            } else {
                plugins.clone()
            }))
        };
        let list = list_all(&f.context, &runner).unwrap();
        let [alpha, base] = &list.plugins[..] else {
            panic!("{:?}", list.plugins);
        };
        assert_eq!(
            (alpha.name.as_str(), alpha.group, alpha.on),
            ("Alpha", Group::Here, false)
        );
        assert_eq!(alpha.description.as_deref(), Some("Does it"));
        assert_eq!(alpha.installs, [Place::Everywhere]);
        assert_eq!(
            alpha.can,
            Can {
                remove: true,
                ..Can::default()
            }
        );
        assert_eq!(alpha.brings[0].kind, BringsKind::Servers);
        assert_eq!(alpha.brings[0].items[0].name, "docs");
        assert_eq!((base.group, base.can), (Group::BuiltIn, Can::default()));
        assert_eq!(
            base.folder, None,
            "a version that is no name is no part of a path"
        );
        let said: Vec<(bool, Option<&str>)> = list
            .marketplaces
            .iter()
            .map(|m| (m.own, m.url.as_deref()))
            .collect();
        assert_eq!(
            said,
            [(true, Some("https://example.com/acme/lab")), (false, None)]
        );
    }
}
