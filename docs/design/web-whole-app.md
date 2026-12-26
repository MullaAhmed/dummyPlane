# The whole app in a browser

Design (2026-12-26, on 518a068e). Built so far: stage 4a, which no browser reaches yet. The user: "whole app on web but on smaller screens just the
chat app". Today's browser access is in [web-access.md](web-access.md). How a device reaches the PC (Wi-Fi, Tailscale) is
another piece of work: this is what is served behind that door.

## Recommendation

1. **dummyPlane's window stays the only writer and the only brain. The browser is a follower.** It runs the same
   interface, reads from the PC, and sends its changes to the window, which applies and saves them. It never saves a
   canvas, answers an agent's tool or runs a mission itself.
2. **One new socket, `/dp/app`, on the server that exists**, with an allowlist written in Rust: a command it does not name
   does not exist for a browser. Each call is checked against the rights of the paired browser it comes from.
3. **A newly paired browser gets the whole app at once, typing in terminals included**, as T3 Code's standard client
   does (`AuthStandardClientScopes`). A browser paired before this keeps *Chats only* until it pairs again. The right is
   kept per browser on the PC, and nothing a browser sends can raise it.
4. **The whole app from 960 px wide and 500 px high; under that, today's chat page.** The check runs before any code of
   the canvas is asked for, so a phone never downloads it.
5. **Look first, act later.** Seeing everything (stages 1 to 3) is useful alone and cannot damage a canvas. Editing and
   launching come after, each in its own stage.

The window must be open, as today. Stage 8 removes that, and nothing before it depends on it.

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
| Window closed | No | No, until stage 8 | Yes, once the brain has moved too |
| Risk | Poor to use, heavy to send | Conflicts between two editors, contained in one place | A rewrite of what works, before anything shows |

**One writer, followers.** Moving storage to Rust would not free us from the window, because the brain would still be in
it. The protocol below is the one that shared state would need anyway, so the owner can move later without touching the
browsers.

## How it works

### Two documents, and events

- **Nodes** (`src/store/nodes.ts`): boards, outputs, notes, fleets and agents' records are payloads of nodes, so sharing
  this one store shares them all. A change travels as `{node, fields, base}`. The window keeps a revision per node. When
  `base` is old and the same field changed, the window refuses and the browser shows the window's value. A board's cards
  are merged by card id: its payload holds the whole board, and field by field one person would undo the other.
- **Canvas elements**: Excalidraw versions each element and exports `reconcileElements`, made for this. Only changed
  elements travel, at most every 100 ms. The window applies them without a step in its own undo history, or through
  `editStoredScene` (`src/canvas/sceneCache.ts:121`) when that canvas is not on its screen.
- **What Rust already says** (activity, memory, exits, usage) goes to the browser straight from Rust.
- **Never shared**: camera, selection, active tab, open panels, theme, unsent text. They stay in that browser.

A browser gets a snapshot with a sequence number, then changes. After a gap or a reconnection it asks for a new snapshot.

### The follower

The same build, started with `role: "follower"`:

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
  by name (`Webview::on_message`), but it would run them as the main window, all 272 of them. We do not use it.
- **Events**: Rust listens to the 15 allowed names (`listen_any`) and passes them on. Emitters do not change.
- **Settings**: `get_setting` takes a list of allowed keys. Any other is refused, not answered empty.
- **Every call**: this origin, a paired browser still on the list, its right for this command, valid arguments, a path
  inside a project dummyPlane knows. Removing a browser cuts its sockets at once, as Remove does
  today (`remote.rs`, `forget`).
- **Acts** are logged with the browser's name, and the window says who did it in its usual notice, with its Undo.

## Inventory

Counted on 518a068e, tests and stories left out.

### Commands: 272 registered (`src-tauri/src/lib.rs:158`)

| Group | Count | What happens |
|---|---|---|
| Read only | 95 | Over the socket as they are; `get_setting` by key, files only inside known projects |
| Changes the window does not hold in memory | 21 | Over the socket, with *Whole app*: commit, push, switch branch, save a file, a note, a fact or a skill, turn Full auto **off** |
| Needs adapting | 8 | `pty_attach`, `pty_write`, `pty_send_text`, `pty_interrupt`, `pty_resize`, `save_pasted_image`, and the two that open the chat page |
| The window's own | 71 | Never called by a browser: saves, projects and tabs, missions, engine kits, tool replies, `pty_spawn`, `pty_kill`. What a person may want of them is an act |
| Never remotely | 35 | Below |
| Makes no sense in a browser | 42 | Built-in browser (23), corner widget (6), Windows toasts (5), links from Windows (4), opening a folder (2), background picture (2) |

**Never remotely**, whatever the rights: turning Full auto on (it asks in a native dialog, `full_auto.rs:167`); web
access itself (5); approving, taking back or running what the Library holds (7), and its export and import (2); installing
plugins; accounts and logins (5); the link to a T3 home (5); Codex's guard; removing the engine; approving a worktree's
setup commands; removing worktrees or scratch files and changing those rules (5); updating the app. **The delete guard's
questions** stay in the app's window, as today (`src/engine/clientGate.ts:184`).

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
- **One size**: the window's. The browser draws those columns and rows and scales them; it never resizes.
- **One answer**: xterm replies by itself to a program's questions, and two viewers would reply twice, as typed text. The
  follower drops those replies; `isTerminalReport` (`src/nodes/terminal/boot.ts`) already tells them from keys.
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

