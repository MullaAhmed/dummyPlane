# Upstream inside dummyPlane: the pin, the sync, the build, the gate

dummyPlane's engine is the official upstream program (`t3`, MIT), run hidden. Its Chat view can be upstream's own web
client, built from the source of the same release, rebranded, and served by dummyPlane's own proxy. This folder holds
what ties them to one release. `node t3/update.mjs [<version>]` moves them all to another (see "On an update").

**The one rule: upstream's files stay as upstream.** Every vendored file is byte for byte the one at the pinned commit.
Ours lives beside it: settings, build overrides, slots, and patches, each small and with its why.

## Files

| File | What | Who writes it |
|---|---|---|
| `lock.json` | The one pin: version, tag, commit, the engine's release archives (sha256) and the client's paths | `update.mjs`; by hand until then. `src-tauri/engine.json` must match its `engine` block |
| `sync.mjs` | Copies the client's source from the pinned commit into `vendor/t3code/` (untracked) | ours |
| `manifest.json` | `upstream`: every vendored file and its git blob hash. `overrides`, `patches`: ours, each with the upstream blob it was written against | `sync.mjs` writes `upstream`; the rest by hand |
| `rpc-tags.json` | Every WebSocket RPC method and every `orchestration.dispatchCommand` type of the pinned contracts | `sync.mjs` |
| `links.mjs` | upstream's addresses the build rewrites in the bundle, and the rule its brand scan fails on: no link of ours leads to upstream's sites | ours |
| `setting-rows.json` | Every setting the page's search knows, with its page. `src/settings/pageRows.test.ts` fails when one that is shown has no place in dummyPlane's Settings, as the window has no other | `rows.mjs`: run it after a sync |
| `default-keys.json` | The page's keys as it ships them: what a key in the app's list of shortcuts goes back to (`src/commands/chatKeys.ts`) | `rows.mjs` |
| `command-fields.json` | Every field the page may put in each command it sends, our patches made. `commandFields.test.ts` fails when `gate.json` would refuse one, as the gate then refuses the whole command | `fields.mjs`: run it after a sync, or a change to the patch of `client-runtime/src/operations/commands.ts` |
| `gate.json` | The class of each of them for the proxy: `pass`, `gate` or `refuse` | by hand, on every update |
| `vite.config.ts` | Our build config laid over upstream's own (`apps/web/vite.config.ts`, untouched): overrides, licences, cloud off, output | ours |
| `build.mjs` | Sync if needed, install with upstream's pnpm and lockfile, build into `src-tauri/chat-client/` (untracked) | ours |
| `outputs.vite.config.ts`, `scope-css.mjs` | Build `src/outputPage`, what draws agents' outputs in the page, with the app's own Vite and dependencies, and hold its stylesheet to those outputs alone | ours |
| `stamp.mjs` | Whether the built client is made of the sources as they are; `src-tauri/build.rs` asks it | ours |
| `same-names.mjs` | No file name stands in both the app's build and the client's with other content, as a paired browser takes both from one address; `src-tauri/build.rs` asks it | ours |
| `../src-tauri/tauri.chat-client.conf.json` | Ships `chat-client/` as a resource; merged by the release build only (`tauri build --config`), so `tauri dev` and `cargo test` need no bundle | ours |

## Commands

```sh
node t3/build.mjs                          # sync if needed, then the bundle, into src-tauri/chat-client
node t3/build.mjs --optional               # the release build: a failed build leaves no client and exits 0
node t3/build.mjs --plain --out <dir>      # the same with no override: compare with the engine's own client/
node t3/sync.mjs                           # the source alone (or --repo <a t3code clone>, or T3_REPO)
node t3/sync.mjs --check                   # vendor/t3code equals the manifest? exit 1 if not
node t3/sync.mjs --update                  # a new pin only: writes a new manifest (update.mjs)
```

How a build gets upstream's source and tools, on a fresh clone, in CI (Windows and macOS) or here, with no path outside the
repository:

