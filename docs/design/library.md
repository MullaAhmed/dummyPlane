# The Library

Status: design of 2026-12-20, logic only (no screen yet). The user: "shared plugin, skill, preset, fleet management".

One place per project for four kinds of item: plugins, skills, agent presets and fleet types. An item is **yours** (made
on this PC, used as today, never asked about) or **shared** (a file in the project, whoever wrote it).

**The rule.** An agent can never approve. A shared item does nothing until the user approved that exact version. One byte
changed in what it would run or read, and it waits again. Until then nothing of it reaches a launch.

## Where each kind lives

| Kind | Yours | Shared |
|---|---|---|
| Preset | database, `agentPresets.<project>` | `.dummyplane/library/presets/<key>.json` |
| Fleet type | database, `fleetTypes.<project>` | `.dummyplane/library/fleets/<key>.json` |
| Plugin | installed by you (Settings › Plugins) | `.dummyplane/library/plugins/<key>.json`: its id, marketplace and version, never its code |
| Skill | `.dummyplane/skills/<name>/`, written by this app | the same folder, written by anything else |

- One file per item, so two people rarely edit the same one. An unknown field is refused, so nothing in a file goes unshown.
- **A shared item is never copied into the two database keys.** What they hold counts as the user's, and the generic
  `set_setting` writes them. A shared item keeps its file and has the id `shared:<kind>:<key>`.
- A shared fleet type names its presets by key, as a local preset id means nothing on another PC.
- When one of yours has the same name as a shared one, yours is the one a name means.
- This replaces "Decided 1" of `agent-presets.md` (files in the repo refused, as anyone could write one) for shared items only.

## The fingerprint

SHA-256 over a sorted list of parts, each a label, a relative path and its bytes. Never a time or an absolute path. Rust
computes it; nothing sent by the interface is believed. Parts:

- **Every kind:** the whole file, so name, description, permission and model too.
- **Skill:** every file of its folder.
- **Preset:** what its names lead to in the project: skills and commands, subagents, plugins kept in a skills folder, its
  `.mcp.json` entries, and any project file a server's command names. Searched from the launch folder up to the
  repository's root. Every match counts, whichever one the CLI would pick. Codex: `.agents/skills`, `.codex/skills` and
  `.codex/config.toml`. Gemini CLI and Grok Build take nothing from the project through a preset.
- **An installed plugin** (its own item, or named by a preset): its version.
- **What it names in the Library** (a fleet type's presets, a preset's `dummyplane:` skills): their fingerprints.

A link, a nested `.git`, an unreadable file, or more than 2,000 files or 64 MB means the item is **held**, with the reason.
It is never skipped in silence.

## Approval

- Table `library_approvals` (migration 009): project, kind, key, fingerprint, what it covered, when, and how (`approved`,
  `made` here, `before` this feature). Several versions may be approved at once, so a worktree on another commit does not
  undo the main folder's.
- `library_approve` takes the fingerprint the user was shown, computes it again from the disk and refuses if it differs.
- Approving an item also approves what it names in the Library, each in its own row. The answer lists them first.
- **Out of agents' reach.** Agent tools run in the same window as the buttons, so Rust cannot tell them apart. The wrappers
  of every command that records an approval (approve, share, writing a skill) live in modules of their own, and a test
  follows every import from the tool router and fails if it reaches one, or if a command's name appears anywhere else.

## What is checked when

| When | Check |
|---|---|
| The Library is listed | each item's fingerprint in the project's folder |
| An agent starts, restarts or wakes | `library_resolve` reads the item in the folder of the launch. `pty_spawn` checks again in the folder it really uses, then starts or refuses |
| A Claude session takes `.dummyplane/skills` | only approved ones are copied, and the copy is checked |
| Another CLI, or an agent's `skills` and `skill` tools | only approved ones are named or read |
| A plugin approved here changes version | it is turned off for the project's launches until approved |

**A running agent keeps what it started with**, and so does a mission. When its item changes, it goes on. Its next start
waits for approval.

## Sharing, export and import

Sharing writes one of yours as a file, approved here at once when all it names is. An export is one JSON file holding the same
bytes: the chosen items and the Library items they name. What they name outside the project is listed as needed, not included.

- **Left out, and said:** every environment value of a carried server (its name stays), but one that starts with `{tmp}`.
- **Refused, saying where:** an argument or a text that looks like a key, token, password or address with a login; a secret
  file in a skill (`.env`, `*.pem`); a fleet type's scratch folder that is not under `{tmp}`, as it would open a folder of
  the reader's PC to agents.
- **Warned:** a path of this PC.
- Whoever uses the preset fills the missing values. They stay in this PC's database (`library_values`) and are not part of the
  fingerprint. Until then it does not start, and says which are missing.
- **Import** shows the file first, then writes the chosen items into the folders above, where they wait like any other. It never
  overwrites. Whether to commit them is the user's choice.

## Upgrade

Skills already in `.dummyplane/skills` have no author on record. Those of projects known at the upgrade are approved once, as
`before`, at the first start. A project added later waits.

## Limits

1. **An agent with full shell access runs as the same Windows user.** It could edit the app's database, approvals included. The
   Library stops what comes from others; it does not contain a hostile agent already running.
2. **The check is made at the start.** A CLI reads the project's files live, so a skill changed during a session is read changed.
3. **What a CLI loads by itself is not held:** `.claude/skills`, hooks, `CLAUDE.md`, `.mcp.json` in an agent with no shared preset.
   The CLI's own trust question covers those, as today.
4. **Not followed:** what a program loads beyond the files its command names, a folder it names, the bytes of an installed plugin.
5. A shared preset cannot be the project's Default yet. Keep a copy of your own for that.
