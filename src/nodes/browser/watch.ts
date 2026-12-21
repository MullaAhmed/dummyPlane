/** `./link.ts` on the canvas on screen: outside the undo history, so that the chat's own Undo is the only step. */
import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { canvasStore } from "@/canvas/canvasStore";
import { allowRemoval } from "@/canvas/removalGuard";
import { nodesStore } from "@/store/nodes";
import { browsersLeavingWith, withBrowsersLeft, withBrowsersRevived } from "./link";

/** Nodes left the canvas on screen: the browsers of the chats among them leave too. */
export function onChatsGone(ids: readonly string[]) {
  if (ids.length === 0) return;
  // Deferred: changing the scene from inside onChange would re-enter it.
  requestAnimationFrame(() => {
    const api = canvasStore.getState().api;
    const elements = api?.getSceneElementsIncludingDeleted() ?? [];
    const { nodes } = nodesStore.getState();
    // A chat brought back meanwhile (an undo) keeps its browser.
    const gone = new Set(ids.filter((id) => !elements.some((e) => e.id === id && !e.isDeleted)));
    const leaving = new Set(browsersLeavingWith(elements, gone, nodes));
    if (!api || leaving.size === 0) return;
    allowRemoval(leaving);
    for (const id of leaving) nodesStore.getState().close(id);
    api.updateScene({ elements: withBrowsersLeft(elements, leaving, nodes), captureUpdate: CaptureUpdateAction.NEVER });
  });
}

/** From the scene's onChange: a chat brought back by an undo brings its browser back. */
export function watchBrowsers(elements: readonly ExcalidrawElement[]) {
  if (withBrowsersRevived(elements) === elements) return;
  requestAnimationFrame(() => {
    const api = canvasStore.getState().api;
    if (!api) return;
    const current = api.getSceneElementsIncludingDeleted();
    const back = withBrowsersRevived(current);
    if (back !== current) api.updateScene({ elements: back, captureUpdate: CaptureUpdateAction.NEVER });
  });
}
