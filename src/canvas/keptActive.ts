import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { AppState } from "@excalidraw/excalidraw/types";

/**
 * What `updateScene` takes besides `next` for the node being worked in to stay active: Excalidraw knows it by the element
 * object, and one the app moves or resizes is another object. Nothing to add when it is untouched, or there is none.
 */
export function keptActive(appState: Partial<Pick<AppState, "activeEmbeddable">> | undefined, next: readonly ExcalidrawElement[]): { appState?: Pick<AppState, "activeEmbeddable"> } {
  const active = appState?.activeEmbeddable;
  const replaced = active ? next.find((e) => e.id === active.element.id) : undefined;
  return active && replaced && replaced !== active.element ? { appState: { activeEmbeddable: { ...active, element: replaced as typeof active.element } } } : {};
}
