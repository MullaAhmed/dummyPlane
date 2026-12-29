# The built-in browser (Windows)

Decided 2026-12-23 after the trial in `D:/temp/round-3/native-browser` (RESULTS.md, out/proxyrun.log). Each chat's
browser tabs are native WebView2 views the app makes itself (webview2-com, not Tauri's unstable `add_child`), on child
windows of the main window. Agents drive them over CDP through `CallDevToolsProtocolMethod`: no debugging port.
Windows only, on by default there; macOS and Linux, and the switch off, keep the engine's streamed browser.

## Pieces and owners
| piece | files | contract |
|---|---|---|
| host | `src-tauri/src/browser/{mod,host,cdp,commands}.rs`, registration in `lib.rs` | `src/ipc/nativeBrowser.ts` |
| guard proxy | `src-tauri/src/browser/proxy.rs` | `proxy::start(ProxyConfig) -> ProxyHandle` (below) |
| UI | `src/engine/browser/native*.ts`, `src/chat/beside/browser/*`, the setting | `src/ipc/nativeBrowser.ts` |
| agent tools | `src/mcp/browserTools.ts`, `src/mcp/protocol.ts`, `src/mcp/router.ts` | `src/ipc/nativeBrowser.ts` |
| guard rules, upstream's tools denied | `src-tauri/src/agents/browser_guard.rs`, `engine_tools.rs` (agreed with feat/full-auto first) | |

## Host rules (found in the trial; each one cost a failure there)
- One WebView2 environment for the browser, its own user-data folder (`<app local data>/browser`), never the app's.
  One **named profile per project** (`ControllerOptions.ProfileName` = `p` + 16 hex of a hash of the project folder): sign-ins kept per project.
- Environment arguments: `--proxy-server=http://127.0.0.1:<proxy port> --proxy-bypass-list=<-loopback>` (without
  `<-loopback>` Chromium sends loopback straight, past the proxy; a PAC cannot remove that bypass).
- Settings on every view: `IsWebMessageEnabled=false`, `AreHostObjectsAllowed=false`, `AreDevToolsEnabled=false`,
  `AreDefaultScriptDialogsEnabled=false`, `IsStatusBarEnabled=false`. Every `PermissionRequested` is denied. The
  scrollbar style is Fluent overlay.
- Init script (`AddScriptToExecuteOnDocumentCreated`): on a page whose host is not local, `RTCPeerConnection`,
  `webkitRTCPeerConnection`, `RTCDataChannel`, `RTCIceCandidate` and `RTCSessionDescription` are made undefined
  (WebRTC sends UDP past any proxy; `--force-webrtc-ip-handling-policy` is ignored by WebView2). Limit: calls and screen
  sharing on websites do not work.
- A controller made in a hidden window stays not visible: call `SetIsVisible(true)` whenever it is shown.
- **Never wait (`wait_with_pump`) inside a WebView2 event handler.** New windows: in `NewWindowRequested`, take the
  deferral, create the controller asynchronously, `SetNewWindow` + `Complete` in its completion handler (a nested wait
  deadlocked the UI thread in the trial).
- Modes: `live` (container shown at the rect, `SetIsVisible(true)`), `parked` (shown and visible, but moved outside
  the window's client area: it renders and takes CDP input), `hidden` (container hidden, `SetIsVisible(false)`: ~0 CPU,
  but input and screenshots stall). A tab an agent works in is parked, never hidden. A hidden one gets WebView2's low
  memory target, which gives back 12 to 108 MB; suspending it as well gave nothing more (2026-12-25).
- Pictures: `PrintWindow(container, PW_RENDERFULLCONTENT)` into a 32-bit DIB: 7-9 ms, pixel-exact. Not
  `CapturePreview` / `Page.captureScreenshot` (500-900 ms on a still page).
- Rounded corners of a live view: `SetWindowRgn` on the container.
- The rect is in device pixels of the main webview; the host adds the webview's offset in the window.
- Closing: `Close()` on the controller and destroy the container. Drop the environment once the last view is gone:
  its processes end within 1.5 s.

## Canvas rules (UI)
- On the canvas a tab is live only when the person clicked into it, the zoom is 100 %, and nothing is drawn over it
  (menus, dialogs, drags). Otherwise the node shows its picture. Pan, zoom, a menu or a drag swaps to the picture at once:
  take the picture (PrintWindow), draw it under the view, wait until the host has painted it (≥ 50 ms of frames,
  not a frame count: the screen may run at 240 Hz), then hide the view. Back to live: place and show the view, then
  hide the picture.
- Windows gives no picture of a view it has not composed yet (just shown, or its page just changed). The view leaves the
  screen all the same, parked, over the last picture it had, and each later look (every 120 ms) asks again.
- Positions are snapped to whole device pixels before placing (at 175 % a node fell on half a pixel).
- In the full Chat view the active tab is always live.
- A view nobody looks at and no agent works in is hidden.
- While the guard proxy is down the view is put away and a plain status says it is starting again; a PC whose proxy is
  a PAC script gets a band line saying the browser cannot follow it.

## In the Chat view's chat page
- Upstream's own desktop path cannot be borrowed: `isElectron` is `window.desktopBridge !== undefined` (about 300 places
  switch on it) and its page is an Electron `<webview>`. So one override, `PreviewPanel.tsx` (src/t3-overrides): while
  the app says native is on (`{ dp: "browser", native }`), upstream's right panel keeps its place, width, resize edge and close
  button and holds an empty slot, 8 px right of the edge so the edge stays above the view.
