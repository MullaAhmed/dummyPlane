import { viewportCenter } from "@/agents/placement";
import { canvasStore } from "@/canvas/canvasStore";
import { chatOfThread } from "@/engine/continueAsChat";
import { loadArchive, chatChanges } from "@/engine/manage/live";
import { cardOfThread, closedCardOf } from "@/engine/openThread";
import { openConversation } from "@/engine/conversations";
import { isImported } from "@/engine/imports";
import { currentWorkArea } from "@/shell/lane";
import { screenTabId } from "@/store/screen";
import { openChatView, openThreadView } from "../chatViewStore";

/**
 * Shows thread `threadId` of dummyPlane's engine in the Chat view (whichever the switch has on): its card when it has
 * one, else a new card at the centre of the canvas on screen. An archived chat with no card stays in the archive: the page
 * shows its conversation, says Archived and takes it out with one press; without that page it is taken out, as it was. False, and nothing opened, for an imported thread
 * (`import:*`) with no card of its own: a held import, or the copy of one of dummyPlane's chats' sessions
 * (`@/engine/imports`); a link goes through `openConversation` for those, which gates them. False too when the thread
 * is not this engine's (`environmentId` names another), or it could not be opened. What links call.
 */
export async function showChatThread(threadId: string, options: { environmentId?: string } = {}): Promise<boolean> {
  const { chatClientStore } = await import("./ChatClientWorkspace");
  const { page } = chatClientStore.getState();
  if (options.environmentId !== undefined && page && page !== "off" && page.environmentId !== options.environmentId) return false;
  if (isImported(threadId) && !chatOfThread(threadId)) return false;
  const workspaceId = screenTabId();
  if (!workspaceId) return false;
  if (page !== "off" && (await archivedAlone(threadId))) {
    openThreadView(threadId);
    return true;
  }
  const opened = await openConversation({ thread: threadId }, { workspaceId, center: viewportCenter(canvasStore.getState().view, currentWorkArea()) });
  if (!opened.ok) return false;
  openChatView(opened.nodeId);
  return true;
}

/** Whether the chat is in the archive and has no card. Unknown (the engine is out of reach, a canvas unread) is no. */
async function archivedAlone(threadId: string): Promise<boolean> {
  try {
    await loadArchive();
    if (!chatChanges.view()[threadId]?.archivedAt) return false;
    return !(await cardOfThread(threadId)) && !closedCardOf(threadId);
  } catch (error) {
    console.warn("the archive could not be read", error);
    return false;
  }
}
