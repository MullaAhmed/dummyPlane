# Grok Build and dummyPlane's tools: the one-time link, not built

Status: settled from Grok Build's open documentation on 9 Dec 2026 (github.com/xai-org/grok-build, `crates/codegen/xai-grok-pager/docs/user-guide`); nothing here has been run, Grok Build is not installed on the build machine. The table (`src/agents/capabilities.json`) holds each cell; this note says how they fit together.

## What the documentation gives, and what it does not

- **No per-launch file for an MCP server.** Servers are configured in `~/.grok/config.toml` (user) or `.grok/config.toml` (a repository, which dummyPlane must not write into). The `GROK_CONFIG` / `GROK_CONFIG_PATH` overlay, the one per-process route, is confined to an allowlist (`models`, `features`, a narrowed `toolset`, the shell environment filters): it drops `mcp_servers`, hooks and rules directories on purpose (05-configuration).
- **But a static entry can read the launch's values.** Grok expands `${VAR}` in a server's `url`, `command`, `args`, `env` and `headers` at load time (07-mcp-servers), and in a hook's `command` and `url` (10-hooks). So one entry, written once, serves every launch: dummyPlane gives each terminal its values in the environment, as it does for Gemini's extension (`gemini_extension::session_env`).
- **Hooks are global and always trusted in `~/.grok/hooks/*.json`.** Events: `UserPromptSubmit`, `Stop`, `Notification` (`idle_prompt`, `permission_prompt`, …), `PreToolUse`, `SessionStart`, `SubagentStart`/`SubagentStop`. An `http` hook POSTs the whole event envelope as JSON to its `url`.
- **A role is `--rules <TEXT>`** (alias `--append-system-prompt`): one line on the command line. There is no per-session file; `[paths] extra_rule_dirs` is read from `config.toml` alone.
- **Its read-only rail is `--sandbox read-only`**, kernel-enforced on Linux (Landlock) and macOS (Seatbelt) and absent on Windows. On Windows `--deny 'Bash' --deny 'Edit' --deny 'Write'` stops Grok's own tools, but deny beats every allow, so dummyPlane's own server cannot be exempted from a deny of MCP tools: a user's MCP server would stay able to write. A Fleet on Grok Build on Windows is therefore not possible.
- **Usage is `grok usage <session-id>`** (JSON, tokens and cost); dummyPlane holds the id.

## The link (what a card would build)

1. **Consent, once, as for Gemini** (`agents/geminiExtension.ts`, Settings > Agents): "Link Grok Build to dummyPlane" writes two things in `~/.grok`: `grok mcp add dummyplane` with `url = "${DUMMYPLANE_MCP_URL}"` and `headers = { Authorization = "Bearer ${DUMMYPLANE_MCP_TOKEN}" }`, and `hooks/dummyplane.json` with `http` hooks whose `url` is `${DUMMYPLANE_HOOK_URL}`. Without a yes, Grok runs without tools.
2. **Per launch:** the terminal's environment carries `DUMMYPLANE_MCP_URL`, `DUMMYPLANE_MCP_TOKEN` and `DUMMYPLANE_HOOK_URL` (its node's route on the local server, the token in it, as Claude's http hooks have it); `AgentHooks.session_env` already exists.
3. **Hook route:** `hooks_server` gains `HookSource::Grok`: `UserPromptSubmit` is working, the `idle_prompt` Notification is idle (not `Stop`, a gate that fires again on each continuation round), `permission_prompt` is waiting (its payload's fields are not documented: the question's text stays the screen reader's, `agents/dialogAnchored.ts`). `SubagentStart`/`SubagentStop` feed the mirrors.
4. **Role:** `--rules` with a short role line for an agent; the long prompts of a Fleet and a Manager do not fit a typed line, so their role waits for a file route Grok does not give per session.
5. **Usage:** at the turn end the hook tells, run `grok usage <id>` and feed the meter (as `gemini_usage.rs` does from the session file).
6. **A Fleet** needs tools, role, readOnly, permission and ready: with 1 to 4 built, Grok Build can carry a Fleet on Linux and macOS (`--sandbox read-only`) once its rail is run (`unverified`, as Gemini's is), and never on Windows.

## What only a real Grok Build can answer

Whether `${VAR}` in a registered server's `url` and `headers` expands from the terminal's environment (and not from Grok's own at install); whether an http hook's `url` expands the same way; what the `permission_prompt` Notification carries; whether `grok mcp add` takes `${…}` literally or expands it when it writes; whether the first-run folder trust blocks a global entry. These are the questions of a spike like AN-24.
