# The Library

Status: agreed by the user on 2026-12-20, the recommended option for all five choices. Built in three stages:
1. What is approved, what waits and why, the approve call, the first day, the app's own saves. Nothing at a start yet.
2. The hold at a start, per program. 3. Bringing an export in, and "Add to mine". Starting from a shared file itself is for later
   ("Designed, not built").
Code: `src-tauri/src/library/`, `src/library/`.
The user: "shared plugin, skill, preset, fleet management".

One place per project for four kinds of item: plugins, skills, agent presets and fleet types. An item is **yours** (made
on this PC, used as today, never asked about) or **shared** (a file in the project, whoever wrote it).

**The rule.** An agent can never approve. A shared item does nothing until the user approved that exact version. One byte
changed in what it would run or read, and it waits again. Until then nothing of it reaches a launch. An approved preset or fleet
type is used as one of yours, once you press **Add to mine**.

## Where each kind lives

| Kind | Yours | Shared |
|---|---|---|
| Preset | database, `agentPresets.<project>` | `.dummyplane/library/presets/<key>.json` |
| Fleet type | database, `fleetTypes.<project>` | `.dummyplane/library/fleets/<key>.json` |
| Plugin | installed by you (Library › Plugins) | `.dummyplane/library/plugins/<key>.json`: its id, marketplace and version, never its code |
| Skill | `.dummyplane/skills/<name>/`, written by this app | the same folder, written by anything else |

- One file per item, so two people rarely edit the same one. An unknown field is refused, so nothing in a file goes unshown.
- **A shared item gets into the two database keys by "Add to mine" alone.** What they hold counts as the user's. The shared one keeps
  its file and has the id `shared:<kind>:<key>`; the copy has an id like any of yours.
- A shared fleet type names its presets by key, as a local preset id means nothing on another PC.
- A name means one of yours: a shared one is started by no name.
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
  have one, whatever the letters (`.Claude` is the same folder to Windows), and each repository inside the project, submodule or not,
  is asked too. When git does not answer within five seconds, the subfolders it last named are looked at, and the answer says that
  there may be more. Outside a repository they are not searched, and the answer says so.
- **Not searched in subfolders:** what git ignores, in the project or in a repository inside it; what stands behind a link to a folder,
  on macOS and Linux; and linked worktrees under `.claude/worktrees/`, each looked at when a start is made there.
- **Two known gaps there, for later.** In both an agent can write a skill that Claude Code loads once it works in that folder, with nobody
  asked; git brings neither.
  - **A worktree under `.claude/worktrees/`.** Looking into them adds about 40 ms a worktree to each start (0.7 s for 16, git's two lists
    alone, measured on 2026-12-20), and a copy that differs would turn the project's own skill of that name off too. The way: ask nothing
    for a file approved at the same place in the project, and turn off the copy alone by its long name (`<folder>:<skill>`), which
    2.1.353 takes only while a second skill of that name is loaded: once the project's own goes away, the copy comes on under the
    short name (tried on 2.1.358).
  - **A subfolder whose `.claude` alone is ignored** (`pkg/.claude/skills/x`, with `.claude/` in a `.gitignore` and `pkg` not). 2.1.353 loads
    it, and not one whose folder is ignored itself (tried). The way: look for a `.claude/skills` in each folder git lists.
- **A file where a program wants a folder holds nothing back:** no program loads anything by it. Git on Windows writes a link as a small
  text file, so a `.claude/skills` that links to `.agents/skills` is one there.
- **Above the project, outside a repository,** Claude Code looks for skills, commands and subagents in every folder up to the top of the
  disk, though not for settings. In a repository it stops at its top. They are looked at too, each named by its whole path; your own `~/.claude` is yours.
- **A folder added to a start** (the project's scratch folder, a mission's): agents write there, so nothing of it is anybody's setup.
  It is always left out, there is nothing to approve, and the person is not told of it (all below tried on 2.1.353 to 2.1.358).
  - **The settings of a Claude terminal and of a chat's kit give it** (`permissions.additionalDirectories`), not `--add-dir`: by the flag
    Claude Code loads its skills, commands and subagents, one written while it runs too. By the settings it loads none, and asks no
    more and no less, in each mode of a chat too.
  - Nor is anything of it turned off by name: `skillOverrides` with the name of a copy takes your own skill of that name along, and
    the project's; a plugin's stays.
  - **What is left:** where the folder lies in the one the agent works in and git does not ignore it, Claude Code loads the skills below
    it once it works there. There they are looked for and turned off by name, and the agent is told. It loads those in
    `node_modules`, `target` and `.git` too, so none is passed over. The look stops after 500 ms or 5,000 folders, and the agent is told
    that as well: it is no silence of git's.
  - **A chat's kit is not named by what is found there.** Agents write there all the time and the look may stop sooner or later: each
    time, every open chat would move to another kit, and so to another Claude. Where git says that the folder is not ignored, the kit is
    that chat's folder's own; what is found is written into it, for its next Claude, as a terminal hears of it at its next start.
