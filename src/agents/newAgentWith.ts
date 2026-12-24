import { canvasStore } from "@/canvas/canvasStore";
import { sendChatLine } from "@/engine/chatSession";
import { personSaid } from "@/engine/personSaid";
import { messages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import { currentWorkArea } from "@/shell/lane";
import { arriveLaunched } from "./arrivals";
import { defaultLaunchOptions, launchAgent } from "./launchAgent";
import { agentsMessages } from "./messages";
import { viewportCenter } from "./placement";

/**
 * What the command bar does with a line when the canvas has no agent: starts one on it, in the middle of the view. False
 * when none started (the person gave it up, no canvas), for the bar to keep the line.
 */
export async function newAgentWith(text: string): Promise<boolean> {
  const at = viewportCenter(canvasStore.getState().view, currentWorkArea());
  try {
    const nodeId = await launchAgent("claude", defaultLaunchOptions(), at);
    if (!nodeId) return false;
    arriveLaunched(nodeId);
    personSaid(nodeId, text);
    await sendChatLine(nodeId, text);
    return true;
  } catch (error) {
    const t = messages(agentsMessages);
    toastError(t.launchFailed, { error, next: t.launchNext });
    return false;
  }
}
