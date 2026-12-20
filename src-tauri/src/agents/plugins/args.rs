//! The command lines the plugins page runs, and the checks every value passes before it is one of their arguments.
//! Each value is an argument of its own after `--`, never part of a shell line.

use std::path::Path;

use super::{Action, Cli, Place};
use crate::error::{AppError, AppResult};

const NAME_MAX: usize = 128;
const SOURCE_MAX: usize = 2048;

fn owned(parts: &[&str]) -> Vec<String> {
    parts.iter().map(|part| part.to_string()).collect()
}

/// Claude Code's installed plugins, with what each saved on this PC when it can say.
pub(super) fn claude_list(data_size: bool) -> Vec<String> {
    let mut args = owned(&["plugin", "list", "--json"]);
    if data_size {
        args.push("--data-size".into());
    }
    args
}

pub(super) fn codex_list() -> Vec<String> {
    owned(&["plugin", "list", "--json"])
}

pub(super) fn marketplace_list() -> Vec<String> {
    owned(&["plugin", "marketplace", "list", "--json"])
}

/// The catalogue of the marketplaces, beside what is installed.
pub(super) fn available() -> Vec<String> {
    owned(&["plugin", "list", "--json", "--available"])
}

/// A name of a plugin or a marketplace: nothing a command line or a path reads as anything else.
pub(super) fn is_name(name: &str) -> bool {
    name.len() <= NAME_MAX
        && name.starts_with(|c: char| c.is_ascii_alphanumeric())
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
}

/// `name@marketplace`.
pub(super) fn is_plugin_id(id: &str) -> bool {
    id.split_once('@')
        .is_some_and(|(name, marketplace)| is_name(name) && is_name(marketplace))
}

fn refused(why: &str) -> AppError {
    AppError::InvalidInput(why.to_string())
}

fn plugin_id(id: &str) -> AppResult<&str> {
    is_plugin_id(id)
        .then_some(id)
        .ok_or_else(|| refused("That is not a plugin's id."))
}

fn marketplace_name(name: &str) -> AppResult<&str> {
    is_name(name)
        .then_some(name)
        .ok_or_else(|| refused("That is not a marketplace's name."))
}

/// Where a marketplace is added from, trimmed. No refusal repeats it: it may hold a password.
pub(super) fn marketplace_source(source: &str) -> AppResult<&str> {
    let source = source.trim();
    if source.is_empty() {
        return Err(refused("Type the marketplace's source."));
    }
    if source.chars().count() > SOURCE_MAX {
        return Err(refused("That source is too long."));
    }
    if source.chars().any(char::is_control) {
        return Err(refused("That source holds a control character."));
    }
    if source.starts_with('-') {
        return Err(refused("A source cannot start with a dash."));
    }
    if let Some(rest) = source.strip_prefix("https://") {
        let host = rest.split(['/', '?', '#']).next().unwrap_or_default();
        if host.contains('@') {
            return Err(refused(
                "That address holds a user name or a password: leave it out.",
            ));
        }
        if host.is_empty() || host.starts_with(':') || source.contains(char::is_whitespace) {
            return Err(refused("That is not a full https:// address."));
        }
        return Ok(source);
    }
    if source.starts_with("http://") {
        return Err(refused("Use an https:// address."));
    }
    if let Some(rest) = source.strip_prefix("git@") {
        let ssh = rest.split_once(':').is_some_and(|(host, path)| {
            is_name(host) && !path.is_empty() && !source.contains(char::is_whitespace)
        });
        return ssh
            .then_some(source)
            .ok_or_else(|| refused("That is not a git@host:path address."));
    }
    if Path::new(source).is_absolute() {
        return Path::new(source)
            .is_dir()
            .then_some(source)
            .ok_or_else(|| refused("There is no folder at that path."));
    }
    if is_repo(source) {
        return Ok(source);
    }
    Err(refused(
        "Type owner/repo, an https:// or git@ address, or a full folder path.",
    ))
}

/// `owner/repo`, with `@ref` or `#ref`.
fn is_repo(source: &str) -> bool {
    let (repo, reference) = match source.find(['@', '#']) {
        Some(at) => (&source[..at], Some(&source[at + 1..])),
        None => (source, None),
    };
    let named = repo
        .split_once('/')
        .is_some_and(|(owner, name)| is_name(owner) && is_name(name));
    named
        && reference.is_none_or(|reference| {
            !reference.is_empty()
                && reference
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | '/'))
        })
}

/// Claude Code's word for a place.
fn scope(place: Place) -> &'static str {
    match place {
        Place::Everywhere => "user",
        Place::Here => "local",
        Place::Shared => "project",
    }
}

/// The scope a switch or an install writes: never the project's shared settings.
fn own_scope(place: Place) -> AppResult<&'static str> {
    match place {
        Place::Shared => Err(refused(
            "The project's shared settings are not written here.",
        )),
        place => Ok(scope(place)),
    }
}

