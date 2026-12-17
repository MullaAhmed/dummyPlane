# Agent presets

Status: built and on main (2026-11-23). The rest of this page is the design it was built from.

## What it is

An agent preset is an ordinary agent terminal whose harness is set up in advance: the agent, its model, effort and
permission, the skills, plugins, MCP servers and subagents it gets, and instructions of its own. Presets belong to a
repo (a dummyPlane project): each repo has its own set.

Two uses drive it:

1. **A default state for a repo** without touching the real Claude config. Every new terminal in the repo starts from
   the repo's Default preset instead of `~/.claude` as it stands.
2. **Lean specialists for sub-agents.** A parent opens a sub-agent with `spawn_agent(preset: "Frontend")`. It no longer
   calls `installed_extras` (every skill, plugin and server with its description, all landing in the parent's context)
   or passes three lists, and the sub-agent loads only the Frontend kit.

Naming: "Team presets" (`src/presets/`, setting `presets.teams`) already exist and save a team's shape. These are
**Agent presets** in the interface; team presets keep their name.

## Where you see it

- **Right rail:** a Presets button beside Agents, Studio and Notes. It opens a pop-up beside it, to its left, as the
  Notifications bell's does, listing the repo's presets and marking Default and Sub-agent default. Click one, or drag
  it onto the canvas, to open a terminal with it; the pop-up goes once it has. "New preset" (also a + in its header) makes
  a blank preset and "New from template" picks one of the templates; each opens Settings › Agent presets on the result
  (a new preset chosen with its name ready to type, or the template's dialog), through a note the section reads once
  (`src/agentPresets/presetsIntentStore.ts`). "Edit presets" opens Settings › Agent presets as it was. The pop-up holds
  no lane and folds nothing (`src/agentPresets/PresetsPanel.tsx`).
- **Settings › Agent presets**, a section of the Settings page (`src/agentPresets/AgentPresetsSection.tsx`, registered in
  `src/settings/sections.tsx`): the repo's presets listed on its left like the Notes page's files, to create (blank or
  from a template), edit, duplicate and delete; the Default and the Sub-agent default are set by the pickers, below. One preset has these tabs:
  - General: name, agent (Claude, Codex, Gemini or Grok Build: the Agent select; changing it clears the model and the
    effort), model (or "the router decides"), effort, permission, and the two marks. A row or a tab shows where the
    CLI's capability cell is built (`src/agentPresets/parts.ts`); what it lacks is folded under "Not on <CLI>"
  - Skills, Plugins, MCP servers, Subagents: each item on or off (reuses `src/canvas/ExtensionList.tsx`). A name the
    preset holds that this folder lacks is listed missing, with why; a missing plugin offers its install
    (`claude plugin install`, in a terminal on the canvas). The MCP servers tab also lists the servers the
    preset carries itself, each saying what this PC lacks to run it (a command not on the PATH: what to install)
  - Instructions: text added to the agent's system prompt
- **Templates** (`src/agentPresets/templates.ts`): ready-made presets offered by "New from template", never created by
  themselves. Picking one shows what it sets up and what this PC lacks, then adds it as an ordinary preset. After
  the Frontend reviewer come the presets the fleet type templates' roles run on (docs/design/fleets.md), one per
  kit: Claude on the router's model, their role's skill alone or none, and the role's know-how as instructions.
- **The two defaults as pickers** (`src/agentPresets/DefaultPresetPickers.tsx`, 2026-12-11, NAV-02 of the Settings
  audit): "Default" and "Sub-agents", each a select with a None row, under the section's title and over the Presets
  pop-up's list (the same component, in the settings' own rows). Sub-agents lists Claude's presets alone. The list keeps
  its Default and Sub-agents tags, and Settings › Agents points from its Default agent row to them. The pickers are the
  one place the two are set: the editor's own "Default for new terminals" and "Default for sub-agents" boxes are gone
  (the user, 2026-12-11: they set the same thing twice on one screen), and the editor says which preset holds a mark by
  the tag over its tabs. In Settings the pickers stand in one line beside the section's tabs (`inline`).
- **Nothing is saved from a terminal.** The terminal's edit panel stays for one-off tweaks and shows which preset the
  terminal started from ("Preset deleted" when it is gone), what its last launch went without ("2 missing", with the
  names and why), and the preset's model, effort and permission wherever the terminal sets none of its own.

## How it applies

- **The real config is never edited.** dummyPlane already starts each Claude session with files of its own:
  `--settings` (skills through `skillOverrides`, plugins through `enabledPlugins`), `--mcp-config` with
  `--strict-mcp-config`, and `--append-system-prompt-file`. A preset fills those files; `~/.claude` and the repo's
  `.claude/` are only read.
- **A fixed set, not changes from your setup.** A preset lists what is on; anything installed later stays off in it.
- **The project's own skills too.** dummyPlane's skills (`.dummyplane/skills/`, docs/design/skills.md) are listed in a Claude preset's Skills tab as `dummyplane:<name>`, from "dummyPlane": a preset takes one only when it names it, like any other skill, and a new skill reaches an agent without a preset at once.
  This uses the mechanism `spawn_agent` picks already use (`src-tauri/src/agents/extras.rs`, `Pick`, `for_claude`,
  `for_codex`), not the edit panel's switches. The difference matters for context: a pick leaves an MCP server out
  of the session entirely, while the panel's MCP switch only denies its tools.
- **Subagents** are not a `Pick` kind today: a preset's subagent list goes through the edit panel's mechanism
  (`agentsOff`, denying `Agent(name)`).
- **Instructions** are appended to the system prompt file dummyPlane already writes (`prompts.rs`). Claude first; Codex
  when its equivalent is settled.
- **Layering:** the preset first, then the terminal's own one-off switches on top.
- **Missing items:** a preset naming something this machine or folder lacks (a plugin not installed, a skill since
  deleted) still launches without it, and the terminal shows "2 missing". A missing plugin offers Install, which runs
  `claude plugin install` in a terminal on the canvas, in plain sight.
- **Editing a preset** never changes a running agent. Its terminals show the restart offer they already show when a
  launch setting changes.

## Sub-agents

- `spawn_agent` gets an optional `preset` argument. Presets add a shortcut; today's way stays, unchanged, whenever
  no preset applies:

  | The parent gives | The sub-agent gets |
  |---|---|
  | `preset` naming one of the repo's presets | that preset; giving lists as well is refused |
  | `preset` naming none of them | refused, listing the repo's presets and saying to use the lists instead |
  | the three lists, no `preset` | today's way: `installed_extras`, then the lists |
  | neither, and the repo has a Sub-agent default | the Sub-agent default preset |
  | neither, and no Sub-agent default | refused, as today: the three lists are required |

- The tool's description lists the repo's presets, one line each, so the parent can choose without calling anything.
  A repo with no presets keeps today's description.
- **Model:** a preset that names a model wins. One left to the router takes the `level` the parent gives, as today.
- **Permission:** a preset that sets a permission wins too, over its parent's, a mission's night included (decided
  2026-11-23): a Frontend reviewer that works unasked is not held to the prompts of an "ask" builder. One that sets none
  inherits its parent's, as today, the mission's night rules with it. The sub-agent's payload carries no permission of
  its own in the first case, so the launch reads the preset's (`effectiveLaunch`), as it reads its kit.
  What a sub-agent inherits is its parent's *effective* permission: the field its terminal holds, else the permission of
  the preset the parent runs (`effectivePermission`, the precedence of `effectiveLaunch`). So a plain sub-agent opened
  by a preset sub-agent, or by a terminal launched from a preset, works under that preset's permission, and under a
  night keeps the night's (no git push) all the way down. A parent whose preset is gone, or whose presets cannot be
  read, passes on its own field only.
- **Fleet, mission and manager agents** keep their own role setups in the first version; presets don't apply to them.
- Mission worktrees are the same repo, so they see the same presets.

### No limit from the parent (decided 2026-11-23)

Today a sub-agent gets no more than its parent has, when the parent is itself restricted
(`ceiling_of` and `within` in `extras.rs`). That limit goes, for every sub-agent, with or without a preset: a
sub-agent can be given anything its CLI lists in its folder, whatever its parent runs with. This is what lets a parent
on a lean preset open a Frontend sub-agent with Playwright.

What stays:
- Only names the CLI lists are accepted (`check`).
- A project MCP server the user hasn't approved never runs.
- dummyPlane's own MCP server is always kept.
- The switches in the sub-agent's own edit panel still win over what it was given.

Change:
- Rust: remove `Ceiling`, `Spawner`, `ceiling_of`, `within` and `Pick.ceiling` from `extras.rs`, and their uses in
  `codex_profile.rs` and `commands/agents.rs`. Payloads already saved with a `ceiling` are still read; it is ignored.
- Interface: stop carrying the ceiling in `src/agents/spawn.ts` and `src/ipc/subagentExtras.ts`.
- Prompts (`prompts.rs`): drop "A sub-agent gets at most what you have yourself…" in both places, and the manager's
  "the skills, mcp_servers and plugins you give it are the most its sub-agents can get".
- Tests that check the limit are rewritten to check that it's gone.

## Agents and presets (2026-12-11)

- **Guides**, shipped as the output guide is: a SKILL.md bundled with the app (`src/agentPresets/skills/choose`,
  `…/research`) and answered by the MCP tool `preset_guide` (topic `choose` or `research`, `src/agentPresets/guide.ts`),
  never installed in `~/.claude` or a repo's `.claude`. `choose` says which preset a sub-task takes in spawn_agent, when
  the Sub-agent default applies and when to give the three lists; `research` says how to research better skills,
  plugins, MCP servers and models for a preset on the web, vet them, and propose them.
- **Tools** (`src/mcp/presetTools.ts`, an ordinary agent's only): `list_presets` reads the repo's presets (env values of a
  carried server never shown); `create_preset` and `update_preset` **propose**, they never write. Only the user writes a
  preset (Decided 1): a preset's permission wins over its parent's and a carried server is a command run at launch, so a
  write of an agent's would let it start a sub-agent with more than it has. A proposal waits in memory
  (`src/agentPresets/proposals.ts`, one per agent and preset, 20 a project at most), checked as the write will be; the user
  is told by a toast with Review and a bell entry, and answers on its card at the top of Settings › Agent presets
  (`ProposalCard.tsx`): each field now and proposed against the preset as it stands, the whole instructions, each carried
  server's command line and env, a looser permission flagged, the agent's reason and sources as text. Apply saves it
  (with an Undo while the preset is unchanged since), Decline drops it, and the agent hears either in its terminal. The
  Presets pop-up says when proposals wait. No tool sets the Default or the Sub-agent default.

## Decided

1. **Storage: dummyPlane's database, keyed by the repo** (like `command.history.<project>`). Only the user writes a
   preset; nothing goes in the repo, so presets aren't shared through git. Files in `.dummyplane/presets/` were
   rejected: a cloned repo, or any agent with write access, could author a preset, permission mode and instructions
   included.
2. **Claude first, then the others (AN-41, AN-42).** A preset runs on one CLI (`preset.agent`) and applies to a terminal
   of that CLI alone. Codex takes the three lists (as a sub-agent's pick, `extras`), model, effort, permission and
   instructions (in its profile's `developer_instructions`); Gemini takes model, permission and instructions (in the role
   file its extension hands over, once linked); Grok Build takes model, effort and permission. Subagents and carried
   servers are Claude's own files. `spawn_agent(preset)`, a Fleet's plan and a fleet type's roster still take Claude's
   presets alone (`agentPresets/repo.ts`), and the project keeps one Default and one Sub-agent default pointer for all
   CLIs: a Default is applied to a new terminal of its own CLI only.

## Not settled by reading the code

- Whether `--strict-mcp-config` also keeps claude.ai connectors out; `extras.rs` says a connector "is left out" of
  what can be picked. If they still load, presets can't remove them.
- Synced skills (`anthropic-skills:*`) appear in the listing; check that `skillOverrides` turns them off.

## How we'll know it works

A Claude session started from a preset shows only that preset's skills, plugins, MCP servers and subagents in
`/context`, and a parent that opens a sub-agent with `preset` never calls `installed_extras`.

## Touch points

- Rust: `src-tauri/src/agents/extras.rs` (picks and the limit), `claude_settings.rs` and `mcp_files.rs` (session
  files), `prompts.rs` (instructions), a migration or settings key for storage.
- Interface: a new `src/agentPresets/` (the Settings section, the panel, the store), `src/shell/ActivityRail.tsx` (rail button),
  `src/canvas/ExtensionList.tsx` (reused), `src/canvas/TerminalEdit.tsx` (shows the preset).
- Sub-agents: `src/mcp/agentTools.ts` (the `preset` argument and the list in the description), `src/agents/spawn.ts`.

## First preset to ship: Frontend reviewer

- Claude with Microsoft's Playwright MCP, headless: screenshots, accessibility tree, clicks, console.
- Skills: `impeccable`, `design-taste-frontend`. The know-how to bring up a preview for each kind of project (dev server,
  static folder, Storybook, faked backend for Tauri or Electron) lives in its instructions, not in a skill: a skill
  dummyPlane installed would have to be written into `~/.claude` or the repo, which presets never do.
- Instructions: shoot the builder's page at three sizes and in each theme, then send findings and PNG paths back with
  `message_agent` and put the shots on the canvas with `show_output`. Repeat until it passes.
