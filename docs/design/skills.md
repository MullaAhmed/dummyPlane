# Skills store

The user's decision (2026-12-17): the skills dummyPlane makes, first from accepted suggestions ("this procedure should
be a skill"), live in **dummyPlane's own folder, `.dummyplane/skills/<name>/SKILL.md` in the project**, are served to
every CLI dummyPlane runs, "and it should work with any of the other folders too". dummyPlane never writes in the user's
home folders (`~/.claude`, `~/.codex`, `~/.gemini`, `~/.grok`, `~/.agents`) nor in a CLI's config, and stays
agent-neutral: no CLI is named in a new string, its label is passed in.

A skill is the open Agent Skills format (agentskills.io), which every focus CLI reads: a folder `<name>/` holding a
`SKILL.md` whose YAML front matter gives `name` (lowercase letters, digits, single hyphens, at most 64 characters, the
folder's name) and `description` (when to use it, at most 1,024 characters), then Markdown instructions; scripts and
references may sit beside it.

## The folders

| Folder | Who reads it natively | dummyPlane |
| --- | --- | --- |
| `.dummyplane/skills/` | nobody: dummyPlane serves it (below) | lists, reads, writes, deletes |
| `.agents/skills/` | Codex (verified), Gemini CLI and Grok Build (their docs) | lists, reads, copies in and out |
| `.claude/skills/` | Claude Code; Grok Build too (its docs) | lists, reads, copies in and out |
| `.codex/skills/` | Codex (verified) | lists, reads, copies in and out |
| `.gemini/skills/` | Gemini CLI (its docs) | lists, reads, copies in and out |
| `.grok/skills/` | Grok Build (its docs) | lists, reads, copies in and out |

`.agents/skills/` is the shared one: the folder to export to when a CLI dummyPlane cannot serve should still have a
skill. The other folders are only ever written by a copy the user asked for in Library › Skills, never silently, and
never over a skill of the same name.

## What each CLI gets, and how

### Claude Code: a session-only plugin (`--plugin-dir`)

Claude Code 2.1.351 loads a plugin "for this session only" from a folder (`claude --help`: `--plugin-dir <path>`). Each
Claude launch gets one: `<app data>/skills-plugin/<node id>/`, holding `.claude-plugin/plugin.json` (`name:
"dummyplane"`) and a copy of each of the project's `.dummyplane/skills/<name>/` that this session takes. Claude names
them `dummyplane:<name>`, lists them with their descriptions, the model invokes them on its own, and the user types
`/dummyplane:<name>`. Nothing is written in the project's `.claude/` nor in the Claude folder.

Probed on this PC without a model call (an SDK `initialize` request in print mode, `D:/temp/ux-pass-2026-12-17/skills-store/probe1`):

- A `--plugin-dir` folder's `skills/<name>/SKILL.md` is listed as `dummyplane:<name>`, description `(dummyplane) …`.
  A plugin without a manifest is named after its folder. A bare alias (`<name>`) is added only when no other skill
  has that name (`release-notes` got none here), so dummyPlane always says `dummyplane:<name>`.
- A manifest's `skills` path outside the plugin's folder (absolute, or `./../x`) loads nothing: the skills must be
  inside it.
- A junction for `skills/` works, but copies are kept, as for the Fleet worktrees (`fleets.md`): a link must be
  removed before its folder is, and an agent could write through it into the project.
- `skillOverrides: { "dummyplane:<name>": "off" }` in `--settings` does **not** turn a plugin's skill off (it stays
  listed), so what is on is what is copied.
- Claude Code does not read `.agents/skills/`.

The copy is made again only when what it holds changes (a stamp of names, sizes and times in the folder), and is the
node's own: a running session never loses its files to another's launch. Past 64 MB in all, the rest is left out and
logged.

