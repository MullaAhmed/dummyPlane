//! A short name a person knows a process by: "vitest" for `node …\node_modules\vitest\vitest.mjs run --token=…`.
//!
//! A command line may hold a token, so it never leaves this file. What comes out is made of the program's name, the
//! script's or the package's, and at most one more word from a list written here (`dev`, `build`, `test`…): a word of
//! the command line that is on no list is not shown.

use super::watch::{program_name, words};

/// The programs that run another one's code: the code's name says more than theirs.
const HOSTS: [&str; 8] = [
    "node", "bun", "deno", "python", "python3", "pythonw", "py", "ruby",
];
/// A host's options whose next word is their value, not the script.
const HOST_VALUES: [&str; 8] = [
    "-r",
    "--require",
    "--import",
    "--loader",
    "--experimental-loader",
    "--conditions",
    "-W",
    "-X",
];
/// A host's options that carry the code itself: there is no script to name, and the code is not to be shown.
const INLINE: [&str; 5] = ["-e", "--eval", "-p", "--print", "-c"];
/// What the file of a host's script ends with.
const CODE: [&str; 13] = [
    "js", "mjs", "cjs", "jsx", "ts", "mts", "cts", "tsx", "py", "pyw", "pyz", "rb", "exe",
];
/// File names that say nothing without what holds them.
const VAGUE: [&str; 12] = [
    "index", "main", "__main__", "cli", "bin", "run", "start", "server", "app", "entry", "mod",
    "manage",
];
/// Tools known by their file wherever it is in their package: `typescript/lib/tsserver.js`, `corepack/dist/pnpm.js`.
const TOOLS: [&str; 14] = [
    "tsc", "tsserver", "npm", "npx", "pnpm", "pnpx", "yarn", "gemini", "codex", "claude", "qwen",
    "opencode", "eslint", "prettier",
];
/// A package that is an agent's CLI, by the agent's own name.
const AGENT_PACKAGES: [(&str, &str); 3] = [
    ("claude-code", "claude"),
    ("gemini-cli", "gemini"),
    ("qwen-code", "qwen"),
];
/// The tools whose next word says what they do.
const WITH_COMMAND: [&str; 22] = [
    "npm",
    "npx",
    "pnpm",
    "yarn",
    "bun",
    "deno",
    "cargo",
    "go",
    "dotnet",
    "next",
    "vite",
    "vitest",
    "tauri",
    "nuxt",
    "astro",
    "turbo",
    "nx",
    "playwright",
    "gradle",
    "mvn",
    "make",
    "docker",
];
/// The words that may follow: none could be a secret, and a path or a name is none of them.
const COMMANDS: [&str; 19] = [
    "dev",
    "build",
    "start",
    "test",
    "run",
    "watch",
    "serve",
    "preview",
    "lint",
    "check",
    "install",
    "ci",
    "clippy",
    "fmt",
    "bench",
    "doc",
    "exec",
    "compose",
    "typecheck",
];
/// The longest name shown.
const MOST_CHARS: usize = 40;

/// The name of the process whose program is `program` (`program_name`) and whose command line is `command_line`.
pub fn short_name(program: &str, command_line: Option<&str>) -> String {
    let words = command_line.map(words).unwrap_or_default();
    let after = words.get(1..).unwrap_or_default();
    let (tool, rest) = if HOSTS.contains(&program) {
        hosted(program, after)
    } else {
        (without_build_hash(program), after)
    };
    let name = match command_of(&tool, rest) {
        Some(command) => format!("{tool} {command}"),
        None => tool,
    };
    plain(&name)
}

/// What `host` runs, and the words after it: a script, a Python module, or itself when it runs none.
fn hosted<'a>(host: &str, words: &'a [String]) -> (String, &'a [String]) {
    let itself = || host.to_string();
    let mut at = 0;
    while let Some(word) = words.get(at) {
        let flag = word.split('=').next().unwrap_or(word);
        if INLINE.contains(&flag) {
            return (itself(), &[]);
        }
        if word == "-m" {
            return match words.get(at + 1).filter(|module| is_name(module)) {
                Some(module) => (module.to_string(), &words[at + 2..]),
                None => (itself(), &[]),
            };
        }
        if word.starts_with('-') {
            at += if HOST_VALUES.contains(&word.as_str()) {
                2
            } else {
                1
            };
            continue;
        }
        // `bun dev`, `deno test`: the host's own command, not a script.
        if COMMANDS.contains(&word.as_str()) {
            return (itself(), &words[at..]);
        }
        return match script_name(word) {
            Some(name) => (name, &words[at + 1..]),
            None => (itself(), &[]),
        };
    }
    (itself(), &[])
}

