/**
 * The person's answer to a proposed plan, from the Chat view's page: the card's own card (`../PlanReadyCard.tsx`, its
 * buttons `../planChoices.ts`) and its own yes (`@/engine/planAnswer`). The page is told what the card offers and says
 * which was pressed; anything the card would not offer now is refused, so no press gives the chat more than the card
 * would. A browser of the person's has no such card: what it says of one is not heard.
 */
import { chatModeOf, threadModeOf } from "@/engine/chatMode";
import { chatOf } from "@/engine/chatStore";
import { engineMessages } from "@/engine/messages";
import { goAhead } from "@/engine/planAnswer";
import { messages } from "@/i18n";
import type { EngineChat } from "@/nodes/types";
import { nodesStore, terminalOf } from "@/store/nodes";
import { textQuestionsStore } from "@/store/textQuestions";
import { chatMessages } from "../messages";
import { planChoices, type PlanChoice } from "../planChoices";
import { modesShown } from "../useChatShown";

/** The plan's card as the page draws it, in the app's words. */
export interface PlanAsk {
  /** The reply that proposes it. */
  key: string;
  title: string;
  how: string;
  write: string;
  sending: string;
  go: PlanChoice[];
}

/** The card of the plan the chat on `nodeId` proposes; none while no plan of its waits. */
export function planFor(nodeId: string, engine: EngineChat): PlanAsk | undefined {
  const ask = textQuestionsStore.getState().asks[nodeId];
  if (!ask?.plan) return undefined;
  const all = messages(chatMessages);
  const { mode } = modesShown(threadModeOf(nodeId) ?? engine.mode ?? chatModeOf(nodeId), engine.next);
  return { key: ask.key, title: all.proposal.title, write: all.proposal.write, sending: all.ask.sending, ...planChoices(mode, all) };
}

/** `{ threadId, key, mode }` from the page. Answered when the yes did not go, with why; else null. */
export async function answerPlan(said: unknown, nodeOf: (threadId: string) => string | undefined) {
  const { threadId, key, mode } = (said ?? {}) as { threadId?: unknown; key?: unknown; mode?: unknown };
  if (typeof threadId !== "string" || typeof key !== "string") return null;
  const nodeId = nodeOf(threadId);
  const engine = nodeId ? terminalOf(nodesStore.getState().nodes[nodeId])?.engine : undefined;
  if (!nodeId || !engine) return null;
  const offered = planFor(nodeId, engine);
  const picked = offered?.key === key ? offered.go.find((one) => one.mode === mode) : undefined;
  if (!picked) return null;
  const went = await goAhead(nodeId, picked.mode).catch((error: unknown) => (console.warn("the chat's mode is not changed", error), "mode" as const));
  if (went === "done") return null;
  const all = messages(chatMessages);
  const why = went === "mode" ? `${all.mode.failed}. ${all.proposal.notYet}` : (chatOf(nodeId).errors.at(-1) ?? messages(engineMessages).notSent);
  return { dp: "notSent", threadId, key, why } as const;
}
