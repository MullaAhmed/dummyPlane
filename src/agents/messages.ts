import { defineMessages, plural } from "@/i18n";
import { clip } from "@/agents/taskSummary";
import type { ChangeLine } from "./changeLine";

/** "Storm", "Storm and Loki", "Storm, Loki and 2 others": the agents a notice names. */
const whoJoined = (names: readonly string[]) =>
  names.length <= 2 ? names.join(" and ") : `${names[0]}, ${names[1]} and ${plural(names.length - 2, "other", "others")}`;

/**
 * The state table: the one word of each state an agent stands in, read by every surface that names one (the foot and
 * the status pill, the rows, the panel's filters, the group labels and counts, the mission rows, the finish alerts).
 * One exception: the panel's *Done* filter holds every agent at rest, the ready and the stopped too.
 * `ready`: its turn is over and it waits for your next message; `done` only for an agent that reported done. A word that
 * stands inside a line is read lowercase (`inLine`). `src/i18n/wording.test.ts` holds every surface to this table.
 */
export const stateWords = defineMessages({
  working: "Working",
  waiting: "Waiting",
  ready: "Ready",
  blocked: "Blocked",
  failed: "Failed",
  exited: "Exited",
  done: "Done",
});

/** A word of the table inside a line: "2 working", "done". */
export const inLine = (word: string) => word.toLowerCase();