1. **The source: the pinned commit, by its full hash.** `sync.mjs` reads `lock.json` `commit` (40 hex characters,
   refused otherwise), and unless `t3/.cache/t3code` already holds that commit, runs `git init` there and
   `git fetch --depth 1 --no-tags <repository> <commit>`: never the tag, which could be moved. With the commit in the
   cache, it touches no network.
2. **Every file checked.** Files are read from git's objects (`git cat-file --batch`), each one's bytes hashed again,
   and the set compared with `manifest.json` `upstream`: a blob that differs, a file added or a file gone stops the
   sync before anything is written (exit 1). Only `--update` writes a new manifest.
3. **upstream's pnpm.** The version upstream's `packageManager` names (12.26.0 at v0.1.16), from `--pnpm`, `T3_PNPM`, a `pnpm` of
   that version on PATH, or else installed once by npm into `t3/.cache/pnpm-<version>`. Then
   `pnpm install --frozen-lockfile --prefer-offline`: its store serves a later build without the network.
4. **No network, no client, the app still starts.** With `--optional`, any failure (no network on a first build, a
   blob that differs, the brand scan) removes `index.html` from the output, writes `NO-CLIENT.txt` there and exits 0.
   The app looks for `chat-client/index.html` (`DUMMYPLANE_CHAT_CLIENT`, its resources, then the source tree in a
   debug build) and, finding none, keeps its present Chat view.
5. **The release** (`.github/workflows/release.yml`, each platform): `actions/cache` keeps `t3/.cache` by the hash of
   `lock.json` and `manifest.json`; `node t3/build.mjs --optional`; then `tauri build --config
   src-tauri/tauri.chat-client.conf.json`, which ships `chat-client/` as a resource.

- On Windows, pnpm 12's native binary is `@pnpm/exe.win32-x64` (`bunx pnpm@12` cannot run it; npm can install it).
- `vendor/t3code` is not tracked (94 MB at v0.1.16). The manifest pins every blob, so it is rebuilt the same anywhere.

## Layers, cheapest first

1. **Settings.** upstream's build env left empty (`VITE_CLERK_*`, `VITE_RELAY_*`, `VITE_HOSTED_APP_*`, `VITE_WS_URL`,
   `VITE_HTTP_URL`), so there is no sign-in, no relay, no telemetry, and the server is found at the page's own origin.
2. **Overrides.** `src/t3-overrides/<same path as upstream>` replaces the upstream module at build time (the plugin
   in `vite.config.ts` swaps it when anything imports it). Its own imports resolve as if it stood at the upstream path;
   `t3-upstream:<path>` imports the upstream file itself. Each is listed in `manifest.json` `overrides` as
   `{ "upstreamBlob": "<git blob of the upstream file it was written against>", "why": "..." }`; `sync.mjs` lists
   those whose upstream file changed (exit 2).
3. **Slots.** Our features inside upstream's screens, mounted by overrides of small leaf modules.
4. **Patches.** Only where no module can be swapped (a few words inside a module of hundreds of lines): listed in
   `manifest.json` `patches` as `{ "upstreamBlob", "why", "edits": [[find, replace], ...] }` and applied as the build
   reads the module (`patchesPlugin`, first of all the build's transforms: upstream's message compiler reprints a module, so
   a find is matched on the upstream file as it is), so the vendored file stays as upstream. A `find` that is not there
   exactly once stops the build; the same rule (`t3/edits.mjs`) re-applies them on an update. Few and small: most hide what would be refused.

## The proxy and the gate (`src-tauri/src/chat_client/`)

