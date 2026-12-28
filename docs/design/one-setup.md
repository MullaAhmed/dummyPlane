# One setup, and the model proxy

Status: 28 Dec 2026. Built on `feat/one-setup`; the proxy's models on `feat/proxy-models`.

A person sets dummyPlane up once. dummyPlane applies it to each tool (Claude Code, Codex, opencode…). Which tool runs is a detail, under Advanced.

## Part 1: one setup

### Where the interface split by tool

| Place | Was | Is |
|---|---|---|
| Agents › Start, Default agent | a list of tools, first in the section | Advanced › New agents run on |
| Agents › Start, Gemini tools | a row for one tool | Advanced, on Gemini's row |
| Agents › Models by level | a tab per tool, four ladders | one ladder, followed by every tool |
| A level's list | grouped by tool, "Codex · GPT…" | one list of models |
| Agents › Sub-agents, Codex deletes | a switch for one tool | Advanced, on Codex's row |
| Claude accounts | reached from the palette only | also Advanced, on Claude's row |
| Fleet types, Fleets run on | a tool, on the page's head | Advanced › Fleets run on |
| A first Fleet | asks which tool | takes the one set, or the first that can |
| A preset, Runs on | in the head | the preset's own Advanced |
| Plugins, Claude or Codex | a switch over the list | one list (`feat/library-page`) |
| Troubleshooting | a list of tools and paths | the same: it is the advanced detail |

A preset still stores its tool as `agent`, a CLI id. Nothing stored is renamed.

### One ladder of models

The setting `agents.modelRouterLevels` keeps its shape: a ladder per tool. What changes is what an absent one means.

- **Claude's ladder is the shared one**, the only one shown under Models.
- **A tool with no rung stored follows it.** A level then opens on the model the shared ladder names, on the tool that has that model, when that tool is on this PC. Work that cannot change tool (a mission's team, a preset's sub-agent, a linked agent) takes the shared rung only when it names the same tool, else the tool's own default. As before, a level the person set that cannot be followed is said; a mere default is not.
- **A tool with a rung stored keeps its own ladder**, as it did: a level left out is that tool's own default. So a saved setup works as before. Advanced says which tools have models of their own, lets them be edited, and has them follow the shared ones again, with an Undo.

### Advanced

A folded group at the end of Settings › Agents, with "New agents run on", "Fleets run on" and a row per tool: installed or not, signed in or not where that can be told without starting it, whether the model proxy serves it, and what is that tool's alone. A tool that cannot do something says so there.

Signed in is read from the presence of the tool's own sign-in, never its content: Claude's `oauthAccount`, Codex's and opencode's `auth.json`. For any other tool nothing is claimed.

## Part 2: the model proxy

One URL, one key, and what it speaks: Anthropic (`/v1/messages`), OpenAI (`/v1/responses`), or both.

### Why a forwarder

The simple way is to put the URL and the key in each agent's environment. An agent runs commands, so it can print its environment: the key would be one careless `env` away from a transcript, a log, or a model's context.

So `agents::model_proxy` listens on 127.0.0.1 and holds the key. An agent gets the forwarder's address and a **pass**: random, made for that terminal or that chat's kit, for this run of the app. The forwarder swaps the pass for the key on its way out.

What this gives, and what it does not:

- The key is in no agent's environment, command line, file, log or prompt.
- A pass is good for model calls only, through this forwarder, while the app runs and the proxy is on. It cannot reach another path of the proxy (`/key/generate`, `/user/info`): the forwarder has a list of allowed calls.
- An agent can spend through the proxy. That is what it is for.
- **It is not a wall against a program that runs as the person.** Windows Credential Manager gives a credential to any program of the same user. The page says so in plain words.

### Rules of the forwarder

