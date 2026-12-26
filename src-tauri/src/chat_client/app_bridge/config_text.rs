//! The text of a git config, read as git reads it (its `config.c`), for the repositories git may not look at before they
//! are judged. A text git would refuse, or one it might take another way, is refused here.

/// One entry, in the file's order.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Entry {
    /// In lower case, without its subsection (`remote` of `[remote "origin"]`).
    pub section: String,
    pub key: String,
    /// None for a key written without `=`, which is true.
    pub value: Option<String>,
}

/// Every entry of `text`; none at all when any part of it is not as git writes it.
pub fn entries(text: &str) -> Option<Vec<Entry>> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let text = text.replace("\r\n", "\n");
    // Git ends a C string there: what follows would be read by one and not by the other.
    if text.contains('\0') {
        return None;
    }
    let mut left = text.chars().peekable();
    let mut section: Option<String> = None;
    let mut found = Vec::new();
    while let Some(c) = left.next() {
        match c {
            _ if is_space(c) => {}
            '#' | ';' => {
                left.by_ref().find(|c| *c == '\n');
            }
            '[' => section = Some(header(&mut left)?),
            _ if c.is_ascii_alphabetic() => {
                let mut key = c.to_ascii_lowercase().to_string();
                while let Some(c) = left.next_if(|c| is_name(*c)) {
                    key.push(c.to_ascii_lowercase());
                }
                while left.next_if(|c| matches!(c, ' ' | '\t')).is_some() {}
                let value = match left.next() {
                    None | Some('\n') => None,
                    Some('=') => Some(value(&mut left)?),
                    Some(_) => return None,
                };
                found.push(Entry {
                    section: section.clone()?,
                    key,
                    value,
                });
            }
            _ => return None,
        }
    }
    Some(found)
}

type Left<'a> = std::iter::Peekable<std::str::Chars<'a>>;

fn is_space(c: char) -> bool {
    matches!(c, ' ' | '\t' | '\n' | '\r')
}

fn is_name(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '-'
}

/// After its `[`: `core]`, `remote "origin"]`, or the old `remote.origin]`.
fn header(left: &mut Left) -> Option<String> {
    let mut name = String::new();
    loop {
        match left.next()? {
            ']' => break,
            c if is_name(c) || c == '.' => name.push(c.to_ascii_lowercase()),
            ' ' | '\t' => {
                while left.next_if(|c| matches!(c, ' ' | '\t')).is_some() {}
                if left.next()? != '"' {
                    return None;
                }
                loop {
                    match left.next()? {
                        '"' => break,
                        '\n' => return None,
                        '\\' if left.next()? == '\n' => return None,
                        _ => {}
                    }
                }
                if left.next()? != ']' {
                    return None;
                }
                break;
            }
            _ => return None,
        }
    }
    let section = name.split('.').next().unwrap_or_default();
    (!section.is_empty()).then(|| section.to_string())
}