**What is on.** The same rule as every other skill of a Claude terminal: the edit panel and a preset's kit (Skills) list
dummyPlane's skills under the source "dummyPlane" with the id `dummyplane:<name>`, and the launch's final
`skillOverrides` (the user's own, then the terminal's choice, a preset, a sub-agent's pick) decides: a skill set "off"
there is not copied. So an agent with no preset gets every one; a preset and a sub-agent's pick stay what they are, a
fixed set (`agent-presets.md`): a dummyPlane skill reaches their agents once named (ticked in the preset's kit (Skills),
or named in `spawn_agent`'s `skills`, which `installed_extras` lists). So a skill made from an accepted suggestion reaches
every agent without a preset at once, and an existing preset's agents only once the preset is ticked. A Manager gets
none, and no tools for them: it runs the board and follows no skill.

### Codex: dummyPlane's tools and its standing prompt

Codex 0.175.0, probed offline with a scratch `CODEX_HOME` (`codex debug prompt-input`, no model call): its prompt lists
skills from `<project>/.agents/skills`, `<project>/.codex/skills`, `$CODEX_HOME/skills` and `~/.agents/skills`.
`--add-dir <folder>` adds none of the folder's skills, and `-c skills.config=[{path=…,enabled=true}]` adds none either
(it only turns listed ones off); `codex plugin` only installs from a marketplace. There is no session-only route, and
`$CODEX_HOME` is the user's. So a Codex session gets:

- the names and descriptions of the project's dummyPlane skills in its standing prompt (the profile's
  `developer_instructions`, after the memory), with how to read one;
- dummyPlane's `skills` and `skill` tools (below), which read them.

### Gemini CLI: dummyPlane's tools and its role file

Gemini CLI's docs (`docs/cli/skills.md`): skills come from built-ins, installed extensions' `skills/`, the user's
`~/.gemini/skills` or `~/.agents/skills`, and the workspace's `.gemini/skills` or `.agents/skills` (the latter wins
within a tier). The `dummyplane` extension the person linked once is one static folder for every session and every
project, so project skills put there would leak between projects and race between launches: it is left alone. A Gemini
session gets the same as Codex, the list in its role file (`DUMMYPLANE_ROLE_FILE`, read by the extension's
`SessionStart` hook) and the tools. Gemini is not installed here: unverified, like the rest of its column.

### Grok Build: nothing yet; `.agents/skills/` serves it

Grok Build's docs (`docs/user-guide/08-skills.md`, `05-configuration.md`, `09-plugins.md`): it reads `.grok/skills`,
`.agents/skills` and `.claude/skills` in the folder and up to the repository's root (trusted folders only), and
`[skills] paths` in `~/.grok/config.toml`. The `GROK_CONFIG` overlay "cannot … add a discovery source", and
`--plugin-dir` is for `grok agent … stdio` only. dummyPlane gives Grok no tools and no role yet (`cli/grok.rs`), so it
cannot serve dummyPlane's skills to it: a skill Grok should have is copied to `.agents/skills/` (or `.claude/skills/`)
from Library › Skills.

### Other CLIs

A CLI that gets dummyPlane's MCP tools can call `skills` and `skill`; one that gets none is served by nothing but its
own folders.

## Agent tools

- `skills`: every skill of the project, dummyPlane's first, then each folder's, with its description and folder.
- `skill` (`name`, optional `folder`): one skill's SKILL.md whole, and the files beside it by name.

They read; they never write. Writing a skill stays the user's: accepting a suggestion (the Suggestions inbox opens
Library › Skills on a new skill filled in, `showNewSkill`), or Library › Skills itself.

## Library › Skills

Beside Presets and Fleet types, in their layout (docs/design-system.md, Library). One list: the project's own
(`.dummyplane/skills`), its other folders', then what Claude Code finds on this PC, its plugins' last; a skill kept in several of them is one row, its
other copies under "Advanced" on its page; each row a skill's name and the first line of its description; a readable detail beside it: the
description, the instructions rendered as text, the files beside SKILL.md. dummyPlane's own skills are edited in place
(name, description, instructions; the other keys of its front matter, such as `allowed-tools` or `license`, are
kept as they are) and deleted; any skill is copied to another folder ("Copy to a folder"), which never
overwrites. "New skill" starts an empty one in `.dummyplane/skills`. An empty project says what a skill is and how one
is made.

A skill being written is kept until it is saved, cancelled or discarded, one per project, whatever tab or section is
shown meanwhile (`src/skills/unsavedSkill.ts`; in memory, so closing dummyPlane forgets it). Coming back opens its editor
as it was left, an edit still checked against the version it was read at. Anything that would take its place asks first:
a click in the list, "New skill", an accepted suggestion. A suggestion's skill counts as unsaved as soon as it opens.

## Safety (as the notes and the memory)

Only names and folder keys cross from the interface, never paths; a skill's folder is confined to the project
(`studio::resolve`), a linked folder is refused, a copy never follows a link nor takes a `.git`. Writes are checked
against the version read (`studio::write`); a new skill never overwrites one of that name. SKILL.md is at most 256 KB,
a folder copied at most 64 MB and 2,000 files, a list at most 500 skills per folder.

## Fleet worktrees

A mission agent's launch reads `.dummyplane/skills/` from the project's own folder (the node's project, as the memory
does), not from its worktree, so the worktrees need no copy of it. Its Claude agents take the session plugin like any
other.

## Open

- Interactive Claude Code with `--plugin-dir` is unprobed (print mode only): the real app is the check.
- A Codex or Gemini preset does not filter the listed skills yet (presets per CLI, AN-42).
- Grok Build waits for a tools route.
