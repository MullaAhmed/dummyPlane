import { canvasMessages } from "@/canvas/messages";
import { useMessages } from "@/i18n";
import { nodeNameOf, useNodes } from "@/store/nodes";

/** What the Edit of agent `nodeId` is called on its button's hint: "Edit Hulk", as in its header on the canvas. */
export function useEditName(nodeId: string | null): string {
  const t = useMessages(canvasMessages).selection;
  const name = useNodes((s) => (nodeId === null ? "" : nodeNameOf(s.nodes[nodeId])));
  return t.editTerminal(name || t.thisTerminal);
}
