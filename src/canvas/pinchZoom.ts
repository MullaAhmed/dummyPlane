import { forwardWheel } from "@/agents/linkOverlay";
import { nodesStore } from "@/store/nodes";
import { canvasStore } from "./canvasStore";
import { NODE_ID_ATTRIBUTE } from "./liveControls";

/**
 * A trackpad pinch (a wheel with ctrl) or Ctrl+wheel inside the active node zooms the canvas, as it does anywhere else.
 * Excalidraw zooms only for a wheel aimed at its canvas, a text area or a frame, and drops any other, so over a board or a
 * file nothing happened. It is heard on the document as the wheel bubbles: after all that take such a wheel for themselves
 * and stop it (an output's own zoom, a far card, a terminal), so what reaches here nobody took. A terminal's node, chats
 * included, is left as it is. A plain wheel still scrolls the node. Returns a function that stops listening.
 */
export function installPinchZoom(doc: Document = document): () => void {
  const onWheel = (event: WheelEvent) => {
    if (!event.ctrlKey && !event.metaKey) return;
    const target = event.target;
    // Excalidraw zooms on these itself.
    if (!(target instanceof Element) || target instanceof HTMLCanvasElement || target instanceof HTMLTextAreaElement || target instanceof HTMLIFrameElement) return;
    const nodeId = target.closest(`.excalidraw [${NODE_ID_ATTRIBUTE}]`)?.getAttribute(NODE_ID_ATTRIBUTE);
    const active = canvasStore.getState().api?.getAppState().activeEmbeddable;
    // An inactive node takes no pointer, and its controls hand their wheel on themselves (./liveControls.ts).
    if (!nodeId || active?.state !== "active" || active.element.id !== nodeId) return;
    if (nodesStore.getState().nodes[nodeId]?.kind === "terminal") return;
    event.preventDefault();
    forwardWheel(event);
  };
  doc.addEventListener("wheel", onWheel, { passive: false });
  return () => doc.removeEventListener("wheel", onWheel);
}
