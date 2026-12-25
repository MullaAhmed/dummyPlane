# Web access

The Chat view in the person's own browser on this PC (2026-12-25; the user: "a similar web enabled UI like T3 Code",
"get started on localhost first"). Settings › Web access turns it on; off by default. The address is
`http://dummyplane.localhost:4680` (4681 to 4689 when that port is in use).

## What it is
The same T3 client the app frames, served a second time by the same proxy (`src-tauri/src/chat_client/proxy.rs`), behind
another door. The engine, the gate (`t3/gate.json`) and the app's judge (`src/engine/clientGate.ts`) are the same, so a
browser can do what the app's own Chat view can, and no more. dummyPlane must be open: it holds the agents and answers
the gate.

| Piece | File |
|---|---|
| The door: pairing, the browsers' secrets, events to the page | `src-tauri/src/chat_client/remote.rs`, `pair.html` |
| On, off, the address | `src-tauri/src/chat_client/web_access.rs` |
| The page's side | `t3/remote.ts`, used by `t3/bridge.ts` |
| What the app tells the pages | `src/webAccess/feed.ts`, `store.ts` |
| Settings | `src/webAccess/WebAccessSection.tsx` |

## Who gets in
Any program and any web page of this PC can call a loopback port, so being there is not enough:
- A browser is paired by a link that carries a code after its `#`: one use, 5 minutes, 5 wrong tries.
- It then holds a secret in an `HttpOnly`, `Secure`, `__Host-` cookie; the PC keeps its SHA-256 only
  (`web-access.json` in the app's data). Not used for 90 days, it pairs again.
- The name is `dummyplane.localhost`, not `localhost`: cookies are kept by name, not by port, so every dev server on
  `localhost` would be sent the secret.
- The Host must be this one (no DNS rebinding). The API takes this origin's calls alone, and a socket or a call that
  changes something must state its origin. The page is never framed.
- Remove cuts what that browser has open at once.

## Limits
- This PC only: the server listens on 127.0.0.1.
- Chats only: no canvas, boards, fleets or terminals.
- dummyPlane's own guard questions (a recursive delete outside the agent's folder) are answered in the app's window alone.
- The built-in browser is a window of the app's and does not show in the page.

## Later: from another device
The door takes any origin, so a phone needs an HTTPS way in and no change to who gets in. `tailscale serve` was
drafted (in the foreground, so the address goes with the app) and left out until it is wanted.
