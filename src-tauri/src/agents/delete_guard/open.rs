//! Whether a command opens a program to type into: a shell, an interpreter, a REPL, a database's prompt, `ssh` to a
//! host. What a Codex terminal types there later (`write_stdin`) reaches no hook, so `codex` refuses it.
//!
//! Only what really stays open and waits is one. A program that says its version or its help, that was given its command,
//! its code or its script in any spelling, or whose input is a file, a heredoc or a pipe, ends by itself. A shell fed by
//! a pipe or a heredoc is the guard's own question (`reads_commands`).

use super::forms::{cmd_call, powershell_call, powershell_scripts};
use super::shell::{CLOSE, ENTER, LEAVE, OPEN, Statement, command_at, command_name, statements};
use super::{Shell, reads_commands};

/// How deep `cmd /c`, `powershell -Command`, `bash -c` and `wsl` are read inside one another.
const DEPTH: u8 = 3;

/// What a program does with what it was given.
#[derive(Debug, PartialEq, Eq)]
enum Does {
    /// It ends by itself.
    Ends,
    /// It reads its input: typed, unless something feeds it.
    Reads,
    /// It waits for keys, whatever feeds it.
    Waits,
    /// It runs a script in a shell.
    Runs(Shell, String),
    /// It runs the command its arguments hold from there on.
    Command(usize),
}

/// The program `command` opens to type into, if it opens one.
pub(super) fn opens_to_type(shell: Shell, command: &str) -> Option<String> {
    opens_in(shell, command, 0, false)
}

/// `fed`: what holds the command has an input of its own, which its commands read.
fn opens_in(shell: Shell, command: &str, depth: u8, fed: bool) -> Option<String> {
    let statements = statements(shell, command);
    // PowerShell runs nothing of a text that holds a `<` ("reserved for future use"): it is Bash's or cmd's.
    if shell == Shell::PowerShell && statements.iter().any(|statement| statement.file_in) {
        return None;
    }
    let mut before: Option<&Statement> = None;
    for statement in &statements {
        let first = statement.words.first().map(String::as_str);
        if first.is_none_or(|word| [ENTER, LEAVE, OPEN, CLOSE].contains(&word)) {
            continue;
        }
        let piped = statement.piped && !before.is_some_and(|before| passes_keys(shell, before));
        let given = piped || statement.text_in || statement.file_in;
        if let Some(program) = opens_words(shell, &statement.words, depth, given || fed) {
            // A shell that reads its commands from its input: from a file it is a script like any other, and from a
            // pipe or a heredoc the guard asks.
            let read = statement.file_in
                || (piped || statement.text_in)
                    && reads_commands(shell, &statement.words).is_some();
            if !read {
                return Some(program);
            }
        }
        before = Some(statement);
    }
    None
}

/// Whether a statement hands on what is typed: `cat | python`.
fn passes_keys(shell: Shell, statement: &Statement) -> bool {
    if statement.piped || statement.text_in || statement.file_in {
        return false;
    }
    let Some(at) = command_at(shell, &statement.words) else {
        return false;
    };
    let files = statement.words[at + 1..]
        .iter()
        .filter(|arg| !arg.starts_with('-') && !matches!(arg.as_str(), "/dev/tty" | "/dev/stdin"))
        .count();
    match command_name(&statement.words[at]).as_str() {
        "cat" => files == 0,
        "tee" | "read-host" => true,
        "type" => statement.words[at + 1..]
            .iter()
            .any(|arg| arg.eq_ignore_ascii_case("con")),
        _ => false,
    }
}

fn opens_words(shell: Shell, words: &[String], depth: u8, fed: bool) -> Option<String> {
    let mut at = command_at(shell, words)?;
    // PowerShell's call operators: `& python`, `. ./x.ps1`.
    while shell == Shell::PowerShell && matches!(words.get(at).map(String::as_str), Some("&" | "."))
    {
        at += 1;
    }
    let name = command_name(words.get(at)?);
    let args = &words[at + 1..];
    match does(&name, args) {
        Does::Ends => None,
        Does::Reads => (!fed || is_shell(&name)).then_some(name),
        Does::Waits => Some(name),
        Does::Runs(inner, script) if depth < DEPTH => opens_in(inner, &script, depth + 1, fed),
        Does::Command(from) if depth < DEPTH => {
            opens_words(Shell::Bash, args.get(from..)?, depth + 1, fed)
        }
        Does::Runs(..) | Does::Command(_) => None,
    }
}

