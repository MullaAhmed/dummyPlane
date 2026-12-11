# Changelog

All notable changes to dummyPlane are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

dummyPlane is a fork of [OpenVibe](https://github.com/Mideky-hub/openvibe), made on 4 November 2026 from [commit `71c1599`](https://github.com/Mideky-hub/openvibe/commit/71c15990a4779f748f31e54d81c9f8a50eecd2f0), after OpenVibe 1.2.0-beta.1. This changelog starts there and lists only what dummyPlane has changed on top of OpenVibe. For everything before, see [OpenVibe's changelog](https://github.com/Mideky-hub/openvibe/blob/71c15990a4779f748f31e54d81c9f8a50eecd2f0/CHANGELOG.md) as it stood at the fork. OpenVibe's later releases (1.3.0-beta.1 and after) have not been merged into dummyPlane.

dummyPlane's first release will be 0.1.0; until then, its changes are listed under Unreleased.

## [Unreleased]

## [0.7.0] - 2026-12-11

### Added

- **agents:** a Gemini Fleet or Manager has a read-only rail, an admin policy that denies every tool but the ones that read and dummyPlane's own, built from Gemini's documentation and not yet run on it, so Gemini stays off Fleets and the Fleet dialog says why (audit 3 AN-22 rail, AN-24 open)
- **presets:** a preset runs on Claude, Codex, Gemini or Grok Build: the editor's Agent select, rows and tabs follow what its CLI takes, the rest is under "Not on <CLI>", and the launch applies it (audit 3 AN-41, AN-42)
- **settings:** Settings > Menus edits the five rings too: a live preview drawn by the real dial, then the chips on the ring, in More and hidden, with the capacity refused in words (audit 3 PM-17, F-52)
- **menus:** the rings follow the layout the person saved: a hidden chip is gone and the others spread again, More comes and goes, a pinned entry or an installed agent's launch sits on the ring (audit 3 PM-13, F-52)
- **menus:** Add agent, Fleet and Link fleet on a ring open a level of the agents or of Generic and the fleet types, never a list at the pointer; one choice starts at once (audit 3 PM-8, D-17)
- **menus:** every ring is a round translucent dial of separate rounded chips round a hub, the chosen one lit, a chevron on the chips that open a level (audit 3 PM-7)
- **agents:** a Grok Build terminal takes its effort and its permission (Ask, Edits, Work) through its mode flag, with deny rules that keep a push out of every one, from its open docs and unverified (audit 3 AN-31 follow-up)
- **canvas:** a Codex terminal's Edit panel has Skills, Plugins and MCP tabs listing what Codex finds in its folder, each on or off for it alone and kept as its own pick, with a way back to Codex's own settings (audit 3 AN-35b)
- **usage:** the meter shows the tokens a Gemini conversation used, read from its session file at the end of each turn, with no bar (Gemini exposes no plan windows); read from its source, unverified (audit 3 AN-46)
- **mcp:** run_command types /compact and /clear in the sub-agent's own CLI words (Codex's, Gemini's /compress) once its prompt is read, and answer_dialog answers the dialogs of every CLI whose screen is read, naming the CLI it refuses (audit 3 AN-38)
- **settings:** Models by level has a column for each installed CLI that takes a model, and the model-name rule shows only once a field broke it (audit 3 F-29, AN-40)
- **agents:** the / list offers each command in its CLI's own words and marks one only some of the addressed CLIs take ("Claude only · 1 of 4"), and a send names who was left out (audit 3 F-30, AN-39)
- **agents:** a Gemini or Grok Build terminal's questions are read off its screen (a tool's permission, its folder and its sign-in), so a parent can answer them and a first-run question holds the session, read from the CLIs' sources and unverified (audit 3 AN-37)
- **menus:** a level of more than eight entries pages: seven in the ring's places and More (n) in the last, a short page leaves empty places, and repeated clicks on More walk the pages (audit 3 PM-6b)
- **menus:** a choice among items (More, Arrange, Other agent) opens as a level in the same dial, the hub goes back, and hovering never opens one (audit 3 PM-6)
- **outputs:** an output node's height follows its content between 200 and 640 px, then scrolls under a 12 px fade; an Enlarge action opens it at 960; a size the person gave is kept, and every copy of a Button reads Sent (audit 3 F-54)
- **outputs:** an output's verdict reaches its node's header: the first Callout's tone as a mark (check, triangle, octagon, info) and its words over who showed it (audit 3 F-59)
- **canvas:** a Codex, Gemini or Grok Build terminal's ⋯ menu offers Resume the session and New session on the conversation it holds, and Latest in the folder where its CLI has it (audit 3 AN-36)
- **canvas:** a Codex, Gemini or Grok Build terminal's Edit panel shows the model, effort and permissions its CLI takes, and one fold, Not on <CLI>, says what it does not do and why (audit 3 AN-35a)
- **mission:** a typed mission's scratch folder goes to every team agent and Manager whose CLI takes extra folders, Codex and Gemini beside Claude (audit 3 AN-44a)
- **agents:** a Gemini terminal's idle prompt is read off its screen, so a task can be handed to it, and Settings maps models by level for Gemini beside Codex; read from its source, unverified (audit 3 AN-37, AN-40)
- **usage:** the meter shows a Codex plan's windows and the tokens its threads used, read from the rollout at the end of each turn (audit 3 AN-28)
- **agents:** a Gemini terminal gets dummyPlane's tools, its role and its activity once the person says yes, asked once, to one extension that Gemini links itself; built from its documentation, unverified (audit 3 AN-23)
- **agents:** the route Codex's turn end comes to also reads its own hook events, so a permission prompt is known as a question with what it asks before the screen draws it; the trust check and the ConPTY probe are in the AN-26 note (audit 3 AN-26, AN-27)
- **agents:** Codex's own models and reasoning levels are read from its catalog, and a Gemini that an agent opened skips its trust question (audit 3 modelList, AN-22)
- **agents:** one conversation id for every CLI: Gemini and Grok Build start on an id dummyPlane gives them and relaunch, resume and continue on it, and a node saved with Claude's or Codex's own field reads into it (audit 3 AN-3b)
- **settings:** Settings > Menus, after Canvas, edits the five list menus: pin, hide, move and reset each, locked rows say why, and the palette has Customise menus… (audit 3 F-52)
- **menus:** the gear menu's switches and theme are rows of the layout: each can be hidden or moved, All settings… stays last (audit 3 F-52)
- **menus:** the terminal's ⋯, the Fleet's ⋯, the group menu and the ＋ menu draw their rows in the person's layout: pinned rows first, hidden ones gone, locked ones kept (audit 3 F-52)
- **menus:** every menu has a definition by key and a layout store (hidden, pinned and moved entries, locks, merged with later defaults), read at boot (audit 3 F-52)
- **prompts:** agents and Fleets are told the node tools: list_nodes, delete_node, close_agent for their own finished sub-agents (never the user's, never a fleet, a Manager or a mission's team agent), the group tools (create_group, update_group, arrange_group, ungroup, delete_group), and that the project's notes are written and deleted (write_project_note, delete_project_note: a delete is from disk, its Undo lasts the session); the drawing rule is any agent's drawing redrawn (it stays theirs) and any drawing or a user's sketch erased, a sketch erased then drawn; every change shows the user an Undo; the Manager is told none of them; the Card writer leaves the fixes to the Fleet to put on the mission's board (A10.8)
- **agents:** Grok Build joins the agents with its mark and its install line, Cursor reads as the legacy CLI; it starts by its name and its model flag, built from its documentation, unverified (audit 3 AN-31)
- **agents:** a Gemini terminal starts with the permission, model and folders it is given, each in its own flag; built from its documentation, unverified (audit 3 AN-22)
- **agents:** a Codex terminal starts at the effort chosen, with the folders it is granted, and without its own sub-agents while sub-agents open as terminals; a Fleet's now go for real on Codex 0.175 (audit 3 AN-25)
- **mcp:** ungroup and delete_group take apart or close any group of the caller's canvas, on screen or off it: ungroup frees what the group held where it stands, open (a group of groups goes alone); delete_group closes its agents only when close_agent would close every one (closeBlock: the caller's own sub-agents that reported or stopped), else names each agent and Fleet it would not close and suggests ungroup, before anything is stopped or written; its outputs, boards and files are freed, not deleted; the group is worked out again after its agents stop, so one dragged in meanwhile is never closed unchecked; never a mission's group; the user is told once with an Undo (delete's brings the group back, its agents stopped, their wires listed again and rows saved); pure forms ungrouped and closedGroup in groups.ts (A10.6)
- **mcp:** create_group, update_group and arrange_group change any group of the caller's canvas, on screen or off it: a group made of nodes where they stand (or of two groups' ids, a group of groups), renamed, joined in its next free cell with the outputs an agent showed and its spawn family, left where a member stands, laid out in a layout; refused in words, never half-written; nothing in or out of a mission's group; the user is told once with an Undo of exactly that write; pure forms renamedGroup, withMemberJoined and withMemberLeft in groups.ts (A10.4)
- **notes:** write_project_note and delete_project_note: an agent or a Fleet creates or replaces a note of its own project's notes and deletes one from the disk, each refused over what changed on the disk meanwhile, the user told once with an Undo that lasts for this session (the note is back, or the new one gone, only where the disk still holds the agent's); never the Manager's (A10.7)
- **prompts:** agents and Fleets are told the board tools they have (update_board_card, delete_board_card, the three column tools, rename_board, delete_board, due and position) and to use the wired board: open_board only when none is wired, never by a Fleet on a mission; the board is the source of truth, so cards get notes and moves unprompted. The Manager hears of an agent's change to its board and has requeue_task, drop_task and restore_board_card, and leaves the user's own cards alone; the Fleet types name add_board_card (A5.8)
- **missions:** the Manager decides on its board: requeue_task puts a task back in the queue, first in line (its agent stopped and abandoned, its card back if an agent deleted it and at the top of To do, chip cleared), drop_task takes a task out (waiting: left the queue; held: its agent stopped, its card stays, finish no longer counts it), restore_board_card puts back a card an agent deleted with its id (in its column, or at the end of To do when that is gone); each a notice with no Undo. An abandoned agent holds no seat, and a re-queued task is neither settled for its phase nor left (A5.7)
- **agents:** close_agent for parents: an agent or a Fleet closes the terminals of its own sub-agents (and theirs) once they reported or stopped, with the finished ones below; never the user's agents, a Fleet, a Manager or a mission's team agent; the user is told once with an Undo that brings them back stopped, and the parent hears no 'closed with no report' for its own close (A10.5)
- **mcp:** show_output updates any output of the caller's workspace (its source stays) and, with delete_node for outputs, quick notes and file nodes, tells the user once with an Undo; a note an agent's tool removed gets no second toast (A10.2)
- **boards:** rename_board and delete_board work on any board of the caller's canvas (delete refused on a running mission's board, its Undo brings back the node, its wires and its row), and open_board is refused while a board is wired or handed, its Undo deleting the board it made (A5.6)
- **drawings:** draw redraws any agent's drawing of the workspace (it stays that agent's, where it stands) and erase_drawing also erases a user's sketch (the Excalidraw group that holds the element, else the element), each told to the user once with an Undo through sceneUndo; a sketch is erased then drawn, never redrawn (A10.3)
- **fleets:** the go-ahead asks which board the mission runs on, the wired board first (audit 3, with Run 1's A8)
- **fleets:** a mission's end clears the Fleet's link on its boards, a board it made ranks last, and the cards the mission added follow its tasks on a wired board (A8b)
- **boards:** add_board_column, update_board_column and delete_board_column change the columns of a wired board, each told once with an Undo; delete can move the cards to another column first (a linked issue following), the last column stays, and on a running mission's board a change is made on a copy first and refused when the to-do, in-progress, blocked, reported or Done lookup would answer differently, other column changes sending its Manager one line (A5.5)
- **mcp:** list_nodes lists the nodes, groups, drawings and sketches of the caller's own canvas; read_node reads a quick note and a group; reach and scene undo for the node tools (board and node tools A10.1)
- **agents:** a parent and its sub-agents are always framed as a tree: the family's group moves what stands where it goes out of its way, right or down, whole (never what the user drags, pins or locks, never into another group), and a Fleet's ad-hoc sub-agents are framed with the Fleet, its mission left out to settle under them (B3)
- **boards:** delete_board_card removes a card of a wired board through the new src/kanban/undoable.ts (the board's own delete shares it), told once with an Undo that puts it back with its id, column and place; a linked GitHub issue is left as it is, a running mission's Manager hears of it and keeps the card, and a card a sub-agent carries is deleted with a word on its report (A5.4)
- **boards:** a Fleet runs its mission on the board wired to it instead of making its own; at the go-ahead the user picks the board (the wired one by default, or a new one), an overnight run takes the wired one, the board's cards stay and the mission's follow its first column (A8)
- **agents:** a Default agent: the CLI the person launched last, else the first installed one, or one fixed in Settings > Agents; it is what New console, the ring's first wedge and Compose start, and no CLI leads by its place in the catalog (audit 3 F-28, D-6)
- **mcp:** a Fleet can list, message and read the agents wired to it (linked_agents, message_agent, read_agent), with Fleet wording; an unwired agent and its mission's team are refused, link_agent stays an agent's (A9)
- **boards:** update_board_card changes a card in place (title, notes or append_notes, priority, due, agent), a due date on add_board_card and a position on move_board_card; each edit is told once with a field-by-field Undo, and a running mission's Manager hears which fields changed (A5.3)
- **boards:** a card follows the sub-agent doing its work: spawn_agent's card wires the sub-agent to the card's board, puts its name on the card and moves it to In progress, and its report moves it to Done or Blocked with its summary in the notes, each move told once with an Undo; agents read their wired boards first and pass the card (A6)
- **mission:** a usage limit shown on an agent's screen is told to its runner and the user once, holds every mission's queue until the reset on the screen, and the runner is told to resume at the reset
- **boards:** a running mission's board is writable by any agent wired to it: add and move tell the user once with an Undo, and the Manager in one line, with snapshots for the queue and a delete (A5.2)
- **agents:** an agent's change is told once: one toast per agent with an Undo, and a panel entry kept for the session with the same Undo
- **agents:** the parent of a sub-agent outside a mission is told when it sits idle 10 min with no report, stops or is closed, once per event
- **agents:** told it is the manager, an agent spawns one sub-agent per item at once and does none of the work itself; Codex's form keeps the rule
- **fleets:** the Fleet and its mission panel reworked: every question in the foot in one shape, its answers at the right end out of the waiting notice's corner; the status line from the decision the panel waits on (Land, leftovers), Not launched with its reason above Launch, Stopped for a stopped mission; no double Land ask at 960x600; the keyboard kept in the panel after an answer; Clean up leftovers and Rename in the menu, Pause all greyed with no agent linked; Remote Control on a Claude Fleet only; a machine with no Fleet CLI told so; the palette's Fleet agent opens the choice (card 8)
- **canvas:** Group on two groups or more makes a group of groups around them, each keeping its frame, name, agents and layout
- **fleets:** the Fleet and its mission panel show a typed mission: the type on the header, each task's role, phase and preset, what holds a waiting task, the roles against their caps, the phases and a gate the user opens, the shared worktrees, the scratch folder and budgets as targets (card 8a)
- **canvas:** Group takes the texts, drawings and other items selected with the agents into the group, where they move, arrange, fold and ungroup with it
- **fleets:** phases, gates and plan approval by phase hold a typed mission's tasks until their phase opens, and budgets as targets on a day mission
- **fleets:** shared worktrees, one per role and phase, committed and merged by dummyPlane once its last agent reported (card 7b)
- **fleets:** a fleet type reaches its mission: roles in plans bring their preset, level and cap, caps hold the queue and the go-ahead, the type's block and briefs, and its scratch folder granted to every Claude session
- **fleets:** a Claude session takes --add-dir per granted folder, a Fleet's and a Manager's prompt end with their fleet type's block, and the scratch folder is resolved and made by Rust
- **fleets:** a fleet type names a scratch folder outside the repo, {tmp} and {mission} in it, checked in Settings › Fleets; Design audit's is {tmp}/design-audit/{mission}
- **fleets:** an agent on a preset gets only the project skills and subagents its preset turns on in its worktree, not the whole .claude folder
- **fleets:** choose a fleet's type when you make one, from the ＋ menu, Link a fleet and the palette, and the fleet remembers it
- **mission:** copy the project's own skills, agents and commands into each mission worktree, deleted with it when untouched
- **fleets:** per-repo fleet types in storage, and Settings › Fleets to edit them
- **fleets:** the five fleet type templates and the role presets they run on
- **fleets:** a Fleet's plan names an agent preset per sub-task, and its new agent launches with it

### Fixed

- **ci:** write the lockfile's packageExtensionsChecksum in pnpm 10's form, so CI's frozen install with pnpm 10.12.1 accepts it
- **studio:** while the disk's question stands in the save-conflict view, Compare is the one primary and Save takes the outline (audit 3 F-67)
- **settings:** Settings opened from Home starts under the title bar and hides the home page beneath it, so no cut sliver of Home shows above or beside it (audit 3 F-69)
- **canvas:** the go-ahead's board and Manager come into view together and clear of the Agents lane, a Fleet's Quick note stands clear of it, and a node taller than the window keeps its header under the tab strip (audit 3 F-20)
- **home:** a project card says what its live agents do in the state words (2 working · 1 waiting), not that a process runs (audit 3 F-64)
- **agents:** the lane counts Stopped apart: three stopped terminals read Stopped 3, not Ready 3, and the Stopped chip is there only while an agent is stopped (audit 3 F-64)
- **copy:** the Gemini consent dialog, the leftovers question and the empty notifications say what the person decides on in fewer words, the guarantee about files put aside kept in the details (audit 3 F-41)
- **type:** the missing-tool install line, the empty canvas's second line and the launch menu's footer sentence read at 13 px (audit 3 F-39)
- **fleets:** the mission panel's question to the person and its plan summary read at 13 px like their title (audit 3 F-34)
- **rings:** a greyed chip that is not available here says why in the hub, pointed at or reached by the arrows (Pause and Stop: not running; Leave the group: not in a group; else not available here) (audit 3 F-50)
- **nodes:** zoomed out, a node header's name, its chips and the Resume card hold the same 10.5 px floor as its state word and foot line (audit 3 F-40)
- **canvas:** an output or quick note an agent makes comes in once, and what it made out of view leads its notice with Show beside its Undo (audit 3 F-56)
- **fleets:** the team's state word keeps its place between looks: it stands right after the name, and what grows with a figure stands right of the task (audit 3 F-17)
- **fleets:** a running or waiting row of a typed mission no longer repeats its preset, the plan said it: role, then the shared worktree or the hold (audit 3 F-15)
- **fleets:** a Fleet's Pause all and Resume all are greyed with a reason whenever nothing would act: no agent working, no agent paused (audit 3 R-5)
- **fleets:** Settings > Fleets' worktree hint and Generic's line each end as a whole sentence of 12 words or fewer (audit 3 R-4)
- **fleets:** the Fleet-type picker keeps its list inside the popover and wraps a description to two lines, never a hard clip at the edge (audit 3 R-3)
- **menus:** a Fleet's ⋯ menu is as wide as its longest row, so "Remote Control for the team" reads in full (audit 3 R-2)
- **outputs:** a chart cut at the node's edge fades over 28 px, the copy-code button has its own gutter, a table's head stays while its rows scroll, and the header keeps a verdict's first clause with who showed it always whole (audit 3 F-54, F-55)
- **presets:** a preset in Settings > Agent presets keeps its name whole on line one, with Default and Sub-agents after its facts on the line under it (audit 3 F-49)
- **edit-panel:** a Fleet's Edit panel no longer repeats the model router: it is the same switch as the mission panel's labelled row, so it is shown once (audit 3 D-3)
- **edit-panel:** the Edit panel's buttons beside the Name read Duplicate and Close with the copy-plus and × the ring and menus show, drawn from the command registry so they cannot drift (audit 3 F-51)
- **edit-panel:** a launch setting changed in a running terminal's Edit panel restarts it by itself on its resumed conversation (one restart after a 2 s quiet, a list's switches at the fold, after the agent's work), keeps the offer where a restart would start a new conversation or move its folder, gives Codex's lists their restart, keeps the conversation through an account change undone, and records the start of a terminal that had none (b5)
- **outputs:** an output node that fits itself to new content stays the active node, so the next click on its tabs, headers and rows reaches it instead of the canvas (audit 3 F-54)
- **presets:** a Codex terminal's lists start from its preset instead of Codex's defaults, the sub-agent default is offered to Claude's presets alone, and the Effort row says a model's missing levels once (audit 3 AN-42 follow-up)
- **settings:** when a step in a ring's editor sends a chip to More to make room, a line under the preview says which chip, with Undo (audit 3 PM-17, F-52)
- **menus:** a right-button release that never came no longer leaves the ring pressed: a lost pointer capture or a mouse move with the button up ends the press, as a cancel or a blur does (audit 3 PM-6, F7)
- **presets:** the preset editor's foot says "Saved. Running terminals offer a restart" for a few seconds after a save, then its resting line or at the next edit (audit 3 copy row 59)
- **mission:** a Fleet with no goal has a goal field at the head of its panel: Enter sends it to the Fleet's terminal, Start too, and the line reads Ready for a goal (audit 3 D-16, A26, copy row 84)
- **menus:** a first click on Fleet while the repo's fleet types are still being read starts Generic when none turn up, instead of doing nothing (audit 3 PM-8)
- **agents:** a Codex session whose own sub-agents are off (a Fleet, a Manager, or sub-agents opening as terminals) is never offered nor sent the Ultra effort, which hands work to them; the launch refuses it with a plain reason (audit 3 AN-25 safety)
- **copy:** after the rebase over lane N4's settings and permission lines: the model rule keeps "never a Claude model", the permission tests and the CLI-name allowances follow the shorter lines (audit 3 F-41)
- **studio:** the comparison draws no row for the empty piece after a file's final newline (audit 3 F-67, seen in the headless render)
- **copy:** the mission panel's router tooltip, stop question, Run by line and status hint, and its caps, gate and conflict hints say what the person gets in a few words (audit 3 F-41: copy rows 2, 25, 32, 84)
- **copy:** hints are twelve words or fewer, held by a ratchet in the wording test: the link modes, Settings' hints, the fleet types' and the Home project line (audit 3 F-41, D-1d)
- **copy:** the Fleet's router and folder lines, the Loops intro and the link-copied toast say what the person gets, without tool names (audit 3 F-41: copy rows 1, 33, 43, 57)
- **copy:** Settings, the usage popover, the Claude accounts intro and the update dialog say what the person gets in a few words; a model's rule shows only where one was refused (audit 3 F-41: copy rows 69-79, 81, 82)
- **copy:** the presets' texts say what the person gets in a few words: what a preset is, its delete and restart lines, the model and name hints, the permission lines, the Plugins note (audit 3 F-41: copy rows 58-64)
- **copy:** the first screen, the install popover and the launch menu say what the person gets in a few words, and Check again's explanation is its hint (audit 3 F-41: copy rows 30, 44-46, 48, 49)
- **fleet:** Settings > Fleets hints say what the person gets in a few words, and each role card is titled by its role's name, the name's use said once as its field's placeholder (audit 3 F-13)
- **outputs:** a Progress sets its figures in mono and tabular, its label in the UI sans (audit 3 F-37)
- **outputs:** the enlarged output opens with the keyboard on the dialog, not a focus ring on the output's first control (audit 3 F-54)
- **agents:** a sub-agent runs on its parent's CLI where that one can run sub-agents (Gemini too), else on the Default agent, else spawn_agent refuses naming both (audit 3 AN-43)
- **agents:** resuming a Gemini or Grok Build conversation that never got a message starts a new one under the same id, as Claude's does, and Grok never names a session it already holds (audit 3 AN-3b follow-up)
- **agents:** Codex takes its ultra level, an effort goes on only while the Effort row shows it, and a permission line says git push is blocked only where its CLI guards (audit 3 AN-35a follow-ups)
- **mission:** the team's state column has room for done · merged, and a task cut at its column keeps its whole text as its title (audit 3 F-17)
- **mission:** a budget within its limits takes no status colour, one past it a mark and the word over, and an agent's clock is paused while a dialog only the user answers holds it (audit 3 F-18)
- **mission:** the leftovers' question says what it will do in the future and as counts, its paths behind Show details, and the clean-up toasts give counts and reasons, not ten names (audit 3 F-11)
- **mcp:** a quick note an agent writes and a link it makes are told once with an Undo, like its outputs, drawings and cards (audit 3 F-56)
- **mission:** at the go-ahead the new board and Manager land clear of the Agents lane, the board, Manager and team come in once with a short staggered entrance, and Show pans to what arrived at the person's zoom (audit 3 F-20)
- **outputs:** the person is told when an output reads badly: the notice of a shown or updated output carries the first note's gist and how many more, and that the agent was told (audit 3 F-58)
- **fleet:** the Fleet-type picker gives each type a mark of its own, its first letter, and a one-line description, Generic's and the ready-made types' cut to what the type is for (audit 3 F-12)
- **git:** a refused push keeps its problem and offers Pull and push again as the main way on, run in a terminal in plain sight; Push steps back to the outline meanwhile (audit 3 X UX-28, D-13)
- **shell:** a failure screen leads with what to do and its actions, and the error's own words come last, below them: the start failure, a broken part, a broken interface (audit 3 C9, D-12)
- **agents:** the first question an agent opens on is explained in the app's words (which choice to make, which is under the cursor), and it clears the moment its answer redraws the screen; unit-tested only, the real app must confirm (audit 3 F-70)
- **menus:** the workspace tab's menu has no sentence in it: the Folder… row shows the folder in force, Use the project folder appears once one is picked, and the files say workspace in the menu and the palette alike (audit 3 F-44)
- **menus:** every greyed row and button outside the menus lane's says why in the app's hint: the workspace tab's Move and Delete, a card's Move, a project whose folder is gone, Download while the server is down, Commit (audit 3 F-50)
- **notifications:** a notification and a corner widget row say the agent and its one state word, then the question itself and the place; a question wears a question mark, a Ready agent the resting ring, and a filter of nothing is gone (audit 3 F-45)
- **home:** a project card shows its facts on one line in the text face, the end of its path, and a mark of its own (its first letter) in place of the folder every card shared (audit 3 F-36)
- **agents:** an install is a task, not an agent: named for what it does, no pantheon name, no row, no count, no @ target, and closed without a question once it prints no more (audit 3 F-46)
- **agents:** Compose a group launches in the accent whatever the role, and a terminal started from a preset names it in its header, with a warning when the launch went without something (audit 3 F-65)
- **settings:** Settings opens from Home (Ctrl+, and the palette), and Install and Presets launches from Settings bring the last canvas back and run there instead of refusing (audit 3 F-69)
- **presets:** a running terminal's Preset row is a choice of the repo's presets and none, offers the restart, says "Choose another…" after a delete, Edit opens the preset it names, and the Presets pop-up marks a preset missing a plugin (audit 3 F-68)
- **flow:** after Commit the keyboard goes to Push, a launch refused for an earlier mission's folder points at Clean up leftovers…, Getting started adds the project before the install (audit 3 F-63)
- **presets:** New from template is one line a row, a name and a few words, under General and Fleet roles; the full line stays in the dialog (audit 3 F-42)
- **agents:** coming back asks "Resume 2 conversations?" and counts only the terminals that have one; a stopped card says Resume or Restart and "Click or type" (audit 3 F-43)
- **studio:** a save conflict opens on Compare, the choice that loses nothing, and the two that do name what they lose (audit 3 F-67)
- **mission:** a Codex team's rows name their model ('Codex default' when none is mapped), and the router that routes nothing is greyed with a way to map Codex models in Settings (audit 3 F-9)
- **mission:** the team's rows stand in fixed columns, the state word never moves, and steps and time are counted, named and spaced (audit 3 F-17)
- **mission:** a typed task says its role, phase and preset once: the phase it waits on is a heading over its tasks, the row keeps the reason and the role, the board card a role tag (audit 3 F-15)
- **mission:** the morning report leads with the night's figures and one next step, the status says Morning report, and an agent the Manager took off its task is not listed as running (audit 3 F-16)
- **fleet:** a blocked agent's question shows in the Fleet's panel as a decision and counts as Waiting, once, in the lane, the badge, the notice and Notifications (audit 3 F-66)
- **menus:** every row of the group menu and the Fleet's ⋯ carries a glyph, the submenus and Remote Control included, so the labels line up (audit 3 F-51)
- **menus:** menu hints and template descriptions read at 13 px (audit 3 F-39)
- **menus:** the Fleet's ⋯ leads with the mission's own actions (Overnight run…, Board, Manager, Stop the mission, Loops…) above its chores, and it and the group menu draw their rows from the registry's commands, Remote Control one checked row on each (audit 3 F-19, F-51)
- **nodes:** zoomed out to watch a team, a node's header name, state word and foot status line render at 10.5 px or more down to 50% zoom, their dot growing with them (audit 3 F-40, D-1e)
- **type:** reading text (descriptions, hints, questions, errors' next steps, notes) is 13 px, rows and meta stay 12, lists, tabs, inputs and selects are 13 in every window, and the design system writes the roles down (audit 3 F-39, D-1a, D-1b)
- **canvas:** a group inside a group of groups keeps its label under the nest's top edge instead of over the nest's own, and the nest counts its groups' agents, not 0 (audit 3 F-38)
- **type:** a select ends in an ellipsis instead of cutting a word and the Permissions choices read Ask first, Edit files, Edit and run; Cancel is at the primary's size; mono is for figures only (group counts, the lane's time column, model names, diff) (audit 3 F-37)
- **type:** inline code is 12 px, bold is 600 and the notes graph's labels are 12 px, all on the scale (audit 3 F-35)
- **words:** Running is gone (a busy console and a sub-agent's card read Working), Exited and Stopped draw a hollow square against Ready's ring, and a Fleet's foot says Ready for a task while the queue says Queued (audit 3 F-64)
- **ui:** a line tab draws half its underline under the pointer, the Edit panel's two boxes and every field answer the pointer, and toggle-group items keep their house ring (audit 3 F-62)
- **motion:** menus, popovers, selects, tooltips and dialogs transition opacity, scale and translate only, a custom toast no longer animates its height, and confirmations (installed, copied, saved, pushed...) are success toasts with the check mark (audit 3 F-60)
- **theme:** a destructive button's word is the lifted danger tone at rest too, 4.5:1 or more on its fill in every palette, not 4.26:1 (audit 3 F-61)
- **theme:** a node's controls take the house 2 px focus ring, and "Click to interact" is a themed toast, not a bold black pill (audit 3 F-33)
- **theme:** every canvas node's text is set in Inter, not in Excalidraw's Assistant; the font test reads the cascade, not the string (audit 3 F-32)
- **outputs:** a bar of states keeps its tones, so Failed reads as danger and parts with none take the categorical palette; a headline figure is large again, in mono at weight 500 (audit 3 F-55)
- **outputs:** headings in an output's Markdown step down from large and have room above them, instead of all reading as bold body text (audit 3 F-55)
- **outputs:** an Accordion in an output starts folded: the kit opened its first section on mount, as a chat does, so the details an answer does not need took the first screen (audit 3 F-55)
- **fleets:** the Design audit and Code review templates say the card writer's cards are for the mission's board, not a fixes board the Fleet opens (open_board is refused while a board is wired)
- **outputs:** output nodes, report summaries and agents' answers are drawn with OpenUI's own components in the app's palette, and every agent is taught them: Tags, Accordions, a short list of components and a new guide (audit 3 F-53, F-55, F-57, F-58)
- **menus:** the terminal's ⋯ rows are the registry's commands, each with the glyph the ring shows, its full name, its registered key and, when it cannot run, its reason in the app's hint; Resume the session, New session, Latest in the folder and Default model join the palette (audit 3 F-51, F-49, F-50)
- **agents:** Arrange takes in the outputs and boards of a group's agents that stand outside its frame, each beside its agent, unless the user took it out (keptOut), in the group's Arrange and the canvas's alike (B4b)
- **missions:** Clean up still finds a mission's task cards on the boards handed to its Fleet after the end cleared their link: the end records them (Mission.handedBoards) and openTasks and cardDone read them with the mission's own board (A8c)
- **agents:** every output and board an agent made is a member of its agent's group and moves with it: Group, a link and the family's group take in the ones the frame does not reach, each placed beside its agent, the frame grown to hold it; an agent dropped into a frame brings its own; one the user drags out of the frame is marked and stays out (B4)
- **commands:** one glyph per meaning (the Tree layout is a tree, the Grid layout a grid, Play is only Resume) and one name per action everywhere: Leave the group, Link a Fleet, Quick note, with the ring word sharing its verb (audit 3 F-51, D-1f)
- **fleets:** a Fleet with an open mission counts as working while the mission works, a Fleet that cannot start has nothing to set up, and the Go to row and the Edit panel show the mission's word (audit 3 F-10, follow-up)
- **boards:** on a running mission's board, renaming the column titled Done is refused even while it is last: a done report and the queue look for that title itself (A5.5 follow-up)
- **presets:** the Presets pop-up has one way to add, New preset in its foot, and a preset row keeps its name on the first line, its marks after the facts on the second (audit 3 F-49)
- **agents:** the group menu leads with Add an agent, Arrange and Rename, folds Turn on and Turn off into one checked Remote Control row, and ends with Fold, Ungroup and, alone, Close the group (audit 3 F-48)
- **agents:** the ＋ menu lists the installed agents, then Custom, with one row, Install another agent…, that opens the others with their Install; the line on unguarded deletes becomes the agent's hint (audit 3 F-47)
- **radial:** Tab closes the open ring instead of leaving it for the rail behind, the wedges leave the Tab order, and a terminal's ring leads with Review, Copy first in its More (audit 3 F-49)
- **radial:** the Fleet ring's third chip reads Close with a cross, in danger ink, and the palette and the Edit panel say Close the fleet, as the header does (audit 3 F-4)
- **fleets:** one Fleet, one state: while its mission is open the header pill and the Agents row read the mission's word, and a Fleet that cannot start says the header's word in its foot instead of asking for a task (audit 3 F-10)
- **fleets:** the mission panel's status line and questions read at 13 px medium in the plain ink, and a plan under review stands under its "Plan" heading above the rows that set the team up (audit 3 F-34)
- **fleets:** the leftovers question names the finished terminals Clean up will close (audit 3, with Run 1's A4)
- **fleets:** at 960x600 the risen foot stands where the mission panel body ends, no row shows under or below it, and a mission at work opens at the end of its body (audit 3 F-14)
- **fleets:** the overnight dialog's widest option wears the warning triangle with a plain line, the push guard is one line with its bypass behind a hint, and the other lines are cut (audit 3 F-6)
- **agents:** every launch list (the ＋ menu, the ring's Other agent, the palette's Launch lines, Compose, a group's Add an agent, Home's install cards) starts with the Default agent, then the other CLIs by name, those not installed under their own heading, and Ollama and the Shell last (audit 3 F-28)
- **missions:** a mission that ends leaves no card in progress with nobody on it, and finish is refused while a task waits or a card is in To do or In progress
- **agents:** every agent shows its CLI's own logo, in the vendor's colour where that reads on the palette and in the ink where it does not, and Codex no longer wears the icon of "New console"; the trademark line is in docs/features.md (audit 3 F-26, D-4: AN-14 and AN-14b)
- **presets:** a preset starts its own CLI after checking it is installed, its row shows that CLI's mark and, when it is missing, reads "Claude not installed" with an Install, and the editor states its agent instead of "Codex · later" (audit 3 F-23)
- **fleets:** the Fleet entries of the ring, palette, ＋ menu and group menu are greyed with "Needs a CLI that runs Fleets: Claude or Codex" when none is installed, Pause all and Resume all say why they are greyed, and the Fleet agent dialog ticks nothing while two CLIs can carry one (audit 3 F-8, F-7)
- **copy:** where any agent is meant the words say "agent" or its CLI's own name, the team-preset toast names the CLIs that run a Fleet from the table, and Claude accounts are offered only where Claude is installed (audit 3 F-27)
- **agents:** a lane row names its CLI only in a group that mixes CLIs, and always in its hint, which gives the name its room (audit 3 F-25)
- **home:** the no-agent screen shows one card per CLI, all of the same weight and none recommended, each saying what dummyPlane does with it from the capability table (audit 3 F-21)
- **usage:** the title bar's usage meter is named for its source ("Claude usage"), is not drawn on a PC without Claude nor before it has figures, and its empty plan limits are one line (audit 3 F-22)
- **leftovers:** a finished terminal no longer keeps its worktree: the question lists the reported or stopped terminals still in the worktrees that go, and the Clean up click closes them first; one at work or waiting keeps its worktree and is never closed
- **menus:** the model router is one labelled row in the Fleet panel: no header icon and no checked row in the Fleet's or a terminal's ⋯ menu, where only "Follow Settings" stays while a switch is set (audit 3 F-5)
- **fleets:** a refused Land stays in the Fleet panel's foot with why, the files and "Land again", its status line reads "Not landed", and no toast says it twice (audit 3 F-2)
- **fleets:** "Try again" on a Fleet that cannot start acts on the first press (audit 3 F-3)
- **fleets:** the waiting notice and "joined the mission" toasts stay off a Fleet panel that is in view, so the question there reads whole (audit 3 F-1)
- **follow-waiting:** the view holds while the terminal you are in has an unsent line, up to a minute after you last changed it
- **counts:** one Working count: the top right shows it at 0 too, the tab badge and Go to count the agents at work, and Home says running
- closing the carried-server form no longer crashes Settings > Agent presets (an effect returned scrollIntoView's Promise as its cleanup)
- **fleets:** under a risen foot every body gets room at its end, its height held so the panel and the terminal keep theirs, and its scroll kept through each measure: a body that just fits (a stopped mission's queue, the plan after a small pan) shows its last rows too (card 8)
- **fleets:** the body's room under a risen foot measured at every render; an empty foot between missions counted where its lift puts it, so leftovers are asked once at 960x600; a slow answer that settles no longer pulls the keyboard back after a click elsewhere; the status line shows the focus ring it takes; Fleet agent… back in Help, where it does not rank between Fleet and its types (card 8)
- **fleets:** under a risen foot a body that scrolls gets room at its end, so the plan's last task and a stopped mission's queue scroll up above it at 960x600 (card 8)
- **canvas:** a nest of three groups or more takes back each group an undo brings back, and Go to and Close count its groups' agents
- **canvas:** a group of groups counts and reaches its groups' agents: its label, @ its name and the command bar; Link mode offers its groups, not it
- **canvas:** a group of groups dissolved by a Delete comes back with the group an undo brings back, and two of its groups dragged together leave the third where it is
- **canvas:** an agent asked into a group of groups opens free beside it, a point in its padding stands in no group, and its label has no fold
- **canvas:** a drawing a folded group hid shows again however its group stops being folded, and a group's close takes its sub-agents' cards with its agents
- **fleets:** a finished mission's next plan reads its type's phases again, a phase that settles again tells the next once more, a closed fleet's phases wait, and the Fleet asks the audit's spike gate
- **fleets:** an agent joining a shared worktree installs nothing there, only its first agent is told what to install (card 7b)
- **fleets:** a blocked or failed shared agent holds its group until decided, its sub-agents never commit, and merge counts a merged group's agents (card 7b)
- **fleets:** a typed block overrules a playbook's shared worktrees until card 7, its roster lines are shorter, and mission names the resolved folders
- **fleets:** the scratch folder's call names its arguments in an object literal, as the IPC contract reads them
- **fleets:** an agent a mission without a Manager starts in a new group gets the typed mission's scratch folder too
- **fleets:** relaunch reads a deleted preset once its agent started, never between its checks and its start
- **fleets:** the Fleet's add_tasks arguments keep their wording, preset after them
- **fleets:** Linear tickets by day, the verifier on a squashed fix, the fixes board moved once the board is finished

### Changed

- **agents:** one launch block for every CLI, role, mode, session, model, permission and the rest, with the older claude and codex blocks still read and a CLI that cannot carry a Fleet refusing one by its name (audit 3 AN-3a)
- **agents:** one adapter per CLI behind the launch line, the Fleet check, the sub-agent pick, the interrupt key and the launch hooks, held to the capability table by a parity test (audit 3 AN-2)
- **agents:** one capability table says what each CLI can do, and the eight hand-kept lists of agent names read it; nothing changes on screen (audit 3 AN-1)

### Documentation

- **design-system:** a goal-less Fleet reads Ready for a goal (audit 3 D-16)
- **design:** accounts for every CLI and Grok Build's one-time link, designed from what each CLI's folders and documentation give, not built (audit 3 AN-34, AN-31)
- **agents:** Grok Build's cells are settled from its open documentation: tools, state hooks and role have a one-time static route with the launch's values in the environment, its read-only rail is its sandbox on Linux and macOS alone, and its lists have no per-launch switch (audit 3 AN-31)
- **fleets:** card 7's rules for phases, gates, plan approval by phase, budget targets and shared worktrees, and a task's phase
- **fleets:** a type's scratch folder, granted to its agents with --add-dir
- **fleets:** agents of a shared worktree write, dummyPlane commits once
- **fleets:** the user's answers on what is rigid; roles get an isolation, templates their shape
- **fleets:** the Fleets spec and the fleet type's data model

## [0.6.0] - 2026-11-30

### Added

- **Install in one line.** `npx dummyplane` downloads the latest release for your computer (Windows x64, or macOS on Apple Silicon), checks its signature against dummyPlane's update key, installs it and opens it. Without Node.js, `irm https://mullaahmed.github.io/dummyPlane/install.ps1 | iex` (Windows PowerShell) or `curl -fsSL https://mullaahmed.github.io/dummyPlane/install.sh | sh` (macOS) does the same, checking the SHA-256 GitHub records for the file. The npm package lives in `installer/`.
- **A launch website**, one page in `site/`, published to GitHub Pages at https://mullaahmed.github.io/dummyPlane/. It also serves the install scripts.
- **A corner widget while minimized.** Minimize dummyPlane and a small window in the corner of the screen lists the agents waiting for you and the unread notifications. A click brings dummyPlane back on that agent. It never takes the focus from the app you went to. Switch it off in Settings, Alerts (*Corner widget while minimized*).
- **Agents draw on the canvas.** Ask an agent to sketch a plan, a flow or an architecture and it draws it beside its terminal with `draw`: shapes, arrows and text, or a Mermaid diagram turned into shapes, grouped so one drag moves it and ready for you to edit. `read_drawings` reads what is drawn, the sketch you selected first, and an agent redraws or erases only its own drawings.
- **Agents link themselves.** An agent that talks with another on the same canvas calls `link_agent` with that agent's name, link or id, and a dashed talk wire joins them at once, so `message_agent` and `read_agent` reach each other.

### Fixed

- **A group's own Arrange keeps its layout.** It lays out every agent of the group in the layout picked, minimized ones included, and keeps that layout and their order as agents open, close, expand and minimize. A frame that grows moves the nodes it would cover out of its way, and leaves room for an agent's drawing beside it.

## [0.5.0] - 2026-11-29

### Added

- a canvas tab's menu exports, imports and saves as PNG its own scene, that tab shown first when it is not on screen
- the Presets panel is a pop-up beside its rail button, with New preset and New from template
- Settings opens as a workspace tab like Notes
- the backend knows the settings workspace kind, one per project
- the Frontend reviewer shows its shots as Images in a table of size by theme
- an Image component for outputs: a local screenshot as a thumbnail the user clicks to enlarge
- read_output_image, a command that gives the page an image file's bytes and nothing else
- register the Frontend reviewer template, with permission work, and test it from the registry to spawn_agent and the launch
- a preset's missing plugin offers Claude's own install, in a terminal on the canvas
- a project's agent presets are read while it opens, so a restored terminal's prompt gets the presets hint
- Presets panel on the right rail (click or drag a preset onto the canvas) and the terminal's preset in its edit panel
- Agent presets section of Settings: list, marks, tabs, carried servers and templates
- the edit panel's lists act on top of the terminal's agent preset; ExtensionListView for any owner of a choice
- the tool list and a session's prompt speak of presets in a repo that has them
- gear menu trimmed to the theme, four switches and All settings…; Models by level inline on the Settings page
- palette's Open settings (Ctrl+,) and deep links to the Settings page
- spawn_agent takes a preset: the table of the design, per-repo description and the preset's model
- launch a terminal from its agent preset, a new one from the repo's Default
- Frontend reviewer agent preset template, with Playwright MCP carried and its preview instructions
- Settings page shell, its section registry and openSettings
- apply an agent preset at a Claude agent's launch
- agent presets contract: types, per-project store and the terminal's preset fields

### Fixed

- a touchpad pinch zooms the canvas on Windows, and the window itself never zooms
- a preset added from a template takes the keyboard on its row, which the empty state's own button no longer can
- a Settings section's crash notice stands on its rows' edge, and at 960 px the presets list gives way so the editor's six tabs fit
- a tab shows its agent count only on a canvas: the Settings, Notes and Code tabs showed a 0 they never change
- the Presets pop-up reads the repo's presets before it first opens, so the keyboard lands on the first one, not on Close
- Agent presets with none says so once, its two ways to make one under it; the list's actions stack as wide as it; a cut name keeps its whole name in a title
- the Settings tab leaves the keyboard to a field or dialog that took it, a fresh preset's name and a template's dialog
- a refused model says which in a spoken line under the table, and its field's mark is the octagon's '!', never read as a clear button
- a board placed over a folded group stays out of it, where the fold would hide it
- the Settings tab's scene files bring the last canvas back and act on it, as Code Studio's Insert does
- outputs and boards join their agent's group: open_board, a board placed in a group, the family group at a first sub-agent; a widened board grows its frame, a folded group hides it, closing frees it
- the Presets pop-up lets the pointer through while a preset is dragged, and goes once the canvas takes the drop
- a refused model is marked by the error's octagon, not its colour alone; Models by level reads at the UI step and says the router is off on a line of its own
- a Settings section's title leads its groups at the dialog title's step, its hints wrap without a lone word, and a palette's focus ring stands off the chosen border
- Settings' Canvas section drops the scene files, which act on one canvas that may not be on screen under it
- a sub-agent inherits its parent's effective permission, its preset's when the parent runs one
- a preset that sets a permission gives it to its sub-agent over its parent's, a mission's night included
- Image's count warning counts only what shows at once, a relative path has its own placeholder reason, another path never shows the last one's refusal, and more Windows path tests
- the Frontend reviewer's line ends without a period, as the wording rule says
- the edit panel's Install sits flush under its reason; the server form comes into view when it opens
- a new preset's name takes the keyboard once; test: Escape in the section's dialog and fields leaves the Settings page open
- a session's presets hint reads only the presets the app already holds, so a launch asks nothing of a terminal's presets
- the edit panel names the preset's model, effort and permission where the terminal sets none; the section's placeholder copy goes
- a terminal whose presets cannot be read waits rather than start with everything; preset changes made in one go all count
- the Settings page closes when the canvas takes the keyboard, keeps the command bar's draft, and holds Go to agents that ask
- a terminal's first launch keeps its preset's key once its presets are read
- the theme preview draws its second line at full ink, no opacity

### Changed

- a template's line is read from the messages; the empty-templates test names its empty list
- the Frontend reviewer's Playwright server in a JSON file its Rust tests read too
- a sub-agent can be given anything its CLI lists, whatever its spawner runs with

### Documentation

- a sub-agent inherits its parent's effective permission
- agent presets are built; the preset's permission wins for its sub-agent; the install and frontend-preview notes match what was built
- agent presets live in Settings › Agent presets; the rail panel, templates and the edit panel's preset line
- the lane's two occupants, the presets' marks and missing words, a preset dragged onto the canvas
- the Settings page, its sections and the trimmed gear menu
- agent presets and the settings page, design draft

## [0.4.0] - 2026-11-23

### Added

- **The model router keeps costly models for thinking, and routine work runs cheaper.** Before, a task rated `high` or `extreme` put its whole sub-agent on Opus or Fable, which then wrote the files, ran the tests and verified everything itself on that model. An agent's `spawn_agent` now takes an optional `kind`: `write` (files from a settled plan, mechanical edits, boilerplate) and `verify` (tests, lint, search sweeps, a verification pass) open at `medium` at most, a higher level lowered and the answer saying so; `plan`, or no kind, keeps the level given. A sub-agent the router opens at `high` or `extreme` is told, before its task, that its model is for planning, design, hard debugging and the final review, and to hand the routine work to sub-agents at `low` or `medium`, one per separable chunk, doing a small edit or a refused spawn's work itself. Every agent's instructions say the same: rate the part handed over, not the project. A level given without `kind` opens on the same model as before, a model named with the router off stands, and a Fleet's `spawn_agent` has no `kind`.

- **A mission's agent is asked before it changes your own checkout with git.** The delete guard now reads `git` too, for an agent working in one of dummyPlane's mission worktrees (`<project>.worktrees\<name>`): a command that changes your checkout (`checkout`, `switch`, `merge`, `rebase`, `reset`, `stash`, `commit`, `pull`, `add`, `restore`, `clean`, `branch -D`, `worktree remove`, `tag -d`…), whether it is written `git -C <your folder> …`, `--work-tree`, `GIT_DIR=…` or comes after a `cd`, `pushd` or `Set-Location` into your folder, asks you first (a refusal under `dontAsk`, telling the agent to run it in its own worktree), in Bash, PowerShell and `cmd /c`. `status`, `log`, `diff`, `show`, `rev-parse`, `branch --list` and git in the agent's own worktree go on, and so does any agent that is not a mission's. A folder the guard cannot work out (`git -C "$(…)"`) goes on. dummyPlane's own Land never goes through an agent's shell. Claude's agents only, like the delete guard.

- **A finished mission can be landed on your branch, and only your click does it.** The `land` tool raises a Land / Not now prompt in the Fleet panel, listing the commits the mission made. Land fast-forwards your branch to exactly the tip shown; if your checkout has uncommitted tracked changes it refuses and says why. If your branch has moved on, the commits are merged into the mission's own worktree, the checks run again and you are asked once more. Nothing is pushed.

- **A running mission's plan can be changed, and nothing changes until you click Apply.** `propose_plan` on a running mission proposes an amendment: tasks to add, edit or drop, shown in the Fleet panel as Added, Edited and Dropped. Apply checks the whole amendment and applies all of it or none; tasks already running, reported or done are refused by name. A queued task can also wait on named tasks, and starts only once each of them is done and merged.

- **A parent can send its sub-agent `/compact` or `/clear`, and answer its prompts.** `run_command` sends one of those two commands only when the sub-agent is idle at its prompt. `answer_dialog` reads a permission or MCP prompt's options and picks one: permission takes Yes once or No, never a "don't ask again" answer; MCP takes only "Continue without"; login stays with you. In a mission, the Fleet or Manager may answer Yes once only when the mission runs in "Edit files and run commands" (Work); in other modes it may only answer No, and the prompt stays with you. A prompt raised by dummyPlane's own guards, such as the delete guard, may only be answered No by a parent. Every answer shows a toast and is logged.

- **The Fleet can show a table or report beside itself.** It now has `show_output`, so a summary appears next to the Fleet without a helper agent.

- **A stalled agent is reported instead of waiting in silence.** A team agent idle 10 minutes without a report, or a prompt held for 10 minutes, or a child's report left unanswered for 3 minutes, now produces one notice to whoever can act on it. The mission's budget bar warns once at 80%, and time when the mission only waits on you does not count. `spawn_agent` takes an optional `step`, which the parent's step follows when the child reports.

- **Clean up leftovers: the worktrees and branches past missions left stay reachable.** A button in the Fleet's mission panel, or the Fleet's `clean_up_leftovers`, lists every `dummyplane/*` worktree and branch of past missions in the project and what will happen to each: worktree removed, uncommitted work saved as a "WIP saved at clean-up" commit on its branch, ignored files moved to `<project>.worktrees\.kept\<worktree>\`, branch deleted only when its work is already on your branch (else kept as unlanded), or kept with the reason (a terminal open in it, commits on no branch, a merge under way). Only your *Clean up* click acts; *Not now* does nothing, and the Fleet's tool only raises the question. A running mission's worktrees, your checkout, branches that are not `dummyplane/*` and worktrees outside `<project>.worktrees` are never touched.

- **The Fleet can re-open a closed Manager of a running mission.** `relaunch` brings the Manager back on its own conversation, inside the mission's frame on the board, and restarts it if it was stopped. It is refused when the mission is not running, and the Fleet tells you in one line that it re-opened the Manager and why.

### Changed

- **The title bar shows one Working count, and the Agents panel has no Active filter.** The title bar's working / waiting / active counters are replaced by one: the number of agents working on the canvas, next to the usage, read the way the panel's Working filter reads it (a Fleet counts, a plain console never). A click opens the Agents panel on Working, and nothing shows while no agent works. The panel's filters are now All, Waiting, Working and Done; the rail's Agents button and its waiting pip, the waiting notice and the tab badges carry the waiting and active counts.

- **An agent's cleanup after its merge, and the undo of a launch that failed, read a worktree the quick way and never lose work.** They used the slow status read that walks a `node_modules` (7.5 s per worktree on a real one, as measured for the mission clean-up) and kept any worktree that held an ignored file. They now go by the mission cleanup's own rules: what the agent left uncommitted is committed on its own branch (never an `.env*`), the ignored files nothing makes again move to `<project>.worktrees\.kept\<worktree>`, the status is read again, then the folder is taken away. The branch of a worktree that had uncommitted work is kept, and the Manager hears in one line what was saved and where the files went.

- **An agent picks each sub-agent's skills, MCP servers and plugins, none is left to the CLI's defaults.** `spawn_agent` now requires `skills`, `mcp_servers` and `plugins`, each a list of names chosen for the task among what `installed_extras` lists, `[]` for none of a kind (dummyPlane's own server is always kept). A call that leaves one out is refused, naming it and pointing to `installed_extras`, and opens nothing; before, a kind left out gave the sub-agent everything its CLI loads, which agents almost always did. The tool's descriptions, the agents' and Fleets' role prompts and a manager's brief say so, and that a sub-agent gets at most what its spawner has, so a manager's own lists are the most its sub-agents can get. Sub-agents the Manager's queue, a mission's launch or `hand_off` start are unchanged.

- **A finished agent's card waits in "Reported, not merged" until its work is merged.** The card moves to Done after the merge, and its GitHub issue closes then. A card whose agent was stopped goes to Blocked instead.

- **While a mission runs, a Fleet's own spawns are low or medium only.** A `spawn_agent` from the Fleet asking for a high or extreme helper, or naming an Opus or Fable model, is refused, and the refusal points to `add_tasks` or to asking you. The limit reaches every agent those spawns start, and it lifts when the mission ends; the mission's members are not affected.

- **Mission, team, queue and board answers are short.** Each lists one line per item, and long briefs, reports and notes are cut with a count of what was left out. The detail of one item comes with `agent`, `subtask`, `task` or `card`.

- **Agent names are unique across the whole project.** Every open workspace and running mission counts, and a new name from the pantheon is used before a number is added, so "Batman 2" appears only when every name is taken.

- **Reassigning a stopped agent's task keeps its uncommitted work.** The new agent opens in the same worktree and branch, with a brief telling it to read the report, the steps, the git status and the log first.

- **An agent starting in a new worktree is told how to install its dependencies.** Its brief names the install command, read from the project's lockfiles, or points to the project's setup note. Nothing is installed for it.

- **Closing a mission never loses work.** `clean_up_mission` no longer refuses for uncommitted work or unmerged branches. A dead or finished agent's uncommitted changes, untracked files included, are saved as a "WIP saved at clean-up" commit on the agent's own branch before its worktree is removed, and the team's finished, stopped or idle terminals are closed first; one still at work, waiting on a dialog or starting is left alone. Branches already landed on your branch are deleted, every other branch is kept, and a notice lists what was removed, what was saved and what was kept, with the reason for each. Your own branch and branches dummyPlane did not make are never touched. The Manager can also close a team agent's terminal once it has reported or stopped (`close_agent`), never one at work, waiting or still starting.

### Fixed

- **An agent's output stays in its group, and linking two agents makes them a group.** An agent in a group that called `show_output` got its output outside the group: the output was placed clear of every group frame, its own group's included, and never joined it, so it hung beside the frame, Arrange laid it out as something outside the group, and folding the group left it on screen. It now opens beside its agent inside the group, a member of the frame, which grows to hold it; Arrange keeps it beside its agent, a drag of the group takes it along, folding hides it, *Remove from group* takes it out with its agent, and *Close the group* leaves it on the canvas, as closing its agent alone does. An agent in no group places its output as before. *Group* also takes in the outputs its terminals showed between them instead of refusing them as in the way. *Link* from an agent's foot now groups the two agents in the same undo step as the wire: two agents in no group get a new group where they stand (around one of them, the other joining it, when something stands between them); one in a group brings the other into it, in its grid's first free cell, with its outputs. Two agents in different groups are linked but never merged, and a notice says so. A notice also says why no group was made when its frame would cover a neighbour, when an agent would be parted from its sub-agents or its spawner, is a mission's Manager or would join a mission's group, or stands in a frame drawn by hand. A Fleet's links are unchanged.

- **Add agent in a group works from the ring and the palette, and the agent starts in that group.** The ring's *Add agent* and the palette's *Add an agent…* added nothing themselves: they asked the Agents panel to open the group's whole menu. For a group the panel does not list (one with no agent of its own) nothing opened at all, and for any other it opened far from where you pressed, with the agent still to find under a submenu that greyed every agent not installed. They now open the list *Other agent* uses, at the pointer: the agents found on this machine, the default one ticked and under the keyboard, Up and Down to move, Enter or a click to pick, Escape to close and start nothing. The agent picked starts in the group's next free cell, in the folder of the workspace. The group's own menu lists the same agents, without the greyed ones. Adding to a folded group unfolds it in the same single undo as the new agent, where it used to take two.

- **A mission's question or result no longer stays on screen after it is over.** The *Land the mission?* and *Clean up the leftovers?* toasts wait for you, but only your click on them ever took them away: a mission cleaned up, a Fleet closed or deleted, or a second read that found nothing left to land or to clean, left the toast up, still asking, until you closed it by hand. The result of a clean-up that kept something (kept until you dismiss it) was a new toast on every run, so a clean-up that ran over and over stacked a column of them. Now each question's toast follows its question and goes by itself the moment the question no longer stands (a mission that merely ended is still landable, so its question stays), and the agent that asked is told when another agent's read withdrew its question. A result is one toast per mission, or per Fleet for the leftovers: a repeat replaces it in place, and a later result that kept nothing replaces a kept one and no longer stays.

- **A cleanup runs once and finishes, instead of starting again at every merge or every *Clean up leftovers*.** The Manager merges an agent as soon as it reports, while the agent is still ending the turn it reported in. So the agent's own cleanup found it at work and told the Manager it "stays open: it is at work again". The Manager then wrote to the agent, which put it to work for real. The next merge ran that agent's cleanup again and said "it closes now" again; a merge made while a cleanup was under way started a second one. The cleanup now waits up to a minute for that turn to end, and runs once per agent at a time. The Manager hears once why an agent stays open, and later merges try again without a word until it closes. *Clean up leftovers* asked again each time about what never-lose-work keeps (an unlanded branch, a worktree with a terminal open in it). Its *Clean up* changed nothing, its notice said "kept" again, and the next ask showed the same list. When everything left is kept, it now asks nothing: a notice names each item and why, and the Fleet is told not to ask again before the reason goes. A question asked before is taken back. What is kept is still never touched, and an ask with anything to remove works as before.

- **The *Other agent* list is the same menu as the Arrange list, and shows only the agents you have.** The canvas ring's *Other agent* and the palette's *Other agent…* opened the whole ＋ menu beside the tool rail, far from where you pressed, in a different look from the Arrange list: a launch-folder bar, tinted tiles, greyed rows with a native tooltip, an *Install* button on each missing agent and an *Options* footer. It now opens a compact list at the point you pressed (the middle of the canvas from the palette), in the same surface, rows, hover and keyboard ring, and with no animation, as the Arrange list: Up and Down move, Enter or a click starts the agent there, Escape closes and starts nothing, and the default agent is ticked and under the keyboard first. Only the agents found on your `PATH` are listed, with Custom (Ollama when it is installed); an agent that is not installed is left out instead of greyed, and when no agent's program is found at all the list says so, above Custom. A Custom command and Ollama still go on in the ＋ menu's own form and model list, and the note that Gemini's recursive deletes are not blocked stays under Gemini. The ＋ menu and the palette's *Install …* still offer an agent that is missing; the launch folder and *Options* stay in the ＋ menu. The Arrange list also opens with no animation now, as the design system asks of a menu a command opened.

- **Every ring's Arrange arranges at once again.** The *Arrange* wedge of the canvas ring, a group's ring, the selection's ring and the *More* of a terminal and a Fleet opened a list of layouts instead of arranging. It now arranges right away in the layout saved under Settings → Arrange layout, in one undo: the whole canvas, a group, or the selection alone. The list of layouts stays in the palette's *Arrange as…* and *Arrange the group as…*, and in a group's menu.

- **`rm -rf ./$x` and `.git/$x` no longer go on unasked.** The delete guard let through a variable that fills the whole of what follows the agent's own folder or its `.git`, since what it starts with is inside the folder, so an empty variable deleted the whole worktree or its history. `rm -rf ./$x`, `rm -rf "$PWD/$x"`, `rm -rf .git/$x`, the same with `${x}`, `$env:X`, `%X%` and `Remove-Item -Recurse`, and a tail of several variables, now ask like a path nothing set (a refusal under `dontAsk`); `rm -rf dist/$pkg`, `build-$n` and `./$x.bak` still go on.

- **Cleaning up a mission removes its worktrees, and the Fleet hears back in time.** A clean-up kept almost every worktree of a Next.js project, because each held an ignored file (`.env.local`, `next-env.d.ts`, `.swc/`, copied fonts), and it took 89 s, past the 30 s a Fleet tool has, so the Fleet heard "dummyPlane is not responding" and its next plan stayed blocked. Now:
  - Ignored files nothing makes again are moved to `<project>.worktrees\.kept\<worktree>\` before the worktree goes, and the notice names the folder; `.swc`, `next-env.d.ts`, `.angular`, `.astro`, `.expo` and a few other generated names join the build folders that are simply deleted.
  - No `.env*` file ever goes into a commit: the "WIP saved at clean-up" commit used to take one that `.gitignore` did not name. It is moved to the kept folder instead.
  - Each worktree's status is read once, without walking `node_modules`, and the worktrees are saved, moved and deleted side by side. On a test repository with five installed Next.js worktrees the clean-up removes all five in 6.7 s, where it used to keep all five in 2.8 s. A worktree's folder is moved whole into `.trash` first, so an app that quits mid-way leaves nothing half deleted; pnpm's junctions are removed as links, never followed, and no empty folder is left behind.
  - `clean_up_mission` and `propose_plan` answer within about 20 s. A clean-up still running goes on, and its result reaches the Fleet's terminal as a notice, which waits while you are typing there. A second call, or a click meanwhile, says it is under way and starts nothing.

- **A restart no longer makes a second "Mission" group.** The mission now keeps the group its Manager and team stand in, so the Fleet's `relaunch` of a closed Manager, and any new agent of the team, find it even when every agent that stood in it was closed, instead of drawing another one beside it. A mission saved before this finds its group by its name, once, when exactly one group has it and no other mission keeps it.

- **The agents a Fleet opens beside a running mission now show on the mission's board.** Each one-off `spawn_agent` of the Fleet, and each agent opened under it, gets a card in *In progress* titled by its task and marked *Ad hoc, outside the plan*. Its report moves the card: *Done* on "done", *Blocked* with an alert on "blocked" or "failed". No card is made when no mission runs, for the mission's own agents or for unrelated agents, and never on a board the mission does not run. A card stays *Done* if you later give the agent more work, and stays *In progress* if its terminal is closed without a report.

- **An agent's hooks are no longer lost when their payload is big.** Before, a hook over 64 KiB, such as the `PostToolUse` of an `Edit` or `Write` on a big file (it carries the old and the new text and the file as it was), got HTTP 413 ("PostToolUse:Edit hook failed HTTP 413") and was dropped, so the agent's activity and status could be wrong. The same refusal let a shell command over 64 KiB run without the delete check, because Claude Code lets a call go on when its hook fails. Now a hook is read whole up to 16 MiB, so the delete check sees the whole command. Past 16 MiB dummyPlane no longer reads the body on: it keeps the event and tool names and the other short fields, and accepts the hook. A shell command of more than 256 KiB, or one in a hook past 16 MiB, is more than the delete check reads in time: it asks you first (it is refused where nobody can answer, as with `dontAsk`) and never goes through silently.

- **A fleet can message the Manager running its mission, and the Manager can answer.** Once a Manager ran the mission, the fleet had no dummyPlane tool to reach it, and asked you to paste its corrections into terminals. It now has `message_manager`, which types one line into the Manager's terminal, and the Manager answers with `message_fleet`. While no Manager runs the mission, the fleet is told why and nothing is sent.

- **A sub-agent held by a prompt before its task starts shows as waiting.** Before, a prompt such as a new project's MCP server approval left its parent with no sign of what the agent was waiting for. Now the parent gets one line naming the prompt, and once you answer it the task is sent. dummyPlane approves nothing on your behalf.

- **Closing a sub-agent's terminal frees its seat at once.** Before, a closed sub-agent kept its seat, and a closed member that never got its task held a mission seat for good. The refusal for a full cap now names who is running and tells the Fleet or Manager to wait for a report or queue the task with `add_tasks`, not to do the work itself.

- **A message cannot wake a finished sub-agent past a full cap.** A message that would start new work in a reported or stopped sub-agent is refused while every seat is taken, worded like a refused spawn. Messages to running agents and plain answers always go through.

- **Any agent's message to a finished sub-agent is checked against the cap, restart or not.** Before, once dummyPlane had restarted, a line from a peer that was not the parent could wake a sub-agent that had reported without any cap check, because only the parent's new work was checked and the record of which sub-agents had reported was lost on restart. Now every line typed into a reported sub-agent is checked the same way, and the agent holds the seat it takes. A mission's team agents are still counted by Max active agents, not by this cap.

- **A mission member that exits or whose terminal you close starts the next waiting task at once.** Before, its freed seat sat unused until some other report or restart moved the queue. Now the queue starts the next task on it, once.

- **Notices and commands wait while you have unsent text in an agent's terminal.** A Manager's notice no longer lands in the middle of a line you are typing; it goes once you send or clear the line. Text left untouched for ten minutes stops holding the notice.

- **Merging a mission with many merged agents is much faster.** Agents merged earlier are now read once and in parallel, instead of one git check after another. The merge also reports only what changed.

- **Recursive deletes outside the launch folder ask you first.** Deleting a drive root or a home folder is refused, and so is a relative drive path such as `D:temp`. A recursive delete outside the agent's folder, or of its whole worktree or `.git`, asks you; deletes inside the system temp folder or the agent's own scratch folder pass without asking.

- **The delete guard also reads `find`, `xargs`, `cmd /c` and paths held in variables.** A recursive delete of `find … -delete` or `-exec rm`, of `… | xargs rm -rf`, of `cmd /c rd /s` or `del /s`, and of PowerShell's `Remove-Item -Recurse` (with its aliases, a `Get-ChildItem … | Remove-Item` pipeline, a parenthesised path, `[IO.Directory]::Delete` and `-EncodedCommand`) is judged like `rm -rf`: it goes on inside the agent's own folder, asks you outside it, and is refused for a drive's root or your home folder. The path is worked out when it can be (a variable the command set, `$HOME`, `%TEMP%`, `$env:TEMP`, `$PWD`, `mktemp -d`, `Join-Path`, a `cd`). When it cannot (an unset variable, a command's output, a folder lost by a `cd` into one), it asks you too, and the agent is told to write the path out in full; `rm -rf dist/$pkg` still goes on, since it cannot leave the folder it starts in. Where nobody can answer (a mission or a night run), these asks are refusals that say what to do instead. A command too long or tangled to be read in time, or one the guard fails on, asks as well, rather than going on unread. A script on disk (`bash run.sh`, `powershell -File`) and what a program deletes by itself (`git clean -fdx`, `rsync --delete`) are still not read. Codex's Work mode and Gemini are not covered, and the interface says so: the night dialog under *Edit files and run commands* for a Codex mission, and the ＋ menu under Gemini, state that recursive deletes outside the worktree are not blocked (Codex's own hook runs only once you have trusted it, and dummyPlane neither writes to your Codex config nor bypasses that; see `docs/fleet.md`).

- **Work-mode agents can run PowerShell like Bash.** Before, each PowerShell call in Work mode still asked for permission. Now it is allowed, and in a mission the rules that block Bash from `git push`, `gh pr`, `gh api`, `gh issue comment` and `gh release create` block PowerShell too.

- **Fleets and Managers no longer offer to hand off the session unprompted.** They suggest a handoff only when you ask or when the context nears its limit.

- **A mission's Manager and team come back after dummyPlane restarts.** The first start of a running mission's Fleet or Manager brings back the Manager and its team on their own conversations, and the Manager gets one line saying who is back and who is not, and why.

- **Fleet and Manager tools accept what agents naturally pass, and every refusal names the valid choices.** `reassign` accepts the holder's name, the card's id or the start of its title, and `write` accepts `message` for its text. A refusal lists the team's names or the titles to use, and a title over 60 characters is refused with its length and a suggested cut.

- **A merge names each agent it leaves out, and why.** Before, a merge could skip agents without saying so. Now each one is named with its reason: not reported, still at work, fixing its own conflict, or holding uncommitted changes. A branch that conflicted is not merged again on its own until its agent reports again or the Manager names it, so the retry no longer races the agent's own fix.

### Documentation

- **Your folder lists a mission's branches while it runs, by design.** git shares branches between a repository and its worktrees, so `git branch` shows `dummyplane/<mission>` and one branch per agent at work until you land and clean up; they cannot be hidden without breaking `git branch` inside the agents' worktrees. The Fleet tells you once before you launch, and `docs/fleet.md` says so; your own branch moves only when you click Land.

## [0.3.0] - 2026-11-18

### Added

- **output:** an output is something to look at, not a wall of text: Tabs for a report's categories, a Breakdown bar for parts of a whole, Badge cells in tables that sort on a header's click and fold past eight rows, Cards that fold, Stats inked in their tone and four to a row, callouts and badges on their tone's tint; show_output warns about long prose, lists of sentences and columns of open Cards, and the guide, the tool and the prompt ask for the verdict first and the detail behind a click
- **output:** an output is something to look at, not a wall of text: Tabs for a report's categories, a Breakdown bar for parts of a whole, Badge cells in tables that sort on a header's click and fold past eight rows, Cards that fold, Stats inked in their tone and four to a row, callouts and badges on their tone's tint; show_output warns about long prose, lists of sentences and columns of open Cards, and the guide, the tool and the prompt ask for the verdict first and the detail behind a click

### Fixed

- **output:** a Breakdown's light neutral part gets a 1px edge in the third text ink, a graphic's 3:1 on every ground, and a short one-word table cell (a ticket id) stays on one line instead of breaking at its hyphen beside a long column
- **pill:** a running agent that has not reported yet reads Starting, not Active, which read like Working beside it; the counts' and the Active filter's word stay
- **output:** a Breakdown's light neutral part gets a 1px edge in the third text ink, a graphic's 3:1 on every ground, and a short one-word table cell (a ticket id) stays on one line instead of breaking at its hyphen beside a long column
- **terminal:** a /resume or /clear in a running Claude is what its terminal resumes next: the terminal follows the conversation its status line names, while it runs in the terminal's folder and profile and no restart is under way, where it kept the id it was launched on, often an empty conversation
- **terminal:** typing in a stopped Claude or Codex terminal resumes its conversation, as the resume card's click does, where a keystroke stored a new conversation id and started an empty one; the card says Click or type to resume, and a new conversation stays the menu's New session

### Documentation

- **changelog:** typing in a stopped agent resumes its conversation, and a /resume or /clear inside Claude is what the terminal resumes next

## [0.2.0] - 2026-11-16

### Added
- **More ways to arrange:**
  - **Arrange layout:** a new submenu under *Auto-arrange* in Settings. Pick *Grid* (the tidy grid, still the default), *One row*, *One column*, or *2*, *3* or *4 columns*. Arrange, a group's Arrange and Auto-arrange all use it, and inside a group its terminals take the same shape. With Auto-arrange on, picking a layout re-arranges the canvas at once, and one undo takes it back.
  - **Arrange the whole canvas** and **Arrange the selection:** two new commands in the palette, next to *Arrange*. The first arranges everything, whatever is selected. The second arranges only what is selected, never the whole canvas, and is greyed out while nothing is selected.
  - **Arrange as a tree:** a new *Tree* layout under Settings → *Arrange layout*, *Tree* under *Arrange* in a group's menu, and *Arrange the group as a tree* and *Arrange the selection as a tree* in the palette. Each agent's sub-agents go in rows under it, and theirs under them, the links running down. What a link joins without a spawn (a Fleet and its agents or groups, an agent and its board) hangs under the link's other end. What nothing joins stands beside the rest, a tree of its own. A tree arranged this way stays a tree: the next sub-agent joins it under its parent instead of turning it back into a flowchart. One undo takes it back.
- **Agents open their own Kanban boards.** Ask an agent or a Fleet to track something ("open a board and track these issues") and it no longer needs a board you wired to it first: a new tool, `open_board`, opens one beside it with a name, the columns it wants (*To do*, *In progress* and *Done* by default) and its first cards, and wires it to it as *+ Link* would. The board shows up quietly, without moving your view or taking the keyboard, and the agent can add and move its cards at once with `add_board_card` and `move_board_card`. Agents are now told to keep work with several items on a board: they use a board already wired to them if there is one, open one if not, move each card to *In progress* when they start it and to *Done* when they finish, and mention the board in their answer. A board an agent opens shows its name in its header. A mission's Manager doesn't get the tool, since its board belongs to the mission, and a board a Fleet opens stays separate from its mission's.
- **Sub-agents open in a group:** an agent in no group that opens sub-agents with `spawn_agent` now gathers them in a group of their own, named after it (*Batman's sub-agents*), with the agent itself in it, so the family folds, arranges and closes together. Their own sub-agents join it too. An agent already in a group keeps its sub-agents in that group, as before. A Fleet, a mission's Manager and its team, and an agent with no room around it for a frame still open them beside it. The group arrives quietly, like its agents: the view and the keyboard stay where they are.
- **A model router for every agent.** *Model router* is now a setting in Settings, next to *Sub-agents at once*, and it starts on: every agent's `spawn_agent` sub-agents, the tasks handed off with `hand_off` and a mission's team agents take the model of their level (`low` Haiku 5.5, `medium` Sonnet 5.5, `high` Opus 5.5, `extreme` Fable 5.2), with no switch to turn on first. A terminal's or a Fleet's switch now shows the router as it stands there, followed from Settings or from the Fleet or agent above it. Turned on or off, it stays so for that node and everything it opens (its mission's team, for a Fleet) whatever Settings becomes, until *Follow Settings* (or *Follow the switch above*, for a sub-agent), next to the switch and in its node's ⋯ menu, sets it back to following. A linked agent's switch shows, as soon as a plan names it, what the go-ahead will apply to it, and a linked agent the router does not route, whatever turned it off, keeps its own model through its sub-task and after it: only a new agent starts on its CLI's default. With the setting off, the switches work as before: a switch turned on routes its node and its tree. *Models by level…* in Settings gives Codex a model for each level; a level left empty keeps Codex's own model, and nothing is filled in for you. The switch is now on Codex terminals and Codex Fleets too. A Codex sub-agent that names a model with no level keeps it; a Claude one is still asked for a level. A task `add_tasks` queues with no level, or one queued before the router was on, takes `medium`, and the Fleet is told so; a plan still needs a level per sub-task, and the go-ahead names those without one. `spawn_agent`'s and `hand_off`'s answers say which model the level picked, or why it picked none: the router is off at the agent, above it or in Settings, or the CLI has no model for that level.
- **A notification panel.** A bell on the right rail keeps three kinds of news, newest first, each with what it is, its text, how long ago it came and the project and workspace it was about (*Alpha › Main*; a workspace or project since closed reads *(closed)*, and a renamed one shows its new name):
  - **Finished:** an agent that finished, with the words of its alert, while *Alert when an agent finishes* is on. One you were looking at is kept already read.
  - **Questions:** an agent that asks you something, whatever the window or the *Windows notifications* setting. It reads itself once the agent no longer waits.
  - **Boards:** a Kanban board whose cards are all done: it has at least one card, and every one is in its *Done* column (the column titled *Done* or *Closed*, never the last one by default). It is told each time the board becomes done, a card moved out and back included, also as a popup with *Show* while the window is in focus. A board already done when it loads says nothing, nor does the board of a running mission, whose end already tells it.

  Other popups show as they always did and are not kept. A click on a row goes there, switches workspace (or opens the project), centres on the agent or board, and reads the entry. The bell's pip counts what you have not read; *All*, *This workspace*, *Questions*, *Finished* and *Boards* filter the list, each with its count; *Mark all read* and *Clear* tidy it. Arrow keys move through the list, Enter goes, Escape closes. The last 200 are kept and come back after a restart.
- **Switch branch from the git window.** The branch's name in the git window's header is now a menu of the project's local branches: pick one and the window switches to it, says *Switched to …* and reads the project again. The current branch is greyed, and the menu says so when it is the only one. It only ever switches to a branch that exists: it creates none, takes none from a remote and never forces. When your changes would be overwritten (or the branch is open in another worktree), git refuses, its words appear in the window, and nothing has moved. The chip at the bottom left follows within its usual few seconds.
- **The model router's switch on every terminal.** Every terminal now shows the switch, in its header, its ⋯ menu and its Edit tab. It acts on Claude and Codex, the CLIs that get dummyPlane's tools and so open sub-agents. On any other CLI or a plain shell it is greyed out and off, and its hint says why. So is a mission's Manager's: it opens no sub-agents, and its Fleet's switch routes the mission.
- **Sub-agents with the skills, MCP servers and plugins their task needs.** `spawn_agent` takes `skills`, `mcp_servers` and `plugins`, chosen among what the sub-agent's CLI (Claude Code or Codex) loads in its folder; the new `installed_extras` tool lists them. A kind left out keeps the CLI's defaults, and an empty list gives none of that kind. dummyPlane checks every name before the terminal opens and again at each launch, and a sub-agent whose pick cannot be applied does not start. The pick shows under *Next launch* in the sub-agent's Edit panel, and the features page says how a pick works and where it stops.
- **Manager sub-agents.** An agent can hand a large task to a manager: `spawn_agent` with `role: "manager"` opens an ordinary sub-agent that does not do the work itself. It opens a board of its own, one card per item, gives each card to a sub-agent of its own (as many at once as *Sub-agents at once* allows), moves the cards as they report, asks the agent that opened it when a decision is not its own, and reports when they are done. Its header and its row in the Agents panel say *Manager*. It takes one level and one seat like any sub-agent: it is refused where its own sub-agents would be deeper than the limit, and a manager cannot open another. Without `role`, `spawn_agent` works as before, and a Fleet's does not offer it.
- **Loops belong to a project and target agents only.** Each project lists and turns on its own loops (up to 30), aimed at its own agents, and a loop keeps running while you look at another project. The pill and *Stop all* still cover every project. A plain shell is never offered or typed into, and an older loop aimed at one says it has no agent and stays off. Loops saved before are placed once in their targets' project, or the one open, and none is dropped.
- **Closing a terminal stops everything it started, except apps with a visible window on Windows.** Its whole process tree ends with it, hidden consoles included: the commands of an agent's Bash tool, the dev servers it ran, its MCP servers. The same happens when its process ends by itself, when dummyPlane quits and before an update. On Windows, an app it opened that shows a window of its own, such as `code .` or a browser a login opened, stays open with its helpers. A program in a console window of its own, as a server an agent keeps running with `start` or `Start-Process`, is no such app and stops with the terminal. A crash of dummyPlane still ends the whole tree, windows included.

### Changed
- **A mission's merges squash each agent's work into one commit.** Instead of a "Merge branch … into …" commit per agent, the mission branch gets one commit per finished sub-task, named after it, with the agent's report (and what it left to check by hand) as its body: no branch names, and the agents' own commits stay out of its history. An agent merged again later brings only what it committed since. Conflicts are still undone and reported. These merges run none of the repository's hooks; your own merge of the mission branch runs them as usual. Each commit is signed as your own commits are; when the signing program is set in the repository only, it goes unsigned and the Manager's merge line says so. *Clean up the mission* knows a squashed branch is in, and a handed-over one through its successor's.
- **A mission's agents clean up after themselves.** Once an agent made for the mission is merged (its report done, nothing left uncommitted), it closes with its own sub-agents; once they have exited, its worktree and branch are removed, and then their terminals leave the canvas. Its report stays on its card and in the mission panel. The branch goes only while it holds nothing more than what was merged, and git is never forced: what it refuses stays, and the Manager is told why. Linked agents, blocked or failed ones, and one you are using wait for *Clean up the mission*. The Manager's `merge` says it closes each merged agent, and a `reassign` to one is refused: its next sub-task goes to a new agent. With *Stop finished agents* off, nothing closes before *Clean up the mission*, as before.
- **A cleanup keeps a worktree that holds ignored files nothing makes again.** Removing an agent's worktree took its ignored files with it, a `.env` or a notes file the agent kept there included. Now a cleanup (the agent's own after its merge, the mission's, and the undo of a failed launch) removes the build folders (`node_modules`, `target`, `dist` and the like, at any depth), system litter such as `.DS_Store`, and ignored files that are untouched copies of your own checkout's; a worktree with any other ignored file stays, with its branch, and the Manager or the panel names them, five at most (`auth-hulk (ignored files: .env, notes.md)`), until you move or delete them. The list is in docs/fleet.md.
- **Arrange asks which layout, from a list.** Every ring's *Arrange* wedge (the canvas's, a group's, the selection's, and the one in a terminal's or a Fleet's *More*) now opens a small list of the seven layouts (*Grid*, *One row*, *One column*, *2*, *3* and *4 columns*, *Tree*) where the wedge used to arrange at once, at the point you pressed. The saved layout is ticked and under the keyboard; Up and Down move, Enter or a click picks, Escape closes and moves nothing. A pick is one undo. Picked for the whole canvas, the layout is also kept as the *Arrange layout* setting, so Auto-arrange, the next Arrange and Settings agree; picked for a group or a selection, it arranges that once and leaves the setting alone. The palette gets two new commands, *Arrange as…* and *Arrange the group as…*, which open the same list in the middle of the canvas; *Arrange*, *Arrange the whole canvas*, *Arrange the selection*, *Arrange the group* and the two *as a tree* commands still arrange at once. A group's menu lists the seven layouts under *Arrange*, where it had the single *Arrange as a tree*.
- **"Other agent…" opens the agents alone.** From the ring and from the palette, *Other agent…* now opens only the menu's agents, under *Launch an agent*, with the launch folder on top and the place hint with *Options* below: no console, Shell, Fleet or board. Custom and Ollama are in the list, and Back from Custom, Ollama, an Install or the Options returns to it. From the ring the agent still starts where you clicked. The ＋ buttons always open the whole menu, and *Launch a custom agent…* and *Launch Ollama…* are unchanged.
- **The ＋ buttons say "Add to canvas" and group what they add.** The tool rail's ＋ and the agents panel's ＋ were labelled *Launch an agent*, though they also add a console, a Shell, a Fleet and a Kanban board. They now say *Add to canvas*, and their menu groups its rows under three small headings: *Agents* (with the default one ticked and *Install* beside a missing one), *Terminals* (*New console*, then *Shell*) and *Fleet and boards* (*Fleet*, then *Kanban*). The *Not an agent* heading is gone. The launch folder is still on top, the place hint and *Options* still at the bottom, and the keyboard works as before.
- **The model router's `extreme` level runs Claude Fable 5.2,** the Fable the Edit tab offers, instead of Fable 5.1. The router's levels and the Edit tab's models now come from one table. A terminal still on an older Claude model names it by family and version, for example "Fable 5.1".
- **A Fleet is written to from the command bar, and its node has no message bar any more.** The command bar's `@` list now offers each Fleet by its name, marked *Fleet*, and what you send reaches the Fleet's own session, as it would an agent's. A selected Fleet is a target too. `@all` still reaches the agents only, never the Fleets. The one-line message field at the foot of a Fleet node is gone: write to its agents, or to the Fleet itself, from the command bar.

### Fixed
- **A status pill no longer says *Active* beside *Working*.** The two words read as one. A running agent whose first report had not come yet showed *Active*, in a header, a minimized card, the Agents panel, Go to and a Fleet. It now says *Starting* until the agent reports *Ready*, *Working* or *Waiting*. The title bar's "N active" counter and the Agents panel's *Active* filter are unchanged: they count the live agents, working ones included.
- **Typing in a stopped agent resumes its conversation.** After the app restarted, a key typed into a Claude or Codex terminal still showing its old conversation started a new, empty one, and the old one was no longer what *Resume* took up. Typing now does what the card's click does: Claude and Codex pick their conversation back up, and other terminals restart as before. The card says *Click or type to resume*. A new conversation is still *New session* in the terminal's ⋯ menu.
- **A `/resume` or `/clear` inside Claude is what the terminal resumes next.** Switching conversations in a running Claude left the terminal on the one it was launched on, so its next restart opened that one, often empty, instead of the one on screen. The terminal now follows the conversation its Claude's status line names, while it runs in the terminal's own folder.
- **A cleanup keeps a worktree standing on commits no branch holds.** An agent that detached its HEAD (`git checkout --detach`) after its merge and committed there lost those commits when its worktree was removed: git does not look, and nothing else held them. The agent's own cleanup, the mission's and the check made before it now keep such a worktree, named *(commits on no branch)*.
- **A squash is refused while the mission's worktree has changes staged.** A file someone staged there was committed with an agent's sub-task, and a squash that failed took it out of the folder. The merge now says which files are staged (three at most) and writes nothing; changes that are not staged, and files git does not track, do not stop it.
- **A merged agent that is working again stays open.** Closing an agent after its merge stopped it even when it was at work again or waiting for an answer, which *Stop finished agents* already spared. It now stays open, its Manager is told, and its worktree goes with the mission's cleanup.
- **A file against a folder is a conflict on Windows, not a failure.** When an agent made a file where the mission has a folder, or the reverse, the merge failed with "invalid path" because of a colon git put in the name of what it left. It is now reported as a conflict, with its files, and undone like any other.
- **A squash that cannot be taken back says so.** When git could not undo a failed squash (its index locked by another git, say), the merge still said it was cancelled. It now says it could not, and names what the mission's worktree may hold, three files at most.
- **An agent started in a Shell terminal now makes it that agent's terminal.** Run `claude`, `codex`, `gemini`, `qwen`, `cursor-agent`, `opencode` or `aider` in a Shell terminal and, within a couple of seconds, the terminal becomes that agent's: its Edit tab shows the agent's model, effort, permissions, Remote Control and model router, and its header, status and activity treat it as the agent. Nothing restarts, and its folder, name, group, position and screen stay as they are. Its next launch or restart starts the agent with dummyPlane's own settings, hooks and tools, in the same folder, and resumes the conversation that was running when it can be known for sure (Claude Code's own record of its session, or the command line: `claude --resume <id>`, `codex resume <id>`); otherwise it starts a new one. If the shell was moved to another folder before Claude started, that folder becomes the terminal's own, as for a `claude` typed by hand in an agent terminal. A command that only prints something or runs once (`claude --version`, `claude mcp list`, `claude -p …`, `codex exec …`) leaves it a shell, and so does any other program. The agent is found by its program's name: a CLI started through `node`, `npx` or `python` is not recognised. When the agent exits back to its shell, the terminal says *Agent exited*, and *Shell* in the header's agent menu turns it back into a plain Shell.
- **Workflows no longer slip past *Sub-agents as terminals*.** With the setting on, Claude's Workflow tool, which runs a script that fans out many sub-agents, is now refused like its built-in Agent/Task tool, so its sub-agents no longer appear as read-only mirrors. An agent or a Fleet is told to open its parallel work with `spawn_agent` instead, one sub-agent per terminal, and a mission's Manager is pointed to its queue. Agents' instructions no longer suggest a Workflow. With the setting off, a Workflow runs as before. A terminal picks the change up the next time its Claude session starts.
- **A group's Arrange makes room:** with a layout that changes a group's shape (*One row* turns a column of terminals into one long row), the group's frame grew where it stood and covered the nodes, notes, outputs and groups beside it. Now what it grows over moves out of its way: what stood to its right goes right, what stood under it goes down, clear of it and with what is attached to it, and pushes on whatever it lands on in turn. What the frame doesn't reach stays put, it all takes one undo, and arranging again moves nothing.
- **Arranging a selection makes room too:** a selection laid out (in one row, say) no longer lands on what was left unselected. What it covers moves out of its way the same way. Arranging the whole canvas, and Auto-arrange, lay every block out, so nothing there ends up on top of anything else.
- **The model router now picks the model of sub-agents opened with `spawn_agent`.** Before, a Fleet with its router on still opened every `spawn_agent` sub-agent on the model it named, or on your own default model when it named none. With the router on, the model now comes from the sub-agent's new `level` (`low`, `medium`, `high` or `extreme`), and is `medium` when no level is given. A call that names a model with no level is refused and asks for a level, so an agent that always asks for Opus no longer gets it by habit; a model named beside a level is set aside. The tool's answer says which model the sub-agent got, and why. With the router off, nothing changes.
- **The model router reaches the whole spawn tree.** A router that is on routes the sub-agents of the sub-agents too, and a fleet's router routes the sub-agents its mission's agents open. Before, only the fleet's or the terminal's direct sub-agents were routed, and theirs ran on your default model. The switches are read at each spawn; a sub-agent's own switch stays off.
- **An agent that reported is no longer counted twice.** An agent resting on its report (done, blocked or failed) was counted under *Done* and under *Active* at once, in the agents panel, the title bar's "N active" and the home screen's count. It is now counted under *Done* only, until it is given new work.
- **Links pick their sides again as nodes move.** A node dragged past its neighbour kept its link leaving and entering by the sides it had at first, so the link ran behind the nodes. Once you let go, each link is drawn again between the left, right, top or bottom sides that now face each other (a sub-agent tree's link keeps running down while the child is below). This happens outside the undo history, and never while you are still dragging, resizing or drawing.
- **Sub-agents start without what their parent turned off.** The skills, plugins, MCP servers and subagents turned off in a terminal's or a Fleet's Edit tab now stay off for the Claude agents it opens: `spawn_agent` sub-agents, a mission's new team agents and the agents of a group staffed for it. Each starts with its own copy of the choice; a linked agent keeps its own, and a Codex agent gets none.
- **A manager is told its sub-agent's card is its to move.** When a sub-agent reports to an agent or a Fleet with a Kanban board wired to it, and no mission runs that board, the report it hears now ends by saying that the card is its to move: to *Done* when the sub-agent is done, to *Blocked* otherwise. A board run by a mission moves its cards by itself, as before.
- **A skill that forks into a sub-agent is refused while sub-agents open as terminals.** A skill such as `/code-review`, known from its file's `context: fork` or from having forked once, is refused like the Workflow tool, and the agent is sent to `spawn_agent`.
- **A setting that cannot be read is no longer lost.** A stored value that does not parse is kept under its key and `.unreadable` before anything replaces it, so the loops, presets and history, which read it as unset and wrote a list built from nothing, no longer destroy what you had. A bad row still never blocks startup. The loops, the team presets, a project's command history, recent folders and workspace order, and the model router levels also keep their old text aside when only part of it could be read (a damaged entry, or a version this one does not know). When a save replaces such a list, you are told once which one started again or lost entries, and where its old text is kept in the settings.
- **Kanban boards and GitHub:**
  - **A linked card lands at once.** A card linked to an issue moves on the board as soon as it is dropped, and two quick moves reach GitHub in their order, so the issue and its Project item end where the card did.
  - **A reorder stays local.** Moving a linked card within its column no longer reads the Project from GitHub, nor reports a failure when offline.
  - **An issue added to the Project since the last read follows too.** Its card's move now sets its Project Status, and the next sync no longer takes the card back.
  - **A pull request's card moves its Project Status only.** Moving it into or out of *Done* no longer runs `gh issue close` or `reopen` on the pull request's number.
  - **"To do" is "Todo".** A column and a Project Status whose titles differ only in spaces, case or punctuation are one column, so a new board's first sync adds no *Todo* column after *Done*, and a move to *To do* sets the *Todo* Status.
  - **A `gh` call that gets no answer is stopped** after 60 seconds with everything it started, and says so, instead of holding every later GitHub move of its board.
  - **A sync says when a list was cut:** when GitHub has more open or recently closed issues, or Project items, than a sync reads, a warning says so, with how many of the Project's items were read.
  - **Undo after a sync keeps one card per issue.** Undoing the delete of a linked card, or its column, after a sync brought its issue back puts your card back in place of the sync's copy. A card that already shared the issue, or one an earlier Undo put back, stays with its notes.
  - **"No project is open" is said.** *Sync*, *Create the issue on GitHub* and a linked card moved while no project is open now say so, instead of doing nothing or moving the card without its issue.
  - **The board menu's *Sync* is greyed out while a sync runs,** as the header's *Sync* button already was.
  - **An agent's `move_board_card` and the Manager's `move_card` answer once the card has moved,** its issue following in the board's queue, where a slow `gh` behind the board's earlier moves made them fail past the 30 s a tool has.
- **Missions:**
  - **An overnight mission reads its own repository's issues.** It names the project's `origin` to `gh`, so a fork no longer reads its upstream's issues, and `gh` never prompts or hangs there.
  - **The overnight run's checks no longer hang:** its check that `gh` is logged in has a time limit, the refreshed PATH and no prompt.
  - **A BACKLOG.md saved with a byte order mark,** as Windows editors save it, gives the mission its first task and section too.
  - **A handed-off task keeps who handed it after a restart,** so the Fleet's mission status still names that agent.
  - **A queue agent whose mission ended while it was being created** is no longer left launching, which kept it listed as starting its task until a restart.
  - **A mission stopped while reassign creates a new agent** stops that agent too: it is never left launching or counted at work, and the linked agent sent back to the project is neither paused nor written to.
  - **Text cut inside an emoji no longer breaks a mission:** a cleaned-up mission's summary, an error toast's detail and an agent's one-line task drop the half emoji, which made the Fleet's `clean_up_mission` answer fail.
  - **More text is no longer cut inside an emoji:** a notes read, a reassign's echo, the Fleet's plan request, a preset name, a review's quoted line and a sub-agent's stored task, whose half emoji made the answer, the typing or the save fail.
  - **A new agent a mission's end left behind** leaves the canvas as the mission's own agents do, and its worktree is removed by the mission's cleanup (or, when the mission was cleaned up meanwhile, once its terminal has exited, not while its processes still hold the folder), so no terminal outlives its worktree. What that removal keeps, or why it fails, goes to the log.
  - **A plan whose *Max agents* was lowered under a linked agent's sub-task is not launched,** and says why, instead of sending that sub-task to the queue and a new agent without a word.
  - **A go-ahead whose Manager cannot be made** no longer leaves the mission pointing at the board it made and dropped.
  - **An ended mission no longer stays in memory:** its line of merges and what the queue told its runner piled up, mission after mission, for the app's whole life.
  - **The Fleet's `tickets` tool answers within the 30 s a tool has,** saying GitHub did not answer in time, where a `gh` that got no answer held it to its own 60 s limit and the Fleet only heard that dummyPlane was not responding.
- **Terminals:**
  - **A terminal that exited off screen reads *Exited* with its code** when first shown, instead of *Stopped*, and *Resume all* no longer offers it as a conversation to restore.
  - **A Claude terminal moved away and back to the folder its process runs in keeps its conversation:** its next launch resumes it, and the toast says so.
  - **A terminal still running after the page reloaded,** restarted before its node shows again, has that process stopped and starts anew, instead of an error over an agent left running with no screen.
  - **A terminal laid out again while it is being started** gives its process the new size, instead of drawing the agent at the old width until the next resize.
  - **A terminal closed while it is being started,** or whose workspace or project is deleted then, has its process stopped as soon as it starts, instead of an agent left running unseen.
  - **A closed node no longer comes back as a ghost:** a change that reached it after its close no longer writes it back to the database.
  - **On macOS and Linux, a terminal's process group is hung up once,** at its exit or its kill, so a close in the seconds its exit is still being reported no longer signals the group of a process already gone. Its exit is now marked before its process tree ends, so the terminal library's own killer no longer hangs up a process already gone either.
  - **A sub-agent's launch lists what Codex has installed on a thread of its own,** instead of holding one of the app's async workers for the seconds, or the minute, the listing takes.
- **Sub-agents:**
  - **Codex's skills list is read from its own heading,** so a sentence naming "### Available skills" before the list, as Codex 0.167 prints it in some setups, no longer reads as an empty list that left every skill on.
  - **A Codex listing that never ends is stopped** after two minutes and refused, instead of holding the sub-agent's launch, and every `spawn_agent` queued behind it.
  - **A cold Codex no longer opens a sub-agent twice.** Its listings are kept for five minutes, and `spawn_agent` and `installed_extras` answer within twenty seconds that Codex is still listing, with nothing opened, where the caller heard "not responding" while the sub-agent opened anyway and a retry opened another.
  - **A `spawn_agent` call that waited behind other spawns past 25 seconds is refused** instead of opening, so no sub-agent opens after its caller heard "not responding" and asked again.
  - **The Codex listings of a sub-agent's pick and of a Fleet's servers have a time limit,** and stopping one past it ends the processes its shim started too.
  - **An MCP pick on Claude is no longer refused for a server whose name dummyPlane cannot pass on,** which Claude's own strict file leaves out, and the refusals left name the CLI they are about.
  - **A `spawn_agent` task cut at its length limit no longer keeps half an emoji,** which Rust refused when `read_node` read the sub-agent before a restart.
  - **A sub-agent whose spawner's pick could not be set reads *Pick not set*** and offers to start again, where it read *Tools unavailable* and its card offered nothing.
- **The review panel:**
  - **A cut list of changes keeps the agent's changes to tracked files** before the untracked ones, which an install folder without a `.gitignore` filled first.
  - **A file name with brackets,** such as a Next.js `[id]` route, gets its own diff only, not those of the files its pattern also matches.
  - **A file named `HEAD`** in the working tree no longer makes git refuse the whole *Changes* tab.
  - **The *Files* tab no longer lists a tracked file the agent deleted,** an untracked repository inside the project or a submodule's folder, each of which a click sent to an error.
  - **A file taken out of the index with `git rm --cached`** but kept on disk is listed once, as deleted.
  - **The review panel keeps the base with the folder it found it in,** so a terminal moved to another repository waits for that repository's base instead of showing *base not found*.
  - **A file read in the *Files* tab** shows its lines without the carriage return of Windows line ends, and one cut at its size limit no longer ends with a replacement character.
- **Projects, workspaces and the canvas:**
  - **Of two projects opened in quick succession, the one asked last is shown,** with its own workspaces.
  - **A tab selected while the active tab is being deleted stays selected.**
  - **A workspace deleted while its scene was being read stays gone,** instead of its nodes coming back into memory.
  - **A canvas save that fails says so:** "Could not save the canvas", and "Could not save the images of the canvas" once for a failing image, where only the log knew.
  - **Shift+Escape closes an open ring.**
  - **A folded group answers a right press only on its label,** which opens its ring; its body, which shows nothing, lets the press through to the canvas. Its ring never offers *Close* or *Paste* on an agent the fold hides.
  - **Ctrl+Tab and Ctrl+Shift+Tab go round the terminals on screen,** skipping those a folded group keeps off it, instead of unfolding every folded group they pass. *Go to*, Ctrl+P and the Agents panel still unfold a group to reach its agent.
  - **Deleting drawings from the selection panel unbinds what is left,** as Excalidraw's own delete does: an arrow bound to a deleted shape is freed, and no shape keeps a deleted arrow or text.
  - **Leaving a canvas resets its selection, tool and mode,** so the next canvas does not open on them, while its scroll and zoom stay.
  - **A group's speciality cut at its limit no longer keeps half an emoji,** which made saving a team preset of that group fail.
  - **Relocating a project moves its terminals out of a drive root too,** and keeps the rest of each path whole when a folder's name gets longer in lower case.
- **Accounts:**
  - **The saved profiles can no longer be lost.** They are read from their stored row, and one that is there but cannot be read refuses every add, remove and use with a message, where it read as an empty list that the next write saved over the profiles.
  - **A profile folder pasted with the quotes of Explorer's *Copy as path*** is taken without them, instead of refused as an invalid folder.
  - **One folder written two ways,** with a dot segment or a doubled separator, is found to be the same folder, so it can no longer be added twice.
- **Commands, notifications and the shell:**
  - **A click on a notification whose project will not open** takes back the arrival it asked for, so the node is not reached by surprise later.
  - **A file the palette cannot open in the Code Studio says "Could not open the file",** and *Close the project* says "Could not close the project" when its setting cannot be written.
  - **The palette's Delete line shows the key as "Delete",** where it read "Suppr", the French name of that key.
  - **A keydown with no key,** as Chromium's autofill sends one, no longer throws in the app's keyboard listener, nor in the Ctrl+S listener of the code and notes workspaces.
  - **A popup cut inside an emoji no longer stops the notification history** from being saved for the rest of the run.
- **Loops:**
  - **Editing a loop opens its form clean,** without the error an unsaved form left on a valid loop.
  - **A loop on idle relaunches an agent that went idle again during its 30 s pause,** and every target that went idle together, one each pause.
  - **A watched text that appears while its agent is busy** fires once the agent is free again, if it is still on screen, once per appearance.
  - **A loop whose every target was closed stops and says no agent is left,** where the record kept of a closed terminal, for an undo, still counted as a target and kept the loop running with nothing to send.
  - **A stopped or exited agent is no target of a loop until it runs again,** a finished one dummyPlane stopped included, and a loop with none left stops and says no agent is left, where its last screen's prompt kept it firing every 30 s with nothing sent.
- **Notes, the Code Studio and the rest:**
  - **A Markdown heading keeps a hash that ends its title,** as in C# or F#, in the note reader and the studio preview.
  - **The Markdown preview drops a byte order mark,** so a file saved by Notepad or PowerShell starts with its heading, and reads a code fence's language from the first word of its info string, so a fence with a title no longer opens a block over the text after it.
  - **The new-note field refuses the Windows device names the disk refuses,** instead of accepting them and failing when the note is made.
  - **A token count from 999.95 k is written as 1.0 M,** instead of 1000.0 k.
  - **A preset name cut at its 60-character limit inside an emoji** drops the half emoji and saves.
  - **The copied diagnostic hides the whole Windows user folder** when the user name holds a space.
  - **A highlighted token inside another, in an output's Code block, keeps both styles,** so emphasis in a Markdown quote keeps the quote's colour, and in a heading its weight.
  - **Output tokens are no longer undercounted:** a message Claude Code logs in several lines as it streams is counted once, at its largest count, where about one message in a hundred came out too low.
  - **A wikilink inside a code fence** is left out of the backlinks and the graph by the same rules as the note reader.
  - **The project tree says when it was cut,** at its limit of entries, or where its walk left a folder unentered at the depth limit, so a file past the cut is no longer taken for a missing one.
  - **Saving a file in the Code Studio keeps the line endings of the lines you did not edit,** so a file that mixes CRLF and LF, or holds a lone CR, is no longer rewritten with one ending throughout.
  - **Undoing a preset's delete puts it back at its place in the list,** and never over a preset saved meanwhile under its name: both are kept, the one taken back renamed.
  - **An output's Code block copied as text, or read by an agent,** is fenced with more backticks than its code holds, so code that shows a fenced block of its own no longer closes it early. A Progress copied that way says the share its bar shows.
  - **The log file hides a bearer token and dummyPlane's own token header whatever their case,** where only an exact `Bearer` was caught and the token header not at all, and a console line sent to it fills each of its format directives with its value.

### Security
- **A repository's `core.fsmonitor` program is never run.** git runs it whenever it reads the index, and a repository's own `.git/config` may name one: a project unpacked from an archive with its `.git`, or a repository an agent wrote to. dummyPlane's own git calls (the branch chip's status every 5 s, the review panel, the Code Studio and a mission's merge) now turn it off.
- **The review panel never runs a repository's textconv program.** A `.gitattributes` could give every file a `diff.<driver>.textconv` command from the repository's config, which ran on each diff the panel showed. The panel's diffs now skip it and show the file's own text.
- **dummyPlane's own git runs no filter or merge driver a repository's own config defines.** A folder unpacked from an archive, or written by an agent, could have a program of its run by the branch chip's status, the review panel, the Code Studio, the git window or a mission's merge. Your own global and system drivers, such as Git LFS, keep working. A submodule is read from its commit alone, so its own config is never read either, and its uncommitted changes no longer show.
- **A repository whose own config defines such a filter is left to your terminal.** In a repository that uses one (git-crypt, say), the git window does not commit, discard or switch, and a mission does not start or merge: without the filter, git would store the secrets in plain text and check out what it would have changed. You are told to do it from a terminal; reading goes on.
- **Git you click runs as your terminal's; the git dummyPlane runs unasked runs nothing a repository names.** The git window's *Commit*, *Push*, *Switch* and *Discard* run the repository's hooks, Husky's included (a hook that refuses shows what it said as the error), and sign and connect as your terminal would. The git dummyPlane runs by itself (the branch chip, the review panel, the Code Studio, a mission's merges and cleanup) runs no hook at all, and no signing program, SSH command or credential helper the repository's own config names: it uses your own global ones, or none, and asks for nothing. A mission's commit then goes unsigned when its signing program is set in the repository only. `SECURITY.md` says so, and not to click those buttons in a repository you do not trust.
- **dummyPlane runs none of its own git with a git older than 2.31,** which would ignore these switches and run the repository's programs anyway: it says to update git.
- **An overnight run reads `BACKLOG.md` only when it is the project's own file.** A link the repository made to a file outside it, such as a credentials file, is refused, where its text would have gone to the Fleet's model as tickets.
- **Every line of the log file holds its own message alone.** A node id from the interface, or a program's output, is written with its line breaks and escape sequences as escapes, so neither can forge a line of the log nor reach the terminal it is read in.
- **A sub-agent gets at most what its spawner has.** Its pick of skills, MCP servers and plugins is checked in Rust against the spawner's own pick and the switches it turned off, before the terminal opens and again at each launch, where it does not start. A restricted agent can no longer widen its sub-agents by naming items or by leaving a kind out: of each kind, it hands down only its pick or what its CLI gives by default.
- **A pick never turns on a project's MCP server you have not approved,** which a spawner could otherwise have enabled for a repository's own server. It may still switch on a skill, a plugin or an MCP server your settings leave off.
- **`installed_extras` lists names without control characters,** one line each, so a newline in a server's key or a skill's name can no longer begin a line of the spawner's context, and such a name can no longer be picked.

## [0.1.0] - 2026-11-12

### Added
- **The Fleet cleans up for you:** a finished mission no longer waits for your click on *Clean up the mission*. `propose_plan` cleans it up first, with the panel's own cleanup, and the new `clean_up_mission` tool does it on its own, with a quiet *Mission … cleaned up* toast. It refuses while a mission runs, after an overnight run, and while anything is unsaved (a branch not merged, uncommitted work in a worktree, a card not done, a task still waiting): the Fleet then says what, and you decide from the panel.
- **Ungroup everywhere:**
  - **The selection's ring:** its Group button turns into *Ungroup* when the selection is one group, or drawings grouped in Excalidraw.
  - **Ctrl+Shift+G:** it ungroups the selection on the canvas, never inside a terminal.
  - **One node out of a group:** *Remove from group* takes a single terminal or Fleet out of its group, from its ⋯ menu, its ring or the palette. It stays where it is, with its note and output, and a group left empty goes away.
  - **Folded groups:** ungrouping one no longer leaves its terminals locked.
- **More arcs in the right-click rings:** every ring ends with *More*, which opens a second arc fanning out beside it along the ring's curve. It opens when you rest on *More* or click it, and the arrow keys and Escape move through it. What didn't fit in a ring lives there, so nothing was dropped:
  - **The terminal's arc:** Duplicate, Stop, Remove from group, Arrange.
  - **The group's arc:** Ungroup, Fold, Zoom.
  - **The canvas's arc:** Overview, Export, Import, PNG.
  - **The selection's arc:** Lock, then Excalidraw's own menu, last.
- **Arrange in every ring:** the group's ring arranges inside the group, the selection's ring arranges the selection, and a terminal's or Fleet's *More* arranges its group, along with the canvas ring as before.
- **The Fleet babysits; a board and a Manager run the mission:**
  - **At the go-ahead:** dummyPlane opens a Kanban board beside the Fleet, or reuses the one the plan came from, and a **Manager** under the board, all wired. The plan's tasks become cards.
  - **The Manager:** a new read-only agent on the Fleet's CLI. It starts the team, reads their reports, merges, reassigns and moves the cards (*In progress*, *Done*, *Blocked*) by itself.
  - **The team:** they open under the Manager as a tree that grows down, in rows of up to four, wired from parent to child without crossing a terminal. Arrange moves the Fleet, board, Manager and tree as one block.
  - **The Fleet:** you keep talking to it. It adds cards (the Manager starts them as seats free up), reprioritises them and can stop the mission. It is no longer disturbed by the team: it hears only that the board is finished, or that the Manager needs you. The mission's end alerts once.
  - **Older missions:** a mission saved before runs the old way. Overnight runs, Codex Fleets and Remote Control work with the Manager.
- **Agents hand tasks to their Fleet:** an agent you linked to a Fleet has a `hand_off` tool, listed when its session starts. While the mission runs, the task joins the queue as a card in the board's to-do column, noted *Handed off by* that agent, and a new agent takes it as a seat frees up; with no mission running, the task is typed to the Fleet, which plans it. The Fleet is told once, and a mission's own team never reaches it. `linked_agents` now lists the Fleet, and `message_agent` reaches it, which also serves an agent linked after its session started.
- **Wires form when agents talk:** the first time one agent messages another (a message, a report, the Manager's instructions, a question passed up, a card handed on), a dashed talk wire joins them and pulses with every message. Inside a mission, the Manager and its agents reach each other without *+ Link*. A talk wire never makes an agent part of the Fleet's team.
- **Link an agent to a Kanban board:** *+ Link* under a terminal, a Fleet's *+ Link*, or *Link an agent…* in the board's ⋯ menu wires an agent or a Fleet to a board, the way agents are linked to each other. Deleting the wire or the board unlinks them.
  - **The agent's side:** three tools, `linked_boards`, `add_board_card` and `move_board_card`, read the wired boards and add or move their cards, on the very board you see. A card linked to a GitHub issue moves its issue too, and a card's text is always data, never instructions.
  - **A mission's board stays the Manager's:** a Fleet or an agent wired to it can read it, never change it while the mission runs. The Manager's tools, the Fleet's `board` and the mission's own wires are as they were. A plain shell and a Manager have no board to link.
- **An output node:** an agent shows a result with the `show_output` tool instead of a wall of text: a report, a summary, a comparison, a table, figures or a chart. It appears beside the agent's terminal, wired to it, under the same header as terminals.
  - **How it's drawn:** [OpenUI](https://www.openui.com/) Lang, with dummyPlane's own components (cards, tables, stats, callouts, code, bar and line charts, links, buttons…) in the palette's colours.
  - **Buttons:** a button types its message into the agent that made the output, only when you click it.
  - **The agent's side:** calling the tool again updates the same node, and `output_guide` gives the agent the components and an example.
  - **Your side:** *Copy as text* copies the output, and ⋯ shows or copies its source.
  - **Database upgrade:** it needs migration 7 on first start; dummyPlane keeps a copy of the database first (`dummyplane.v6-backup.db`).
  - **Privacy:** OpenUI's install-time analytics are switched off and its development widget is replaced. Nothing it ships calls out from the app.
- **Agents read dummyPlane links:** a `dummyplane://…` link you paste into an agent's terminal (a terminal, a Fleet, a sub-agent, an output, a file or a Kanban board) is read with the new `read_node` tool, without linking the two on the canvas. A sub-agent's link gives its type, its prompt and its answer.
- **Generated text through OpenUI:** these render OpenUI Lang, and Markdown otherwise:
  - an agent's last report in the *Edit* tab;
  - the Fleet's mission summary;
  - the morning report's summaries;
  - a sub-agent's answer.

  Names, step titles, status words and one-line summaries stay plain text. A report written in OpenUI Lang with errors is refused, and the agent is told which lines to fix.
- **A Fleet's sub-agents open as terminals:** with *Sub-agents open as terminals* on, a Fleet delegates one-off work (a lookup, a check) with `spawn_agent`, like any agent, instead of Claude's built-in sub-agents.
  - **Where it opens:** a regular agent in its own terminal beside the Fleet, wired to it, in the workspace's folder and on the Fleet's CLI.
  - **What it may do:** it edits files and runs commands with your usual prompts. During an overnight run, it has the night's permission until the night ends.
  - **When it's done:** its report is typed into the Fleet's terminal.
  - **Not on the team:** a mission's work still goes to its team, and a sub-agent is not a team member.
- **Arrange tidies everything in a group,** not only its terminals:
  - **What moves:** every node at its real size (Kanban boards, files, outputs, sub-agent cards, minimised tabs) and the drawings in the frame.
  - **What stays together:** a set of Excalidraw-grouped shapes, a shape with its label, a diagram whose shapes are joined by arrows, and a hand-drawn frame with what it holds.
  - **Arrows:** they follow the shapes they're bound to.
  - **Sub-agent trees:** a group holding one is arranged too, its flowchart kept.
  - **Attached items:** an output and a quick note move with the agent they belong to.
- **Quick notes:** *Note* on a terminal's or a Fleet's right-click ring, in its ⋯ menu or in the palette (*Quick note on this terminal*) opens a note right beside it, ready to type in, and saved with the canvas.
  - **Placement:** a note never covers another node, and a terminal's notes stack beside it.
  - **Moving:** a note follows its terminal when it's dragged, minimised, expanded or arranged; one you move by hand keeps its new place beside it.
  - **Deleting:** a note with text that's deleted can be brought back from the *Undo* toast.
  - **Closing:** when its terminal closes, a note with text stays on the canvas, unattached.
  - **The ring:** on a terminal's ring, *Note* takes *Duplicate*'s place; *Duplicate* is still in ⋯, the palette and Ctrl+D.
- **A `claude` typed by hand in an agent's terminal stays in dummyPlane:** after Claude exits, the shell is still there; `claude`, `claude -c` or `claude --resume` typed in it now starts with that terminal's dummyPlane settings in PowerShell, cmd and Git Bash.
  - **What it keeps:** dummyPlane's hooks (status, questions, sub-agent nodes), its tools and role, the model and effort, and a Fleet's limits.
  - **Before:** it started a plain Claude, which dummyPlane could not see, and a Fleet resumed that way could edit files.
  - **Where it shows:** nowhere on screen and in no shell history.
  - **Not for Codex:** a `codex` typed by hand still starts without dummyPlane's profile.
- **An alert when an agent finishes,** as there is one when it asks.
  - **What counts as finished:** it reports *Done*, *Blocked* or *Failed*; a Fleet's mission ends; or an agent's turn ends after at least 20 s of work.
  - **How you're told:** when dummyPlane isn't in front, a Windows notification gives the agent's name, its state and the first line of its summary, and clicking it brings you to that agent. When dummyPlane is in front but you aren't looking at that agent, a toast with *Show* appears instead.
  - **Who alerts:** agents you started and Fleets. A sub-agent, a running mission's team agent and a plain shell don't.
  - **When it waits:** an agent whose sub-agents still work alerts once, when it's really done.
  - **Turning it off:** *Alert when an agent finishes*, in the settings menu, is on by default.
- **Pasted images are attachments:** an image pasted into the command bar or a Fleet's message line shows as a thumbnail chip, never as a file path. It can be removed with its × or Backspace. On send, Claude Code and Codex get each image as an attached image (`[Image #N]`) before the text; dummyPlane waits for the image to show before typing the rest, since Claude drops an Enter that arrives while it reads one.
- **An agent for the Fleet:** the settings menu's *Fleet agent…* lists the CLIs, installed or not, and which can carry a Fleet; the Fleet, its team, its queue's agents and their sub-agents all run on the one chosen, and dummyPlane asks before the first Fleet when more than one installed CLI could (with a single one, it is taken). Claude Code and Codex can carry a Fleet; the others are listed with why not yet.
- **A Fleet on Codex:** a Codex Fleet runs in Codex's read-only sandbox and never waits for a yes, with dummyPlane's tools and none of your own MCP servers, plugins or browser tools, even those a project's `.codex/config.toml` adds; it does not start if Codex still lists one, or points dummyPlane's server elsewhere. Its team and their sub-agents run Codex too, with dummyPlane's tools and their mission's permission: *Edit files* is Codex's `workspace-write` sandbox (to commit, an agent asks you, or fails), *Edit files and run commands* runs without a sandbox, since Codex's keeps `.git` read-only. dummyPlane knows when Codex's prompt is ready, answers its trust question in the worktrees it makes, and *Resume* takes the conversation Codex saved back up. Every Codex terminal now gets dummyPlane's tools and role through a profile file in Codex's folder, removed when it closes; it starts without Codex's update check, which would stop it before its task. The model router stays Claude's, and Remote Control is not offered to a Codex Fleet.
- **Linear as an overnight ticket source:** choose *Linear*, a team and a label in *Overnight run*; the Fleet reads the issues itself through Linear's own read-only server, with no key stored in dummyPlane. *Connect…* gives the Fleet that server; you sign in once, in its terminal with `/mcp` for Claude, in the browser Codex opens for Codex.
- **A folder per workspace:** each canvas workspace can work in its own folder (the workspace tab's menu: *Folder…*, *Use the project folder*, or the launch folder at the top of the agent menu). Terminals, Fleet sessions, installs, sign-in, the git chip and the missions' repository (its worktrees too) all follow it; a workspace without a folder keeps following its project. Terminals already open keep their own folder, *Change folder* on the project moves a workspace's own folder along when it lay inside the old one, and a mission agent's folder is shown read-only in its options, with the reason. Code Studio and notes stay per project.
- **An *Edit* tab for the Fleet,** like the terminals' one, and a terminal's folder and shell can be edited from its panel.
- **An effort slider in the *Edit* tab:** a Claude terminal or a Fleet gets Claude Code's effort level (`--effort`) from a slider with six stops, *Auto*, *Low*, *Medium*, *High*, *Extra high* and *Max*; *Auto* passes no level, and Claude takes the one in your settings or the model's own. Under it, the level the running session reports. Changing it on a running terminal offers *Restart now*, like its other launch settings.
- **Taken to the agent that asks:** when an agent starts waiting for you, dummyPlane brings you to its terminal and gives it the keyboard, one agent at a time, oldest first. It never moves while you write (it waits for a 3 s pause after your last key, and up to 10 s while the field you are in holds a draft you have not sent; a field that merely has the focus does not hold it), while you answer another waiting agent (one that starts asking while you are in its terminal is gone to as well), while a dialog, menu or the palette is open, in reading mode, or while the window is not in focus (it goes when you come back, if the agent still waits). A setting in the settings menu, *Go to agents that ask*, turns it off.
- **Done, Blocked and Failed:** once an agent reports and rests, its status reads *Done*, *Blocked* or *Failed* instead of *Ready* (header, minimized card, agents panel, *Go to* and the `@` list) until it works again. Its steps settle with the report, and its budget bar fills in the report's tone. The agents panel filters are now *All*, *Waiting*, *Working* and *Done*; a saved filter that no longer exists moves to the one that took its place.
- **A model router on every Claude terminal:** a sticky switch, on until you turn it off and saved with the canvas, in the terminal's header (the route icon, from 28rem of node on) and in its *Edit* tab (*Model router*, with its hint).
  - **What it does:** a linked terminal with it on starts a sub-task a Fleet gives it on the model that sub-task's level names (low Haiku 5.5, medium Sonnet 5.5, high Opus 5.5, extreme Fable 5.1), even with the Fleet's own router off. With it off, nothing changes: the Fleet's router, if on, still routes the terminal, and a mission still puts it back on Claude's own model when it ends, as before.
  - **What it doesn't do:** a task you type by hand has no level, so the switch does nothing there. A sub-task without a level leaves a terminal whose switch is on on the model it has. Switching it never offers *Restart now*: no launch setting changes until a mission gives the terminal a sub-task.
  - **Narrow nodes:** the header's switch needs 28rem of node, like the model chip; *Model router* is also in the terminal's ⋯ menu and in its *Edit* tab at any width.
  - **The Fleet knows:** its `mission` answer marks the linked agents whose router is on (`router`), so it gives their sub-tasks a level.
- **No two agents on one task:** an agent's `spawn_agent`, the Fleet's `add_tasks` and `propose_plan`, a linked agent's `hand_off`, and the queue starting a waiting task no longer open an agent on a task another is already working on (the same Kanban card, the same title, or nearly the same brief); they say who is on it, and a queued duplicate stays in the queue, its card untouched, until that agent is done. Terminals you open and messages you type are never held back.
- **Minimised terminals:** a terminal folds into a card, from its ⋯ menu or the palette (*Minimize terminal*, *Expand terminal*), or on its own when it reports *Done*.
- **Elbow wires:** wires are elbow arrows in the palette's accent colour. A message travels along its wire. Lines and arrows you draw start clean and elbowed.
- **Drawn elements:** a minimal properties panel for a selected drawing; strokes get sloppiness and arrow type.
- **Sub-agent nodes:** a Claude sub-agent shows as a read-only node beside its terminal, streaming its transcript to the canvas, and goes when the session ends.
- **Spawn trees as flowcharts:** a sub-agent tree is laid out left to right with its wires, while a Manager's team goes down instead. It is laid out again when a sub-agent opens or closes, and after a drag.
- **Pantheons of names:** a group's agents take their names from a franchise pantheon (DC, Marvel, Throne of Glass, Star Wars or Lord of the Rings), chosen when you compose the group or later from its menu.

### Changed
- **OpenVibe is now dummyPlane:** the app is renamed. Its product name, window title and identifier (`dev.dummyplane.app`) follow, along with the MCP server name, environment variables, branch prefix, the data folder `.dummyplane/` and the database file `dummyplane.db`. It is a fresh start: data from OpenVibe is not migrated. The logo is now a pixel mark. The project's home is [github.com/MullaAhmed/dummyPlane](https://github.com/MullaAhmed/dummyPlane), where the update check, the bug report and the troubleshooting guide now point.
- **Palettes:** the Argile and Ivoire themes, which followed Windows, are replaced by three palettes chosen under *Theme* in the settings menu: *Dark and Expressive* (the default), *Calm and Playful* and *Electric and Energetic*.
- **English only:** the interface and the Rust backend are English-only, and the unused language settings labels are gone.
- **No *Launch 4 agents*:** the option is removed from the Fleet everywhere, and the tour no longer has its step.
- **Closing an agent with its sub-agents:** closing an agent can close its sub-agents with it, and the settings menu switches and caps sub-agent terminals.
- **"Agent exited":** when Claude quits and its terminal is back at the shell, the node says so, in its header, the agents panel and its card, with *Resume* and *Restart*, instead of still reading *Ready*.
- **Arrange and Auto-arrange** are named for what they now do, without "terminals".
- **Message agents from the command bar:** an agent's terminal no longer has a message field of its own; its foot keeps its status line and *Link*. Selecting terminals or groups on the canvas puts them in the command bar as `@` chips, as if typed, in the canvas's order (a group once, not its members again); with nothing selected, the terminal you last entered gets its chip as before. A new selection replaces the chips the last send left, though not those of a draft you are writing; a chip you remove is not sent to, and removing your own last chip shows who Enter would reach again.
- **A Fleet's message line in one click:** the line under a Fleet is now the message field itself, instead of a fold to open first. It is as tall as the old line, grows with what you write, never takes the keyboard by itself, and Escape gives the keyboard back to the Fleet.
- **Claude's own colours follow the palette:** Claude terminals start with dummyPlane's theme for Claude Code (its ANSI-only dark theme, written to Claude's `themes` folder as `dummyplane.json`), so its prompt, accents, panels and diffs draw in the palette's terminal colours and switch with it. Message panels and diff lines keep their text at 4.5:1 or more in every palette. Sessions outside dummyPlane keep your own theme. Inside a dummyPlane terminal, `/theme` gives way to dummyPlane's; a `theme` set in your Claude settings (user or project) wins, from the next start.
- **The *Edit* tab names the model Claude picks:** the choice without a model of its own reads as that model instead of "Claude's default": the one the running session reports (*Opus 5.5 · your settings*), else the `model` in your Claude settings, else *Your plan's default model*.
- **No *Title* or *Session name* row in the *Edit* tab:** a terminal is named in its header. Claude still gets the terminal's name when a new conversation starts.
- **A clearer Overnight run:** the dialog is laid out in sections (time and team, tickets, what agents may do, how it starts) and ends with a checklist of what is ready, when the night ends and how long is kept to wrap up. Once prepared, the night's choices stay in the Fleet's panel, with *Edit…* and *Cancel the night* until the team is formed, and the time left once it works.
- **The night's permissions say what they really do,** as Claude Code applies them: *Edit files* also runs simple file commands (`mkdir`, `mv`, `cp`), and with *Edit files and run commands* what would still ask is refused rather than waiting.
- **No more global budget on a mission:** its settings keep *Max active agents* and the model router. Each sub-task still has its own time budget, and an overnight run is still bounded by your time away. A mission saved with a global budget simply goes on without it.
- **Notes open in a tab,** next to the workspace tabs, the way Code Studio does, instead of a window over the project: the rail's *Notes*, the palette or the tab itself. A note being written stays as it is when you switch tabs or close the Notes tab, and closing dummyPlane asks about it whichever tab is on screen. Closing the Notes or Code tab no longer asks to erase anything: their files are on disk. A group's notes are still chosen in their own dialog.
- **The manager is the Fleet** everywhere you read it: menus, panels, nodes, the palette, the prompts agents are given, the README and the docs. Nothing is lost on the way: saved projects and canvases keep the `orchestrator` kind they were stored with, and recently used commands under their old names are carried over.
- **The database is upgraded once more on first start:** migration 5 gives each workspace an optional folder, and migration 6 lets a project have its Notes tab. dummyPlane keeps a copy of the database first (`dummyplane.v4-backup.db`, or `v5` if you ran a development build).
- **One header for terminals and the Fleet:** the same name field, status, buttons and overflow menu (⋯) on both, and the same rules when a node is narrow.
- **Interface consistency:** panels, dialogs, menus and hints follow the design system: the same controls, dialog footers, one hint at a time and one set of motions, with a press that eases on scale.
- **Click or double-click selects:** a click or a double-click on a terminal or the Fleet selects it with any tool.
- **Agents stacked under a Fleet or in a group are spaced further apart,** to leave room for their step frieze.

### Fixed
- **The Fleet's model router is back in reach:** when the mission's settings were folded into a *Settings* line, the router's checkbox, a plain row until then, went behind a fold shut by default. Now:
  - **In its panel:** *Model router* is a row of its own, in view before the go-ahead, with its label and its hint, on a night too.
  - **In its header:** a sticky switch with the clock, from 28rem of node on, and an entry in its ⋯ menu at any width.
  - **In its *Edit* tab:** the same switch, in any state of the mission (the panel's row goes at the go-ahead), so the tasks it queues are routed too.
  - **Not offered:** a Fleet on Codex, whose levels would name models Codex does not have.
- **One click selects a terminal or the Fleet with any tool:** with the Hand, a shape, an arrow, the pen, the text or the Eraser, a click on one selects it and brings back the selection tool, without a double-click. A drag still draws or pans, the Eraser still never erases a terminal, the Laser still only points, and a click that adds a point to an arrow under way stays that arrow's.
- **Alerts and notifications on brand:**
  - **Toast types:** each has its own icon shape in its status colour, so an error reads as one.
  - **Toast text and buttons:** the text and description use the app's type and inks, the buttons are the app's buttons with their focus ring and press, and the font and motion are the app's. All are checked in every palette.
  - **Error toasts:** they say what failed in plain words, and what to do next where dummyPlane knows. The error's own text sits in small type underneath, never as the title ("Setting not saved: AppError: database is locked" is now *Could not save the setting*).
  - **The waiting notice:** it uses the ringed waiting dot.
  - **Start-up and workspace errors:** they read like the app's crash screen.
  - **Windows notifications:** they share one shape, the agent and its state as the title ("Batman · Waiting", "Batman · Done") and one line under it. In a development build, Windows shows them under PowerShell's name and icon; the installed app shows dummyPlane's.
- **A link clicked in a terminal opens once, with no prompt:**
  - **Before:** a link Claude Code marks (an OSC 8 hyperlink) brought up the browser's own warning, "Do you want to navigate to …? This link could potentially be dangerous", while the same link had already opened, so the warning came too late to stop it.
  - **Now:** both kinds of terminal link open in your browser through dummyPlane, once per click. Only web addresses open.
- **Agent counts agree everywhere:**
  - **What used to disagree:** the title bar could read "16 active" beside "1 working". "Active" counted every running process in every tab, plain shells and exited agents included, while "working" and "waiting" counted the tab on screen without its Fleets.
  - **What they count now:** the title bar's three counters, the side rail's waiting pip, the agents panel's filters and section headers, the group labels on the canvas, the workspace tab badges and *Go to*'s "N active" all count the same agents, Fleets included and plain shells never, from the state their status pill shows. "Active" is the tab on screen, like the panel; an agent waiting in another tab still brings the waiting notice.
  - **Exited agents:** they're no longer counted as working, and the close dialog no longer says one is working.
  - **The panel's *Active* filter:** clicking "N active" opens it, and it lists exactly those N agents.
  - **Plain shells:** a plain shell reads *Running* while it works, never *Working*.
  - **The home screen:** a project card counts live agents the same way.
- **The UI audit's second tier (P2), all 59 findings:** 49 fixed in this release, 10 already fixed before it.
  - **Keyboard and screen readers:**
    - focus follows menus and panels that swap views, and returns to what opened them;
    - placing an agent ends with Enter;
    - hints, palette results, update progress and errors are announced, and the errors are tied to their fields;
    - rename fields are named;
    - the project card is one button;
    - the git changes list is one tab stop;
    - the file tree has a real tree keyboard model;
    - native tooltips gave way to the app's hints.
  - **Legibility:**
    - fields have a visible boundary (`--dp-line-strong`);
    - the chosen soft tab has an accent border;
    - text selection follows the palette;
    - agent tints and the overdue chips pass contrast in every palette;
    - working and waiting no longer differ by colour alone;
    - a role shows as a bar, and a priority as signal bars, not as status dots.
  - **Layout at small sizes:**
    - the window buttons stay in reach at 960 px;
    - the bottom bars no longer overlap;
    - the active workspace tab scrolls into view;
    - dialogs scroll past the window's height, and their close button no longer covers the title;
    - menus fit their content.
  - **States and recovery:**
    - *Undo* for a deleted Kanban column, card or loop;
    - *Try again* after a failed start or workspace load;
    - error boundaries recover;
    - the overnight run waits for its checks;
    - a mission stopped on an error says so;
    - the Files tab refreshes;
    - a remark stays on its line;
    - Markdown preview keeps the editor's undo;
    - Markdown links open in the browser;
    - one primary button per first-run screen.
  - **Speed:** panning no longer re-derives the scene on every frame, and typing a remark no longer re-renders the whole diff.
  - **Not done in this pass:**
    - virtualising very long diffs and trees;
    - moving the canvas backdrops with transforms;
    - the bottom band as one grid.
- **The Fleet gets the MCP servers its *MCP* tab shows on.** It used to start with dummyPlane's server only, whatever the tab said, so a Linear or Supabase server checked there was missing from its session. They are now copied into the Fleet's own MCP configuration, a plugin's server too while its plugin is on. Your own servers keep the sign-in Claude already has for them; a plugin's server may ask for it once (`/mcp`). A Fleet still reads no other MCP configuration, and no claude.ai connector. During an overnight run that reads its tickets in Linear, Linear's read-only server takes the place of a `linear` server of yours.
- **Every plugin Claude loads is in the *Plugins* tab:** one turned on in the project's settings but installed for another project (Claude loads it from its cache), and a plugin kept in a `skills` folder (`<name>@skills-dir`, on until turned off), with its subagents and MCP servers.
- **Every skill and MCP server Claude loads is in the *Edit* tab:** your own and the project's commands, the skills synced from your claude.ai account, and each plugin's skills and commands. Commands and synced skills switch one by one; a plugin's skills follow their plugin's switch, since Claude's per-skill switch doesn't reach them. *MCP* now shows Claude in Chrome, which can be turned off, and dummyPlane's own server, always on. A `.md` file without front matter (a README) is no longer listed as a subagent. What nothing on disk names, Claude Code's bundled skills, built-in plugins and subagents, and claude.ai connectors, is said under each list.
- **The Fleet no longer stalls on a question at night:** during an overnight run its own session refuses what would ask instead of waiting for nobody, and still cannot edit files or run commands. Cleaning up the mission puts it back.
- **Closing a Fleet mid-mission no longer leaves its agents with the night's permission:** they go on as they run, but a later restart asks as usual.
- Deleting a workspace (its tab's ×, its menu or the palette) and removing a project from the home screen now ask in dummyPlane's own dialog, in the app's look, instead of a Windows message box; Cancel is where the keyboard starts. A failure reads as a plain sentence, without "AppError:" in front.
- The eraser no longer erases terminals or the Fleet, nor takes them along with a group's frame or with a drawing grouped with either; it still erases the drawings that are grouped with none of them.
- Agents that arrive on their own (a mission's team and queue, `spawn_agent` sub-agents, replacements) no longer scroll the canvas to them or take the keyboard while you work. They start where they are, a quiet *joined · Show* toast tells you (one toast for several arrivals), and a launch you asked for still comes into view.
- **A sub-agent says what it was asked, legibly:** a terminal opened by `spawn_agent` shows its task in a line under its name (the title its spawner gave, else the task's first meaningful sentence, without markdown, "You are…" or setup steps), in the secondary text colour at 12px, with the task's excerpt in a tooltip you can reach with Tab; its minimized card and its Claude session title say the same line. A Claude subagent cell shows its type over what it was asked, and a finished one no longer fades under an opacity: its text steps to the dim ink and keeps 4.5:1 or more in every palette.
- **The wheel scrolls the terminal:** over a terminal, the wheel scrolls its scrollback, not the canvas.
- **New terminals outside a group** are placed clear of every other node and group.
- **The usage meter** in the title bar no longer stays empty on Windows, and when it is empty it says why.
- **`/resume` keeps the terminal's agent:** a conversation picked with `/resume` stays with its terminal, and the time an agent left or came back is recorded anew.