- Only these places are read, never all of `.claude/`: its `worktrees/` can hold whole copies of the project.
- **Runs programs or gives rights:** hooks, scheduled prompts, servers, plugins, rules, settings. Settings are compared one by one (below).
- **An add-on with code of its own,** kept in a folder of `.claude/skills`, is more than a skill: it can refuse a call, and it can answer
  for you what dummyPlane asks. It is a kind of its own, named first and in those words. Every file of its folder counts, so a change
  in its code alone makes it wait again, and Claude Code takes no code for it from outside that folder. A start without it leaves it
  out and keeps the skills beside it (all tried on 2.1.353). Allowing one by its name is this same approval, so that no agent can.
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
| You save it in this app (Code Studio, Library › Skills) | Not asked: you made it |
| An agent of yours edits it | Asked. This is the case that matters: an agent could write a hook that runs without its limits |
| A `git pull` or a branch brings another version | Asked once, for what is new in it |
| You go back to a branch you approved, or open a worktree on the same commit | Not asked |
| A worktree has its own version | Asked once. The project's other folders keep theirs |

Each file's content is remembered on its own, by its path from the repository's root, so a merge of two approved branches brings no
question, and neither does what another branch or worktree had when you approved it.

**What you save in this app** counts as yours only where you changed something, and only over the version your editor showed:
- What waited in the file before your save still waits, so tidying a settings file cannot let a colleague's new hook through.
- After a conflict ("keep mine"), nothing counts: the editor may hold what an agent wrote and the disk no longer has.
- A skill copied between folders in Library › Skills counts if the one it was copied from was approved.
- A plugin you switch on in Library › Plugins counts; that one switch, nothing else of the file.
- A skill an agent suggested counts once you press Save on it in Library › Skills: its text is in front of you then.

### What an agent does while something waits

It starts without what waits, and only that where its program allows. Nothing is written in the project or in `~/.claude`.

| Program | What waits | How it is held, for that agent only |
|---|---|---|
| Claude Code 2.1.353 | a skill, a command | `skillOverrides: off` in its `--settings`. The model is not told of it |
| | a subagent | `Agent(<name>)` denied. The model is not told of it, and a call to it is refused, even with permissions bypassed |
| | a server of `.mcp.json` | `disabledMcpjsonServers`. Not started |
| | a plugin kept in `skills/` | `enabledPlugins: false`, under its `<name>@skills-dir` |
| | a workflow | `disableWorkflows`: all workflows, yours too |
| | an output style | Claude's own style, only where that one would have been used |
| | a scheduled prompt, `loop.md` | `CLAUDE_CODE_DISABLE_CRON=1` in the `env` of its `--settings`: nothing of `scheduled_tasks.json` runs. It takes `/loop` and scheduling away from that session too. `--setting-sources user` alone does not stop them |
| | a setting or a hook, or a text whose name may be read two ways | `--setting-sources user`: none of the project's files is loaded. No finer way exists. What goes on all the same is below |
| Codex 0.175.0 | a skill | Turned off by its file, in the profile the app writes for that terminal. Gone from its prompt |
| | anything else | The folder, each one above it up to the repository's root, and a worktree's main checkout, marked untrusted in that profile: no config, server, hook or rule of the project, even where your own settings trust the folder. Your own rules stay. **Its skills still load,** so each that waits is turned off as above |
| Gemini CLI | anything | Its untrusted mode also cuts the app's own tools: it **does not start** until you answer |
| Grok Build | anything | No flag found that holds a folder for one start: it **does not start** until you answer |

**What goes on where Claude Code loads none of the project's files:**