/// The programs that run what they read as commands: being fed does not make them safe (`opens_in`).
fn is_shell(name: &str) -> bool {
    matches!(
        name,
        "powershell" | "pwsh" | "cmd" | "bash" | "sh" | "zsh" | "dash" | "ksh" | "fish" | "wsl"
    )
}

/// Whether one of `args` is one of `flags`, as it is written.
fn has(args: &[String], flags: &[&str]) -> bool {
    args.iter().any(|arg| flags.contains(&arg.as_str()))
}

/// Whether a program is only asked its version or its help.
fn asked(args: &[String]) -> bool {
    has(args, &["--version", "--help"])
}

fn ends_if(ends: bool) -> Does {
    if ends { Does::Ends } else { Does::Reads }
}

fn does(name: &str, args: &[String]) -> Does {
    let python = name
        .strip_prefix("python")
        .or_else(|| name.strip_prefix("pypy"))
        .is_some_and(|rest| rest == "w" || rest.chars().all(|c| c.is_ascii_digit() || c == '.'));
    match name {
        _ if python => python_does(args, false),
        "py" => python_does(args, true),
        "node" | "nodejs" => node_does(args),
        "powershell" | "pwsh" => powershell_does(args),
        "cmd" => cmd_does(args),
        "bash" | "sh" | "zsh" | "dash" | "ksh" | "fish" => shell_does(args),
        "wsl" => wsl_does(args),
        "ssh" => ssh_does(args),
        "sftp" => ends_if(args.iter().any(|arg| arg.starts_with("-b"))),
        "psql" => psql_does(args),
        "mysql" | "mariadb" => mysql_does(args),
        "sqlite3" => sqlite_does(args),
        "ruby" => scripting_does(args, "rIWECFKx"),
        "perl" => scripting_does(args, "IMmxFC"),
        "irb" | "pry" | "jshell" => ends_if(
            asked(args)
                || has(args, &["-v", "-h", "-e"])
                || args.iter().any(|arg| !arg.starts_with('-')),
        ),
        "ipython" => ends_if(
            !has(args, &["-i"])
                && (asked(args)
                    || has(args, &["-c", "-m", "-h", "-V"])
                    || args.iter().any(|arg| !arg.starts_with('-'))),
        ),
        "ghci" => ends_if(asked(args) || has(args, &["-e", "-V", "-?"])),
        "lua" => ends_if(!args.is_empty() && !has(args, &["-i", "-"])),
        "deno" => ends_if(!args.is_empty() && args[0] != "repl"),
        "bun" => ends_if(args.first().is_none_or(|arg| arg != "repl")),
        "vi" | "vim" | "nvim" | "emacs" => editor_does(args),
        "telnet" | "ftp" => {
            if args.iter().any(|arg| arg.starts_with("-s:") || arg == "/?") {
                Does::Ends
            } else {
                Does::Waits
            }
        }
        _ => Does::Ends,
    }
}

/// Python, and `py`, the launcher that picks one (`-3.12`, `-V:3.12`; `-0` lists them).
fn python_does(args: &[String], launcher: bool) -> Does {
    /// Modules that are prompts of their own.
    const PROMPTS: [&str; 5] = ["code", "IPython", "ptpython", "bpython", "pdb"];
    let mut stays = false;
    let mut at = 0;
    while at < args.len() {
        let arg = args[at].as_str();
        at += 1;
        if arg == "-" {
            return Does::Reads;
        }
        if let Some(long) = arg.strip_prefix("--") {
            if long == "version"
                || long.starts_with("help")
                || (launcher && long.starts_with("list"))
            {
                return Does::Ends;
            }
            at += usize::from(long == "check-hash-based-pycs");
            continue;
        }
        let Some(flags) = arg.strip_prefix('-') else {
            return if stays { Does::Reads } else { Does::Ends };
        };
        if launcher && flags.starts_with('0') {
            return Does::Ends;
        }
        if launcher && (flags.starts_with("V:") || flags.starts_with(|c: char| c.is_ascii_digit()))
        {
            continue;
        }
        for (place, flag) in flags.char_indices() {
            let rest = &flags[place + flag.len_utf8()..];
            match flag {
                'c' => return if stays { Does::Reads } else { Does::Ends },
                'm' => {
                    let module = if rest.is_empty() {
                        args.get(at).map_or("", String::as_str)
                    } else {
                        rest
                    };
                    let after = args.get(at..).unwrap_or_default();
                    let prompt = PROMPTS.contains(&module) && !has(after, &["-c", "-h", "--help"]);
                    return if stays || prompt {
                        Does::Reads
                    } else {
                        Does::Ends
                    };
                }
                'V' | 'h' | '?' => return Does::Ends,
                'i' => stays = true,
                // Their value: the rest of the word, or the next one.
                'W' | 'X' => {
                    at += usize::from(rest.is_empty());
                    break;
                }
                _ => {}
            }
        }
    }
    Does::Reads
}

