//! A guard on the deletes of the agents dummyPlane starts: their commands are read in the `PreToolUse`
//! hook (`hooks_server`), before anything runs. The hook hears every tool but those that run nothing
//! (`guard_matcher`), so a tool nobody knows yet is heard too, and any `command` it is given is read.
//!
//! Text rules, not a sandbox, like the push block of `claude_settings`: the command is read as
//! written (`rm`, `Remove-Item`, `rd /s`, `find -delete`, `xargs rm`, and the shells run through
//! `-c`, `/c` or `-Command`), with the variables it set itself and the well-known ones
//! (`$HOME`, `$env:TEMP`, `%USERPROFILE%`) filled in. The other spellings Windows has for a path (`\\?\C:\x`, this
//! PC's `\\localhost\c$\x`, a name ending in dots or spaces, `~user`, WSL's `/mnt/c/x`) are read as the path they name
//! (`spellings`), and the tools that empty a tree (`robocopy /MIR`, `rsync --delete`, `git clean`, `rimraf` and its
//! like, through `npx` and the other package runners, and `wsl`'s command) as `rm -rf` of what they take (`tools`).
//!
//! - A path Bash made drive-relative (`D:\temp\x` unquoted reaches `rm` as `D:tempx`, which names
//!   a file of the drive's current folder) is **denied**, for any `rm`: the agent is told to write
//!   it with forward slashes.
//! - A recursive delete of a drive's root, of the home folder or of a folder above it is **denied**.
//! - A delete that is not recursive is judged the same way where the shell or the command fills its target in: a
//!   wildcard or braces, a variable, what another command prints, a list from a pipe or a file, `Remove-Item`'s
//!   `-Include`, `-Filter` and `-Exclude`, a folder given to `cmd`'s `del`. One file named in full is not asked
//!   about, wherever it is.
//! - A recursive delete outside the folder the agent was started in is **asked**: the user answers
//!   in its terminal, told what the target is, where it was started and whether it exists.
//! - A recursive delete whose target cannot be worked out before the command runs (a variable
//!   nothing set, a command's output, a folder lost by a `cd` into one) is **asked** too, and the
//!   agent is told to write the path out. What only fills the end of a path inside the agent's own
//!   folder (`rm -rf dist/$pkg`) goes on: it cannot leave it by itself.
//!
//! A value that fills the whole of what follows the agent's own folder or its `.git` (`rm -rf ./$x`,
//! `"$PWD/$x"`, `.git/$x`) is that folder itself where it is empty: it is **asked** like a target that
//! cannot be worked out, where a value that only ends a name (`dist/$pkg`) goes on.
//!
//! A mission's agent works in a worktree of its own (`crate::worktrees::home`). A `git` command
//! that changes the repository of the user's own checkout (`git -C <checkout> checkout`, `cd <checkout>
//! && git reset`, `--work-tree`, `GIT_DIR`) is **asked**, whatever the shell: the agent is told to run
//! it in its own worktree. Reading (`status`, `log`, `diff`, `show`, `branch --list`) goes on, and so
//! does git in the agent's own worktree. dummyPlane's own landing never goes through an agent's shell.
//!
//! A chat of the engine is **asked** before a `git push` that takes something away from the remote: a force push, with
//! a lease or not, and one that deletes a branch or a tag (`git push --delete`, `:name`, `--mirror`). Chats start in
//! auto, which runs them unasked, and no Undo brings back what others had there. `gh api` and a script are not read.
//!
//! The worktrees of a project are in one folder (`worktrees`): `git worktree add` to
//! another place, and Claude's own tool that makes one in `.claude/worktrees`, are **denied**, and the agent is
//! told of dummyPlane's `make_worktree`. What cannot be read for sure goes on.
//!
//! Inside its own folder an agent deletes what it likes (`node_modules`, build output, a worktree), and so it does
//! below the root of a worktree it made with `make_worktree`. A link there that leads out of it is followed (`links`): what
//! is behind it is **asked** about like any path outside, and the link itself goes as it likes.
//! Where nobody can answer (`dontAsk`) an ask is a refusal that says what to do instead.
//!
//! A command is read in linear time: a script too long or too tangled to be read within the
//! hook's budget asks (or, unattended, is refused), never goes on unread.

use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::path::Path;
use std::time::{Duration, Instant};

use serde_json::{Value, json};

use super::full_auto::{self, Judged, tree};
use super::hooks_server::{ASKED_TOOLS, valid_node_id};

pub mod codex;
mod forms;
mod git;
mod links;
mod moves;
mod open;
pub mod own;
pub(super) mod shell;
mod spellings;
mod tools;
mod vars;
mod worktrees;

#[cfg(test)]
mod compare_tests;
#[cfg(test)]
mod forms_tests;
#[cfg(test)]
mod frozen_rules;
mod full_auto_rules;
#[cfg(test)]
mod full_auto_tests;
#[cfg(test)]
mod git_tests;
#[cfg(test)]
mod links_tests;
#[cfg(test)]
mod never_looser_tests;
#[cfg(test)]
mod review_probe_tests;
#[cfg(test)]
mod spellings_tests;
#[cfg(test)]
mod tail_tests;
#[cfg(test)]
mod tests;
#[cfg(test)]
mod whole_words_tests;
#[cfg(test)]
mod worktrees_tests;

use forms::{
    cmd_c_script, find_plan, list, powershell_scripts, remove_item_targets, rm_targets,
    shell_c_script, unglued, xargs_plan,
};
use git::{Loss, git_call, mutates, push_loss};
use shell::{
    CLOSE, ENTER, LEAVE, OPEN, Statement, assignment, case_turn, command_at, command_name,
    statements,
};
use vars::Vars;

/// Tools that carry no command: files, searches, the web, questions to the person, Claude's own lists. A tool is
/// heard unless it is named here, is dummyPlane's own or has a matcher of its own (`ASKED_TOOLS`, whose sub-agents'
/// calls are heard one by one). What is not heard goes on while the app does not answer.
const UNHEARD_TOOLS: [&str; 16] = [
    "Read",
    "Grep",
    "Glob",
    "Edit",
    "Write",
    "NotebookEdit",
    "WebFetch",
    "WebSearch",
    "ToolSearch",
    "AskUserQuestion",
    "ExitPlanMode",
    "TodoWrite",
    "TaskCreate",
    "TaskGet",
    "TaskList",
    "TaskUpdate",
];

/// dummyPlane's own tools, which run nothing themselves and are never asked about.
const OWN_TOOLS: &str = "mcp__dummyplane__";

/// The fields a tool may call its command by.
const COMMAND_FIELDS: [&str; 8] = [
    "command",
    "cmd",
    "command_line",
    "commandLine",
    "cmdline",
    "shell_command",
    "shellCommand",
    "script",
];

/// Whether a call of `tool` reaches the guard by `guard_matcher`.
pub fn is_heard(tool: &str) -> bool {
    !UNHEARD_TOOLS.contains(&tool) && !ASKED_TOOLS.contains(&tool) && !tool.starts_with(OWN_TOOLS)
}

/// The `matcher` of the guard's hook (`claude_settings`): a regular expression for every tool `is_heard` names.
pub fn guard_matcher() -> String {
    let unheard: Vec<&str> = UNHEARD_TOOLS.iter().chain(&ASKED_TOOLS).copied().collect();
    format!("^(?!(?:{}|{OWN_TOOLS}.*)$)", unheard.join("|"))
}

const ENTER_WORKTREE: &str = "EnterWorktree";

/// What every "ask" of dummyPlane's guards starts with: Claude Code shows the reason in its permission
/// request, and the interface reads it there (`src/agents/dialogScreen.ts`, `GUARD_MARKER`, the same
/// text): a parent agent may answer only No to such a prompt, its Yes is the user's. A guard added
/// later asks with it too.
pub const GUARD_MARKER: &str = "[dummyPlane-guard]";

/// The query parameter of a session's hook URL that carries the folder it was started in.
const SCOPE_PARAM: &str = "scope";

/// How long the hook reads a command: past it, the command is asked about, or refused where nobody can answer
/// (`unread`). The hook's own answer is due in 10 s (`claude_settings::keep_guard`): with none by then the command is
/// refused, but by a Claude too old for `onFailure`, which runs it.
const READ_BUDGET: Duration = Duration::from_millis(900);
/// The text a command may make the guard go over (words read, values filled in) before it gives up:
/// eight times the largest command it reads.
const WORK_LIMIT: usize = 2 * 1024 * 1024;
/// What a variable holds, at most: a path is never longer, and a long one is not worth repeating.
const MAX_VALUE: usize = 512;
/// How much a path may grow by what is filled into it.
const MAX_GROWTH: usize = 4096;
/// The reasons of a command's asks that are told, and the folders of a `find` that are read.
const MAX_ASKS: usize = 6;
const MAX_STARTS: usize = 16;
/// The paths the guard looks up on disk in one command (each is a system call).
const MAX_STATS: usize = 16;
/// How deep a substitution is read inside another.
const MAX_NEST: u8 = 4;
/// The variable standing for what a tree walk (`find`, `Get-ChildItem`) finds, which nothing sets.
const WALK: &str = "__dummyplane_walk";
/// The name standing for each of those a loop goes over.
const LOOPED: &str = "dummyplane-loop";
/// Whether the shell, or the command, fills a target in: a wildcard, braces, a variable, what a command prints.
fn expands(shell: Shell, target: &str) -> bool {
    target.contains(['*', '?', '[', '{', '$', '`'])
        || (shell == Shell::PowerShell && (target.starts_with('(') || target.starts_with("@(")))
        || (shell == Shell::Cmd && target.matches(['%', '!']).count() > 1)
}

/// `url` with `folder` as the session's own folder: relative targets and `cd` start from the
/// hook's `cwd`, but what is "outside" is decided against where the agent was started, however
/// far a `cd` of its own has taken it since.
pub fn with_scope(url: &str, folder: &Path) -> String {
    let joint = if url.contains('?') { '&' } else { '?' };
    format!(
        "{url}{joint}{SCOPE_PARAM}={}",
        encode(&folder.to_string_lossy())
    )
}

/// The query parameter of a chat kit's hook URL that names the mark its add-on leaves once loaded (`guard_addon`).
const MARK_PARAM: &str = "mark";

/// `url` naming `mark`, the file the kit's add-on writes for a session it loaded in.
pub fn with_mark(url: &str, mark: &Path) -> String {
    let joint = if url.contains('?') { '&' } else { '?' };
    format!(
        "{url}{joint}{MARK_PARAM}={}",
        encode(&mark.to_string_lossy())
    )
}

/// Whether the add-on of a hook's kit did not load in `session`: its URL names a mark, and there is none for it. A
/// question could then be answered in the person's place, so the call is refused instead.
pub fn addon_missing(url: &str, session: Option<&str>) -> bool {
    let Some((_, query)) = url.split_once('?') else {
        return false;
    };
    let Some(mark) = query
        .split('&')
        .find_map(|pair| pair.strip_prefix(MARK_PARAM)?.strip_prefix('='))
        .and_then(decode)
    else {
        return false;
    };
    let session = session.filter(|session| {
        !session.is_empty()
            && session
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    });
    !session.is_some_and(|session| Path::new(&format!("{mark}.{session}")).is_file())
}

/// The folder `with_scope` put in a hook's URL.
pub(super) fn scope_of(url: &str) -> Option<String> {
    let (_, query) = url.split_once('?')?;
    query
        .split('&')
        .find_map(|pair| pair.strip_prefix("scope="))
        .and_then(decode)
}

/// The node whose session a hook's URL names (`/hook/claude/<node>`).
fn node_of(url: &str) -> Option<&str> {
    let path = url.split('?').next()?;
    let (_, node) = path.rsplit_once('/')?;
    valid_node_id(node).then_some(node)
}

