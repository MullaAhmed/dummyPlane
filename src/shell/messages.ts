import type { ArrangeLayout } from "@/agents/arrangeLayout";
import type { Stopping } from "@/agents/stopsWith";
import { stateWords } from "@/agents/messages";
import { engineMessages } from "@/engine/messages";
import { defineMessages, plural } from "@/i18n";

/** A count of agents at work, as the title bar's count and a tab say it. */
const agentsWorking = (count: number) => `${plural(count, "agent", "agents")} working`;

/** "Robin", "Robin and Flash", "Robin, Flash and Zatanna", "Robin, Flash, Zatanna and 3 more". */
function listed(names: readonly string[]): string {
  const said = names.map((name) => name || "Agent");
  if (said.length > 4) return `${said.slice(0, 3).join(", ")} and ${said.length - 3} more`;
  return said.length < 2 ? (said[0] ?? "") : `${said.slice(0, -1).join(", ")} and ${said[said.length - 1]}`;
}

/** "the board “Sign-in” with its 4 cards", "2 boards with their 7 cards" */
function boardsGone(boards: readonly { title: string; cards: number }[]): string[] {
  if (boards.length === 0) return [];
  const cards = boards.reduce((sum, board) => sum + board.cards, 0);
  const one = boards[0].title ? `the board “${boards[0].title}”` : "1 board";
  if (boards.length === 1) return [cards > 0 ? `${one} with its ${plural(cards, "card", "cards")}` : one];
  return [cards > 0 ? `${boards.length} boards with their ${plural(cards, "card", "cards")}` : `${boards.length} boards`];
}