/// The name of a script by its path: its package's under `node_modules`, the tool's where the file is named for one,
/// else the file's, with its folder where the file says nothing. None for a word that is no path to a file.
fn script_name(path: &str) -> Option<String> {
    let parts: Vec<&str> = path.split(['\\', '/']).filter(|p| !p.is_empty()).collect();
    let file = *parts.last()?;
    let stem = file.split('.').next().unwrap_or(file);
    let stem = stem
        .strip_suffix("-cli")
        .or_else(|| stem.strip_suffix("-script"))
        .unwrap_or(stem);
    if TOOLS.contains(&stem) {
        return Some(stem.to_string());
    }
    if let Some(at) = parts.iter().rposition(|part| *part == "node_modules") {
        let inside = &parts[at + 1..];
        // `node_modules/typescript/bin/tsc`: the package names its commands in a folder of their own.
        if inside.len() > 2 && matches!(inside[inside.len() - 2], "bin" | ".bin") && !is_vague(stem)
        {
            return Some(stem.to_string());
        }
        return package_name(inside);
    }
    // Anything else may be an option's value, a secret as well as a file: only what is named as code is.
    let (_, extension) = file.rsplit_once('.')?;
    if !is_name(file) || !CODE.contains(&extension.to_lowercase().as_str()) {
        return None;
    }
    if extension.eq_ignore_ascii_case("exe") {
        return Some(program_name(file));
    }
    Some(match parts.len().checked_sub(2).map(|i| parts[i]) {
        Some(folder) if is_vague(stem) && is_name(folder) => format!("{folder}/{file}"),
        _ => file.to_string(),
    })
}

/// The package that starts `inside`, a path under `node_modules`: without its scope, unless the rest is vague
/// (`@playwright/test`).
fn package_name(inside: &[&str]) -> Option<String> {
    let first = *inside.first()?;
    let name = match (first.strip_prefix('@'), inside.get(1)) {
        (Some(scope), Some(&name)) if is_vague(name) || COMMANDS.contains(&name) => scope,
        (Some(_), Some(&name)) => name,
        _ => first,
    };
    let agent = AGENT_PACKAGES
        .iter()
        .find_map(|&(package, agent)| (package == name).then_some(agent));
    Some(agent.unwrap_or(name).to_string())
}

/// What `tool` was asked to do, when its next word is one that may be shown; `run`'s own next word with it.
fn command_of(tool: &str, rest: &[String]) -> Option<String> {
    if !WITH_COMMAND.contains(&tool) {
        return None;
    }
    let shown = |word: &&String| COMMANDS.contains(&word.as_str());
    let mut words = rest.iter().filter(|word| !word.starts_with(['-', '+']));
    let first = words.next().filter(shown)?;
    match words.next().filter(shown) {
        Some(second) if first == "run" => Some(format!("{first} {second}")),
        _ => Some(first.clone()),
    }
}

fn is_vague(stem: &str) -> bool {
    VAGUE.contains(&stem)
}

/// A name as a folder or a module has: no spaces, no `=`, nothing that looks like a value.
fn is_name(word: &str) -> bool {
    !word.is_empty()
        && word.len() <= MOST_CHARS
        && word
            .chars()
            .all(|c| c.is_alphanumeric() || matches!(c, '.' | '_' | '-'))
}

/// `dummyplane_lib` for `dummyplane_lib-01ab3e6a6ee0033b`, a test program cargo built.
fn without_build_hash(program: &str) -> String {
    match program.rsplit_once('-') {
        Some((name, hash)) if hash.len() == 16 && hash.chars().all(|c| c.is_ascii_hexdigit()) => {
            name.to_string()
        }
        _ => program.to_string(),
    }
}

