import { useMemo } from "react";
import { useStore } from "zustand";
import { isYesOrNo } from "@/agents/asksPerson";
import type { ChatPhase } from "@/engine/reducer";
import { deciderWaitsStore } from "@/store/deciderWaits";
import { textQuestionsStore, type TextQuestion } from "@/store/textQuestions";

/** A question the agent's last reply ends on, asked in its text and not with its question tool. */
export interface AskedInText {
  /** What it asks, as it wrote it: the paragraph, its options with it. */
  part: string;
  /** Yes or No answers it whole. */
  yesOrNo: boolean;
}

/** The one rule of both views (the canvas card and the Chat view's client, `./client/asks.ts`). */
export const askedInText = (ask: TextQuestion | undefined, autonomous: boolean, phase: ChatPhase): AskedInText | undefined =>
  ask && !ask.plan && !autonomous && phase === "idle" ? { part: ask.part, yesOrNo: isYesOrNo(ask.question, ask.part) } : undefined;

/** What the chat asks of the person in its last reply; undefined while it works, or when the Decider answers for them. */
export function useAskedInText(nodeId: string, phase: ChatPhase): AskedInText | undefined {
  const ask = useStore(textQuestionsStore, (s) => s.asks[nodeId]);
  const autonomous = useStore(deciderWaitsStore, (s) => s.autonomous[nodeId] === true);
  return useMemo(() => askedInText(ask, autonomous, phase), [ask, autonomous, phase]);
}
