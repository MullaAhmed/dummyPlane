import { openChatView } from "@/chat/chatViewStore";

/**
 * Shows chat thread `threadId` of our engine in the Chat view: the one place a link shows a chat. The t3-client lane
 * exports the same function from src/chat/client/show.ts, upstream's own web client as the Chat view; this one goes then.
 * False when it is not shown: a thread no card holds (a held import goes through `openConversation` first), or one of
 * another environment, which this view cannot show.
 */
export async function showChatThread(threadId: string, options: { environmentId?: string } = {}): Promise<boolean> {
  if (options.environmentId !== undefined && options.environmentId !== ownEnvironment) return false;
  // Loaded on use: the canvas's scenes are not the App's to load at its start.
  const { cardForPerson } = await import("@/engine/openThread");
  const card = await cardForPerson(threadId).catch(() => null);
  if (!card) return false;
  openChatView(card.nodeId);
  return true;
}

/** Our engine's environment id, once a link has resolved it (`./resolve.ts`): what `environmentId` is checked against. */
let ownEnvironment: string | undefined;
export const knowOwnEnvironment = (id: string) => void (ownEnvironment = id);
