import { inLine, stateWords } from "@/agents/messages";
import { defineMessages, plural } from "@/i18n";

/** The home screen's texts. */
export const homeMessages = defineMessages({
    title: "Projects",
    add: "Add a project",
    none: "No projects",
    noneHint: "A project is a repository folder; agents start there",
    pickFolder: "Project folder",
    addFailed: "Could not add the project",
    start: {
      title: "Getting started",
      installAgent: "Install a coding agent",
      installAgentHint: "Claude Code, Codex, Gemini CLI…",
      addProject: "Add a project",
      addProjectHint: "A git repository folder",
      installGit: "No Git? Install it",
      launch: "Launch an agent",
      // The two routes that exist: the canvas's ring, and the palette's functions, where every agent is a "Launch …".
      launchHint: (keys: string) => `Right-click the canvas, or ${keys} and type “launch”`,
      done: "done",
      agentsFailed: "Could not look for the installed agents",
    },
    troubleshoot: "Something wrong? Troubleshooting",
    noAgent: {
      title: "No coding agent found",
      hint: "Install one agent to start",
      /** What a CLI gets from dummyPlane, from the capability table (`@/agents/capabilityLine`). */
      features: { fleets: "Fleets", subAgents: "sub-agents", usage: "the usage meter" },
      runs: (features: string[]) => `Runs ${features.length > 1 ? `${features.slice(0, -1).join(", ")} and ${features[features.length - 1]}` : features[0]}`,
      terminalOnly: "Opens as a terminal on the canvas",
      copy: "Copy",
      copyOf: (label: string) => `Copy ${label}'s install command`,
      copied: "Command copied",
      copyFailed: "Could not copy the command",
      copyFailedNext: "Select it and copy it by hand",
      guide: "Guide",
      guideOf: (label: string) => `${label}'s installation guide`,
      install: "Install",
      installAgent: (label: string) => `Install ${label}`,
      opensIn: (project: string) => `Installing opens a terminal in "${project}"`,
      asksFolder: "Installing asks for a project folder first",
      openFailed: "Could not open the project",
      recheck: "Check again",
      /** The button's own hint, not a line beside it. */
      recheckHint: "Reads Windows' PATH again: no need to restart dummyPlane",
      recheckFailed: "Could not check the agents again",
    },
    /** The line under "Projects"; a part that counts nothing is left out. */
    status: {
      needYou: (count: number) => `${count} ${count === 1 ? "needs" : "need"} you`,
      working: (count: number) => `${count} ${inLine(stateWords.working)}`,
      live: (count: number) => plural(count, "live agent", "live agents"),
      doneToday: (count: number) => `${count} done today`,
    },
    needsYou: {
      title: "Needs you",
      /** A wait still holds: "Waiting since 14:32". */
      since: (state: string, time: string) => `${state} since ${time}`,
      /** A report or a failure happened once: "Failed at 14:29". */
      at: (state: string, time: string) => `${state} at ${time}`,
    },
    doneToday: { title: "Done today" },
    figures: {
      live: (count: number) => (count === 1 ? "live agent" : "live agents"),
      memory: "memory in use",
      noneRuns: "No agent runs",
      notMeasured: "Not measured yet",
      week: "week used",
      weekUnknown: "Shows after Claude's first answer",
      resets: (time: string) => `Resets ${time}`,
    },
    liveList: {
      title: "Live agents",
      /** Agents of a project whose canvases are not read: the row opens it. */
      more: (count: number, project: string) => `${count} more in ${project}`,
    },
    setUp: {
      title: "Set up",
      count: (done: number, total: number) => `${done} of ${total}`,
      doneWord: "done",
      /** A step's words: `done` once it is, else `title`, what it is for, and what to press. */
      steps: {
        // The card only shows once an agent is installed and a project added: these two are never to do on it.
        agent: { done: "A coding agent installed" },
        git: { done: "Git found", title: "Install Git", hint: "Changes, review and worktrees need it", action: "Get Git" },
        project: { done: "A project added" },
        instructions: { done: "Your instructions written", title: "Write your instructions", hint: "Every agent reads them at launch", action: "Write" },
        preset: { done: "An agent preset made", title: "Make an agent preset", hint: "A kit agents can start from", action: "Make one" },
      },
    },
    card: {
      newFolder: "New project folder",
      removeConfirm: "Its workspaces will be deleted and its agents stopped. The folder is not touched.",
      removeTitle: (name: string) => `Remove “${name}” from the list?`,
      removeOk: "Remove",
      cancel: "Cancel",
      actions: "Project actions",
      rename: "Rename",
      /** The rename field's name. */
      nameField: "Project name",
      changeFolder: "Change folder",
      removeFromList: "Remove from the list",
      missing: "Folder not found",
      workspaces: (count: number) => plural(count, "workspace", "workspaces"),
      /** How many live agents are in one state, in the state table's words: "2 working". */
      inState: (count: number, state: "waiting" | "working" | "ready") => `${count} ${inLine(stateWords[state])}`,
      noLive: "No live agent",
      openFailed: "Could not open the project",
      renameFailed: "Could not rename the project",
      changeFailed: "Could not change the project's folder",
      removeFailed: "Could not remove the project",
    },
  });