/** Every text of the agents panel and the agent menus the interface shows. */
export const agentsMessages = defineMessages({
    launchFailed: "Could not start the agent",
    launchNext: "Check it is installed and its folder exists",
    fleetFailed: "Could not create the Fleet",
    foldWaiting: "The group is still starting",
    foldWaitingNext: "Fold it once its agents have started",
    settingNotSaved: "Could not save the setting",
    /** A setting already applied on screen, whose saving failed. */
    settingForNow: "It applies until dummyPlane restarts",
    agentFallback: "Agent",
    catalog: {
      customLabel: "Custom",
      ollamaVendor: "local model",
      shellVendor: "default",
      customVendor: "command",
    },
    roles: {
      frontend: "Frontend",
      backend: "Backend",
      testers: "Testers",
      reviewers: "Reviewers",
      design: "Design",
      docs: "Docs",
      security: "Security",
      general: "General",
    },
    pantheons: {
      dc: "DC",
      marvel: "Marvel",
      "throne-of-glass": "Throne of Glass",
      "star-wars": "Star Wars",
      "lord-of-the-rings": "Lord of the Rings",
    },
    // The `waiting` filter and a group's count hold what needs the person: asking, failed or blocked.
    // The `done` filter lists every agent not working nor waiting, the stopped ones too.
    filters: { all: "All", waiting: "Needs you", working: stateWords.working, done: stateWords.done },
    outsideGroup: "No group",
    // A group's label, worst first: "3 · 1 waiting · 1 working". Nobody waiting or working: every member at rest says "ready", else the count at rest.
    summary: {
      waiting: (count: number) => (count === 1 ? "1 needs you" : `${count} need you`),
      working: (count: number) => `${count} ${inLine(stateWords.working)}`,
      ready: (count: number) => `${count} ${inLine(stateWords.ready)}`,
      allReady: inLine(stateWords.ready),
      finished: (count: number) => `${count} finished`,
      agents: (count: number) => plural(count, "agent", "agents"),
      groups: (count: number) => plural(count, "group", "groups"),
    },
    slashHints: {
      effort: "Effort: low, medium, high, xhigh, max, ultracode — also becomes Claude's default",
      model: "Model: haiku, sonnet, opus, fable",
      remoteControl: "Follow the conversation from claude.ai or your phone",
      compact: "Summarize the conversation to free up context",
      clear: "Start over with an empty conversation",
      context: "Context usage",
      usage: "Cost and usage limits",
      fast: "Fast mode",
      status: "Version, model, account",
    },
    // Under a command only some of the CLIs addressed take: who takes it, out of how many.
    slashMark: (takers: readonly string[], of: number) => `${takers.length === 1 ? `${takers[0]} only` : takers.join(", ")} · ${takers.length} of ${of}`,
    targets: {
      all: "@all",
      /** In grey under a Fleet in the `@` list, where an agent shows its group. */
      fleet: "Fleet",
    },
    /** What a parent did in its own sub-agent's terminal (`@/mcp/subAgentTools`): a toast, and a line in the log. */
    parentControl: {
      ran: (parent: string, child: string, command: string): ChangeLine => ({ who: parent, what: child, did: `ran ${command.length > 80 ? `${command.slice(0, 79)}…` : command} there` }),
      answered: (parent: string, child: string, dialog: string, choice: string): ChangeLine => ({ who: parent, what: dialog, did: `answered ${child}: ${choice}` }),
    },
    broadcast: {
      // Who a send left out, a toast each: how many and why in the title, who and what to do under it.
      skipped: (names: readonly string[]) => ({ title: `${plural(names.length, "stopped agent", "stopped agents")} skipped`, description: names.join(", ") }),
      starting: (names: readonly string[]) => ({ title: `${plural(names.length, "starting agent", "starting agents")} skipped`, description: `${names.join(", ")}: try again in a moment` }),
      resumeFailed: (name: string) => `${clip(name, 30)} could not resume`,
      resumeFailedNext: "Its process just stopped",
      waiting: (names: readonly string[]) => ({
        title: `${plural(names.length, "waiting agent", "waiting agents")} skipped`,
        description: `${names.join(", ")}: answer in ${names.length === 1 ? "its terminal" : "their terminals"}`,
      }),
      unsuited: (names: readonly string[]) => ({ title: `${plural(names.length, "plain terminal", "plain terminals")} skipped`, description: `${names.join(", ")}: / commands only go to agents` }),
      // A command of the list that some agent's CLI has no word for: it went to the others.
      without: (command: string, names: readonly string[]) => ({
        title: `${command} not sent to ${names.length === 1 ? clip(names[0], 24) : `${names.length} agents`}`,
        description: names.length === 1 ? "Its CLI has no such command" : `${names.join(", ")}: their CLIs have no such command`,
      }),
      paused: (count: number) => (count === 0 ? "No running agent to pause" : count === 1 ? "1 agent paused" : `${count} agents paused`),
      resumed: (count: number) => (count === 0 ? "No paused agent to resume" : count === 1 ? "1 agent resumed" : `${count} agents resumed`),
    },
    remote: {
      label: "Remote Control",
      on: "Remote Control on",
      connecting: "Remote Control: connecting…",
      pending: "Remote Control at the end of its turn",
      failed: "failed",
      error: (error: string) => `Remote Control: ${error}`,
      /** The toast of a switch that failed; what went wrong goes under it. */
      notChanged: (on: boolean) => `Could not turn ${on ? "on" : "off"} Remote Control`,
      requested: "Remote Control requested",
      nextStart: "Remote Control at next start",
      turnOff: "Turn off Remote Control",
      turnOn: "Turn on Remote Control",
      retry: "Try again",
      copyLink: "Copy the link",
      linkCopied: "Link copied",
      openInBrowser: "Open in the browser",
      consent: "Claude asks for your consent in its terminal",
      notConfirmed: "Claude did not confirm Remote Control",
      draft: "Send or clear the text in Claude's prompt",
      menuNotOpened: "Claude did not open its menu",
      menuUnreadable: "Its menu could not be read",
      disconnectNotConfirmed: "Claude did not confirm the disconnection",
      noClaudeSession: "No Claude conversation here",
      done: (on: boolean) => `Remote Control ${on ? "turned on" : "turned off"}`,
      later: "Remote Control after their turn",
      nextStartFor: "Remote Control at next start",
      failedFor: (name: string, on: boolean) => `Could not turn ${on ? "on" : "off"} Remote Control for ${clip(name, 30)}`,
    },
    /** The list of agents a "Start another agent" opens (./OtherAgentMenu.tsx): only those found on this machine. */
    otherAgentMenu: {
      label: "Start an agent",
      /** When no agent was found (the first look failed or found none), in the list's place. */
      empty: "No agent found",
      /** Names the tool rail's ＋ button by its label (Add to canvas). */
      emptyHint: "Install one from Add to canvas",
    },
    /** The list of agents a group's "Add an agent" opens (./GroupAgentMenu.tsx). */
    groupAgentMenu: { label: "Add an agent to the group" },
    agentMenu: {
      notFound: (binary: string) => `${binary} was not found on this PC`,
      /** The one row after the agents that launch: it opens the ones that are not on this PC, each with its Install. */
      installAnother: "Install another agent",
      /** Under it: which ones, cut at the row's edge. */
      installAnotherHint: (names: readonly string[]) => names.join(", "),
      /** In the hint of an agent whose commands dummyPlane does not read (`DELETES_NOT_BLOCKED`), and under it in the Install list. */
      deletesNotBlocked: "Not guarded: recursive deletes outside the worktree are not blocked",
      /** What the ＋ menu adds, in its sections: the agents, the terminals, the fleet and the boards, then the files. */
      sections: { pinned: "Pinned", agents: "Agents", terminals: "Terminals", boards: "Fleet and boards", files: "Files" },
      markdown: "Markdown",
      markdownHint: "A .md file of the project, rendered",
      /** The app's own plain terminal, by its whole name; "Terminal" where the room is small (the catalog's label). */
      terminal: "dummyPlane terminal",
      /** Under it before the shells are known: what it opens. */
      plainShell: "A terminal without an agent",
      /** Under it: the shells it offers, "PowerShell, Command Prompt, Git Bash". */
      shellChoices: (names: readonly string[]) => names.join(", "),
      /** The row after the agents: the Default agent (`cli`) with its Manager switch on. */
      manager: "Manager",
      managerHint: (cli: string) => `${cli}, runs other agents`,
      managerNeeds: "Needs a default agent that runs sub-agents",
      fleet: "Fleet",
      fleetHint: "Plans a big goal and runs several agents",
      kanban: "Board",
      kanbanHint: "Cards to drag onto an agent",
      placedWhereClicked: "started where you clicked",
      thenClickCanvas: "Click the canvas to place it",
      options: "Options",
      optionsHint: "For the next starts",
      launchCustom: "Start the custom command",
    },
    launchFolder: {
      label: "Folder to start in",
      pickTitle: "Choose the folder to start in",
      change: "Change folder",
      chooseFolder: "Choose a folder",
      newWorktree: "New worktree",
      changeTooltip: "Choose another folder for this canvas's next agents",
      projectFolder: "Project folder",
      backToProject: "Back to the project folder",
      recent: "Recent",
      saveFailed: "Could not save the folder to start in",
    },
    agentRow: {
      /** The row's hint: the agent, and the CLI it runs, which the row itself names in a mixed group only. */
      named: (name: string, cli: string) => `${name} · ${cli}`,
      remoteOn: "Remote Control on",
      center: (name: string) => `Center ${name}`,
      review: (name: string) => `Review of ${name}`,
      pause: (name: string) => `Pause ${name}`,
      resume: (name: string) => `Resume ${name}`,
      close: (name: string) => `Close ${name}`,
    },
    /** An act on an agent of another project, from its row in the Agents panel, that did not go. */
    elsewhereActFailed: (name: string) => `${name} was not reached`,
    panel: {
      title: "Agents",
      views: "Show agents of",
      hereView: "Here",
      projectsView: "Elsewhere",
      noneElsewhere: "No active agent in another project",
      newConsole: "New agent",
      /** The agents of the canvas on screen that finished, closed together after one question. */
      closeFinished: (count: number) => `Close ${count} finished`,
      finishedClosed: (count: number) => (count === 1 ? "1 agent closed" : `${count} agents closed`),
      undoClose: "Undo",
      closeFinishedNone: "Nothing closed: work these agents started may still run",
      newFleet: "New Fleet",
      pauseAll: "Pause all",
      resumeAll: "Resume all",
      /** The two buttons, greyed while no agent could be paused or resumed. */
      nothingToPause: "No agent is working",
      nothingToResume: "No agent is paused",
      moreActions: "More actions",
      foldAll: "Collapse all",
      unfoldAll: "Expand all",
      closePanel: "Close the panel",
      filters: "Show",
      noneInFilter: "No agent in this filter",
      none: "No agent",
      groupMenu: "Group menu",
      outsideMenu: "Names of agents outside groups",
      fleets: "Fleets",
      /** The open project's agents that run. */
      active: (count: number) => `Active ${count}`,
      search: "Search",
      searchAgents: "Search agents and tabs",
      searchProjects: "Search agents and projects",
      closeSearch: "Close the search",
      noMatch: "Nothing matches",
      newAgent: "New agent",
      /** A row of another canvas: where a click goes. */
      goTo: (name: string, where: string) => `${name} · ${where}`,
    },
    command: {
      unknownTarget: (target: string) => `Unknown target: ${target}`,
      remove: (label: string) => `Remove ${label}`,
      /** The chips' list. */
      targets: "Targets",
      /** The list of the images pasted into the field, and the name of each. */
      images: "Images",
      image: (n: number) => `Image ${n}`,
      /** Who the chips send to, read with the field. */
      to: (labels: readonly string[]) => `To ${labels.join(", ")}`,
      send: "Send",
      sendTo: (name: string) => `Send to ${name}`,
      sendsTo: (name: string) => `To ${name}`,
      writeInstruction: "Write an instruction",
      noAgents: "No agent in this target",
      // Beside their keycaps, while the field is empty: what @, / and ↑ do.
      keys: { target: "target", command: "command", history: "history" },
    },
    /** The list of layouts a "Choose a layout" opens (./ArrangeLayoutMenu.tsx); the layouts' names are the Settings'. */
    arrangeMenu: { label: "Arrange as" },
    groupMenu: {
      speciality: "Speciality",
      specialityLabel: "Group speciality",
      specialityCustom: "Your own, then Enter",
      specialityNone: "None",
      names: "Agent names",
      namesHint: "Applies to agents added from now on",
      addAgent: "Add an agent",
      linkFleet: "Link a Fleet",
      /** Its members inside its frame in a layout of the list under it, this once (the Settings' layouts). */
      arrange: "Arrange",
    },
    options: {
      title: "Start options",
      customTitle: "Custom command",
      folder: "Folder",
      browse: "Browse",
      shell: "Shell",
      titleField: "Title",
      automatic: "Automatic",
      command: "Command to run",
      commandHint: "A Custom terminal runs it in its shell when it starts",
      remote: "Remote Control",
      remoteNote: "The next agent opens as a terminal you can reach from the web or your phone",
    },
    link: {
      hint: "Click a group, agent or board, or pick below · Esc to finish",
      agentHint: "Click one, or pick below · Esc to cancel",
      boardHint: "Click an agent or Fleet, or pick below · Esc to cancel",
      kinds: { agent: "Agent", group: "Group", fleet: "Fleet", board: "Board", output: "Output", file: "File", git: "Git", note: "Note" },
      /** What a notice calls a drawing the user linked to an agent (./itemLinks.ts). */
      drawing: "the drawing",
      /** A drawing an agent could not take along: nothing was written. */
      notTaken: "The drawing did not move",
      boardName: (cards: number, repo?: string) => `Board · ${repo ?? `${cards} ${cards === 1 ? "card" : "cards"}`}`,
      linked: "Linked",
      /** An agent's list: this canvas's, then the agents of the project's other tabs and of the other projects. */
      search: "Search agents and projects",
      here: "Here",
      elsewhere: "Elsewhere",
      noneElsewhere: "No agent runs in another tab or project: open one once, and its agents show here",
      noMatch: "No agent or project matches",
      elsewhereFailed: (agent: string) => `Could not link to ${clip(agent, 30)}`,
      elsewhereFailedNext: "Try again while it runs",
      /** What an agent's click on a Fleet says when the wire does not give the agent what it is for (a Fleet it commands, hand_off). */
      fleetAlready: (fleet: string) => `${clip(fleet, 30)} already commands this agent`,
      fleetNotLinked: (fleet: string) => `Could not link to ${clip(fleet, 30)}`,
      fleetNotLinkedNext: "Open its canvas, then link again",
      fleetTeam: (agent: string, fleet: string) => `${clip(agent, 16)} linked to ${clip(fleet, 16)}`,
      fleetTeamNext: "It reports to its mission's Manager until the mission ends",
      fleetSubagent: (agent: string, fleet: string) => `${clip(agent, 16)} is already ${clip(fleet, 16)}'s sub-agent`,
      fleetSubagentNext: "It reports to the Fleet when its work is done",
      /** Two agents, or an agent and what it takes along, linked, each left where it stood: why no group holds them (src/agents/linkGroup.ts). */
      notGrouped: "Linked, not grouped",
      whyNotGrouped: {
        otherGroups: (one: string, other: string) => `Move ${clip(one, 30)} into ${clip(other, 30)}, or the reverse`,
        inTheWay: "Something blocks a group around them",
        family: (agent: string) => `Grouping would split ${clip(agent, 30)} from its sub-agent family`,
        mission: (agent: string) => `${clip(agent, 30)}'s group keeps to its mission`,
        frame: (agent: string) => `${clip(agent, 30)} is inside a hand-drawn frame`,
        missionBoard: (board: string) => `${clip(board, 40)} stays beside its mission's Fleet`,
        missionGroup: (group: string) => `${clip(group, 40)} keeps to its mission's team`,
      },
    },
    /** The ＋ menu's "dummyPlane terminal": which shell it opens. */
    shellPicker: {
      title: "Shell",
      hints: {
        default: "your login shell",
        powershell: "Windows PowerShell",
        pwsh: "pwsh, PowerShell 7 and later",
        cmd: "cmd.exe",
        gitbash: "bash from Git for Windows",
        wsl: "your default Linux distribution",
      },
    },
    ollama: {
      title: "Ollama",
      mode: "Mode",
      codeAgent: "Coding agent",
      chat: "Chat",
      aiderNotFound: "aider not found in PATH",
      reading: "Reading the models…",
      serverDown: "The Ollama server is not responding: open the Ollama app, then try again",
      retry: "Try again",
      noModels: "No model installed: download one below",
      pullLabel: "Download a model",
      pullPlaceholder: "name:tag",
      pull: "Download",
      /** Why Download is greyed: the server it asks is not answering. */
      pullDown: "Waiting for the server",
      pullInvalid: "This is not an Ollama model name",
      pullHint: "The download shows in a terminal on the canvas",
      suggestions: "Suggestions",
      sizeGb: (size: number) => `${size} GB`,
      uses: { code: "code", light: "modest machine", chat: "chat", reasoning: "reasoning", agent: "coding agent" },
      pulled: (model: string) => `Model ready: ${clip(model, 32)}`,
    },
    installList: {
      title: "Install another agent",
      none: "Every agent is installed",
    },
    install: {
      button: "Install",
      installAgent: (label: string) => `Install ${label}`,
      runsIn: (shell: string) => `In ${shell}:`,
      needsNode: "Requires Node.js and npm",
      npmMissing: "npm was not found: install Node.js first, which brings it",
      getNode: "Download Node.js",
      recheck: "Check again",
      officialPage: "Official page",
      run: "Run in a terminal",
      terminalTitle: (label: string) => `Installing ${label}`,
      installed: (label: string) => `${label} is installed`,
      // The installed toast's action: the agent, launched where the view is.
      launch: "Start",
      launchNoCanvas: "Open a canvas first",
      noCanvas: "Open a project first",
      /** The terminal of an install or a model pull did not start; what went wrong goes under it. */
      terminalFailed: "Could not open the install terminal",
    },
    placement: {
      addToGroup: (name: string) => `Click or press Enter to add it to the group ${name} · Esc to cancel`,
      placeFleet: "Click or press Enter to place the Fleet · Esc to cancel",
      placeAgent: "Click or press Enter to place the agent · Esc to cancel",
    },
    arrival: {
      show: "Show",
      mission: (names: readonly string[]) => `${whoJoined(names)} joined the mission`,
      spawn: (names: readonly string[]) => `${whoJoined(names)} joined as ${names.length === 1 ? "a sub-agent" : "sub-agents"}`,
      /** The Decider, opened the first time an autonomous agent needs a decision (`@/autonomy/decider`). */
      decider: (names: readonly string[]) => `${whoJoined(names)} answers for the autonomous agents`,
      /** The quiet line, when they are not on the workspace on screen. */
      where: (workspace: string) => `In ${workspace}`,
      /** The group an agent in no group gathers its sub-agents in (./spawnGroup.ts), named after it. */
      familyGroup: (parent: string) => (parent ? `${parent}'s sub-agents` : "Sub-agents"),
    },
    /**
     * The question a launched agent opens on, before its session (`./firstQuestion`): said in the app's words in the
     * waiting notice, over the CLI's own, which is a vendor's and does not say what it is for. Its choices are the CLI's.
     */
    firstQuestion: {
      trust: (yes?: string, preselected?: string) =>
        yes ? `Asks whether you trust this folder: choose “${yes}”${preselected && preselected !== yes ? ` (“${preselected}” is preselected)` : ""}` : "Asks whether you trust this folder",
      mcp: "Asks you to approve this project's MCP servers",
      login: "Asks you to sign in",
    },
    resumeAll: {
      title: (count: number) => `Resume ${plural(count, "conversation", "conversations")}?`,
      /** Sub-agents that reported: "Resume all" leaves them on their saved screen; their own node still restarts them. */
      stayStopped: (count: number) => `${plural(count, "finished or asleep agent stays", "finished or asleep agents stay")} stopped`,
      yes: "Resume",
      no: "Not now",
    },
  });
