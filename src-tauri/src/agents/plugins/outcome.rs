//! What a change ended with. Claude prints one line of JSON last on stdout, a failed command with exit 1; Codex
//! prints JSON when it succeeds and `Error: …` on stderr when it does not.

use serde_json::Value;

use super::{Cli, Done, NAME_SHOWN, Outcome, Ran, Reason, line, text, too_old};

/// A message longer than this is cut.
const MESSAGE_MAX: usize = 600;
/// The command a person is asked to accept is shown whole: past this, only its cut end says there is more.
const COMMAND_MAX: usize = 8_000;

pub(super) fn read(cli: Cli, ran: &Ran) -> Outcome {
    match cli {
        Cli::Claude => claude(ran),
        Cli::Codex => codex(ran),
    }
}

/// The last line of stdout that is a JSON object.
fn last_object(stdout: &str) -> Option<Value> {
    stdout
        .lines()
        .rev()
        .filter_map(|said| serde_json::from_str::<Value>(said.trim()).ok())
        .find(Value::is_object)
}

fn claude(ran: &Ran) -> Outcome {
    let Some(said) = last_object(&ran.stdout) else {
        return if ran.ok {
            Outcome::Done(Done::default())
        } else {
            unsaid(ran)
        };
    };
    let already = said.get("alreadyInGoalState").and_then(Value::as_bool) == Some(true);
    if already || text(&said, "outcome") == Some("ok") {
        return Outcome::Done(Done {
            updated: match text(&said, "updateOutcome") {
                Some("updated") => Some(true),
                Some("up_to_date") => Some(false),
                _ => None,
            },
            version: text(&said, "newVersion").map(|version| line(version, NAME_SHOWN)),
            unset_options: said.get("unsetOptionCount").and_then(Value::as_u64),
            marketplace: text(&said, "marketplace").map(|name| line(name, NAME_SHOWN)),
        });
    }
    let message = text(&said, "message");
    if let Some(shown) = said.get("shownCommand").filter(|shown| shown.is_object()) {
        // Should it name no command, the CLI's own words say what it would run.
        let command = text(shown, "command").or(message).unwrap_or_default();
        return Outcome::NeedsTerminal {
            command: line(command, COMMAND_MAX),
        };
    }
    let message = message.unwrap_or_else(|| ran.stderr.trim());
    Outcome::Failed {
        reason: reason(
            text(&said, "failureCode"),
            &format!("{message}\n{}", ran.stderr),
        ),
        message: line(message, MESSAGE_MAX),
    }
}

fn codex(ran: &Ran) -> Outcome {
    if !ran.ok {
        return unsaid(ran);
    }
    let said = serde_json::from_str::<Value>(ran.stdout.trim())
        .ok()
        .or_else(|| last_object(&ran.stdout))
        .unwrap_or_default();
    // An upgrade can end well and still say which marketplace it could not read.
    let errors: Vec<&str> = said
        .get("errors")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|error| error.as_str().or_else(|| text(error, "message")))
        .collect();
    if !errors.is_empty() {
        let message = errors.join(" ");
        return Outcome::Failed {
            reason: reason(None, &message),
            message: line(&message, MESSAGE_MAX),
        };
    }
    Outcome::Done(Done {
        version: text(&said, "version").map(|version| line(version, NAME_SHOWN)),
        marketplace: text(&said, "marketplaceName").map(|name| line(name, NAME_SHOWN)),
        ..Done::default()
    })
}

/// A failure the CLI printed no JSON for.
fn unsaid(ran: &Ran) -> Outcome {
    let said = match ran.stderr.trim() {
        "" => ran.stdout.trim(),
        stderr => stderr,
    };
    let said = said.strip_prefix("Error:").unwrap_or(said).trim();
    Outcome::Failed {
        reason: if too_old(&ran.stderr) {
            Reason::TooOld
        } else {
            reason(None, said)
        },
        message: line(said, MESSAGE_MAX),
    }
}

