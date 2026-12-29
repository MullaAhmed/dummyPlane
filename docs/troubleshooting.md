# Troubleshooting


Start with the **Troubleshooting** dialog: Settings, Help (the gear's *Settings*, or `Ctrl+,`), the command palette (`Ctrl+Shift+P`, then type "troubleshooting"), or the link at the bottom of the home screen. It shows dummyPlane's version, the agents it finds and where, Git, Git Bash and the local server, and gives you the diagnostics to copy into a bug report.

## Windows SmartScreen stops the installer

Betas are not code-signed yet. Choose **More info**, then **Run anyway**. The installer only installs for your user (in `%LOCALAPPDATA%\dummyPlane`) and needs no administrator rights. Updates downloaded by dummyPlane itself are signed, and an update whose signature does not match is refused.

## An agent is not found

dummyPlane launches the agent CLIs installed on your PC; it looks for them on Windows' `PATH`.

1. Check that the agent runs in a new PowerShell window: `claude --version` (or `codex`, `gemini`, …).
2. In dummyPlane, click **Check again** (on the home screen, or in the Troubleshooting dialog). It reads Windows' `PATH` again, so an agent installed while dummyPlane runs is found without restarting it.
3. Still not found: `where.exe claude` in PowerShell shows the folder it is in. That folder must be in your user or system `PATH` (Windows settings → "Edit environment variables for your account").

Claude Code is needed for the usage of Claude and, by default, for the Fleet and missions. A Fleet can also run on Codex (*Fleet agent* in Settings, Agents). Claude Code's official installer, in PowerShell: `irm https://claude.ai/install.ps1 | iex` (see [Claude Code's setup page](https://code.claude.com/docs/en/setup)).

### Installing an agent from dummyPlane

*Install*, next to a missing agent, shows the official command and runs it in a visible terminal on the canvas of the open project (open a project first). Read the terminal if it fails: the installer's own message is there, and `Ctrl+C` stops it. Gemini CLI and OpenCode need **npm**: if dummyPlane says it is missing, install [Node.js](https://nodejs.org/), which brings it, then click **Check again**. dummyPlane looks for the new agent for up to 30 minutes after the command starts, and says when it is installed.

## No Windows notification when an agent has a question

The notice at the bottom left of the window always shows while an agent waits. The Windows notification is only sent when dummyPlane's window is not in focus, for the agents of every project whose agents run, and only if **Windows notifications** is on in the settings menu. If it is on and nothing appears, check Windows' notification settings for dummyPlane and that *Focus assist* (Do not disturb) is not hiding them.

## The usage meter shows no figure

It says *Usage* until a figure is known. Click it: the Usage page says what is missing. With *Read what your agents used?* allowed, the limits come from the chat engine, with your first chat. Without it, they come from Claude Code's terminals alone, through a small script run by `bash`: that needs **Git Bash**, which comes with [Git for Windows](https://git-scm.com/download/win). The Troubleshooting dialog says whether Git Bash is found. After installing Git, restart dummyPlane.

## The Tokens view is empty, or says its reading was cut short

The view reads the `.jsonl` logs that Claude Code keeps under `~/.claude/projects` (or under the folder named by `CLAUDE_CONFIG_DIR`), for the last 30 days, in UTC days. It stays empty if Claude Code has not run on this PC, if its folder is somewhere else, or if its history was cleared. For a very large history dummyPlane stops at fixed limits (number of files, bytes read, time) and says the figures are a minimum. Only Claude Code is read; Codex is not supported yet. The view never shows conversation text.

## Code Studio refuses to save

dummyPlane never overwrites what an agent wrote meanwhile. If the file changed on the disk since you opened it, the studio says so and offers **Reload (loses my changes)** or **Overwrite with my version**. If the file was deleted, it offers **Create the file again** or **Close without keeping**, which drops your edits. A project outside a git repository lists its files from the folder itself, up to a limit.

## An agent has disappeared from a group

The group is probably **folded**: only its label shows, with its counters, while its agents keep running. Click the chevron on the label, or *Unfold the group* in its menu. Going to one of its agents from the Agents panel or `Ctrl+P` unfolds it too. A group cannot be folded while its agents are still starting; wait a moment and try again.

## A team preset deploys with a different agent

A preset remembers the agent of each cell. If one is not installed on this PC, dummyPlane puts the default agent in its place and says so. Install the agent (see above) and save the preset again, or deploy it as it is.

## Notes and git

Notes are plain Markdown files in the project's `.dummyplane/notes/`. dummyPlane does not touch the project's `.gitignore`: add `.dummyplane/` to it to keep your notes out of git, or commit them to share them.

## "dummyPlane tools unavailable" on a Fleet

A fleet only starts with dummyPlane's own tools, served by a local server inside dummyPlane; without them it could change your branch, so it does not start. Click **Try again**. If it happens again, the Troubleshooting dialog shows whether the local server runs; restart dummyPlane, and if it goes on, attach the log to a bug report.

## A mission says the repository has no commit

A mission works on git branches, which need a first commit. In the project's folder: `git add -A`, then `git commit -m "First commit"`, and launch the mission again.

## Worktrees or branches of past missions are left behind

A cleanup keeps a worktree it cannot remove without losing something (a terminal open in it, commits on no branch, a merge under way), and every branch whose work is not on your branch yet; older versions also kept every worktree holding an ignored file such as `.env.local`, and freed the fleet all the same. Click **Clean up leftovers** in the fleet's mission panel (or ask the fleet, which calls `clean_up_leftovers`): it lists each `dummyplane/*` worktree and branch and what becomes of it, and acts only when you click *Clean up*. When everything left is kept (only unlanded branches, say), it asks nothing: a notice names each one and why, and they stay until you land them or delete them yourself. Don't delete the folders by hand: git keeps its record of them, and a hand delete takes the ignored files with it. Files a cleanup kept are in `<agents' folder>\.kept\`, one folder per worktree; delete that folder yourself once you have looked. If a cleanup's answer was "dummyPlane is not responding" (before this fix), it went on in the background: wait for its notice, then use *Clean up leftovers* for what it left.

## An overnight run did little, or did more than you wanted

- **Agents stopped early.** Under *Edit files*, the default, edits and simple file commands (`mkdir`, `mv`, `cp`) run unasked, and an agent stops at its first other command until you are back: the morning report shows those tasks as not finished. *Edit files and run commands* avoids that, but agents then run any command unasked, and the network and the accounts logged in on this PC are open to them. Choose it knowingly.
- **Nothing started.** By default the plan waits for your go-ahead: check it in the Fleet's panel and click *Launch the mission*. To start without you, choose *As soon as the plan is ready* under *Start* in the overnight dialog.
- **No tickets.** GitHub issues are read with `gh`, which must be installed and logged in, and only issues with the label you gave are read. `BACKLOG.md` must be at the project's root. Linear needs the Fleet connected to it (*Connect Linear*). Kanban is not a source yet.
- **The run stopped in the night.** The PC stays awake during the mission, but closing the lid or asking for sleep still puts it to sleep.
- **An agent pushed, or acted on GitHub.** The push block is not a security boundary. `git push` and the `gh` commands that reach the remote are denied by rules on the command's text and by a git setting in the terminal: they stop accidents, and an agent running commands can get past them, as a review did with `-c remote.origin.pushurl` and `GIT_CONFIG_COUNT=0`. If that matters, stay with *Files*, or use a repository and accounts you can afford to expose.

## A loop does not send

A loop never writes to an agent that waits for you (a permission dialog included), is stopped or is still starting; such a turn is skipped and does not count. An agent that was closed is ignored, and a loop with no live target switches itself off. Every loop is off again after dummyPlane restarts: switch it on from the loops window (*Manage loops* in the function palette). The pill at the bottom left, or *Loops: stop all*, stops them all.

## A Claude agent uses the wrong account

A terminal keeps the profile it started with; changing the active one in *Claude accounts* only affects the agents you launch afterwards. Close and relaunch the agent, or launch a new one. To sign in to a profile, use its *Log in* button: it opens a visible Claude terminal where you log in (or type `/login`). A profile whose folder is invalid makes the agent refuse to start, with a message, rather than fall back to another account. If you remove a profile, its folder stays on your disk and its old terminals restart with the default account.

## The git window will not commit, discard or push

- During a merge, a rebase, a cherry-pick or a revert, committing and discarding are refused: finish or abort the operation first.
- Discarding refuses a file that changed since the list was read (an agent may have written it meanwhile): refresh and look again.
- *Push* is greyed, with the reason, when HEAD is detached, there is no remote, or several remotes exist and none is called `origin`. It never forces. Git does not prompt in dummyPlane; Windows' credential manager may open its own window after your click. A refused push shows git's message in the window.
- A commit that git refuses (no identity, a hook) shows git's own message, and your commit message stays.

## dummyPlane will not open a second window

dummyPlane runs once, on purpose: two copies would fight over the database and the log. Launching it again brings the open window to the front and restores it if it was minimized. If you cannot find it, check the taskbar and other virtual desktops.

## Where the logs and data are

- Logs: `%LOCALAPPDATA%\dev.dummyplane.app\logs\dummyplane.log`. They never hold a token, a terminal's text or an instruction. **Open the logs folder** in the Troubleshooting dialog or in Settings, Help.
- Data (projects, canvases, terminals' history): `%APPDATA%\dev.dummyplane.app\dummyplane.db`. Before upgrading its database, dummyPlane keeps a copy next to it (`dummyplane.v<N>-backup.db`). **Open the data folder** in the Troubleshooting dialog.

## Going back to an older version

A newer version upgrades the database, and an older one cannot open it after that: it says that the database comes from a newer version, and closes. Nothing is lost, and the newer version opens everything again. From the version after 0.11.0 on, that window also names the copy to go back to; 0.11.0 and older do not, and the steps are the same.

1. Open `%APPDATA%\dev.dummyplane.app` (macOS: `~/Library/Application Support/dev.dummyplane.app`).
2. Move `dummyplane.db` to another folder, with `dummyplane.db-wal` and `dummyplane.db-shm` if they are there. All three together: left behind, the last two would be read into the older database. Keep them: they hold what you made since the upgrade, which is not in the copy.
3. Rename the copy your version can open to `dummyplane.db`: for 0.11.0, `dummyplane.v8-backup.db`.
4. Start dummyPlane again.

## Report a bug

In the Troubleshooting dialog, click **Copy the diagnostics**, then **Report a problem**: it opens a new GitHub issue with your version filled in. Paste the diagnostics and, if you can, attach `dummyplane.log`. The diagnostics hold no token, no project path, and your home folder shows as `~`.

Security problems: please follow [SECURITY.md](../SECURITY.md) instead of opening a public issue.

## Start from scratch

1. Close dummyPlane.
2. Rename `%APPDATA%\dev.dummyplane.app` (for example to `dev.dummyplane.app.old`).
3. Start dummyPlane: it creates an empty database. Your project folders are not touched; add them again from the home screen.

To go back, close dummyPlane and give the folder its name again.

## Uninstall

Windows settings → Apps → Installed apps → dummyPlane → Uninstall. Your data stays in `%APPDATA%\dev.dummyplane.app` unless you tick the uninstaller's box to delete the application data, or delete the folder yourself; your project folders are never touched.
