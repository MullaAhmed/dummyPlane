# The whole app in a browser

Design (2026-12-26, on 518a068e). Built so far: stages 1, 2, 3a, 3c and 4a. The user:
"whole app on web but on smaller screens just the chat app", then "check upstream and do what it does".
Today's browser access is in [web-access.md](web-access.md). How a device reaches the PC (Wi-Fi, Tailscale) is another
piece of work: this is what is served behind that door.

## Recommendation

1. **dummyPlane's window stays the only writer and the only brain. The browser is a follower.** It runs the same
   interface, reads from the PC, and sends its changes to the window, which applies and saves them. It never saves a
   canvas, answers an agent's tool or runs a mission itself.
2. **One new socket, `/dp/app`, on the server that exists**, with an allowlist written in Rust: a command it does not name
   does not exist for a browser. Each call is checked against the rights of the paired browser it comes from.
3. **A newly paired browser gets the whole app at once, typing in terminals included**, as upstream's standard client
   does (`AuthStandardClientScopes`). A browser paired before this keeps *Chats only* until it pairs again. The right is
   kept per browser on the PC, and nothing a browser sends can raise it.
4. **The whole app from 960 px wide and 500 px high; under that, today's chat page.** The check runs before any code of
   the canvas is asked for, so a phone never downloads it.
5. **Look first, act later.** Seeing everything (stages 1 to 3) is useful alone and cannot damage a canvas. Editing and
   launching come after, each in its own stage.
6. **Each browser has its own project**, as in upstream: two people can work in two projects at once, and neither moves
   the PC's screen.

dummyPlane must run, as today; its window may be minimized. Closing it ends the agents and the browsers' connection, as
closing upstream's window does on Windows. Stage 8 adds what upstream offers beside that: running in the background.

## Why not simply serve the app twice

The window is not a view of a server. It is where the app's work is done:

- Agents' tools are answered in it: Rust emits `mcp-call` and the page replies (`src/mcp/router.ts:185`). Events go to
  every listener, so two full copies would both run each `spawn_agent`.
- `boot()` (`src/app/boot.ts`) calls about 50 starters: missions, the Decider, idle stops, alerts, worktree cleanup, restarts.
- The canvas on disk is whatever the page last sent, whole, 500 ms after a change (`src/canvas/sceneSync.ts:62`). There is
  no revision to compare. The save also **deletes every node the page did not name** (`src-tauri/src/db/scenes.rs:103`),
  and a node's saved terminal text goes with it by cascade. A second page with an older copy would delete the
  agents opened since.
- A canvas is read from the database once per session, then kept in memory (`src/canvas/sceneCache.ts:23`), so a second
  page would never see the first one's changes.
- A terminal had one viewer before stage 4a: `pty_attach` still replaces the desktop's, and the
  desktop's terminal would go still.

### The three ways to share state

| | Mirror the window's screen or stores | **One writer, followers** | Shared state in Rust |
|---|---|---|---|
| What it is | Pictures, or all 135 files that make a store kept equal | The window owns two documents (canvas, nodes); followers get changes and send theirs | Rust owns the documents, every window is a client |
| Two at once | One camera, one selection for all | Each has its own camera, tab and selection | The same |
| Existing code | Pictures: none. Stores: every one, most of them only one screen's | Most of the interface unchanged; saves, launches and watchers rerouted | The tools (`src/mcp`), missions (11,500 lines) and layout rules move or are rewritten |
| Window closed | No | No, unless *Keep running when closed* hides it instead | Yes, once the brain has moved too |
| Risk | Poor to use, heavy to send | Conflicts between two editors, contained in one place | A rewrite of what works, before anything shows |

Upstream is the third column: its server owns everything, and has from the start. We take what it does, not how it is
built. **One writer, followers.** Moving storage to Rust would not free us from the window, because the brain would still be in
it. The protocol below is the one that shared state would need anyway, so the owner can move later without touching the
browsers.

## How it works

### Two documents, and events

- **Nodes** (`src/store/nodes.ts`): boards, outputs, notes, fleets and agents' records are payloads of nodes, so sharing
  this one store shares them all.
