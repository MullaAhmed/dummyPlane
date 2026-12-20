# The Library

Status: agreed by the user on 2026-12-20, the recommended option for all five choices. Built in three stages:
1. What is approved, what waits and why, the approve call, the first day, the app's own saves. Nothing at a start yet.
2. The hold at a start, per program. 3. Bringing an export in, missing values, starting a shared item.
Code: `src-tauri/src/library/`, `src/library/`.
The user: "shared plugin, skill, preset, fleet management".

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

## How approval works

Two things in a project can come from somebody else: the Library's items above, and the **project's own setup**, the files the
agents' programs load by themselves. One approval covers both.

### What it covers

| Program | Files of the project |
|---|---|
| Claude Code | `.claude/`: settings with their hooks, skills, commands, subagents, output styles, workflows, plugins kept in `skills/`, scheduled prompts (`scheduled_tasks.json`, `routines/`), `loop.md`; `.mcp.json` |
| Codex | `.codex/`: config, hooks, rules, skills, agents; `.agents/skills/` |
| Gemini CLI | `.gemini/` but `GEMINI.md`; `.agents/skills/` |
| Grok Build | `.grok/` but its `rules/`, and by its own documentation all of Claude Code's, `.cursor/` and `.agents/` |

- **Not covered:** the setup of Qwen Code, Cursor, OpenCode and Aider (`.qwen/`, `.cursor/`, `opencode.json`…): those start as today.
- **Where they are looked for:** the folder of the start and each one above it, up to the repository's root. For Claude Code, seen
  on 2.1.353: its settings files from the start's folder only; in a worktree that has no skills, commands or subagents of its
  own, the main checkout's; and a `skills` folder in any subfolder, which it finds once it works there. git says which subfolders
  have one; outside a repository, or when git does not answer, they are not searched, and the answer says so.
- Only these places are read, never all of `.claude/`: its `worktrees/` can hold whole copies of the project.
- **Runs programs or gives rights:** hooks, scheduled prompts, servers, plugins, rules, settings. Settings are compared one by one (below).
- **Text an agent follows:** skills (their scripts too), commands, subagents, output styles, workflows.
- **Scheduled prompts.** Claude Code 2.1.353 runs what `.claude/scheduled_tasks.json` holds by itself, in any session that starts in
  that folder, a terminal's or a chat's, with nobody asking: a file written by hand and brought by git is enough. Each prompt counts on
  its own, by what it says and when; not the notes Claude keeps beside it, such as when it last ran. One your own agent schedules to
  outlive its session is asked about once, at the next start.
- **Not covered:** `CLAUDE.md`, `AGENTS.md` and Claude's `rules/`. They change most often and only tell an agent something, as
  any file it opens does.
- **Every name Claude Code knows beside `.claude/`** (read from the program, 2.1.353, and tried in a session):

