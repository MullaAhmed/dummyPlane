//! The plugins on offer, and the search over them. A catalogue holds thousands of rows (3.6 MB of JSON): it is read
//! once into slim rows, kept ten minutes or until a change, and only the best matches go to the page.

use std::cmp::Reverse;
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::{Arc, LazyLock, Mutex, PoisonError};
use std::time::{Duration, Instant};

use serde_json::Value;

use super::{
    AvailablePlugin, Cli, Context, NAME_SHOWN, PluginSearch, Runner, args, ask, claude, line, text,
    unavailable, without_userinfo,
};
use crate::error::AppResult;

const KEPT: Duration = Duration::from_secs(600);
const ANSWERS: usize = 60;
const DESCRIPTION_KEPT: usize = 600;

/// A plugin on offer, with its words as the search reads them.
struct Offer {
    plugin: AvailablePlugin,
    name: String,
    marketplace: String,
    description: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
struct Key {
    cli: Cli,
    home: PathBuf,
    cwd: PathBuf,
}

/// A catalogue, held while it is read so that a second search waits for it rather than asking again.
type Slot = Arc<Mutex<Option<(Instant, Arc<Vec<Offer>>)>>>;
static CATALOGUES: LazyLock<Mutex<HashMap<Key, Slot>>> = LazyLock::new(Mutex::default);

/// Drops what was read of this CLI folder's marketplaces, one being read now included.
pub(super) fn forget(context: &Context) {
    CATALOGUES
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .retain(|key, _| key.cli != context.cli || key.home != context.home);
}

fn catalogue(context: &Context, runner: &Runner) -> AppResult<Arc<Vec<Offer>>> {
    let key = Key {
        cli: context.cli,
        home: context.home.clone(),
        cwd: context.cwd.clone(),
    };
    let slot = CATALOGUES
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .entry(key)
        .or_default()
        .clone();
    let mut held = slot.lock().unwrap_or_else(PoisonError::into_inner);
    if let Some((at, offers)) = held.as_ref()
        && at.elapsed() < KEPT
    {
        return Ok(offers.clone());
    }
    let offers = Arc::new(offers(
        context,
        &ask(context.cli, runner, &args::available())?,
    )?);
    *held = Some((Instant::now(), offers.clone()));
    Ok(offers)
}

/// The rows of `plugin list --json --available`, without those installed and counting here.
fn offers(context: &Context, printed: &Value) -> AppResult<Vec<Offer>> {
    let available = printed
        .get("available")
        .and_then(Value::as_array)
        .ok_or_else(|| unavailable(context.cli))?;
    let installed: HashSet<&str> = printed
        .get("installed")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|row| context.cli == Cli::Codex || claude::counts_here(context, row))
        .filter_map(|row| text(row, "pluginId").or_else(|| text(row, "id")))
        .collect();
    Ok(available
        .iter()
        .filter_map(offer)
        .filter(|offer| !installed.contains(offer.plugin.id.as_str()))
        .collect())
}

fn offer(row: &Value) -> Option<Offer> {
    let id = text(row, "pluginId").filter(|id| args::is_plugin_id(id))?;
    let (plain, at) = id.split_once('@')?;
    let name = line(text(row, "name").unwrap_or(plain), NAME_SHOWN);
    let marketplace = line(text(row, "marketplaceName").unwrap_or(at), NAME_SHOWN);
    let description = text(row, "description")
        .map(|said| line(said, DESCRIPTION_KEPT))
        .filter(|said| !said.is_empty());
    let (source, command) = source(row.get("source"), &marketplace);
    Some(Offer {
        name: name.to_lowercase(),
        marketplace: marketplace.to_lowercase(),
        description: description.as_deref().unwrap_or_default().to_lowercase(),
        plugin: AvailablePlugin {
            id: id.to_string(),
            name,
            marketplace,
            description,
            version: text(row, "version").map(|version| line(version, NAME_SHOWN)),
            source,
            command,
            installs: row.get("installCount").and_then(Value::as_u64),
        },
    })
}

/// Where a plugin's files come from, and the command that installs it when its marketplace declares one. A path
/// is one inside its marketplace, which is then what is named.
fn source(source: Option<&Value>, marketplace: &str) -> (String, Option<String>) {
    let shown = |text: String| line(&text, DESCRIPTION_KEPT);
    let own = || (marketplace.to_string(), None);
    let Some(source) = source.filter(|source| source.is_object()) else {
        return own();
    };
    let command = match source.get("command") {
        Some(Value::String(command)) => Some(command.clone()),
        Some(Value::Array(parts)) => Some(
            parts
                .iter()
                .filter_map(Value::as_str)
                .collect::<Vec<_>>()
                .join(" "),
        ),
        _ => None,
    };
    if let Some(command) = command {
        return (marketplace.to_string(), Some(shown(command)));
    }
    let address = text(source, "url").map(|url| {
        let url = without_userinfo(url);
        url.strip_suffix(".git").unwrap_or(&url).to_string()
    });
    let Some(from) = address.or_else(|| text(source, "repo").map(String::from)) else {
        return own();
    };
    match text(source, "path") {
        Some(path) => (shown(format!("{from} · {path}")), None),
        None => (shown(from), None),
    }
}

/// How well a name answers the whole query: it, its start, a part of it, or none.
fn rank(name: &str, query: &str) -> u8 {
    if query.is_empty() || name == query {
        0
    } else if name.starts_with(query) {
        1
    } else if name.contains(query) {
        2
    } else {
        3
    }
}