fn node_does(args: &[String]) -> Does {
    let mut stays = false;
    let mut at = 0;
    while at < args.len() {
        let arg = args[at].as_str();
        at += 1;
        if arg == "-" {
            return Does::Reads;
        }
        if !arg.starts_with('-') {
            // `node inspect x.js` is the debugger's prompt.
            return if stays || arg == "inspect" {
                Does::Reads
            } else {
                Does::Ends
            };
        }
        let flag = arg.split('=').next().unwrap_or(arg);
        match flag {
            "-v" | "--version" | "-h" | "--help" | "--v8-options" | "--completion-bash" => {
                return Does::Ends;
            }
            "-e" | "--eval" | "-p" | "--print" | "-pe" | "--test" | "--run" => {
                let after = has(&args[at..], &["-i", "--interactive"]);
                return if stays || after {
                    Does::Reads
                } else {
                    Does::Ends
                };
            }
            "-i" | "--interactive" => stays = true,
            "-r"
            | "--require"
            | "--import"
            | "--loader"
            | "--experimental-loader"
            | "--env-file"
            | "--env-file-if-exists"
            | "--inspect-port"
            | "--max-old-space-size"
            | "--title"
            | "--input-type"
            | "-C"
            | "--conditions"
                if !arg.contains('=') =>
            {
                at += 1;
            }
            _ => {}
        }
    }
    Does::Reads
}

fn powershell_does(args: &[String]) -> Does {
    let call = powershell_call(args);
    if call.stays {
        return Does::Reads;
    }
    match call.script {
        Some(script) if script.trim() == "-" => Does::Reads,
        // Behind a word only the running shell can read (`$flags`, `--%`), the command is the `-Command` further on.
        Some(script) if script.starts_with(['$', '@', '%', '-', '"', ' ']) || script.is_empty() => {
            let last = powershell_scripts(args).pop().unwrap_or(script);
            Does::Runs(Shell::PowerShell, last)
        }
        Some(script) => Does::Runs(Shell::PowerShell, script),
        None => ends_if(call.runs || call.tells),
    }
}

fn cmd_does(args: &[String]) -> Does {
    let call = cmd_call(args);
    match call.script {
        _ if call.stays => Does::Reads,
        Some(script) => Does::Runs(Shell::Cmd, script),
        None => ends_if(call.tells),
    }
}

/// Bash and its kin: their options stop at the script's name, whose own flags are not theirs (`bash x.sh -i`).
fn shell_does(args: &[String]) -> Does {
    let mut script = false;
    let mut input = false;
    let mut at = 0;
    while at < args.len() {
        let arg = args[at].as_str();
        at += 1;
        if matches!(arg, "-" | "--") {
            break;
        }
        if let Some(long) = arg.strip_prefix("--") {
            if matches!(long, "version" | "help") {
                return Does::Ends;
            }
            at += usize::from(matches!(long, "rcfile" | "init-file"));
            continue;
        }
        let Some(flags) = arg.strip_prefix(['-', '+']) else {
            at -= 1;
            break;
        };
        script |= arg.starts_with('-') && flags.contains('c');
        input |= arg.starts_with('-') && flags.contains('s');
        at += flags.matches(['o', 'O']).count();
    }
    match args.get(at) {
        Some(text) if script => Does::Runs(Shell::Bash, text.clone()),
        // `-c` with nothing after it is an error.
        None if script => Does::Ends,
        Some(_) if !input => Does::Ends,
        _ => Does::Reads,
    }
}

