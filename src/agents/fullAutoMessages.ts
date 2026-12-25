import { defineMessages } from "@/i18n";

/** Full auto's words: Settings > Agents, the title bar's mark. */
export const fullAutoMessages = defineMessages({
  group: "Auto mode",
  label: "Full auto",
  /** The line in front: what the person takes on. The rest is behind `more`. */
  front: "Without asking you, agents in Auto or \"Edit and run\" run commands, delete temporary folders and leftover worktrees, push, merge and post in your name. dummyPlane cannot see what a script or program does once it runs.",
  more: "What it allows and refuses",
  /** Behind the button, a paragraph each. The second to the fourth are said word for word by the native question (src-tauri/src/commands/full_auto.rs). */
  rules: [
    "Agents in auto, and terminals set to \"Edit and run\", go on without asking you: they delete folders outside their own, push, post, merge and run workflows on GitHub and Linear in your name and use their own browser, each noted here and in the chat.",
    "Under Full auto, a delete outside an agent's own folder goes on only in the system's temp folder, in the agents' scratch files and in leftover worktree folders whose git worktree is gone: anything else is refused, such as the rest of your projects, their live worktrees, your home folder, a drive's root and dummyPlane's own data. What a build made in a worktree the agent made counts as its own.",
    "Pushes go only plainly on a branch: force pushes, remote branch deletes, deletes and forced changes on GitHub, and git or gh commands that run something else are refused, as is the use of your own browser profiles in dummyPlane's browser. Claude's own Chrome add-on is not covered.",
    "dummyPlane reads the commands agents run. It cannot see what a script or program does once it runs: that can still delete anything you can, with or without Full auto. Full auto guards against an agent's mistakes and the plain ways of a misled one, not against one that sets out to cheat, which a script can do anyway. Only folders are judged: a single file is not.",
    "Only agents whose whole line of parents runs in auto take it; an agent another agent asks acts by these rules. An agent's own question is answered: decide yourself. Questions already waiting still need your answer.",
    "Off again each time dummyPlane starts.",
  ],
  since: (time: string) => `Let through since ${time}`,
  whileOn: "Let through while Full auto was on",
  show: "Show",
  notChanged: "Full auto was not changed",
  mark: "Full auto",
  markTip: "Full auto is on: agents do not ask. Click × to turn it off.",
  turnOff: "Turn off Full auto",
  /** Whether it is on is not known: never shown as off. */
  unread: {
    mark: "Full auto: could not be read",
    markTip: "dummyPlane could not read whether Full auto is on, so agents may go on without asking. Click × to turn it off.",
    /** In the setting's row, where its switch stands otherwise; `asking` before the first answer. */
    row: "Could not be read",
    asking: "Reading…",
    hint: "dummyPlane could not read whether this is on, so agents may go on without asking you. It keeps trying, and you can turn it off now.",
    off: "Turn off",
  },
  /** The quiet line in a chat. `what`: what went through, as dummyPlane would have asked it. */
  line: (what: string) => `Full auto let this through: ${what}`,
  linesGone: "The quiet lines Full auto left in chats last only while dummyPlane runs: this list keeps them.",
});