- The page says where the slot is, whether it is shown and whether upstream's menus, dialogs and backdrops, tooltips, the
  command menu or toasts lie over it (`t3/panelSlot.ts`, one message per change). The app takes it as a wish and checks
  it (`src/chat/client/framedBrowserStore.ts`): from the frame's window and origin alone, for the thread the frame shows,
  the rectangle clipped to the frame, at most 120 a second (past that, nothing shows for a second). The app lays its own
  browser (tabs, address bar, native view) over it (`FramedBrowser.tsx`); covered, the picture shows.
- No road opens the engine's tab while native is on: the gate refuses every `preview.*` from the page but close, and opens
  a `preview.open`'s address in the chat's own tab (`src/engine/browser/nativeRoutes.ts`); a chat's engine tabs left from
  before the switch are closed and their addresses opened in ours, once per chat. Agents' `preview_*` tools are refused
  (`engine_tools.rs`) and the chat is told the `browser_*` names.
- Known gap: an upstream pop-up opening over a live view can show under it for a frame or two, until the page's message arrives.

## Rules the guard keeps (after the review of 2026-12-24)
- A name keeps the verdict of its first answer for the proxy's life: local only when every address is on this PC or a
  private network, else public. Only addresses of that verdict are connected to, the very ones judged; an answer with
  none of them is refused. A page's own Origin or Referer is judged by what is already known of its host (an address or
  `localhost` as written, or its name's kept verdict), never by a new lookup.
- Who started a top-level load is said by the host, never guessed from the request: the host marks each load it starts
  itself (`proxy::Starts`), at its `NavigationStarting`, by its exact address, for that one tab and navigation, and each
  hop of its redirects with the address the chain began at; the marks end with the navigation or the tab. A load the
  host was asked to start waits two seconds for its navigation, no more. When marks of several tabs name one address
  at once, the strictest counts: a mark is never lent to another tab's load. The person's own address (typed, Open on
  an offered address, a tab they open, their reload, back and forward) may reach any address; a hop of it reaches this
  PC or a private network only when the chain began there (an address written so, or a name local at its first
  answer): a site on the internet cannot redirect the person's load to a name of this PC, even a name of its own site.
  An agent's guarded open, navigate, reload, back and forward may reach this PC or a private network only at an
  address written so (an IP, `localhost`), its chain too: the guard asked about that address, not about a name that
  turns out to answer here. Every other load, a pop-up's included, is its page's. `Sec-Fetch-Site: none` alone proves
  nothing.
