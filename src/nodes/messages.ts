import { inLine, stateWords } from "@/agents/messages";
import { defineMessages } from "@/i18n";

/** The texts of the nodes: terminals, the Fleet. */
export const nodesMessages = defineMessages(
  {
    unknownNode: "Unknown node",
    shells: {
      default: "Default",
      cmd: "Command Prompt",
    },
    pill: {
      starting: "Starting",
      // The state table's words (`stateWords`): every surface says one word for one state.
      working: stateWords.working,
      waiting: stateWords.waiting,
      ready: stateWords.ready,
      // What its last report says of an agent that is not at work.
      done: stateWords.done,
      blocked: stateWords.blocked,
      failed: stateWords.failed,
      stopped: "Stopped",
      // An autonomous agent's wait that the Decider answers for the user (`@/store/deciderWaits`): it asks nothing of them.
      deciding: "With the Decider",
      // An agent dummyPlane stopped once it rested idle with nothing running behind it (`@/agents/idleStop`).
      asleepWord: "Asleep",
      exited: stateWords.exited,
      exitedWith: (code: number) => `${stateWords.exited} · ${code}`,
      // Claude exited and its terminal is back at the shell, which still runs.
      left: "Agent exited",
      error: "Error",
      toolsUnavailable: "Tools unavailable",
      // A sub-agent whose spawner's pick of skills, MCP servers and plugins could not be set: it did not start.
      pickRefused: "Could not start",
      since: (label: string, duration: string) => `${label} for ${duration}`,
      // An agent whose process dummyPlane stopped, finished or idle (`@/agents/finishedStop`, `@/agents/idleStop`): new work, an expand or a click starts it again.
      asleep: (label: string) => `${label} · stopped to free memory, a message or a click resumes it`,
    },
    resumeCard: {
      // An agent with a conversation resumes it; a shell, or an agent with none, restarts. The question says which.
      resumeTitle: "Resume?",
      relaunchTitle: "Restart?",
      // Typing in the stopped terminal does what the click does: a new conversation is the menu's "New session".
      resumeHint: "Click or type",
      relaunchHint: "Click or type",
      oneShotHint: "Click to run the command again",
      // Over a shell whose agent exited: typing goes to the shell, where its program starts it again with its tools.
      leftHint: (cli: string, program: string) => `${cli} exited · click, or type ${program} in the shell`,
      hide: "Hide",
    },
    // Over a terminal whose CLI starts and whose prompt is not up yet (`./terminal/boot.ts`): what is typed waits for it.
    // What is wrong with a Claude terminal's guard (`agents/unheard.rs`), on its card.
    guard: {
      hooksOff: {
        title: "Your hooks run in this terminal",
        what: "Your own settings turn hooks off. Here they stay on, so that a delete is still asked about: your own hooks run too.",
      },
      unheard: {
        title: "The delete question does not work in this terminal",
        what: "A delete here runs without asking. Close this terminal or restart it. If it says so again, look for hooks turned off in its settings.",
      },
      noAddon: {
        title: "dummyPlane cannot ask you in this terminal",
        what: "dummyPlane's own add-on did not load: where it would ask you, it refuses instead. Restart this terminal; if it says so again, update the agent's program.",
      },
      codexUnchecked: {
        title: "Deletes are not checked in this terminal yet",
        what: "dummyPlane has not yet seen this version of Codex take its delete check, so a delete here may run unchecked. This goes away once the check is seen to work.",
      },
      codexOff: {
        title: "Deletes are not checked in this terminal",
        what: "The check of deletes in Codex terminals is off in Settings › Agents: a delete here runs unchecked. Turn it on and restart this terminal.",
      },
      codexByHand: {
        title: "Deletes are not checked in this terminal",
        what: "This Codex was started by hand, so dummyPlane does not check its commands: a delete here runs unchecked. One opened from the canvas is checked, unless that is off in Settings › Agents.",
      },
      codexNotGiven: {
        title: "Deletes are not checked in this terminal",
        what: "dummyPlane's own local server did not start, so it could not add its delete check: a delete here runs unchecked. Restart dummyPlane, then this terminal.",
      },
    },
    boot: {
      title: (cli: string) => `Starting ${cli}`,
      hint: "What you type goes in once it is ready",
      kept: (text: string) => `Goes in once it is ready: ${text}`,
    },
    options: {
      title: (name: string) => `Options for ${name}`,
      thisTerminal: "this terminal",
      cancel: "Cancel",
      apply: "Apply at next start",
    },
    header: {
      agent: "Agent",
      /** The rows of a chat's ⋯ that the Chat view's menu has too. */
      copy: "Copy",
      chatId: "Chat ID",
      branch: "Branch",
      path: "Path",
      copied: (what: string) => `${what} copied`,
      copyFailed: (what: string) => `${what} could not be copied`,
      newChatOn: (branch: string) => `New chat on ${branch}`,
      inChatList: "In the chat list",
      /** A manager its spawner opened (spawn_agent's role "manager"), in its header and on its Agents row: no mission's Manager. */
      coordinator: "Manager",
      /** Under the Edit tab's "Manager" switch: what it does. */
      managerNote: "Runs work through other agents, and never sleeps",
      /** The toast after the user's words marked an agent, with `undo` as its button. */
      madeManager: (name: string) => `${name} is now a Manager`,
      undo: "Undo",
      // The preset a terminal started from, as a quiet fact at the header's end; its hint, with what the launch went without.
      presetFrom: (name: string) => `Started from the preset ${name}`,
      presetMissing: (name: string, missing: readonly string[]) => `Started from the preset ${name}, without ${missing.join(", ")}`,
      coordinatorHint: "Runs work through other agents, and never sleeps",
      /** Beside a sub-agent's name: the card of a board it works on. */
      card: (title: string) => `Card: ${title}`,
      more: "More actions",
      relaunch: "Restart",
      modelChosen: (model: string) => `Model chosen by the router: ${model}`,
      modelDefault: "Default model at next start",
      /** A chat's agent mark, where a terminal has its switch to another CLI: a chat keeps the agent it started with. */
      chatAgent: (agent: string) => `${agent}, in a chat: a chat keeps its agent`,
      current: "current",
      options: "Start options",
      doubleClickRename: "Double-click to rename",
    },
    /** An agent's memory, in its header, and the processes it opens (./terminal/RamChip.tsx). */
    ram: {
      label: (amount: string, large: boolean) => `Memory: ${amount}${large ? ", a lot for one agent" : ""}`,
      hint: "Memory in use by this agent and all it started",
      hintLarge: "A lot of memory in use: this agent and all it started",
      title: "Memory in use",
      reading: "Reading the processes…",
      unread: "Could not read the processes",
      stop: "Stop",
      stopNamed: (name: string) => `Stop ${name}`,
      stopNote: "Stop ends a process and what it started",
      stopped: "Stopped",
      exited: stateWords.exited,
      stopFailed: (name: string) => `Could not stop ${name}`,
    },
    /** A node's card from afar (nodes/far). */
    far: {
      large: "A lot for one agent",
      decider: "Decider",
    },
    minimized: {
      expand: "Expand",
      doubleClickExpand: "Double-click to expand",
    },
    /** A node's address on the canvas (`dummyplane://…`), copied from its header (src/nodes/copyLink.ts). */
    link: {
      copy: "Copy link",
      copied: "Link copied",
      copiedNext: "Paste it to an agent",
      failed: "Could not copy the link",
    },
    /** The title of a member's budget bar under its terminal: its time over its budget, in minutes. */
    budgetBar: {
      spent: (spent: number, budget: number) => `${spent} / ${budget} min`,
      // A budget that is only a target (a fleet type's "targets"): passing it is no overrun.
      target: (spent: number, budget: number) => `${spent} / ${budget} min target`,
      done: (spent: number, budget: number) => `${stateWords.done} in ${spent} min of ${budget}`,
      blocked: (spent: number, budget: number) => `${stateWords.blocked} after ${spent} min of ${budget}`,
      failed: (spent: number, budget: number) => `${stateWords.failed} after ${spent} min of ${budget}`,
    },
    /** A step of the frieze under a terminal, as its mark is named: "Tests, done". Its shape shows the state; the name says it. */
    stepMark: {
      state: { fait: inLine(stateWords.done), en_cours: "in progress", a_venir: "to do", echec: inLine(stateWords.failed) },
      name: (title: string, state: string) => `${title}, ${state}`,
    },
    file: {
      notFound: "File not found",
      refresh: "Refresh",
      loading: "Loading…",
      readFailed: "Could not read the file",
      readNext: "Refresh to read it again",
      empty: "Empty file",
    },
    terminal: {
      notFound: "Terminal not found",
      duplicate: "Duplicate",
      close: "Close",
      duplicateFailed: "Could not duplicate the agent",
      imagePasteFailed: "Could not paste the image",
      nothingToPaste: "Nothing to paste",
      nothingToPasteDetail: "The clipboard has no text or supported image",
    },
    /** Under an agent's terminal: where it stands, who commands it, and a line to message it. */
    foot: {
      from: (names: string) => `from ${names}`,
      /** The worktree the agent works in: its folder's name, and its branch when that is another name. */
      worktree: (name: string, branch: string) => (branch && branch !== name ? `${name} (${branch})` : name),
      worktreeLabel: "Worktree",
      worktreeHint: (root: string, branch: string, linked: boolean) => `${linked ? "Worktree" : "Main worktree"} ${root} · branch ${branch}`,
      link: "Link",
      done: "Done",
      linkTitle: "Link this agent to another agent, a Fleet or a board",
    },
    session: {
      restartMarker: "── restart ──",
    },
    fleet: {
      defaultName: "Fleet",
      /** A mission's Manager terminal (`@/mission/manager`): its name, and its title with the mission's. */
      managerName: "Manager",
      managerTitle: (mission: string) => `Manager · ${mission}`,
      /** The group frame that holds a mission's Manager and its team, as a go-ahead's team had before Managers. */
      teamGroup: (mission: string) => (mission ? `Mission ${mission}` : "Mission"),
      notFound: "Fleet not found",
      clockTitle: "Time spent / overall budget",
      menu: "Fleet menu",
      rename: "Rename",
      pauseAll: "Pause all",
      resumeAll: "Resume all",
      /** Beside the greyed Pause all and Resume all: they reach the agents wired to the Fleet, and none is. */
      noAgentLinked: "no agent linked",
      remoteTeam: "Remote Control for the team",
      remoteOff: "Turn off Remote Control",
      close: "Close the Fleet",
    },
    toolsUnavailable: {
      title: "dummyPlane tools unavailable",
      consequence: "Without them, the Fleet could change your branch: it does not start",
      retry: "Try again",
      openLogs: "Open the logs folder",
    },
    /** A terminal's agent preset could not be read: it waits rather than start with everything. */
    presetsNotRead: "This project's agent presets could not be read: this terminal waits, so as not to start without its preset",
  },
);
