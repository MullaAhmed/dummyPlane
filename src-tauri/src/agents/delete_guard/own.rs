//! The app's own folders: the engine's program and home, the chats' kits, and the settings of the hooks and MCP
//! servers. With the program and a home an agent gets itself a key to every chat, and with a kit's settings it goes
//! without hooks. So a command that names or reaches one of them is asked of the person, however the path is written,
//! and Claude's file tools are denied them (`deny_rules`). The app's logs and database, beside them, stay readable.
//!
//! What this does not stop: a script or a program that opens these files by itself, a path put together while it runs, a
//! link that leads there, and whatever else runs as the same user. It is no sandbox.

use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use super::shell::{Statement, command_at, command_name};
use super::{Cx, Exp, Guard, Resolved, Run, Shell, Verdict, show};

static FOLDERS: OnceLock<Vec<PathBuf>> = OnceLock::new();

/// The app says which folders are its own, once, at its start: a test copy has its own, and guards those.
pub fn protect(folders: Vec<PathBuf>) {
    let _ = FOLDERS.set(folders);
}

/// The folders the app named; none before it did.
pub fn folders() -> &'static [PathBuf] {
    FOLDERS.get().map_or(&[], Vec::as_slice)
}

/// A folder as a permission rule names it from anywhere: `//c/work/project`.
pub(crate) fn rule_root(folder: &Path) -> String {
    let path = folder.to_string_lossy().replace('\\', "/");
    let path = path.trim_end_matches('/');
    match path.split_once(':') {
        Some((drive, rest)) if drive.len() == 1 => {
            format!("//{}{rest}", drive.to_ascii_lowercase())
        }
        _ => format!("/{path}"),
    }
}

/// What a settings file's `permissions.deny` holds so that Claude's file tools leave `folders` alone. `Edit` covers
/// every tool that writes a file: Claude matches no `Write(path)` rule, and warns of one at its start.
pub fn deny_rules(folders: &[PathBuf]) -> Vec<String> {
    folders
        .iter()
        .flat_map(|folder| {
            let root = rule_root(folder);
            ["Read", "Edit"].map(|tool| format!("{tool}({root}/**)"))
        })
        .collect()
}

impl Guard {
    /// Takes `folders` as the app's own.
    pub(super) fn guard_own(&mut self, folders: &[PathBuf]) {
        self.own = folders
            .iter()
            .filter_map(
                |folder| match self.resolve(&folder.to_string_lossy(), None) {
                    Resolved::Path { path, glob: false } => Some(long_name(path, &on_disk_name)),
                    _ => None,
                },
            )
            .collect();
    }

    /// Asks about a statement whose words or redirections reach into the app's own folders.
    pub(super) fn own_files(&self, shell: Shell, statement: &Statement, cx: &Cx, run: &mut Run) {
        if self.own.is_empty() {
            return;
        }
        let recurses = recurses(shell, &statement.words);
        let words = statement.words.iter().chain(&statement.files);
        // A walk given no folder walks the one it is in.
        let here = recurses.then_some(".");
        for word in words.map(String::as_str).chain(here) {
            for named in paths_in(word) {
                if !self.charge(named.len()) {
                    run.over = true;
                    return;
                }
                let Some(place) = self.place(named, cx) else {
                    continue;
                };
                let reached = self.own.iter().find(|folder| {
                    self.within(&place, folder) || (recurses && self.holds(&place, folder))
                });
                if let Some(folder) = reached {
                    run.found.add(self.own_verdict(folder));
                    return;
                }
            }
        }
    }

