import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { AppState } from "@excalidraw/excalidraw/types";
import { closingNeedsAsk } from "@/agents/closeAsk";
import { withSpawnedChildren } from "@/agents/spawnFamily";
import { isWire } from "@/agents/wires";
import { uiStore, type ClosingAgents, type LeavingThing } from "@/store/ui";
import { nodeKindOf } from "./nodeElement";

/**
 * Delete, Backspace, Excalidraw's own menu and Ctrl+X on a selection that holds a running agent: the question comes
 * before anything is taken off (scripts/excalidraw-ask-delete.mjs), so that Cancel has nothing to put back, and the yes
 * takes the whole selection in one step. The removal guard (./removalGuard.ts) stays for what is known only once it is
 * done: an undo, a redo, an imported scene.
 */

type Deleting = Pick<AppState, "selectedElementIds" | "editingLinearElement">;

const isAgent = (element: ExcalidrawElement) => ["terminal", "fleet"].includes(nodeKindOf(element) ?? "");

/** What an element that is no agent is called in the question; null for a text that goes with the shape it is written in. */
function thingOf(element: ExcalidrawElement): LeavingThing | null {
  const kind = nodeKindOf(element);
  if (kind !== null) return kind === "terminal" || kind === "fleet" ? null : kind;
  if (element.type === "frame" || element.type === "magicframe") return "group";
  if (isWire(element)) return "link";
  return element.type === "text" && element.containerId ? null : "drawing";
}

/**
 * The question to ask before the selection is deleted; null when it holds no agent whose closing asks. As Excalidraw
 * deletes it: a shape's text goes with it, and what a selected frame holds stays, in no frame, unless it is selected too.
 */
export function deletionToAsk(elements: readonly ExcalidrawElement[], { selectedElementIds, editingLinearElement }: Deleting, needsAsk: (nodeId: string) => boolean = closingNeedsAsk): ClosingAgents | null {
  // The key takes points off the line being edited, not the selection.
  if (editingLinearElement) return null;
  const live = elements.filter((e) => !e.isDeleted);
  const selected = new Set(live.filter((e) => selectedElementIds[e.id]).map((e) => e.id));
  const leaving = live.filter((e) => selected.has(e.id) || (e.type === "text" && e.containerId !== null && selected.has(e.containerId)));
  const all = leaving.filter(isAgent).map((e) => e.id);
  const running = all.filter(needsAsk);
  if (running.length === 0) return null;

  const stopped = all.filter((id) => !running.includes(id));
  const gone = new Set(leaving.map((e) => e.id));
  const release = live.filter((e) => e.frameId !== null && gone.has(e.frameId) && !gone.has(e.id)).map((e) => e.id);
  const others: Partial<Record<LeavingThing, number>> = {};
  const counted = new Set<string>();
  for (const element of leaving) {
    const thing = thingOf(element);
    // Shapes grouped together are one drawing to the user.
    const key = (thing === "drawing" ? element.groupIds.at(-1) : undefined) ?? element.id;
    if (!thing || counted.has(key)) continue;
    counted.add(key);
    others[thing] = (others[thing] ?? 0) + 1;
  }
  return {
    // The running ones first: the question is about them.
    agents: [...running, ...stopped],
    remove: [...gone],
    ...(release.length > 0 ? { release } : {}),
    ...(stopped.length > 0 ? { stopped } : {}),
    ...(counted.size > 0 ? { others } : {}),
  };
}

/** Asks when it must. True: the canvas deletes nothing, the dialog's yes will. */
function askDelete(elements: readonly ExcalidrawElement[], appState: AppState): boolean {
  const closing = deletionToAsk(elements, appState);
  if (closing) uiStore.getState().setClosing(withSpawnedChildren(closing));
  return closing !== null;
}

/** For the canvas's life. Returns what stops it. */
export function installDeleteAsk(): () => void {
  const hook = globalThis as { dpAskDelete?: typeof askDelete; dpAsksDelete?: boolean };
  // A build made without the rewrite: only the removal guard is left, which asks once the selection is gone.
  if (!hook.dpAsksDelete) console.warn("Excalidraw was built without excalidraw-ask-delete.mjs: a delete is asked about only once it is done");
  hook.dpAskDelete = askDelete;
  return () => {
    if (hook.dpAskDelete === askDelete) delete hook.dpAskDelete;
  };
}