T3 Code (v0.1.16, its public source) keeps all state on its server, in events with stored projections; web and desktop
are the same thin client, and its phone app is a separate program. Its web page is one responsive client: the sidebar turns
into a sheet under 768 px, the side panel under 980 px, the composer changes under 640 px. So its chat page already suits a phone, and we
take it as it is. It has no canvas to leave out, so the split is ours. We also take from it: snapshot then changes with a
cursor, compression in the server, and that being signed in to a socket does not allow every method on it.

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
   canvas is damaged. Held by: editing comes only in stage 5; the window alone runs the rules; a browser cannot save; a
   test drives two pages with random edits and compares both with the database.
2. **A paired browser with the whole app is close to a person at the PC.** Typing in a terminal is running commands, and
   dummyPlane's delete guard reads agents' commands, not what a person types. The user accepted this for every newly
   paired browser, so pairing is the one door: a borrowed laptop once paired is a keyboard on the PC. Held by the pairing
   code (one use, 5 minutes), a pairing page and Settings that say in plain words what pairing gives, the log, removal
   that cuts at once, the guard's questions kept at the PC, and browsers paired before that gain nothing unasked.
3. **Agents' text is drawn in the page.** An injection there would have that browser's rights. Held by the strict page
   policy that exists (`proxy.rs`, `page_policy`), widened for nothing but what the canvas needs.
4. **An act that does not come back** (lost link): it carries an id, the window runs each id once, and the browser asks
   what became of it.
5. **The PC asleep or the window closed**: the page says which, and tries again by itself.
6. **Drift**: a new command would silently be missing in the browser. A test fails when a registered command has no group.

## Stages

Small, medium and large compare the stages with each other. Each ends with something to use or a gain to measure.

| # | Stage | What you get | Files | Size | Needs |
|---|---|---|---|---|---|
| 1 | Lighter server | The chat page starts with a third of the data | `chat_client/proxy.rs`, new `chat_client/bundle.rs` | Small | – |
| 2 | One door to Tauri | No visible change. The app runs outside Tauri, for tests too; a test forbids new direct imports | new `src/host/`, the 55 files | Medium | – |
| 3a | Rights and the bridge | The whole app for browsers paired from here on, *Chats only* for those before, said in Settings; reads and events over `/dp/app`; the 272 commands grouped, with their test | `chat_client/remote.rs`, `web_access.rs`, new `chat_client/app_bridge/`, `src/webAccess/` | Medium | 1, paired links merged |
| 3b | Look at everything | Canvas, boards, fleets, outputs, memory, code and changes, live and read only; chats work; the small-screen rule | new `src/follower/`, `src/app/boot.ts`, `src/canvas/Canvas.tsx`, `sceneCache.ts`, `src/store/nodes.ts`, `vite.config.ts`, `src/app/assetPath.ts`, `t3/remote.ts` | Large | 2, 3a |
| 4a | Several viewers (**built**) | Rust only: a queue for each viewer, tested with a stalled reader; how 4b uses it is at the top of `output.rs` | `src-tauri/src/pty/{output,session,mod}.rs` | Medium | – |
| 4b | Terminals in the browser | Watch them and type in them | `app_bridge/pty.rs`, `src/nodes/terminal/{registry,session}.ts`, `src/ipc/pty.ts` | Medium | 3b, 4a |
| 5 | Edit canvas and boards | Move, draw, write notes, move cards | `src/follower/`, new `src/leader/docs.ts`, `src/canvas/`, `src/store/nodes.ts`, `src/kanban/` | Large | 3b |
| 6 | Acts | Launch, stop, restart, close, message; go ahead and land for fleets | new `src/leader/acts/`, `app_bridge/acts.rs`, the buttons that call them | Large | 3b |
| 7 | Settings, memory, files | Change ordinary settings; edit memory, notes and code | `src/settings/`, `src/memory/`, `src/studio/`, `app_bridge/` | Medium | 3b |
| 8 | Without the window | dummyPlane works from the tray; its window becomes a follower too | `src-tauri/src/lib.rs`, `src/app/`, `src/leader/` | Large | 5, 6 |

**In parallel**: 1, 2 and 4a touch no file in common and can start now. 3a waits for the paired-links work, which edits
`remote.rs`, `web_access.rs` and `src/webAccess/`. After 3b, 4b and 6 can run side by side; so can 5 and 7. 5 and 6 can too,
if `src/leader/` is laid down in 3b with one folder for each. Each stage in the bridge adds a file of its own under
`app_bridge/`, so that the `match` is the only line they share.

**How each is tested**: 1, sizes and timings over a slowed link. 2, the existing tests, and the app's start with no Tauri. 3a, every
command tried with each right. 3b, two pages on a scratch database, compared after agents' changes. 4a, a reader
that never reads, and the agent's speed unchanged. 4b, a full-screen program in two viewers. 5, the random edits of risk 1.
6, the same act sent twice, and a link cut in the middle. 7, a setting changed on each side. 8, a mission that goes on with no window.

**A good first stop is 3b**: everything seen from the sofa, chats that work, and no way to damage a canvas.

## Decisions (2026-12-26)

**By the user**, who said "check T3 Code and do what it does", then approved these two:

| Question | Decision |
|---|---|
| Does a newly paired browser get the whole app? | **Yes, at once**, as in T3 Code. Browsers paired before keep chats only until they pair again |
| Can a browser type in terminals? | **Yes, with the whole app**: no switch of its own |

**By the Manager**, open to change:

| Question | Decision |
|---|---|
| Can the delete guard's questions be answered from a browser? | **No, only at the PC**, as today. An agent that asks waits until someone is back |
| Can a browser open another project than the PC? | **No**: it follows the project open on the PC, and opening another there changes both |
| Must the window stay open? | **Yes for now**; stage 8 removes that |

Decided here, and easy to change: the 960 by 500 limit, the button rather than a jump when the screen grows, the PC's
terminal size for all, one address for both pages, and no built-in browser in the page.
