import { defineMessages } from "@/i18n";

/** Full auto's words: Settings > Agents, the title bar's mark. */
export const fullAutoMessages = defineMessages({
  group: "Auto mode",
  label: "Full auto",
  hint: "Agents in auto go on without asking you: they delete folders outside their own, post, merge and run workflows on GitHub and Linear in your name and use their own browser, each noted here and in the chat. Under Full auto, a delete outside an agent's own folder goes on only in scratch places, such as a temp folder, and in leftover worktree folders whose git worktree is gone: anything inside your projects, their live worktrees or your home folder is refused, as are a drive's root and dummyPlane's own data. Pushes go only plainly on a branch: force pushes, remote branch deletes, deletes and forced changes on GitHub, and git or gh commands that run something else are refused, as is the use of your own browser profiles. dummyPlane reads the commands agents run. It cannot see what a script or program does once it runs: that can still delete anything you can, with or without Full auto. Full auto guards against an agent's mistakes and the plain ways of a misled one, not against one that sets out to cheat, which a script can do anyway. Only folders are judged: a single file is not. Only agents whose whole line of parents runs in auto take it; an agent another agent asks acts by these rules. An agent's own question is answered: decide yourself. Questions already waiting still need your answer. Off again each time dummyPlane starts.",
  since: (time: string) => `Let through since ${time}`,
  whileOn: "Let through while Full auto was on",
  show: "Show",
  notChanged: "Full auto was not changed",
  mark: "Full auto",
  markTip: "Full auto is on: agents do not ask. Click × to turn it off.",
  turnOff: "Turn off Full auto",
  /** The quiet line in a chat. `what`: what went through, as dummyPlane would have asked it. */
  line: (what: string) => `Full auto let this through: ${what}`,
  linesGone: "The quiet lines Full auto left in chats last only while dummyPlane runs: this list keeps them.",
});