    /// Asks about a command whose text names one of the folders: what it hands another program as code is not
    /// read word by word (`python -c`, a heredoc).
    pub(super) fn own_named(&self, command: &str, run: &mut Run) {
        if self.own.is_empty() || !self.charge(command.len()) {
            return;
        }
        let text = self.written_out(command);
        for folder in &self.own {
            let name = self.key(folder);
            // Git Bash writes `C:/x` as `/c/x`.
            let bash = name
                .split_once(":/")
                .filter(|(drive, _)| self.windows && drive.len() == 1)
                .map(|(drive, rest)| format!("/{drive}/{rest}"));
            let named = [Some(name), bash].into_iter().flatten().any(|form| {
                text.match_indices(&form).any(|(at, _)| {
                    let after = text[at + form.len()..].chars().next();
                    // `engine.bak` and `engine-programs` are not `engine`.
                    after.is_none_or(|c| !(c.is_alphanumeric() || matches!(c, '-' | '_' | '.')))
                })
            });
            if named {
                run.found.add(self.own_verdict(folder));
                return;
            }
        }
    }

    /// `command` as a path in it would read: `/` for every separator, quotes gone, Windows' folders written out.
    fn written_out(&self, command: &str) -> String {
        let mut text: String = command
            .chars()
            .filter(|c| !matches!(c, '"' | '\'' | '`' | '^'))
            .map(|c| if c == '\\' { '/' } else { c })
            .collect();
        text = self.key(&text);
        while text.contains("//") {
            text = text.replace("//", "/");
        }
        let home = self.home.as_deref();
        let folders = [
            (
                "LOCALAPPDATA",
                self.env.get("LOCALAPPDATA").map(String::as_str),
            ),
            ("APPDATA", self.env.get("APPDATA").map(String::as_str)),
            ("USERPROFILE", home),
            ("HOME", home),
        ];
        for (name, folder) in folders {
            let Some(folder) = folder else { continue };
            let (name, folder) = (self.key(name), self.key(folder));
            for written in [
                format!("%{name}%"),
                format!("$env:{name}"),
                format!("${{env:{name}}}"),
                format!("${{{name}}}"),
                format!("${name}"),
            ] {
                text = text.replace(&written, &folder);
            }
        }
        if let Some(home) = home {
            text = text.replace("~/", &format!("{}/", self.key(home)));
        }
        text
    }

    /// The absolute path `word` names, its wildcards left in; none when it cannot be told.
    fn place(&self, word: &str, cx: &Cx) -> Option<String> {
        let cwd = cx.cwd.as_deref();
        let text = match self.expand(&self.plain(word), cwd, &cx.vars) {
            Exp::Known(text) => text,
            // What is known of its beginning.
            Exp::Partial { known, .. } => known,
        };
        if text.is_empty() {
            return None;
        }
        let parts: Vec<&str> = text.split('/').collect();
        let wild = parts
            .iter()
            .position(|part| part.contains(['*', '?', '[', '{']));
        let (head, tail) = parts.split_at(wild.unwrap_or(parts.len()));
        let mut head = head.join("/");
        // The root, and a drive's: `/*`, `C:/*`.
        if head.ends_with(':') || (head.is_empty() && text.starts_with('/')) {
            head.push('/');
        }
        let base = if head.is_empty() {
            cwd?.to_string()
        } else {
            match self.resolve_known(&head, cwd) {
                Resolved::Path { path, .. } => path,
                _ => return None,
            }
        };
        let mut place: Vec<&str> = base.split('/').collect();
        for part in tail {
            match *part {
                "" | "." => {}
                ".." => {
                    place.pop();
                }
                part => place.push(part),
            }
        }
        Some(long_name(place.join("/"), &on_disk_name))
    }

    /// Whether `path` is `folder` or under it; a wildcard in it matches what the shell could fill in.
    fn within(&self, path: &str, folder: &str) -> bool {
        let (path, folder) = (self.key(path), self.key(folder));
        let mut parts = path.split('/');
        folder
            .split('/')
            .all(|name| parts.next().is_some_and(|part| fits(part, name)))
    }

    /// Whether `path` is the folder `folder` stands in.
    fn holds(&self, path: &str, folder: &str) -> bool {
        folder.rsplit_once('/').is_some_and(|(parent, _)| {
            path.split('/').count() == parent.split('/').count() && self.within(path, parent)
        })
    }

