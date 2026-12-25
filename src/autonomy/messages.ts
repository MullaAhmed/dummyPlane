import type { ChangeLine } from "@/agents/changeLine";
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
    auto: "Autonomous",
    autoHint: "Autonomous: the Decider answers for it",
    decider: "Decider",
    deciderHint: "Answers for the autonomous agents",
    /** The Decider's own mark, where an agent's mark and its switch stand in other headers (`@/nodes/terminal/TerminalHeader`). */
    glyph: "Decider",
    glyphHint: "Answers your autonomous agents for you. Logins and guarded deletes still wait.",
    /** Its model, fixed: no other is offered. */
    modelHint: (model: string) => `The Decider always runs on ${model}, the smartest model`,
  },
  /** The Decider's foot (`@/nodes/terminal/AgentFoot`): whom it answers for, in place of a worker's worktree, router and Link. */
  foot: {
    answersFor: (names: readonly string[]) => (names.length > 0 ? `for ${names.join(", ")}` : "for no agent yet"),
    answersForHint: "The autonomous agents of this canvas: their questions come to the Decider",
  },
  /** The Decider's terminal (`./decider`): its name, which the user may change, and its title. */
  decider: {
    name: "Decider",
    title: "Answers for the autonomous agents",
  },
  /** A Decider that could not open or start: the waits it would have taken stay the user's. */
  notOpened: "The Decider could not open",
    notOpenedNext: "Autonomous agents still wait for you",
  /** What the toast and the notification panel say of a Decider's reply to a question (`@/mcp/deciderTools`). */
  replied: (decider: string, agent: string, text: string): ChangeLine => ({ who: decider, what: text.length > 120 ? `${text.slice(0, 119)}…` : text, did: `answered ${agent}` }),
});