/// Everything but the unreserved characters, as `%XX` bytes.
fn encode(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for byte in text.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~') {
            out.push(byte as char);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

fn decode(text: &str) -> Option<String> {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut at = 0;
    while at < bytes.len() {
        if bytes[at] == b'%' {
            out.push(u8::from_str_radix(text.get(at + 1..at + 3)?, 16).ok()?);
            at += 3;
        } else {
            out.push(bytes[at]);
            at += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// What the `PreToolUse` hook of a call that runs a command gets back: a decision, or `None` to
/// let the call go on. `url` is the hook's own URL (`with_scope`); without its folder, the
/// session's `cwd` stands for it.
pub fn pre_tool_use(json: &Value, url: &str) -> Option<Value> {
    guarded(json, || decide(json, url, cfg!(windows)))
}

/// The same for a chat of the engine, which is asked about its pushes too.
pub fn pre_tool_use_of_chat(json: &Value, url: &str) -> Option<Value> {
    guarded(json, || decide_for(json, url, true, cfg!(windows)))
}

/// The same where Full auto applies (`full_auto`), for a terminal's call or a chat's (`chat`): what would ask is refused as
/// where nobody can answer, but for a recursive delete outside the agent's folder, which goes on once its targets are known
/// to be harmless (`full_auto::tree`) and it runs alone (`full_auto_rules`). The root of a drive, the home folder and a
/// drive-relative path stay refused first; a git or gh that may push or delete on a remote other than plainly is refused.
pub fn pre_tool_use_full_auto(json: &Value, url: &str, chat: bool) -> Judged {
    let scope = scope_of(url).or_else(|| json["cwd"].as_str().map(str::to_string));
    // Read from the disk only for a call that deletes or moves something outside the agent's folder.
    let keep = std::cell::LazyCell::new(|| full_auto::keep_for(scope.as_deref(), node_of(url)));
    let powershell = json["tool_name"].as_str() == Some("PowerShell");
    match pre_tool_use_full_auto_with(
        json,
        url,
        chat,
        cfg!(windows),
        |targets| tree::check_all(targets, &keep),
        |folder| full_auto_rules::repository_pushes(folder, powershell),
        |from, to| {
            tree::check_move(from, to, &keep)
                .err()
                .map(|stop| tree::move_refusal(from.unwrap_or("a path"), &stop))
        },
    ) {
        // Turned off while its targets were checked: no pass.
        Judged::Passed(_) if !full_auto::is_on() => Judged::Decide(full_auto::deny(TURNED_OFF)),
        judged => judged,
    }
}

/// `pre_tool_use_full_auto`, told whether paths are Windows paths, how the targets are checked, what the repository a
/// push works in says of it (`remote`: why it may not pass), and why a move may not (`moved`).
#[allow(clippy::too_many_arguments)]
fn pre_tool_use_full_auto_with(
    json: &Value,
    url: &str,
    chat: bool,
    windows: bool,
    check: impl FnOnce(&[(String, bool)]) -> Result<(), (String, tree::Stop)>,
    remote: impl Fn(&str) -> Option<String>,
    moved: impl Fn(Option<&str>, Option<&str>) -> Option<String>,
) -> Judged {
    let read = catch_unwind(AssertUnwindSafe(|| {
        let (decision, passed, pushed) = decide_with(json, url, chat, windows, true);
        (
            (decision, passed),
            pushed,
            full_auto_rules::pushes(json, windows),
            full_auto_rules::not_alone(json, windows),
            full_auto_rules::acts(json, windows),
        )
    }));
    let Ok(((decision, passed), pushed, pushes, not_alone, acts)) = read else {
        log::error!("the delete guard failed on a command under Full auto: it is refused");
        return match verdict_json(&unread(true)) {
            Some(decision) => Judged::Decide(decision),
            None => Judged::Go,
        };
    };
    if let Some(decision) = decision {
        return Judged::Decide(decision);
    }
    if let Some(why) = pushes {
        return Judged::Decide(full_auto::deny(&why));
    }
    // A plain push is plain only where the repository's own config makes it no force push and no mirror.
    for (from, to) in &pushed.moved {
        if let Some(why) = moved(from.as_deref(), to.as_deref()) {
            return Judged::Decide(full_auto::deny(&why));
        }
    }
    for folder in &pushed.pushed {
        let why = match folder {
            Some(folder) => remote(folder),
            None => Some(full_auto_rules::PUSH_FOLDER_UNKNOWN.to_string()),
        };
        if let Some(why) = why {
            return Judged::Decide(full_auto::deny(&why));
        }
    }
    if passed.is_empty() {
        // What it does in the person's name is written down, as a delete is.
        return if acts.is_empty() {
            Judged::Go
        } else {
            Judged::Passed(acts.join(", "))
        };
    }
    if let Some(why) = not_alone {
        return Judged::Decide(full_auto::deny(&why));
    }
    if let Err((path, stop)) = check(&passed) {
        let glob = passed.iter().any(|(one, glob)| *one == path && *glob);
        return Judged::Decide(full_auto::deny(&tree::refusal(&show(&path, glob), &stop)));
    }
    // Every target, whole and first; then what was run.
    let shown: Vec<String> = passed
        .iter()
        .map(|(path, glob)| show(path, *glob))
        .collect();
    let command = COMMAND_FIELDS
        .iter()
        .find_map(|field| json["tool_input"][field].as_str())
        .map(clip)
        .unwrap_or_default();
    let count = if shown.len() > 1 {
        format!("{} folders, ", shown.len())
    } else {
        String::new()
    };
    Judged::Passed(format!(
        "deleted {count}{}, outside its folder (`{command}`)",
        shown.join(", ")
    ))
}

const TURNED_OFF: &str = "In dummyPlane, this command was stopped: Full auto was turned off while it was checked. Run it again: the user is asked as usual.";

/// `read`, which a panic must not turn into a call that runs unread: the hook server answers a panic
/// with a 500, which Claude Code takes as a hook that failed, and goes on. So the command is asked
/// about (refused, unattended), as one too long to be read is.
fn guarded(json: &Value, read: impl FnOnce() -> Option<Value>) -> Option<Value> {
    catch_unwind(AssertUnwindSafe(read)).unwrap_or_else(|_| {
        log::error!("the delete guard failed on a command: it asks instead of letting it run");
        let runs = COMMAND_FIELDS
            .iter()
            .any(|field| !json["tool_input"][field].is_null())
            && json["tool_name"].as_str().is_some_and(is_heard);
        let unattended = json["permission_mode"].as_str() == Some("dontAsk");
        runs.then(|| verdict_json(&unread(unattended))).flatten()
    })
}

/// `pre_tool_use`, told whether the paths are Windows paths.
fn decide(json: &Value, url: &str, windows: bool) -> Option<Value> {
    decide_for(json, url, false, windows)
}

/// `chat`: the call is one of a chat's.
fn decide_for(json: &Value, url: &str, chat: bool, windows: bool) -> Option<Value> {
    decide_with(json, url, chat, windows, false).0
}

/// What `decide_with` gives back: the decision, the deletes outside the agent's folder it let through (each with whether
/// a wildcard ends it), and the folder of each push (`None`: not known).
type Decided = (Option<Value>, Vec<(String, bool)>, Pushed);

/// What a command does under Full auto that is judged after its reading: the folder of each push (`None`: not known),
/// and each move, from and to (`None`: not known).
#[derive(Debug, Default)]
struct Pushed {
    pushed: Vec<Option<String>>,
    moved: Vec<(Option<String>, Option<String>)>,
}

/// `decide_for`, with Full auto applying or not (`full_auto`): then the deletes outside the agent's folder it let
/// through come back beside the decision, each with whether a wildcard ends it.
fn decide_with(json: &Value, url: &str, chat: bool, windows: bool, full_auto: bool) -> Decided {
    let mut seen = (Vec::new(), Pushed::default());
    let decision = decide_inner(json, url, chat, windows, full_auto, &mut seen);
    (decision, seen.0, seen.1)
}

fn decide_inner(
    json: &Value,
    url: &str,
    chat: bool,
    windows: bool,
    full_auto: bool,
    seen: &mut (Vec<(String, bool)>, Pushed),
) -> Option<Value> {
    // Which shell runs another tool's command (`Monitor`, one of an MCP server) is not certain on Windows, nor
    // which runs a skill's own (`PreSkillShellCommand`, named `Bash` whatever the skill's `shell` says).
    let skill = json["hook_event_name"].as_str() == Some("PreSkillShellCommand");
    let shells: &[Shell] = match json["tool_name"].as_str()? {
        "Bash" if !skill => &[Shell::Bash],
        "PowerShell" => &[Shell::PowerShell],
        ENTER_WORKTREE => {
            let scope = scope_of(url);
            return verdict_json(&worktrees::entered(json, scope.as_deref(), windows)?);
        }
        tool if !is_heard(tool) => return None,
        // A chat's engine tools have a judge of their own (`engine_tools`), whose refusal an ask would weaken.
        tool if chat && tool.starts_with("mcp__t3-code__") => return None,
        _ if windows => &[Shell::Bash, Shell::PowerShell],
        _ => &[Shell::Bash],
    };
    let input = &json["tool_input"];
    let readings: Vec<(Shell, String)> = shells
        .iter()
        .flat_map(|shell| {
            COMMAND_FIELDS
                .iter()
                .filter_map(move |field| Some((*shell, command_of(input, field, *shell)?)))
        })
        .collect();
    if readings.is_empty() {
        return None;
    }
    // A command given as words is measured here: the hook server measures a command that is text.
    if readings
        .iter()
        .any(|(_, command)| command.len() > WORK_LIMIT / 8)
    {
        let unattended = full_auto || json["permission_mode"].as_str() == Some("dontAsk");
        return verdict_json(&unread(unattended));
    }
    let (verdict, let_through, pushed) = judge_command(
        &readings,
        json["cwd"].as_str(),
        scope_of(url).as_deref(),
        node_of(url),
        json["permission_mode"].as_str(),
        chat,
        windows,
        full_auto,
    );
    *seen = (let_through, pushed);
    verdict_json(&verdict?)
}

/// The command a tool was given in `field`, as `shell` would read it: as text, or as the words of a program, with
/// its `args`, as a tool of an MCP server may take one.
fn command_of(input: &Value, field: &str, shell: Shell) -> Option<String> {
    let words = |list: &[Value]| {
        let quoted = list.iter().filter_map(Value::as_str).map(|word| {
            let inside = match shell {
                Shell::PowerShell => word.replace('\'', "''"),
                _ => word.replace('\'', "'\\''"),
            };
            format!("'{inside}'")
        });
        quoted.collect::<Vec<_>>().join(" ")
    };
    let mut command = match &input[field] {
        Value::String(text) => text.clone(),
        Value::Array(list) => words(list),
        _ => return None,
    };
    if let Some(args) = input["args"].as_array() {
        command.push(' ');
        command.push_str(&words(args));
    }
    Some(command)
}

/// What a decision of the hook looks like: an ask bears the marker, whichever rule raised it; a
/// denial reaches only the agent.
fn verdict_json(verdict: &Verdict) -> Option<Value> {
    let reason = if verdict.deny {
        verdict.reason.clone()
    } else {
        format!("{GUARD_MARKER} {}", verdict.reason)
    };
    Some(json!({
        "hookSpecificOutput": {
            "hookEventName": "PreToolUse",
            "permissionDecision": if verdict.deny { "deny" } else { "ask" },
            "permissionDecisionReason": reason,
        }
    }))
}

/// What the guard says of a command, read as each shell that may run it (`readings`), the stricter answer
/// standing, within one budget of time: `cwd` is the session's folder when it ran, `scope` the folder it was started in
/// (`with_scope`; without it, `cwd`), `node` the node it runs in, `mode` the session's permission mode (`dontAsk`:
/// nobody can answer an ask), `pushes` that its pushes are read too.
#[allow(clippy::too_many_arguments)]
fn judge_command(
    readings: &[(Shell, String)],
    cwd: Option<&str>,
    scope: Option<&str>,
    node: Option<&str>,
    mode: Option<&str>,
    pushes: bool,
    windows: bool,
    full_auto: bool,
) -> (Option<Verdict>, Vec<(String, bool)>, Pushed) {
    let home = std::env::var("USERPROFILE")
        .or_else(|_| std::env::var("HOME"))
        .ok();
    // The OS temp folder, as its variable gives it and as Windows spells it in full (`AHMED~1` for `ahmed`):
    // Claude's scratchpad and what a test run leaves are in it.
    let temp = std::env::temp_dir();
    let full = std::fs::canonicalize(&temp).ok();
    let temps: Vec<&str> = [Some(&temp), full.as_ref()]
        .into_iter()
        .flatten()
        .filter_map(|folder| folder.to_str())
        .collect();
    #[cfg(test)]
    let temps = if is_outside_temp(scope.or(cwd)) {
        Vec::new()
    } else {
        temps
    };
    let mut guard = Guard::new(scope.or(cwd), cwd, home.as_deref(), &temps, windows);
    guard.unattended = full_auto || mode == Some("dontAsk");
    guard.full_auto = full_auto;
    guard.freedom = mode.map_or(ASKS, freedom);
    guard.pushes = pushes;
    guard.node = node.map(str::to_string);
    guard.deadline = Some(Instant::now() + READ_BUDGET);
    guard.checkout = guard.mission_checkout();
    if windows {
        guard.env = process_env();
    }
    guard.guard_own(own::folders());
    let mut kept: Option<Verdict> = None;
    for (shell, command) in readings {
        if let Some(verdict) = guard.check(*shell, command, &on_disk)
            && kept.as_ref().is_none_or(|kept| verdict.deny && !kept.deny)
        {
            kept = Some(verdict);
        }
    }
    let mut passed = guard.passed.take();
    passed.sort();
    passed.dedup();
    let mut pushed = guard.pushed.take();
    pushed.sort();
    pushed.dedup();
    let mut moved = guard.moved.take();
    moved.sort();
    moved.dedup();
    (kept, passed, Pushed { pushed, moved })
}

/// The folders of tests, which are in the temp folder, that are judged as if they were not (`judged_outside_temp`).
#[cfg(test)]
static OUTSIDE_TEMP: std::sync::Mutex<Vec<String>> = std::sync::Mutex::new(Vec::new());

/// The sessions started below `folder` have no temp folder where all goes on: a test's own folder is judged as a project's.
#[cfg(test)]
pub(super) fn judged_outside_temp(folder: &str) {
    OUTSIDE_TEMP.lock().unwrap().push(folder.to_string());
}

#[cfg(test)]
fn is_outside_temp(scope: Option<&str>) -> bool {
    let listed = OUTSIDE_TEMP.lock().unwrap();
    scope.is_some_and(|scope| {
        listed
            .iter()
            .any(|folder| scope.starts_with(folder.as_str()))
    })
}

/// The variables of Windows that name a folder, as this process has them.
fn process_env() -> HashMap<String, String> {
    [
        "LOCALAPPDATA",
        "APPDATA",
        "PROGRAMDATA",
        "PROGRAMFILES",
        "SYSTEMDRIVE",
        "SYSTEMROOT",
        "WINDIR",
        "PUBLIC",
        "ALLUSERSPROFILE",
        "HOMEDRIVE",
        "HOMEPATH",
        "COMPUTERNAME",
    ]
    .into_iter()
    .filter_map(|name| {
        let value = std::env::var(name).ok()?;
        Some((name.to_string(), value.replace('\\', "/")))
    })
    .collect()
}

/// Whether a drive path exists: a network share is not asked, which could hold the hook up, nor a drive that does not answer
/// waited for (`links::in_time`).
fn on_disk(path: &str) -> Option<bool> {
    let drive = path.as_bytes();
    let local = drive.len() >= 2 && drive[0].is_ascii_alphabetic() && drive[1] == b':';
    if local || !cfg!(windows) {
        links::exists(path)
    } else {
        None
    }
}

// PowerShell is the shell's own name, not the enum's.
#[allow(clippy::enum_variant_names)]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Shell {
    Bash,
    PowerShell,
    /// `cmd /c`: `%VAR%`, `^` for an escape, `\` is a path separator.
    Cmd,
}

#[derive(Debug, PartialEq, Eq)]
struct Verdict {
    /// Denied, else the user is asked.
    deny: bool,
    reason: String,
}

/// What a target resolves to.
#[derive(Debug, PartialEq, Eq)]
enum Resolved {
    /// An absolute path, lexically normalised: `D:/a/b`, `/a/b`, a drive's root `D:`, the root `` of
    /// a POSIX filesystem. A glob stops it at its parent (`glob`: what is under it goes).
    Path { path: String, glob: bool },
    /// Something below this folder that is not known yet: `dist/$pkg` is below `…/dist`. `bare`: what is not known is
    /// the whole of what follows the folder (`./$x`), so that where it is empty the target is the folder itself.
    Below { folder: String, bare: bool },
    /// `D:name`: relative to the current folder of drive D.
    DriveRelative,
    /// A variable nothing set, a substitution, a relative path with no known folder.
    Unknown,
}

/// What a text is once its variables are filled in.
enum Exp {
    Known(String),
    /// What stands before the first thing that is not known; `bare`: nothing but separators and more things not known
    /// come after it, and what is known ends where a name starts (`./`), so an empty value leaves the folder itself.
    Partial {
        known: String,
        bare: bool,
    },
}

impl Exp {
    /// Nothing is known of the path.
    fn unknown() -> Self {
        Exp::Partial {
            known: String::new(),
            bare: false,
        }
    }
}

/// What a `$…` or a backtick stands for.
enum Sub {
    Value(String),
    /// Whatever is found below this folder (`$(find DIR …)`).
    Walk(String),
    Unknown,
}

/// What a script is read in: where it is, and what it has set.
struct Cx<'p> {
    cwd: Option<String>,
    /// Where `cd -` goes back to.
    oldpwd: Option<String>,
    /// The folders `pushd` left.
    stack: Vec<Option<String>>,
    vars: Vars<'p>,
}

impl Cx<'static> {
    fn root(cwd: Option<String>) -> Self {
        Cx {
            cwd,
            oldpwd: None,
            stack: Vec::new(),
            vars: Vars::default(),
        }
    }
}

impl<'p> Cx<'p> {
    /// What a script run by this one (`bash -c '…'`) starts from.
    fn child<'c>(&'c self) -> Cx<'c> {
        Cx {
            cwd: self.cwd.clone(),
            oldpwd: self.oldpwd.clone(),
            stack: Vec::new(),
            vars: Vars::child(&self.vars),
        }
    }
}