/// On one line and short: it is shown in a menu, and typed into the agent's terminal when its process is stopped.
fn plain(name: &str) -> String {
    let kept: String = name
        .chars()
        .filter(|c| c.is_alphanumeric() || matches!(c, '.' | '_' | '-' | '/' | '@' | '+' | ' '))
        .take(MOST_CHARS)
        .collect();
    if kept.trim().is_empty() {
        "?".to_string()
    } else {
        kept
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn name(command_line: &str) -> String {
        let program = program_name(&words(command_line)[0]);
        short_name(&program, Some(command_line))
    }

    #[test]
    fn names_what_a_host_runs() {
        for (line, expected) in [
            (
                r"node D:\app\node_modules\vitest\vitest.mjs run src/a",
                "vitest run",
            ),
            (
                r#""C:\Program Files\nodejs\node.exe" --conditions node D:\app\node_modules\vitest\dist\workers\forks.js"#,
                "vitest",
            ),
            (
                r"node D:\app\node_modules\next\dist\bin\next dev --turbo",
                "next dev",
            ),
            (
                r"node ./node_modules/.bin/../vite/bin/vite.js --port 5733",
                "vite",
            ),
            (r"node node_modules/typescript/bin/tsc --noEmit -p .", "tsc"),
            (
                r"node D:\app\node_modules\typescript\lib\tsserver.js",
                "tsserver",
            ),
            (
                r#"node "C:\Program Files\nodejs\node_modules\npm\bin\npm-cli.js" run dev"#,
                "npm run dev",
            ),
            (
                r"node C:\x\node_modules\corepack\dist\pnpm.js test",
                "pnpm test",
            ),
            (
                r"node C:\x\node_modules\@playwright\test\cli.js test",
                "playwright test",
            ),
            (
                r"node C:\x\node_modules\@openai\codex\bin\codex.js",
                "codex",
            ),
            (
                r"node C:\x\node_modules\@anthropic-ai\claude-code\cli.js",
                "claude",
            ),
            (
                r"node C:\x\node_modules\@google\gemini-cli\bundle\gemini.js",
                "gemini",
            ),
            (
                r"node C:\x\node_modules\@modelcontextprotocol\server-github\dist\index.js",
                "server-github",
            ),
            (r"node scripts/release.mjs", "release.mjs"),
            (r"node D:\work\mcp-files\index.js", "mcp-files/index.js"),
            ("bun dev", "bun dev"),
            ("python -m pytest -q tests", "pytest"),
            ("python -u manage.py runserver", "manage.py"),
            (r"python C:\Python\Scripts\pytest.exe", "pytest"),
        ] {
            assert_eq!(name(line), expected, "{line}");
        }
    }

    #[test]
    fn names_a_program_by_its_file_and_what_it_was_asked() {
        for (line, expected) in [
            ("cargo +nightly test -j 8 --lib", "cargo test"),
            ("cargo run", "cargo run"),
            (
                r"C:\p\target\debug\deps\dummyplane_lib-01ab3e6a6ee0033b.exe",
                "dummyplane_lib",
            ),
            (
                r"C:\Users\me\.local\bin\claude.exe --settings C:\s.json",
                "claude",
            ),
            (r#"cmd.exe /d /s /c "npm run dev""#, "cmd"),
            (r#"bash -c "curl -H 'Authorization: secret' x""#, "bash"),
            ("git push origin main", "git"),
        ] {
            assert_eq!(name(line), expected, "{line}");
        }
        assert_eq!(short_name("conhost", None), "conhost");
        assert_eq!(short_name("node", None), "node");
        assert_eq!(short_name("", None), "?");
    }

    /// Wherever a command line holds a token, none of it is shown.
    #[test]
    fn never_shows_a_word_of_the_command_line_that_is_on_no_list() {
        const TOKEN: &str = "sk-live-4242abcd";
        for line in [
            format!("node -e \"fetch('https://x/?key={TOKEN}')\""),
            format!("node --eval={TOKEN}"),
            format!("node {TOKEN}"),
            format!("node --token={TOKEN} server.js"),
            format!("node --token {TOKEN}"),
            format!("node app.js {TOKEN}"),
            format!("node --token eyJ.{TOKEN}.x server.js"),
            format!("node --token ab/{TOKEN}/cd== server.js"),
            format!("deno https://x/y.ts?key={TOKEN}"),
            format!("deno https://x/y?key={TOKEN}.ts"),
            format!(r"node C:\x\node_modules\vite\bin\vite.js {TOKEN}"),
            format!("npm run {TOKEN}"),
            format!("npm {TOKEN}"),
            format!("npm run dev {TOKEN}"),
            format!("cargo {TOKEN} test"),
            format!("cargo test {TOKEN}"),
            format!("python -c {TOKEN}"),
            format!("python -m http.server {TOKEN}"),
            format!("python -m key={TOKEN}"),
            format!("deploy --password {TOKEN}"),
            format!("{TOKEN}=1 {TOKEN}"),
            format!("bash -c \"KEY={TOKEN} npm test\""),
        ] {
            let program = program_name(line.split(' ').next().unwrap());
            if program.contains(TOKEN) {
                // The program's own file name is what Task Manager shows too.
                continue;
            }
            let shown = short_name(&program, Some(&line));
            assert!(
                !shown.contains("4242") && !shown.contains("sk-live"),
                "{line} shows {shown}"
            );
        }
    }

    #[test]
    fn is_one_short_line_with_nothing_a_terminal_would_obey() {
        let shown = short_name("a\r\x1b[31m\"b", None);
        assert_eq!(shown, "a31mb");
        assert_eq!(short_name(&"x".repeat(90), None).len(), MOST_CHARS);
    }
}
