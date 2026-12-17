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
      // What the agents do, in the state table's words and its order (worst first), as a group's label says them: "2 working · 1 waiting".
      liveAgents: (tally: { waiting: number; working: number; ready: number }) =>
        [
          tally.waiting > 0 ? `${tally.waiting} ${inLine(stateWords.waiting)}` : "",
          tally.working > 0 ? `${tally.working} ${inLine(stateWords.working)}` : "",
          tally.ready > 0 ? `${tally.ready} ${inLine(stateWords.ready)}` : "",
        ]
          .filter(Boolean)
          .join(" · "),
      /** What the dot beside them is named, for a screen reader: the agents of a project that is not open. */
      liveAgentsLabel: (count: number) => `${plural(count, "live agent", "live agents")}`,
      openFailed: "Could not open the project",
      renameFailed: "Could not rename the project",
      changeFailed: "Could not change the project's folder",
      removeFailed: "Could not remove the project",
    },
  });