fn wsl_does(args: &[String]) -> Does {
    let mut at = 0;
    while at < args.len() {
        let arg = args[at].as_str();
        at += 1;
        match arg {
            "-e" | "--exec" | "--" if at < args.len() => return Does::Command(at),
            "-d" | "--distribution" | "--distribution-id" | "-u" | "--user" | "--cd"
            | "--shell-type" => at += 1,
            "-l"
            | "--list"
            | "--status"
            | "-v"
            | "--version"
            | "--help"
            | "--shutdown"
            | "--update"
            | "--install"
            | "--mount"
            | "--unmount"
            | "--export"
            | "--import"
            | "--import-in-place"
            | "-t"
            | "--terminate"
            | "-s"
            | "--set-default"
            | "--set-default-version"
            | "--set-version"
            | "--unregister"
            | "--manage"
            | "--uninstall" => return Does::Ends,
            _ if arg.starts_with('-') || arg == "~" => {}
            _ => return Does::Command(at - 1),
        }
    }
    Does::Reads
}

/// `ssh` with a command, a tunnel (`-N`) or a question of its own (`-V`) ends or takes no typing. With a host alone it
/// is a shell there, `-T` or not; only a git host's answers and hangs up.
fn ssh_does(args: &[String]) -> Does {
    let mut host: Option<&str> = None;
    let mut at = 0;
    while at < args.len() {
        let arg = args[at].as_str();
        at += 1;
        let Some(flags) = arg.strip_prefix('-').filter(|flags| !flags.is_empty()) else {
            if host.is_some() {
                return Does::Ends;
            }
            host = Some(arg);
            continue;
        };
        for (place, flag) in flags.char_indices() {
            match flag {
                'V' | 'G' | 'Q' | 'N' | 'O' | 'W' => return Does::Ends,
                'b' | 'B' | 'c' | 'D' | 'e' | 'E' | 'F' | 'i' | 'I' | 'J' | 'l' | 'L' | 'm'
                | 'o' | 'p' | 'P' | 'R' | 'S' | 'w' => {
                    at += usize::from(place + 1 == flags.len());
                    break;
                }
                _ => {}
            }
        }
    }
    let Some(host) = host else { return Does::Ends };
    let (user, machine) = host.split_once('@').unwrap_or(("", host));
    let machine = machine.to_ascii_lowercase();
    let git = user == "git"
        || [
            "github.com",
            "gitlab.com",
            "bitbucket.org",
            "ssh.dev.azure.com",
        ]
        .contains(&machine.as_str());
    ends_if(git)
}

fn psql_does(args: &[String]) -> Does {
    let file = |name: Option<&str>| ends_if(name.is_some_and(|name| name != "-"));
    let mut at = 0;
    while at < args.len() {
        let arg = args[at].as_str();
        at += 1;
        if let Some(long) = arg.strip_prefix("--") {
            let (flag, value) = match long.split_once('=') {
                Some((flag, value)) => (flag, Some(value)),
                None => (long, None),
            };
            match flag {
                "command" | "list" | "version" | "help" => return Does::Ends,
                "file" => return file(value.or(args.get(at).map(String::as_str))),
                "dbname" | "host" | "port" | "username" | "set" | "variable" | "output"
                | "log-file" | "pset" | "field-separator" | "record-separator" | "table-attr" => {
                    at += usize::from(value.is_none());
                }
                _ => {}
            }
            continue;
        }
        let Some(flags) = arg.strip_prefix('-') else {
            continue;
        };
        for (place, flag) in flags.char_indices() {
            let rest = &flags[place + flag.len_utf8()..];
            match flag {
                'c' | 'l' | 'V' | '?' => return Does::Ends,
                'f' => {
                    let glued = Some(rest).filter(|rest| !rest.is_empty());
                    return file(glued.or(args.get(at).map(String::as_str)));
                }
                'd' | 'F' | 'h' | 'L' | 'o' | 'p' | 'P' | 'R' | 'T' | 'U' | 'v' => {
                    at += usize::from(rest.is_empty());
                    break;
                }
                _ => {}
            }
        }
    }
    Does::Reads
}

