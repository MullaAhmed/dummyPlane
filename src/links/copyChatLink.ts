import { toast } from "sonner";
import { connected } from "@/engine/sessions";
import { messages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import { nodesStore, terminalOf } from "@/store/nodes";
import { linkMessages } from "./messages";
import { engineEnvironmentId } from "./resolve";
import { threadLink } from "./t3Link";

/** The thread of chat card `nodeId`, if it is a chat that has one. */
export const threadOfCard = (nodeId: string): string | undefined => terminalOf(nodesStore.getState().nodes[nodeId])?.engine?.threadId || undefined;

/**
 * A chat's "Copy link": dummyPlane's own (`dummyplane://open/threads/<environment>/<thread>`), the same as the Chat
 * view's; never one to upstream's site (the user, 2026-12-26). Pasted in dummyPlane it opens this chat, and read_node and link_agent take it.
 */
export async function copyChatLink(nodeId: string): Promise<void> {
  const m = messages(linkMessages).copy;
  const threadId = threadOfCard(nodeId);
  if (!threadId) return void toastError(m.noThread);
  try {
    const environmentId = await engineEnvironmentId(await connected(20_000));
    if (!environmentId) throw new Error(messages(linkMessages).noEngine);
    await navigator.clipboard.writeText(threadLink({ environmentId, threadId }));
    toast.success(m.copied, { description: m.copiedNext });
  } catch (error) {
    toastError(m.failed, { error });
  }
}