- **Canvas elements**, each with Excalidraw's own version. How both are changed from a browser: "Edits", below.
- **Where the agents stand** goes from the window too, as a document of its own (built so in 3b): a chat's state, what the
  Decider has in hand and a Fleet's decisions are known there alone, and read from Rust a browser would count otherwise
  than the PC. The end of each chat (three messages) goes with it, for its card.
- **What Rust already says** (memory, exits, usage) goes to the browser straight from Rust.
- **Never shared**: camera, selection, active tab, open panels, theme, unsent text. They stay in that browser.

A browser gets a snapshot with a sequence number, then changes. After a reconnection it says the last number it has, and
gets what it missed, or a new snapshot when that is no longer held (upstream's `afterSequence`). It tries again as upstream does: after
250 ms, then from 1 s doubling up to 5 minutes, at once when the page is shown again or the network is back.

### Edits

A browser changes a canvas and a board by **edits** (built in stage 5): 20 kinds, a closed list written three times and
compared by a test (`src/follower/editWire.ts`, `app_bridge/edits.rs`, `src/leader/edits/all.ts`).

- **An edit is one gesture, sent when it ends**: a drag, a stroke, a card moved. So others see a drag once it is let go, not
  while it goes on. Sent every 100 ms, as first planned, a drag would run the window's layout rules under the hand, and leave
  what a cut link interrupted half done.
- **It names what it changes, and nothing else.** No edit sends a scene or a list of nodes, so none can take away what its
  page did not know of. None deletes a node but a quick note, by its name and its words. Deleting an agent's card is the act
  `close`, with its question.
- **The window alone writes**: it applies the edit to the scene as it is by then, runs its layout rules and saves. It is no step
  in the undo history of the person at the PC.
- **Two who change the same**: the first is taken, the second refused whole and told. For an element "the same" is its place,
  or the rest of it, since the version (`seq`) the hand took it from; for a card or a note, the words the edit replaces
  (`was`). Different elements, cards and words of one card do not get in each other's way.
- **On the page** a change shows at once, laid over what the window tells, until the window answers. What a hand holds is not
  pulled away meanwhile. After a cut what had no answer goes again under its own id, which the window makes once; while the
  PC is away nothing new is made.
- **Undo** takes back this browser's own: Excalidraw's history there holds nothing else, and a deleted card, column or note has
  an Undo of its own.
- **Said at the PC**: a delete, and what a browser writes over (a drawing, a note, a card's title or notes), each with an Undo
  that leaves alone what was changed again since (`src/leader/edits/tell.ts`). Quick edits of one thing by one browser are one
  notice, told when it rests for 3 s, after 15 s at most. Words added where there were none are not told.
- **Sizes**: a drawing is at most 100,000 wide and high, its line 0.5 thick at least; a node is not resized under 40; a quick
  note holds 20,000 characters and a board 2,000,000 as saved. More is refused in words, never cut.
- **GitHub**: the edit names the card. The window takes the repository, the issue and the project from its own board.
- **A running mission** keeps the columns it works with; its cards move.
- **Not from a browser**: pictures, wires, links, deleting a board, an output or a file, linking a board to GitHub.

### Each browser its own project

Upstream's server knows no "open project". Its list holds every project's threads, and the thread on screen is in each page's
address. Ours has one: the window's stores hold the open project, and 86 places in 64 files read which project or canvas
is on the PC's screen. What is there already: nodes of a project left for another stay in memory
(`src/store/workspaceProjects.ts`), its agents go on and their tools are answered, and a canvas that is not shown can be
edited (`src/agents/sceneAccess.ts`). What is missing (stage 3c):

- The window holds several projects at once: tabs and canvases by project, and beside them what its own screen shows.
- Those 86 places are told which: an agent's node says its project, an act says its canvas. Only what draws the PC's
  screen may still ask what is on it.
- An agent starts without being shown. Today it starts only from its terminal on the PC's screen
  (`src/agents/sessionsView.ts:210`).
- The chat page too: a chat started there gets its card on the canvas on the PC's screen (`src/engine/clientGate.ts:88`).
  It goes to the project the chat is in.

A browser's project is in its address, so a link or a reload comes back to it, and it is not saved as the PC's.

**What it costs**: one more large stage, across much of the code, before a browser can act; memory in the window for each
project someone has open; and the limit on agents running at once stays one for the PC, shared by everyone.

### The follower

As built in 3b: a page of its own (`app.html`, `src/follower/`), not the window's `App` with its buttons hidden. It shares
what draws (outputs, diffs, notes, the groups, wires and timelines, the look of every state) and has its own small shell
and cards, which hold no control that would do nothing. A test reads every file the page can load and finds none that
starts, answers, launches or repairs by itself; another tries every command Rust registers and sees none but nine reads leave the page.
Stage 6 added its acts to those cards. The plan it was built from:

- Its own short `boot`: listeners and reads, none of the starters that act.
- The watchers that repair the layout (`src/canvas/Canvas.tsx:331-342`) run in the window alone. In both, each would
  correct the other without end.
- Saves (`keepScene`, `saveNode`, `setSetting`) go to the window. `save_scene` is not in the allowlist, so a mistake here
  is refused and loses nothing.
- What needs the brain is an **act**: a named request with checked fields (launch, stop, restart, close, go ahead, land,
  answer), run by the window with the code its own buttons use. A browser never sends a raw launch spec: the window builds
  it, with the agent's mode ceiling, preset and Library holds.
- Chats use the gated `/ws`, as today's page does. `engine_start` answers the engine's address and token, so a browser
  never gets it.

### The bridge

One WebSocket per page, on the paired cookie:

- Text frames: `call` / `answer`, `event`, `doc` (changes both ways), `act`. Binary frames: terminal bytes with a stream
  number.
- **Allowlist**: a `match` in Rust, one arm per command, with typed arguments. Tauri does offer a way to run any command
  by name (`Webview::on_message`), but it would run them as the main window, all of them. We do not use it.
- **Events**: Rust listens to the 15 allowed names (`listen_any`) and passes them on. Emitters do not change.
- **Settings**: `get_setting` takes a list of allowed keys. Any other is refused, not answered empty.
- **Every call**: this origin, a paired browser still on the list, its right for this command, valid arguments, a path
  inside a project dummyPlane knows. Removing a browser cuts its sockets at once, as Remove does
  today (`remote.rs`, `forget`).
- **Acts** are logged with the browser's name, and the window says who did it in its usual notice, with its Undo.

### Acts, as built in stage 6

A page sends `{t:"act", id, act, args}`. The list is closed and the same on three sides, which a test compares: Rust reads
it (`app_bridge/acts.rs`), the window does it (`src/leader/acts/`), the page asks (`src/follower/actWire.ts`).

| Act | What it says | What the window looks at again |
|---|---|---|
| `message` | The agent, the words | It is a chat, and its question is not the delete guard's |
| `approve`, `reply` | The request, the answer | It still waits; no Yes to the guard, nor before the words of what is asked are here (`fromOutside`) |
| `stop`, `pause`, `resume` | The agent | It works, or is paused. Pause and resume are a chat's alone: a terminal's are keys |
| `restart` | The agent | A chat is at rest. A terminal is started again whatever it does, as by the window's own Restart. The project's setup is asked about on the PC, which names the browser |
| `close` | The agent, the sub-agents that go too, whether one was said to work | None began to work since |
| `launch` | The canvas, which CLI. Nothing on how it runs: one field more is refused | The CLI is installed, the folder is there. The project's setup is asked about on the PC |
| `goAhead` | The Fleet, a mark of the plan the person read | The plan is still that one |
| `land` | The Fleet, which question, yes or no | It is still that question; git checks the branch as for the window's own Land, and nothing is pushed |

- **Once.** The page makes the id, and the window runs an id once for each browser. After a cut the page asks what became
  of it (`became`): done, refused and why, under way, waiting for the PC, or lost. A lost one is never run later. When
  dummyPlane started again meanwhile, the page says to look before trying again.
- **No act for** Full auto, a Yes to the delete guard, the Library's approvals, a worktree's setup, accounts, pairing,
  installs and worktrees: they stay on the PC. A mode is no field of any act, so a browser starts nothing above what the
  PC would.
- **Not yet from a browser**: a change to the plan of a running mission, *Land again* after a refusal, stopping a mission,
  and choosing an agent preset (the project's default one is used). Words to a terminal are no act: they are typed in its
  large view (`web-access.md`, "Terminals").

## Inventory

Counted on 518a068e, tests and stories left out.

### Commands: 280 registered (`src-tauri/src/lib.rs`)

As built in 3a; `app_bridge/groups.rs` names each. Beside the 272 first counted: `web_access_reach` and `app_bridge_say`; and 7 of stage 8, the window kept running. Four went with the upstream links' settings, three with the engine's removal. Six came with the model proxy.

| Group | Count | What happens |
|---|---|---|
| Read only | 70 | Over the socket as they are; `get_setting` by key, files only inside known projects |
| Changes the window does not hold in memory | 22 | Over the socket, with *Whole app*: commit, push, switch branch, save a file, a note, a fact or a skill, turn Full auto **off**. 15 are built (`app_bridge/changes.rs`); boards kept with GitHub (3) and the Library's (4) wait |
| Needs adapting | 8 | `pty_attach`, `pty_write`, `pty_send_text`, `pty_interrupt`, `pty_resize`, `save_pasted_image`, and the two that open the chat page |
| The window's own | 92 | Never called by a browser: saves, projects and tabs, missions, engine kits, tool replies and the reads that answer agents' tools or need what the window knows (what is at work), those of the Library, `pty_spawn`, `pty_kill`. What a person may want of them is an act |
| Never remotely | 42 | Below |
| Makes no sense in a browser | 46 | Built-in browser (23), the window kept running and the start at sign-in (7), corner widget (6), Windows toasts (5), links from Windows (1), opening a folder (2), background picture (2) |

**Never remotely**, whatever the rights: turning Full auto on (it asks in a native dialog, `full_auto.rs:167`); web
access itself (6); approving, taking back or running what the Library holds (7), and its export and import (4); installing
plugins; accounts and logins (5); the link to an upstream home (4); Codex's guard; the model proxy and which tools are signed in (6); approving a worktree's
setup commands; removing worktrees or scratch files and changing those rules (5); updating the app. **The delete guard's
questions** stay in the app's window, as today (`src/engine/clientGate.ts:184`). An agent's ordinary approvals and
questions are answered from any browser, as in upstream: the first answer counts, a later one is told so.

### Events: 29

- **To browsers (15)**: `agent-activity`, `-background`, `-memory`, `-process`, `-subagent`, `-subagents`, `-unheard`,
  `-workplace`, `subagent-output`, `subagent-session-ended`, `pty-exit`, `claude-status`, `codex-usage`, `gemini-usage`,
  `full-auto`.
- **The window alone (8)**: `mcp-call`, `chat-client-gate`, `web-access-told`, `engine-letters-handed`, `agent-prompt`,
  `agent-without`, `codex-session`, `full-auto-passed`.
- **Desktop only (6)**: two of the built-in browser, two of the widget, toasts, links.

### The rest of Tauri

| What | Where | In a browser |
|---|---|---|
| Channels | 2: terminal bytes, the engine's download | Binary frames; the download stays in the window |
| `plugin-opener` | 19 files | Web links open a new tab. "Show in folder" is hidden |
| `plugin-dialog` | 7 files | Folder and file pickers: hidden at first, later a list of known projects' folders |
| Window API | 9 files | Title by `document.title`; minimize, maximize and close are not drawn |
| Updater, log, version | 1, 1 and 2 files | No updater; the log goes to the console; the version comes with the first message |
| Clipboard | 17 files, already the browser's own | Works over HTTPS only, and reading asks the person |
| Custom protocols | none | |
| Built-in browser views | windows laid over the app's | Not shown; the card says it is on the PC |

55 files import Tauri directly. Most commands pass through one function (`src/ipc/invoke.ts:21`).

## Terminals

- **Several viewers** (built, `src-tauri/src/pty/output.rs`): beside the desktop's own, a session keeps a list of them.
- **A slow browser must not slow an agent.** Output is sent on the thread that reads the terminal, under its lock:
  a stalled Wi-Fi link there would stop the agent. So each browser takes its output from its own queue, 1 MB at most. When
  it is full it is emptied, and the browser gets a fresh replay when it next reads.
- **One size**: the card's, which everyone shares as part of the canvas; the window alone applies it. Upstream takes the
  smallest viewer's size instead, because its viewers have panels of their own size. Ours all draw the same card.
- **One answer**: xterm replies by itself to a program's questions, and two viewers would reply twice, as typed text. The
  window answers, for terminals it does not show too; followers drop theirs, which `isTerminalReport`
  (`src/nodes/terminal/boot.ts`) tells from keys. Upstream also lets one viewer answer, and passes that on when it leaves.
- **The delete guard's question is on this screen too.** For an agent in a terminal the guard asks through Claude's own
  dialog, so a browser that may type could press Yes. Rust refuses a browser's keys, text and interrupts from before the
  question shows until it is known to be answered (built: `src-tauri/src/pty/browsers.rs`; docs/design/web-access.md,
  "Terminals"), and the page says the question waits at the PC.
- Only terminals on screen and near enough to read are attached. A replay is up to 512 KB each.

## Small screens

- **Rule**: 960 px or wider and 500 px or higher gets the whole app. 960 is the app's own smallest window
  (`src-tauri/tauri.conf.json:20`). The height keeps out a phone on its side and lets in a laptop at 150 % scale. A tablet
  on its side gets the canvas, upright the chats.
- **Where**: a small script first in the page, before any module tag. `/app/` is served with its modules held back until the
  check passes, so a link to it on a phone loads nothing of the canvas. A test counts the requests.
- **Getting smaller** (rotated, resized): the whole app stays loaded and shows its Chat view over the canvas; turning back
  returns to the canvas as it was. A height change while a field has the focus is the keyboard, and is ignored.
- **Getting larger** from the chat page: a button, "Open the whole app". Never by itself: it would reload under someone
  who is writing.
- A browser with *Chats only* stays on the chat page at any size.

Upstream's web page is one responsive client: the sidebar turns into a sheet under 768 px, the side panel under 980 px, the
composer changes under 640 px. So its chat page already suits a phone, and we take it as it is. It has no canvas to leave
out, so the split is ours.

## What upstream does

Read in the public source of v0.1.16, the version of our engine.

| Point | upstream | Here |
|---|---|---|
| Project on screen | Each client its own: the thread is in the address (`apps/web/src/routes/_chat.$environmentId.$threadId.tsx`), read by its id (`apps/server/src/ws.ts:1399`); the list has every project (`ws.ts:1662`) | The same (stage 3c) |
| Window minimized | Goes on: the server is a program of its own, and the window is not slowed either (`apps/desktop/src/window/DesktopWindow.ts:526`) | The same: a small window of ours, minimized for 10 minutes, answered as fast as before (reads 0 to 2 ms, a word to the window and back 2 to 8 ms, its timers on time): `bridge-check` (`app_bridge/check.rs`) |
| Window closed | Windows and Linux: the app quits (`apps/desktop/src/app/DesktopLifecycle.ts:296`) and stops its server (`DesktopApp.ts:471`), so browsers lose it. macOS: goes on | The same: agents and connection end |
| Without a window | A background service the person sets up, started at sign-in (`docs/user/background-service.md`). The desktop app refuses to start on the same data (`DesktopHomeOwner.ts:228`) | *Keep running when closed*, off until turned on ("In the background" below). Opening dummyPlane then shows its window: it is one program |
| What a paired client may do | Everything, terminals included (`packages/contracts/src/auth.ts:156`), checked on every call (`apps/server/src/auth/RpcAuthorization.ts:45`) | The same, but for "Never remotely" |
| Agents' approvals | Any client that may direct agents answers any that wait (`RpcAuthorization.ts:47`); one already answered is refused (`Orchestrator.ts:12823`) | The same |
| Delete guard | None that asks. Under full access, a removal Claude Code finds dangerous is refused with no question (`ClaudeAdapterV2.ts:14583`) | Nothing to copy: our questions stay at the PC |
| Pairing | A code of 5 minutes (`PairingGrantStore.ts:326`) | The same |
| A browser not used | Its session lasts 30 days (`SessionStore.ts:492`) | **30 days** in place of today's 90 (3a), now that pairing gives terminals |
| Removing a device | Its open socket ends at once (`ws.ts:4902`) | The same |
| Reconnecting | See "Two documents, and events" | The same |

**The nearest thing to our guard's question** is upstream's about a repository's push hooks: it is the app's own, is asked
whatever the agent's mode, and any client may answer it (`docs/internals/04_environment-auth.md`). It guards another
thing, so it is no model for deletes, but upstream has no rule that such questions wait at the PC. That rule is ours.

**Kept different, with the reason**: a paired client of upstream may also pair and remove other devices, manage accounts and
approve a project's commands. Its reason: someone with a terminal can do these anyway, by its command line. Here they stay
at the PC. dummyPlane has no such command line, these approvals are how it keeps agents and shared files in check, and the
user approved the whole app and the terminals, not these. Against someone who means harm and has a terminal, that is a
hurdle and no wall.

## Weight over Wi-Fi and Tailscale

Production builds, measured:

| | Files | As served today | gzip | brotli |
|---|---|---|---|---|
| Whole app, what the start needs | 90 | 5.4 MB | 1.7 MB | 1.5 MB |
| Whole app, all its code | 2,059 | 15.9 MB | 5.4 MB | 4.9 MB |
| Chat page, what the start needs | 28 | 5.8 MB | 1.9 MB | |

- **The server compresses nothing and closes the connection after each file** (`proxy.rs:371`). By arithmetic, at
  10 Mbit/s the whole app's 5.4 MB takes about 4.5 s, and 1.2 s with brotli. The chat page gains as much, so this is worth doing alone.
- **Canvas**: the largest of the 7 canvases measured is 504 KB of elements (57 KB compressed); the heaviest canvas's nodes are 94 KB.
  A snapshot is small, and changes are far smaller.
- **Compression on the socket**: messages over 1 KB, by us (`flate2` is in the build, browsers have
  `DecompressionStream`). Our WebSocket code refuses compressed frames (`ws.rs:201`).
- **Fonts**: 13 MB in 250 files, almost all for other scripts, fetched only when a text needs them.
- 64 connections at once for all browsers (`proxy.rs:36`): kept connections make this enough.

## Risks

1. **Two people editing one canvas, and layout rules that answer each other** (biggest). Families, groups, notes and wires
   are moved by code after each change. If a follower runs any of it, or applies its own change twice, cards jump or a
   canvas is damaged. Held by: the window alone runs the rules; a browser cannot save; a test
   (`src/leader/edits/random.test.tsx`) has two pages and the window edit at random, links cut and restored, and compares
   all three with the database: 160,000 steps over 4 seeds, no node and no card lost.
2. **A paired browser with the whole app is close to a person at the PC.** Typing in a terminal is running commands, and
   dummyPlane's delete guard reads agents' commands, not what a person types. The user accepted this for every newly
   paired browser, so pairing is the one door: a borrowed laptop once paired is a keyboard on the PC. Held by the pairing
   code (one use, 5 minutes), a pairing page and Settings that say in plain words what pairing gives, the log, removal
   that cuts at once, the guard's questions kept at the PC, and browsers paired before that gain nothing unasked.
3. **Agents' text is drawn in the page.** An injection there would have that browser's rights. Held by the strict page
   policy that exists (`proxy.rs`, `page_policy`), widened for nothing but what the canvas needs.
4. **An act that does not come back** (lost link): it carries an id, the window runs each id once, and the browser asks
   what became of it.
5. **The PC asleep or dummyPlane closed**: the page says it cannot reach the PC, and tries again by itself.
6. **Drift**: a new command would silently be missing in the browser. A test fails when a registered command has no group.
7. **Code that still asks what is on the PC's screen** after stage 3c would act in the wrong project. Held by one way to
   ask it, a test that lists who may, and tests that run each act on a project the PC does not show.
8. **A browser answers the delete guard by typing** in an agent's terminal. Held in Rust (see Terminals), tested against the
   real Claude with a browser that presses the key that says Yes without a pause (`agents/browsers_live.rs`). What the
   window types for a browser (an act of stage 6 on an agent in a terminal) must pass the same gate.

## Stages

Small, medium and large compare the stages with each other. Each ends with something to use or a gain to measure.

| # | Stage | What you get | Files | Size | Needs |
|---|---|---|---|---|---|
| 1 | Lighter server | The chat page starts with a third of the data | `chat_client/proxy.rs`, new `chat_client/bundle.rs` | Small | – |
| 2 | One door to Tauri | No visible change. The app runs outside Tauri, for tests too; a test forbids new direct imports | new `src/host/`, the 55 files | Medium | – |
| 3a | Rights and the bridge | The whole app for browsers paired from here on, *Chats only* for those before, said in Settings; reads and events over `/dp/app`; the commands grouped, with their test | `chat_client/remote.rs`, `web_access.rs`, new `chat_client/app_bridge/`, `src/webAccess/` | Medium | 1, paired links merged |
| 3c | Several projects in the window | On the PC too: act on an agent of another project without going there. The chat page lists and starts chats in every project | `src/store/{workspaces,projects,workspaceProjects}.ts`, `src/agents/`, `src/nodes/terminal/`, `src/engine/clientGate.ts`, `src/chat/client/bridge.ts`, the 64 files | Large | 2 |
| 3b | Look at everything | Any project, each browser its own: canvas, boards, fleets, outputs, memory, code and changes, live and read only; chats work; the small-screen rule | new `src/follower/`, `src/app/boot.ts`, `src/canvas/Canvas.tsx`, `sceneCache.ts`, `src/store/nodes.ts`, `vite.config.ts`, `src/app/assetPath.ts`, `t3/remote.ts` | Large | 2, 3a, 3c |
| 4a | Several viewers (**built**) | Rust only: a queue for each viewer, tested with a stalled reader; how 4b uses it is at the top of `output.rs` | `src-tauri/src/pty/{output,session,mod}.rs` | Medium | – |
| 4b | Terminals in the browser (**built**) | Watch them and type in them, but never answer the delete guard | `pty/browsers.rs`, `app_bridge/pty.rs`, `src/nodes/terminal/{registry,session}.ts`, `src/ipc/pty.ts` | Medium | 3b, 4a |
| 5 | Edit canvas and boards (**built**) | Move, resize, draw, erase, group; write quick notes; change a board's cards and columns | `src/follower/{edits,editing,canvasEdits}.ts`, `src/leader/edits/`, `app_bridge/edits.rs` | Large | 3b |
| 6 | Acts (**built**) | Launch, stop, restart, close, message; go ahead and land for fleets | new `src/leader/acts/`, `app_bridge/acts.rs`, the buttons that call them | Large | 3b |
| 7 | Settings, memory, files (**built**) | Change ordinary settings; edit memory, notes, skills and code; commit, push, switch branch, discard | `app_bridge/changes.rs`, `src/leader/{changed,acts/setting}.ts`, `src/follower/` | Medium | 3b |
| 8 | In the background (**built**) | Two switches in Settings, off at first: closing hides the window and agents go on; and dummyPlane starts at sign-in without one | `src-tauri/src/background/`, `src/app/{keepRunning,bringBack,hiddenFrames}.ts` | Medium | 3c, 6 |

**Order**: 1, 2 and 4a; then 3a beside 3c; then 3b; then 4b beside 6; then 5 beside 7; then 8. Stage 8 was large when the
window was to become a follower. Upstream's way needs less: the same page goes on, hidden and with no canvas drawn. It no longer
waits for 5.

**In parallel**: 1, 2 and 4a touch no file in common and can start now. 3a waits for the paired-links work, which edits
`remote.rs`, `web_access.rs` and `src/webAccess/`. 3a and 3c share no file and run side by side, so 3c delays the first
look less than its size says. After 3b, 4b and 6 can run side by side; so can 5 and 7. 5 and 6 can too, if
`src/leader/` is laid down in 3b with one folder for each. Each stage in the bridge adds a file of its own under
`app_bridge/`, so that the `match` is the only line they share.

**How each is tested**: 1, sizes and timings over a slowed link. 2, the existing tests, and the app's start with no Tauri. 3a, every
command tried with each right, and calls answered with the window minimized for 10 minutes. 3c, each act on a project the PC
does not show. 3b, two pages on a scratch database, compared after agents' changes. 4a, a reader
that never reads, and the agent's speed unchanged. 4b, a full-screen program in two viewers, and risk 8. 5, the random edits of risk 1.
6, the same act sent twice, and a link cut in the middle. 7, a setting changed on each side. 8, a mission that goes on
with the window closed, and a guard's question that brings it back.

**A good first stop is 3b**: everything seen from the sofa, chats that work, and no way to damage a canvas.

## In the background

Settings › General › Closing the window (`src-tauri/src/background/`). Both switches are the person's, at this PC: no browser
sets them (`Group::Desktop`), and no agent has a tool for them.

- **Keep running when closed.** Closing hides the window, and everything goes on. A mark by the Windows clock opens it or
  quits, and says while web access is on that browsers can reach this PC and how many are connected. The first close says so in
  words before the window goes. Off, a close ends the app exactly as before.
- **Quit** is a close with the switch off: it asks about unsaved code, and brings the window back for that. dummyPlane has
  never asked about running agents as it closes, and does not here either. A page that does not answer in 10 s is not waited for.
- **Start when you sign in to Windows**, offered with the first switch on: one value under the person's own `Run` key, named
  after the build, so that the test app has its own. Written and removed by their press alone; the first switch turned off
  removes it, and so does the uninstaller. Another copy's entry is left alone. What the person turned off in Windows' own
  list is said, never changed.
- **A question for the PC** is a Windows notification; where none can be shown, the window comes back instead, never both. One
  that a browser may answer leaves the window closed while browsers are let in. What others wrote in a project's setup is
  asked in the window alone, which comes back for it.
- A second start of the app opens the hidden window; one at sign-in leaves it as it is. After an update the window shows.
  Signing out and shutting down end the app as they did: the terminals' screens are saved.

**The hidden page** (measured on a scratch window, `background/check.rs`; the real app's page over a recorded engine):

| | Frames drawn | Timers | Memory | Graphics memory |
|---|---|---|---|---|
| Seen | 57 a second | on time | 785 MB | 68 MB |
| Minimized, or only hidden | 57 a second | on time | as seen | as seen |
| Told that it is hidden | none | **once a minute** | | |
| The same, WebView2's slowing down of hidden pages off, and asked to use less memory: what is built | none | on time | 544 MB | 19 MB |

Upstream turns that slowing down off too (`backgroundThrottling: false`). No frame is drawn, so what waits for one goes by a
timer of 200 ms (`src/app/hiddenFrames.ts`): without it the canvas never says that it is ready after a start with no window.
The pages of the built-in browser are left as they are: an agent may be working in one.

## Decisions (2026-12-26)

The user's rule, for all of it: "check upstream and do what it does". They also approved the first two by name.

| Question | Decision |
|---|---|
| Does a newly paired browser get the whole app? | **Yes, at once**, as upstream. Browsers paired before keep chats only until they pair again |
| Can a browser type in terminals? | **Yes, with the whole app**: no switch of its own, as upstream |
| Can a browser open another project than the PC? | **Yes, each its own**, as upstream. It costs stage 3c |
| Must the window stay open? | **It may be minimized; closing it ends everything**, as upstream on Windows, unless the person turned on *Keep running when closed* |
| Can agents' ordinary approvals be answered from a browser? | **Yes**, as upstream |
| Can the delete guard's questions be? | **No, only at the PC**. Upstream has no such guard to copy, so this is the Manager's choice, open to change. An agent that asks waits until someone is back |

Decided here, and easy to change: the 960 by 500 limit, the button rather than a jump when the screen grows, the card's
terminal size for all, what stays at the PC beyond upstream's rule, one address for both pages, and no built-in browser in the page.