pub(super) fn search(
    context: &Context,
    runner: &Runner,
    query: &str,
    marketplace: Option<&str>,
) -> AppResult<PluginSearch> {
    let offers = catalogue(context, runner)?;
    let query = query.to_lowercase();
    let words: Vec<&str> = query.split_whitespace().collect();
    let whole = words.join(" ");
    let mut found: Vec<&Offer> = offers
        .iter()
        .filter(|offer| marketplace.is_none_or(|one| offer.plugin.marketplace == one))
        .filter(|offer| {
            words.iter().all(|word| {
                offer.name.contains(word)
                    || offer.marketplace.contains(word)
                    || offer.description.contains(word)
            })
        })
        .collect();
    found.sort_by(|a, b| {
        let order = |offer: &Offer| {
            (
                rank(&offer.name, &whole),
                Reverse(offer.plugin.installs.unwrap_or(0)),
            )
        };
        order(a)
            .cmp(&order(b))
            .then_with(|| a.name.cmp(&b.name))
            .then_with(|| a.plugin.id.cmp(&b.plugin.id))
    });
    Ok(PluginSearch {
        total: found.len(),
        plugins: found
            .into_iter()
            .take(ANSWERS)
            .map(|offer| offer.plugin.clone())
            .collect(),
    })
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicUsize, Ordering};

    use serde_json::json;

    use super::super::testing::*;
    use super::super::{Action, Place, run};
    use super::*;

    fn row(name: &str, installs: u64, description: &str) -> Value {
        json!({ "pluginId": format!("{name}@lab"), "name": name, "marketplaceName": "lab",
                "description": description, "source": "./x", "installCount": installs })
    }

    fn names(found: &PluginSearch) -> Vec<&str> {
        found.plugins.iter().map(|p| p.name.as_str()).collect()
    }

    fn find(context: &Context, printed_value: Value, query: &str) -> PluginSearch {
        let runner = move |_: &[String]| Ok(printed(printed_value.clone()));
        search(context, &runner, query, None).unwrap()
    }

    #[test]
    fn names_come_first_then_the_most_installed() {
        let f = fixture(Cli::Claude);
        let all = json!({ "available": [
            row("pdf-tools", 5, "x"),
            row("reader", 900, "reads PDF files"),
            row("pdf", 1, "x"),
            row("my-pdf", 50, "x"),
            row("other", 1000, "nothing"),
        ] });
        let found = find(&f.context, all.clone(), "  PDF ");
        assert_eq!(names(&found), ["pdf", "pdf-tools", "my-pdf", "reader"]);
        assert_eq!(found.total, 4);
        let every = find(&f.context, all.clone(), "");
        assert_eq!(
            names(&every),
            ["other", "reader", "my-pdf", "pdf-tools", "pdf"]
        );
        // Every word, wherever it stands.
        assert_eq!(names(&find(&f.context, all, "files lab")), ["reader"]);
    }

    #[test]
    fn sixty_at_most_and_the_total_counts_them_all() {
        let f = fixture(Cli::Claude);
        let rows: Vec<Value> = (0..75).map(|i| row(&format!("p{i:02}"), 0, "")).collect();
        let found = find(&f.context, json!({ "available": rows }), "");
        assert_eq!((found.plugins.len(), found.total), (60, 75));
    }

    #[test]
    fn a_bad_id_and_what_is_installed_here_are_not_offered() {
        let f = fixture(Cli::Claude);
        let found = find(
            &f.context,
            json!({
                "installed": [
                    { "id": "here@lab", "scope": "user" },
                    { "id": "away@lab", "scope": "local", "projectPath": "/other" },
                ],
                "available": [
                    row("here", 0, ""), row("away", 0, ""),
                    { "pluginId": "--all@lab", "name": "bad" },
                ],
            }),
            "",
        );
        assert_eq!(names(&found), ["away"]);
    }

    #[test]
    fn a_source_is_said_by_its_address_its_repo_or_its_marketplace() {
        let said = |value: Value| source(Some(&value), "lab");
        assert_eq!(said(json!("./plugins/a")), ("lab".into(), None));
        assert_eq!(
            said(
                json!({ "source": "git-subdir", "url": "https://t@example.com/r.git", "path": "p/a" })
            ),
            ("https://example.com/r · p/a".into(), None)
        );
        assert_eq!(
            said(json!({ "source": "github", "repo": "acme/a" })),
            ("acme/a".into(), None)
        );
        assert_eq!(
            said(json!({ "source": "command", "command": "npx get-it" })),
            ("lab".into(), Some("npx get-it".into()))
        );
    }

    #[test]
    fn the_catalogue_is_read_once_until_a_change() {
        let f = fixture(Cli::Claude);
        let reads = AtomicUsize::new(0);
        let runner = |args: &[String]| {
            Ok(if args.contains(&"--available".to_string()) {
                reads.fetch_add(1, Ordering::SeqCst);
                printed(json!({ "available": [row("a", 0, "")] }))
            } else {
                refused("Error: no")
            })
        };
        search(&f.context, &runner, "", None).unwrap();
        let other = search(&f.context, &runner, "", Some("elsewhere")).unwrap();
        assert_eq!((other.total, reads.load(Ordering::SeqCst)), (0, 1));
        // A change that fails drops it all the same: it may have got half way.
        let change = Action::Install {
            id: "a@lab".into(),
            place: Place::Everywhere,
        };
        run(&f.context, &change, &runner).unwrap();
        search(&f.context, &runner, "", None).unwrap();
        assert_eq!(reads.load(Ordering::SeqCst), 2);
    }
}
