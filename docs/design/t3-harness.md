# Bringing T3 Code's agent harness into dummyPlane

Status: plan, nothing built. Written against dummyPlane v0.7.0 and
[pingdotgg/t3code](https://github.com/pingdotgg/t3code) at `cbacaf9f` (13 Dec 2026, MIT).

## The goal

Today dummyPlane does not run agents; it types a command into a shell and watches the result.
Everything it knows comes from the agent CLI's own interface:

| What dummyPlane needs | How it gets it today |
| --- | --- |
| Start an agent | Types `claude …` or `codex …` into a PTY (`pty/shell.rs`) |
| Agent state | Claude HTTP hooks, Codex `notify`, a Gemini extension, an output-timing heuristic for the rest (`agents/activity.rs`) |
| "Ready" and dialogs | Reads the xterm screen (`src/mission/ready.ts`, `src/agents/dialogScreen.ts`) |
| Send an instruction | Bracketed paste into PTY stdin, Enter 30 ms later (`pty/paste.rs`) |
| Answer a permission prompt | The user in the terminal, or a parent agent pressing keys through `answer_dialog` |
| Read another agent | Text of its xterm buffer |
| Conversation history | Not stored. Only 512 KiB of raw terminal bytes per node |
| Usage | Claude's statusline and the CLIs' jsonl files on disk |
| Fleet and Manager | Two more Claude Code or Codex terminals |

T3 Code holds the same things as data. Its server speaks each agent's protocol (Claude Agent SDK,
Codex app-server, ACP), keeps threads, turns, approvals and checkpoints in its own database, and
serves them to clients over a typed WebSocket API. The plan is to put that server under
dummyPlane's canvas, so the app owns the conversation and the terminal becomes one view among
others.

One limit to be clear about: T3 Code still drives the agents installed on the machine, with the
user's own sign-ins. It replaces the terminal scraping, not the agents. dummyPlane would still
need Claude Code or Codex installed.

## Approach

**Run T3 Code's server as a sidecar process. Do not rewrite it.** The server is about 400,000
lines of TypeScript on Node 26, with eleven provider adapters that upstream updates weekly as the
agents change. A Rust port would be out of date before it was finished.

- The Rust backend starts and stops the server with the app, gives it its own data folder, binds
  it to loopback and holds its credential. The existing process-tree cleanup covers it.
- The frontend talks to it through T3's `packages/contracts` (the wire types) and
  `packages/client-runtime` (connection and thread state).
- The canvas, teams, the instruction box, Fleet, kanban, notes, Code Studio, the git window and
  the Rust git code stay dummyPlane's. A new **thread node** sits beside the terminal node.
- T3's source is pinned to a release tag as a git submodule, with a short list of patches. An
  update is a new pin.
- The chat interface is built in dummyPlane's own design system. T3's web app (485,000 lines,
  its own router and component library) is not imported.

## What has to hold, and what PR 1 checks

These are read from T3's source and docs, not yet run:

1. `apps/server` builds to a single executable for Windows x64 and macOS arm64 (`build:exe`).
2. It runs with telemetry off, no T3 Connect and no sign-in, on loopback only.
3. `contracts` and `client-runtime` can be consumed from dummyPlane's Vite build. They are
   source-only packages on Effect, pnpm 12 and Node 26; dummyPlane is on pnpm 10 and Node 22, so
   the toolchain moves up.
4. The installer stays a reasonable size with a Node runtime inside it.

If 3 fails, the fallback is a thin client written against `contracts` alone.

## Promises that change

- **"No telemetry."** T3's server sends usage events to `ingest.t3.codes` by default. The sidecar
  starts with `T3CODE_TELEMETRY_ENABLED=false`, and a test asserts it. This is a release blocker.
- **"Every agent is a real terminal."** No longer true for thread nodes. README, site and
  `docs/features.md` change in the last PR.
- **"Never skips a permission prompt."** Kept. T3 exposes only the permission modes a provider
  enforces itself, and dummyPlane's Ask / Edits / Work map onto them. T3's "Full access" mode is
  not offered.
- **Branding.** T3's licence covers code only. dummyPlane cannot use the T3 Code name or logos
  for the feature; it may say, in plain text, that it is built on T3 Code's source and is not
  affiliated. MIT notices ship in the installer.

## The pull requests

Each one leaves the app working. Thread nodes stay behind a setting until PR 11.

