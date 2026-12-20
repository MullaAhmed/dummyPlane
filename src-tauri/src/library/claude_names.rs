//! Every name Claude Code's program holds beside `.claude/`, and what this app does with it in a project. Claude Code is the
//! user's own and changes under us: `the_installed_claude_code_knows_no_other_name` reads the one on this PC and fails on a
//! name that is not here. Run it when a new version comes:
//! `cargo test -- --ignored the_installed_claude_code_knows_no_other_name`.

/// The version the names were read from, and each `Covered` and `Never` was tried on.
const SEEN_ON: &str = "2.1.353";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum In {
    /// Waits for the user (`setup::PLACES`).
    Covered,
    /// A text an agent follows or opens, as `CLAUDE.md`: not asked about.
    Text,
    /// Not opened in a project when a session starts: Claude's own state, the user's folder, or another tool's files.
    Never,
}

const NAMES: &[(&str, In)] = &[
    ("settings.json", In::Covered),
    ("settings.local.json", In::Covered),
    ("skills", In::Covered),
    ("commands", In::Covered),
    ("agents", In::Covered),
    ("output-styles", In::Covered),
    ("workflows", In::Covered),
    // Starts prompts by itself in any session of the folder, terminals and chats alike, whatever `--setting-sources` says.
    ("scheduled_tasks.json", In::Covered),
    // Opened at each start; its switch is off in this version.
    ("routines", In::Covered),
    // What a bare `/loop` does.
    ("loop.md", In::Covered),
    ("CLAUDE.md", In::Text),
    ("AGENTS.md", In::Text),
    ("rules", In::Text),
    // A subagent's own memory, which it writes as it works.
    ("agent-memory", In::Text),
    ("agent-memory-local", In::Text),
    ("plans", In::Text),
    // Scripts: the ones a hook names wait with it.
    ("hooks", In::Never),
    ("plugins", In::Never),
    ("keybindings.json", In::Never),
    ("worktrees", In::Never),
    ("mailbox", In::Never),
    ("remote", In::Never),
    ("state", In::Never),
    ("jobs", In::Never),
    ("checkpoints", In::Never),
    ("first-run", In::Never),
    ("agent-registry.json", In::Never),
    ("scheduled_tasks.lock", In::Never),
    // Read by Claude's reviews on GitHub, or by a command the user types.
    ("code-review", In::Never),
    ("classifiers", In::Never),
    ("approvals.yml", In::Never),
    ("hillclimb", In::Never),
    // Of the user's own folder, or of a cloud session's.
    ("projects", In::Never),
    ("uploads", In::Never),
    ("seed-admin", In::Never),
    ("daemon.json", In::Never),
    ("daemon.log", In::Never),
    ("assistant-daemon-state.json", In::Never),
    ("child-logs", In::Never),
    ("ssh", In::Never),
    ("config", In::Never),
    ("local", In::Never),
    // Examples in its texts.
    ("statusline.ps1", In::Never),
    ("bash-log.txt", In::Never),
    ("pretooluse-offline-shell.sh", In::Never),
];

/// The middle of other texts, whole as they stand.
const NO_NAMES: [&str; 3] = ["settings", "debugWaistcoat", "omittedcom.anthropic"];

/// Whether `name` is a known one. The program's texts lie end to end, so it may have the next one stuck to it
/// (`settings.jsonWarning`): but `hooks.json` or `skills-lock` is another name than `hooks` and `skills`.
fn is_known(name: &str) -> bool {
    const ENDS: [&str; 7] = [".json", ".md", ".yml", ".yaml", ".toml", ".lock", ".local"];
    NO_NAMES.contains(&name)
        || NAMES.iter().any(|(known, _)| {
            name.strip_prefix(known).is_some_and(|rest| {
                let mut rest_of = rest.chars();
                let dashed = rest_of.next() == Some('-')
                    && rest_of.next().is_some_and(|c| c.is_ascii_lowercase());
                !dashed && !ENDS.iter().any(|end| rest.starts_with(end))
            })
        })
}

/// The names that follow `.claude/` in the program and are not known.
fn unknown_in(program: &[u8]) -> Vec<String> {
    const DIR: &[u8] = b".claude";
    let mut found = std::collections::BTreeSet::new();
    let mut at = 0;
    while let Some(next) = program[at..].windows(DIR.len()).position(|one| one == DIR) {
        at += next + DIR.len();
        let slashes = program[at..]
            .iter()
            .take_while(|byte| matches!(byte, b'/' | b'\\'))
            .count();
        let name: String = program[at + slashes..]
            .iter()
            .take(48)
            .take_while(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'-' | b'_'))
            .map(|byte| char::from(*byte))
            .collect();
        // Short, or with a capital and no end of a file, it is the middle of another text.
        let a_name = name.len() > 2
            && (name.starts_with(|c: char| c.is_ascii_lowercase()) || name.contains(".md"));
        if slashes > 0 && a_name && !is_known(&name) {
            found.insert(name);
        }
    }
    found.into_iter().collect()
}

#[test]
fn each_name_is_covered_as_the_list_says() {
    for (name, read) in NAMES {
        let covered = super::setup::covers(&format!(".claude/{name}"));
        assert_eq!(covered, *read == In::Covered, "{name}");
    }
}

#[test]
fn a_name_not_in_the_list_is_found() {
    let program = b"x.claude/settings.jsonThen.claude/skills/a .claude\\newthing.json~/.claude.claude/L9 .claude/rulesand \
        .claude/hooks.json .claude/skills-lock .claude/agent-memory-localbot_x .claude/MEMORY.md .claude/settings.json.";
    let found = ["MEMORY.md", "hooks.json", "newthing.json", "skills-lock"];
    assert_eq!(unknown_in(program), found);
}

#[test]
#[ignore = "reads the Claude Code of this PC: run it when a new version comes"]
fn the_installed_claude_code_knows_no_other_name() {
    let home = std::env::var("USERPROFILE").or_else(|_| std::env::var("HOME"));
    let bin = std::path::PathBuf::from(home.unwrap())
        .join(".local")
        .join("bin");
    let program = ["claude.exe", "claude"]
        .iter()
        .find_map(|name| std::fs::read(bin.join(name)).ok())
        .expect("Claude Code is installed in ~/.local/bin");
    let unknown = unknown_in(&program);
    assert!(
        unknown.is_empty(),
        "Not known since {SEEN_ON}. Try what a project's file of that name does, then list it: {unknown:?}"
    );
}