- A request from a page is local when its Origin is local; else when it is `Sec-Fetch-Site: same-origin` (the page is
  the destination's own origin, local by its kept verdict: a local dev page's own `location.reload()`, `history.back()`
  and no-referrer requests); else when its Referer is local. `same-site` is not enough (a public `example.test` and a
  local `lan.example.test` are one site). Refused, each with a line on the guard's page that says why: a page on the
  internet; a page with no origin of its own (`data:`, `blob:`, a sandboxed frame); a request naming no page (a
  no-referrer link to another origin: the person opens it from the bar); a redirect from the internet; an agent's load
  of a name that answers from this PC (it uses the IP or `localhost`). The refusal page asks for nothing more.
- TLS to a local or private address reaches only the host and port a tab was sent to by the person or a guarded agent
  call (`browser_native_open`, `browser_native_navigate`), while the tab is there. One environment serves every
  project's profile, and the proxy cannot tell which profile a connection is from: while a project's tab is on an https
  address of this PC, a page in another project can reach that one host and port.
- A tab the person opened, or took over (clicked into it, or sent it somewhere from the app's bar), is theirs: under
  Full auto nothing on it passes, and without it the guard asks. Every site question carries the guard's marker, so only
  the person answers it, and names the project's signed-in browser.
- A tab id is read exactly as written, by the guard and by the tool alike; an id that is no tab is refused.
- An agent's act is tied to the document the guard judged it on: the host marks each document before its scripts run,
  the guard keeps the origin it judged (`browser_native_judged`), the host refuses a call on a tab now on another origin,
  and the tool checks origin and mark in the page right before it acts; a script runs with the check in the same step.
- The engine's own browser tools are refused in the hook too while the built-in browser is on.
- A process that may use the proxy is known by its id and its start time.
- A navigation that began at a public address and is redirected to this PC or a private network is cancelled by the
  host (`NavigationStarting`, `IsRedirected`). Only the address the person or a guarded call named may be there, and a
  redirect on it may stay there. The host judges an address as it is written (an IP in any form, `localhost`); a name that
  only resolves to this PC is the proxy's to judge.
- Under Full auto an agent's own tabs run in a WebView2 profile of their own, one per project (`rules::agents_profile_name`:
  `a` and the project's hash), made by the host when the hook's own ticket says so (`browser_native_open`). It never holds the
  person's sign-ins, and nothing is copied between the two profiles. A pop-up or new window keeps its opener's profile.
  The person's profile is refused to agents under Full auto outright. Both profiles are in the one environment: the same
  proxy, and the same WebRTC policy, written into each profile's own preferences before its first view starts.
- While the built-in browser is off, nothing starts or drives a tab: a tab that was being made when the switch went off is
  closed as soon as it exists, and `navigate` and `history` refuse.
- The table of names is bounded and evicts nothing for the app's whole run (one proxy, one table, for every profile):
  one registrable domain keeps at most 1,024 names, the table 65,536 in all. The invariant: a name's verdict is given
  only at its first lookup, and only if it was kept then; it never changes and never goes. A name met when its domain's
  share is used up or the table is full is not kept, now or later: it is used while it answers publicly and refused
  whenever it answers locally, so no name turns local and nobody is locked out of public sites. The cost: a local name
  first met after such a flood is refused until the app restarts, and the guard's page says so; an address written as
  an IP or `localhost` is never in the table and still works. Every earlier rule that made room let a page loaded under
  an unkept name get it kept as local later (R10, R12, H9-1).
- One door: every request and tunnel the proxy forwards gets its destination from `Shared::destination`, so no name
  is reached without its one verdict. A name this PC cannot resolve, while the PC's own proxy is chained, goes there
  as public and is kept public at that moment (H10-1: else a later lookup would be its first, and could be local); a
  name kept local with no answer now is never sent to the PC's proxy. The other ways out, read: a WebSocket is a
  CONNECT tunnel (the plain-http `Upgrade` header is never passed on); each plain-http request is a connection of its
  own (`Connection: close`), so a retry or a reused browser connection is judged again; a tunnel stays on the address
  checked when it opened; an address written as an IP or `localhost` is judged as written. A pop-up's pre-check asks
  the same resolver and opens nothing when the lookup fails. IPv6 forms that carry an IPv4 address (mapped, compatible,
  NAT64 `64:ff9b::/96`, 6to4 `2002::/16`) are judged by it; the local-use NAT64 prefix `64:ff9b:1::/48` is local.
- Every agent call of the built-in browser runs only with a ticket its own `PreToolUse` issued for that call id: acts on
  a page (its origin), `browser_navigate` (address and history) and `browser_open`, whose ticket says the profile chosen
  at the hook (the agents' under Full auto). No ticket (a hook late, failed or never heard, the app restarted), a spent
  one or another chat's: refused, and the agent may call again. An agent's open never defaults to the person's profile.
  A ticket for the person's profile is refused when Full auto was switched on since its hook began: the hook's request
  stamps Full auto's switch count before anything decides on it, and the ticket carries that count (no clock is read).
  Each chat holds at most 64 waiting tickets; past them its own oldest goes, never another chat's.
- Under Full auto an agent's `browser_tabs` lists the agents' profile's tabs only; the person's tabs of the chat are
  counted, with no address, title or id, and closing one of them is refused like any other call on it.
- Passkeys, print and payment: a tab an agent opened (either profile) is locked before its first page.
  `agent-locks.js` runs in every document and frame before the page's scripts: `navigator.credentials` refuses every
  call (a container held from before, and another realm's getter, too), `PublicKeyCredential`, `CredentialsContainer`
  and `PaymentRequest` are gone, and `print` does nothing. A frame's window is locked as soon as the page can reach it:
  by `contentWindow`/`contentDocument`, and by `frames[n]` and `window[n]` right after anything that may put a frame in
  the page (the DOM's insertion methods, `innerHTML`, `document.write`, and a MutationObserver behind them). The window
  `window.open` hands back is locked too (`__dpLock`, called by the WebRTC lock's wrapped `open`). Behind it, CDP
  `WebAuthn.enable` (no UI) and a virtual authenticator that verifies no one take every passkey request of the tab's
  target, and each frame and worker of the tab waits (`Target.setAutoAttach`, `waitForDebuggerOnStart`) until it has
  its own; a frame whose steps fail stays waiting, a worker or worklet is let run (it has no `navigator.credentials`).
  One still waiting after 15 s (`rules::FRAME_LOCK_SECONDS`, counted on the UI thread) closes an agent's tab: it is never
  let run without its lock. The host knows a tab's frames from its start (`rules::Frames`), so a person's tab locked late
  has the frames it already had locked too, before the agent's act: the browser does not tell those again. One lock at a
  time goes in, and every call waits until it is whole. If it cannot be (a frame or the tab itself has no answer in the
  same 15 s), the act is refused and
  the lock is taken out again (`undo_lock`): the tab is the person's as before, with what they typed. Meanwhile, and until
  another page is loaded there, agents get nothing of it. What may be left in the page shown, the pane says, with a reload.
  A lock that was whole is never undone, as a script of an agent's may be in the page: a frame that comes later and has no
  answer stays held, agents get nothing more of the page, and the pane says so until another is loaded.
  If any of it cannot be put in place, the tab does not open. The host keeps the authenticator's id: it checks that it
  answers (`WebAuthn.getCredentials`) after each navigation and before every act, script or move of an agent
  (`browser_native_lock`; asked twice before it counts as gone), and closes the tab when it does not. A locked tab is
  closed when its own page, frame or browser process ends; a GPU, utility or helper process that restarts, or a page
  that is only slow to answer, closes nothing. Whenever the app closes a tab by itself, the pane says why.
- The home network (`http://192.168.1.10`, `http://nas.lan`): the browser says that no page asked (`Sec-Fetch-Site: none`)
  only for this PC's own addresses and https, so the guard cannot see that the person typed one. The host says it: the
  person's own load of the top page (typed, chosen, the toolbar's and the keyboard's reload, back and forward, the reload
  after their sign-in, and each hop of a redirect that stayed local) carries a random token in a header, set on the one
  request that follows its `NavigationStarting` (`carry_token`). The proxy takes it off every request; it is good once, for
  that address, a GET, ten seconds. When a frame asks for the same address at the same moment, neither gets one. Agents
  get none, so an agent opens no home-network address itself. **Limit:** a page on localhost counts as local, and a local
  page may link and post to the home network, so an agent in its own tab can still go from a localhost page to a
  home-network address by a link or a form. It was so before the token, which does not widen it. A reload, a step and "Open in a new tab" count as the person's only at an
  address the guard let a page through at (`Starts::passed`), so a page cannot be refused somewhere and wait for a Reload;
  a key counts only when it is down on the keyboard, so not one an agent sends. The guard's refusal stands at the address
  refused, and a script there could name it as its page: the refusal is served with `sandbox` (`REFUSAL_POLICY`), so it has
  no origin and names none, and a load that leaves one in a tab an agent works in is said to be the agent's.
  Limits: a `no-referrer` link inside such a site is refused, and so is a redirect from a name to an IP; the mouse's back
  button is not vouched for.
- A locked tab's pop-up (`window.open`, a link to a new window) is never handed the opener's view: `window.open` answers
  null, and a public web address opens as a fresh tab of the chat, locked before its first page, with no opener. Only
  right after a click or a key in the page, and at most three a minute per tab: the rest are dropped, and the pane says
  how many. The address is the page's choice, so its load is the page's: the proxy's own resolver is asked first (a
  name that answers on this PC or a private network opens nothing), and the load goes with the opener's page as its
  Referer and no mark. A blank address, another scheme or an address of this PC opens nothing. Sign-ins by pop-up
  (OAuth, 3-D Secure) do not finish in such a tab: the pane's line says that pop-ups open as separate tabs.
- In a tab the person opened, an agent's act, script or move (`browser_navigate`, back, forward, reload) first has the
  host lock the tab the same way (`browser_native_lock`): the locks in every document from now on, in the one shown, a
  virtual authenticator on its target and on every frame and worker after it; the agent tools also run the script layer
  in the documents its known frames hold now. The agent does not act if any of it fails. The locks stay for the tab's
  life, so the person's own passkeys fail in it afterwards, and the pane says so in one quiet line ("Passkeys, Windows
  Hello, print and payment are off in this tab because an agent works in it. Pop-ups open as separate tabs, so a
  sign-in in a pop-up does not work here.") with "Open in a new tab", which opens the same page in a new tab of theirs,
  in the same profile. A tab an agent works in on its own (it opened it, or it is in the agents' profile) shows the
  line without that button: its address is the agent's, and a new tab of the person's would load it with their
  sign-ins.
- An address the Chat view's chat page asks to open (`preview.open`), or an engine tab left from before the switch, is
  offered in the pane and loads in the person's profile only when the person clicks Open.
- A page's HTTP sign-in (Basic, Digest, NTLM, Negotiate, a proxy's) never opens the system's prompt
  (`BasicAuthenticationRequested`, without which a tab does not open). In a tab an agent works in, either profile, it is
  cancelled and the agent's call says so. In the person's own tab the person is asked inside the pane: the full origin,
  the project and the chat, user name and password, Cancel, and a warning when it is not https. What they type goes to
  that one request: never kept, logged, or given to an agent, a hook or the page. A site cancelled is not asked again
  in that load; a request still open is cancelled when the tab loads anew or closes. At most four wait at once; past
  them a request is cancelled. The ask says when a part of the page from another site asks. Which tab is whose is the same rule
  as everywhere: an agent opened it and the person did not take it over.
- The Windows account is sent to no site by itself: `--auth-server-allowlist` and `--auth-negotiate-delegate-allowlist`
  name only `dummyplane.invalid` (an empty list, as read in Chromium, counts as none and falls back to the intranet zone), and single sign-on with the
  Windows account is off. Password saving and autofill are off. A client certificate asked in a tab an agent works in is
  cancelled; in the person's tab the browser's own choice stays (a system list, see Known limits).
- The handlers that decide (sign-in, navigation start, the document filter, page dialog, new window, download) run under
  `guarded`: a panic is logged and turned into a refusal, never unwound into WebView2. A failure of the document filter
  stops the tab's navigation.
- A CDP method is `Domain.name`; anything else is refused before it is sent or listened to.

## Picking (`pick.rs`, `picked.rs`, `pick.js`, `pick-component.js`)
The person points at something in a page and gives it to the chat: the button beside "Fit", then a click.
- **Only the person starts one**: `browser_native_pick` is a command of the app's window. It is refused to a paired browser
  (`groups.rs`, DESKTOP), no agent tool leads to it (`pick.reach.test.ts`), and it takes no ticket of the guard's. It opens
  nothing to agents: it stands where "Agents cannot use it in this project" does too.
- The picker is the **browser's own inspect mode** (`Overlay.setInspectMode`), not a script in the page: the browser draws the
  outline and the label, takes the click (the page hears none) and names the node. The page can neither see nor fake one.
- The element is read in an isolated world made for that pick (`pick.js`). React's notes on it stand in the page's own world
  (`pick-component.js`, development builds only): they are the page's word, bounded and checked in `picked.rs`. React 19 tells
  the file, not the line.
- **Never read**: the value of a password, hidden or payment field, in the text or in the HTML. In the picture their places,
  read before and after it is taken, are painted grey. No picture, no pick.
- Everything told to the agent is cut to a length and marked as data, never instructions.
- Refused, and the button says why: a locked tab (an agent's, or the person's own once an agent acted in it), a page that asks
  something, a sign-in, a page that must be reloaded. A navigation, a reload, a dialog, a sign-in or an agent's act cancels.
- Frames of the same site and open shadow roots are looked into (`>>>` in the selector). Another site's frame is a target of its
  own: it gets its own outline for as long as the pick lasts, and is painted grey whole in a picture not picked from inside it.
- A pick is a picture attachment with what was read beside it (`src/engine/picked.ts`), in the one draft both message fields
  share; in the engine it is upstream's own `preview-annotation` record, so upstream's chip shows it. The engine gives the agent
  only the records a link in the words names.
- Limits: closed shadow roots cannot be looked into; on the canvas a pick needs 100 % zoom, as the live view does; upstream's
  notes, regions, drawings and style changes are not there.

## Known limits
- **System prompts in the person's own tab.** A client certificate request still shows Windows' certificate list there,
  and a screen share WebView2's picker. Passkeys there are the person's own, as in any browser, until an agent acts in
  that tab (then they are off in it, and the pane says so). Not run live, by rule.
- **A frame of another site already in a person's tab when an agent first acts there** gets a virtual authenticator at
  once, and the script layer in its document only if the agent tools know the frame; its next document has both. Frames
  that come later get both before their first script. Not yet seen live: the checks A to F and P1 to P4 (pop-ups, a
  name of this PC, a flood, navigation, bfcache, reload, a page process ended, a GPU restart, a hung page, prerender,
  200 frames, a worklet, a later frame) are written for the hidden check and wait for its first start; they make no
  passkey request. Real passkey requests (G) are for a VM, never this PC.
- **The Referer of a pop-up's load** is sent through `NavigateWithWebResourceRequest`; whether WebView2 keeps it is
  checked live (P1). Without it the load has neither Origin nor Referer and counts as public, which refuses a local
  answer all the same.
- **The PC's own proxy, when chained.** The guard's verdict binds its own lookup only: the PC's proxy resolves the
  name again with its own DNS, and on an office network what it reaches behind it (an intranet) is that proxy's
  policy, not the guard's.
- **The guard's port during a restart.** When the proxy's listener fails, it listens again on the same port. In the
  moment between, another program of the same user can take that port; browser requests then reach it instead of the
  proxy (pages fail meanwhile, and the interface is told the guard went down and came up). Not closed.
- **Programs of the same user.** The check of who may use the proxy (the process and its start time, among the browser's
  own processes and their children) is not a boundary against programs the person runs: a program started as a child of
  the browser's own processes counts as one. It gains nothing a local program does not already have.
- **TLS to this PC.** While a tab is on an https address of this PC or a private network that the person or a guarded
  call sent it to, any page in any tab of the environment reaches that one host and port by TLS.

- **NTLM sign-in over plain http does not finish** (seen live, two sites, a made-up name): the browser sends NTLM's first
  message again and again and never the last. Negotiate did not finish either. Basic and Digest do; NTLM over https was not
  tried. The person is asked once, and after the answer is not signed in and not asked again (none came in the seconds the
  check watched); by the code, what stands in the tab is then the site's own refusal page, with no word from the pane.
  Cause, as read and not proven by a changed build: NTLM needs its whole exchange on one connection, and the guard sends
  each plain-http request on one of its own (`Connection: close`). A fix would keep one connection to the server for the
  length of one sign-in, tied to one browser connection, site and pinned address, with every request on it still judged
  alone. No Windows account name was sent, and nothing before the person answered.

## Guard proxy (`proxy.rs`)
```rust
pub struct ProxyConfig { pub app_ports: Arc<RwLock<HashSet<u16>>>, pub tls_local_allowed: Arc<RwLock<HashSet<(String, u16)>>>, pub browser_pids: Arc<RwLock<HashSet<u32>>> }
pub struct ProxyHandle { pub port: u16, /* restarts its listener on failure; drop stops it */ }
pub fn start(config: ProxyConfig) -> std::io::Result<ProxyHandle>;
```
- Only the browser's own processes may use it: each accepted connection's peer port is looked up in the TCP table
  (`GetExtendedTcpTable`), and its process must be one of the browser environment's (`browser_pids`: its browser
  process and its children). Anything else is refused.
- Public destinations go straight through: CONNECT tunnels as they are (HTTP/2 inside, speed kept); plain HTTP
  forwarded with `Connection: close`. If the PC has a manual proxy (WinHTTP / IE setting), public traffic is chained
  through it. If it has a PAC, the proxy says it cannot chain, and the UI tells the person. Auto-detect alone is Windows'
  default and no PAC: the person is told only when the network hands out a script (`detects_script`, off the UI thread).
- Local destinations: loopback, 10/8, 172.16/12, 192.168/16, 169.254/16, 100.64/10, 0.0.0.0, ::1, fc00::/7 and
  fe80::/10, by literal **or by the name resolved by the proxy itself** (pinned: the checked address is the one connected to).
  - The app's own ports (hooks server, chat-client proxy, engine) are always refused.
  - Plain HTTP and ws:// (read inside the CONNECT tunnel) pass only when the page asking is local. That means Origin
    local; else `Sec-Fetch-Site: same-origin`; else a top-level load the host marked as the person's (any address; a
    hop only from a chain begun at this PC) or an agent's (an address of this PC written so); else Referer local.
    Anything else is refused, with why.
  - TLS to a local address cannot be read. It passes only when that host:port is the top-level page of one of the
    profile's views (`tls_local_allowed`, kept by the host from each view's source). This is a written limit: an internet
    page can reach such a server while the person has it open.
- Fails closed: if it cannot listen, pages fail and the UI shows a plain line ("The browser's guard stopped; pages are
  cut off until it restarts"). It keeps counters only: never a log of addresses.

## Agent tools (dummyplane MCP server)
`browser_open`, `browser_navigate`, `browser_snapshot` (accessibility tree with refs), `browser_act`
(click / type / press / scroll / select / hover by ref or point), `browser_evaluate`, `browser_wait_for`,
`browser_screenshot`, `browser_dialog`, `browser_tabs`, `browser_close`, `browser_resize`. They have the same shapes
as upstream's `preview_*`, which are denied to engine chats while the built-in browser is on.
Sites are allowed per site and per project. Scripts (`browser_evaluate`) are always asked (Full auto may answer).
Files and profiles are the person's.
