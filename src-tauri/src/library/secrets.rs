//! What must not leave this PC in a shared file: keys, tokens, passwords. Known shapes only, so a text is never refused
//! for being long; what is refused is named by where it stands, never repeated.

/// Whether a text holds a secret of a known shape.
pub fn in_text(text: &str) -> bool {
    has_private_key(text)
        || has_login_address(text)
        || text.split(|c: char| !is_word(c)).any(is_token)
}

/// What a token is written with.
fn is_word(c: char) -> bool {
    c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.')
}

/// How the keys of well-known services start, and the shortest tail one has.
const STARTS: [(&str, usize); 22] = [
    ("sk-", 20),
    ("sk_live_", 16),
    ("sk_test_", 16),
    ("rk_live_", 16),
    ("whsec_", 16),
    ("ghp_", 20),
    ("gho_", 20),
    ("ghu_", 20),
    ("ghs_", 20),
    ("ghr_", 20),
    ("github_pat_", 20),
    ("glpat-", 16),
    ("xoxb-", 16),
    ("xoxp-", 16),
    ("xoxa-", 16),
    ("xapp-", 16),
    ("AIza", 30),
    ("npm_", 30),
    ("pypi-", 30),
    ("hf_", 30),
    ("lin_api_", 20),
    ("SG.", 30),
];

fn is_token(word: &str) -> bool {
    let word = word.trim_matches(|c| c == '.' || c == '-');
    let known = STARTS.iter().any(|(start, least)| {
        word.strip_prefix(start).is_some_and(|tail| {
            // A long name in words (`sk-notes-of-the-week`) has no digit among its letters.
            tail.len() >= *least && tail.contains(|c: char| c.is_ascii_digit())
        })
    });
    let amazon = ["AKIA", "ASIA"].iter().any(|start| {
        word.strip_prefix(start).is_some_and(|tail| {
            tail.len() == 16
                && tail
                    .chars()
                    .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit())
        })
    });
    // Three parts, the first two starting as JSON does once encoded.
    let parts: Vec<&str> = word.split('.').collect();
    let web_token = parts.len() == 3
        && parts[0].starts_with("eyJ")
        && parts[1].starts_with("eyJ")
        && parts.iter().all(|part| part.len() >= 10);
    known || amazon || web_token
}

fn has_private_key(text: &str) -> bool {
    text.split("-----BEGIN ").skip(1).any(|rest| {
        rest.split("-----")
            .next()
            .is_some_and(|name| name.ends_with("PRIVATE KEY"))
    })
}

/// An address with a name and a password in it: `scheme://name:password@host`.
fn has_login_address(text: &str) -> bool {
    text.split("://").skip(1).any(|rest| {
        let host = rest
            .split(|c: char| c.is_whitespace() || matches!(c, '/' | '?' | '#' | '"' | '\''))
            .next()
            .unwrap_or_default();
        host.rsplit_once('@')
            .and_then(|(login, _)| login.split_once(':'))
            .is_some_and(|(_, password)| !password.is_empty() && !is_reference(password))
    })
}

/// The arguments of a command that look like a secret, by their place from 1. Stricter than `in_text`: an option named
/// like a secret counts with any value of its own, and so does a long random word.
pub fn in_args(args: &[String]) -> Vec<usize> {
    let mut found = Vec::new();
    let mut awaited = false;
    for (at, arg) in args.iter().enumerate() {
        let value_of_secret = awaited && !arg.starts_with('-') && is_value(arg);
        awaited = false;
        let (name, value) = match arg.split_once(['=', ':']) {
            Some((name, value)) => (name, Some(value.trim())),
            None => (arg.as_str(), None),
        };
        let named = names_a_secret(name);
        match value {
            None if named && arg.starts_with('-') => awaited = true,
            _ => {}
        }
        if value_of_secret
            || (named && value.is_some_and(is_value))
            || in_text(arg)
            || arg.split(['=', ' ', ':']).any(is_random)
        {
            found.push(at + 1);
        }
    }
    found
}

/// A value of its own: neither empty nor the name of a variable.
fn is_value(value: &str) -> bool {
    !value.is_empty() && !is_reference(value)
}

/// `${NAME}` or `$NAME`, alone or after a word (`Bearer ${TOKEN}`).
fn is_reference(value: &str) -> bool {
    value
        .rsplit(' ')
        .next()
        .and_then(|last| last.strip_prefix('$'))
        .map(|rest| rest.trim_start_matches('{').trim_end_matches('}'))
        .is_some_and(is_variable)
}

fn is_variable(name: &str) -> bool {
    !name.is_empty()
        && !name.starts_with(|c: char| c.is_ascii_digit())
        && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
}

/// An option or a variable whose name says its value is a secret, by the last words of it: `--api-key` and
/// `DB_PASSWORD`, not `--max-tokens` nor `--key-file`.
fn names_a_secret(name: &str) -> bool {
    let words: Vec<String> = name
        .trim_start_matches('-')
        .split(|c: char| !c.is_ascii_alphanumeric())
        .map(str::to_ascii_lowercase)
        .collect();
    words.last().is_some_and(|last| {
        [
            "token",
            "password",
            "passwd",
            "pwd",
            "secret",
            "apikey",
            "key",
            "credential",
            "credentials",
            "authorization",
            "bearer",
            "pat",
        ]
        .contains(&last.as_str())
            || ["apikey", "token", "password", "secret"]
                .iter()
                .any(|end| last.len() > end.len() && last.ends_with(end))
    })
}

/// A long word of letters and digits with nothing a person would write in it.
fn is_random(word: &str) -> bool {
    word.len() >= 32
        && word.chars().all(|c| c.is_ascii_alphanumeric())
        && word.chars().filter(char::is_ascii_digit).count() >= 4
        && word.chars().any(|c| c.is_ascii_alphabetic())
}

/// Whether an environment value may travel: empty, under `{tmp}`, or the name of another variable (`${NAME}`).
pub fn env_value_travels(value: &str) -> bool {
    let reference = value
        .strip_prefix("${")
        .and_then(|rest| rest.strip_suffix('}'))
        .is_some_and(is_variable);
    let scratch = value
        .strip_prefix("{tmp}")
        .is_some_and(|rest| rest.is_empty() || rest.starts_with(['/', '\\']));
    value.is_empty() || reference || (scratch && !in_text(value))
}

/// Whether a text names a place of one PC (`C:\Users\…`, `/home/…`).
pub fn names_a_local_path(text: &str) -> bool {
    let drive = text.as_bytes().windows(3).enumerate().any(|(at, w)| {
        let starts = at == 0 || !text.as_bytes()[at - 1].is_ascii_alphanumeric();
        starts && w[0].is_ascii_alphabetic() && w[1] == b':' && matches!(w[2], b'\\' | b'/')
    });
    drive
        || ["/home/", "/Users/"].iter().any(|home| {
            text.match_indices(home)
                .any(|(at, _)| !text[..at].ends_with(|c: char| c.is_alphanumeric() || c == '.'))
        })
}
