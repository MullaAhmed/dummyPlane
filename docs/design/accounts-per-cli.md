# Accounts for every CLI: design (AN-34), not built

Status: designed 9 Dec 2026, not built. It is the one feature of the agent-neutral plan that cannot be made safe in part: a profile that moves one of a CLI's folders but not the others starts a terminal that cannot find its own files.

## What exists

- One kind of profile, Claude's: `{ id, name, configDir }` in the `accounts` setting (`src-tauri/src/accounts.rs`), the folder being `CLAUDE_CONFIG_DIR`. `active` is the profile new Claude agents start with. A terminal holds `payload.accountId`; the launch sets `configHome` (`nodes/terminal/launch.ts`), the adapter sets the variable. Everything dummyPlane reads of Claude's folder follows that terminal's profile (`claude_account`, `extensions::Places`, `usage/planLimits`).
- Every other CLI has one folder, read at one fixed place:
  - Codex: `codex_profile::codex_home()` (`$CODEX_HOME`, else `~/.codex`) at six sites: the profile written for a launch (`hooks_for`'s Codex arm), the thread check and the usage read at a turn's end (`codex_thread`), the startup sweep and the close (`commands/agents.rs`), and the first-launch check (`commands/pty.rs`). `agents/models.rs` runs `codex debug models`, which reads `CODEX_HOME` from the environment it is started with.
  - Gemini: `gemini_extension::gemini_dir()` and the extension link in `~/.gemini/extensions`, the usage read of `~/.gemini/tmp/<project>/chats`.
  - Grok Build: `~/.grok` (`sessions/`, `config.toml`, `hooks/`), moved by `GROK_HOME`.

## The design

1. **A profile belongs to one CLI.** `Profile` gains `agent` (default `"claude"`: an older profile reads as Claude's), and `Accounts.active` becomes one pointer per CLI (`active` stays Claude's, `activeBy: { codex: id, … }` beside it). `configDir` becomes `home`, serialised under both names for one release. A build older than this one would list a Codex profile as a Claude account: the setting carries a `version: 2` that it ignores and a newer build checks, and the profiles of other CLIs live under their own key (`accounts.byAgent`) so an older build never sees them.
2. **One variable per CLI, set by its adapter from `launch.configHome`:** `CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `GEMINI_CLI_HOME`, `GROK_HOME` (Qwen's `QWEN_HOME` later). The table's `accounts` cell says which CLI has one. `XDG_*` is never used: it would reach every child process, git included.
3. **Every read of a CLI's folder takes the terminal's home**, never the process's: `codex_home()` becomes `codex_home_of(node)`, from a map `node id → home` that `hooks_for` fills at launch (as `claude_json` does for Claude in `hooks_for`). The six Codex sites above, the Gemini usage read and the Grok one each ask the map. A launch whose terminal has no profile uses the default folder, as today.
4. **A home needs what the CLI's one-time registrations put in it.** Codex's profile is written into the terminal's home (`prepare(&home, …)` already takes it); Gemini's extension must be linked in that home (`GEMINI_CLI_HOME` moves `extensions/`), and Grok's MCP entry and hooks file (see grok-link.md) must be written in that `GROK_HOME`. So linking is per profile: the one-time yes is asked once per profile, and a launch on a profile that lacks it says so ("this account is not linked to dummyPlane yet") instead of starting a CLI without tools.
5. **UI.** "Claude accounts" becomes "Accounts", one section per CLI that has the cell and an installed CLI; Aider and Ollama are not listed (keys, not accounts). The Edit panel's Account row, the header's account chip, the palette's account commands and the launch menu's quick actions read the terminal's CLI. "Log in" opens that CLI's terminal with the profile's variable set. A sub-agent inherits its parent's profile only when both run the same CLI (`spawn.ts:265`).

## Why it is not built in this run

- Items 3 and 4 touch the launch path of three CLIs that cannot be run here (Codex, Gemini and Grok Build are not installed), and a mistake in them is silent: a Codex terminal started with `CODEX_HOME` set but its profile written in `~/.codex` fails at `codex -p dummyplane-<id>` with a profile it cannot find, and a Gemini one starts without tools.
- Item 1 is a stored-data change: it needs the migration test and the downgrade note first.

## Order of work

1. `home_of(node)` map and the six Codex sites, with a temp-home test for each (never the real `~/.codex`).
2. The profile's `agent` and the per-CLI `active`, with the migration test.
3. The adapter variables and the per-profile link (Gemini's extension, Grok's registration).
4. The UI sections.
5. A real run with two Codex homes (the user's).
