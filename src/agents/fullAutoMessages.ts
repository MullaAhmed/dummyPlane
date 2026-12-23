import { defineMessages } from "@/i18n";

/** Full auto's words: Settings > Agents, the title bar's mark. */
export const fullAutoMessages = defineMessages({
  group: "Auto mode",
  label: "Full auto",
  hint: "Agents in auto go on without asking you: they delete folders outside their own, post to GitHub and Linear in your name and use their own browser, each noted here and in the chat. dummyPlane reads the commands agents run and still stops deleting a drive's root, your home folder, your projects or its own data, the force pushes it reads, and the use of your own browser profiles. It cannot see what a script or program does once it runs: that can still delete anything you can, with or without Full auto. Only agents whose whole line of parents runs in auto take it; an agent another agent asks acts by these rules. An agent's own question is answered: decide yourself. Questions already waiting still need your answer. Off again each time dummyPlane starts.",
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
