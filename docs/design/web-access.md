# Web access

The Chat view in the person's own browser: on this PC (2026-12-25; the user: "a similar web enabled UI like upstream",
"get started on localhost first"), and on their other devices by a paired link (2026-12-26: "we need to support t3 like
link based system where users can access the application using paired links", "wifi or tailscale, check how t3 does it").
Settings › Web access turns it on; off by default. Wi-Fi and Tailscale are two more switches, off by default too.

| Way | Address | Who can reach it |
|---|---|---|
| This PC | `http://dummyplane.localhost:4680` | Browsers of this PC (127.0.0.1) |
| Wi-Fi | `http://<this PC's private address>:4680` | Devices on the network the person allowed, over plain HTTP |
| Tailscale | `https://<this PC's name>.<tailnet>.ts.net:4680` | Devices signed in to their tailnet, over HTTPS |

4681 to 4689 when a port is in use.

## What it is
The same chat page the app frames, served again by the same proxy (`src-tauri/src/chat_client/proxy.rs`), behind
another door. The engine, the gate (`t3/gate.json`) and the app's judge (`src/engine/clientGate.ts`) are the same, so a
browser can do what the app's own Chat view can, and no more. dummyPlane must be open: it holds the agents and answers
the gate.

| Piece | File |
|---|---|
| The door: ways, pairing, the browsers' secrets and rights, events to the page | `src-tauri/src/chat_client/remote.rs`, `pair.html` |
| The client's files, compressed | `src-tauri/src/chat_client/bundle.rs` |
| On, off, each way opened and closed, the QR code | `src-tauri/src/chat_client/web_access.rs` |
| This PC's address on the local network, and which network it is | `src-tauri/src/chat_client/lan.rs` |
| `tailscale status` and `tailscale serve` | `src-tauri/src/chat_client/tailscale.rs` |
| The whole app's socket: which command is what to a browser, the reads, the places and settings open to it | `src-tauri/src/chat_client/app_bridge/` |
| The page's side | `t3/remote.ts`, used by `t3/bridge.ts` |
| What the app tells the pages | `src/webAccess/feed.ts`, `store.ts` |
| Settings | `src/webAccess/WebAccessSection.tsx` |

## Who gets in
Any program and any web page that reaches a port can call it, so being there is not enough:
- A browser is paired by a link that carries a code after its `#`: one use, 5 minutes. Each way has a code of its own.
- 5 wrong codes and that device is refused, the right code too, until a new link is made; 1,000 from all addresses
  together and the code is dead. One device can so neither guess a code nor, under a few addresses, use up the person's. Over Tailscale
  the device is the last address in `X-Forwarded-For`, the one Tailscale adds.
- It then holds a secret in an `HttpOnly` cookie; the PC keeps its SHA-256 only (`web-access.json` in the app's data).
- A secret is good for the way it was paired by, and no other. On the Wi-Fi it is good for the address and the network it was
  paired at alone: another network can have the same address, and a browser would send its cookie there.
- One not used for 30 days pairs again, as with upstream. An open page is a use.
- At most 20 browsers. One dropped to make room, or for not being used, loses what it has open, as with Remove.
- On the Wi-Fi an address may hold 16 connections that no paired browser is behind, of the door's 64, and a request's
  head or a pairing's body has 10 seconds in all. Several machines together can still fill the door for a while: they get
  nothing by it, and the other ways are not touched.
- Each way answers to its one Host (no DNS rebinding). The API takes this origin's calls alone, and a socket or a call
  that changes something must state its origin. No other site may frame a page.
- Remove cuts what that browser has open at once; turning a way off cuts those who came by it and kills its code. They
  stay on the list, and get in again when it is on again.
- The name on this PC is `dummyplane.localhost`, not `localhost`: cookies are kept by name, not by port, so every dev
  server on `localhost` would be sent the secret.

| | This PC, Tailscale | Wi-Fi |
|---|---|---|
| Cookie | `__Host-dp_device`, `Secure` | `dp_wifi_device`, not `Secure`: a browser takes no other over plain HTTP |

**A paired browser can control agents, which run commands on this PC.** The pairing page and Settings say so. It is given
every right there is (the user: do what upstream does): `chats`, `app` and `terminals`, kept with the browser. A browser paired
before rights were kept has the chats alone until it pairs again; Settings says *Chats only* beside it. `GET /dp/me`
answers a page what its browser may do: `{"rights": [...]}`, or 401 once it was removed.

## Wi-Fi
- **Not encrypted.** Someone who can listen on the network can read the chats, and can take the cookie and use it there.
  A phone also sends its cookie to whatever has
  this PC's address on another network it joins. Settings says both by the switch. Upstream does the same, plain HTTP and a cookie that is not `Secure`; a certificate of our
  own would only teach people to press through a browser's warning. What is taken there opens neither Tailscale nor this PC.
- **One private address, never `0.0.0.0`.** The adapter must have a router and a private IPv4 (10, 172.16 to 31, 192.168),
  and be a cable's or a Wi-Fi's of the PC's own hardware: no VPN (some say they are a cable), no virtual machine's switch,
  no address the internet reaches.
- **One network.** The switch allows the network it was pressed on, known by its router's hardware address. Every 5 seconds
  the PC looks where it is: on another network it closes, and Settings offers *Allow on this network*. A router that
  does not answer for three looks counts as gone. On macOS and Linux
  the router is not read, so it is pressed again at each start and after each change of address.
- The first time, Windows Firewall asks whether dummyPlane may be reached. That is the person's to answer.
- Over plain HTTP a page has no clipboard: its Copy buttons and copy on select do nothing there. Nor has it `crypto.randomUUID`,
  without which it could start and change nothing: both pages import `src/lib/randomUuid.ts` first, which gives them one. A rig on
  `localhost` never shows this, as browsers take that name for a secure one: open the page by another name.

## Tailscale
- `tailscale serve --https=<port> http://127.0.0.1:<port>` in the foreground: the route ends with web access and with the
  app, and the person's own Serve settings are never written. A port Serve already uses is passed over. Never Funnel.
- Asked once a minute how it is, and tried again when it was not ready. Settings says what is missing: not installed, not
  connected, signed out, no HTTPS certificates, no right to share.
- Every device of the tailnet, and of people it is shared with, reaches the pairing page. The code is what lets one in.
- Cookies go by name: another service the person gives an address on the same PC name is sent this one's cookie by a
  browser that opens both. The same holds for other servers on this PC's Wi-Fi address.

## Kept connections and compressed files
Both for every door, the app's own frame included.
- **A kept connection gives its next request nothing.** Host, Origin, cookie, way, network and rights are looked at for each
  request, as if it were the first: Tailscale sends the requests of several devices down one connection.
- Only an answer whose length the proxy says itself keeps it. A refusal, a request with a body, an answer of the engine's
  and a socket end it. It waits 15 seconds for the next request, and from 48 open connections of a door's 64 none is kept.
- **Heads are read strictly**, since one request now follows another: a length said twice or as no plain number, a body in
  chunks, a second Host or Origin, a line end alone, are refused with whatever follows them. The engine gets the body a
  request said, and no byte after it.
- Remove cuts the connections whose last request was that browser's, those that wait too. A door turned off cuts all of its
  own.
- **Only the client's files are compressed**, as they are on disk, once each, and kept in memory. We never compress a page,
  nor anything the engine or the door answers (what the engine compressed itself is passed on as it came, as before): compressed together, a secret and a text someone else chose show the one through
  the length of the other.
- gzip and not brotli, which browsers take over a secure connection only: the Wi-Fi would never have it.

Measured 2026-12-26: the chat page's cold start, in a fresh Chrome, a test build of the server and an empty project.

| | Before | After |
|---|---|---|
| Sent | 9.9 to 12.2 MB | 3.3 MB |
| Connections | 142 to 165 | 10 to 16 |
| 10 Mbit/s, 40 ms round trip, 3 starts each | 12.4 to 17.6 s | 5.6 to 7.1 s |
| This PC, not slowed, 4 starts each | 3.1 to 4.1 s | 0.7 s, 1.1 s the first time, when the files are compressed |

## The interface, for what is served behind the door
Pairing knows nothing of what is served. A new surface (docs/design/web-whole-app.md) needs none of it changed:
- `Entrance::admit(conn, head, rest)` looks at each request and answers `Done` (answered or refused there), `File` (a file
  of the bundle; a page only for a paired browser) or `Api(Live)` (a call of a paired browser, from this origin). It is asked
  for every request of a kept connection.
- `Live` is held for as long as the call is served: Remove, or the way closing, cuts its connection. `Live::may(Right)`
  says whether the browser may use the surface: whoever serves it asks, as `proxy.rs` does for `Right::Chats`.
- `Remote::say`, `answer` and `heard` are the words between the app and its pages (`/dp/events`, `/dp/tell`), the same by
  every way.
- A path of the page's own server that is neither under `/dp/` nor in `proxy::API_PREFIXES` is taken for a file, which needs
  no pairing unless it is a page: a new API path must be added to one of the two.
- `Right` holds what a browser may use. A right this version does not know is read as one that gives nothing.

## The whole app's page
Any path under `/app` answers `app.html` of the app's own build (`app_bridge/files.rs`): what follows is the page's own, a
project and a tab. The window's page and the widget's are never served, nor any file but those under `/assets`, `/fonts`
and `/favicon.svg`, by their exact names. A file both builds have is the client's. The chats' page may be framed by this
origin alone (`frame-ancestors 'self'`), as the whole app shows it in a frame of its own. In a dev run the files are those
last built in `dist`.

## The app's socket
`/dp/app`, one WebSocket for each page of the whole app (stage 3a of docs/design/web-whole-app.md). The frames and their
types are in `src/host/wire.ts`: JSON in text frames, told apart by `t`, and terminals in binary ones.

- **Opened** by a paired browser with the right `app`, from this origin, through the door as any call.
- **`hello`** is the first frame of each connection: the wire's version, the page's number, dummyPlane's version, the rights.
- **`call`** names a command and gives its arguments, as the app's own calls do. **`answer`** carries its id and the value,
  or an error `{kind, message}`: the command's own, or the door's for a call it did not run. In any order. A browser has
  32 under way at once, over all its pages; each counts until its work has ended, its page gone or not. The reads that
  keep the PC busy (changes, file lists, conversations, the worktrees' space) run one at a time of each.
- **`event`** passes on one of 15 events, from the hello on. None is kept: after a reconnection the page reads again.
- **`doc`** carries a word between the page and the window, both ways, unread and unkept by Rust. The window gets a page's by
  the event `app-bridge-told`, with its `arrived` and `left`, and speaks by the command `app_bridge_say`. What is in it, the
  snapshots, the sequence numbers and what a page missed are the window's (`src/leader/docs.ts`). Those to one page keep
  their order.
- **`act`** asks the window to do something. Rust reads it into a closed list with typed fields (`app_bridge/acts.rs`),
  names the browser from its cookie, logs the browser and the act without its words, and hands it to the window, which
  says how it went in a `doc`. One that Rust refuses is answered `acted`, with the error. The list, and what each is
  judged by, is in docs/design/web-whole-app.md.
- **Sizes**: a page's frame 1 MB, its `doc`, `act` or `edit` 64 KB. To a page, 16 MB a frame, and 32 MB waiting: a page too slow for that is
  closed, and starts again from a snapshot. A browser's `doc`s, `act`s and `edit`s are passed on at 40 a second and 512 KB a second at most,
  four seconds' worth at once; past that it is read more slowly, and none is lost.
- **Judged at each call**, in this order: the command's group (`groups.rs`; a test fails when a registered command is in
  none), the browser's rights as the list has them now, the arguments, typed for each command (`reads.rs`). A folder or a
  file must be on a drive of this PC and, its links followed, inside a known project or its worktrees (`places.rs`); a
  path of another machine is refused by its text alone, as looking at it would send that machine the Windows login. A
  canvas that works in a folder of its own outside its project is so not read. A setting is read only when its key is on
  the list there: not the agent presets, whose servers may hold secrets, nor what was typed, nor web access's own.
- **Never read from a browser**: a `.git` folder, whose config may hold a token, and files that hold keys by their name
  (`.env`, `.npmrc`, `*.pem`, `.ssh/`…: `studio::is_loose_secret`), committed or not, in files, changes, diffs and lists
  alike; the command of a custom agent. The name is all there is to tell by: a key in a file of another name is read.
- **A repository is judged before git looks at it** (`repos.rs`). Git may find it above the project, in a larger one: a
  browser then has the project's own part. One that says its files are elsewhere (`core.worktree`), or whose git files
  name another machine, is refused. Its history and branches are shown whole.
- **An end says little**, as a browser tells a page nothing of a refused or cut socket (code 1006). The page asks `/dp/me`:
  401, it was removed, so it goes to pair; 200, with its rights, it tries again; no answer, the PC is gone, and it tries
  again: after 250 ms, then from 1 s doubling up to 5 minutes, and at once when it is shown again or the
  network is back. The door's own codes: 1003 neither text nor binary, 1007 not one of these frames, 1009 too long, 1013
  too slow.

## What a browser changes
Fifteen commands (`app_bridge/changes.rs`), sent as a `call`, with the right `app`. Each is judged as a read is, and more strictly:

- It names a **known project**, never a folder. A repository larger than its project is changed at the PC alone.
- **A save says which version it was made from.** An older one is refused, the disk stays as it is, and the page keeps what
  was typed beside what the disk has, for the person to choose. Looking and writing are one step, the window's saves too.
- **A file** is edited, never made. Not from a browser, neither saved nor discarded: the files kept from its reads, and those
  that set up agents or run by themselves (`AtPc`: `SETUP_FOLDERS`, `SETUP_FILES`, `HOOK_TOOLS`, the repository's own hooks
  folder, the files its config includes). The page is told by the same rule. A script that a hook calls from elsewhere, and a CI
  file, are files like any other.
- **Notes, memory and skills** are not written where a folder on the way is a link: they would land among something else.
- **A commit** carries the branch and the changes as they were seen, **a push** the branch, its last commit and the target its
  button named, **a discard** the change its question showed: one that moved since is refused. Hooks run as they do for the
  window's own buttons.
- **A skill** written here waits for the person's yes at the PC, as one an agent wrote. It is copied to another agent's folder
  only as it was approved: OpenCode and Cursor read theirs and ask nobody.
- **Full auto** is turned off, never on.

The window is told of each (`changed`, with the browser's name): it says who did what, with its usual Undo where there is one
(not for a commit, a push, a branch or a discard), and its open editors read again (`src/leader/changed.ts`). A connection cut
meanwhile leaves the page not knowing: it says so, and sends nothing twice. Each browser's Undos are kept apart, 500 of them, and
the log names the file. No two browsers carry one name (`name_apart`).

**An act that waited** (the PC's question about a project's setup, which names the browser; a Land's turn) is done only if its
browser is still paired then (`FromBrowser.stays`). A closed tab's act goes on; a removed browser's is dropped, and the PC says so.

**Settings** are an act, `setting`, which the window does with the setter of its own page. Its keys are a closed list: the theme,
copying selected text, the canvas's two arrange settings and three of the alerts, not Windows' own, which says at the PC that an
agent waits. Whatever widens what an agent or a browser may do
is not on it, nor is a key in doubt.

**The canvas and the boards** are changed by an `edit` (`app_bridge/edits.rs`), with the right `app`: `{t: "edit", id, edit, args}`, 20
kinds, read into a closed list as an act is, which the window makes and answers in a `doc` (`edited`). One that Rust refuses is
answered `acted`, with the error. The log has its kind and the browser, never its words. A stroke too long for 64 KB goes before
it in pieces of 1,000 points, 50 at most, numbers alone. What they are and what each is judged by: docs/design/web-whole-app.md, "Edits".

## Terminals
`watch` names a terminal and gives it a number; its frames follow in binary (`app_bridge/pty.rs`, `src/host/wire.ts`).

- **Watched** by a browser with the right `app`, up to 24 at once for a page and 48 over all its pages. The whole screen first, then what follows, only
  as fast as the page takes it: one that falls behind gets the whole screen again, and holds up nobody. The size is the
  PC's; a page sets none. Remove cuts it at once.
- **Typed into** by a browser with the right `terminals`, asked anew at each frame: keys, a message sent with Enter, the
  agent's own interrupt key. All of it passes the terminal's one gate in Rust (`pty/browsers.rs`). A browser is read at 8 KB
  and 200 frames a second at most, with two seconds' worth at once: Claude goes on working, and no question waits for keys. A text of 64 KB takes six seconds.

On the page (`src/follower/terminal/`):

- **On its card** a terminal that runs is watched, never typed into. The PC sends it only while the card is on the screen, its
  letters at least 5 px high and the page looked at; it is let go a second after.
- **Opened large** (`/app/<project>/<canvas>/<agent>`, which Back closes) it is typed into, where the PC lets a browser.
- **Its size is the PC's.** The letters are fitted to the box, up to 20 px, and nothing resizes it from here.
- **A question that comes as one types**: the PC drops the keys typed under the turn before it and says so again, and the page
  tells that they were not sent: a message whose text went and whose Enter did not still stands in the prompt.
- **A key goes at once or never.** While the gate is shut the page says why, and says of each key that it was not sent. One
  held down through a question types no more until it is pressed again. A text over 64 KB is not pasted at all, as half of
  one would leave the agent waiting for its end; an image is not either.
- **A page that draws too slowly** (2 MB behind) drops what it missed and asks for the whole screen anew.

**The gate is shut** for every browser, and the page says why:

| While | Known by |
|---|---|
| The delete guard's question waits, or one about a change to the person's Claude setup, a sub-agent's too; then until what was allowed has run | Claude's hook, and our add-on, which holds the dialog back until the gate is shut |
| The agent starts, or has left its shell | The add-on says hello, once Claude's own first questions (the folder's trust, project servers, a login) are over; it counts for that process alone |
| Another dialog of Claude's own is open | Claude's record of its session |

- **Only Claude's own process opens it.** The add-on's hello comes over a local connection, and Windows says which process
  is at its other end. The terminal's own Claude, and no other, is given a key, which stays in its memory and the app's. The
  gate opens once the add-on has shown the key, so never before it knows that it was heard; a word lost or late leaves the
  gate shut, and the add-on says hello again before its next question. Older add-ons know no key: browsers watch.
- **A question is over** when the add-on says so with the key, as Claude keeps the call's result, Yes or No, and Claude's
  record no longer has it waiting. A hook or a line of the transcript opens nothing: any program can write either. What
  gives no such sign stays shut until the agent is started again.
- What a browser typed just before a question is given 1.5 s to be read as text before the dialog shows.
- Each key carries the turn it was typed in, and is dropped under another: one held up on the way answers nothing. No turn
  is used twice, by any terminal, and an ordinary question starts a new one: a message's Enter is dropped if one came since
  its text.
- A question of the PC's that the app cannot be told of is refused instead of asked.

| Terminal | A browser |
|---|---|
| Claude Code, with our add-on loaded and a record that says what it waits on (2.1.358 does) | Types, but for the above |
| An older Claude Code | Watches |
| Codex, Gemini | Watches, until the gate has been tried on their real CLIs |
| Any other agent | Watches: when its own first questions are over cannot be told |
| A plain shell, and an agent started in it by hand | Types. dummyPlane asks nothing there, and who types there can run anything |

What it cannot do:
- **A program already running as the person can do anything the person can.** It can type into the console, change Claude's
  memory, or change the files Claude and dummyPlane read. The gate keeps a browser from answering, not such a program: it
  only makes sure that a word at an address, or a line in a file, is not enough.
- Who is at the other end of a connection is asked of Windows. On macOS and Linux nobody is named, and a Claude's terminal
  is only watched there. So it is where Claude's own requests to this PC go through a proxy.
- While a question of the PC's was answered and another dialog of the same Claude is already open, the gate stays shut until
  that one is closed too.
- An ordinary question shows even when the app could not be told of it: a message sent at that very moment may answer it.
- A dialog that Claude opens by itself in mid-session, other than for a call, is known about half a second after it shows.
- An ordinary approval (a command, a file) is a browser's to answer, as in upstream. A command that changes the person's
  Claude setup without naming its folder looks like an ordinary one.
- A person who types at a browser can do there what they can at the PC: `!` before a command in Claude, or a plain shell, runs
  it with no question. The gate keeps an agent's question from being answered elsewhere; it does not make a browser with the
  right `terminals` harmless.

## How upstream does it
Read in its source at v0.1.16 (our engine) and on main of 2026-12-25.

| | upstream 0.1.16 | dummyPlane |
|---|---|---|
| Local network | *Network access* binds `0.0.0.0` and shows one address (`DesktopServerExposure.ts`) | One private address, on the allowed network |
| Tailscale | `serve --bg` on 443, undone at the end (`packages/tailscale`); also plain HTTP on the Tailscale IP | In the foreground, HTTPS alone |
| Link | `<address>/pair#token=<12 characters>` | `<address>/pair#<10 characters>` |
| Code | One use, 5 minutes, kept readable in its database; no limit on wrong tries found | One use, 5 minutes, in memory; limits above |
| QR code | Yes, Project Nayuki's library | Yes, the same author's (`qrcodegen`, MIT) |
| Session | 30 days, `HttpOnly`, `Lax`, `Secure` over HTTPS only | As above, and bound to its way |
| Rights | Scopes; a new device gets the standard set | Rights; a new device gets them all |
| List, remove | Yes | Yes |
| Hosted page | `app.t3.codes/pair?host=…`, needs HTTPS; upstream Connect relays through their cloud | None: nothing leaves the person's networks |

Later versions pass over more virtual adapters, repair a Serve route that went stale, and read forwarded addresses more
strictly.

## Limits
- A terminal's replay is the last 512 KB it wrote, after the modes in force there. A full-screen program that has cleared
  its screen since is shown whole. One that only redrew what changed comes back with the other rows empty until it draws
  them again. To begin the replay at the clear would mend nothing: where there is one, what came before is wiped already,
  and the shell's text behind the program would be lost. The sure fix is a copy of each terminal's screen kept in Rust, by
  a terminal emulator of its own: large, and not made.
- dummyPlane's own guard questions (a recursive delete outside the agent's folder) are answered in the app's window alone.
- Upstream's voice input opens a socket (`/ws/voice`) that the route table refuses, here and in the app's own Chat view.
- The built-in browser is a window of the app's and does not show in the page.
- No IPv6 and no `<name>.local` on the Wi-Fi. When the router gives this PC another address, its devices pair again: a
  cookie belongs to an address.
