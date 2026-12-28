import { defineMessages } from "@/i18n";
import { clip } from "@/agents/taskSummary";

/** The texts of the canvas. */
export const canvasMessages = defineMessages(
  {
    saveFailed: "Could not save the canvas",
    imagesNotSaved: "Could not save the canvas images",
    loadFailed: "Could not load this canvas",
    loadNext: "Try again, or open another canvas",
    retryLoad: "Try again",
    loading: "Loading…",
    /** Files dragged over the window or dropped on it (./fileDrop.ts). */
    drop: {
      attach: "Attach to the message",
      noFiles: "Files cannot be dropped here",
      noFilesNext: "Drop them on an agent's chat, or on the empty canvas",
      folder: "Folders cannot be dropped, only files",
      notAdded: (name: string) => `Could not add ${name} to the canvas`,
      notAddedNext: "The canvas takes pictures and Excalidraw drawings. For an agent to read this file, drop it on its chat",
      noDrawings: "There is no drawing in it",
      leftOut: "The drawings were added, not the agents, boards and notes saved with them",
    },
    /** Over an empty canvas: the two ways to start an agent that exist (the ring of a right-click, the palette's functions). */
    empty: {
      type: "Type a task below to start an agent",
      typeOr: "Or right-click the canvas",
      rightClick: "Right-click to start an agent",
      palette: (keys: string) => `Or ${keys}, then type “start”`,
      noAgent: "No coding agent found",
      install: "Install one…",
    },
    /** The ＋ menu's one row for the project's agent presets, and the list beside it. */
    presetsMenu: { row: "Your presets", notFound: (agent: string) => `${agent} is not installed` },
    groupNameLabel: "Group name",
    foldGroup: "Fold the group",
    unfoldGroup: "Unfold the group",
    /** The card of an agent of another canvas, beside the one it is linked to (./overlay/ElsewhereCards.tsx). */
    elsewhere: {
      badge: "Elsewhere",
      card: (name: string, place: string) => (place ? `${name}, linked from ${place}` : `${name}, linked from elsewhere`),
      project: "Another project",
      tab: "Another tab",
      exchange: (from: string, to: string) => `${from} → ${to}`,
      noMessages: "No messages yet",
      openProject: "Open project",
      openTab: "Open tab",
      unlink: "Unlink",
      unlinkNamed: (name: string) => `Unlink ${name}`,
      unlinked: (name: string) => `Unlinked ${name}`,
      undo: "Undo",
      /** Where it stands, when its own state has no word for it (`@/agents/elsewhere/standing`). */
      words: { tabClosed: "Not opened", canvasClosed: "Canvas closed", projectClosed: "Not opened", closed: "Closed", projectGone: "Removed" },
      /** Why a message does not reach it, and what to do. */
      hints: {
        reported: "It has reported, so no message reaches it",
        resting: "It sleeps, and wakes on its own canvas only",
        stopped: "Start it again to message it",
        manager: "It runs a mission now, and answers its team alone",
        tabClosed: "Open its tab once to message it",
        canvasClosed: "Open its canvas again to message it",
        projectClosed: "Open its project once to message it",
        closed: "This agent was closed",
        projectGone: "Its project was removed from dummyPlane",
      },
    },
    /** The finished sub-agents of a group, folded into one line at the bottom of their column. */
    strip: {
      finished: (n: number) => `${n} finished`,
      label: (n: number) => `Finished agents (${n})`,
      open: "Click to show their cards",
      fold: "Click to fold",
    },
    /** The small panel left of the canvas: what a selected drawing or terminal can change. */
    selection: {
      /** A wire between two agents deleted. */
      wireGone: "Unlinked",
      stillGrouped: (group: string) => `Both are still in group ${group} and can message each other`,
      ungroup: "Ungroup",
      stroke: "Stroke",
      background: "Background",
      transparent: "Transparent",
      duplicate: "Duplicate",
      delete: "Delete",
      // In the order of the pen's inks (PEN_COLORS).
      colorNames: ["Ink", "Terracotta", "Olive", "Ochre", "Red", "Sky", "Lavender", "Slate"],
      sloppiness: "Sloppiness",
      sloppinessLevels: { clean: "Clean", sketchy: "Sketchy", rough: "Rough" },
      arrowType: "Arrow type",
      arrowTypes: { sharp: "Sharp", round: "Round", elbow: "Elbow" },
      edit: "Edit",
      editTerminal: (name: string) => `Edit ${name}`,
      thisTerminal: "this terminal",
      thisFleet: "this Fleet",
      closePanel: "Close the panel",
      // The icon button beside the Name field is the registry's Duplicate (menus/CommandIconButton).
      name: "Name",
      /** What the agent is doing now, at the top of the General page. */
      status: "Status",
      step: (index: number, total: number, title: string) => `Step ${index} of ${total}: ${title}`,
      stepsDone: (done: number, total: number) => `${done} of ${total} steps done`,
      // Beside the step's title, over its bar: its place among the steps.
      stepOf: (index: number, total: number) => `${index} of ${total}`,
      lastReport: "Last report",
      tokens: (count: string) => `${count} tokens`,
      context: (percent: number) => `${percent} % context`,
      // Over the settings its agent runs with: a running terminal restarts on a change of them by itself where that
      // loses nothing (canvas/launchRestart.ts), so they are not "the next launch's".
      runsWith: "Runs with",
      folder: "Folder",
      // Under the folder, while the agent runs in another one (started by hand after a `cd`): the lists show that folder's.
      runningFolder: (cli: string, folder: string) => `${cli} is running in ${folder}`,
      // Under that note, unless the folder is fixed: that folder becomes the terminal's, on the conversation Claude runs
      // there; nothing restarts. Then said once (a move says "new conversation"; this one keeps it).
      adoptFolder: (folder: string) => `Make ${folder} this terminal's folder`,
      folderAdopted: (folder: string) => `This terminal's folder is now ${clip(folder, 30)}`,
      folderAdoptedNext: "Its next start resumes that conversation",
      copyPath: "Copy the path",
      pathCopied: "Path copied",
      copyPathFailed: "Could not copy the path",
      changeFolder: "Change…",
      changeFolderLabel: "Change the folder",
      pickFolder: "Working folder",
      pickFolderFailed: "Could not open the folder picker",
      // Under the folder of a fleet or of a mission's agent, which cannot be moved.
      folderFleet: "Missions branch from this project",
      folderMission: "Fixed while its mission runs: this agent works in its own worktree",
      // Under a chat's folder: its thread is the engine's, in the project and worktree it started in.
      folderChat: "A chat stays in the folder it started in",
      // Claude keeps a conversation with the folder it started in (it cannot resume one from another folder): said when it moves.
      folderNewConversation: "New folder, new conversation",
      folderConversationKept: (cli: string) => `${cli} keeps each conversation with its folder`,
      // A running Claude moved back to the folder its process runs in: the conversation that runs is its own again.
      folderBack: (folder: string) => `Back in ${clip(folder, 30)}`,
      folderBackNext: "Its conversation goes on",
      // A running terminal moved: its process stays in the folder it started in until it restarts. Said in a toast
      // that offers the restart (`restartIn`), and at the top of its Folder row (`stillRunningIn`) until then.
      folderMoveRunning: (from: string) => `Still running in ${clip(from, 30)}`,
      folderMoveConversation: (to: string) => `New conversation in ${clip(to, 30)}`,
      stillRunningIn: (from: string) => `Still running in ${from}`,
      restartIn: (to: string) => `Restart in ${clip(to, 30)}`,
      // The same with a profile: its conversations live in the profile's folder.
      accountNewConversation: "New account, new conversation",
      accountConversationKept: "Claude keeps each conversation with its account",
      command: "Command",
      shell: "Shell",
      model: "Model",
      // No `--model`: the model Claude picks itself, named, never a bare "Default". While it runs on that pick, the
      // model its status line reports; else the `model` its settings give (an alias as written), else the plan's.
      ownModel: {
        settings: (model: string) => `${model} · your settings`,
        plan: (model: string) => `${model} · plan default`,
        planOnly: "Your plan's default model",
        // Another CLI: no model chosen, so its own pick; what that is, only its CLI knows.
        cli: (cli: string) => `${cli}'s own model`,
      },
      // Codex's models are read from its CLI when the panel opens: on their way, or why they could not be read.
      modelsLoading: "Reading its models…",
      modelsFailed: (reason: string) => `Could not read its models: ${reason}`,
      // A CLI whose models dummyPlane does not list: the model's name, typed; empty is its own pick.
      modelNameInvalid: "Not a name its CLI takes: letters and digits, with - . _ / : @ [ ] inside (128 at most)",
      // Under the effort of a CLI whose levels belong to its model: none to set until one is chosen, or none for this one.
      effortNeedsModel: "Choose a model: each one takes its own levels",
      effortNoLevels: "This model takes no choice of effort",
      // Under a Codex effort, when its model has Ultra but this session keeps Codex's own sub-agents off (a Fleet, a Manager, or sub-agents opening as terminals): why the slider stops before it.
      ultraOff: "No Ultra here: its own sub-agents are off",
      // Under the model chosen, while the session runs: what its status line says it uses now, maybe after /model.
      runningModel: (model: string) => `Running ${model}`,
      // `--effort`, Claude Code's levels on a slider; its first stop, Auto, gives no flag. With no level chosen here the
      // thumb rests on the level in force, and the line under it says where that one comes from.
      effort: "Effort",
      effortAuto: "Default",
      efforts: { low: "Low", medium: "Medium", high: "High", xhigh: "Extra high", max: "Max", ultra: "Ultra" },
      // Under Auto, when the level in force cannot be told (not running, and its settings name none).
      effortAutoHint: "Your settings, else the model's default",
      /** A chat's model or effort the engine did not take: the chat keeps the one it had. */
      chatModelFailed: "The chat could not change its model",
      // Under a level not chosen here: the one its running session reports, or the one its CLI's settings give its model.
      effortOwn: (cli: string) => `${cli}'s own level`,
      effortFromSettings: (cli: string) => `From your ${cli} settings`,
      // Under the effort, while the session runs at another level than the one shown (after /effort, or until it restarts).
      runningEffort: (effort: string) => `Running at ${effort}`,
      // Claude's output style (`outputStyle` of its settings), for this terminal alone. None chosen: Claude's own
      // settings', named when they give one, else its standard style. The standard one by name overrides them.
      outputStyle: "Output style",
      outputStyleDefault: "Default",
      outputStyleOwn: (style: string) => `${style} · your settings`,
      outputStyleDefaultOver: "Default · over your settings",
      // An installed plugin that is a style by itself (caveman, i-have-adhd): its rules are told to this terminal alone.
      outputStylePlugin: (plugin: string) => `${plugin} · plugin`,
      // Under the choice, when such a plugin is also switched on as a plugin for this terminal (its settings, its Plugins tab).
      outputStylePluginOn: (plugin: string) => `The ${plugin} plugin is also on here: its own hooks apply whatever is chosen. Switch it in Plugins`,
      permission: "Permissions",
      // No `--permission-mode`, `-s` or `--approval-mode`: the CLI asks as the user's own settings say.
      ownSettings: (cli: string) => `${cli}'s settings`,
      // As a mission words them: files are edits, commands are Bash (and the web, subagents); the rest is refused unasked.
      permissions: { ask: "Ask first", edits: "Edit files", work: "Edit and run" },
      // Under the choice; a CLI whose push guard is built (`can(agent, "pushGuard")`) also blocks git push in the session
      // (not a security boundary), and its line then ends with `pushBlocked`. A CLI without the guard never claims it.
      pushBlocked: "git push blocked",
      permissionHelp: {
        ask: "Asks before each edit and command",
        edits: "Asks before a command",
        work: "Commands run unasked; network and accounts open",
      },
      // The same three where a CLI's words differ, by its id: its sandbox, and Ask leaving its own settings in charge.
      permissionHelpBy: {
        codex: {
          ask: "Its own settings decide what it asks",
          edits: "Edits and sandboxed commands go ahead; a commit asks, or fails",
          work: "No sandbox: commands run unasked; network and accounts open",
        },
      } as Record<string, { ask: string; edits: string; work: string }>,
      account: "Account",
      remoteControl: "Remote Control",
      // Beside its box: where Remote Control stands; it applies to a running session at once.
      remoteStates: { on: "On", connecting: "Connecting…", pending: "At the end of its turn", requested: "Requested", nextStart: "At next start" },
      // Beside "Restart now": the running session still has the settings it started with (its folder aside: the Folder row says that one).
      launchChanged: "Running with the settings it started with",
      // Instead, while a change restarts it by itself (canvas/launchRestart.ts): after a quiet moment, when the panel
      // closes (a list's switches), or once its agent has finished the work under way.
      restartSoon: "Restarts with the new settings in a moment",
      restartOnFold: "Restarts with the new settings when this panel closes",
      restartWhenDone: "Restarts with the new settings when it finishes",
      // Its agent started a moment ago: a restart by itself lets it finish starting first.
      restartAfterStart: "Restarts with the new settings once it has started",
      // The restart would not take up its conversation (another account, none it can resume): only the click does it.
      restartStartsAnew: "A restart starts a new conversation",
      // Toasts of that restart: when it happens, and when it waits for the agent's work.
      restartingWith: (name: string) => `Restarting ${clip(name, 40)} with the new settings`,
      restartAfterWork: (name: string) => `New settings apply when ${clip(name, 40)} finishes`,
      tabs: { general: "General", skills: "Skills", plugins: "Plugins", mcp: "MCP", agents: "Sub-agents" },
      // The panel's last line: a fold of what the terminal's CLI does not do, each with its reason or "not yet".
      notOn: {
        title: (cli: string) => `Not on ${cli}`,
        notYet: (cli: string) => `Not yet on ${cli}`,
        features: {
          model: "Model",
          effort: "Effort",
          permission: "Permissions",
          resume: "Resume",
          remote: "Remote Control",
          usage: "Usage",
          extras: "Skills, plugins, MCP servers",
          presets: "Presets",
          deleteGuard: "Delete protection",
        },
      },
      /** What a list holds, inside a sentence. */
      kinds: { skills: "skills", plugins: "plugins", mcp: "MCP servers", agents: "subagents" },
      search: (kind: string) => `Search ${kind}`,
      searchPlaceholder: "Search",
      empty: {
        skills: (folder: string) => `No skills in ${folder} or your Claude folder`,
        plugins: (_folder: string) => "No plugins installed",
        mcp: (folder: string) => `No MCP servers in ${folder} or your Claude settings`,
        agents: (folder: string) => `No sub-agent files in ${folder} or your Claude folder`,
      },
      noMatch: (query: string) => `Nothing matches “${query}”`,
      // Above a list: how many of its items are on for this terminal; while a search narrows it, of the items shown,
      // the ones "Select all" and "Unselect all" switch. Short: it shares a line with both buttons.
      onCount: (on: number, total: number) => `${on} of ${total} on`,
      onCountShown: (on: number, shown: number) => `${shown} shown, ${on} on`,
      selectAll: "Select all",
      unselectAll: "Unselect all",
      listFailed: "Could not read the list",
      listNext: "Check that the folder can be read, then try again",
      retry: "Try again",
      // A Codex terminal's lists (its CLI's folders, its own settings); the list's rows and buttons are the ones above.
      cliSourceHint: "Found by its CLI in its folders",
      cliNoExtras: (kind: string) => `No ${kind} found in this folder`,
      cliExtraOwn: "dummyPlane's own: always on",
      cliExtraPlugin: "Comes with its plugin: switch the plugin",
      cliExtraLocked: "Not switched from here",
      cliExtrasOwn: "Following its CLI's own settings: switch one to choose which are on",
      cliExtrasPicked: "Chosen for this agent: what is left off stays off",
      cliExtrasPreset: "Set by its preset: switch one to choose which are on",
      cliExtrasReset: "Back to its CLI's own settings",
      cliExtrasNextLaunch: "Changes apply when the agent restarts",
      sources: { user: "user", project: "project", local: "local", plugin: "plugin", builtin: "built-in", synced: "claude.ai", app: "dummyPlane" },
      sourceHints: {
        user: "From your Claude folder",
        project: "From the project's files",
        local: "From the project's entry in .claude.json",
        plugin: "From a plugin: on only while the plugin is",
        builtin: "Built into Claude Code",
        synced: "From your claude.ai account, synced by Claude Code",
        app: "dummyPlane's own",
      },
      offInSettings: "Off in your Claude settings",
      offWithPlugin: "Its plugin is off: turn it on in Plugins first",
      // A sub-agent's spawner picked this kind with spawn_agent and left this one out: it has no switch to turn it on.
      leftOutByPick: "Left out by the agent that opened it",
      // Above a list whose kind a sub-agent's spawner picked: what is on follows the pick, the switches act on top of it.
      pickedKind: "Chosen by the agent that opened it: what it left out is off",
      // The same for a terminal started from an agent preset: a fixed set, the switches turn off more on top of it.
      presetKind: "Set by its preset: what the preset leaves out is off",
      // A row its preset leaves out: no switch here turns it on; the preset does (Library, Presets).
      leftOutByPreset: "Not in its preset",
      // Where a row's source would be: a name a preset holds that this folder lacks.
      missingTag: "missing",
      // General, under Runs with: the agent preset the terminal starts from.
      preset: "Preset",
      // Its preset was deleted since: it launches without one, and the choice stands open for another.
      presetDeleted: "Preset deleted: it starts without one",
      presetChooseAnother: "Choose another…",
      // The choices of the Preset row: the repo's presets, and none.
      presetNone: "No preset",
      // Under the choice while its repo has no preset, and the button beside it that makes one (Library, Presets).
      presetNoneYet: (cli: string) => `No ${cli} presets in this project yet`,
      presetNew: "New",
      presetNewLabel: "New preset",
      // Under the preset's name: the switches of the other tabs and the fields above act on top of it, for this terminal.
      presetNote: "Its own settings here act on top of the preset",
      // Under the preset: what its last launch went without.
      presetMissing: (count: number) => `${count} missing`,
      // Beside the preset's name: the Library, on its Presets, where it is edited.
      editPreset: "Edit",
      // A launch setting the terminal leaves to its preset: the preset's value, named as such.
      fromPreset: (value: string) => `${value} · preset`,
      // The effort slider's first stop under a preset that names a level, and the line under that level.
      effortPreset: "Preset",
      effortFromPreset: "From its preset",
      // A sub-agent's row under Runs with: the skills, MCP servers and plugins its spawner picked with spawn_agent.
      extras: "Picked",
      extrasKinds: { skills: "Skills", mcpServers: "MCP servers", plugins: "Plugins" },
      extrasNone: "none",
      // Under the row: a kind it does not show is the CLI's defaults; dummyPlane's own server is always kept.
      extrasNote: "Chosen by the agent that opened it. Kinds not listed follow its own settings. dummyPlane's tools are always on",
      // A plugin's skill: Claude's skill overrides don't reach it, so it has no switch of its own.
      followsPlugin: "Comes with its plugin: switch the plugin in Plugins",
      // dummyPlane's own server has no switch: its tools are how the terminal reports, marks steps and opens agents.
      ownServerAlwaysOn: "dummyPlane's tools: always on",
      // A fleet's session always has dummyPlane's own server: it carries the mission's tools, so it has no switch.
      missionServerAlwaysOn: "The Fleet's mission server is always on",
      // Under each list: what Claude loads that nothing on disk names, so the list can't show it.
      notListed: {
        skills: "Claude Code's bundled skills aren't listed here: they ship inside Claude Code",
        plugins: "Built-in plugins: run /plugin in a terminal",
        mcp: "claude.ai connectors aren't listed here",
        agents: "Claude Code's built-in sub-agents aren't listed here",
      },
      appliesOnRestart: "Changes apply when the agent restarts",
      // Under the lists of the folder Claude runs in, started by hand, instead: a choice is kept on the terminal by name
      // and read at its next launch, in its saved folder. A name that folder lacks changes nothing there, harmlessly.
      liveChoice: (saved: string) => `Saved by name. The next start is in ${saved}: only items of the same name change there`,
      appliesOnRestartFleet: "Changes apply when the Fleet restarts",
      // Beside "Restart now": the running session still has the choices it started with.
      runningOldChoice: "Running with the old choices",
      restartNow: "Restart now",
      // The same line for a chat: its agent takes the changes when it rests, and its conversation stays (canvas/ChatChoicesLine.tsx).
      chatChoices: {
        applies: "Changes apply by themselves once the chat rests. The conversation goes on.",
        atWork: "Applies when it finishes. The conversation goes on.",
        offline: "Applies once the chat is connected. The conversation goes on.",
        soon: "Applies in a moment. The conversation goes on.",
        applying: "Applying the new choices…",
        restarting: "Restarting…",
        done: "Applied. The conversation goes on.",
        refused: "Not applied: the chat says what is missing",
        failed: "Could not apply the new choices",
        again: "Try again",
      },
    },
  },
);
