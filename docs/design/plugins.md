# Plugins page

The user (2026-12-17): "i think we needa plugins page too with plugin managent". Library › Plugins, beside Library ›
Skills: which plugins there are, what each brings, whether it is on in this project, and the ways to turn it on or off,
install, update and remove it, and to add, update and remove a marketplace.

Rules it keeps: dummyPlane never writes in a CLI's home folder itself, every change is the CLI's own command, run on the
user's click and never by an agent. Reading is fine. A name or a description from a marketplace is somebody else's text:
shown as plain text.

## Which CLIs

| CLI | Here | Why |
| --- | --- | --- |
| Claude Code (2.1.351) | everything below | `claude plugin …`, each change with `--json` |
| Codex (0.175.0) | list, install, remove, marketplaces | it has no `enable`, `disable` nor `update` command, its switch is a line of `config.toml`, which dummyPlane does not write: on or off is shown, not switched |
| Gemini CLI, Grok Build | not listed | neither is on this PC: their commands are unverified |

A plugin is one row since 2026-12-26, whichever CLIs have it (`src/plugins/onePlugin.ts`): the same name out of the same
marketplace (its address, however each CLI writes it; else its name). Two that share a name and come from different
places stay two rows: they are different code. The switch, Install, Update and Remove act in every CLI that has a command
for it, each through its own run and its own checks, and a failure names its CLI. Codex cannot be switched: when it
differs, the row and the page say so. "This project only" leaves Codex out, which installs for every project alone.
"Advanced" holds each CLI's version and state, and Remove or Install for one alone. Each CLI is read by itself: a cold `codex plugin list` took 2 min 42 s here (it
fetches its marketplaces), so it never holds the page.

## Commands

Run in the project's folder (none open: the system's temp folder, and only "Every project" is offered), with
`CLAUDE_CONFIG_DIR` set to the active account's profile folder when there is one.

| What | Claude Code | Codex |
| --- | --- | --- |
| List | `plugin list --json --data-size`, `plugin marketplace list --json` | `plugin list --json`, `plugin marketplace list --json` |
| Find | `plugin list --json --available` | `plugin list --json --available` |
| On, off | `plugin enable\|disable --scope local\|user --json -- <id>` | none |
| Install | `plugin install --scope user\|local --json -- <id>` | `plugin add --json -- <id>` |
| Update | `plugin update --scope <its own> --json -- <id>` | none |
| Remove | `plugin uninstall --scope <its own> [--keep-data] --json -- <id>` | `plugin remove --json -- <id>` |
| Marketplaces | `plugin marketplace add\|update\|remove --json -- <source\|name>` | `plugin marketplace add\|upgrade\|remove --json -- <source\|name>` |

What the probes showed (scratch `CLAUDE_CONFIG_DIR` and `CODEX_HOME`, never the user's own):

- `--scope` is always passed. Without it Claude Code picks the scope itself, and turned a plugin off in the project's
  **shared** `.claude/settings.json`.
- A list holds one row per install: the same plugin once per project it was installed for. `enabled` is what holds in the
  folder the list ran in, whatever scope decides.
- `disable` on one already off exits 1 with `alreadyInGoalState`: that is done, not a failure.
- A plugin installed for a project only cannot be switched with `--scope user` (`not_installed_at_scope`).
- Claude Code's own built-in plugins (`…@builtin`) ignore the scope (always the user's) and cannot be removed.
- Removing a marketplace uninstalls every plugin that came from it, with its options, secrets and data.
- One plugin of the 5,986 on offer here installs by running a command its marketplace declares. Without a terminal it is
  refused (`command_source_refused`, the command not run) and `shownCommand` says which: that one goes on in a terminal in plain sight, where Claude Code asks.
- `details` has no JSON: what a plugin brings is read from its folder instead.

## Scopes, in plain words

Two switches, never the word "scope":

- **This project**: what holds here now. Switching it writes `local`: this project, only you.
- **Every project**: your default (`user`). Only for a plugin installed for every project.

Under "This project", where its state comes from: follows every project, set here, or set by the project's shared settings
(`.claude/settings.json`), which no switch and no install of the page writes. Removing a plugin the project shares does
(`uninstall --scope project`), and says so first. Installing asks "Every project" or "This project
only". A terminal's own choice, a preset and a sub-agent's pick still win over both.

## The page

The list on the left: *Add a plugin* at its top, then the plugins in groups (On here, Off here, In other projects, Built
in, the last folded), each row its name and what it brings ("12 skills · 1 server"); *Marketplaces* at its foot. On the
right, one page: a plugin, the search, one found, or the marketplaces. No tabs.

A plugin's page: name and version with Update and Remove, the switches, the description, what it brings by kind with each
item's name, then where it comes from. The page of one found names it, its marketplace and its source over Install: the
click is the consent, and the page says that a plugin runs code on this PC.

A change runs in the background, its button busy, its failure on the page with the CLI's own line and what to do next. It
goes on when the page is left, and a toast says how it ended. One change at a time per CLI: they rewrite the same files.

A running agent keeps the plugins it started with: after a change the page counts those it reaches (this project's, or
every one of that account for a change made for every project), and restarts the idle ones on a click
(`launchRestart.ts`), their conversation kept. One at work is left alone and said.

## Code

- `src-tauri/src/agents/plugins.rs`: the commands' arguments (pure functions, every name checked), the parsing, the search
  over the catalogue, what a plugin brings (the readers of `extensions.rs`). `src-tauri/src/commands/plugins.rs`: the
  three commands, `plugins_list`, `plugins_search`, `plugins_run`.
- `src/plugins/`: `ipc.ts`, `pluginsStore.ts`, `messages.ts`, `PluginsSection.tsx` and its pages.

A name is letters, digits, `.`, `_` and `-`, starting with a letter or a digit. A marketplace's source is `owner/repo`
(with `@ref` or `#ref`), an `https://` or `git@` address without a password in it, or a full folder path; nothing that
starts with `-`. Every value is an argument of its own after `--`, never part of a shell line.

The catalogue (3.6 MB here) stays in Rust for ten minutes or until a change; a search answers 60 at most, names first,
then the most installed.

## Limits

- No update badge: whether a newer version exists is only known by asking (`update` answers "already the latest").
- A plugin's own options (`userConfig`) are not filled in here, secrets above all: the page says some are missing and gives
  the command to type in a session, `/plugin configure <id>`.
- Only agents whose project was opened since dummyPlane started are counted for the restart.
- Once "This project" has been switched, it keeps its own state: Claude Code has no command that makes it follow "Every
  project" again.
- Each change reads the list again before the controls come back: about a second, 3.7 s measured on a busy PC.
- A Codex marketplace added from a folder cannot be updated (`upgrade` takes Git ones only): the page says what Codex says.
- An agent in a Git worktree reads that folder's own `.claude/settings.local.json`: "This project" is the project's folder.
