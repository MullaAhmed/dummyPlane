import { defineMessages } from "@/i18n";

/** Full auto's words: Settings > Agents, the title bar's mark. */
export const fullAutoMessages = defineMessages({
  group: "Auto mode",
  label: "Full auto",
  hint: "Agents in auto go on without asking you. Let through and noted: deleting folders outside their own folder, posting to GitHub and Linear in your name, their own browser. Refused instead of asked: a drive's root, your home folder, dummyPlane's own files, force pushes and remote branch deletes, your own browser profiles, commands dummyPlane cannot read. An agent's own question is answered: decide yourself. Questions already waiting still need your answer. Off again each time dummyPlane starts.",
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
