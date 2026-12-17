import { stateWords } from "@/agents/messages";
import { defineMessages } from "@/i18n";
import type { KanbanAgentStatus } from "@/nodes/types";

/** The texts of the board's card and its dialog that came after `messages.ts`: read beside it, never instead of it. */
export const kanbanBoardMessages = defineMessages<{
  titleRequired: string;
  agentState: Record<Exclude<KanbanAgentStatus, "gone">, string>;
  /** The chip of a card no agent carries: no word of it for a while, and its hint. */
  noNews: (ago: string) => string;
  heldHint: (holder: string, ago: string) => string;
  github: string;
}>({
  // Said under the title field when Save finds it empty.
  titleRequired: "A card needs a title",
  // After the agent's name on its chip: the alert in a word, not in the chip's colour alone.
  agentState: { blocked: stateWords.blocked, failed: stateWords.failed },
  noNews: (ago) => `no news for ${ago}`,
  heldHint: (holder, ago) => `${holder || "An agent that is gone"} put it in progress, last touched ${ago} ago. No agent's report moves it.`,
  github: "GitHub",
});