| # | Pull request | What it delivers |
| --- | --- | --- |
| 1 | **Pin and build the server** | Submodule at a release tag, patches for telemetry and cloud, CI builds the executable for both platforms, licence notices. Answers the four checks above. No change to the app. |
| 2 | **Supervise it from Rust** | Start, health check, restart, stop with the app; own data folder; loopback and credential; logs into dummyPlane's log; bundled by Tauri and covered by the updater. |
| 3 | **Connect the frontend** | Workspace packages, one connection, dummyPlane projects mapped to T3 projects. Settings shows each provider's install and sign-in state from the server. |
| 4 | **Thread node** | A new node kind (migration 009) with the message timeline, tool calls, composer and Stop. Claude and Codex first. Survives restart from the server's history. |
| 5 | **States, approvals, questions** | Node states come from the thread. Permission requests and questions are cards on the node. Notifications and the corner widget read the same source. |
| 6 | **Instruction box and teams** | `@all`, groups and agents deliver a turn through the API for thread nodes. Model, effort and permission pickers read provider capabilities. |
| 7 | **Agents talk through the API** | `message_agent`, `read_agent`, `spawn_agent`, `report` work on threads. dummyPlane's MCP server is attached to each thread's session. |
| 8 | **Worktrees, checkpoints, review** | A thread can work in its own worktree. Review reads the thread's checkpoints and diffs; remarks go back as a turn. Restore to a checkpoint. |
| 9 | **Usage from events** | The title-bar limits and the 30-day token view take thread nodes' numbers from provider events. |
| 10 | **Fleet on threads** | Fleet, Manager and team agents can be threads. `mission.rs` keeps the branches, merges and Land. `answer_dialog` becomes an approval call with the same limits. Overnight run included. |
| 11 | **Threads by default** | New agents open as threads. Terminals remain for Shell, custom commands and agents without a provider (Aider, Ollama, Qwen). Existing terminal nodes are kept, with an offer to import their Claude or Codex conversation. |
| 12 | **Remove what threads replaced** | For Claude, Codex and Gemini: hook settings, screen reading, the Codex profile, the Gemini extension, jsonl usage readers. Docs, README and site rewritten. |

PRs 1 to 3 are sequential. After 4, PRs 5 to 9 are largely independent. 10 needs 5 to 8.

## T3 Code features, and where each lands

| T3 Code feature | Plan |
| --- | --- |
| Structured threads, turns, approvals, plan cards | PRs 4 to 6 |
| Providers: Claude, Codex, OpenCode, Cursor, Grok, Kiro, Pi, any ACP agent | Claude and Codex in PR 4; the rest switch on once the node handles their capabilities |
| Change model in mid-thread, hand a task to another provider | PR 6 and 7 |
| Checkpoints, restore, diffs | PR 8 |
| Several accounts per provider | With PR 3; replaces the Claude-only `CLAUDE_CONFIG_DIR` profiles |
| Sub-agents and delegation | PR 7, shown as linked nodes on the canvas |
| Thread import from a CLI's history | PR 11 |
| Commit, push, open a pull request; PR watching | After PR 12. dummyPlane has a git window; Fleet's "never push" rule needs a decision first |
| Workflows and scheduled tasks | After PR 12. A candidate to replace the Manager with code |
| Remote access, phone apps, T3 Connect | Not planned. The phone apps and relay are T3's own service and brand. LAN or Tailscale pairing to the sidecar is possible later |
| In-app browser, voice input, secrets providers, issue trackers | Not planned |

## Decisions needed before PR 1

1. **Sidecar or rewrite.** This plan assumes the sidecar. A Rust rewrite is a different, much
   longer plan.
2. **Terminals stay as a second node kind.** Assumed yes: Shell, custom commands and
   provider-less agents need them.
3. **The Manager.** PR 10 keeps it an agent, on a thread. Replacing it with coded orchestration
   (T3 workflows) is a separate project after PR 12.
4. **Linux.** T3's server supports it; dummyPlane has no Linux build. Out of scope here.

## Risks

- **Upstream moves fast.** The wire contract can change between tags. Pin to releases, and keep
  the patch list short enough to reapply by hand.
- **Two databases.** T3's SQLite holds threads; dummyPlane's holds the canvas. A thread node
  stores only the thread id. Deleting a node and deleting a thread need one defined order.
- **Windows.** dummyPlane is Windows first. T3 supports Windows, but every provider adapter needs
  a pass there before PR 11.
- **Size.** PRs 4, 8 and 10 are each several weeks of work.
