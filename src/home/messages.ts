import { inLine, stateWords } from "@/agents/messages";
import { defineMessages, plural } from "@/i18n";

/** The home screen's texts. */
export const homeMessages = defineMessages({
    title: "Projects",
    add: "Add a project",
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
      // The route the empty canvas itself shows.
      launchHint: "Type a task at the bottom of the canvas",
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
    doneToday: { title: "Done today" },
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
        preset: { done: "An agent preset made", title: "Make an agent preset", hint: "A ready-made setup agents can start from", action: "Make one" },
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
      noLive: "No live agent",
      openFailed: "Could not open the project",
      renameFailed: "Could not rename the project",
      changeFailed: "Could not change the project's folder",
      removeFailed: "Could not remove the project",
    },
    /** The list Home begins with: who needs the person. Its title is its heading. */
    needs: {
      title: (count: number) => (count === 1 ? "1 agent needs you" : `${count} agents need you`),
      since: (time: string) => `since ${time}`,
      at: (time: string) => `at ${time}`,
      /** The one button of a row: it leads to the agent and answers nothing. */
      go: { review: "Review", answer: "Answer", open: "Open" },
      goTo: (word: string, name: string) => `${word}: ${name}`,
    },
    /** What an agent asks, where its chat has no words of its own for it. */
    asks: {
      waits: "Waits for you",
      decision: "Needs your decision",
      blocked: "Is blocked",
      failed: "The run failed",
      reportedFailure: "Reports that it failed",
      notStarted: "It did not start",
    },
    /** The agents of a project's card. */
    agents: {
      /** Those of this project that need the person stand in the list above, not twice. */
      above: (count: number) => `${count} listed above`,
      /** Agents the card does not list: past its few, or of a canvas not read this run. The line opens the project. */
      more: (count: number) => `${count} more ${count === 1 ? "agent" : "agents"}`,
      /** Of those, the ones that wait for the person. */
      waiting: (count: number) => `${count} ${inLine(stateWords.waiting)}`,
    },
    /** The week's limit, once it is high: a quiet line at the foot. */
    week: {
      used: (percent: number) => `${percent} % of the week's limit used`,
      resets: (time: string) => `resets ${time}`,
    },
  });
