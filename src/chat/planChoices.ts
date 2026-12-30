/**
 * What a yes to a proposed plan may be, for the card (`./PlanReadyCard.tsx`) and the Chat view's page
 * (`./client/plans.ts`) alike. In Plan only a yes needs another permission, and never picks one unsaid: each button names
 * what the chat may do from then on. Auto is not offered here: it is picked where it says what it does.
 */
import { messages } from "@/i18n";
import type { ChatMode } from "@/nodes/types";
import { chatMessages } from "./messages";

export interface PlanChoice {
  /** What the chat may do from then on. */
  mode: ChatMode;
  label: string;
  /** That mode in a line, as its picker says it. */
  hint?: string;
}

/** The line over the buttons and the yes-buttons, the last one the main one, for a chat in `mode`. */
export function planChoices(mode: ChatMode, all = messages(chatMessages)): { how: string; go: PlanChoice[] } {
  const t = all.proposal;
  if (mode !== "plan") return { how: t.howFree, go: [{ mode, label: t.go }] };
  return {
    how: t.how,
    go: [
      { mode: "edits", label: t.goEdits, hint: all.mode.does.edits[0] },
      { mode: "asks", label: t.goAsks, hint: all.mode.does.asks[0] },
    ],
  };
}