fn mysql_does(args: &[String]) -> Does {
    let mut at = 0;
    while at < args.len() {
        let arg = args[at].as_str();
        at += 1;
        if let Some(long) = arg.strip_prefix("--") {
            let flag = long.split('=').next().unwrap_or(long);
            if matches!(flag, "execute" | "version" | "help" | "print-defaults") {
                return Does::Ends;
            }
            continue;
        }
        let Some(flags) = arg.strip_prefix('-') else {
            continue;
        };
        for (place, flag) in flags.char_indices() {
            match flag {
                'e' | 'V' | '?' | 'I' => return Does::Ends,
                // The password stands against it, or is asked for.
                'p' => break,
                'u' | 'h' | 'P' | 'D' | 'S' => {
                    at += usize::from(place + 1 == flags.len());
                    break;
                }
                _ => {}
            }
        }
    }
    Does::Reads
}

fn sqlite_does(args: &[String]) -> Does {
    let mut words = 0;
    let mut at = 0;
    while at < args.len() {
        let arg = args[at].as_str();
        at += 1;
        match arg.strip_prefix("--").or_else(|| arg.strip_prefix('-')) {
            Some("version" | "help") => return Does::Ends,
            Some(
                "cmd" | "separator" | "newline" | "nullvalue" | "vfs" | "init" | "mmap" | "maxsize"
                | "heap",
            ) => at += 1,
            Some(_) => {}
            // The database, then what it is asked.
            None => words += 1,
        }
    }
    ends_if(words > 1)
}

/// Ruby and Perl: code (`-e`, joined with others: `-pe`, `-lane`), a script, a check or a version. `valued` are the
/// flags whose value may stand against them.
fn scripting_does(args: &[String], valued: &str) -> Does {
    let given = asked(args)
        || args.iter().any(|arg| match arg.strip_prefix('-') {
            None => true,
            Some(flags) => flags
                .chars()
                .take_while(|flag| !valued.contains(*flag))
                .any(|flag| matches!(flag, 'e' | 'E' | 'v' | 'V' | 'h')),
        });
    ends_if(given)
}