/// After its `=`, to the end of its line, or of the last one it goes on to.
fn value(left: &mut Left) -> Option<String> {
    let mut text = String::new();
    let mut quoted = false;
    // Spaces count only between two words, or in quotes.
    let mut spaces = String::new();
    loop {
        match left.next() {
            None | Some('\n') if quoted => return None,
            None | Some('\n') => return Some(text),
            Some(c) if !quoted && is_space(c) => {
                if !text.is_empty() {
                    spaces.push(c);
                }
            }
            Some('#' | ';') if !quoted => {
                left.find(|c| *c == '\n');
                return Some(text);
            }
            Some(c) => {
                text.push_str(&std::mem::take(&mut spaces));
                match c {
                    '"' => quoted = !quoted,
                    '\\' => match left.next()? {
                        '\n' => {}
                        't' => text.push('\t'),
                        'n' => text.push('\n'),
                        'b' => text.push('\u{8}'),
                        c @ ('\\' | '"') => text.push(c),
                        _ => return None,
                    },
                    c => text.push(c),
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use std::process::Command;

    use super::*;

    /// What git itself lists of `text`, as `section.key` and value; none when it refuses it.
    fn by_git(dir: &std::path::Path, text: &str) -> Option<Vec<(String, Option<String>)>> {
        let file = dir.join("config");
        std::fs::write(&file, text).unwrap();
        let said = Command::new("git")
            .args(["config", "--no-includes", "-z", "--list", "--file"])
            .arg(&file)
            .output()
            .unwrap();
        said.status.success().then(|| {
            String::from_utf8_lossy(&said.stdout)
                .split_terminator('\0')
                .map(|entry| match entry.split_once('\n') {
                    Some((key, value)) => (short(key), Some(value.to_string())),
                    None => (short(entry), None),
                })
                .collect()
        })
    }

    /// `remote.a.b.url` without its subsection.
    fn short(key: &str) -> String {
        let section = key.split('.').next().unwrap();
        format!("{section}.{}", key.rsplit('.').next().unwrap())
    }

    fn by_hand(text: &str) -> Option<Vec<(String, Option<String>)>> {
        let all = entries(text)?;
        let named = |e: Entry| (format!("{}.{}", e.section, e.key), e.value);
        Some(all.into_iter().map(named).collect())
    }

    #[test]
    fn a_config_is_read_as_git_reads_it() {
        if Command::new("git").arg("--version").output().is_err() {
            return; // git is not installed on this machine
        }
        let dir = tempfile::tempdir().unwrap();
        for text in [
            "",
            "[core]\n\tworktree = C:/x\n",
            "[Core] WorkTree=\"C:/x y\" ; note\n",
            "[core]\n# note \\\n\tworktree = C:/x\n",
            "[core]\n; note \\\n\tworktree = C:/x\n",
            "[core]\n\tx = 1 # \\\n\tworktree = C:/x\n",
            "[core]\n# a = b \\\n\texcludesFile = //h/x\n",
            "[user][core] worktree = C:/x\n",
            "\u{feff}[core] worktree = C:/x\n",
            "[core]\nwork\\\ntree = C:/x\n",
            "[core]\nworktree = C:/\\\nx\n",
            "[core]\nworktree = \"\\\\\\\\h\\\\x\"\n",
            "[core]\nbare\nworktree =\n",
            "[core]\nworktree = \"C:/x\n",
            "[core]\nworktree = C:\\x\n",
            "[core]\n\u{b}worktree = C:/x\n",
            "[remote \"a]b\\\"c\"]\nurl = x\n",
            "[remote.a]\nurl = x\n",
            "[remote\t\"a\"] url = a  b  \n",
            "[remote \"a\" ]\nurl = x\n",
            "worktree = C:/x\n",
            "[core]\r\n\tworktree = C:/x\r\n\ta = b\\\r\nc\r\n",
            "[core]\nworktree = C:/x",
            "[core",
            "[]\na = b\n",
        ] {
            let (git, hand) = (by_git(dir.path(), text), by_hand(text));
            // One git reads and this does not is refused, which is safe; never the other way round.
            if hand.is_some() || git.is_none() {
                assert_eq!(hand, git, "{text:?}");
            } else {
                assert_eq!(text, "worktree = C:/x\n", "refused");
            }
        }
        assert_eq!(entries("[core]\na = b\0\n[core]\nworktree = x\n"), None);
    }

    /// Texts made of the pieces a config is made of: what is read is always what git reads.
    #[test]
    fn no_config_is_read_another_way_than_git_s() {
        if Command::new("git").arg("--version").output().is_err() {
            return;
        }
        let dir = tempfile::tempdir().unwrap();
        const BITS: [&str; 24] = [
            "[core]",
            "[",
            "]",
            "\"",
            "\\",
            "\n",
            "\r\n",
            "\r",
            " ",
            "\t",
            "#",
            ";",
            "=",
            "worktree",
            "a",
            "//h/x",
            "\\\n",
            "\\\"",
            "\\\\",
            "[include]",
            "[remote \"o\"]",
            ".",
            "\n\tkey = ",
            "-",
        ];
        let mut seed = 0x2545_f491_4f6c_dd1d_u64;
        let mut next = |most: usize| {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            (seed >> 11) as usize % most
        };
        let mut read = 0;
        for _ in 0..400 {
            let mut text = String::from("[core]\n\tkey = ");
            for _ in 0..next(9) {
                text.push_str(BITS[next(BITS.len())]);
            }
            if let Some(hand) = by_hand(&text) {
                read += 1;
                assert_eq!(Some(hand), by_git(dir.path(), &text), "{text:?}");
            }
        }
        assert!(read > 100, "{read}");
    }
}