/// Why, as far as the words tell. A missing public repository also prints an SSH permission error, and a
/// refused one "unable to access": the narrower reason is looked for first.
fn reason(code: Option<&str>, said: &str) -> Reason {
    let said = said.to_lowercase();
    let any = |words: &[&str]| words.iter().any(|word| said.contains(word));
    let forbidden = said
        .split(|c: char| !c.is_ascii_alphanumeric())
        .any(|word| word == "403");
    if matches!(
        code,
        Some("not_found" | "error_not_found" | "not_installed" | "source_missing")
    ) || any(&["repository not found"])
    {
        Reason::NotFound
    } else if forbidden
        || any(&[
            "permission denied",
            "authentication failed",
            "authentication required",
        ])
    {
        Reason::Access
    } else if any(&[
        "could not resolve host",
        "unable to access",
        "failed to connect",
        "enotfound",
        "etimedout",
        "econnrefused",
        "network",
    ]) {
        Reason::Offline
    } else {
        Reason::Other
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn printed(ok: bool, stdout: &str, stderr: &str) -> Ran {
        Ran {
            ok,
            stdout: stdout.into(),
            stderr: stderr.into(),
        }
    }

    fn failed(outcome: Outcome) -> (Reason, String) {
        match outcome {
            Outcome::Failed { reason, message } => (reason, message),
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn a_plugin_already_as_asked_is_done_though_the_command_failed() {
        let line = r#"{"command":"disable","outcome":"failed","plugin":"alpha@lab","message":"Plugin \"alpha@lab\" is already disabled","failureCode":"already_in_goal_state","alreadyInGoalState":true}"#;
        assert_eq!(
            read(Cli::Claude, &printed(false, line, "")),
            Outcome::Done(Done::default())
        );
    }

    #[test]
    fn what_claude_says_of_an_install_an_update_and_a_marketplace_is_kept() {
        let install = r#"{"command":"install","outcome":"ok","plugin":"alpha@lab","pluginId":"alpha@lab","scope":"user","message":"Successfully installed plugin: alpha@lab (scope: user)\n1 userConfig option not yet set","unsetOptionCount":1}"#;
        let before = format!("Installing...\n{install}\n");
        assert_eq!(
            read(Cli::Claude, &printed(true, &before, "")),
            Outcome::Done(Done {
                unset_options: Some(1),
                ..Done::default()
            })
        );
        let update = r#"{"command":"update","outcome":"ok","plugin":"alpha@lab","message":"…","updateOutcome":"updated","oldVersion":"1.0.0","newVersion":"1.1.0"}"#;
        assert_eq!(
            read(Cli::Claude, &printed(true, update, "")),
            Outcome::Done(Done {
                updated: Some(true),
                version: Some("1.1.0".into()),
                ..Done::default()
            })
        );
        let add =
            r#"{"command":"marketplace-add","outcome":"ok","marketplace":"lab","message":"…"}"#;
        assert_eq!(
            read(Cli::Claude, &printed(true, add, "")),
            Outcome::Done(Done {
                marketplace: Some("lab".into()),
                ..Done::default()
            })
        );
    }

    #[test]
    fn a_command_to_accept_goes_to_a_terminal() {
        let line = r#"{"command":"install","outcome":"failed","message":"refused","shownCommand":{"command":"npx get-it","sha256":"ab"}}"#;
        assert_eq!(
            read(Cli::Claude, &printed(false, line, "")),
            Outcome::NeedsTerminal {
                command: "npx get-it".into()
            }
        );
        let unnamed =
            r#"{"outcome":"failed","message":"It runs a command","shownCommand":{"sha256":"ab"}}"#;
        assert_eq!(
            read(Cli::Claude, &printed(false, unnamed, "")),
            Outcome::NeedsTerminal {
                command: "It runs a command".into()
            }
        );
    }

    #[test]
    fn the_reason_is_told_from_the_code_and_the_words() {
        let of = |code: Option<&str>, said: &str| reason(code, said);
        for code in [
            "not_found",
            "error_not_found",
            "not_installed",
            "source_missing",
        ] {
            assert_eq!(of(Some(code), ""), Reason::NotFound, "{code}");
        }
        assert_eq!(of(Some("not_installed_at_scope"), "no"), Reason::Other);
        assert_eq!(
            of(
                None,
                "git@example.com: Permission denied. ERROR: Repository not found."
            ),
            Reason::NotFound
        );
        assert_eq!(
            of(
                None,
                "fatal: unable to access 'https://x': The requested URL returned error: 403"
            ),
            Reason::Access
        );
        assert_eq!(of(None, "Authentication failed for x"), Reason::Access);
        for said in [
            "Could not resolve host: example.com",
            "getaddrinfo ENOTFOUND example.com",
            "Failed to connect to example.com",
            "network is down",
        ] {
            assert_eq!(of(None, said), Reason::Offline, "{said}");
        }
        assert_eq!(of(None, "commit a1403f is broken"), Reason::Other);
    }

    #[test]
    fn a_cli_that_does_not_know_the_command_is_too_old_and_its_message_is_cut() {
        let old = printed(false, "", "error: unknown option '--json'");
        assert_eq!(failed(read(Cli::Claude, &old)).0, Reason::TooOld);
        let long = printed(false, "", &format!("Error: \u{1b}{}", "a".repeat(900)));
        let (reason, message) = failed(read(Cli::Codex, &long));
        assert_eq!(reason, Reason::Other);
        assert!(message.starts_with('a'), "{message}");
        assert_eq!(message.chars().count(), 600);
    }

    #[test]
    fn codex_says_what_it_added_and_an_upgrades_errors_are_a_failure() {
        let added = "{\n  \"marketplaceName\": \"lab\",\n  \"alreadyAdded\": false\n}";
        assert_eq!(
            read(Cli::Codex, &printed(true, added, "")),
            Outcome::Done(Done {
                marketplace: Some("lab".into()),
                ..Done::default()
            })
        );
        let half =
            r#"{"errors":[{"marketplaceName":"lab","message":"Could not resolve host: x"}]}"#;
        assert_eq!(
            failed(read(Cli::Codex, &printed(true, half, ""))).0,
            Reason::Offline
        );
        let refused = printed(false, "", "Error: marketplace `lab` is not found");
        assert_eq!(
            failed(read(Cli::Codex, &refused)).1,
            "marketplace `lab` is not found"
        );
    }
}