/// An editor runs commands and waits for keys, unless it is told to quit or runs a script.
fn editor_does(args: &[String]) -> Does {
    let quits = |text: &str| {
        text.split(|c: char| !c.is_ascii_alphanumeric())
            .any(|word| {
                matches!(
                    word,
                    "q" | "qa" | "qall" | "wq" | "wqa" | "x" | "xa" | "quit" | "quitall" | "cq"
                )
            })
    };
    let ends = asked(args)
        || has(
            args,
            &["-h", "--batch", "-batch", "--script", "-es", "-Es", "-l"],
        )
        || args
            .iter()
            .any(|arg| arg.strip_prefix('+').is_some_and(quits))
        || args.windows(2).any(|two| two[0] == "-c" && quits(&two[1]));
    if ends { Does::Ends } else { Does::Waits }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn opens(command: &str) -> Option<String> {
        opens_to_type(Shell::PowerShell, command).or_else(|| opens_to_type(Shell::Bash, command))
    }

    #[test]
    fn a_program_left_open_to_type_into_is_one() {
        for command in [
            "python",
            "python3",
            "python3.12",
            "python -q",
            "python -u",
            "python -X utf8",
            "python -i",
            "python -i build.py",
            "python -ic \"x=1\"",
            "python -",
            "python -m code",
            "python -m pdb a.py",
            "py",
            "py -3",
            "py -3.12",
            "py -V:3.12",
            "node",
            "node -i",
            "node --interactive",
            "node -i -e \"1\"",
            "node -",
            "node --experimental-repl-await",
            "node inspect a.js",
            "nodejs",
            "powershell",
            "powershell -nop",
            "powershell -NoProfile",
            "powershell.exe -NoLogo -NoProfile",
            "powershell -ExecutionPolicy Bypass",
            "powershell -Version 5.1",
            "powershell -NoExit -Command ls",
            "powershell -noe -c ls",
            "powershell /noexit /c ls",
            "powershell -Command -",
            "powershell -File -",
            "powershell -",
            "pwsh",
            "pwsh -i",
            "pwsh -Interactive",
            "cmd",
            "cmd /q",
            "cmd /k",
            "cmd /k dir",
            "cmd /d/k",
            // Read by cmd as `/v`: it opens (tried on Windows 11).
            "cmd /ver",
            "bash",
            "bash -i",
            "bash -l",
            "bash -",
            "bash -il",
            "bash --login",
            "bash --rcfile x",
            "bash -o pipefail",
            "bash -s",
            "bash -c bash",
            "sh",
            "fish",
            "wsl",
            "wsl ~",
            "wsl -d Ubuntu",
            "wsl bash",
            "wsl -e bash",
            "wsl -- bash",
            "wsl.exe -d Ubuntu bash",
            "ssh example-host",
            "ssh -T example-host",
            "ssh -p 2222 user@example-host",
            "ssh -i key user@example-host",
            "irb",
            "ipython",
            "ghci",
            "lua",
            "deno",
            "deno repl",
            "bun repl",
            "sqlite3",
            "sqlite3 data.db",
            "sqlite3 -cmd .tables data.db",
            "psql",
            "psql -U u -d db",
            "psql -h localhost db",
            "mysql",
            "mysql -u root",
            "mysql -uroot -psecret db",
            "vim notes.txt",
            "vim -c 'set nu' notes.txt",
            "telnet example-host 23",
            "ftp example-host",
            "sftp example-host",
            "cmd /c cmd",
            "cmd /c python",
            "cmd /c powershell",
            "powershell python",
            "powershell $flags -Command python",
            "powershell --% -c python",
            "powershell -Command \"python\"",
            "powershell -c powershell",
            "bash -c 'python'",
            "env python",
            "winpty bash",
            "& python",
            "& 'C:\\Program Files\\Git\\bin\\bash.exe'",
            "cd D:/work/example-project; python",
            // What is typed goes on through these, or the program waits for keys whatever feeds it.
            "cat | python",
            "cat - | node",
            "tee log.txt | python",
            "python < /dev/tty",
            "echo x | vim -",
            // Shells the guard does not ask about when they are fed.
            "echo ls | cmd /k dir",
            "echo ls | wsl",
            "echo ls | cmd /c bash",
        ] {
            assert!(opens(command).is_some(), "{command}");
        }
    }

    /// The everyday commands of a review (2026-12-25) that were taken for open programs, and their like.
    #[test]
    fn what_ends_by_itself_is_none() {
        for command in [
            // Their version, their help, their lists.
            "python --version",
            "python -V",
            "python3 --version",
            "python --help",
            "python -h",
            "py --version",
            "py -0",
            "py --list",
            "node --version",
            "node -v",
            "node -h",
            "node --help",
            "node --v8-options",
            "powershell -version",
            "powershell -?",
            "powershell -Help",
            "pwsh --version",
            "pwsh -v",
            "pwsh -Version",
            "cmd /?",
            "bash --version",
            "sh --version",
            "zsh --version",
            "wsl --version",
            "wsl -l -v",
            "wsl --list",
            "wsl --status",
            "wsl --shutdown",
            "ssh -V",
            "vim --version",
            "emacs --version",
            "sqlite3 --version",
            "sqlite3 -version",
            "psql --version",
            "psql -V",
            "mysql --version",
            "ruby -v",
            "perl -v",
            "deno --version",
            // Their command, code or script, however it is spelled.
            "python script.py",
            "python3 tools/gen.py --out dist",
            "python -mpytest",
            "python -m pytest -q",
            "python -um http.server",
            "python -c \"print(1)\"",
            "python -Ic \"print(1)\"",
            "python -bb -m pytest",
            "python -X utf8 main.py",
            "python -W ignore main.py",
            "python main.py -i",
            "py -3 build.py",
            "node build.mjs",
            "node build.mjs -i",
            "node .",
            "node -e \"console.log(1)\"",
            "node -pe \"1+1\"",
            "node --eval=\"1\"",
            "node --print=\"1\"",
            "node --check a.mjs",
            "node --test --watch",
            "node --run build",
            "node -r dotenv/config server.js",
            "node --input-type=module -e \"console.log(1)\"",
            "powershell -NoProfile -Command \"Get-ChildItem\"",
            "powershell -NoProfile \"Get-ChildItem\"",
            "powershell /c Get-Date",
            "powershell $flags -Command Get-Date",
            "powershell @flags -File scripts/build.ps1",
            "powershell -NoProfile -File build.ps1",
            "powershell -ep bypass .\\build.ps1",
            "powershell -Version 5.1 -File build.ps1",
            "pwsh ./x.ps1",
            "cmd /c dir",
            "cmd /s/c \"dir\"",
            "cmd /d /c \"npm run build\"",
            "bash -c \"ls -la\"",
            "bash -euo pipefail -c 'ls'",
            "bash -ceuo pipefail 'ls'",
            "bash -lc 'npm test'",
            "bash -ic 'npm test'",
            "bash scripts/build.sh",
            "bash ./scripts/x.sh -i",
            "bash scripts/run.sh -s",
            "bash x.sh -c python",
            "bash -n script.sh",
            "bash -eu script.sh",
            "sh ./configure",
            "wsl -e ls",
            "wsl ls -la",
            "wsl bash -lc 'make'",
            "wsl -d Ubuntu -- make",
            "psql -tAc 'select 1'",
            "psql -tc 'select 1'",
            "psql -lqt",
            "psql \"$URL\" --command='select 1'",
            "psql --file=x.sql",
            "psql -f x.sql",
            "psql -h localhost -p 5432 -U u -tAc 'select 1' db",
            "mysql -Nse 'select 1' db",
            "mysql -Ne 'select 1'",
            "mysql --execute='select 1'",
            "mysql -uroot -psecret -e 'show tables' db",
            "sqlite3 data.db \"select 1\"",
            "sqlite3 -header -csv a.db \"select 1\"",
            "ruby -e \"puts 1\"",
            "ruby -ne 'puts $_' a.txt",
            "perl -lane 'print $F[0]' a.txt",
            "perl -0pe 's/a/b/' a.txt",
            "lua a.lua",
            "ipython x.py",
            "nvim --headless +q",
            "nvim --headless -c 'PlugInstall | qa'",
            "vim -es -c wq a.txt",
            // A file, a heredoc or a pipe is their input.
            "@'\nprint(1)\n'@ | python",
            "@'\nprint(1)\n'@ | python -",
            "'print(1)' | python",
            "Get-Content x.py | python -",
            "cat x.py | python",
            "1..3 | ForEach-Object { $_ } | python",
            "python <<'EOF'\nprint(1)\nEOF",
            "cat > notes.md <<'EOF'\nThen run\npython\nEOF",
            "python - <<'EOF'\nprint(1)\nEOF",
            "python < x.py",
            "cmd /c \"python < x.py\"",
            "@'\nconsole.log(1)\n'@ | node",
            "@'\nconsole.log(1)\n'@ | node --input-type=module",
            "node < x.js",
            "echo 1 | node",
            "sqlite3 a.db < x.sql",
            "echo 'select 1' | sqlite3 a.db",
            "psql db < x.sql",
            "mysql db < x.sql",
            "bash < x.sh",
            // The guard asks about these itself.
            "echo ls | bash",
            "bash <<'EOF'\nls\nEOF",
            "\"ls\" | powershell -Command -",
            // No typing reaches them.
            "ssh -T git@github.com",
            "ssh -T github.com",
            "ssh -N -L 8080:localhost:80 example-host",
            "ssh example-host uptime",
            "ssh -o BatchMode=yes example-host uptime",
            "ssh -p 2222 user@example-host 'ls /tmp'",
            "sftp -b x example-host",
            // Names, not programs that run.
            "Get-Command python, node, git",
            "which python node",
            "echo python",
            "Write-Output 'use bash'",
            "git commit -m @'\nTitle\n\n- run bash\n- python\n'@",
            "rg 'foo|python|node' src",
            "bun",
            "bun test",
            "deno task dev",
            "npx vitest --watch",
            "cargo watch -x test",
            "docker run -it --rm x npm test",
        ] {
            assert_eq!(opens(command), None, "{command}");
        }
    }
}
