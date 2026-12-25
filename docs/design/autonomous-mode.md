# Autonomous mode

*Card bbc3e5a3, 2026-12-11. The user's ask: "autonomous mode, off by default; when it is on, the agent does not ask the
user for input, and the smartest model available decides."*

## The user's choices

| Question | Answer |
|---|---|
| Who decides | A **visible Decider agent**: one Claude terminal on the canvas, on the smartest model (Fable 5.2 today). An autonomous agent that waits is handed to it; it picks the dialog's option or types the answer. Its reasoning stays readable in its terminal. |
| What it may answer | **Everything dummyPlane's dialog policy lets an agent answer**: questions, plan approvals, permission requests (Yes *this once* only), a Fleet's decisions where an action exists. Guarded deletes and logins stay the user's: `parentMayPick` never lets an agent approve those. |
| Where it switches on | **Per agent**: a switch in the agent's Edit tab. Off by default. |

## What exists and is reused

- **Waits**: an agent's activity becomes `waiting` from its CLI's hooks (`src-tauri/src/agents/activity.rs`); the dialog
  it waits on is read from its screen (`src/agents/dialogs.ts` `pendingDialog`, `src/agents/dialogScreen.ts`).
- **A parent answers its sub-agent's dialogs**: `answer_dialog` (`src/mcp/subAgentTools.ts`) reads the dialog, says
  which options it may pick, and picks one by keys, never by typing. The one policy is `parentMayPick`
  (`src/agents/parentControl.ts`): guard prompts No only, logins the user's, permission Yes once or No, never what
  approves beyond once, no free-text or tick-box choice.
- **A parent hears that its sub-agent waits**: the line "[dummyPlane] <name> is waiting for the user (<the dialog>)"
  (`src/mcp/messages.ts`, sent from `src/mission/events.ts`).
- **A turn that ends**: `src/agents/finishes.ts` (`onFinish`) and `src/agents/summaryLine.ts` read what an agent said
  last (the finish alert uses it).
- **Opening an agent**: `src/agents/spawn.ts` (spawn_agent's own path) and the terminal launch in
  `src/nodes/terminal/launch.ts`.

## Design

### 1. The switch, per agent

- `TerminalPayload.autonomous?: boolean` (`src/nodes/types.ts`), read and written like the payload's other optional
  flags, absent = off. A small hunk: the file is held by another worker (rebase after it lands).
- **Edit tab** (`src/canvas/TerminalEdit.tsx`, a small hunk, same caveat): a switch row "Autonomous", note under it:
  "The Decider (Fable 5.2) answers for you. Guarded deletes and logins still wait for you." It applies at once, no restart: nothing is passed at launch.
- Shown where the agent is: a small "Auto" mark in the terminal's header beside its status pill, so the person sees
  at a glance which agents will not wait for them. Not on a plain shell, never on the Decider itself.
- Fleets: v1 covers terminals. A Fleet's decisions (plan go-ahead, Land, Clean up, gate) join only if an action API
  for them already exists that a tool can call (`src/mission/decisions.ts` and the Fleet panel's handlers); if not,
  say so in the report and leave them to the user.

### 2. The Decider

- One per workspace, opened on demand the first time an autonomous agent of that workspace needs a decision, placed
  beside that agent; reused after. A node of the workspace like any agent (named "Decider", the user may rename it),
  recognised by a payload mark (`TerminalPayload.decider?: true` or a role), never by its name.
- Claude, on **the smartest model**: one constant in `src/autonomy/` (`claude-fable-5-2`, "Fable 5.2"), not read
  from the level router (the router is being removed on another branch). Its effort at its highest.
- It must not edit files, nor wait on the user for a tool of its own (2026-12-21: until then it ran in the Ask mode,
  and on 2026-12-20 its permission prompt for a search outside its folder handed the user the question it was
  deciding). Its launch says so (`decider` in the launch block): `--permission-mode dontAsk`, which refuses at once what
  would ask, and never the mode of the user's settings (auto, say, which applied to it until 2026-12-17). Tried on
  Claude 2.1.353: a settings rule that asks is refused there, but a *hook's* question is put to the person all the same.
  The delete guard refuses its own asks when the hook says `dontAsk`, and the hook server turns any other question of a
  terminal's hooks into a refusal there (`hooks_server::refuse_unattended`), the user's own allow rules or not. Its
  settings allow it to read and search two folders, as real paths (`claude_settings::read_rules`,
  `mission::project_folders`): the project's main checkout, proved from files (its own `.git` folder, or a linked
  worktree that the main one names back), and the folders its worktrees stand in (`worktrees/home.rs`), but for `.kept` and `.trash` (what
  removed worktrees left, their `.env*` files). Never a worktree that git lists elsewhere (git names whatever a
  `.git/worktrees/<id>/gitdir` file says), a drive's root, nor the home folder. Claude judges a read by its real path, so a
  junction or a `..` in a folder it may read leads nowhere. Its system prompt and brief tell it to decide with what it
  has when refused, as Claude's refusal alone says to stop and ask. What the user's own settings allow without asking
  stays allowed. It is a terminal also beside an autonomous chat.
- Its brief (its first task): the user is away and trusts it to decide as they would; for each agent handed to it,
  read the dialog (`answer_dialog` without an option), read enough of the agent's work (its screen via `read_agent`,
  the repo read-only) to decide, pick the option that keeps the work moving and is safe and reversible, and write one
  line per decision: who, what was asked, what it chose, why. It refuses (No) anything outward-facing or
  irreversible: `git push`, publishing or releasing, deploying, sending messages or mail, deleting outside the
  agent's folder, paying; it tells the agent to leave that for the user.

