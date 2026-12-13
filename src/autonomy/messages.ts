import { defineMessages } from "@/i18n";

/** Autonomous mode's texts: the Edit tab's switch, the header's marks, the Decider's name and its notices. */
export const autonomyMessages = defineMessages({
  /** The switch in an agent's Edit tab (`./AutonomousRow`), applied at once. */
  row: {
    label: "Autonomous",
    // Two lines at most under the switch, the panel's whole width: it answers instead of asking, and what still waits.
    note: (model: string) => `The Decider (${model}) answers for you. Guarded deletes and logins still wait for you.`,
  },
  /** Beside the status pill of an autonomous agent (`./AutonomyMark`). */
  mark: {
    auto: "Auto",
    autoHint: "Autonomous: the Decider answers for it",
    decider: "Decider",
    deciderHint: "Answers for the autonomous agents",
  },
  /** The Decider's terminal (`./decider`): its name, which the user may change, and its title. */
  decider: {
    name: "Decider",
    title: "Answers for the autonomous agents",
  },
  /** A Decider that could not open or start: the waits it would have taken stay the user's. */
  notOpened: "The Decider could not open: the autonomous agents' waits stay yours",
  /** What the toast and the notification panel say of a Decider's reply to a question (`@/mcp/deciderTools`). */
  replied: (decider: string, agent: string, text: string) => `${decider} answered ${agent}: ${text.length > 120 ? `${text.slice(0, 119)}…` : text}`,
});