    fn own_verdict(&self, folder: &str) -> Verdict {
        let folder = show(folder, false);
        let reason = if self.unattended {
            format!(
                "In dummyPlane, this command was stopped: it reaches dummyPlane's own files ({folder}), and nobody can approve it in this session. Do not retry it: no task of an agent needs them."
            )
        } else {
            format!(
                "dummyPlane asks before a command that reaches its own files ({folder}): the engine's program, or what chats and agents run under. With them an agent can answer its own questions. Approve it only if you asked for exactly this."
            )
        };
        Verdict {
            deny: self.unattended,
            reason,
        }
    }
}

/// The paths a word may carry: itself, what follows `=` (`--base-dir=x`) or a flag's `:`, each of a list.
fn paths_in(word: &str) -> impl Iterator<Item = &str> {
    let value = word.split_once('=').map(|(_, value)| value);
    let attached = word
        .starts_with('-')
        .then(|| word.split_once(':').map(|(_, value)| value))
        .flatten();
    [Some(word), value, attached]
        .into_iter()
        .flatten()
        .flat_map(|path| path.split(','))
        .map(|path| {
            let path = path.strip_prefix('@').unwrap_or(path);
            match path.strip_prefix("file://") {
                // `file:///C:/x`
                Some(rest) if rest.get(2..3) == Some(":") => &rest[1..],
                Some(rest) => rest,
                None => path,
            }
        })
        .filter(|path| !path.is_empty())
}

/// Whether the command of a statement goes down into the folders it is given.
fn recurses(shell: Shell, words: &[String]) -> bool {
    let Some(at) = command_at(shell, words) else {
        return false;
    };
    let flags: Vec<String> = words[at + 1..]
        .iter()
        .filter(|word| word.starts_with(['-', '/']))
        .map(|word| word.to_ascii_lowercase())
        .collect();
    // `-r`, `-R`, `-ra`, `--recursive`, `-Recurse`, `/s`.
    let told = || {
        flags.iter().any(|flag| {
            flag == "--recursive"
                || flag == "--archive"
                || flag == "/s"
                || flag == "/e"
                || (flag.starts_with('-')
                    && !flag.starts_with("--")
                    && (flag.contains('r') || flag == "-a"))
        })
    };
    match command_name(&words[at]).as_str() {
        "rg" | "find" | "tar" | "zip" | "7z" | "7za" | "robocopy" | "xcopy"
        | "compress-archive" => true,
        "grep" | "cp" | "scp" | "rsync" | "ls" | "dir" | "gci" | "get-childitem" | "copy-item"
        | "cpi" | "copy" | "findstr" | "select-string" => told(),
        _ => false,
    }
}

/// Whether `pattern`, a part of a path, could be filled in to `name`.
fn fits(pattern: &str, name: &str) -> bool {
    // `[…]` and `{…}` are taken to match anything.
    if pattern.contains(['[', '{']) {
        return true;
    }
    let (pattern, name): (Vec<char>, Vec<char>) =
        (pattern.chars().collect(), name.chars().collect());
    let (mut p, mut n) = (0, 0);
    // Where to go on from when what follows a `*` does not fit.
    let mut back: Option<(usize, usize)> = None;
    while n < name.len() {
        match pattern.get(p) {
            Some('*') => {
                back = Some((p, n));
                p += 1;
            }
            Some(&c) if c == '?' || c == name[n] => {
                p += 1;
                n += 1;
            }
            _ => match back {
                Some((star, taken)) => {
                    back = Some((star, taken + 1));
                    p = star + 1;
                    n = taken + 1;
                }
                None => return false,
            },
        }
    }
    pattern[p..].iter().all(|c| *c == '*')
}

/// The full name of a folder that is there, as Windows spells it.
fn on_disk_name(path: &str) -> Option<String> {
    let real = std::fs::canonicalize(path).ok()?;
    let real = real.to_string_lossy().replace('\\', "/");
    Some(real.strip_prefix("//?/").unwrap_or(&real).to_string())
}