### 3. Handing a wait to the Decider (`src/autonomy/dispatch.ts`)

Installed at boot beside `installWaitingAlerts`. It hears activity changes and finishes:

- **A dialog**: an autonomous agent starts waiting and a dialog is pending. Guard prompts and logins are not handed
  over: they stay the user's, in the usual waiting notice. Anything else: the Decider of its workspace is opened if
  needed, and it gets the line "[dummyPlane] <name> is waiting (<kind>: <question or title>): answer_dialog reads it
  and picks for the user." Delivered like other dummyPlane lines (queued until its session opens, never typed over
  the user's input).
- **A question at the end of a turn**: an autonomous agent's turn ends and its last message asks the user something
  (its last paragraph ends with a question mark, or offers choices). The Decider gets "[dummyPlane] <name> ended its
  turn asking: <the last lines, cut short>. Answer it with reply_agent." Untrusted text, quoted as data.
- Once per wait: the same dialog (`since`) or the same finish is never handed over twice; a wait that ends before the
  Decider answers (the user answered it) is dropped.
- While the Decider has the wait, the user is spared it (2026-12-17, see "Spared the user" below): no notification, no
  waiting notice nor chip, no trip to the agent. It goes back to them, and tells them then, when the Decider cannot
  answer it.

### 4. The Decider's tools (`src/mcp`)

