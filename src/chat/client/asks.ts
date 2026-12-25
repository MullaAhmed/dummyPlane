/**
 * The question a chat's last reply ends on, for the Chat view's client: the same question the canvas card asks
 * (`../askedInText.ts`), answered and put aside in the same stores, so that what is done in one view is done in the other.
 */
import { chatOf } from "@/engine/chatStore";
import { sendChat } from "@/engine/chatSession";
import { engineMessages } from "@/engine/messages";
import { chatPhase } from "@/engine/reducer";
import { messages } from "@/i18n";
import { deciderWaitsStore } from "@/store/deciderWaits";
import { putQuestionAside, textQuestionsStore } from "@/store/textQuestions";
import { askedInText, type AskedInText } from "../askedInText";
import { chatMessages } from "../messages";

/** What chat `nodeId` asks now, with the key of the reply that asks: an answer names it. */
export function askOf(nodeId: string): ({ key: string } & AskedInText) | undefined {
  const ask = textQuestionsStore.getState().asks[nodeId];
  const asked = ask && askedInText(ask, deciderWaitsStore.getState().autonomous[nodeId] === true, chatPhase(chatOf(nodeId)));
  return asked && { key: ask.key, ...asked };
}

/** Hears every change of what `askOf` answers. */
export function onAsks(heard: () => void): () => void {
  const off = [textQuestionsStore.subscribe(heard), deciderWaitsStore.subscribe((state, before) => state.autonomous !== before.autonomous && heard())];
  return () => off.forEach((end) => end());
}

/**
 * The person's press on the page's card: `{ threadId, key, answer }`, the answer "yes", "no" or "aside", never words of
 * the page's. Of the question asked now alone. Resolves to what the page is told when a Yes or No did not go: its card opens again and says why.
 */
export async function answerAsk(said: unknown, nodeOf: (threadId: string) => string | undefined) {
  const { threadId, key, answer } = (said ?? {}) as { threadId?: unknown; key?: unknown; answer?: unknown };
  if (typeof threadId !== "string" || typeof key !== "string") return null;
  const nodeId = nodeOf(threadId);
  const ask = nodeId ? askOf(nodeId) : undefined;
  if (!nodeId || ask?.key !== key) return null;
  if (answer === "aside") putQuestionAside(nodeId);
  if ((answer !== "yes" && answer !== "no") || !ask.yesOrNo) return null;
  if (await sendChat(nodeId, messages(chatMessages).askedInText[answer]).catch(() => false)) return null;
  return { dp: "notSent", threadId, key, why: chatOf(nodeId).errors.at(-1) ?? messages(engineMessages).notSent } as const;
}