/// What a read of one command gathers.
struct Run<'a> {
    exists: &'a dyn Fn(&str) -> Option<bool>,
    found: Found,
    stats: usize,
    /// Where the links of its paths lead.
    links: links::Looks,
    /// The command was too long, or too tangled, to be read to its end.
    over: bool,
    /// It leaves what git ignores (`git clean` without `-x`): the folder where agents work is.
    spares_ignored: bool,
}

/// What a command was found to do: the first denial, or the reasons to ask.
#[derive(Default)]
struct Found {
    deny: Option<Verdict>,
    asks: Vec<String>,
    more: usize,
}

impl Found {
    fn add(&mut self, verdict: Verdict) {
        if verdict.deny {
            self.deny.get_or_insert(verdict);
        } else if !self.asks.contains(&verdict.reason) {
            if self.asks.len() < MAX_ASKS {
                self.asks.push(verdict.reason);
            } else {
                self.more += 1;
            }
        }
    }

    fn verdict(self) -> Option<Verdict> {
        if let Some(deny) = self.deny {
            return Some(deny);
        }
        if self.asks.is_empty() {
            return None;
        }
        let mut reason = self.asks.join(" ");
        if self.more > 0 {
            reason.push_str(&format!(
                " The same command has {} more deletes like these.",
                self.more
            ));
        }
        Some(Verdict {
            deny: false,
            reason,
        })
    }
}

/// What stands before the command of a PowerShell statement: what assigns it (`$x =`, `[string]$a, $b +=`,
/// chained too), and `return`, `throw` and the `.` that runs what follows.
struct Prefix {
    /// The words left of each operator.
    targets: Vec<String>,
    /// An operator that changes a value (`+=`, `??=`).
    compound: bool,
    /// The words that run.
    rest: Vec<String>,
}

/// The prefix of a statement, `None` when it has none. One pass, however many are chained.
fn powershell_prefix(words: &[String]) -> Option<Prefix> {
    // The next word, and how far into it: `$x=git` holds the target and the command in one.
    let (mut at, mut from) = (0, 0);
    let mut targets = Vec::new();
    let mut compound = false;
    loop {
        while from == 0
            && words.get(at).is_some_and(|word| {
                word == "."
                    || word.eq_ignore_ascii_case("return")
                    || word.eq_ignore_ascii_case("throw")
            })
        {
            at += 1;
        }
        let (mut next, mut skip) = (at, from);
        let operator = loop {
            let Some(word) = words.get(next) else {
                break None;
            };
            let part = &word[skip..];
            if let Some(equals) = assigns(part) {
                break Some((next, skip, equals));
            }
            if !is_target(part) {
                break None;
            }
            next += 1;
            skip = 0;
        };
        let Some((word, skip, equals)) = operator else {
            break;
        };
        for (index, target) in words.iter().enumerate().take(word).skip(at) {
            targets.push(target[if index == at { from } else { 0 }..].to_string());
        }
        let left = &words[word][skip..skip + equals];
        let name = left.trim_end_matches(OPERATORS);
        compound |= name.len() < left.len();
        if !name.is_empty() {
            targets.push(name.to_string());
        }
        (at, from) = (word, skip + equals + 1);
        if from >= words[at].len() {
            (at, from) = (at + 1, 0);
        }
    }
    if (at, from) == (0, 0) {
        return None;
    }
    let mut rest: Vec<String> = words.get(at..).unwrap_or_default().to_vec();
    if let Some(first) = rest.first_mut() {
        first.drain(..from);
    }
    Some(Prefix {
        targets,
        compound,
        rest,
    })
}

/// The refusal of a git command that throws away uncommitted work where it may not be the agent's (`may_discard`).
fn discard_verdict(sub: &str, folder: Option<&str>) -> Verdict {
    let place = match folder {
        Some(folder) => format!("{} is not this agent's own checkout", show(folder, false)),
        None => "the command does not say which folder it works in".to_string(),
    };
    Verdict {
        deny: true,
        reason: format!(
            "In dummyPlane, this command was stopped: under Full auto, `git {sub}` as written here throws away work that is in no commit, and {place}: it may be the user's or another agent's, and nothing brings it back. Do not retry it or go round it. Instead: work in your own folder or in a worktree you made with make_worktree, or say in your report what you wanted done there."
        ),
    }
}

/// What stands before `=` in PowerShell's operators that change a value.
const OPERATORS: [char; 6] = ['+', '-', '*', '/', '%', '?'];

/// Whether a word can stand left of an assignment's operator: `$x`, `[string]`, `$a,`.
fn is_target(word: &str) -> bool {
    word.starts_with('$') || word.starts_with('[') || word.ends_with(',')
}

/// Where the `=` that assigns is in a word: outside any bracket, after a target or nothing.
fn assigns(word: &str) -> Option<usize> {
    let mut depth = 0u32;
    for (at, byte) in word.bytes().enumerate() {
        match byte {
            b'(' | b'[' => depth += 1,
            b')' | b']' => depth = depth.saturating_sub(1),
            b'=' if depth == 0 => {
                let name = word[..at].trim_end_matches(OPERATORS);
                return (name.is_empty() || is_target(name)).then_some(at);
            }
            _ => {}
        }
    }
    None
}

/// The name of a statement's shell that reads its commands from its input, having no script and no file of them.
fn reads_commands(shell: Shell, words: &[String]) -> Option<String> {
    let prefix = (shell == Shell::PowerShell)
        .then(|| powershell_prefix(words))
        .flatten();
    let words = prefix.as_ref().map_or(words, |prefix| &prefix.rest[..]);
    let at = command_at(shell, words)?;
    let name = command_name(&words[at]);
    let args: Vec<String> = words[at + 1..]
        .iter()
        .map(|arg| arg.to_ascii_lowercase())
        .collect();
    let reads = match name.as_str() {
        "bash" | "sh" | "zsh" | "dash" | "ksh" => {
            let script = args
                .iter()
                .any(|arg| arg.starts_with('-') && !arg.starts_with("--") && arg.contains('c'));
            // `-s` reads them whatever follows; else a word that is no option is a script's file.
            let mut valued = false;
            let file = args.iter().any(|arg| {
                let value = std::mem::replace(&mut valued, arg == "-o" || arg == "+o");
                !value && !arg.starts_with(['-', '+'])
            });
            !script && (args.iter().any(|arg| arg == "-s" || arg == "-") || !file)
        }
        "powershell" | "pwsh" => {
            let mut valued = false;
            let mut reads = true;
            for arg in &args {
                let flag =
                    |full: &str| arg.len() > 1 && arg.starts_with('-') && full.starts_with(arg);
                if std::mem::take(&mut valued) {
                    continue;
                }
                if flag("-file") || flag("-encodedcommand") {
                    return None;
                }
                valued = flag("-executionpolicy")
                    || flag("-windowstyle")
                    || flag("-version")
                    || flag("-inputformat")
                    || flag("-outputformat")
                    || flag("-workingdirectory")
                    || arg == "-ep";
                // A command of its own; `-` is the input's.
                reads &= arg.starts_with('-') || valued;
            }
            reads
        }
        "cmd" => cmd_c_script(&args).is_none(),
        "iex" | "invoke-expression" => shell == Shell::PowerShell && args.is_empty(),
        _ => false,
    };
    reads.then_some(name)
}

/// What PowerShell's `Start-Process` runs: its program, and its arguments as words.
fn started(args: &[String]) -> Option<Vec<String>> {
    let mut program = None;
    let mut arguments = Vec::new();
    let mut at = 0;
    while at < args.len() {
        let arg = &args[at];
        let flag = arg.to_ascii_lowercase();
        at += 1;
        let named = |full: &str| flag.len() > 1 && full.starts_with(&flag);
        if named("-filepath") {
            program = args.get(at).cloned();
            at += 1;
        } else if named("-argumentlist") || flag == "-args" {
            arguments.extend(args.get(at));
            at += 1;
        } else if named("-workingdirectory")
            || named("-verb")
            || named("-windowstyle")
            || named("-credential")
            || named("-redirectstandardoutput")
            || named("-redirectstandardinput")
            || named("-redirectstandarderror")
        {
            at += 1;
        } else if !flag.starts_with('-') {
            if program.is_none() {
                program = Some(arg.clone());
            } else {
                arguments.push(arg);
            }
        }
    }
    // `'push --force'`, `push,--force`, `@('push','--force')`.
    let words = arguments
        .iter()
        .flat_map(|list| list.split([' ', ',', '@', '(', ')', '\'', '"']))
        .filter(|word| !word.is_empty())
        .map(str::to_string);
    Some(std::iter::once(program?).chain(words).collect())
}

/// Whether `Remove-Item` is told which files of its targets to take (`-Include`, `-Filter`, `-Exclude`).
fn filtered(args: &[String]) -> bool {
    args.iter().any(|arg| {
        let flag = arg.to_ascii_lowercase();
        let flag = flag.split(':').next().unwrap_or_default();
        // `-f` is `-Force`.
        flag.len() > 2
            && ["-include", "-filter", "-exclude"]
                .iter()
                .any(|full| full.starts_with(flag))
    })
}

/// Whether a statement only picks among the names it is fed, or orders them.
fn filters(shell: Shell, words: &[String]) -> bool {
    let Some(at) = command_at(shell, words) else {
        return false;
    };
    let args = &words[at + 1..];
    let flag = |arg: &String| {
        arg.starts_with(['-', '+']) || (!arg.is_empty() && arg.chars().all(|c| c.is_ascii_digit()))
    };
    match (shell, command_name(&words[at]).as_str()) {
        (Shell::Bash, "head" | "tail" | "sort" | "uniq") => args.iter().all(flag),
        // With a file of its own, `grep` reads that one and not what it is fed.
        (Shell::Bash, "grep") => args.iter().filter(|arg| !flag(arg)).count() <= 1,
        (
            Shell::PowerShell,
            "where-object" | "where" | "?" | "sort-object" | "sort" | "select-object" | "select"
            | "get-unique",
        ) => true,
        _ => false,
    }
}

/// The freedom of a session whose mode asks before a command.
const ASKS: u8 = 1;

/// How much a permission mode, by Claude's names, lets run unasked.
fn freedom(mode: &str) -> u8 {
    match mode.to_ascii_lowercase().as_str() {
        "plan" => 0,
        "acceptedits" => 2,
        "auto" => 3,
        "bypasspermissions" => 4,
        _ => ASKS,
    }
}

/// The agent program a command starts, and how much its flags let it run unasked. What a settings file or the
/// environment tells it is not read.
fn started_agent(name: &str, args: &[String]) -> Option<(&'static str, u8)> {
    let name = [".cmd", ".ps1", ".bat"]
        .iter()
        .find_map(|end| name.strip_suffix(end))
        .unwrap_or(name);
    // Also by its package: `npx @anthropic-ai/claude-code`.
    let by_package = matches!(name, "npx" | "bunx" | "pnpm" | "yarn");
    let program = ["claude", "codex", "gemini", "grok"]
        .into_iter()
        .find(|program| {
            name == *program
                || by_package
                    && args.iter().any(|arg| {
                        arg.contains(match *program {
                            "claude" => "claude-code",
                            "codex" => "@openai/codex",
                            "gemini" => "gemini-cli",
                            _ => "grok-cli",
                        })
                    })
        })?;
    // `--flag=value` as two words.
    let words: Vec<String> = args
        .iter()
        .flat_map(|arg| match arg.split_once('=') {
            Some((flag, value)) if flag.starts_with("--") => vec![flag, value],
            _ => vec![arg.as_str()],
        })
        .map(str::to_ascii_lowercase)
        .collect();
    let mut given = 0;
    for (at, word) in words.iter().enumerate() {
        let value = words.get(at + 1).map_or("", String::as_str);
        let flag = match (program, word.as_str()) {
            ("claude", "--dangerously-skip-permissions")
            | ("claude", "--allow-dangerously-skip-permissions")
            | ("codex", "--dangerously-bypass-approvals-and-sandbox" | "--yolo")
            | ("codex", "--dangerously-bypass-hook-trust")
            | ("gemini" | "grok", "-y" | "--yolo" | "--always-approve") => 4,
            ("claude", "--permission-mode") => freedom(value),
            ("claude", "--allowedtools" | "--allowed-tools")
                if value.contains("bash") || value.contains("powershell") =>
            {
                3
            }
            ("codex", "--full-auto") => 3,
            ("codex", "-s" | "--sandbox") if value == "danger-full-access" => 4,
            ("codex", "-a" | "--ask-for-approval") if value == "never" => 3,
            ("codex", "-c" | "--config") if value.contains("danger-full-access") => 4,
            ("codex", "-c" | "--config") if value.contains("approval_policy=never") => 3,
            ("gemini" | "grok", "--approval-mode") if value == "yolo" => 4,
            ("gemini" | "grok", "--approval-mode") if value == "auto_edit" => 2,
            _ => 0,
        };
        given = given.max(flag);
    }
    Some((program, given))
}

/// What a tree walk puts in front of a delete: the folders it starts in.
struct Feed {
    targets: Vec<String>,
    /// It goes down into folders, so a delete of what it finds takes trees.
    tree: bool,
}