| | |
|---|---|
| Goes on | your approved hooks, variables, permissions and other settings, all that only restricts, `CLAUDE.md` with what it imports, `rules/`, and by the app's hand `CLAUDE.local.md` and the `CLAUDE.md` of the folders above |
| Off with the rest, though approved | the project's skills, commands, subagents, styles, workflows, plugins and `.mcp.json` servers |

- The agent is told what it goes without, in its instructions: what may refuse a call first, then a hook that may keep an agent from
  stopping and a plugin that may bring hooks, both in those words and no refusal, then the rest, by kind and name. A name is cut to a name
  (60 characters, letters and a few signs), as somebody else wrote it.
- **Whoever started it reads the same line in its report,** whether or not the agent says so itself.
- The skills in `.dummyplane/skills` are given by the app, so the app leaves out those that wait, for every program. The `skills` and
  `skill` tools do not give one either.

**How this is known.** Claude Code and Codex: run in scratch projects against a stand-in for the model on this PC, no login. Claude
Code does the same in an interactive terminal as in print mode. Gemini and Grok are not on this PC: their rows
are from their documentation.

- **Names, on Claude Code:** a skill goes by its folder, one of a subfolder of the project too, and a command by its file, whatever
  `name:` says inside; a subagent and a plugin go by the name inside. A `SKILL.md` in a folder of commands goes by that folder (`a:b`, or `commands` in none). Two skills of
  one name go off together: the approved one is then named among what goes with it. A subagent whose front matter could be read two ways has the whole project held.
- **Codex:** a skill turned off in the profile stays off where the project's own config turns it on, by its file or its name. With only
  the subfolder marked untrusted, the config at the repository's root was still loaded, so the root is marked too. Codex looks a folder
  up by where it really is, in small letters: one marked as it is written, or by a link to it, stayed trusted. So each is marked by
  its real path too.
  A list of skills on the command line replaces another there, but counts beside the one in the profile, and beside yours.

**The engine's chats** (engine 0.1.16, the real Claude Code, a stand-in for the model):

- The `--setting-sources user` in a chat's own arguments wins over the one the engine passes. Nothing of the project ran or was told;
  a scheduled prompt did not fire.
- Chats of a project share a kit of files. A folder where something waits gets a kit of its own, named by what is off and what goes
  on: a running Claude keeps the settings it started with, so that another thing held, or one approved, is another kit and another
  Claude. Its report then says what it has. A dev server the chat had started ends with the Claude it leaves.
- **Before each turn of a chat at rest** its folder is looked at again, and the chat is moved when its kit is now another. A chat at
  work goes on with what it started with.
- The engine hands the settings over on the command line, which Windows limits. Past 24,000 characters the list of what may go unasked is
  dropped first, so the chat asks more, never less; past it still, the chat says why it does not start.
- Of the project's variables, `T3CODE_*` are left out there, approved or not: they say which chat the delete guard hears. An approved
  proxy goes on: a company's chat may reach its model by it alone.
- A prompt you schedule in the engine runs without a message of the app's: it goes by the look of the chat's last turn.

**What can take the delete guard away in Claude Code 2.1.353.** The guard is a hook, and a hook that does not arrive lets the command run.
Claude Code takes its settings files up while it runs, and an agent can write its project's.

- **A list of addresses** (`allowedHttpHookUrls`) without the app's: the hook was not sent, also when the list was written while it ran.
  Claude Code joins the lists of all files, so the app's address is now in the settings of every start, held or not. Where nobody set
  a list, `*` stands beside it and other hooks go on as before. A list of the variables hooks may send (`httpHookAllowedEnvVars`)
  is met the same way, as a chat's hook names its chat by one.
- These two, `sandbox.network` and `T3CODE_*` in a project's settings wait like what gives rights, and the line says "It can
  switch off dummyPlane's check before deletes". Of a sandbox that waits, the refused domains go on, but for those that name this PC.
  What a sandbox's network rules do to the hook is not tried: there is no such sandbox on Windows.
- **A proxy does not** in anything tried: with `HTTP_PROXY`, `HTTPS_PROXY` and `ALL_PROXY` from the project, the proxy alive or dead,
  `claude -p` sent the hook to `127.0.0.1` straight there. No run through the engine has shown one lost either.