- `answer_dialog` and `read_agent` accept, for a Decider caller, every autonomous agent of its workspace, as a parent
  accepts its sub-agents (`subAgentsOf` grows a Decider branch; the parent's own rules are unchanged). The policy is
  `parentMayPick` as an ordinary parent's (Yes once allowed), plus one hard check for a Decider: a permission request
  whose command is outward-facing (`git push`, `gh release`, `npm publish` and the like, a deploy) is No only.
- `reply_agent(agent, text)`, Decider only: types one answer into an autonomous agent that is at its prompt (the
  checks `notAtPrompt` makes for `run_command`: not working, no dialog, the user not typing), as a dummyPlane line
  ("[dummyPlane] The Decider answers for the user: …"). Refused for an agent that is not autonomous.
- Every answer is shown to the user (`shown(…, true)`, a toast) and recorded in the notification panel, as a parent's
  answer is.
- No tool for a Decider to change permission modes, run commands in an agent, or switch autonomy.

### 5. Safety, in one place

- Off by default, per agent; the switch is the user's alone (no MCP tool sets it).
- `parentMayPick` is the floor: a Decider never picks what a parent may not.
- Outward-facing commands are No only for a Decider; logins and guarded deletes are never handed over.
- The Decider edits nothing; its decisions are on screen and in the notification panel.

## Tests

- `parentMayPick` with the Decider's context: the outward-facing check (push refused, a plain `npm test` allowed once).
- `dispatch`: hands a dialog of an autonomous agent once; never a guard or a login; never a non-autonomous agent's; a
  turn ending on a question is handed over, one ending on a statement is not; opens the Decider once per workspace.
- The tools: a Decider reaches its workspace's autonomous agents and no other; `reply_agent` refused for a working
  agent and a non-autonomous one.
- The Edit tab's switch writes the payload flag; the header mark shows for an autonomous agent only.

## As built (v1), where it differs

- **The Decider's tools are its own** (`src/mcp/deciderTools.ts`, one early branch in `src/mcp/router.ts`): answer_dialog,
  read_agent, reply_agent and notes, nothing else. It cannot spawn, message, run a command in an agent, edit a board or
  a node. `subAgentsOf` did not grow a Decider branch: run_command resolves its agents through it. answer_dialog runs the
  parent's code (`answerDialogOf`) with the Decider's context.
- **A Decider's wire, no link** (2026-12-16, the user: "the Decider doesn't connect with the agent it decides for"): a
  dotted wire runs from the Decider to each autonomous agent of its canvas (`withDeciderWires`, `isDeciderWire` in
  `src/agents/wires.ts`), drawn from the nodes (`syncDeciderWires`, `installDeciderWires` in `src/autonomy/decider.ts`,
  and the canvas's wire upkeep): at once when an agent is switched on or the Decider opens, gone when it is switched
  off, with a closed end's orphan wire back on Ctrl+Z. It lights when a wait goes to the Decider and when its answer
  goes back (`pulseWire`, which never draws a talk wire). It is no agent link (`isAgentLink`), and a Decider is never
  linkable nor anyone's link, group-mate or Fleet agent (`linkableAgent`, `linkedAgentsOf`, `groupMatesOf`,
  `linkedTeamAgents`): message_agent would carry free text into it past reply_agent's checks.
- **Stricter policy for a Decider** (`parentMayPick`'s `decider` context): a guard's prompt is the user's even for No;
  Yes is refused for an outward-facing command (`src/autonomy/outward.ts`) and for a command cut on the screen.
- **reply_agent** answers only a rest handed over, once, while the agent still rests on it: a turn that ended on a
  question, or the stop a Decider's No to a permission request brought (Claude Code stops the turn on a No and waits for
  what to do instead; that rest is handed back within 15 minutes, whatever the screen says).
- **The turn-end question is read from the agent's screen** (`src/autonomy/turnQuestion.ts`): nothing else says what an
  agent said last (`onFinish` hears reports only). Read once an idle lasted 5 s; a courtesy question ("anything else?")
  is no question; a sub-agent's or a mission member's is its parent's or Manager's. As many as it asks, unless it loops
  (2026-12-21, the user: "i get asked questions even if the decider is present"; five in 30 minutes was the cap): the
  same question a third time in 30 minutes, after it was answered or given back twice, or 30 hand-overs in 30 minutes;
  it goes back to the user, who is told of it with its words, once, however long the turn. A question a later turn
  leaves unanswered, with nothing sent by the user meanwhile, goes to the Decider again, said as maybe answered by a
  message from another agent meanwhile: it answers only if the screen shows it still open.
- **Lines to the Decider do not go through `notify`**: their own queue (`src/autonomy/decider.ts`) types them only while
  Claude's prompt box is on its screen (never into its shell), and holds them while it waits on a dialog of its own or the
  user types in it. A Decider that stopped is started again on its conversation; one started anew is briefed again.
- The Decider's header says "Decider"; its turns raise no finish alert; a duplicate is neither autonomous nor a Decider.
- **In its agents' group, another kind of agent** (2026-12-17, the user: "the Decider needs to be part of the group, and
  it needs to show that it is another agent"). It stands in the group holding the most of its autonomous agents (a tie
  keeps it where it is, else the group of the agent that needed it, else the first on the canvas; none in a group: it
  stays beside them; never a folded group, a group of groups nor a mission's group), placed so when it opens and moved
  when what it answers for changes or those agents' groups do (`src/autonomy/deciderHome.ts`, `homeDecider`; the
  canvas's `createDeciderHomeWatch`, so for a canvas not shown, once it is: until 2026-12-21 a group the agent got later
  left the Decider outside). The user's hand wins: dragged into a group or out of one, or taken out by "Remove from
  group", it stays there (`withPutByHand`). It is a
  frame child, so it moves, folds and is arranged with the group, but `memberIds` leaves it out (`deciderIds`,
  `nodesShownIn` in `src/canvas/groups.ts`): it is no worker in counts, `@group`, Pause, Resume, Close, Fleet agents,
  listings or links, and closing the group sets it free where it stands. Its frame's hairline is dotted, as its wires
  are, in the frame's own colours. Its header has a still scale mark where a
  worker's agent mark and CLI switch stand, its "Decider" tag beside its name, its model said but not offered, no group
  role; its foot says whom it answers for ("for Thor, Loki") and has no worktree, router nor Link.
