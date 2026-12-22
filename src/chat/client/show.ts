import { viewportCenter } from "@/agents/placement";
import { canvasStore } from "@/canvas/canvasStore";
import { chatOfThread } from "@/engine/continueAsChat";
import { openConversation } from "@/engine/conversations";
import { isImported } from "@/engine/imports";
import { currentWorkArea } from "@/shell/lane";
import { workspacesStore } from "@/store/workspaces";
import { openChatView } from "../chatViewStore";

/**
 * Shows thread `threadId` of dummyPlane's engine in the Chat view (whichever the switch has on): its card when it has
 * one, else a new card at the centre of the canvas on screen. False, and nothing opened, for an imported thread
 * (`import:*`) with no card of its own: a held import, or the copy of one of dummyPlane's chats' sessions
 * (`@/engine/imports`); a link goes through `openConversation` for those, which gates them. False too when the thread
 * is not this engine's (`environmentId` names another), or it could not be opened. What links call.
 */
export async function showChatThread(threadId: string, options: { environmentId?: string } = {}): Promise<boolean> {
  if (options.environmentId !== undefined) {
    const { chatClientStore } = await import("./ChatClientWorkspace");
    const page = chatClientStore.getState().page;
    if (page && page !== "off" && page.environmentId !== options.environmentId) return false;
  }
  if (isImported(threadId) && !chatOfThread(threadId)) return false;
  const workspaceId = workspacesStore.getState().activeId;
  if (!workspaceId) return false;
  const opened = await openConversation({ thread: threadId }, { workspaceId, center: viewportCenter(canvasStore.getState().view, currentWorkArea()) });
  if (!opened.ok) return false;
  openChatView(opened.nodeId);
  return true;
}