- The status line's `curl` did follow such a variable, and sent the app's token to the proxy. Its config now says `noproxy`.
- `T3CODE_THREAD_ID` in a project's settings replaces the chat's own, and Claude Code takes it up while it runs. So the guard keeps to
  the chat a session was first heard as, which is before it could write one; its sub-agents are heard under the same session. A call
  that names no chat of the app's asks, in a session where nobody can answer it is refused. **What is left:** a session whose very first
  call names another chat of yours is judged as that one. It takes that chat's id, and a variable you approved.

**What holding Codex back adds:**
- In a terminal, Codex shows a screen of its own at each such start ("Open restricted", one key). No flag found that skips it.
- It asks before more commands, unless the app passes the permission mode itself, which it then must.
- Codex also asks you to review a project's new or changed hooks by itself, so a hook approved here may be asked about twice.

**Holding a setting never makes an agent freer.** The files that are held back also carry the project's prohibitions. So:

- What only restricts is read from the files as they stand, approved or not, and carried in the app's own `--settings` for that start.
  It is never asked about, and it holds during a fault of the app's too.
- Tried on Claude Code 2.1.353 with every check of its own off: with the project's settings held back and these carried, each denied
  read, write and command was still refused, and each "ask" rule still applied. Tried again with what the app's own code writes: 24 calls
  in the project and in a subfolder of it, none of them freer than without the hold; with nothing carried, all ran. A path that starts with one `/` means the project in its
  own file and not in `--settings`, so it is carried as the full path. Without that it would let the agent through.
- **Only what has the shape Claude Code wants goes on.** It passes over a whole settings file for one value of the wrong type, and the
  app's own hooks and rules are in this one. So each value is held against the program's published schema (`agents/claude_shape.rs`),
  one entry at a time, and what does not fit is left out and named ("not as Claude Code reads it"). Each of the 142 settings was
  tried on the real 2.1.353 with up to twelve values the schema allows; where it was stricter than its schema, so are we.
- A permission mode that waits goes on all the same where your own settings would let more through without it.
- A hook that protects by refusing runs a program, so it cannot be carried while it waits. The start says by name that it is off, before
  anything else it went without; an agent started by another agent says it in its report as well.
