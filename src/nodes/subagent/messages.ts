import { stateWords } from "@/agents/messages";
import { defineMessages } from "@/i18n";

/** The texts of a subagent's node. */
export const subagentMessages = defineMessages({
  /** The state table's word (`stateWords`): a sub-agent at work is Working, as on every other surface. */
  working: stateWords.working,
  done: "Done",
  close: "Close",
  ended: "This sub-agent has ended",
  waiting: "Waiting for its first output…",
  report: "Report",
  /** Over its last words once it is done: what it hands back. */
  answer: "Answer",
  /** The header's prefix: who spawned it. */
  from: (parent: string) => `↳ ${parent} ›`,
  terminal: "terminal",
});
