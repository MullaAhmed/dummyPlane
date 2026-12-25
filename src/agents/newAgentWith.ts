import { canvasStore } from "@/canvas/canvasStore";
import { sendChatLine } from "@/engine/chatSession";
import { chatStore } from "@/engine/chatStore";
import { personSaid } from "@/engine/personSaid";
import { messages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import { nodesStore } from "@/store/nodes";
import { currentWorkArea } from "@/shell/lane";
import { arriveLaunched } from "./arrivals";
import { defaultLaunchOptions, launchAgent } from "./launchAgent";
import { agentsMessages } from "./messages";
import { viewportCenter } from "./placement";

/**
 * What the command bar does with a line when the canvas has no agent: starts one on it, in the middle of the view. False
 * when none started (the person gave it up, no canvas), for the bar to keep the line. A line that did not arrive is in
 * the new card's field, to be sent from there: the bar keeps nothing of it.
 */
export async function newAgentWith(text: string): Promise<boolean> {
  const at = viewportCenter(canvasStore.getState().view, currentWorkArea());
  let nodeId: string | null;
  try {
    nodeId = await launchAgent("claude", defaultLaunchOptions(), at);
    if (!nodeId) return false;
    arriveLaunched(nodeId);
    personSaid(nodeId, text);
  } catch (error) {
    const t = messages(agentsMessages);
    toastError(t.launchFailed, { error, next: t.launchNext });
    return false;
  }
  try {
    await sendChatLine(nodeId, text);
    return true;
  } catch {
    // Its card says why (the engine, the chat's own error). Closed meanwhile, there is no field to hold the words.
    if (!nodesStore.getState().nodes[nodeId]) return false;
    const { drafts, setDraft } = chatStore.getState();
    const typed = drafts[nodeId];
    setDraft(nodeId, typed ? `${text}\n${typed}` : text);
    return true;
  }
}
