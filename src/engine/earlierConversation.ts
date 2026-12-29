/**
 * The line a chat says after it turned to another conversation (`./switchConversation.ts`), and where it leads: the one
 * it was on, opened as "Open a conversation…" opens it, beside the card.
 */
import type { FullAutoLine } from "@/agents/fullAutoLines";
import { messages } from "@/i18n";
import type { EngineChat } from "@/nodes/types";
import { nodesStore, terminalOf } from "@/store/nodes";
import { engineMessages } from "./messages";

/** A line's id names the thread it leads to after this. */
export const EARLIER_LINE = "earlier:";

/** The chat's line about the conversation before this one, among its quiet lines; none when it never turned. */
export function earlierLine(earlier: EngineChat["earlier"]): FullAutoLine | null {
  if (!earlier) return null;
  return { id: `${EARLIER_LINE}${earlier.threadId}`, at: earlier.at, text: messages(engineMessages).resume.line };
}

/** Opens conversation `threadId` beside the card whose chat was on it last. */
export async function openEarlier(threadId: string): Promise<void> {
  const { nodes } = nodesStore.getState();
  const nodeId = Object.keys(nodes).find((id) => terminalOf(nodes[id])?.engine?.earlier?.threadId === threadId);
  if (!nodeId) return;
  // Loaded at the press: the feed that draws the line needs none of the canvas.
  const [{ openConversation }, { showNode }, { viewportCenter }, { canvasStore }, { currentWorkArea }, { toastError }] = await Promise.all([
    import("./conversations"),
    import("@/canvas/arrive"),
    import("@/agents/placement"),
    import("@/canvas/canvasStore"),
    import("@/shell/lane"),
    import("@/lib/errorToast"),
  ]);
  const opened = await openConversation({ thread: threadId }, { workspaceId: nodes[nodeId].workspaceId, center: viewportCenter(canvasStore.getState().view, currentWorkArea()) });
  if (opened.ok) return void showNode(opened.nodeId);
  toastError(messages(engineMessages).resume.openFailed, { error: opened.why });
}