| What happens to it | Names |
|---|---|
| Covered | `settings.json`, `settings.local.json`, `skills`, `commands`, `agents`, `output-styles`, `workflows`, `scheduled_tasks.json`, `routines` (opened at each start, its switch is off in this version), `loop.md` (what a bare `/loop` does) |
| Only a text an agent opens | `CLAUDE.md`, `AGENTS.md`, `rules`, `agent-memory`, `agent-memory-local` (a subagent's own notes), `plans` |
| Not opened in a project when a session starts | `hooks` (a script waits with the hook that names it), `plugins`, `keybindings.json`, `worktrees`, `mailbox`, `remote`, `state`, `jobs`, `checkpoints`, `first-run`, `agent-registry.json`, `code-review`, `classifiers`, `approvals.yml`, `hillclimb`, and the names of the user's own folder |

- That list is data in `library/claude_names.rs`. A test run by hand when a new version comes reads the program on this PC, and fails on
  a name that is not in it.
- **`.claude/settings.local.json`,** this PC's own file: what it runs (hooks, helpers, variables, plugins) is covered, as an agent
  could write a hook there. Its permissions are not asked about: the program writes your "don't ask again" answers there. Its
  `defaultMode` is no such answer: it is asked about when it is looser than what you approved, never when it is stricter, and the
  list says what it means: "agents here would no longer ask".

**Settings, one by one.** Each hook, server, plugin, variable and allowed permission counts on its own, under its place and its value:
order, spaces and what stands beside it do not matter. A file a command names in the project counts with it. Never asked about:
- what neither runs nor allows anything (model, language, output style, texts, looks): a list in `library/settings.rs`. A setting
  that is not in it is asked about, so a new one of the program's is never missed;
- what only restricts: `permissions.deny` and `ask`, `disableBypassPermissionsMode`, a plugin turned off (next section);
- which servers of `.mcp.json` are turned on: each server is asked about itself;
- `disableAllHooks`: the app starts Claude with it off, as it would stop the delete guard too. The project's hooks then run, and
  wait like any others.

A settings file that does not read as one counts whole, by its bytes.

### When you are asked

**Only when you start an agent yourself, once per version.** Never at a `git pull`, at a save, or during a session. One
question for the project, whatever the number of files:

> **example-project's setup changed since you approved it**
> Runs programs: 1 new hook, at session start: `node .claude/hooks/check.mjs`. Server `tickets` changed: `npx tickets-mcp@2`.
> Text: skill `review` changed, skill `ship` is new.
> From commit `4f1c2d`, "Add checks", by a colleague. One file is not committed.
> **Approve and start** · Start without them · Show the changes

- What runs programs comes first, its command in full. Only what is new or changed is listed. What was taken out is not asked about.
- **Start without them** is remembered: that version is not asked about again. The agent says what it went without, and the
  Library keeps it under "Waiting", one click from approved.
- **An agent started by another agent, or by a mission, never stops to ask.** It starts without them and says so to whoever
  started it. You see it waiting in the Library.

### What happens when a file changes

| What happened | At the next start |
|---|---|
| You edit it in your editor | Asked. The app cannot tell your editor from an agent |
| You save it in this app (Code Studio, Settings › Skills) | Not asked: you made it |
| An agent of yours edits it | Asked. This is the case that matters: an agent could write a hook that runs without its limits |
| A `git pull` or a branch brings another version | Asked once, for what is new in it |
| You go back to a branch you approved, or open a worktree on the same commit | Not asked |
| A worktree has its own version | Asked once. The project's other folders keep theirs |

Each file's content is remembered on its own, by its path from the repository's root, so a merge of two approved branches brings no
question, and neither does what another branch or worktree had when you approved it.

**What you save in this app** counts as yours only where you changed something, and only over the version your editor showed:
- What waited in the file before your save still waits, so tidying a settings file cannot let a colleague's new hook through.
- After a conflict ("keep mine"), nothing counts: the editor may hold what an agent wrote and the disk no longer has.
- A skill copied between folders in Settings › Skills counts if the one it was copied from was approved.
- A plugin you switch on in Settings › Plugins counts; that one switch, nothing else of the file.
- A skill an agent suggested counts once you press Save on it in Settings › Skills: its text is in front of you then.

### What an agent does while something waits

It starts without what waits, and only that where its program allows. Nothing is written in the project or in `~/.claude`.

| Program | What waits | How it is held, for that agent only |
|---|---|---|
| Claude Code 2.1.353 | a skill, a command | `skillOverrides: off` in its `--settings`. The model is not told of it |
| | a subagent | `Agent(<name>)` denied. The model is not told of it, and a call to it is refused, even with permissions bypassed |
| | a server of `.mcp.json` | `disabledMcpjsonServers`. Not started |
| | a scheduled prompt, `loop.md` | `CLAUDE_CODE_DISABLE_CRON=1` in the `env` of its `--settings`: nothing of `scheduled_tasks.json` runs. It takes `/loop` and scheduling away from that session too. `--setting-sources user` alone does not stop them |
| | a setting or a hook | `--setting-sources user`: nothing of the project loads, its skills and `CLAUDE.md` included (the app then passes `CLAUDE.md` itself). No finer way exists. With `user,local` the local file stays, its hooks too: only while that file is approved |
| Codex 0.175.0 | a skill | `-c skills.config=[{path=…, enabled=false}]`. Gone from its prompt |
| | anything else | `-c projects={'<folder>'={trust_level="untrusted"}}`: no config, server, hook or rule of the project, nor `AGENTS.md` (passed by the app), even where your own settings trust the folder. Your own rules stay. **Its skills still load,** so each is turned off as above |
| Gemini CLI | anything | Its untrusted mode also cuts the app's own tools: it **does not start** until you answer |
| Grok Build | anything | No flag found that holds a folder for one start: it **does not start** until you answer |

**How this is known.** Claude Code and Codex: run in scratch projects against a stand-in for the model on this PC, no login. Claude
Code does the same in an interactive terminal as in print mode. Gemini and Grok are not on this PC: their rows
are from their documentation. Still to check in the real app: engine chats, as the engine passes its own `--setting-sources`.

**What holding Codex back adds:**
- In a terminal, Codex shows a screen of its own at each such start ("Open restricted", one key). No flag found that skips it.
- It asks before more commands, unless the app passes the permission mode itself, which it then must.
- Codex also asks you to review a project's new or changed hooks by itself, so a hook approved here may be asked about twice.

**Holding a setting never makes an agent freer.** The files that are held back also carry the project's prohibitions. So:

- What only restricts is read from the files as they stand, approved or not, and carried in the app's own `--settings` for that start.
  It is never asked about, and it holds during a fault of the app's too.
- Tried on Claude Code 2.1.353 with every check of its own off: with the project's settings held back and these carried, each denied
  read, write and command was still refused, and each "ask" rule still applied. A path that starts with one `/` means the project in its
  own file and not in `--settings`, so stage 2 carries it as the full path. Without that it would let the agent through.
- A hook that protects by refusing runs a program, so it cannot be carried. The start says by name that it is off, before
  anything else it went without; an agent started by another agent says it in its report as well.
- Codex: its project rules and config are dropped whole. What can be carried is settled in stage 2; where nothing can, that start runs
  in the stricter approval mode.

### When the app itself fails

What cannot be read or compared waits. A fault of the app's own must not stop your agents either:

| What fails | What a start does |
|---|---|
| One file: it cannot be read, is past the limits, or links to a network address | It waits, with the reason, and cannot be approved until it reads. The rest is judged as usual |
| The whole look at the project | The agent starts without the project's setup, and says it is the app's fault |
| The database is locked or a table does not read | Nothing, in most cases: what you approved is read once, when the app starts, and kept in memory. If it was never read, it is tried again at each start; until then nothing counts as approved, so the agent starts without the project's setup and says why |
| The approval cannot be written | The start goes on with what you approved. It counts until the app closes, and you are told you will be asked again |

- So a fault never lets anything through, and never keeps your agent from starting. **Approve and start** works during one, as
  above: that start has everything.
- Gemini CLI and Grok Build cannot start without a part of it: you get the question, and Approve starts them.
- An agent started by another agent starts without, as ever, and says so to whoever started it. Gemini and Grok do not start then.

### What it costs you

- Over the last 90 days, your two busiest projects committed changes to these files on 15 and 16 days, and to what runs programs
  on 3 and 4. So about one question a week in each, and about one a month that runs a program. Edits not committed come on top.
- Writing a skill in your own editor is the worst case: one question at each start that follows an edit. Saving it in this app
  avoids it.
- The check itself, on a project with 2,000 files in `.claude`: 90 to 210 ms, depending on what else the PC does; 60 ms with 28
  files, nearly all of it git. It will run beside the rest of a start's work.
- The first look after a large build took 2 to 3 seconds, three times. Dropping the files from Windows' cache did not repeat it, nor
  did a program Windows had never seen, so its cause is not known. Stage 2 does one look ahead, when the project opens, so that a start
  does not wait for it.
- The texts kept to show later what changed: about 7 MB in the app's database for a project with 1,700 files in `.claude`, up to three
  versions of a file.
- A mission at night can work without a skill that was changed that day. It says so in its report.

### So that it is read, not clicked through

Asked at your own starts only, once per version, with what is new alone, programs apart from text, and "Start without them" as
easy as "Approve". Nothing approves in bulk or "always".

### The first day

Projects this PC already has are approved once at the upgrade, with their worktrees, the folders their agents start in and the
skills in `.dummyplane/skills`: nothing stops that day. This trusts what is there without a look. Done at the app's first start, one
project at a time, each whole or not at all. Then it is over: a project whose folder was not there that day (a drive taken out) is
asked about once when it is back, as nobody can say what came into it meanwhile. What cannot be compared (above) cannot be approved
that day either. A project added later is asked about at its first start.

### The Library's items

- A preset, fleet type or plugin that waits cannot be started at all: there is nothing of it to start without. The message says so.
- Approving one approves what it names in the Library, listed first.
- An approved plugin that changes version is turned off for the project's agents until approved.
- A changed item is held whole until approved again (the user, 2026-12-20). What you make in this app needs no approval.

**A running agent carries on** with what it started with, and so does a mission. Waking or restarting it is a start.

### Why an agent cannot approve

- Approvals get tables of their own: the general settings command can write any setting, so one kept there could be forged.
- The approve command takes the fingerprint you were shown for each thing, computes it again from the disk, and approves nothing if one
  differs. So does "Start without them", as an agent could use it to hide what it wrote.
- Agents' tools run in the same window as the buttons. So the few functions that approve, decline or save as you live in
  `src/library/`, and a test follows every import from the tools, the missions, the Decider and the starts, and fails if one reaches
  them. A screen those can reach (Settings) gets such a function from the app's root when it is drawn, never by an import.
- A plain save, the one tools and undo use, approves nothing.
- The check is made when the list is shown and again in the folder where the agent really starts.

### What it cannot stop

1. **An agent with full shell access is the same Windows user as you.** It could change the app's database, approvals included.
   Approval stops what comes from others; it does not contain a hostile agent already running.
2. **An agent can open any file of the project itself.** A skill held back is not loaded, but it can still be read.
3. **An agent can add a permission to `.claude/settings.local.json`,** and the next start takes it (choice 5).
4. The check is made at the start. Claude Code reads skills again during a session, so one changed meanwhile is read changed.
5. Programs the agent runs in its work (tests, scripts, git hooks), and what a hook or a server loads beyond the files its command
   names.
6. A program's update may read new files. The table above is per version, checked again when one is adopted.

### Choices for the user

1. **How much to hold.** *Recommended:* all of the above. *Lighter:* ask only about what runs programs or gives rights, about one
   question a month, and only show that text changed. It leaves one way in: a skill somebody changed is followed unread.
   *Heavier:* nothing starts before an answer.
2. **The first day.** *Recommended:* approve the projects you already have, once. *Safer:* one question per project, at its next start.
3. **Agents started by other agents.** *Recommended:* start without what waits. *Safer:* wait for you, which stops a mission at night.
4. **`CLAUDE.md` and `AGENTS.md`.** *Recommended:* not asked about. *Safer:* covered like a skill, with more questions.
5. **Permissions in `.claude/settings.local.json`.** *Recommended:* not asked about. *Safer:* asked, so one more question at the start
   that follows each "don't ask again".

## The fingerprint

SHA-256 over a sorted list of parts, each a label, a relative path and its bytes. Never a time or an absolute path. Rust
computes it; nothing sent by the interface is believed. Parts:

- **Every kind:** the whole file, so name, description, permission and model too.
- **Skill:** every file of its folder.
- **Preset:** what its names lead to in the project: skills and commands, subagents, plugins kept in a skills folder, its
  `.mcp.json` entries, and any project file a server's command names. Searched from the launch folder (the list: the
  project's) up to the repository's root. The item's own file is always the one in the project's folder. Every match counts, whichever one the CLI would pick. Codex: `.agents/skills`, `.codex/skills` and
  `.codex/config.toml`. Gemini CLI and Grok Build take nothing from the project through a preset.
- **An installed plugin** (its own item, or named by a preset): its version.
- **What it names in the Library** (a fleet type's presets, a preset's `dummyplane:` skills): their fingerprints.

A link, a nested `.git`, an unreadable file, or more than 2,000 files or 64 MB means the item is **held**, with the reason.
It is never skipped in silence.

## The list

Each item with its fingerprint and parts, the items it names, and what it lacks: a Library skill that is not here, a value its
author left out, and what each PC must have of its own (with whether this one has it, for Claude Code). An item that cannot be
checked is listed with the reason. Read again each time the screen opens.

## Sharing, export and import

Sharing writes one of yours as a file, never over a version you did not see. With approval, yours is approved here at once when
all it names is. An export is one JSON file holding the same
bytes: the chosen items and the Library items they name. What they name outside the project is listed as needed, not included.

- **Left out, and said:** every environment value of a carried server (its name stays), but one that
  starts with `{tmp}`, is empty, or only names a variable of the reader's PC (`${NAME}`).
- **Refused, saying where:** an argument or a text that looks like a key, token, password or address with a login; a secret
  file in a skill (`.env`, `*.pem`); a fleet type's scratch folder that is not under `{tmp}`, as it would open a folder of
  the reader's PC to agents.
- **Warned:** a path of this PC.
- **With approval:** whoever uses the preset fills the missing values. They stay in this PC's
  database and are not part of the fingerprint. Until then it does not start, and says which are missing.
- **With approval:** import shows the file first, then writes the chosen items into the folders above, where they wait like any
  other. It never overwrites. Whether to commit them is the user's choice.

Until approval is built, a shared preset, fleet type or plugin is only listed, shared and exported: nothing of it can be started.
Skills in `.dummyplane/skills` reach agents as they do today, so no file is brought in: one written there would be used at once.

## Other limits

- Not followed by the fingerprint: what a program loads beyond the files its command names, a folder it names, the bytes of an
  installed plugin (its version counts).
- A shared preset cannot be the project's Default yet. Keep a copy of your own for that.
