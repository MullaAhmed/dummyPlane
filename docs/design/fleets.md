# Fleets

Status: draft (2026-11-30), not built. The user's decisions of 2026-11-30 are marked **Decided**.

## What it is

Today there is one Fleet: a Claude or Codex session that plans a mission with you, then babysits it while a Manager
runs a team (docs/fleet.md). It knows nothing in advance about the kind of work, and every team agent starts with the
same kit: everything installed, minus what the Fleet's Edit panel turned off.

**Fleets** turn that into fleet types. A fleet type is a Fleet set up in advance for one kind of work:

- **Generic** is today's Fleet, unchanged. A fleet with no type is Generic.
- **A specialised type** adds a playbook (how to plan this kind of work), a roster of roles, each running on an
  agent preset, and the mission's defaults. The first is **Design audit**, packaged from the audit Design Pass is
  running now (`D:\temp\design-audit-3`).

Why: a specialised fleet plans faster (it knows the phases and asks only what varies), and its agents start lean
(each loads only its preset's kit, as `spawn_agent(preset)` already does for sub-agents).

## What a fleet type holds

| Part | What it is | Design audit's |
|---|---|---|
| Name, description | Shown in the picker and on the Fleet's header | "Design audit": a rendered, multi-skill design and UX audit |
| Playbook | Text added to the Fleet's role prompt (and the Manager's): the phases, what each hands the next, what done means, what to ask the user first | Harness, then capture, then audit, then summary, then cards; ask which lenses, stories and skills |
| Roster | The roles its plan may use. Each role has a preset (one of the repo's agent presets), a default level, a cap on how many run at once and its isolation (own or shared worktree) | Harness engineer, journey engineer (cap 2: Chrome), one auditor per design skill, UX auditor, summariser, card writer |
| Plan skeleton | Optional sub-tasks with `waits_for` that the Fleet fills in from the goal | The five phases, auditors waiting for capture |
| Mission defaults | Max active agents, permission, budgets | 6 agents, "edits" |

The data model is `src/fleetTypes/types.ts` (`FleetType`, `FleetRole`, `FleetPhase`, `FleetSwitches`). Levels are
stored as the router's internal values (`faible`, `moyen`, `eleve`, `extreme`), as everywhere else.

## Less rigid

The user's word on 2026-11-30: today's Fleet "has a lot of good features to pick up from but it's too rigid". Every
mission follows one fixed flow (plan, approve the whole plan, launch, a Manager, merge, land, clean up), whatever the
work. A specialised type therefore keeps today's parts (the board and its cards, the merge queue, Land, the clean-up
that never loses work, the stall watch, relaunch and reassign, the router's levels) but **switches** the ones that do
not fit its work (`FleetSwitches`; Generic keeps today's values):

**Decided 5** (the user, 2026-11-30): reuse and switch today's parts, not a new lighter fleet; Generic keeps today's
behaviour. What the user finds rigid, and what answers it:

- **One fixed flow** → phases with gates (`FleetPhase`): a type has its own flow, and a gate holds a phase for the
  user's answer.
- **The whole plan up front, then amendments** → `planApproval: "phase"`: the user approves the first phase; inside
  an approved phase the Fleet adds, edits and drops tasks nobody holds without an amendment; each later phase is
  planned from what the one before found, and approved at its gate (an audit cannot plan its fixes before it has
  found anything).
- **Same kit, same isolation for every agent** → each role has its preset (the kit) and its `isolation`: its own
  worktree and branch (today), or one worktree and branch shared by the role's agents of a phase. Agents of a shared
  worktree write but never commit (parallel commits there would race on git's index lock): dummyPlane commits what
  they wrote once the last of them reported, then merges it. No agent works without a worktree (Decided 2).
- **Budgets** may be targets only (`budgets: "targets"`), as an overnight run's are, for work whose length is unknown.

Not rigid, kept: the Fleet plans and babysits and a Manager runs the team, in every type.

### The switches, as built (card 7)

The lead's rules for card 7, in two halves built side by side: **7a** phases, gates, plan approval and budgets;
**7b** shared worktrees. Both read this section; the lead merges them.

**A task's phase.** `SubTask.phase` (src/mission/mission.ts) holds the title of one of the type's phases. On a type
with phases, `propose_plan` and `add_tasks` take a `phase` per task and require it. It is matched like `role`: whatever
the case, refused off the type's phases (the refusal lists them), refused on Generic and on a type without phases. A
task's role must be one of its phase's `roles`. A role may work in several phases, so the phase is never inferred from
the role.

**Open, settled.** A phase is *open* once it may start: the first at the go-ahead, a later one once the one before
settled and its gate, if any, was passed. It is *settled* once every task of it reported and was merged (a shared
role's tasks count as merged at their group's merge, 7b), and its queue holds none of its tasks. A task of a phase that
is not open is *held* in the queue with a reason, as a role at its cap is (`src/mission/caps.ts`), on every start path:
the go-ahead (`formTeam`), the queue and `newMember`, `next_task`, the group path, reassign and relaunch.

**Gates and approval** (7a).
- `planApproval: "whole"`: the whole plan, every phase in it, is approved at the go-ahead, as today. A later phase's
  gate holds it once the one before settled: the Manager asks the gate with `need_user`, and the phase opens when the
  user's answer comes back.
- `planApproval: "phase"`: `propose_plan` holds the first phase's tasks only, and the go-ahead approves them. **The first
  phase's gate is the go-ahead's question**: it is never asked a second time. Inside an open phase the Fleet adds,
  edits and drops tasks nobody holds without an amendment. Once a phase settles, the Fleet is told (it plans the
  next): it asks the next phase's gate in its terminal, then proposes that phase's tasks; the user approves them as an
  amendment (the existing surface, its `task` naming the phase and its gate), and the approval opens the phase.
- **A later phase without a gate**, under `"phase"` approval: no stop. Once the one before settled the Fleet is told,
  and the tasks it adds for that phase start as an open phase's do, without an approval. The user chose no gate.
- **The mission's end.** While a later phase is still to plan or to open, the mission is not over: no "all done",
  no Land offered, no clean-up when the team and the queue are empty. A mission held at a gate only waits on the user:
  the budget clock and the stall watch treat it as a mission that waits on the user (src/mission/clock.ts).

**Budgets** (7a). `budgets: "targets"` takes the night's rule for budgets on a day mission: overruns are told as
targets, never toasted at twice the budget (the `mission.overnight` branches of `clock.ts`, made to read the switch).

**Shared worktrees** (7b).
- **Group:** one per (role, phase) of a mission (phase `""` on a type without phases). The first task of a group to
  start makes its worktree and branch; the next ones start in it. Its agents are told to write and never commit
  (flip `SHARED_WORKTREES` in src/mission/fleetType.ts, and Han's interim lines: src/mcp/messages.ts, the "card 7"
  tests in fleetType.test.ts, launch.test.ts and queue.test.ts).
- **A shared agent's report** never merges nor cleans up on its own: no per-agent squash merge, no clean-up that would
  remove the group's worktree. Relaunch and reassign keep the group's worktree as it is. `waitsFor` on a shared task
  resolves at its group's merge.
- **The group commit:** once no task of the group is at work and none waits in the queue, dummyPlane commits what the
  worktree holds (`git add -A` there: ignored files, the copied skills among them, stay out), with a message naming the
  group and its agents, then merges it like any branch, through the merge queue. If something was written outside the
  type's reports folder, the Manager is told which files. Nothing to commit: the group is merged as empty, its tasks
  count as merged.
- **Repeatable:** a task of the same (role, phase) that starts after its group committed opens a new group (a new
  worktree and branch); a committed group's branch is never committed again.

Agent presets stay the unit of a kit; a fleet type only points at them. Team presets (`src/presets/`, "Deploy
team") save a canvas layout and keep their name; they are a different thing.

## Where you see it

- **Creating a fleet:** the ＋ menu's "Fleet", the group menu's "Link a Fleet" and the palette's command each offer the
  repo's fleet types (Generic first). With only Generic, nothing changes: no extra click.
- **On the Fleet:** its type shows beside its name in the header. The type is fixed once a plan is proposed.
- **Settings › Fleets**, a section beside Settings › Agent presets, built like it: the repo's fleet types on the left
  ("N lanes · M phases" under each name), one type's tabs on the right: **Workflow** (first), **Settings** (name,
  description, budgets, plan approval, max active agents, reports and scratch folders) and **Playbook**. The Workflow
  tab draws the type as it runs (2026-12-17, the user: "fleets is more of a workflow like concept"): its roles are lanes,
  one row each with their kit, level, width ("one at a time", "up to N at once") and worktree in one line; its phases
  are the columns, numbered, a gate marked on the phase that asks first; a cell is a switch saying the lane works in
  that phase, and a lane's run through phases in a row reads as one bar. A lane's or a phase's name opens its fields in
  a panel that slides over the grid's right side (moved, renamed, removed there; Escape or its X closes it); "Add a
  lane" and "Add a phase" stand under the grid. A type with no phases is one "Whole mission" column; with phases and no
  lane the columns stand over one row saying what a lane is for. A type just made opens on Settings, its name ready to
  type. "New from template" adds Design audit, and creates any of its presets the repo lacks (Generic is built in,
  cannot be deleted, and has no editor: its pane draws how a Generic Fleet runs in four steps, then what a type adds).
- **The mission panel and board** show each sub-task's role, phase and preset on its row and card, and the panel the phases, a gate to open, the roles against their caps, the shared worktrees and the scratch folder (card 8a; docs/fleet.md, "In the mission panel").

**Decided 1, who defines types:** per repo and editable, like agent presets, with built-in templates.

## How it applies

- **Storage:** the settings key `fleetTypes.<projectId>`, like `agentPresets.<projectId>`. Never in the repo, never
  in `~/.claude`.
- **The node:** the Fleet's payload gets an optional `fleetTypeId`; absent means Generic. The stored kind stays
  `orchestrator` (`STORED_FLEET_KIND`, src-tauri/src/db/nodes.rs) and the code keeps its `fleet` names: only words the
  user reads change, through the messages files. No migration.
- **The Fleet's session:** the playbook and a roster block (role, preset, level, cap) are appended to its role prompt
  through the `--append-system-prompt-file` dummyPlane already writes. The Manager's prompt gets the roster too.
- **The plan:** `propose_plan` and `add_tasks` sub-tasks take an optional `role` (one of the roster's) on a
  specialised fleet, and an optional `preset` (any of the repo's) on Generic. A role brings its preset, its default
  level and its cap. A name that is not on the roster is refused, listing the roster. So Generic missions gain
  presets per sub-task too.
- **The launch:** a mission agent's terminal gets the preset's `presetId`. `presetApplies` already takes mission
  agents (they have no `role`), so `launchPresetOf` applies the kit. A preset replaces the Fleet's Edit-panel offs for
  that agent. A mission's own rules (no push, the night's mode) still bind over a preset's permission.
- **Caps:** a role at its cap holds its next task in the queue, on top of Max active agents, and the queue says why.

## Worktrees, project skills and reports

Every mission agent keeps today's worktree and branch, its work squash-merged into the mission branch, then landed.
Two things are added so that audit and review work fits:

- **Project skills reach the worktrees.** `.claude/` is gitignored, so the project's own skills (`unslop`,
  `frontend-design`, `impeccable`, `emil-design-eng`, `design-taste-frontend`, `ux-audit` in `.claude/skills`) are
  absent from every mission worktree today. At the worktree's creation dummyPlane copies `.claude/skills/`,
  `.claude/agents/` and `.claude/commands/` from the project folder into it (copies, not junctions: a junction
  must be removed before its folder is deleted, and an agent could write through one). Never `.claude/worktrees/`,
  never `settings.local.json`. Being ignored, the copies are never committed, and the clean-up already deletes an
  ignored file that is an untouched copy of the checkout's own. The preset still decides which skills are on, and an
  agent on one gets only those: its worktree takes `.claude/skills/<name>/` for each skill and `.claude/agents/<name>.md`
  for each subagent the preset names (or the one whose front matter has that `name`, as the edit panel names an item),
  and no command (a preset has no list of them). A name that is no folder or file there is a plugin's or the user's
  own, found elsewhere, and is left out. Without a preset (a linked agent, a preset
  deleted or unread since the plan), and for the mission's own worktree, all three folders are copied, as before. The
  whole folder was 42 MB and 1,726 files (36 MB in one skill's assets), 1.3 to 4 s per launch, and the clean-up's first
  read of four worktrees took 37 to 62 s comparing every copy with the checkout.
- **dummyPlane's own skills need no copy.** A mission agent's launch reads `.dummyplane/skills/` from the project's own folder (the node's project), not from its worktree, and a Claude agent takes them as a plugin of its session (docs/design/skills.md).
- **Reports are commits.** An agent whose work is a report commits it on its branch, under the fleet type's reports
  folder (Design audit: `docs/audits/<mission>/`). It is merged and landed like code, or the user discards the
  mission. A tool a role builds and nobody keeps (the audit's rendered harness, its captures) stays outside the repo,
  in the folder the playbook names.
- **A scratch folder outside the repo** holds what a type's roles build and share but nobody keeps (Design audit's
  harness and captures). A type names it (`{tmp}`, a folder of dummyPlane's under the OS temp, or a path the user
  gives; `{mission}` for the slug), and every agent of its missions is started with `--add-dir` on it: without that,
  Claude Code asks before each read outside the worktree, and refuses it in "work" (`dontAsk`).
- **The audited source is the worktree itself.** Every agent's worktree starts from the commit of the go-ahead, so an
  auditor reads exactly the code that was captured; no pinned worktree is needed.

**Decided 2:** worktrees plus copied skills, reports committed (the user chose this over a no-worktree report mode).

## Design audit, the first specialised type

Taken from the live audit (`D:\temp\design-audit-3`: BRIEF.md, CAPTURE-BRIEF.md, RULES.md, and the ROLES.md Design
Pass was asked to write):

1. **Harness:** rebuild or reuse the rendered harness (a vite build of the worktree's commit, Tauri's `mockIPC`,
   headless Chrome) outside the repo, then a spike. The Manager asks the user "is this your app?" (`need_user`)
   before anything is captured.
2. **Capture** (cap 2 for Chrome): one journey engineer per story, captures outside the repo, each journey's report
   committed.
3. **Audit:** one auditor per design skill, each on a preset holding that one skill and nothing else, plus one UX
   auditor (`ux-audit`) for whole stories, each committing its report. The brief's "isolation gate" (an auditor stops
   if it sees another design skill) becomes the preset itself.
4. **Summary:** scores, shared root causes, decisions for the user, shown with `show_output`.
5. **Cards:** findings become cards on the mission's board, each with its agent setup.

It asks first: which lenses, which stories, which skills, and whether to reuse a harness.

Its roster (from Design Pass's `D:\temp\design-audit-3\ROLES.md`): harness engineer (high, 1), skill scout (medium, 1,
only when a role's skill is not installed), journey engineer (medium, up to 5, Chrome capped at 2), interactions and
bundle engineer (medium, 1), five single-skill auditors (high, one skill each), UX auditor (high, one UX skill),
summariser (high, 1), card writer (medium, 1). Every role writes under the audit's folder, none commits.

**Gates** are a part of the playbook: points where the Manager stops and asks the user (`need_user`) before the next
phase starts. Design audit has four: the plan and its cost; the spike ("is this your app?"); which candidate skill to
install when one is missing; which fixes from the summary become cards.

## The Fleet component rework

The Fleet node (src/nodes/fleet/FleetNode.tsx) and the mission panel (src/mission/MissionPanel.tsx) get a UI rework
driven by Design Pass's findings on story S6 (missions and the Fleet), which it tags `[fleet]`. Nothing in those two
files changes until S6 is captured; the plumbing above goes first.

**Decided 3:** plumbing now, then a visual and flow rework from the audit's S6 findings (Design Pass: S6 lands about
3 to 4 hours after 2026-11-30 03:10, judged on 661702c4).

## Build order

1. `fleetTypeId` on the payload, "Generic" in the words, the type on the header.
2. `preset` and `role` per sub-task in `propose_plan` and `add_tasks`; the launch applies them (Generic benefits first).
3. Fleet types storage, Settings › Fleets, templates.
4. Project skills copied into mission worktrees; reports folder per type.
5. The type reaches the Fleet and the Manager (playbook, roster, phases in their prompts), roles in the plan, role
   caps in the queue.
6. The switches: phases and gates, plan approval by phase, shared isolation per role, budgets as targets.
7. The templates and their presets: Design audit, Bug sweep, Code review, Security sweep, Docs drift.
8. The picker in the ＋ menu, "Link a Fleet" and the palette.
9. The Fleet UI rework, from the audit.

**Decided 4:** the first build ships Design audit, Bug sweep, Code review, Security sweep and Docs drift (the last
two picked from a web search: migration, flaky-test hunt, research spike and release were offered and left out).

### Security sweep

A threat-model lead maps the surfaces (for dummyPlane: secrets, command and path injection, the Tauri IPC surface,
dependency CVEs) → one reviewer per surface → a patcher per confirmed finding → a verifier who did not patch.

### Docs drift

One checker per doc compares every claim with the code and lists what drifted, with the line that proves it → a
fixer per doc → a reviewer reads the fixed doc against the code once more.

### Bug sweep

Triage (issues, `BACKLOG.md` or Linear, as the overnight run reads them) → reproduce each bug as a failing test → fix
→ an independent verifier who did not write the fix. The verifier flags a fix that deletes, skips or loosens a test
(agents "fixing" tests by deleting them is a known failure at scale). One bug per agent; fits an overnight run.

### Code review

One reviewer per lens (correctness, security, tests, copy and i18n, performance), each adversarial and on a preset
of its own, reading the same diff or folder; a summariser merges and deduplicates; findings become cards; an optional
fix wave takes the cards the user picks.