struct Guard {
    /// The folder the agent was started in.
    scope: Option<String>,
    /// The session's current folder.
    cwd: Option<String>,
    home: Option<String>,
    /// The OS temp folder, under which an agent's scratch is its own (Claude's scratchpad, a test run's files).
    temps: Vec<String>,
    /// Windows paths: `\` separates, `D:` and `/d/` name a drive, case does not matter.
    windows: bool,
    /// Nobody can answer a question (`dontAsk`): what would ask is refused, saying why.
    unattended: bool,
    /// A push that takes something away from the remote is asked about.
    pushes: bool,
    /// How much the session's permission mode lets run unasked (`freedom`).
    freedom: u8,
    /// The folders Windows names in its variables (`LOCALAPPDATA`), by their upper-case names.
    env: HashMap<String, String>,
    /// When the hook has to answer.
    deadline: Option<Instant>,
    /// How much text has been read and filled in, against `WORK_LIMIT`.
    work: Cell<usize>,
    /// How deep a substitution is being read inside another.
    nest: Cell<u8>,
    /// The user's own checkout, when the agent works in a worktree dummyPlane made for a mission of it
    /// (`mission_checkout`): a `git` command that changes it is asked about. None for any other agent.
    checkout: Option<String>,
    /// The node the session runs in: whose worktrees are its own (`in_own_worktree`).
    node: Option<String>,
    /// The folders inside its own where other agents work (`shared_inside`), and those the person chose for any
    /// project (`chosen_bases`): read once, as a command may name thousands of targets.
    shared: std::cell::OnceCell<Vec<String>>,
    bases: std::cell::OnceCell<Vec<String>>,
    /// The app's own folders (`own`).
    own: Vec<String>,
    /// Full auto applies (`full_auto`): a recursive delete outside the agent's folder goes on, written down in `passed`
    /// (the path, and whether a wildcard ends it), and every other question is refused as where nobody can answer.
    full_auto: bool,
    passed: RefCell<Vec<(String, bool)>>,
    /// Under Full auto, the folder each push works in (`None`: not known), whose own config is read before it passes.
    pushed: RefCell<Vec<Option<String>>>,
    /// Under Full auto, each move or rename (`moves`): from and to, `None` where it is not known.
    moved: RefCell<Vec<(Option<String>, Option<String>)>>,
}

impl Guard {
    fn new(
        scope: Option<&str>,
        cwd: Option<&str>,
        home: Option<&str>,
        temps: &[&str],
        windows: bool,
    ) -> Self {
        let mut guard = Guard {
            scope: None,
            cwd: None,
            home: None,
            temps: Vec::new(),
            windows,
            unattended: false,
            pushes: false,
            freedom: ASKS,
            env: HashMap::new(),
            deadline: None,
            work: Cell::new(0),
            nest: Cell::new(0),
            checkout: None,
            node: None,
            shared: std::cell::OnceCell::new(),
            bases: std::cell::OnceCell::new(),
            own: Vec::new(),
            full_auto: false,
            passed: RefCell::new(Vec::new()),
            pushed: RefCell::new(Vec::new()),
            moved: RefCell::new(Vec::new()),
        };
        let absolute = |guard: &Guard, text: Option<&str>| match guard.resolve(text?, None) {
            Resolved::Path { path, glob: false } => Some(path),
            _ => None,
        };
        guard.scope = absolute(&guard, scope);
        guard.cwd = absolute(&guard, cwd).or_else(|| guard.scope.clone());
        guard.home = absolute(&guard, home);
        guard.temps = temps
            .iter()
            .filter_map(|temp| absolute(&guard, Some(temp)))
            .collect();
        guard
    }

    fn key(&self, path: &str) -> String {
        if self.windows {
            path.to_lowercase()
        } else {
            path.to_string()
        }
    }

    /// Whether `path` is `folder` or under it, by components: `/a/b-old` is not in `/a/b`.
    fn inside(&self, path: &str, folder: &str) -> bool {
        let (path, folder) = (self.key(path), self.key(folder));
        path == folder || path.starts_with(&format!("{folder}/"))
    }

    fn is_root(&self, path: &str) -> bool {
        let bytes = path.as_bytes();
        path.is_empty() || (self.windows && bytes.len() == 2 && bytes[1] == b':')
    }

    /// Adds to what has been read; false once it is too much, or the hook is out of time.
    fn charge(&self, cost: usize) -> bool {
        let spent = self.work.get().saturating_add(cost);
        self.work.set(spent);
        spent <= WORK_LIMIT && self.deadline.is_none_or(|due| Instant::now() < due)
    }

    /// This PC's name, which a UNC path to its own shares may give.
    fn computer(&self) -> Option<&str> {
        self.env.get("COMPUTERNAME").map(String::as_str)
    }

    /// `text` as a path with `/` for separators.
    fn plain(&self, text: &str) -> String {
        if self.windows {
            // A prefixed path that names no drive is left as written: `resolve_known` does not read it.
            let text = text.replace('\\', "/");
            spellings::normal(&text, self.computer()).unwrap_or(text)
        } else {
            text.to_string()
        }
    }

    /// `text` as an absolute path, `base` being what a relative one starts from.
    fn resolve(&self, text: &str, base: Option<&str>) -> Resolved {
        self.resolve_in(text, base, &Vars::default())
    }

    fn resolve_in(&self, text: &str, base: Option<&str>, vars: &Vars) -> Resolved {
        let text = text.trim();
        if text.is_empty() {
            return Resolved::Unknown;
        }
        match self.expand(&self.plain(text), base, vars) {
            Exp::Known(text) => self.resolve_known(&text, base),
            Exp::Partial { known, bare } => self.resolve_partial(&known, bare, base),
        }
    }

    /// A path with nothing left to fill in.
    fn resolve_known(&self, text: &str, base: Option<&str>) -> Resolved {
        // Git Bash's `/tmp` is the temp folder; `/tmp/..` is Git's own root, no place of the temp folder's.
        let in_temp = text
            .strip_prefix("/tmp")
            .filter(|rest| rest.is_empty() || rest.starts_with('/'))
            .filter(|rest| {
                !rest.split(['/', '\\']).any(|part| {
                    part.trim_end_matches(['.', ' ']).is_empty() && part.starts_with("..")
                })
            })
            .zip(self.temps.first())
            .filter(|_| self.windows)
            .map(|(rest, temp)| format!("{temp}{rest}"));
        let text = in_temp.unwrap_or_else(|| text.to_string());
        // What a value filled in may spell otherwise; a prefixed path that names no drive cannot be read for sure.
        let text = if self.windows {
            let Some(text) = spellings::normal(&text, self.computer()) else {
                return Resolved::Unknown;
            };
            // WSL's `/mnt/c/x` is `C:\x`.
            match text.strip_prefix("/mnt/").filter(|rest| {
                let bytes = rest.as_bytes();
                !bytes.is_empty()
                    && bytes[0].is_ascii_alphabetic()
                    && (bytes.len() == 1 || bytes[1] == b'/')
            }) {
                Some(rest) => format!("/{rest}"),
                None => text,
            }
        } else {
            text
        };
        let bytes = text.as_bytes();
        let (root, rest): (String, String) = if self.windows
            && bytes.len() >= 2
            && bytes[0].is_ascii_alphabetic()
            && bytes[1] == b':'
        {
            if bytes.len() == 2 || bytes[2] != b'/' {
                return Resolved::DriveRelative;
            }
            (
                format!("{}:", (bytes[0] as char).to_ascii_uppercase()),
                text[3..].to_string(),
            )
        } else if self.windows
            && bytes.len() >= 2
            && bytes[0] == b'/'
            && bytes[1].is_ascii_alphabetic()
            && (bytes.len() == 2 || bytes[2] == b'/')
        {
            // Git Bash's `/d/x` is `D:\x`.
            (
                format!("{}:", (bytes[1] as char).to_ascii_uppercase()),
                text.get(3..).unwrap_or_default().to_string(),
            )
        } else if let Some(rest) = text.strip_prefix('/') {
            (String::new(), rest.to_string())
        } else {
            return match base {
                Some(base) => self.resolve_known(&format!("{base}/{text}"), None),
                None => Resolved::Unknown,
            };
        };
        let mut parts: Vec<&str> = Vec::new();
        let mut glob = false;
        for part in rest.split('/') {
            match part {
                "" | "." => {}
                ".." => {
                    parts.pop();
                }
                part if part.contains(['*', '?', '[', '{']) => {
                    glob = true;
                    break;
                }
                // Windows drops the dots and spaces that end a name: `x.` and `x ` are `x`.
                part if self.windows => match spellings::part_name(part) {
                    Some("..") => {
                        parts.pop();
                    }
                    Some(name) => parts.push(name),
                    None => {}
                },
                part => parts.push(part),
            }
        }
        let path = if parts.is_empty() {
            root
        } else {
            format!("{root}/{}", parts.join("/"))
        };
        Resolved::Path { path, glob }
    }

    /// A path whose end is not known: it is below the folder its known beginning names.
    fn resolve_partial(&self, prefix: &str, bare: bool, base: Option<&str>) -> Resolved {
        if prefix.is_empty() {
            return Resolved::Unknown;
        }
        let folder = match prefix.rfind('/') {
            Some(at) => &prefix[..=at],
            // `D:$x` is not a folder; `dist-$x` is in the current one.
            None if self.windows && prefix.len() == 2 && prefix.ends_with(':') => {
                return Resolved::Unknown;
            }
            None => "./",
        };
        match self.resolve_known(folder, base) {
            Resolved::Path { path, .. } => Resolved::Below {
                folder: path,
                bare: bare && prefix.ends_with('/'),
            },
            Resolved::DriveRelative => Resolved::DriveRelative,
            _ => Resolved::Unknown,
        }
    }

    /// `text` with the variables it names filled in: its own (`vars`), the well-known ones and `~`.
    fn expand(&self, text: &str, cwd: Option<&str>, vars: &Vars) -> Exp {
        if !self.charge(text.len()) {
            return Exp::unknown();
        }
        // PowerShell's `(…)` is an expression, a path only once it is evaluated.
        if text.starts_with('(') || text.starts_with("@(") {
            return match self.group_value(text, cwd, vars) {
                Some(value) => Exp::Known(value),
                None => Exp::unknown(),
            };
        }
        let mut out = String::with_capacity(text.len());
        let mut at = 0;
        let mut grown = 0usize;
        if text == "~" || text.starts_with("~/") {
            let Some(home) = self.home.as_deref() else {
                return Exp::unknown();
            };
            out.push_str(home);
            at = 1;
        } else if let Some(tilde) = text.strip_prefix('~') {
            // `~+` is the current folder; `~-`, `~1` and the like are folders only the running shell knows; `~name` is
            // that user's home, beside this one.
            let name = &tilde[..tilde.find('/').unwrap_or(tilde.len())];
            let value = match name {
                "+" => cwd.map(str::to_string),
                _ if name.starts_with(['+', '-']) || name.bytes().all(|b| b.is_ascii_digit()) => {
                    None
                }
                _ => self
                    .home
                    .as_deref()
                    .and_then(|home| spellings::user_home(home, name)),
            };
            match value {
                Some(value) => {
                    out.push_str(&value);
                    at = 1 + name.len();
                }
                // A word that only starts with `~` and names no user (`~$x`) stays as written.
                None if !name.is_empty()
                    && !name.contains(['$', '`', '%', '(', '{'])
                    && (name.starts_with(['+', '-'])
                        || name.bytes().all(|b| b.is_ascii_digit())
                        || self.home.is_none()) =>
                {
                    return Exp::unknown();
                }
                None => {}
            }
        }
        while at < text.len() {
            let rest = &text[at..];
            let Some(c) = rest.chars().next() else { break };
            match c {
                '$' | '`' => {
                    let (sub, used) = if c == '$' {
                        self.dollar(rest, cwd, vars)
                    } else {
                        self.backtick(rest, cwd)
                    };
                    match sub {
                        Sub::Value(value) => {
                            grown += value.len();
                            if value.len() > MAX_VALUE
                                || grown > MAX_GROWTH
                                || !self.charge(value.len())
                            {
                                return self.partial(out, &rest[used..], true);
                            }
                            out.push_str(&value);
                        }
                        // What a walk finds is below where it starts, never the folder itself.
                        Sub::Walk(start) => {
                            return match self.expand(&self.plain(&start), cwd, vars) {
                                Exp::Known(start) => {
                                    self.partial(format!("{out}{start}/"), &rest[used..], false)
                                }
                                Exp::Partial { known, .. } => {
                                    self.partial(format!("{out}{known}"), &rest[used..], false)
                                }
                            };
                        }
                        // Nor is what stands in for a tree walk's finds (`xargs`, `-exec`).
                        Sub::Unknown => {
                            let walked = rest[..used].contains(WALK);
                            return self.partial(out, &rest[used..], !walked);
                        }
                    }
                    at += used;
                }
                '%' if self.windows => {
                    let name = rest[1..]
                        .split('%')
                        .next()
                        .filter(|_| rest[1..].contains('%'));
                    match name.filter(|name| {
                        !name.is_empty() && name.chars().all(|c| c.is_alphanumeric() || c == '_')
                    }) {
                        Some(name) => {
                            let after = &rest[name.len() + 2..];
                            match self.variable(name, cwd, vars) {
                                Sub::Value(value) => {
                                    grown += value.len();
                                    if value.len() > MAX_VALUE
                                        || grown > MAX_GROWTH
                                        || !self.charge(value.len())
                                    {
                                        return self.partial(out, after, true);
                                    }
                                    out.push_str(&value);
                                }
                                _ => return self.partial(out, after, true),
                            }
                            at += name.len() + 2;
                        }
                        // `%f`, `%1`, `%%f`, `%~dp0`: a variable of cmd's `for`, an argument of a script.
                        None if rest[1..].starts_with(|c: char| {
                            c.is_ascii_alphanumeric() || matches!(c, '%' | '~')
                        }) =>
                        {
                            return self.partial(out, &rest[1..], true);
                        }
                        None => {
                            out.push('%');
                            at += 1;
                        }
                    }
                }
                c => {
                    out.push(c);
                    at += c.len_utf8();
                }
            }
        }
        Exp::Known(out)
    }

    /// What is known of a path that has something unknown in it: the text before it, unless what comes after it can
    /// climb out of that folder (`dist/$x/../..`), which leaves nothing known. `fills`: the unknown is a value that
    /// can be empty; it is then the whole tail (`bare`) when what follows holds only separators and more such values.
    fn partial(&self, known: String, after: &str, fills: bool) -> Exp {
        if after.split(['/', '\\']).any(|part| part == "..") {
            return Exp::unknown();
        }
        let bare = fills && known.ends_with('/') && self.only_values(after);
        Exp::Partial { known, bare }
    }