/** The app shell's texts: title bar, rails, menus, dialogs. */
export const shellMessages = defineMessages(
  {
    loading: "Loading…",
    /** The name of an agent that has none, in a list of names. */
    fallbackAgent: "Agent",
    percent: (n: number) => `${n}%`,
    activityRail: {
      collaborate: { button: "Collaborative canvas, coming soon", title: "Collaborative canvas", soon: "Coming soon" },
      memory: "Memory",
      library: "Library",
      settings: "Settings",
    },
    workingCount: {
      hint: "Agents working",
      // A count's name says its number first, as the count shows it (WCAG 2.5.3 label in name).
      name: agentsWorking,
      // The second figure, shown only when someone does: the Agents panel's "Needs you".
      needHint: "Agents working, and agents that need you",
      withNeed: (working: number, need: number) => `${agentsWorking(working)}, ${need} ${need === 1 ? "needs" : "need"} you`,
    },
    waitingNotice: {
      label: "Agents waiting for your answer",
      question: (name: string) => `${name} is waiting for you`,
      // A Fleet whose panel asks a decision (`@/mission/decisions`): its row's first line; the line under it says what.
      decision: {
        plan: (name: string) => `${name} has a plan for you`,
        changes: (name: string) => `${name} proposes changes`,
        land: (name: string) => `${name} is waiting for you`,
        leftovers: (name: string) => `${name} is waiting for you`,
        gate: (name: string) => `${name} asks to open the next phase`,
        // A team member that reported blocked: its report asks the person (its question is the line under).
        blocked: (name: string) => `${name} is blocked`,
      },
      others: (count: number) => `+ ${plural(count, "more", "more")}`,
    },
    /** The title bar's chip of the agents waiting in projects not on screen (`./WaitingElsewhere`); its rows say as the notice's do. */
    waitingElsewhere: {
      // Its name says its number first, as the chip shows it (WCAG 2.5.3 label in name).
      name: (count: number) => `${count} waiting elsewhere`,
      word: "waiting elsewhere",
      hint: "Agents in other projects waiting for your answer",
      heading: "Waiting in other projects",
      /** A project Rust has not named yet. */
      unknownProject: "Another project",
    },
    /**
     * Every Windows notification (`./waitingAlert`, `./finishAlert`): the agent and its state in the title, one line in
     * the body. Windows already names dummyPlane, with its icon, above them; the in-window finish toast reads the same.
     */
    notification: {
      title: (name: string, state: string) => `${name} · ${state}`,
      /** The body of one about an agent of a project not on screen: its project first, so a long line never cuts it off. */
      elsewhere: (project: string, line: string) => `${project} · ${line}`,
      waiting: stateWords.waiting,
      /** A blocked member's wait says what its report says, not Waiting: "Aquaman · Blocked". */
      blocked: stateWords.blocked,
      /** A turn that ended on a question to the person (`./askedAlert`): "Robin · Asks you", its first words under it. */
      asks: "Asks you",
      /**
       * The line when the agent's words say nothing to show. Otherwise a notification says the question's first words,
       * never a command, a secret or a whole message (`./waitingAlert` noticeLine, `@/agents/asksPerson` askedWords).
       */
      question: "Has a question for you",
      /** A Fleet's decision, in fixed lines too: no mission's name, branch or folder on the lock screen. */
      decision: {
        plan: "Has a plan for your go-ahead",
        changes: "Proposes changes to the waiting tasks",
        land: "Asks to land its mission",
        leftovers: "Asks to clean up leftovers",
        gate: "Waits for you to open its next phase",
        blocked: "Reported blocked and needs your answer",
      },
    },
    /** A main agent finished (`@/shell/finishAlert`): a report, a mission's end, or a turn after real work. */
    finishAlert: {
      // The table's words: a report says its own, a turn that ended without one leaves the agent Ready.
      states: { done: stateWords.done, blocked: stateWords.blocked, failed: stateWords.failed, finished: stateWords.ready, interrupted: engineMessages.states.interrupted },
      /** Work cut off, and not by the person: who did it, or nobody. */
      cut: {
        guard: "dummyPlane stopped it: the safety check missed a step",
        agent: "Another agent stopped it before it was done",
        app: "dummyPlane stopped it before it was done",
        nobody: "Its work was cut off before it was done",
      },
      /** A turn that ended without a report: nothing it said to show. */
      turnOver: "Ready for your next message",
      /** A mission ended without a summary. */
      missionOver: "Mission finished",
      show: "Show",
    },
    /** Every toast's own (`@/shell/AppToaster`, `@/lib/errorToast`): the close of one that stays, and an error's own words, shown on demand. */
    toasts: { dismiss: "Dismiss", details: "Details", hideDetails: "Hide" },
    /** A Kanban board whose cards are all in its Done column (`@/shell/boardDoneAlert`). */
    boardDoneAlert: {
      title: "Board done",
      finished: (count: number) => (count === 1 ? "Its one card finished" : `All ${count} cards finished`),
      show: "Show",
      /** The board's name in a "gone" message, when it has none of its own. */
      board: "the board",
    },
    closeAgent: {
      fallbackName: "this agent",
      /** "Close N finished" of the Agents list: every one is at rest, its work done. */
      finished: (names: string[], kept: string[]) =>
        `Finished: ${names.join(", ")}. ${names.length === 1 ? "The conversation is" : "Their conversations are"} kept, under “Open a conversation…”.` +
        (kept.length > 0 ? ` Left open, since work ${kept.length === 1 ? "it" : "they"} started may still run: ${kept.join(", ")}` : ""),
      several: (names: string[]) => `These agents are still running; closing them stops them: ${names.join(", ")}`,
      inMission: (name: string) =>
        `${name} is leading a mission in progress. Closing it stops it; its agents keep going, but nobody will read their reports. The mission's worktrees and branches stay on disk.`,
      fleet: (name: string) => `${name} is still running. Closing it stops it.`,
      agent: (name: string) => `${name} is still running. Closing it stops it.`,
      /** A chat: its conversation stays with the engine, and "Open a conversation…" brings it back. */
      chatWorking: (name: string) => `${name} is working: closing it stops the work. The conversation is kept, under “Open a conversation…”.`,
      chatReady: (name: string) => `The conversation is kept, under “Open a conversation…”. Anything ${name} left running, such as a dev server, stops.`,
      agentWorking: (name: string) => `${name} is working. Closing it stops it.`,
      agentReady: (name: string) => `${name} is ready. Closing it stops it.`,
      fleetWorking: (name: string) => `${name} is working. Closing it stops it.`,
      fleetReady: (name: string) => `${name} is ready. Closing it stops it.`,
      stopped: (name: string) => `${name} is stopped`,
      /** Deleted with running ones, in one selection: named after them. */
      stoppedToo: (names: string[]) => (names.length === 1 ? `${names[0]} is stopped, and closes too.` : `These are stopped, and close too: ${names.join(", ")}.`),
      others: (things: string[]) => `Also deleted: ${things.join(", ")}.`,
      things: {
        note: (n: number) => (n === 1 ? "1 note" : `${n} notes`),
        kanban: (n: number) => (n === 1 ? "1 board" : `${n} boards`),
        git: (n: number) => (n === 1 ? "1 repository card" : `${n} repository cards`),
        file: (n: number) => (n === 1 ? "1 file card" : `${n} file cards`),
        subagent: (n: number) => (n === 1 ? "1 sub-agent card" : `${n} sub-agent cards`),
        output: (n: number) => (n === 1 ? "1 output" : `${n} outputs`),
        browser: (n: number) => (n === 1 ? "1 browser" : `${n} browsers`),
        group: (n: number) => (n === 1 ? "1 group frame" : `${n} group frames`),
        link: (n: number) => (n === 1 ? "1 link" : `${n} links`),
        drawing: (n: number) => (n === 1 ? "1 drawing" : `${n} drawings`),
      },
      alsoChildren: (names: string[]) => `Also close the sub-agents it opened: ${names.join(", ")}`,
      titleOne: (name: string) => `Close ${name}?`,
      titleMany: (count: number) => `Close ${count} agents?`,
      cancel: "Cancel",
      confirmFleet: "Close the Fleet",
      confirmOne: "Close the agent",
      confirmMany: "Close the agents",
    },
    closeGroup: {
      title: (name: string | undefined) => (name ? `Close the group ${name}?` : "Close this group?"),
      description: (names: string[]) => `These agents are still running; closing the group stops them: ${names.join(", ")}`,
      cancel: "Cancel",
      confirm: "Close the group",
    },
    commandBar: {
      // Short: the field's keys show as keycaps beside it while it is empty.
      placeholder: "Message agents",
      placeholderTo: (name: string) => `Message ${name}`,
      emptyHint: "Select agents or type @",
      /** On a canvas with no agent: a line starts one. */
      placeholderStart: "Type a task to start an agent",
      startHint: "Press Enter to start an agent on this",
      // The first-use tip: the empty field's placeholder, until the first send.
      tip: 'Try "@all run the tests"',
    },
    crash: {
      part: "This part of the interface hit an error",
      /** The next step, under what failed: the error's own words come last, below the actions. */
      partNext: "The rest still works: try this part again",
      retry: "Try again",
      openLogs: "Open the logs folder",
      app: "The interface hit an error",
      agentsKeepRunning: "Your agents keep running: reloading the interface finds them again",
      reload: "Reload the interface",
    },
    /** The start-up error screen: what failed, then the ways out. */
    statusScreen: { next: "Try again; if it keeps failing, the logs say why", tryAgain: "Try again", openLogs: "Open the logs folder", troubleshooting: "Troubleshooting…" },
    modeExit: { zen: "Leave zen mode", reading: "Leave reading mode" },
    /** The open project's row holds Close: its visible word, its name ("Close the project"), and what the row is called. */
    projectPicker: { project: "Project", allProjects: "All projects…", add: "Add a project…", working: agentsWorking, openFailed: "Could not open the project", folderMissing: "Folder not found" },
    searchField: { project: "Search for a project", inProject: (name: string) => `Search in ${name}`, shortcut: "Ctrl+P" },
    settings: {
      theme: "Theme",
      palettes: { calm: "Calm and Playful", expressive: "Dark and Expressive" },
      system: "System",
      light: "Light (Ivory)",
      dark: "Dark (Clay)",
      scene: "Scene",
      nativeNotifications: "Windows notifications",
      followWaiting: "Go to agents that ask",
      finishAlerts: "Alert when an agent finishes",
      cornerWidget: "Corner widget while minimized",
      autoArrange: "Auto-arrange",
      arrangeLayout: "Arrange layout",
      arrangeLayouts: {
        grid: "Grid",
        row: "One row",
        column: "One column",
        "columns-2": "2 columns",
        "columns-3": "3 columns",
        "columns-4": "4 columns",
        tree: "Tree",
      } satisfies Record<ArrangeLayout, string>,
      subagentTerminals: "Sub-agents as terminals",
      codexGuard: "Check deletes in Codex terminals",
      maxSpawned: "Sub-agents at once",
      // On, a finished sub-agent shrunk to its card stops its process a minute later; an expand or new work resumes it.
      stopFinished: "Stop finished agents",
      stopIdle: "Stop agents with nothing to do",
      // On, an agent's terminal and all it starts (builds, tests, servers) run below normal priority; a plain Shell never does.
      lowPriority: "Run agents at low priority",
      // On, every agent's sub-agents, hand_off tasks and mission agents take the model of their level; a node's switch set off still vetoes it.
      modelRouter: "Model router",
      // One noun, the tab's: a workspace (the palette says the same: commands/catalog/messages.ts).
      exportScene: "Export the canvas…",
      importScene: "Import a canvas…",
      exportPng: "Export as image…",
      autoUpdates: "Check automatically",
      checkUpdates: "Check now",
      openLogs: "Open the logs folder",
      troubleshoot: "Troubleshooting…",
    },
    /** "Models by level", under the Model router on the Settings page: what each level picks, on Claude and on the CLIs the user maps. */
    modelLevels: {
      title: "Models by level",
      /** Over the shared rows. */
      claudeNote: "Every tool follows these. The defaults are Haiku, Sonnet, Opus, Fable",
      /** In a list of models: that level is left to the tool. */
      ownDefault: (tool: string) => `${tool}'s default`,
      /** A level's list, for a screen reader: the level, and the tool whose own list it is. */
      levelPick: (level: string) => `Model for the ${level} level`,
      levelPickOwn: (tool: string, level: string) => `${tool}'s model for the ${level} level`,
      /** A model of a tool no longer found on this PC, kept while a level names it: the router falls back meanwhile. */
      notInstalled: (model: string, tool: string) => `${model}, ${tool} not installed`,
      /** A model saved for a level that its CLI no longer lists: kept, to be seen; the router falls back meanwhile. */
      unlisted: (model: string) => `${model}, no longer listed`,
      /** Claude's: a model the person's proxy does not have, and one only a proxy has, while it is off. */
      notOnProxy: (model: string) => `${model}, not on your proxy`,
      needsProxy: (model: string) => `${model}, needs your proxy`,
      /** A proxy's model that more than one tool can run: which one this choice is. */
      onTool: (model: string, tool: string) => `${model} on ${tool}`,
      /** Under a level's name: the work an agent rates at that level. */
      levelHints: { faible: "Lookups and mechanical changes", moyen: "Most work", eleve: "Hard design and debugging", extreme: "Only the hardest problems" },
      // The global switch, just above, is off: no level picks anything until a node's switch is turned on.
      off: "The model router is off: a level picks a model only under a terminal or a Fleet whose switch is on",
      level: "Level",
      levels: { faible: "Low", moyen: "Medium", eleve: "High", extreme: "Extreme" },
      empty: "Its own",
      modelFor: (cli: string, level: string) => `${cli} model for the ${level} level`,
      // Under the table, in danger, for a field whose model was refused: which one, in the field's own name.
      notKept: (cli: string, level: string) => `Could not keep ${cli}'s model for the ${level} level`,
      // Under the fields, once one was refused: what a field may hold; the one outlined in red was not kept.
      format: "Not a model name: letters, digits and - . _ / : @ [ ], 128 at most, never a Claude model",
    },
    troubleshoot: {
      title: "Troubleshooting",
      description: "What dummyPlane sees on this PC, and where to go from there",
      loading: "Checking…",
      failed: "Could not run the diagnostics",
      failedNext: "Check again, or report the problem if it keeps failing",
      agents: "Agents",
      notFound: "not found",
      gitMissing: "Missions and the git chip need it",
      gitBashMissing: "Claude's usage meter needs it: without it, the meter never shows",
      server: "Local server",
      running: "running",
      stopped: "stopped",
      serverDown: "Agent states and the Fleet's tools depend on it: restart dummyPlane, and if it goes on, attach the log to your report",
      checkAgain: "Check again",
      copy: "Copy the diagnostics",
      copied: "Diagnostics copied",
      copiedNext: "Paste them into your report",
      copyFailed: "Could not copy the diagnostics",
      openLogs: "Open the logs folder",
      openData: "Open the data folder",
      guide: "Troubleshooting guide",
      report: "Report a problem",
    },
    scene: {
      exportFailed: "Could not export the scene",
      importFailed: "Could not import the scene",
      excalidrawScene: "Excalidraw scene",
      pngImage: "PNG image",
    },
    toolRail: {
      selection: "Select (V)",
      hand: "Hand (H)",
      text: "Text (T)",
      eraser: "Eraser (E)",
      image: "Image",
      launchAgent: "Add to canvas",
      fitView: "Fit the view",
    },
    pen: {
      button: "Pen (P)",
      color: "Color",
      width: "Width",
      widthN: (w: number) => `Width ${w}`,
      custom: "Custom color",
      colors: ["Ink", "Terracotta", "Olive", "Ochre", "Red", "Sky", "Lavender", "Slate"],
    },
    shapes: {
      title: "Shapes",
      rectangle: "Rectangle",
      ellipse: "Ellipse",
      diamond: "Diamond",
      line: "Line",
      arrow: "Arrow",
      frame: "Frame",
    },
    update: {
      chip: (version: string) => `Version ${version} available`,
      willStop: (names: string[]) => `${names.join(", ")} ${names.length === 1 ? "stops" : "stop"} now and ${names.length === 1 ? "resumes" : "resume"} after the restart`,
      willClose: "dummyPlane will close during the installation, then restart",
      later: "Later",
      install: "Install and restart",
      downloading: (percent: number | null) => (percent === null ? "Downloading…" : `Downloading… ${percent}%`),
      installing: "Installing…",
      /** Read out once per stage, not at every percent. */
      downloadingStatus: "Downloading the update",
      installingStatus: "Installing the update: dummyPlane will restart",
      failed: "The update failed",
    },
    window: {
      minimize: "Minimize",
      maximize: "Maximize",
      restore: "Restore",
      close: "Close dummyPlane",
      minimizeFailed: "Could not minimize the window",
      restoreFailed: "Could not restore the window",
      maximizeFailed: "Could not maximize the window",
      closeFailed: "Could not close the window",
    },
    zoom: { out: "Zoom out", in: "Zoom in", reset: "Back to 100%" },
    tabs: {
      closeCanvas: "Close the canvas",
      close: "Close",
      /** An output shown large in a tab: closing it leaves the output on its canvas. */
      closeOutput: "Close the tab",
      rename: "Rename",
      /** The rename field's name: it takes focus with the old name selected, and says what it edits. */
      nameField: "Canvas name",
      moveLeft: "Move left",
      moveRight: "Move right",
      /** Why a greyed row is: said in its hint, never left to be guessed. */
      alreadyFirst: "Already the first tab",
      alreadyLast: "Already the last tab",
      onlyCanvas: "The project's only canvas",
      folder: "Folder…",
      useProjectFolder: "Use the project folder",
      folderOf: (path: string) => `Works in ${path}`,
      delete: "Delete…",
      closedCanvases: "Closed canvases",
      allClosed: "All closed canvases…",
      /** "+" and its menu: every kind a tab can hold. */
      newTab: "Open a tab",
      newCanvas: "Canvas",
      newCanvasIn: "Canvas in a folder…",
      newCode: "Code",
      newMemory: "Memory",
      newLibrary: "Library",
      newSettings: "Settings",
      /** After a row whose tab is one per project and open already: the row goes to it. */
      alreadyOpen: "Open",
      /** The menu of every tab, there while some are out of sight: its figure is how many. */
      allTabs: (hidden: number) => `All tabs, ${hidden} out of sight`,
      workingAgents: agentsWorking,
      /** The row's name, a navigation landmark. */
      row: "Tabs",
      /** A tab's name: what it shows, in words ("Backend, in api, 2 agents working"); a bare badge digit says nothing. */
      tabName: (name: string, folder: string | null, working: number) =>
        [name, folder === null ? null : `in ${folder}`, working > 0 ? agentsWorking(working) : null].filter((part) => part !== null).join(", "),
      renameFailed: "Could not rename the canvas",
      deleteFailed: "Could not delete the canvas",
      closeFailed: "Could not close the tab",
      reopenFailed: "Could not open the canvas again",
      createFailed: "Could not create the canvas",
      folderFailed: "Could not change the canvas's folder",
    },
    removeWorkspace: {
      title: (name: string) => `Delete “${name}” for good?`,
      /** What goes, who stops, what stays. `closed`: it is closed already, so closing it is no other way. */
      description: (lost: { boards: readonly { title: string; cards: number }[]; notes: number; chats: number }, stopped: readonly string[], closed: boolean) => {
        const gone = [...boardsGone(lost.boards), ...(lost.notes > 0 ? [plural(lost.notes, "note", "notes")] : []), "the drawings"].join(", ");
        const stops = stopped.length > 0 ? `. ${listed(stopped)} ${stopped.length === 1 ? "stops" : "stop"}` : "";
        const kept = lost.chats > 0 ? `Kept: the ${lost.chats === 1 ? "chat" : `${lost.chats} chats`}, under “Open a conversation…”` : "";
        const instead = closed ? "" : `To keep ${lost.chats > 0 ? "the rest too" : "it all"}, close the canvas instead`;
        const last = [kept, instead].filter(Boolean).join(". ");
        return `Gone: ${gone} and the layout${stops}.${last ? `\n\n${last}.` : ""}`;
      },
      ok: "Delete for good",
      cancel: "Cancel",
    },
    closeCanvas: {
      title: (name: string) => `Close “${name}”?`,
      description: (stopping: Stopping) => {
        const { working, waiting, behind, typed, consoles, missions, loops } = stopping;
        const quoted = (names: readonly string[]) => listed(names.map((name) => `“${name}”`));
        const said = [
          working.length > 0 && `${listed(working)} ${working.length === 1 ? "is working and stops" : "are working and stop"}`,
          waiting.length > 0 && `${listed(waiting)} ${waiting.length === 1 ? "waits" : "wait"} for your answer and ${waiting.length === 1 ? "stops" : "stop"}${working.length > 0 ? " too" : ""}`,
          behind.length > 0 && `What ${listed(behind)} started may still run, and stops`,
          consoles.length > 0 && `${listed(consoles)} ${consoles.length === 1 ? "stops" : "stop"}, with what runs there`,
          missions.length > 0 && `The ${missions.length === 1 ? "mission" : "missions"} ${quoted(missions)} ${missions.length === 1 ? "pauses" : "pause"} until you start the Fleet again`,
          loops.length > 0 && `The ${loops.length === 1 ? "loop" : "loops"} ${quoted(loops)} ${loops.length === 1 ? "stops" : "stop"}`,
          typed.length > 0 && `What you typed to ${listed(typed)} and did not send is lost`,
        ].filter(Boolean);
        return `${said.join(". ")}.\n\n${typed.length > 0 ? "Everything else is kept" : "Nothing is deleted"}. Open the canvas again from the tab bar’s + whenever you like.`;
      },
      ok: "Close the canvas",
      cancel: "Cancel",
      closed: (name: string) => `“${name}” is closed`,
      undo: "Undo",
      notSaved: "The canvas stays open",
      notSavedNext: "Its last changes could not be saved yet. Try again in a moment",
    },
    /** The closed canvases: the + menu, the search, their window. */
    closed: {
      title: "Closed canvases",
      description: "Everything on them is kept. Pick one to open it again.",
      search: "Search by canvas or agent",
      none: "No closed canvas",
      noMatch: "No closed canvas matches",
      delete: (name: string) => `Delete ${name}`,
      yesterday: "yesterday",
      when: (when: string) => `Closed ${when}`,
      holds: (agents: number, consoles: number, boards: number, notes: number) => {
        const parts = [
          agents > 0 && plural(agents, "agent", "agents"),
          consoles > 0 && plural(consoles, "console", "consoles"),
          boards > 0 && plural(boards, "board", "boards"),
          notes > 0 && plural(notes, "note", "notes"),
        ].filter(Boolean);
        return parts.length > 0 ? parts.join(", ") : "drawings only";
      },
      names: listed,
    },
    projectView: { loadFailed: "Could not load the tabs", retry: "Try again" },
    usage: {
      /** `source` is the CLI the figures come from: "Claude". */
      title: (source: string) => `${source} usage`,
      titleWithLimits: (source: string) => `Usage of your ${source} plan · click for details`,
      titleWithoutLimits: (source: string) => `What the ${source} agents used · click for details`,
      noLimits: (source: string) => `${source} has not sent its plan limits`,
      session: "Session",
      week: "Week",
      resumes: (clock: string) => ` · resets at ${clock}`,
      limitsTitle: "Plan limits",
      session5h: "Session (5 h)",
      weekAll: "Week (all models)",
      weekFable: "Week (Fable)",
      weekModel: (label: string) => `Week (${label})`,
      notSent: "not provided",
      notSentHint: "Not reported by Claude: run /usage",
      /** A Codex plan window by its length: "5 hours", "Week", "30 days", else its own length. */
      windowOf: (minutes: number) =>
        minutes === 10080 ? "Week" : minutes % 1440 === 0 ? `${minutes / 1440} days` : minutes % 60 === 0 ? `${minutes / 60} hours` : `${minutes} min`,
      /** `source` is the CLI, `plan` its plan's name when it says one. */
      planTitle: (source: string, plan: string | null) => (plan ? `${source} plan limits · ${plan}` : `${source} plan limits`),
      /** A CLI that shows tokens and no plan windows. */
      cliTokens: (source: string) => `${source} tokens`,
      threadsTokens: "Tokens this run",
      sessionsTitle: (count: number) => `dummyPlane agents since it opened · ${count}`,
      closedSession: "Closed agent",
      totalCost: "Total cost",
      apiTime: "API time",
      wallTime: "Elapsed time",
      code: "Code",
      co2: "CO₂ (estimate)",
      co2Hint: "Estimate · order of magnitude",
      /** The estimate's source, in its hint. */
      co2Source: "claude-carbon factors (Jegham et al. 2025)",
      byModel: "By model",
      tokens: (input: string, output: string) => `${input} in · ${output} out`,
      cache: "Prompt cache",
      cold: "cold",
      warm: (ratioPercent: number | null, until: string | null) =>
        `warm${ratioPercent !== null ? ` · ${ratioPercent}%` : ""}${until ? ` · until ${until}` : ""}`,
      footnote: "From each Claude agent's status line",
      tokensLink: "Tokens over 30 days",
      tokensBack: "Usage",
      tokensTitle: "Tokens · 30 days",
      tokensLoading: "Reading Claude's logs…",
      tokensFailed: "Could not read Claude's logs",
      tokensNext: "Check that Claude's folder can be read, then try again",
      tokensRetry: "Try again",
      tokensEmpty: "No tokens found in Claude's logs over 30 days",
      tokensDefaultOnly: "Default account only: Claude accounts are not counted here",
      tokensChart: (peak: string) => `Tokens per day (peak: ${peak})`,
      tokensDay: (date: string, total: string, output: string) => `${date} · ${total} in all · ${output} output`,
      tokensByAgent: "By agent",
      tokensOtherSessions: "Other Claude conversations",
      tokensByModel: "By model",
      /** The chart's legend, a swatch each: a day's whole column, then its output part. */
      tokensLegendTotal: "All tokens",
      tokensLegend: "Output",
      /** The days as a table, for a screen reader: the chart itself only shows them. */
      tokensDayColumn: "Day",
      tokensFiles: (count: number) => `${count} file${count > 1 ? "s" : ""} read`,
      tokensTruncated: "reading cut short: these figures are a minimum",
      tokensLocal: "Read on this PC, nothing is sent. Codex is not supported.",
      tokensDetail: (input: string, output: string, cache: string) => `${input} in · ${output} out · ${cache} cache`,
    },
  },
);