- Its answers are recorded in the notification panel as an agent's change (`agentChanged`: toast and entry).
- **Spared the user** (2026-12-17, the user: "I get asked questions even if the Decider is present"). Root cause, from
  the app's log, its database and both transcripts: Thor (autonomous) asked a three-part AskUserQuestion at 16:52:43;
  the question alert was recorded at 16:52:49 and "Go to agents that ask" (on by default) took the user to it, while the
  Decider was still being opened (16:52:51–57); the line reached it at 16:53:04, it read the agent's work for 2 min 20 s
  and picked at 16:55:24, by which time the user was answering in Thor's dialog. By design the alerts fired for every
  wait. Two more defects: the Decider could not have finished that dialog anyway (the first Enter reads as the answer to
  Claude's hooks, so the agent passed for at work, then at rest, and the next pick found "no dialog"), and nothing ever
  gave a wait back to the user when the Decider left it.
  Now an autonomous agent's wait reads as "With the Decider" (at work, the working tone) in everything that speaks to
  the person (`personActivities`, `useActivities`, `useActivity`, with `@/store/deciderWaits`), from its first moment:
  the Windows notification, the notification panel's question, the waiting notice, the elsewhere chip, the widget, the
  rail's counts, the wait colour and "Go to agents that ask" all leave it out. What acts on the terminal still reads it
  as waiting. It goes back to the user (`released`), as a wait that starts, when it is theirs alone (a guard's prompt,
  a login, a folder to trust, its CLI's own setup, a CLI whose dialogs are not read: 1.5 s after it began, once its
  screen is read), when the Decider cannot be opened, when the Decider rests 5 s, waits on a dialog of its own or stops
  with it still standing (it has no tool to decline: ending its turn is how it leaves a wait), or 10 minutes after the
  wait began (`HOLD_CAP_MS`). A question of the end of a turn raises no finish alert while the Decider has it, and one
  with its words if it goes back (`turnsBack`). A switch turned off mid-wait gives it back at once. A sleeping Decider
  is started again on its conversation for the next wait (`ensureDecider` → `wakeFinished`).
- **A question of several parts**: after a pick that leaves the rest of the dialog drawn (Claude's next tab, its
  Submit), dummyPlane keeps the agent waiting as its wait began (`keepWaiting` in `src/agents/dialogs.ts`, its CLI's
  own activity held under it), until the dialog leaves its screen, its process ends, or its CLI starts a new wait; the
  pick's answer says the dialog asks more. Parents get the same. The Decider's brief says to answer every part, Submit
  last, in one turn.
- **Fleets**: not covered. No action API a tool can call for the user: the Fleet's `land` tool only asks, and "only their
  click there lands" by design; a plan's go-ahead, Clean up and a gate are the Fleet panel's buttons.

## Out of scope (v1)

- Codex, Gemini and other CLIs: their dialogs go to the Decider only where `answersDialogs(cli)` already reads them;
  the turn-end question works for any CLI whose finish is heard.
- A Fleet's decisions, unless an action API already exists (see 1).
- A global or per-project switch.