/// Each place once.
fn each(places: &[Place]) -> AppResult<Vec<Place>> {
    let mut found: Vec<Place> = Vec::new();
    for &place in places {
        if !found.contains(&place) {
            found.push(place);
        }
    }
    if found.is_empty() {
        return Err(refused("It is not installed here."));
    }
    Ok(found)
}

/// The commands of one change, in the order they run. Claude Code is always told the scope: left to choose, it
/// turned a plugin off in the project's shared settings.
pub(super) fn change(cli: Cli, action: &Action) -> AppResult<Vec<Vec<String>>> {
    let marketplace =
        |verb: &str, value: &str| owned(&["plugin", "marketplace", verb, "--json", "--", value]);
    Ok(match (cli, action) {
        (Cli::Claude, Action::Switch { id, on, place }) => {
            let verb = if *on { "enable" } else { "disable" };
            let scope = own_scope(*place)?;
            vec![owned(&[
                "plugin",
                verb,
                "--scope",
                scope,
                "--json",
                "--",
                plugin_id(id)?,
            ])]
        }
        (Cli::Claude, Action::Install { id, place }) => {
            let scope = own_scope(*place)?;
            vec![owned(&[
                "plugin",
                "install",
                "--scope",
                scope,
                "--json",
                "--",
                plugin_id(id)?,
            ])]
        }
        (Cli::Claude, Action::Update { id, places }) => {
            let id = plugin_id(id)?;
            each(places)?
                .into_iter()
                .map(|place| {
                    owned(&[
                        "plugin",
                        "update",
                        "--scope",
                        scope(place),
                        "--json",
                        "--",
                        id,
                    ])
                })
                .collect()
        }
        (
            Cli::Claude,
            Action::Remove {
                id,
                places,
                keep_data,
            },
        ) => {
            let id = plugin_id(id)?;
            each(places)?
                .into_iter()
                .map(|place| {
                    let mut args = owned(&["plugin", "uninstall", "--scope", scope(place)]);
                    if *keep_data {
                        args.push("--keep-data".into());
                    }
                    args.extend(owned(&["--json", "--", id]));
                    args
                })
                .collect()
        }
        (Cli::Codex, Action::Install { id, place }) => {
            if *place != Place::Everywhere {
                return Err(refused("Codex installs for every project only."));
            }
            vec![owned(&["plugin", "add", "--json", "--", plugin_id(id)?])]
        }
        (Cli::Codex, Action::Remove { id, .. }) => {
            vec![owned(&["plugin", "remove", "--json", "--", plugin_id(id)?])]
        }
        (Cli::Codex, Action::Switch { .. }) => {
            return Err(refused("Codex has no command to turn a plugin on or off."));
        }
        (Cli::Codex, Action::Update { .. }) => {
            return Err(refused("Codex has no command to update a plugin."));
        }
        (_, Action::AddMarketplace { source }) => {
            vec![marketplace("add", marketplace_source(source)?)]
        }
        (cli, Action::UpdateMarketplace { name }) => {
            let verb = match cli {
                Cli::Claude => "update",
                Cli::Codex => "upgrade",
            };
            vec![marketplace(verb, marketplace_name(name)?)]
        }
        (_, Action::RemoveMarketplace { name }) => {
            vec![marketplace("remove", marketplace_name(name)?)]
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lines(cli: Cli, action: Action) -> Vec<String> {
        change(cli, &action)
            .unwrap()
            .iter()
            .map(|args| args.join(" "))
            .collect()
    }

    fn id() -> String {
        "alpha@lab".into()
    }

    #[test]
    fn a_bare_scope_is_never_left_to_the_cli() {
        let switch = |on, place| {
            lines(
                Cli::Claude,
                Action::Switch {
                    id: id(),
                    on,
                    place,
                },
            )
        };
        assert_eq!(
            switch(true, Place::Here),
            ["plugin enable --scope local --json -- alpha@lab"]
        );
        assert_eq!(
            switch(false, Place::Everywhere),
            ["plugin disable --scope user --json -- alpha@lab"]
        );
        let install = Action::Install {
            id: id(),
            place: Place::Everywhere,
        };
        assert_eq!(
            lines(Cli::Claude, install),
            ["plugin install --scope user --json -- alpha@lab"]
        );
        let update = Action::Update {
            id: id(),
            places: vec![Place::Shared, Place::Here, Place::Shared],
        };
        assert_eq!(
            lines(Cli::Claude, update),
            [
                "plugin update --scope project --json -- alpha@lab",
                "plugin update --scope local --json -- alpha@lab"
            ]
        );
        let remove = |keep_data| {
            lines(
                Cli::Claude,
                Action::Remove {
                    id: id(),
                    places: vec![Place::Everywhere],
                    keep_data,
                },
            )
        };
        assert_eq!(
            remove(false),
            ["plugin uninstall --scope user --json -- alpha@lab"]
        );
        assert_eq!(
            remove(true),
            ["plugin uninstall --scope user --keep-data --json -- alpha@lab"]
        );
    }

    #[test]
    fn codex_adds_and_removes_and_has_no_switch_nor_update() {
        let install = Action::Install {
            id: id(),
            place: Place::Everywhere,
        };
        assert_eq!(
            lines(Cli::Codex, install),
            ["plugin add --json -- alpha@lab"]
        );
        let remove = Action::Remove {
            id: id(),
            places: vec![Place::Everywhere],
            keep_data: true,
        };
        assert_eq!(
            lines(Cli::Codex, remove),
            ["plugin remove --json -- alpha@lab"]
        );
        for action in [
            Action::Switch {
                id: id(),
                on: true,
                place: Place::Everywhere,
            },
            Action::Update {
                id: id(),
                places: vec![Place::Everywhere],
            },
            Action::Install {
                id: id(),
                place: Place::Here,
            },
        ] {
            assert!(change(Cli::Codex, &action).is_err(), "{action:?}");
        }
    }

    #[test]
    fn marketplaces_are_added_updated_and_removed() {
        let add = Action::AddMarketplace {
            source: "  acme/tools@v1  ".into(),
        };
        assert_eq!(
            lines(Cli::Claude, add),
            ["plugin marketplace add --json -- acme/tools@v1"]
        );
        let update = Action::UpdateMarketplace { name: "lab".into() };
        assert_eq!(
            lines(Cli::Claude, update.clone()),
            ["plugin marketplace update --json -- lab"]
        );
        assert_eq!(
            lines(Cli::Codex, update),
            ["plugin marketplace upgrade --json -- lab"]
        );
        let remove = Action::RemoveMarketplace { name: "lab".into() };
        assert_eq!(
            lines(Cli::Codex, remove),
            ["plugin marketplace remove --json -- lab"]
        );
    }

    #[test]
    fn a_shared_switch_and_a_change_naming_no_place_are_refused() {
        for action in [
            Action::Switch {
                id: id(),
                on: true,
                place: Place::Shared,
            },
            Action::Install {
                id: id(),
                place: Place::Shared,
            },
            Action::Update {
                id: id(),
                places: vec![],
            },
        ] {
            assert!(change(Cli::Claude, &action).is_err(), "{action:?}");
        }
    }

    #[test]
    fn an_id_is_two_plain_names_around_one_at_sign() {
        assert!(is_plugin_id("alpha@lab"));
        assert!(is_plugin_id("A.b_c-1@9lab"));
        let long = "a".repeat(129);
        for bad in [
            "alpha",
            "alpha@",
            "@lab",
            "a@b@c",
            "-a@lab",
            "a@-lab",
            "a b@lab",
            "a@lab;rm",
            "../a@lab",
            "é@lab",
            &format!("{long}@lab"),
        ] {
            assert!(!is_plugin_id(bad), "{bad}");
            let action = Action::Remove {
                id: bad.into(),
                places: vec![Place::Here],
                keep_data: false,
            };
            assert!(change(Cli::Claude, &action).is_err(), "{bad}");
        }
        for bad in ["", "--all", "a@b", "a/b"] {
            let action = Action::RemoveMarketplace { name: bad.into() };
            assert!(change(Cli::Claude, &action).is_err(), "{bad}");
        }
    }

    #[test]
    fn a_source_is_a_repo_a_clean_address_or_a_folder_that_exists() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().to_string_lossy().into_owned();
        for good in [
            "acme/tools",
            "acme/tools#feature/x",
            "https://example.com/acme/tools.git",
            "https://example.com:8443/m.json",
            "git@example.com:acme/tools.git",
            &folder,
        ] {
            assert!(marketplace_source(good).is_ok(), "{good}");
        }
        let gone = dir.path().join("gone").to_string_lossy().into_owned();
        let long = format!("https://example.com/{}", "a".repeat(2048));
        for bad in [
            "",
            "--help",
            "acme",
            "acme/tools/more",
            "../tools",
            "acme/tools@",
            "acme/tools@a b",
            "http://example.com/x",
            "ssh://example.com/x",
            "file:///tmp/x",
            "https://",
            "https:///x",
            "https://example.com/a b",
            "https://example.com/a\nb",
            "git@example.com",
            "git@-oProxyCommand=x:y",
            "git@example.com:a b",
            &gone,
            &long,
        ] {
            assert!(marketplace_source(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn a_password_in_an_address_is_refused_without_being_repeated() {
        let err = marketplace_source("https://someone:s3cret@example.com/x").unwrap_err();
        assert!(err.to_string().contains("password"), "{err}");
        assert!(!err.to_string().contains("s3cret"), "{err}");
    }
}