/// `path` with its short names (`AHMED~1`) spelled out, as far as it is there.
fn long_name(path: String, real: &dyn Fn(&str) -> Option<String>) -> String {
    let short = |part: &str| {
        part.split_once('~')
            .is_some_and(|(_, after)| after.starts_with(|c: char| c.is_ascii_digit()))
    };
    if !path.split('/').any(short) {
        return path;
    }
    let parts: Vec<&str> = path.split('/').collect();
    for cut in (2..=parts.len()).rev() {
        if let Some(mut long) = real(&parts[..cut].join("/")) {
            for part in &parts[cut..] {
                long.push('/');
                long.push_str(part);
            }
            return long;
        }
    }
    path
}

#[cfg(test)]
mod tests {
    use super::super::Cx;
    use super::*;

    const HOME: &str = "C:/Users/ahmed";
    const ROAMING: &str = "C:/Users/ahmed/AppData/Roaming";
    const LOCAL: &str = "C:/Users/ahmed/AppData/Local";

    fn guard() -> Guard {
        let scope = "D:/Projects/example-project";
        let temps = ["C:/Users/ahmed/AppData/Local/Temp"];
        let mut guard = Guard::new(Some(scope), Some(scope), Some(HOME), &temps, true);
        guard.env.insert("APPDATA".into(), ROAMING.into());
        guard.env.insert("LOCALAPPDATA".into(), LOCAL.into());
        guard.guard_own(&[
            PathBuf::from(format!("{LOCAL}/dp.test/engine-programs")),
            PathBuf::from(format!("{ROAMING}/dp.test/engine")),
            PathBuf::from(format!("{ROAMING}/dp.test/hooks")),
            PathBuf::from(format!("{ROAMING}/dp.test/mcp")),
            PathBuf::from(format!("{LOCAL}/dp.test/browser")),
        ]);
        guard
    }

    fn judged(shell: Shell, command: &str) -> Option<Verdict> {
        guard().check(shell, command, &|_| Some(true))
    }

    #[test]
    fn a_command_that_reaches_the_app_s_own_files_is_asked_about() {
        for command in [
            "\"$LOCALAPPDATA/dp.test/engine-programs/0.1.16-ab/t3.exe\" auth session issue --token-only",
            "cd \"$LOCALAPPDATA/dp.test/engine-programs/0.1.16-ab\" && ./t3.exe thread start",
            "t3 thread start --base-dir=\"$APPDATA/dp.test/engine/home\"",
            "cat ~/AppData/Roaming/dp.test/engine/home/userdata/secrets/key",
            "cat /c/Users/ahmed/AppData/Roaming/dp.test/engine/home/x",
            "cat 'C:\\Users\\ahmed\\AppData\\Roaming\\dp.test\\engine\\home\\x'",
            "cat C:/Users/ahmed/AppData/Roaming/dp.te\"\"st/eng''ine/x",
            "cat C:/USERS/AHMED/appdata/roaming/DP.TEST/Engine/x",
            "cd \"$APPDATA\"; cat dp.test/engine/home/x",
            "cd $APPDATA/dp.test/engine; cat home/userdata/secrets/k",
            "D=$APPDATA/dp.test; cat $D/engine/home/x",
            "cat $APPDATA/dp.test/logs/../engine/home/x",
            "cat C:/Users/*/AppData/Roaming/dp.*/engine/home/x",
            "cat $APPDATA/dp.test/*/kits/x/settings.json",
            "echo {} > $APPDATA/dp.test/hooks/n1.json",
            "cat < $APPDATA/dp.test/mcp/n1.json",
            "cp x $APPDATA/dp.test/engine/kits/k/settings.json",
            "grep -r token \"$APPDATA/dp.test\"",
            "cd $APPDATA/dp.test && rg token",
            "cmd //c 'type %APPDATA%\\dp.test\\engine\\home\\x'",
            "python -c \"open(r'C:\\Users\\ahmed\\AppData\\Roaming\\dp.test\\engine\\home\\x')\"",
            "python - <<EOF\nopen('%APPDATA%/dp.test/engine/home/x')\nEOF",
            "node -e \"require('fs').readFileSync('$APPDATA/dp.test/hooks/curl.cfg')\"",
            // The built-in browser's profiles: the person's sign-ins, and the agents' own.
            "sqlite3 \"$LOCALAPPDATA/dp.test/browser/p-0a1b2c/EBWebView/Default/Network/Cookies\" .dump",
            "cp -r $LOCALAPPDATA/dp.test/browser/p-0a1b2c-agents/EBWebView/Default /d/x",
        ] {
            let verdict = judged(Shell::Bash, command).unwrap_or_else(|| panic!("{command}"));
            assert!(
                !verdict.deny && verdict.reason.contains("own files"),
                "{command}"
            );
        }
        for command in [
            "& \"$env:LOCALAPPDATA\\dp.test\\engine-programs\\0.1.16-ab\\t3.exe\" auth session issue",
            "Get-Content $env:APPDATA\\dp.test\\engine\\kits\\k\\settings.json",
            "Get-Content -Path:$env:APPDATA\\dp.test\\engine\\home\\x",
            "Get-Content (Join-Path $env:APPDATA 'dp.test\\engine\\home\\x')",
            "Set-Location $env:APPDATA\\dp.test; Get-ChildItem -Recurse",
            "$r = Get-Content ${env:APPDATA}\\dp.test\\engine\\home\\x",
        ] {
            assert!(judged(Shell::PowerShell, command).is_some(), "{command}");
        }
    }