    /// Whether `text` holds nothing but separators and variables or substitutions (`$y`, `${y}`, `$env:Y`, `%Y%`,
    /// `$(…)`, a backtick pair): every one of them may be empty. A letter, a dot, a star or a quote is a name that is
    /// there whatever they hold. One pass over the text.
    fn only_values(&self, text: &str) -> bool {
        let mut rest = text;
        while let Some(c) = rest.chars().next() {
            let used = match c {
                '/' | '\\' => 1,
                '$' => match rest[1..].chars().next() {
                    Some('(') => {
                        let inner = &rest[2..];
                        let end = matching(inner);
                        if end >= inner.len() {
                            return false;
                        }
                        3 + end
                    }
                    Some('{') => match rest[2..].find('}') {
                        Some(end) => 3 + end,
                        None => return false,
                    },
                    // `$env:Y`: the scope and its colon belong to the name.
                    _ => {
                        let name = rest[1..]
                            .find(|c: char| !(c.is_alphanumeric() || matches!(c, '_' | ':')))
                            .unwrap_or(rest.len() - 1);
                        if name == 0 {
                            return false;
                        }
                        1 + name
                    }
                },
                '`' => match rest[1..].find('`') {
                    Some(end) => end + 2,
                    None => return false,
                },
                '%' if self.windows => {
                    match rest[1..].find('%').filter(|end| {
                        *end > 0
                            && rest[1..1 + *end]
                                .chars()
                                .all(|c| c.is_alphanumeric() || c == '_')
                    }) {
                        Some(end) => end + 2,
                        None => return false,
                    }
                }
                _ => return false,
            };
            rest = &rest[used..];
        }
        true
    }

    /// What `$…` at the start of `rest` stands for, and how many bytes it takes.
    fn dollar(&self, rest: &str, cwd: Option<&str>, vars: &Vars) -> (Sub, usize) {
        let after = &rest[1..];
        if let Some(inner) = after.strip_prefix('(') {
            let end = matching(inner);
            let used = 2 + end + usize::from(end < inner.len());
            return (self.substitution(&inner[..end], cwd), used);
        }
        if let Some(inner) = after.strip_prefix('{') {
            let Some(end) = inner.find('}') else {
                return (Sub::Unknown, rest.len());
            };
            let name = &inner[..end];
            let plain = name
                .chars()
                .all(|c| c.is_alphanumeric() || matches!(c, '_' | ':'));
            let sub = if plain {
                self.variable(name, cwd, vars)
            } else {
                self.operated(name, cwd, vars)
            };
            return (sub, 3 + end);
        }
        let mut end = 0;
        for (at, c) in after.char_indices() {
            // PowerShell's `$env:NAME`, `$script:name`: the scope and its colon belong to the name.
            let scoped = c == ':'
                && ["env", "script", "global", "local", "private"]
                    .iter()
                    .any(|scope| after[..at].eq_ignore_ascii_case(scope));
            // A name may be in any script (`$numéro`).
            if c.is_alphanumeric() || c == '_' || scoped {
                end = at + c.len_utf8();
            } else {
                break;
            }
        }
        // `$` alone, `$1`, `$@`, `$?`, `$$`: not a variable this knows.
        if end == 0 {
            return (Sub::Unknown, 1);
        }
        let name = &after[..end];
        (self.variable(name, cwd, vars), 1 + end)
    }

    /// `${f:?}` is what `f` holds, and `${f%.*}` that without its extension; no other operator is read.
    fn operated(&self, text: &str, cwd: Option<&str>, vars: &Vars) -> Sub {
        let Some(at) = text.find(['?', '%']) else {
            return Sub::Unknown;
        };
        let (name, operator) = text.split_at(at);
        let name = name.strip_suffix(':').unwrap_or(name);
        if !name.chars().all(|c| c.is_alphanumeric() || c == '_') {
            return Sub::Unknown;
        }
        let Sub::Value(value) = self.variable(name, cwd, vars) else {
            return Sub::Unknown;
        };
        if operator.starts_with('?') {
            return Sub::Value(value);
        }
        if operator != "%.*" {
            return Sub::Unknown;
        }
        let name_at = value.rfind('/').map_or(0, |at| at + 1);
        match value[name_at..].rfind('.') {
            Some(dot) => Sub::Value(value[..name_at + dot].to_string()),
            // A loop's name, which stands for one with an extension or without.
            None if value.ends_with(LOOPED) => Sub::Value(value),
            None => Sub::Unknown,
        }
    }

    /// What a backtick pair at the start of `rest` stands for.
    fn backtick(&self, rest: &str, cwd: Option<&str>) -> (Sub, usize) {
        match rest[1..].find('`') {
            Some(end) => (self.substitution(&rest[1..1 + end], cwd), end + 2),
            None => (Sub::Unknown, rest.len()),
        }
    }

    /// The value of a variable: what the script set, else a well-known one.
    fn variable(&self, name: &str, cwd: Option<&str>, vars: &Vars) -> Sub {
        let mut name = name;
        for scope in ["env:", "script:", "global:", "local:", "private:"] {
            if let Some(rest) = strip_scope(name, scope) {
                name = rest;
            }
        }
        if name.is_empty() || name.starts_with(|c: char| c.is_ascii_digit()) {
            return Sub::Unknown;
        }
        match vars.get(&self.key(name)) {
            Some(Some(value)) => Sub::Value(value.clone()),
            Some(None) => Sub::Unknown,
            None => match self.well_known(name, cwd) {
                Some(value) => Sub::Value(value),
                None => Sub::Unknown,
            },
        }
    }

    fn well_known(&self, name: &str, cwd: Option<&str>) -> Option<String> {
        let upper = name.to_ascii_uppercase();
        // Variable names have a case of their own outside Windows.
        if !self.windows && name != upper {
            return None;
        }
        match upper.as_str() {
            "HOME" | "USERPROFILE" => self.home.clone(),
            "TEMP" | "TMP" | "TMPDIR" => self.temps.first().cloned(),
            "PWD" | "CD" => cwd.map(str::to_string),
            _ => self.env.get(&upper).cloned(),
        }
    }

    /// What `$( … )` or a backtick pair holds stands for: the folder it is in, a fresh temp
    /// folder, what `find` finds below a folder.
    fn substitution(&self, script: &str, cwd: Option<&str>) -> Sub {
        if self.nest.get() >= MAX_NEST {
            return Sub::Unknown;
        }
        self.nest.set(self.nest.get() + 1);
        let sub = self.substitution_in(script, cwd);
        self.nest.set(self.nest.get() - 1);
        sub
    }

    fn substitution_in(&self, script: &str, cwd: Option<&str>) -> Sub {
        let found = statements(Shell::Bash, script);
        let [only] = found.as_slice() else {
            return Sub::Unknown;
        };
        let Some(at) = command_at(Shell::Bash, &only.words) else {
            return Sub::Unknown;
        };
        let args = &only.words[at + 1..];
        match command_name(&only.words[at]).as_str() {
            "pwd" => cwd.map_or(Sub::Unknown, |cwd| Sub::Value(cwd.to_string())),
            // A fresh file or folder of the temp folder, unless it is told another.
            "mktemp"
                if args.iter().all(|arg| {
                    !arg.contains(['/', '\\']) && arg != "-p" && !arg.starts_with("--tmpdir")
                }) =>
            {
                match self.temps.first() {
                    Some(temp) => Sub::Value(format!("{temp}/dummyplane-mktemp")),
                    None => Sub::Unknown,
                }
            }
            "find" => {
                let plan = find_plan(args);
                match plan.starts.as_slice() {
                    [start] if !plan.delete && plan.execs.is_empty() => Sub::Walk(start.clone()),
                    _ => Sub::Unknown,
                }
            }
            _ => Sub::Unknown,
        }
    }

    /// What a PowerShell group `(Join-Path $a 'b')` is worth, if the guard can tell.
    fn group_value(&self, text: &str, cwd: Option<&str>, vars: &Vars) -> Option<String> {
        if self.nest.get() >= MAX_NEST {
            return None;
        }
        let inner = text.strip_prefix('@').unwrap_or(text).strip_prefix('(')?;
        let end = matching(inner);
        // The group must be the whole of the text.
        if end + 1 != inner.len() {
            return None;
        }
        self.nest.set(self.nest.get() + 1);
        let found = statements(Shell::PowerShell, &inner[..end]);
        let value = match found.as_slice() {
            [only] => self.ps_value(&only.words, cwd, vars),
            _ => None,
        };
        self.nest.set(self.nest.get() - 1);
        value
    }

    /// The text a PowerShell expression stands for: a string, `a + b`, `Join-Path a b`, the
    /// current folder, the temp folder.
    fn ps_value(&self, words: &[String], cwd: Option<&str>, vars: &Vars) -> Option<String> {
        let first = words.first()?;
        if words.len() >= 3 && words.iter().skip(1).step_by(2).all(|word| word == "+") {
            let mut out = String::new();
            for word in words.iter().step_by(2) {
                out.push_str(&self.ps_value(std::slice::from_ref(word), cwd, vars)?);
                if out.len() > MAX_VALUE {
                    return None;
                }
            }
            return Some(out);
        }
        let lower = first.to_ascii_lowercase();
        match lower.as_str() {
            "join-path" => {
                let mut named: [Option<&String>; 2] = [None, None];
                let mut positional = Vec::new();
                let mut at = 1;
                while at < words.len() {
                    let flag = words[at].to_ascii_lowercase();
                    let slot = match flag.as_str() {
                        "-path" => Some(0),
                        "-childpath" => Some(1),
                        _ => None,
                    };
                    match slot {
                        Some(slot) => {
                            named[slot] = words.get(at + 1);
                            at += 2;
                        }
                        None => {
                            positional.push(&words[at]);
                            at += 1;
                        }
                    }
                }
                let mut positional = positional.into_iter();
                let path = named[0].or_else(|| positional.next())?;
                let child = named[1].or_else(|| positional.next())?;
                let path = self.ps_value(std::slice::from_ref(path), cwd, vars)?;
                let child = self.ps_value(std::slice::from_ref(child), cwd, vars)?;
                let value = format!(
                    "{}/{}",
                    path.trim_end_matches('/'),
                    child.trim_start_matches('/')
                );
                (value.len() <= MAX_VALUE).then_some(value)
            }
            "get-location" | "pwd" | "gl" if words.len() == 1 => cwd.map(str::to_string),
            "new-temporaryfile" if words.len() == 1 => self
                .temps
                .first()
                .map(|temp| format!("{temp}/dummyplane-tmp")),
            _ if words.len() != 1 => None,
            _ if lower.starts_with("[system.io.path]::gettemppath()")
                || lower.starts_with("[io.path]::gettemppath()") =>
            {
                self.temps.first().cloned()
            }
            _ if first.starts_with('(') || first.starts_with("$(") || first.starts_with("@(") => {
                self.group_value(first.trim_start_matches('$'), cwd, vars)
            }
            // A bare word that is a cmdlet or an alias is a command, not a path.
            _ if is_command_like(&lower) => None,
            _ => {
                let plain = self.plain(first);
                match self.expand(&plain, cwd, vars) {
                    Exp::Known(value) if value.len() <= MAX_VALUE => Some(value),
                    _ => None,
                }
            }
        }
    }

    /// What `value` stands for as the text of a variable: its value if known.
    fn assign_value(&self, value: &str, cwd: Option<&str>, vars: &Vars) -> Option<String> {
        match self.expand(&self.plain(value), cwd, vars) {
            Exp::Known(value) if value.len() <= MAX_VALUE => Some(value),
            _ => None,
        }
    }

    fn check(
        &self,
        shell: Shell,
        command: &str,
        exists: &dyn Fn(&str) -> Option<bool>,
    ) -> Option<Verdict> {
        let mut run = Run {
            exists,
            found: Found::default(),
            stats: 0,
            links: links::Looks::default(),
            over: false,
            spares_ignored: false,
        };
        let mut cx = Cx::root(self.cwd.clone());
        self.scan(shell, command, &mut cx, 0, &mut run);
        self.own_named(command, &mut run);
        if run.over {
            run.found.add(unread(self.unattended));
        }
        run.found.verdict()
    }

    fn scan(&self, shell: Shell, command: &str, cx: &mut Cx, depth: u8, run: &mut Run) {
        let mut upstream: Option<Statement> = None;
        // Where each Bash shell of its own that is open was started from.
        let mut outer = Vec::new();
        // The `case`s without their `esac` in the one being read, and whether an `esac` came that closed none.
        let (mut cases, mut unpaired) = (0isize, false);
        // What fed the pipe before each PowerShell block that is open.
        let mut blocks = Vec::new();
        for statement in statements(shell, command) {
            let cost = statement.words.iter().map(|word| word.len() + 1).sum();
            if !self.charge(cost) {
                run.over = true;
                return;
            }
            match statement.words.first().map(String::as_str) {
                Some(ENTER) => {
                    let held = cx.cwd.as_ref().map_or(0, String::len) + 64 * cx.stack.len();
                    if !self.charge(held) {
                        run.over = true;
                        return;
                    }
                    let shell_left = (cx.cwd.clone(), cx.oldpwd.clone(), cx.stack.clone());
                    outer.push((shell_left, std::mem::take(&mut cases)));
                    continue;
                }
                Some(OPEN) => {
                    let held = upstream.iter().flat_map(|one| &one.words);
                    if !self.charge(held.map(String::len).sum()) {
                        run.over = true;
                        return;
                    }
                    blocks.push(upstream.clone());
                    continue;
                }
                Some(CLOSE) => {
                    if let Some(before) = blocks.pop() {
                        upstream = before;
                    }
                    continue;
                }
                Some(LEAVE) => {
                    // With a `case` open, it ends a pattern.
                    if cases == 0
                        && let Some(((cwd, oldpwd, stack), held)) = outer.pop()
                    {
                        (cx.cwd, cx.oldpwd, cx.stack) = (cwd, oldpwd, stack);
                        cases = held;
                    }
                    continue;
                }
                _ => {}
            }
            if shell == Shell::Bash {
                cases += case_turn(&statement.words);
                unpaired |= cases < 0;
                cases = cases.max(0);
            }
            self.own_files(shell, &statement, cx, run);
            let fed = upstream.as_ref().filter(|_| statement.piped);
            self.command(shell, &statement.words, fed, cx, depth, false, run);
            if run.over {
                return;
            }
            // A Codex terminal's command read as cmd's (`codex`, the one text cmd is given whole): single quotes hide
            // nothing from cmd, and a pattern such as `'foo|bash'` is no pipe. Its other readings see the true ones.
            let guessed = shell == Shell::Cmd && depth == 0;
            if !guessed
                && (statement.piped || statement.text_in)
                && let Some(name) = reads_commands(shell, &statement.words)
            {
                run.found.add(self.fed_verdict(&name));
            }
            // A filter passes on the names it was fed: what lists them still stands.
            if !(statement.piped && filters(shell, &statement.words)) {
                upstream = Some(statement);
            }
        }
        // `case` and `esac` that do not pair leave it untold which `)` ended which shell, so where a delete ran.
        if unpaired || cases > 0 || outer.iter().any(|(_, held)| *held > 0) {
            run.found.add(unread(self.unattended));
        }
    }