- **Codex:** its project rules, hooks and config are dropped whole, approved ones too, and none can be carried. If one of them refused or
  asked, that start is read-only and asks for the rest
  (`-s read-only -a on-request`), whatever its mission lets it do. It is the strictest there is: this version no longer takes
  `approval_policy = "untrusted"`. A mission's agent may then wait for you. It is the same where the project's `config.toml` confines
  more than yours does (its mode, its sandbox's network and folders), or cannot be read, unless the app passes a mode that outranks
  the project's at every start.

**Who is asked.** Only your own starts ask: the rail, the menus, a copy, a new group, a Fleet, a chat, and a Resume or a Restart you press
yourself (the terminal's menu, its card, the palette, "Resume all"). The question comes before anything is placed or started: once for all
the agents of a folder and a program, for "Resume all" before the first of them, and Cancel starts none of those. An Undo, a wake, a mission
and an agent's own start or restart never ask: they go without. Whatever the question answered, the start looks at the files again and holds what
is not approved by then.

**Your message to a chat** is held, with the same question, when its next turn would run without something that may refuse a call and you
have neither approved it nor started without it. Anything else that waits goes on with the line on its card. Cancel sends nothing: the text
and its files are back in the field. After your answer the message goes once, asking no more. So does letting go what you held with Stop.
What an agent or a loop hands a chat is never held, and never waits for your answer to a question that stands.

**A start nobody is asked about, without something that may refuse a call,** goes on, and says it first. Whether it should wait for you
instead is one rule in one place (`UNCHECKED` in `library/hold.rs`), the same for terminals and chats. What you started without once is
decided, and a fault of the app's is no question to you: neither would wait. A chat's kit names what is not decided, so that the app can
ask before the turn that would run without it.

**Where it is found afterwards.** The line on an agent's card opens Library › Shared at the folder that agent works in. The list there has
a row for the project's own folder and one for each other folder in which something waits, a worktree or where an agent runs, with who runs
there; what you approve on such a page is that folder's version. The line also says when git did not answer which subfolders have skills, as
an agent may then use one nobody was asked about.

**Taking it back.** "Take back approvals" in Library › Shared takes back, after a question, all you approved in the project by a press. What
you wrote in the app and what was there on the first day stay, and so does what you started without. An agent at work keeps what it has; its
next start, and a chat's next message, goes without again.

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
- One double fault does keep an agent from starting: something waits, and the app cannot write the files that leave it out. Without them
  the start would have all of it. Approving it, or restarting the app, starts the agent.

### What it costs you

- Over the last 90 days, your two busiest projects committed changes to these files on 15 and 16 days, and to what runs programs
  on 3 and 4. So about one question a week in each, and about one a month that runs a program. Edits not committed come on top.
- Writing a skill in your own editor is the worst case: one question at each start that follows an edit. Saving it in this app
  avoids it.
- The check itself, on a project with 2,000 files in `.claude`: 90 to 210 ms, depending on what else the PC does; 60 ms with 28
  files, nearly all of it git. Your own start looks twice: for the question, and as it starts. With the hold built in (a test build):
  about 130 ms with 2,000 files, 45 ms with few, 250 ms on a copy of a real project with 1,700 files.
- The very first look takes longer: 1 to 2 seconds with about 2,000 files in that test build, 0.2 with few. After a large build it took 2 to
  3 seconds, three times. Dropping the files from Windows' cache did not repeat it, nor
  did a program Windows had never seen, so its cause is not known. So the app looks once when a project opens, beside everything else,
  and a start does not wait for it.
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

- **Add to mine** (decided 2026-12-20, so that no new way to start is made): an approved preset or fleet type is copied among yours, a
  fleet type with the presets its roles name. From then on it starts, is edited and can be the Default like any of yours.
  - The button stands on the item's page, once you approved it. Have you this very one already, it opens yours.
  - You see first what it gives: its permission, the programs its servers run, plugins, Chrome, model, instructions. The button alone
    saves nothing.
  - Rust gives the copy only of the version you approved, as it stands at that moment. One byte changed, and there is nothing to add.
  - It never replaces one of yours: a name that is taken gets a new one. One you added before, even with its values filled in, is
    found again and not made twice.
  - A value its author left out (a key) comes empty. The editor opens, and you fill it in there.
  - A fleet type whose role lacks its preset is not added: that role would run with everything installed.
- **A skill** in `.dummyplane/skills` reaches agents by itself once approved. **A plugin** is installed in Library › Plugins, by you.
- Approving one approves what it names in the Library, listed first.
- A changed item waits again (the user, 2026-12-20). A copy you added stays as it is until you add the new version. What you make in
  this app needs no approval.

**A running agent carries on** with what it started with, and so does a mission. Waking or restarting it is a start.

### Why an agent cannot approve

- Approvals get tables of their own: the general settings command can write any setting, so one kept there could be forged.
- The approve command takes the fingerprint you were shown for each thing, computes it again from the disk, and approves nothing if one
  differs. So does "Start without them", as an agent could use it to hide what it wrote.
- "Add to mine" and bringing an export in are the Library's own screens' alone: the same test names each file that may call them.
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
4. **An approved hook can change a command after the delete guard read it.** A hook that answers "allow" loses to the guard's "ask" and
   "deny", but one that rewrites the command has the new one run (tried on Claude Code 2.1.353). It is so for any hook, yours too.
5. The check is made at the start. Claude Code reads skills again during a session, so one changed meanwhile is read changed. A hook
   or a variable written into the project's settings meanwhile is taken up too, unless that start reads none of the project's files.
6. Programs the agent runs in its work (tests, scripts, git hooks), and what a hook or a server loads beyond the files its command
   names.
7. A program's update may read new files. The table above is per version, checked again when one is adopted.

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
- **Filled in by whoever adds the preset:** the missing values, in their own copy. They stay in this PC's database.
- **Import** shows the file first, then writes the chosen items into the folders above, where they wait like any other. What is there
  under the same name stays as it is. Only the file that was shown is brought in. Whether to commit them is the user's choice.

## Other limits

- Not followed by the fingerprint: what a program loads beyond the files its command names, a folder it names, the bytes of an
  installed plugin (its version counts).
- The Library does not say yet that a shared item changed since you added it.

## Designed, not built

- **Starting from the shared file itself,** so that a colleague's change reaches you once approved, with no copy. Begun on
  `feat/engine-p5-stage3` (`library/lend.rs`, `commands/shared.rs`). It needs every start, mission and chat to hand a `shared:` id on to
  Rust whatever happens: one that drops it starts with everything installed.
- **The missing values kept apart** (`library/values.rs`, a table of its own), each given to one server's command alone: needed only
  for the above.
- An approved plugin that changes version turned off for the project's agents until approved.