- It binds 127.0.0.1, a port of the system's choice. `Host` must be that address (no DNS rebinding), and a request that carries an `Origin` is refused: no web page calls it.
- A request without a known pass is refused, whatever else it carries. A person's own key, sent by a setting of theirs, is dropped and never passed on.
- A connection has 10 seconds to send its whole head. Only one that showed a pass gets longer (2 minutes to send its body, 15 for a silent answer). Those with no pass are counted apart, 64 at most: one more closes the oldest, so that a program that opens many keeps no agent out.
- An agent that leaves ends its call at the proxy, before the answer or in the middle of it.
- An answer with a `content-encoding` nobody asked for is refused: the key could not be looked for in it.
- Allowed: `POST /v1/messages`, `/v1/messages/count_tokens`, `/v1/responses`, `/v1/responses/compact`, `/v1/chat/completions`, `GET /v1/models`, for the way the proxy speaks.
- It follows no redirect: the key would go to another address.
- `https` is required, but for localhost. Localhost is reached directly, never through a system proxy, where the key would travel in clear.
- The URL and the key are kept together in one credential. The URL is not in the settings table, which other code can write: a changed URL would have the key sent elsewhere. A new address asks for the key again.
- The key is taken out of whatever the proxy answers, bodies and headers, since some repeat a refused key in their error.
- Logs hold a status and a path. No URL, header or body.

### How each tool takes it

| Tool | How |
|---|---|
| Claude Code, terminals and chats | the `env` of dummyPlane's own `--settings`: `ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN` (the pass). That file outranks a person's and a project's settings, so an older setup of theirs cannot take the calls elsewhere. `ANTHROPIC_API_KEY` and the `CLAUDE_CODE_USE_*` cloud switches are emptied there |
| Codex | `-c model_provider` and `-c model_providers.dummyplane.*` on its line, with the address; the pass by the variable `env_key` names |
| opencode | `OPENCODE_CONFIG_CONTENT`: the provider's address, its key as `{env:…}`, and that provider alone enabled |
| Gemini, Cursor, Grok Build, Qwen Code, Aider | not served: Gemini speaks neither way, the others were not tried here |
| Ollama | left alone: its models are on this PC |

**A chat's pass.** The engine (t3 0.1.16) hands Claude the whole of its settings on the command line, which any program of the person's can read. So a chat's settings do not hold the pass: `apiKeyHelper` names dummyPlane's bridge (`--model-pass`), which reads it from a file beside them and adds the chat's id. The chats of one kit share that file, and the forwarder takes the pass only with the id of a chat that is open: closed, or gone to its terminal view, its calls stop. What the engine tells its clients of its settings (`server.getSettings`, `server.getConfig`, `subscribeServerConfig`, which a paired browser may read) names the file and holds neither pass nor key. What this does not stop: an agent that reads the file can pose as another open chat of the same kit, and gets no more by it than its own calls. A terminal's pass is in its settings file or its environment, on no command line, and ends with the terminal.

**No network proxy in between.** `NO_PROXY` and `no_proxy` name 127.0.0.1, localhost and ::1 for every tool, after what dummyPlane's environment and, for Claude, the person's and the project's settings name there. Claude's are in the file that stands over a project's settings, and opencode takes no variable from a project's `.env` that it has already. Two things can still take them off, neither a project's: an organisation's managed Claude settings, and the person's own `~/.codex/.env`, which Codex lays over its environment (seen: with a dead proxy and another `NO_PROXY` there, Codex does not get through). A shell profile that sets them does the same for Codex and opencode. The network proxy then sees the pass, never the key.

A chat's settings are read once, when its Claude starts. The proxy being on is part of what names a kit, so that a chat takes it up, or leaves it, at its next turn, as it does when its project's setup changes.

### Its models