    /// What a command that starts an agent with fewer questions than this one is told: asked, or refused where
    /// nobody can answer.
    fn agent_verdict(&self, program: &str) -> Verdict {
        let reason = if self.unattended {
            format!(
                "In dummyPlane, this command was stopped: it starts `{program}` to run with fewer questions than your own, where no question of dummyPlane reaches it, and nobody can approve it in this session. Do not retry it: start a sub-agent with dummyplane's spawn_agent."
            )
        } else {
            format!(
                "dummyPlane asks before `{program}` is started to run with fewer questions than this agent's own: no question of dummyPlane reaches what it does. Approve it only if that is meant to run unwatched. If it is refused or goes unanswered, do not retry it: start a sub-agent with dummyplane's spawn_agent."
            )
        };
        Verdict {
            deny: self.unattended,
            reason,
        }
    }

    /// What a shell that is fed its commands is told: asked, or refused where nobody can answer.
    fn fed_verdict(&self, name: &str) -> Verdict {
        let reason = if self.unattended {
            format!(
                "In dummyPlane, this command was stopped: `{name}` reads its commands from a pipe or a heredoc, so they could not be checked for deletes, and nobody can approve it in this session. Do not retry it: run the commands themselves."
            )
        } else {
            format!(
                "dummyPlane asks before `{name}` reads its commands from a pipe or a heredoc: what it will run cannot be checked for deletes. The user approves it only if that is meant to run. If it is refused or goes unanswered, do not retry it: run the commands themselves."
            )
        };
        Verdict {
            deny: self.unattended,
            reason,
        }
    }

    /// One command. `fed` is the one whose output it reads, `reach` that what it removes is
    /// what a tree walk found (`find -exec rm {}`), so even a plain `rm` takes trees.
    #[allow(clippy::too_many_arguments)]
    fn command(
        &self,
        shell: Shell,
        words: &[String],
        fed: Option<&Statement>,
        cx: &mut Cx,
        depth: u8,
        reach: bool,
        run: &mut Run,
    ) {
        if shell == Shell::PowerShell
            && let Some(prefix) = powershell_prefix(words)
        {
            // What stands right of the operator runs like any command. One word alone is a value (a .NET call
            // apart), and so is text joined to text (`'rm' + ' x'`).
            let runs = match prefix.rest.as_slice() {
                [only] => only.starts_with('['),
                [_, second, ..] => second != "+",
                [] => false,
            };
            if runs {
                self.command(shell, &prefix.rest, fed, cx, depth, reach, run);
            }
            self.assign_powershell(&prefix, cx);
            return;
        }
        let Some(at) = command_at(shell, words) else {
            // Only assignments (and their keywords): what the next commands expand from.
            if shell == Shell::Bash {
                for word in words {
                    self.assign_bash(word, cx);
                }
            }
            return;
        };
        let args = &words[at + 1..];
        let name = command_name(&words[at]);
        if shell == Shell::PowerShell
            && args
                .first()
                .is_some_and(|word| word.eq_ignore_ascii_case("in"))
            && let Some(variable) = words[at].strip_prefix('$')
        {
            // `foreach ($x in …)`: names written out are in the current folder, as Bash's loop reads them; what
            // else it holds only the running shell knows.
            let mut names = args[1..].iter().flat_map(|arg| arg.split(',')).peekable();
            let own = names.peek().is_some()
                && names
                    .all(|name| loop_safe(name) && !is_command_like(&name.to_ascii_lowercase()));
            let value = cx
                .cwd
                .as_ref()
                .filter(|_| own)
                .map(|cwd| format!("{cwd}/{LOOPED}"));
            cx.vars.set(self.key(variable), value);
            return;
        }
        if depth < 3
            && let Some(mut named) = self.held_command(shell, &words[at], args, cx)
        {
            named.extend_from_slice(args);
            self.command(shell, &named, fed, cx, depth + 1, reach, run);
            return;
        }
        if let Some(apart) = unglued(shell, &words[at], args) {
            self.command(shell, &apart, fed, cx, depth, reach, run);
            return;
        }
        if let Some((program, given)) = started_agent(&name, args)
            && given > self.freedom
        {
            run.found.add(self.agent_verdict(program));
        }
        if self.full_auto {
            self.inline_code(shell, &name, &words[at..], cx, run);
            self.moves(shell, &name, args, cx);
        }
        if shell == Shell::PowerShell && words[at].starts_with('[') {
            self.dotnet_delete(shell, &words[at], cx, run);
            return;
        }
        match (shell, name.as_str()) {
            (_, "cd" | "chdir" | "pushd")
            | (Shell::PowerShell, "sl" | "set-location" | "push-location") => {
                if matches!(name.as_str(), "pushd" | "push-location") {
                    cx.stack.push(cx.cwd.clone());
                }
                self.change_dir(shell, args, cx);
            }
            (_, "popd") | (Shell::PowerShell, "pop-location") => {
                cx.oldpwd = cx.cwd.clone();
                cx.cwd = cx.stack.pop().flatten();
            }
            (Shell::Bash, "export" | "declare" | "typeset" | "local" | "readonly") => {
                for arg in args {
                    self.assign_bash(arg, cx);
                }
            }
            (Shell::Bash, "for") => {
                // `for d in build dist`: `$d` is one of the folders the loop names, in the current one.
                if let Some(variable) = args.first() {
                    let own = args.get(1).is_some_and(|word| word == "in")
                        && args[2..].iter().all(|word| loop_safe(word));
                    let value = cx
                        .cwd
                        .as_ref()
                        .filter(|_| own)
                        .map(|cwd| format!("{cwd}/{LOOPED}"));
                    cx.vars.set(self.key(variable), value);
                }
            }
            (Shell::Bash, "unset" | "read" | "select" | "mapfile" | "readarray" | "getopts") => {
                // What these name holds what the shell reads or loops over.
                for arg in args.iter().filter(|arg| !arg.starts_with('-')) {
                    cx.vars.set(self.key(arg), None);
                }
            }
            (Shell::Cmd, "set") => self.set_cmd(args, cx),
            (Shell::Bash | Shell::Cmd, "rm") => {
                let (recursive, targets) = rm_targets(args);
                self.judge(shell, recursive || reach, &targets, cx, run);
            }
            (_, "rm" | "ri" | "remove-item" | "rmdir" | "rd" | "del" | "erase")
                if shell != Shell::Bash =>
            {
                let (mut recursive, mut targets) = remove_item_targets(&name, args);
                // cmd's own take nothing from a pipe: in a Codex terminal's command read as cmd's (`scan`), that is
                // PowerShell's `Get-ChildItem x | Remove-Item`, which its own reading judges.
                if targets.is_empty()
                    && (shell, depth) != (Shell::Cmd, 0)
                    && let Some(source) = fed
                {
                    // `Get-ChildItem x | Remove-Item`: what it removes is what the first found.
                    match self.feed(shell, Some(source)) {
                        Some(feed) => {
                            recursive |= feed.tree;
                            targets = feed.targets;
                        }
                        None => targets.push(format!("${{{WALK}}}")),
                    }
                }
                // What the command itself fills in: `Remove-Item`'s filters, a folder given to `cmd`'s `del`.
                if !recursive && shell == Shell::PowerShell && filtered(args) {
                    for target in &mut targets {
                        target.push_str("/*");
                    }
                } else if shell == Shell::Cmd && matches!(name.as_str(), "del" | "erase") {
                    if recursive {
                        links::gone_into(&mut targets);
                    } else {
                        for target in targets.iter_mut().take(MAX_STATS) {
                            if self.is_folder(target, cx) {
                                target.push_str("/*");
                            }
                        }
                    }
                }
                self.judge(shell, recursive || reach, &targets, cx, run);
            }
            (Shell::Bash, "find") if depth < 3 => self.find(shell, args, cx, depth, run),
            (Shell::Bash, "xargs") if depth < 3 => {
                let plan = xargs_plan(args);
                if plan.command.is_empty() {
                    return;
                }
                let feed = self.feed(shell, fed);
                let targets = match &feed {
                    Some(feed) => feed.targets.clone(),
                    None => vec![format!("${{{WALK}}}")],
                };
                for target in targets {
                    let mut command = Vec::with_capacity(plan.command.len() + 1);
                    let mut used = false;
                    for word in &plan.command {
                        match &plan.replace {
                            Some(replace) if word.contains(replace.as_str()) => {
                                command.push(word.replace(replace.as_str(), &target));
                                used = true;
                            }
                            _ => command.push(word.clone()),
                        }
                    }
                    if !used {
                        command.push(target);
                    }
                    if !self.charge(command.iter().map(|word| word.len()).sum()) {
                        run.over = true;
                        return;
                    }
                    let tree = feed.as_ref().is_some_and(|feed| feed.tree);
                    self.command(shell, &command, None, cx, depth + 1, tree, run);
                }
            }
            (_, "bash" | "sh" | "zsh" | "dash" | "ksh") if depth < 3 => {
                if let Some(script) = shell_c_script(args) {
                    self.nested(Shell::Bash, &script, cx, depth, run);
                }
            }
            (_, "eval") if depth < 3 => {
                self.nested(Shell::Bash, &args.join(" "), cx, depth, run);
            }
            (_, "cmd") if depth < 3 => {
                if let Some(script) = cmd_c_script(args) {
                    self.nested(Shell::Cmd, &script, cx, depth, run);
                }
            }
            (_, "powershell" | "pwsh") if depth < 3 => {
                // `-File` and the rest: a script on disk, which this does not read.
                for script in powershell_scripts(args) {
                    self.nested(Shell::PowerShell, &script, cx, depth, run);
                }
            }
            (Shell::PowerShell, "iex" | "invoke-expression") if depth < 3 => {
                self.nested(Shell::PowerShell, &args.join(" "), cx, depth, run);
            }
            (Shell::PowerShell, "start-process" | "saps" | "start") if depth < 3 => {
                if let Some(started) = started(args) {
                    self.command(shell, &started, None, cx, depth + 1, reach, run);
                }
            }
            (Shell::Bash, "trap") if depth < 3 => {
                if let Some(script) = args.iter().find(|arg| !arg.starts_with('-')) {
                    self.nested(Shell::Bash, script, cx, depth, run);
                }
            }
            (_, "git") => {
                self.git(&words[..at], args, cx, run);
                if let Some(call) = git_call(args) {
                    self.git_clean(shell, &words[..at], &call, cx, run);
                }
            }
            (_, "robocopy") => self.robocopy(shell, args, cx, run),
            (_, "rsync") => self.rsync(shell, args, cx, run),
            (_, "wsl") if depth < 3 => self.wsl(args, cx, depth, run),
            // `del` in Bash is del-cli's.
            (_, "rimraf" | "del-cli" | "rm-cli") | (Shell::Bash, "del") => {
                self.deleter(shell, args, cx, run);
            }
            (_, "shx") if depth < 3 => {
                let at = args
                    .iter()
                    .position(|arg| !arg.starts_with('-'))
                    .unwrap_or(args.len());
                self.command(Shell::Bash, &args[at..], None, cx, depth + 1, reach, run);
            }
            _ if depth < 3 => {
                if let Some(runner) = tools::package_run(&name, args) {
                    self.package_runner(shell, runner, cx, depth, reach, run);
                }
            }
            _ => {}
        }
    }

    /// The user's own checkout, when the agent was started in a worktree dummyPlane made for a mission of it: a
    /// folder of the project's worktrees (`homes_of`) whose `.git` is the link of a linked worktree of it. Any other
    /// session (the user's own, an agent in a worktree of another kind) has none: a `git` command is no concern of
    /// the guard's there. One small file is read, and only for an agent started in such a folder.
    fn mission_checkout(&self) -> Option<String> {
        let scope = self.scope.as_deref()?;
        let (above, _) = scope.rsplit_once('/')?;
        let linked = self.linked(scope)?;
        (self.homes_of(&linked.checkout).iter())
            .any(|home| self.key(home) == self.key(above))
            .then_some(linked.checkout)
    }

    /// A `git` command of a mission's agent that changes the user's own checkout: asked (refused, unattended).
    /// `before` are the words that came before `git` (`GIT_DIR=… git …`). Where the command works is read from
    /// the folder the script is in, each `-C`, `--work-tree` and `--git-dir`; a place that cannot be worked out
    /// is asked about as well, unless it stays in the agent's own folder.
    fn git(&self, before: &[String], args: &[String], cx: &Cx, run: &mut Run) {
        let Some(call) = git_call(args) else { return };
        if let Some(verdict) = self.stray_worktree(before, &call, cx) {
            run.found.add(verdict);
            return;
        }
        if self.full_auto && call.sub.eq_ignore_ascii_case("push") {
            let folder = self.git_folder(before, &call, cx);
            self.pushed.borrow_mut().push(folder);
        }
        if self.full_auto && git::discards(call.sub, call.args) {
            let folder = self.git_folder(before, &call, cx);
            if !folder
                .as_deref()
                .is_some_and(|folder| self.may_discard(folder))
            {
                run.found
                    .add(discard_verdict(&clip(call.sub), folder.as_deref()));
                return;
            }
        }
        if self.pushes && call.sub.eq_ignore_ascii_case("push") {
            // What the script put in a variable (`$FLAGS`) is read; one nothing tells is left as written.
            let args: Vec<String> = call
                .args
                .iter()
                .map(|arg| match self.expand(arg, cx.cwd.as_deref(), &cx.vars) {
                    Exp::Known(value) => value,
                    Exp::Partial { .. } => arg.clone(),
                })
                .collect();
            if let Some(loss) = push_loss(&args) {
                run.found
                    .add(self.push_verdict(loss, &clip(&args.join(" "))));
            }
            return;
        }
        let (Some(checkout), Some(scope)) = (self.checkout.as_deref(), self.scope.as_deref())
        else {
            return;
        };
        if !mutates(call.sub, call.args) {
            return;
        }
        // A long run of `-C` is read as far as the budget goes, then asked about as a whole.
        if call.dirs.len() > MAX_STARTS {
            run.over = true;
            return;
        }
        // The folder a path names, or the one it is below when its end is not known (`$checkout/$x`).
        let place = |text: &str, base: Option<&str>| match self.resolve_in(text, base, &cx.vars) {
            Resolved::Path { path, glob: false } => Some(path),
            Resolved::Below { folder, .. } => Some(folder),
            _ => None,
        };
        let mut dir = cx.cwd.clone();
        for each in &call.dirs {
            if !self.charge(each.len()) {
                run.over = true;
                return;
            }
            dir = place(each, dir.as_deref());
        }
        let (mut git_dir, mut work_tree) = (call.git_dir, call.work_tree);
        for word in before {
            match assignment(word) {
                Some(("GIT_DIR", value)) if git_dir.is_none() => git_dir = Some(value),
                Some(("GIT_WORK_TREE", value)) if work_tree.is_none() => work_tree = Some(value),
                _ => {}
            }
        }
        // The repository it works on: what it is told, else the folder it is in.
        let named: Vec<&str> = [work_tree, git_dir].into_iter().flatten().collect();
        let places: Vec<Option<String>> = if named.is_empty() {
            vec![dir]
        } else {
            named
                .into_iter()
                .map(|text| place(text, dir.as_deref().or(Some(scope))))
                .collect()
        };
        // A place nothing tells (`git -C "$(…)"`, a `cd` into a variable) is not the user's checkout as far as
        // anyone can read: the rule is for the commands that name it, not a guess at what a value might hold.
        for path in places.into_iter().flatten() {
            if self.inside(&path, checkout) && !self.inside(&path, scope) {
                run.found.add(self.checkout_verdict(&clip(call.sub), &path));
                return;
            }
        }
    }