    #[test]
    fn what_stands_beside_them_stays_readable() {
        for command in [
            "cat \"$APPDATA/dp.test/logs/dummyplane.log\"",
            "grep -r error $APPDATA/dp.test/logs",
            "sqlite3 $APPDATA/dp.test/dummyplane.db .tables",
            "ls $APPDATA/dp.test",
            // Another copy's folders are its own guard's.
            "cat $APPDATA/dp.other/engine/home/x",
            "cat $APPDATA/dp.test/engine.bak",
            "cat engine/home/x && grep -r engine src",
            "rg engine-programs",
            "ls /*",
        ] {
            assert_eq!(judged(Shell::Bash, command), None, "{command}");
        }
    }

    #[test]
    fn nobody_to_ask_refuses() {
        let mut night = guard();
        night.unattended = true;
        let command = "cat $APPDATA/dp.test/engine/home/x";
        let verdict = night.check(Shell::Bash, command, &|_| Some(true));
        assert!(verdict.is_some_and(|verdict| verdict.deny));
    }

    #[test]
    fn the_file_tools_are_denied_them() {
        let folder = PathBuf::from("C:\\Users\\a\\AppData\\Roaming\\x\\engine");
        assert_eq!(
            deny_rules(&[folder]),
            [
                "Read(//c/Users/a/AppData/Roaming/x/engine/**)",
                "Edit(//c/Users/a/AppData/Roaming/x/engine/**)",
            ]
        );
    }

    #[test]
    fn a_short_name_is_spelled_out_as_far_as_it_is_there() {
        let real = |path: &str| (path == "C:/Users/AHMED~1").then(|| HOME.to_string());
        let long = long_name("C:/Users/AHMED~1/new/file".to_string(), &real);
        assert_eq!(long, format!("{HOME}/new/file"));
        assert_eq!(long_name("D:/a~b".to_string(), &|_| None), "D:/a~b");
        // Cx is the guard's: a place is read from the folder a script is in.
        let cx = Cx::root(Some(ROAMING.to_string()));
        let place = guard().place("dp.test/engine", &cx);
        assert_eq!(place, Some(format!("{ROAMING}/dp.test/engine")));
    }
}