While the proxy is on, what dummyPlane offers is what the proxy lists (`GET /v1/models`, `model_proxy/listing.rs`), of any maker: in a chat, a terminal's panel, a preset, Models by level, and the Chat view's own picker (the engine instance's `customModels`). It is read at the start, when the proxy changes, at a Test, and again after 10 minutes. `agent_models` answers it, for Claude Code and Codex, so that a paired browser has it too. While it cannot be read, dummyPlane offers what it offers without a proxy, and says why in Settings.

- **It is asked OpenAI's way first**, whatever the proxy speaks. CLIProxyAPI (8.1.39) answers a call that names Anthropic's version, or comes from Claude Code, with made-up names (`claude-fable-5-dd-los-1.6-tpg` for `gpt-6.1-sol`).
- **A gateway's names have `/`, `:` and `@`** (`team/moonshotai/kimi-k3:free`), so a model's name may too: 128 characters, a letter or digit first (`checked_model`, `MODEL_ID`). Every shell gets it quoted.
- **Codex is never given a Claude model.** A model its own catalog knows keeps the reasoning levels the catalog says; for another none is offered.
- **The levels name what Claude Code calls haiku, sonnet, opus and fable** (`ANTHROPIC_DEFAULT_*_MODEL`), where the person set another maker's model for them. Claude Code uses these for its background work, its own sub-agents, and a start with no model named. Settings says which levels open on a model the proxy does not have.
- **A model Claude Code does not know is held to 200,000 tokens** (`CLAUDE_CODE_MAX_CONTEXT_TOKENS`). It would assume 1M, and a smaller model would refuse a long conversation before it was compacted. A model it knows keeps its own window, and a value of the person's own stays.
- **A new chat nobody chose a model for** starts on the person's model for that level where the proxy lacks the usual one (`startable`). A chat or terminal that has a model the proxy lacks keeps it: the proxy says so, and another is the person's to choose.
- **Off again**, a level on a model only the proxy had goes back to Claude's own for that level, and the answer to the agent says so.

### Never the person's own account

While the proxy is on, an agent whose tool it does not serve **does not start**, and says why. A proxy that is down, or refuses the key, is an error in the agent. An agent that started through the proxy keeps the forwarder's address: turned off, it is refused with words that say to restart it, and it does not go on with the person's account by itself.

Off, nothing is added: settings files, command lines and environments are as before, byte for byte, and so are the kits' names.

A level that sends a sub-agent to a tool the proxy does not serve is set aside, as for a tool that is not installed: the sub-agent opens on its spawner's tool.

What a person starts by hand in a Shell is theirs, and is left alone.

### What an agent opened by another may do

Since every tool follows the shared levels, a Codex or Gemini agent's sub-agent opens on Claude as a rule, as a chat. With no permission set on its opener or its preset, what the opener may do unasked is in its own CLI's settings, which dummyPlane does not read: the chat asks (`modeUnder`), and so does a conversation it opens.

A terminal a level opens on another CLI than its opener's is held to the opener's own limit, by flags that CLI obeys (`mostAcross`, `holdUnderChat`):

| Its opener runs | The child on Codex | The child on Gemini |
|---|---|---|
| with no permission said, or Ask | `-s read-only -a on-request` | `--approval-mode default` |
| Edits | `-s workspace-write -a on-request` | `--approval-mode auto_edit` |
| Work, on Claude (it refuses what it was not given) | as Edits | as Edits |
| Work, on Codex or Gemini (full access) | `-s danger-full-access -a never` | `--approval-mode yolo` |

A CLI that takes no permission is never one a level goes to: the work stays on its opener's, and the answer says so. A child on the same CLI has the same permission and the same settings as its opener.

### Tried

`agents/model_proxy/live.rs` (ignored tests) runs the Claude Code, Codex and opencode of the PC against a stand-in, with a made-up key and with settings of the project's or the person's that name another way, then looks for the key in every file the run made. `a_real_gateway_s_models_are_listed_and_run` runs the three on a CLIProxyAPI that is running (`DP_LIVE_UPSTREAM`), with models of no Claude. A real t3 0.1.16 with no sign-in was run the same way, with a trap where the person's own account would be.