    /// Whether what is in no commit in the checkout `folder` is in is this agent's to throw away, under Full auto: the
    /// checkout it was started in, one inside its own folder that is no other agent's, a worktree it made, and what is in
    /// the temp folder. Anywhere else it may be the person's or another agent's work, and no Undo brings it back.
    fn may_discard(&self, folder: &str) -> bool {
        let root = self.checkout_around(folder);
        let inside = format!("{root}/x");
        if self.temps.iter().any(|temp| self.inside(&root, temp)) || self.in_own_worktree(&inside) {
            return true;
        }
        self.scope.as_deref().is_some_and(|scope| {
            self.key(&self.checkout_around(scope)) == self.key(&root)
                || (self.inside(&root, scope) && !self.takes_others(&inside))
        })
    }

    /// The nearest folder around `folder` that holds a `.git`, itself included; `folder` where there is none.
    fn checkout_around(&self, folder: &str) -> String {
        let mut at = folder;
        while std::fs::symlink_metadata(format!("{at}/.git")).is_err() {
            match at.rfind('/') {
                Some(end) if end > 0 && !self.is_root(at) => at = &at[..end],
                _ => return folder.to_string(),
            }
        }
        at.to_string()
    }

    /// The folder a git command works in, as far as the command tells it: the folder it runs in, then each `-C`, then
    /// its `--git-dir` or `GIT_DIR` (its work tree's config is the repository's). `None` where that cannot be worked out.
    fn git_folder(&self, before: &[String], call: &git::GitCall, cx: &Cx) -> Option<String> {
        let place = |text: &str, base: Option<&str>| match self.resolve_in(text, base, &cx.vars) {
            Resolved::Path { path, glob: false } => Some(path),
            _ => None,
        };
        let mut dir = cx.cwd.clone();
        for each in &call.dirs {
            dir = Some(place(each, dir.as_deref())?);
        }
        let mut git_dir = call.git_dir;
        for word in before {
            if let Some(("GIT_DIR", value)) = assignment(word) {
                git_dir = git_dir.or(Some(value));
            }
        }
        match git_dir {
            Some(text) => place(text, dir.as_deref()),
            None => dir,
        }
    }

    /// What a push that takes something away from the remote is told: asked, or refused where nobody can answer.
    fn push_verdict(&self, loss: Loss, args: &str) -> Verdict {
        let what = match loss {
            Loss::Overwrites => "can replace commits on the remote, others' too",
            Loss::Deletes => "deletes branches or tags on the remote",
        };
        let reason = if self.unattended {
            format!(
                "In dummyPlane, this push was stopped: `git push {args}` {what}, and nobody can approve it in this session. Do not retry it: {NEW_BRANCH}"
            )
        } else {
            format!(
                "dummyPlane asks before a push that takes something away: `git push {args}` {what}, and no Undo brings it back. The user approves it only if that is meant. If it is refused or goes unanswered, do not retry it: {NEW_BRANCH}"
            )
        };
        Verdict {
            deny: self.unattended,
            reason,
        }
    }

    /// What a `git` command that changes the user's checkout is told: asked, or refused where nobody can answer.
    fn checkout_verdict(&self, sub: &str, at: &str) -> Verdict {
        let checkout = show(self.checkout.as_deref().unwrap_or_default(), false);
        let scope = show(self.scope.as_deref().unwrap_or_default(), false);
        let works = format!(
            "in {}, which is the user's own checkout ({checkout})",
            show(at, false)
        );
        if self.unattended {
            Verdict {
                deny: true,
                reason: format!(
                    "In dummyPlane, this git command was stopped: `git {sub}` works {works}, and nobody can approve it in this session. You work in your own worktree ({scope}). Do not retry it: {OWN_WORKTREE}"
                ),
            }
        } else {
            Verdict {
                deny: false,
                reason: format!(
                    "dummyPlane asks before a git command that changes the user's own checkout: `git {sub}` works {works}. A mission's agent works in its own worktree ({scope}); its work reaches the user's branch only by the Land button of dummyPlane. The user approves it only if that really is meant to change their checkout. If it is refused or goes unanswered, do not retry it: {OWN_WORKTREE}"
                ),
            }
        }
    }

    /// A script another command runs: it starts where this one is and sees what it set.
    fn nested(&self, shell: Shell, script: &str, cx: &Cx, depth: u8, run: &mut Run) {
        let mut child = cx.child();
        self.scan(shell, script, &mut child, depth + 1, run);
    }

    /// `find DIR … -delete`, `find DIR … -exec rm {} +`: a recursive delete of what is below DIR.
    fn find(&self, shell: Shell, args: &[String], cx: &mut Cx, depth: u8, run: &mut Run) {
        let plan = find_plan(args);
        if plan.starts.len() > MAX_STARTS || plan.execs.len() > MAX_STARTS {
            run.over = true;
            return;
        }
        if plan.delete {
            let targets = find_targets(&plan.starts, plan.delete_whole);
            self.judge(shell, true, &targets, cx, run);
        }
        for exec in &plan.execs {
            if !exec.command.iter().any(|word| word.contains("{}")) {
                self.command(shell, &exec.command, None, cx, depth + 1, true, run);
                continue;
            }
            for target in &find_targets(&plan.starts, exec.whole) {
                let command: Vec<String> = exec
                    .command
                    .iter()
                    .map(|word| word.replace("{}", target))
                    .collect();
                if !self.charge(command.iter().map(|word| word.len()).sum()) {
                    run.over = true;
                    return;
                }
                self.command(shell, &command, None, cx, depth + 1, true, run);
            }
        }
    }

    /// What a command that feeds the next one (`find`, `Get-ChildItem`) lists: the folders it
    /// looks in. `None` for anything else.
    fn feed(&self, shell: Shell, source: Option<&Statement>) -> Option<Feed> {
        let source = source?;
        // `$x = Get-ChildItem y | …`: what feeds the pipe is what stands right of the `=`.
        let prefix = (shell == Shell::PowerShell)
            .then(|| powershell_prefix(&source.words))
            .flatten();
        let words = prefix.as_ref().map_or(&source.words, |prefix| &prefix.rest);
        let at = command_at(shell, words)?;
        let args = &words[at + 1..];
        match (shell, command_name(&words[at]).as_str()) {
            (Shell::Bash, "find") => {
                let plan = find_plan(args);
                (plan.starts.len() <= MAX_STARTS).then(|| Feed {
                    targets: find_targets(&plan.starts, plan.whole),
                    tree: true,
                })
            }
            (Shell::Bash, "ls") => {
                let starts: Vec<String> = args
                    .iter()
                    .filter(|arg| !arg.starts_with('-'))
                    .cloned()
                    .collect();
                // Without a folder named, what is listed could be anything the folder holds: not read.
                if starts.is_empty() || starts.len() > MAX_STARTS {
                    return None;
                }
                let tree = args.iter().any(|arg| {
                    arg == "--recursive"
                        || (arg.starts_with('-') && !arg.starts_with("--") && arg.contains('R'))
                });
                Some(Feed {
                    targets: find_targets(&starts, false),
                    tree,
                })
            }
            (Shell::PowerShell, "get-childitem" | "gci" | "dir" | "ls") => {
                let (mut starts, tree) = get_childitem(args)?;
                if starts.len() > MAX_STARTS {
                    return None;
                }
                if starts.is_empty() {
                    starts.push(".".to_string());
                }
                Some(Feed {
                    targets: find_targets(&starts, false),
                    tree,
                })
            }
            _ => None,
        }
    }

    /// `[System.IO.Directory]::Delete('D:\x', $true)`.
    fn dotnet_delete(&self, shell: Shell, word: &str, cx: &Cx, run: &mut Run) {
        let lower = word.to_ascii_lowercase();
        // `[IO.File]::Delete` takes one file.
        let (at, call, tree) = match lower.find("directory]::delete(") {
            Some(at) => (at, "directory]::delete(", true),
            None => match lower.find("file]::delete(") {
                Some(at) => (at, "file]::delete(", false),
                None => return,
            },
        };
        let inner = &word[at + call.len()..];
        let inner = &inner[..matching(inner)];
        let mut arguments = inner.splitn(2, ',').map(|part| {
            part.trim()
                .trim_matches(|c| c == '\'' || c == '"')
                .to_string()
        });
        let Some(target) = arguments.next().filter(|target| !target.is_empty()) else {
            return;
        };
        let recursive = tree
            && arguments.next().is_some_and(|flag| {
                !matches!(flag.to_ascii_lowercase().as_str(), "$false" | "false" | "0")
            });
        self.judge(shell, recursive, &[target], cx, run);
    }

    fn change_dir(&self, shell: Shell, args: &[String], cx: &mut Cx) {
        let target = args.iter().find(|arg| {
            (!arg.starts_with('-') && !(shell == Shell::Cmd && arg.eq_ignore_ascii_case("/d")))
                || *arg == "-"
        });
        let now = match target {
            None => self.home.clone(),
            // `cd -` goes back to where the last `cd` left.
            Some(target) if target == "-" => cx.oldpwd.clone(),
            Some(target) => match self.resolve_in(target, cx.cwd.as_deref(), &cx.vars) {
                Resolved::Path { path, glob: false } => Some(path),
                _ => None,
            },
        }
        // A folder that deep is not one this keeps building by hand: the guard stops following it.
        .filter(|folder| folder.len() <= MAX_VALUE * 2);
        cx.oldpwd = std::mem::replace(&mut cx.cwd, now);
    }

    /// The command a variable in a command's place holds (`$GIT push`), in words; `git` for one only the running
    /// shell knows that is named for it, or is given `push`. None for any other word.
    fn held_command(
        &self,
        shell: Shell,
        word: &str,
        args: &[String],
        cx: &Cx,
    ) -> Option<Vec<String>> {
        // A variable and nothing else: `$HOME/bin/rm` is named by its end already.
        let name = word.strip_prefix('$')?.trim_matches(['{', '}']);
        if name.is_empty()
            || !name
                .chars()
                .all(|c| c.is_alphanumeric() || c == '_' || c == ':')
        {
            return None;
        }
        match self.expand(word, cx.cwd.as_deref(), &cx.vars) {
            Exp::Known(value) if command_name(&value) == "git" => Some(vec!["git".to_string()]),
            // Bash splits what a variable holds into words; PowerShell runs it as one name.
            Exp::Known(value) if shell == Shell::Bash && value.len() <= MAX_VALUE => {
                let words: Vec<String> = value.split_whitespace().map(str::to_string).collect();
                (!words.is_empty()).then_some(words)
            }
            Exp::Known(_) => None,
            Exp::Partial { .. } => {
                let meant = name.to_ascii_lowercase().contains("git")
                    || args.first().is_some_and(|arg| arg == "push");
                meant.then(|| vec!["git".to_string()])
            }
        }
    }

    /// Sets what Bash's `NAME=value` sets.
    fn assign_bash(&self, word: &str, cx: &mut Cx) {
        let Some((name, value)) = assignment(word) else {
            return;
        };
        let plus = word.as_bytes().get(name.len()) == Some(&b'+');
        let value = if plus {
            None
        } else {
            self.assign_value(value, cx.cwd.as_deref(), &cx.vars)
        };
        cx.vars.set(self.key(name), value);
    }

    /// Sets what a PowerShell assignment sets, from what stood right of its operator.
    fn assign_powershell(&self, prefix: &Prefix, cx: &mut Cx) {
        // One target holds the value; of a list (`$a, $b = …`), and after `+=`, nothing is known.
        let listed = prefix.targets.iter().any(|target| target.contains(','));
        let value = if prefix.compound || listed {
            None
        } else {
            self.ps_value(&prefix.rest, cx.cwd.as_deref(), &cx.vars)
        };
        for target in prefix.targets.iter().flat_map(|target| target.split(',')) {
            // `[string]$x`: the name is what follows the dollar; a type alone names none.
            let Some((_, name)) = target.split_once('$') else {
                continue;
            };
            let name = name.trim_matches(['{', '}']);
            let name = ["env:", "script:", "global:", "local:", "private:"]
                .iter()
                .fold(name, |name, scope| strip_scope(name, scope).unwrap_or(name));
            cx.vars.set(self.key(name), value.clone());
        }
    }

    /// cmd's `set X=D:\a`.
    fn set_cmd(&self, args: &[String], cx: &mut Cx) {
        let switch = args.first().is_some_and(|arg| arg.starts_with('/'));
        let rest: Vec<&str> = args
            .iter()
            .skip(usize::from(switch))
            .map(String::as_str)
            .collect();
        let joined = rest.join(" ");
        let Some((name, value)) = joined.split_once('=') else {
            return;
        };
        let value = if switch || value.is_empty() {
            None
        } else {
            self.assign_value(value, cx.cwd.as_deref(), &cx.vars)
        };
        cx.vars.set(self.key(name.trim()), value);
    }

    fn judge(&self, shell: Shell, recursive: bool, targets: &[String], cx: &Cx, run: &mut Run) {
        let mut previous: Option<&String> = None;
        for target in targets {
            // The same word twice (`{}` of a `find -exec`) is judged once.
            if previous.replace(target) == Some(target) {
                continue;
            }
            // A command with thousands of targets is read as far as the budget goes, then asked about as a whole.
            if !self.charge(target.len()) {
                run.over = true;
                return;
            }
            let verdict = match self.resolve_in(target, cx.cwd.as_deref(), &cx.vars) {
                Resolved::DriveRelative => Some(drive_relative(shell, target)),
                // One file named in full.
                _ if !recursive && !expands(shell, target) => None,
                Resolved::Unknown => self.unresolved(target, None, None),
                // Only a delete of a tree takes the folder itself where a value is empty.
                Resolved::Below { folder, bare } => {
                    self.judge_below_led(&folder, bare && recursive, target, run)
                }
                Resolved::Path { path, glob } => self.judge_path_led(target, &path, glob, cx, run),
            };
            if let Some(mut verdict) = verdict {
                if !recursive {
                    verdict.reason = verdict.reason.replace("recursive delete", "delete");
                }
                run.found.add(verdict);
            }
        }
    }