- One loopback origin of its own name, `http://dp-<random>.localhost:<port>/` (`*.localhost` is loopback in WebView2 as
  in Chromium), serves the bundle (anyone's, as a download would be) and passes the engine's API on. No API call
  without the run's secret (`/?dpk=<secret>` traded for a host-only cookie: never sent to another port of 127.0.0.1,
  where an image in a thread could point), the Host must be that name, the API answers same-origin calls only, and only
  the app may frame the page (`frame-ancestors`; the dev server's origin in a debug build only).
- The page's CSP (`proxy::page_policy`): its own scripts only (the inline ones by their sha256), its own server only for
  calls, images, fonts and frames, no plugin, no `<base>`. A thread's text can neither load nor send anything away.
- The page never holds the engine's token: the proxy calls the engine with its own session, issued with
  `t3 auth session issue --scope ...` (`chat_client::SCOPES`: no terminal, no relay, no access writes, no provider
  logins, no server upkeep, no source-control or file writes). `settings:write` is held for three methods alone, each judged by
  name in the gate: `server.updateSettings` with the settings `gate.json` lists (snooze, auto-settle, usage prices), and
  a shortcut added or removed, never one that runs a project's script. A paired browser is refused the shortcuts and the
  prices (`pairedRefuse`, `gate::decide_paired`): they are the PC's too, and would outlast the pairing.
- The engine's traces (`server.getTraceDiagnostics`) are refused: they hold the text of failures. The page draws no
  section for them.
- HTTP routes the page may reach are listed in `proxy::route`; any other is refused, and so is any path with a dot
  segment or an encoded `.`, `/` or `\`.
- The RPC socket: only text frames (and close, ping, pong) from the page; any other closes it (1003): the engine reads a
  binary frame as text, past the gate. Only the client's message kinds (Request, Ack, Interrupt, Ping, Eof) go on. At
  most 8 requests of a socket wait for the app at once, 64 connections in all.
- Every RPC request is classed by `gate.json`; an unknown method or command is refused. A command, and a method that
  writes, carries only the fields `gate.json` lists for it (`commandFields`, `rpcFields`, `projectFields`, and inside
  it `nestedFields`: a model selection, a dispatch mode, a first message, its context, a strategy; from the
  pinned schema, optional fields weighed one by one): any other is refused. `gate::decide` refuses what is never
  allowed: full access; server-only fields; a send as anyone but the person; a launch that goes on from a thread that
  is (`reuseExistingThread`, an `import:` id); a worktree the engine would make; every terminal; anything written to,
  or read from, an imported thread with no card; any file written (`projects.writeFile` is refused: a file may run or
  instruct by itself, `.vscode/tasks.json`, `.mcp.json`, `CLAUDE.md`, a hook; the person edits files in dummyPlane's
  Code tab, `src/studio`).
  What the app must judge is asked of `src/engine/clientGate.ts` (launch, send, mode, model, rename, imported threads,
  browser, `root`: a project or an editor only at a folder of dummyPlane's own, `src/engine/clientRoots.ts`)
  and its answer is checked again (`gate::check_answered`: its fields, never full access, always a `dp-*` kit, no
  engine-made worktree).
- So the page sends no field the gate refuses, by patches of its `commands.ts`: a change to a waiting message names no model
  (it is not asked of the app, so a model in it would go round the gate of "model"; the message keeps its own, and no model is
  offered meanwhile). `commandFields.test.ts` lists the fields still refused, with what the person meets. A change that is refused
  stays in the field, and why stands beside it (`DpEditSaid`). Nor does a launch name a group ("New chat in group"): the page
  tells the app the group over the bridge just before (`groupStart.ts`), and the app puts the new chat's card in it on the
  canvas (`src/chat/groupStarts.ts`). A paired browser is not offered the entry.
- dummyPlane's shortcuts win in the app's window (`keys.ts`, `keybindings.ts` patch): the page names one of a fixed list
  (`src/commands/pageShortcuts.ts`), the app presses it, and no action of the page's shows those keys. Not in a paired browser.
- Upstream's terminal drawer is replaced (`ChatTerminalDrawers.tsx` override): its toggle (`PanelLayoutControls.tsx` and `useChatTerminalActions.ts` patches, `dock.ts`) opens dummyPlane's own terminal
  dock under the page.
- The right panel's "Open a surface" menu lists what works (`ChatRightPanel.tsx` override, `RightPanelTabs.tsx` and `ChatView.tsx`
  patches): no Device (`device.*` is refused), no Side chat nor any other way to one, nor Fork from a reply (`thread.fork` is
  refused: the chat it makes has no card and no `dp-*` kit). Browser shows dummyPlane's own where it is on: the gate refuses the
  engine's tab once the app's took it, and the page then shows its slot (`t3/browserHere.ts`); in web access it is greyed
  meanwhile, as that browser shows on the PC alone. Terminal opens
  that same dock, only where the app frames the page and the chat is not read only: never in web access, and the engine's
  terminals stay refused. Pull request asks for one when there is none; Linked items and Subagents open on upstream's own empty
  panels. Subagents lists the agents dummyPlane opened too (`entities.ts` patch, `t3/families.ts`): each is a chat of its
  own to the engine, and the app says who spawned it.
- The columns of the client are the person's to resize, and stay so. The page's storage is a new origin at every start, so the app
  keeps the widths of upstream's columns (`src/chat/client/layout.ts`): the page says each it saves, and opens with them in
  its address (`#dp-layout=`), written into its storage before upstream reads it (`t3/columns.ts`). What is written in a chat and not sent is one draft with its card's, words and files: the app keeps it, and
  each side tells the other its changes by number (`t3/drafts.ts`, `src/chat/client/drafts.ts`); a paired browser keeps its own. A drag that began in the page and is let go over the app,
  outside the frame, is ended by the page when the app says where it saw the release (`t3/pressRelease.ts`).
- The app's background, when it is a picture, stands under the page (`t3/ground.ts`, `src/chat/client/ground.ts`): sent as the pixels the app
  draws round the page, already dimmed, blurred and tinted, and the place they fill; `html[data-dp-ground]` clears the page's own grounds
  (`t3/cohesive.css`). Never on a plain background, nor to a paired browser.
- The page's own parts take the app's look in the app's window, on any background (`t3/framed.css`): what floats over it, its fields, its
  marks, its controls' states. Its layout stays upstream's. The values are the app's tokens, sent beside the page's roles
  (`src/chat/client/colours.ts`); each rule starts with `html[data-dp-framed]`, set in the app's window and in a paired browser alike, which is sent the same tokens. What is the window's alone keys on `html[data-dp-window]` (`t3/framed.test.ts` lists it).
  Its notices stand where the app's toasts do, above them while there are any (`t3/toasts.ts`, `src/chat/client/toasts.ts`, the `toast.tsx` patch).
  A dialog's veil is the whole window's: the page says how many are open (`t3/veil.ts`), and the app lays as many round it (`ChatVeil`).
  Code is written in JetBrains Mono, in the six hues of the app's editor (`t3/codeHues.ts`).
- Light or dark is the app's answer, never the system's: the page's own code asks the browser (`prefers-color-scheme`), and the bridge
  answers with the app's scheme, at the load and at each change (`t3/scheme.ts`). Code reads at 4.5:1 on our grounds in both
  (`t3/readableCode.ts`, the `readableSyntaxTheme.ts` patch).
- How the person set the page up (upstream's own settings, and what it keeps open or shut) is carried over a start the same way, each by
  name (`src/chat/client/pageSettings.ts`): never a draft, a history, a consent, a theme or a sign-in. The address stays new at each
  start: whatever else a page left in its storage is gone with it. A paired browser's page has an address that stays, and keeps its own.

- Nothing is drawn that is then refused: which of upstream's settings, pages and shortcuts show is `t3/shown.ts`, read by the
  patches through the bridge. What dummyPlane sets itself leads to its own Settings, in the window alone. Not offered
  either: New worktree, a switch of branch, Save plan to workspace, commit and push, dictation (the frame has no
  microphone). Pull requests and issues are read here and written on their own page.
- A chat with a card is closed, never deleted (`t3/closing.ts`): each menu that would say Delete (a row's, the header's, several
  rows', the search's, the archive's) says Close, and the app does what the card's own Close does (`src/chat/closeCards.ts`):
  its question, its sub-agents, its Undo. A browser has no window beside it to ask in: such a chat's menus have neither.
- No refused action has stopped anything on its way: a delete is one command (upstream's detach before it is patched out: the
  engine's delete ends the session itself), and a message that would first decline an approval is judged before that (`maySend`).
- Usage is one page, dummyPlane's own (`src/usagePage`). In the window, whatever leads to upstream's (`/usage`: its button,
  its shortcut, a link) opens that one (`t3/inApp.ts`, asked by the page's router: the `mainAppLocation.ts` patch), which also
  holds the one question on reading usage (`src/engine/usageRead.ts`). A paired browser keeps upstream's page, and is not
  asked. A limit counts what is used, never what is left, in both.
- The picker is the card's list, four named rows with what each does (the `ComposerFooterControls.tsx` patch).
- How far a started chat goes without asking is the app's to say and to set (`t3/mode.ts`, `src/chat/client/modes.ts`): a pick does what
  the chat's card does (a stricter mode holds at once, a looser one waits for its next turn), the page shows what holds in the
  card's words, and no message carries a mode. A paired browser makes a chat stricter, never looser.
- What a chat runs on is the app's to say and to set too (`t3/model.ts`, `src/chat/client/models.ts`): two buttons, the model and the
  effort, with the app's list, names and words (the `ComposerModelEffort.tsx` override), in a paired browser as well. A pick for a
  chat with a card goes to the app, whose answer says what holds, and a message runs on what the card says, whatever model it
  carries (`src/engine/clientGate.ts`). A chat not started yet is the page's own draft, under the same two buttons.
- A request of the chat (an approval, a question, a secret) is asked by upstream's card alone; the slot says only what
  dummyPlane itself asks (`agentsMessage`, `src/chat/client/bridge.ts`).

## On an update: `node t3/update.mjs [<version>]`

No version: the newest stable release, said before anything is done (a nightly only when named). Until the new
branch exists only caches change (`t3/.cache`); a failure there leaves everything as it was. Then, on a new branch
`t3/update-<version>` in its own worktree (`<project>.worktrees/t3-update-<version>`), one commit per step:

1. The tag's commit, checked against `git ls-remote`; the engine's archives, each sha256 checked against the release's
   `SHA256SUMS` and GitHub's asset digest (no signature or attestation is published: trust on first use, said so in
   the report); `lock.json` and `src-tauri/engine.json` written together (sizes and unpacked sizes measured).
2. `sync.mjs`; each patch's edits re-applied on the new file (`reapplyEdits`): those that still fit move the patch to
   the new blob, each one that no longer fits is listed by its number and its find, none is dropped (a patch kept as a
   diff file, if any, by a 3-way merge, `git merge-tree`);
   each override whose upstream file changed, with that file's upstream diff (`t3/update/merge.mjs`).
3. The protocol from upstream's contracts package, read as text (`t3/update/protocol.mjs`): new, changed and removed RPC
   methods, commands, events, settings keys and scopes. New tags are listed with a suggested class and why; nothing is
   classed: a person writes `gate.json`, with the fields of each that is not refused, optional ones weighed one by one (`cargo test chat_client` fails until then).
4. The checks: install, `tsc`, vitest, `cargo test`, the contract tests (`t3/update/contract.mjs`: the new engine in a
   scratch home with a stand-in model, and the ignored `engine_live` Rust tests), `build.mjs` with its brand scan.
   A failing test is run again in the checkout the script runs from, to tell what failed before the update too.
5. `t3/UPDATE-REPORT.md`: verdict ("ready" or "needs you" with the list), checks, protocol, changelog (quoted as
   untrusted text), sizes, timings. Nothing is merged or pushed. Still by hand: the proxy's routes against
   `packages/shared/src/devProxy.ts` (the report says when it changed) and pictures beside the engine's own client.

`t3/SKILL.md` is the procedure for an agent (proposed as the project skill `t3-update`). Tests: `t3/update/update.test.ts`.

## The Chat view: which one is on (`src/chat/client/switch.ts`)

`CHAT_VIEW` is `"client"`: this client is the Chat view. dummyPlane's own (`"own"`) stays as the fallback, shown by itself
when no client was built (`chat_client_available`), with a line in the log. Every `tauri build` builds the client first
(`beforeBuildCommand`) and fails without it, but in CI, where the app ships on the fallback; `tauri dev` does not: run
`node t3/build.mjs` once. An override of `beforeBuildCommand` skips that build, so `src-tauri/build.rs` checks too, whatever
started the `tauri build`: no client (but in CI), or a release that would not ship it (no `tauri.chat-client.conf.json`),
stops with what to run. So does a client older than its sources: the build stamps it with the hash of each file of
ours that went into it (`chat-client/dp-stamp.json`, `stamp.mjs`). Built and proven live
(scratch engine, stand-in model): the client framed through the proxy, signed in with the proxy's scoped session; a
launch from its composer gated onto a `dp-*` kit with a Claude model; refusals shown in its own error banner; dummyPlane's
name, mark and icons (brand scan green); the bridge both ways (a card's thread opened, the thread on screen followed, the
app's colours laid over, Show on canvas); a slot in a thread that waits on the person or is
read only, saying so; a rename in its sidebar renames the card; a card's canvas group is its thread's
group (`src/chat/chatGroups.ts`, ids `dp-<frame>`); a plain terminal agent's imported thread (`import:*:<session>`) is
read only (`src/engine/terminalImports.ts`), and so is a chat in terminal view (`src/engine/chatAside.ts`): the gate
refuses what either writes, the slot says so.

Also in the client (patches, seen live): the picker offers the `dp-*` kits only and no Full access; no first-run
onboarding, welcome page or telemetry notice; no Continue on another machine, no Share with guest. The engine is named
dummyPlane (`T3CODE_ENVIRONMENT_LABEL`, set by `src-tauri/src/agents/engine.rs`), so wherever upstream names the machine (a
thread's run context, the reconnect banner) it says dummyPlane, never the PC; the sidebar's rows and the search name no
machine at all. An agent's message folds to one line under its sender and what it is ("Quill · reported: done", the app's words
over the bridge): the engine keeps the app's sends as the person's, so `creationSource` "mcp" marks them, and the gate
holds every send and launch of the page to "web". The delete guard asks in upstream's own approval card (an engine request).

A question a reply only ends on, in its text, stands in a card over the field, as on the canvas (`src/chat/AskedInTextCard.tsx`).
The app alone reads and answers it (`src/chat/client/asks.ts`): the page is told what is asked (`agents`) and says which button
was pressed (`asked`), never words of its own, so a question put aside in one view is put aside in the other. What upstream says went
wrong in a thread goes as on the card (`t3/errorOver.ts`): when the request it was said over is settled, or the next run begins.

The list is the canvas's agents (the user's rule: the canvas and the Chat view are two views of the same agents). The
app tells the page which threads have a card (`src/chat/list/canvasChats.ts`, the one source the own list reads too) and
who spawned whom; the `useDelegatedUnderParent` patch hides every other thread as upstream hides a task under its parent
(`t3/listed.ts`), nothing more while the page is not framed by the app. A sub-agent stands in its parent's canvas group,
which is a thread group here: upstream's own group heading folds the family, a family lists as its tree (`t3/families.ts`, the
`Sidebar.tsx` patch) unless the person dragged the group's order, and a folded group still lists its members at work or
waiting. The older settled threads' "N more" counts only those with a card. Search still finds a closed chat, marked
Closed where upstream names the PC (`CommandPaletteThreadItems.tsx` patch), and opening it brings its card back.

The page is not kept alive under the canvas: it would draw, and hold its memory, for nobody to see. It is loaded anew, and stands
where it was left: the app opens it on its last address (`src/chat/client/place.ts`), a new chat not sent yet included, unless a chat was asked
for or selected on the canvas since; its open panel comes from its own storage, and where each chat was read from the tab's
(`t3/place.ts`, the `timelineScrollAnchoring.ts` patch).

Archiving a chat in the page does what the app's own list does (`src/engine/archivedCards.ts`): the gate lets the command
through, the app waits until the engine did it, and the chat's card leaves its canvas; Undo and "Restore from the archive"
bring the same card back, or a new one for a chat archived in an earlier run. An archived chat opens on its own conversation
(`threadRoutes.ts` patch: upstream took it for missing and went to an empty new chat), with "Archived", the press that takes it
out, and its composer off (`ChatBannerLane.tsx` override). Both searches find archived chats by their title and mark them
(`archivedThreadsState.ts`, `Sidebar.tsx`, `SidebarThreadRow.tsx` and `CommandPaletteThreadItems.tsx` patches); the engine's search
of messages leaves them out. A card whose chat was archived out of the app's sight says so and offers the same press.

The page stands in dummyPlane's docked frame (`src/shell/layout.ts`, Docked): over the Chat view the app's title bar and
its rail leave their floating places and stand flush with the window's edges, and the page fills the rest, upstream's layout
whole (its sidebar, its header, its composer, its details card). The app draws no bar of its own over the page. What
the canvas shows around an agent (where its work stands, its quick notes, the boards wired to it, its Edit panel, the way to its card,
another agent that waits) stands in upstream's own header, before its panel toggles and drawn as they are (the
`PanelLayoutControls.tsx` patch, `src/chat/client/Around.tsx`: the app says what they are, the page says which was
pressed); a press opens the app's panel beside the page (`src/chat/side`). A row of the list says what its agent is on
(its step under way, else its task) on the line where upstream names the machine (the `SidebarThreadRow.tsx` patch, `doing`).
The room these controls take is
measured (`t3/headerRoom.ts`): the chat's name, or the open panel's tabs, keep clear of it, and short of room the controls say
less before the tabs lose any; in a narrow panel they stand on a line under its tabs.
A chat that waits for the person or failed
keeps its mark and full strength in the list until that is settled, seen or not, as its card does (`t3/needsYou.ts`). A row says
its chat's state in the card's word with the card's mark, Done only after a report: the app sends it
(`src/chat/client/said.ts`), one table chooses between it and what the page hears first (`standOf`, `t3/needsYou.ts`), and
the marks are drawn by `t3/parts.css` in the app's colours (`src/chat/client/markColours.ts`).
The finished sub-agents of a family (two or more) stand under one line at their group's end, "17 finished", which opens to a short line
each; which are open is kept with the page's folded groups. One whose report says it failed keeps its row. Once the family's main chat is settled they stand in Settled beside it. Both
are read from how the chats stand now (`t3/finished.ts`): nothing is sent to the engine, so a new message, or the main chat coming back,
undoes it. A main chat with a card that the page has not loaded is an older settled one, as upstream leaves out no other.
In the frame the sidebar's wordmark is not drawn: the title bar right above it carries the mark (`t3/cohesive.css`).
Until the page is tied to the app the frame's own ground stands in its place, never upstream's black start.

Upstream's sidebar hides by its own button and Ctrl+B; the app keeps it hidden over a start as it keeps the widths
(`#dp-layout=`), and passes Ctrl+B on (`sidebar`) when the keyboard is in the frame round the page.

Sleeping tabs: a server tab the person opened, left out of sight on a moving page for 30 s, sleeps by the app's own
rule (`src/engine/browser/sleepRule.ts`, imported as `dp:sleep`): closed as upstream closes a tab, marked in the strip, and
woken where it stood, at the same address, size and profile (upstream's `reopenClosedView`). Never a still page, one typed
into, nor one an agent drives. The code is in the `ChatBannerLane.tsx` override; the `ServerBrowserSurface.tsx` patch
tells it what it sees. Measured on a scratch engine: 0.83 cores for a hidden moving tab before, 0 asleep.

An answer counts only for the request that could be read (`src/lib/answerHold.ts`, imported as `dp:answers`, the rule of the
canvas's cards too): the next request takes the place of an answered one at once, and the second click of a double click, or a
held Enter, approved it unread. Held in the `ComposerPendingApprovalActions.tsx` and `ChatBannerLane.tsx` overrides, and for
questions by the `ComposerPendingUserInputPanel.tsx` and `usePendingThreadRequests.ts` patches.

No link of the client leads to upstream's sites (`t3/links.mjs`): a thread's link is `dummyplane://open/threads/<environment>/<thread>`,
here as on the canvas (`src/links/t3Link.ts`), and the links older messages hold to upstream's hosted app still open. What
only upstream's site does is not shown: prompt links, pairing through its hosted app, its star prompt, its privacy policy.
The brand scan fails the build on any other address of upstream's a new release brings: hide it, or list it there.

An agent's output (`show_output`) stands in the conversation at the call that first showed it, full width, drawn by the app's
own parts (`src/outputPage`, OpenUI's kit) and not over the page: a frame of another origin scrolls apart from the app. Upstream's rows
hold it as the row of a page an agent renders, which no fold hides (the `session-logic.ts`, `useIncrementalTimelineEntries.ts` and
`TimelineAssistantRows.tsx` patches, `t3/outputs.ts`). The engine keeps a tool's answer out of the history, so the page asks the
app which output each call made (`src/chat/client/outputs.ts`); the app answers with the output as its node holds it, and again at
each change, so the canvas and the chat never differ. A later call that changes it stays a tool line; one deleted says so. A
press goes to the app, which checks it as the node's own: a button sends only words of that output's program, to its agent while
it runs; a link is http(s); an image is one the program names.
What draws is a script of the page's own (about 0.8 MB compressed), loaded with the first output, never at the start; its sheet
holds under `.dp-outputs` alone. The page's policy is unchanged: no eval (zod is told so), no inline script, no other origin.
In web access the app says nothing of outputs: the block is drawn from the thread's own calls, its buttons and images off, "As
shown in this chat". A change made elsewhere (another agent's, an Undo, a deletion) is not seen there.

The page says things in the card's words (`t3/words.mjs`): `CARD_WORDS`, whole strings that must be found or the build fails, and
"chat" for its "thread", in the strings of its own English alone (`sayAsCard`), after gt hashed them. What the gate always refuses is
not drawn: no Run in terminal, Move to project, Turn into project, nor Rename group and Ungroup on a group with cards. A blocked
agent is said over the field, as on its card (`blocked`, `src/chat/client/needs.ts`). With the page under 980 wide an open right
panel takes the chat's place whole, with "Back to chat"; a phone keeps upstream's sheet.

While an agent works, Enter queues the message and Ctrl+Enter sends it into the work, as on the card: the page's own setting for it
(`followUpBehavior`) is not read, not drawn (`t3/shown.ts`) and no longer kept by the app.

A new chat is the one the canvas would start (`startedChat`, `src/engine/launchChat.ts`): the project's Default preset, the person's
account, model and effort, in Auto or what that preset allows (`t3/newMode.ts`, `src/engine/startMode.ts`). The app tells the page each
project's (`src/chat/client/starts.ts`, `t3/newModel.ts`), which shows them from the start and greys what is looser; Plan only can be
picked too. What the person picks in the page's fields wins; with nothing picked, the launch says so (`dp-start` in place of an
effort) and the app starts the chat on its own answer of that moment. The page's own memory of the last model picked, and the model and
mode of the chat on screen, are not taken over (the `composerDraftStore.ts` and `useHandleNewThread.ts` patches). The proxy tells the
app whose page asks (`paired`): a paired browser's chat asks first. A chat that cannot start leaves no card, and says why.

A picture has the number the card gives it, its place among the message's pictures: on its thumbnail, in the field's words, in a
waiting message, its change and the sent one, whichever view sent it (`src/engine/pictureNumbers.ts`). The page keeps its own links to
the pictures; what it sends says `[Image 2]` instead, as the card does (the `client-runtime/src/operations/commands.ts` patch), as the
engine would tell the agent of a link by its file's name, and every pasted picture is called image.png.

### What the client still lacks

- Library holds and the setup approval: the gate holds the turn and the app's own dialog asks (over the view); the
  slot says what the agent waits on as the card does, but has no button of its own to answer it.
- Hidden characters named in approvals (`ApprovalText.tsx` override) and the Decider's marks.
- Canvas groups in the client's sidebar: the engine's thread groups have a name and no colour, and are flat: a
  sub-agent lists after its parent in their group, not indented under its row (that would be a new look). Only the
  canvas on screen feeds them; a chat with a card is offered no group in any menu (patches on `ThreadGroupDialog.tsx` and
  `Sidebar.tsx`) and the gate refuses `thread.group.set` for it, so a drag onto a group shows the gate's words.
- Packaging is wired (release step, resource overlay) but has not run in CI yet.