    /// Whether a target is a folder: `cmd`'s `del` takes every file in one.
    fn is_folder(&self, target: &str, cx: &Cx) -> bool {
        if target.ends_with(['/', '\\']) {
            return true;
        }
        match self.resolve_in(target, cx.cwd.as_deref(), &cx.vars) {
            // A network share is not asked, which could hold the hook up.
            Resolved::Path { path, glob: false } => {
                path.as_bytes().get(1) == Some(&b':') && links::is_folder(&path)
            }
            _ => false,
        }
    }

    /// A target that is something below `prefix`, not known which: it stays inside the agent's
    /// own folder, or the temp folder, or the agent is asked.
    ///
    /// A value that fills the whole of what follows the folder (`./$x`, `"$PWD/$x"`, `.git/$x`: `bare`) is the folder
    /// itself where it is empty: the agent's whole folder, or its git history, is asked about like any path that
    /// cannot be checked. What is only the end of a name (`dist/$pkg`, `build-$n`) cannot leave the folder it is in.
    fn judge_below(&self, prefix: &str, bare: bool, target: &str) -> Option<Verdict> {
        let scope = self.scope.as_deref()?;
        if bare {
            let empty = if self.key(prefix) == self.key(scope) {
                Some("its whole folder")
            } else if self.key(prefix) == self.key(&format!("{scope}/.git")) {
                Some("its git history")
            } else {
                None
            };
            if let Some(empty) = empty {
                return self.unresolved(target, None, Some(empty));
            }
        }
        // At the top of its own folder, a name only begun (`build-$n`) is one of its own.
        let own = self.inside(prefix, scope)
            && (self.key(prefix) == self.key(scope) || !self.takes_others(prefix));
        if own
            || self.temps.iter().any(|temp| self.inside(prefix, temp))
            || self.in_own_worktree(prefix)
        {
            return None;
        }
        self.unresolved(target, Some(prefix), None)
    }

    fn judge_path(&self, path: &str, glob: bool, run: &mut Run) -> Option<Verdict> {
        let shown = show(path, glob);
        let above_home = self
            .home
            .as_deref()
            .is_some_and(|home| self.inside(home, path));
        if self.is_root(path) || above_home {
            return Some(Verdict {
                deny: true,
                reason: format!(
                    "In dummyPlane, this recursive delete was stopped: {shown} is {}. Delete the one folder you mean, once you have checked it exists and is yours.",
                    if self.is_root(path) {
                        "the root of a drive"
                    } else {
                        "your home folder or one above it"
                    }
                ),
            });
        }
        // Anything under the temp folder, and what a glob matches directly in it; not the folder itself.
        if self
            .temps
            .iter()
            .any(|temp| self.inside(path, temp) && (glob || self.key(path) != self.key(temp)))
        {
            return None;
        }
        let scope = self.scope.as_deref()?;
        let whole = !glob && (self.key(path) == self.key(scope));
        let history = !glob && self.key(path) == self.key(&format!("{scope}/.git"));
        let mut others = false;
        if self.inside(path, scope) && !whole && !history {
            others = !(glob && run.spares_ignored) && self.takes_others(path);
            if !others {
                return None;
            }
        }
        // Neither its root nor what a glob matches directly in it: what is below, which a build makes again.
        if !whole && !history && self.in_own_worktree(path) {
            return None;
        }
        // Its whole folder, or its history, is never let through: refused below, as where nobody can answer.
        if self.full_auto && !whole && !history {
            self.passed.borrow_mut().push((path.to_string(), glob));
            return None;
        }
        let what = if whole {
            "its whole folder"
        } else if history {
            "its git history"
        } else if others {
            "where other agents of this project work"
        } else if glob {
            "what matches under it, outside its folder"
        } else {
            // Each look is a system call: a command with hundreds of targets is not looked up in full.
            let seen = if run.stats < MAX_STATS {
                run.stats += 1;
                (run.exists)(path)
            } else {
                None
            };
            match seen {
                Some(true) => "which exists, outside its folder",
                Some(false) => "which does not exist yet, outside its folder",
                None => "which was not checked, outside its folder",
            }
        };
        let scope = show(scope, false);
        // One text for the user's prompt and for the agent that reads it when the call is refused: the prompt
        // goes unanswered or `dontAsk` refuses it, and the agent must not retry the same delete.
        Some(if self.unattended {
            Verdict {
                deny: true,
                reason: format!(
                    "In dummyPlane, this recursive delete was stopped: it removes {shown}, {what}, and nobody can approve it in this session. You were started in {scope}. Do not retry it: {INSTEAD}"
                ),
            }
        } else {
            Verdict {
                deny: false,
                reason: format!(
                    "dummyPlane asks before a recursive delete {}: this one removes {shown}, {what}. The agent was started in {scope}. The user approves it only if that really is meant to go. If it is refused or goes unanswered, do not retry it: {INSTEAD}",
                    if others {
                        "in the folder this project's agents share"
                    } else {
                        "that leaves the agent's own folder"
                    }
                ),
            }
        })
    }

    /// A recursive delete of a path that cannot be worked out before the command runs: asked
    /// (refused, unattended), unless the agent has no folder to be judged against.
    fn unresolved(
        &self,
        target: &str,
        under: Option<&str>,
        empty: Option<&str>,
    ) -> Option<Verdict> {
        let scope = show(self.scope.as_deref()?, false);
        let target = clip(target);
        let what = match (under, empty) {
            (_, Some(empty)) => format!(
                "`{target}`, a path that is only known when the command runs (empty, it is {empty})"
            ),
            (Some(under), None) => format!(
                "`{target}`, something under {} that is only known when the command runs",
                show(under, false)
            ),
            (None, None) => format!("`{target}`, a path that is only known when the command runs"),
        };
        Some(if self.unattended {
            Verdict {
                deny: true,
                reason: format!(
                    "In dummyPlane, this recursive delete was stopped: it removes {what}, so it could not be checked, and nobody can approve it in this session. You were started in {scope}. Do not retry it as it is: {WRITE_OUT} {INSTEAD}"
                ),
            }
        } else {
            Verdict {
                deny: false,
                reason: format!(
                    "dummyPlane asks before a recursive delete it cannot check: this one removes {what} (a variable nothing set, a command's output, or a folder a `cd` lost). The agent was started in {scope}. The user approves it only if that really is meant to go. If it is refused or goes unanswered, do not retry it as it is: {WRITE_OUT} {INSTEAD}"
                ),
            }
        })
    }
}

/// What a command too long, or too tangled, to be read to its end is told.
fn unread(unattended: bool) -> Verdict {
    if unattended {
        Verdict {
            deny: true,
            reason: "In dummyPlane, this command was stopped: it is too long or too tangled to be checked for deletes in the time dummyPlane has, and nobody can approve it in this session. Do not retry it as it is: send it as smaller commands.".to_string(),
        }
    } else {
        Verdict {
            deny: false,
            reason: "dummyPlane asks before a command it could not read to its end: this one is too long or too tangled to be checked for deletes in the time dummyPlane has. The user approves it only if it really is meant to run. If it is refused or goes unanswered, do not retry it as it is: send it as smaller commands.".to_string(),
        }
    }
}

/// The targets of a tree walk: where it starts when nothing picks what is under it (`-delete` is
/// then `rm -rf` of the folder), else what is below where it starts.
fn find_targets(starts: &[String], whole: bool) -> Vec<String> {
    starts
        .iter()
        .take(MAX_STARTS)
        .map(|start| {
            if whole {
                start.clone()
            } else {
                format!("{start}/${{{WALK}}}")
            }
        })
        .collect()
}

/// The folders `Get-ChildItem` lists, and whether it goes down into them. `None` when a flag it does
/// not know could take a value, which this would then read as a folder.
fn get_childitem(args: &[String]) -> Option<(Vec<String>, bool)> {
    let mut starts = Vec::new();
    let mut tree = false;
    let mut at = 0;
    while at < args.len() {
        let arg = &args[at];
        let lower = arg.to_ascii_lowercase();
        at += 1;
        if !(lower.len() > 1 && lower.starts_with('-')) {
            starts.extend(list(arg));
            continue;
        }
        // `-Path:D:\x` carries its value; `-Path D:\x` is followed by it.
        let (flag, attached) = match lower[1..].split_once(':') {
            Some((flag, _)) => (flag, Some(arg[1 + flag.len() + 1..].to_string())),
            None => (&lower[1..], None),
        };
        let is = |full: &str, least: usize| flag.len() >= least && full.starts_with(flag);
        if is("recurse", 1) {
            tree = true;
        } else if is("path", 1) || is("literalpath", 2) {
            match attached {
                Some(path) => starts.extend(list(&path)),
                None => {
                    starts.extend(args.get(at).into_iter().flat_map(|path| list(path)));
                    at += 1;
                }
            }
        } else if is("filter", 2)
            || is("include", 1)
            || is("exclude", 1)
            || is("depth", 1)
            || is("attributes", 1)
            || is("erroraction", 3)
            || is("errorvariable", 6)
            || is("warningaction", 4)
            || is("warningvariable", 8)
            || is("informationaction", 5)
            || is("informationvariable", 12)
            || is("outvariable", 3)
            || is("outbuffer", 3)
            || is("pipelinevariable", 3)
            || matches!(
                flag,
                "ea" | "ev" | "wa" | "wv" | "infa" | "iv" | "ov" | "ob" | "pv"
            )
        {
            if attached.is_none() {
                at += 1;
            }
        } else if !(is("force", 2)
            || is("name", 1)
            || is("directory", 3)
            || is("file", 3)
            || is("hidden", 3)
            || is("readonly", 3)
            || is("system", 3)
            || is("followsymlink", 3)
            || is("verbose", 4)
            || is("debug", 3)
            || matches!(
                flag,
                "fo" | "ad" | "af" | "ah" | "ar" | "as" | "vb" | "db" | "n"
            ))
        {
            return None;
        }
    }
    Some((starts, tree))
}

/// Where the parenthesis opened before `text` closes: the length of what is inside it.
fn matching(text: &str) -> usize {
    let mut depth = 1usize;
    let mut quote: Option<char> = None;
    for (at, c) in text.char_indices() {
        match (quote, c) {
            (Some(open), c) if c == open => quote = None,
            (Some(_), _) => {}
            (None, '\'' | '"') => quote = Some(c),
            (None, '(') => depth += 1,
            (None, ')') => {
                depth -= 1;
                if depth == 0 {
                    return at;
                }
            }
            _ => {}
        }
    }
    text.len()
}

/// `name` without the scope of a PowerShell variable it starts with (`env:TEMP` is `TEMP`), whatever
/// characters it holds: a name may be in any script.
fn strip_scope<'a>(name: &'a str, scope: &str) -> Option<&'a str> {
    let head = name.get(..scope.len())?;
    (head.eq_ignore_ascii_case(scope) && name.len() > scope.len()).then(|| &name[scope.len()..])
}

/// A word of a `for` list that names something in the current folder: no variable, no way out of it.
fn loop_safe(word: &str) -> bool {
    let word = word.strip_prefix("./").unwrap_or(word);
    let bytes = word.as_bytes();
    !word.is_empty()
        && !word.contains(['$', '`', '(', ';'])
        && !word.starts_with(['/', '\\', '~', '-'])
        && !(bytes.len() >= 2 && bytes[1] == b':')
        && word
            .split(['/', '\\'])
            .all(|part| !matches!(part, "." | ".." | ".git"))
}

/// A bare word that names a command (`Get-Location`, `pwd`) rather than a path.
fn is_command_like(lower: &str) -> bool {
    let verb_noun = lower.contains('-')
        && lower
            .split('-')
            .all(|part| !part.is_empty() && part.chars().all(|c| c.is_ascii_alphabetic()));
    verb_noun
        || matches!(
            lower,
            "pwd"
                | "gl"
                | "gi"
                | "gci"
                | "dir"
                | "ls"
                | "hostname"
                | "whoami"
                | "get-date"
                | "date"
        )
}

/// What an agent does when a delete is refused or goes unanswered: not the same delete again.
const INSTEAD: &str = "delete the specific files you made, by name, or ask the user (or the agent that gave you the task) to remove the folder.";

/// What an agent does when a `git` command was stopped in the user's checkout: its own worktree is where it works.
const OWN_WORKTREE: &str = "run the same git command in your own worktree (cd there, or git -C its path), or ask the user (or the agent that gave you the task) to do it in their checkout.";

/// What an agent does when a push that takes something away was stopped.
const NEW_BRANCH: &str = "push your commits to a new branch, or ask the user (or the agent that gave you the task) to do it.";

/// What an agent does when a target could not be worked out: say where it is.
const WRITE_OUT: &str = "write the path out in full (print the variable, then name the folder itself) so it can be checked, or";

fn show(path: &str, glob: bool) -> String {
    let base = match path {
        "" => "/".to_string(),
        drive if drive.len() == 2 && drive.ends_with(':') => format!("{drive}/"),
        path => path.to_string(),
    };
    if !glob {
        base
    } else if base.ends_with('/') {
        format!("{base}*")
    } else {
        format!("{base}/*")
    }
}

/// A target as the reasons name it, cut when long.
fn clip(text: &str) -> String {
    const SHOWN: usize = 120;
    let mut shown: String = text.chars().take(SHOWN).collect();
    if shown.len() < text.len() {
        shown.push('…');
    }
    shown
}

fn drive_relative(shell: Shell, target: &str) -> Verdict {
    let reason = match shell {
        Shell::Bash => format!(
            "In dummyPlane, this delete was stopped: `{target}` is a drive-relative path, what Bash makes of a Windows path written with backslashes (D:\\temp\\x reaches rm as D:tempx). Write the path with forward slashes (D:/temp/x), check that it names what you mean, and run it again."
        ),
        Shell::PowerShell => format!(
            "In dummyPlane, this delete was stopped: `{target}` is relative to the current folder of its drive, not to the one you are in. Write the whole path (D:\\temp\\x), check that it names what you mean, and run it again."
        ),
        Shell::Cmd => format!(
            "In dummyPlane, this delete was stopped: `{target}` is relative to the current folder of its drive, not to the one you are in (Bash drops the backslashes written outside quotes). Write the whole path inside the quotes of the cmd script (cmd /c \"rd /s /q D:\\temp\\x\"), check that it names what you mean, and run it again."
        ),
    };
    Verdict { deny: true, reason }
}
