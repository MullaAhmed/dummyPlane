import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { arrangeLayoutStore } from "@/app/arrangeLayoutSetting";
import { canvasStore } from "@/canvas/canvasStore";
import { isMinimized } from "@/nodes/terminal/minimize";
import { isManagerNode } from "@/store/nodes";
import { arrangedElements, arrangesWholeCanvas, type ArrangeInput, type ArrangeScope } from "./arrange";
import type { ArrangeLayout } from "./arrangeLayout";
import { anchorsOf } from "./attachments";
import { sceneAccess } from "./sceneAccess";
import { viewOfScene } from "./sceneView";
import { withFamilyTree, withStripsOutFor } from "./families";
import { spawnedBy } from "./spawnTree";
import { rerouteWires } from "./wires";

/** What an arrange of `elements` reads: the scene, the selection asked for, and the layout (the setting's when none is given). */
function arrangeInput(
  elements: readonly ExcalidrawElement[],
  options: { only?: readonly string[]; scope?: ArrangeScope; layout?: ArrangeLayout; undoable: boolean },
): ArrangeInput {
  const { view } = canvasStore.getState();
  return {
    elements,
    parentOf: spawnedBy,
    isMinimized,
    attachedTo: anchorsOf(elements),
    only: options.only,
    scope: options.scope,
    layout: options.layout ?? arrangeLayoutStore.getState().layout,
    aspect: view.width > 0 && view.height > 0 ? view.width / view.height : undefined,
    view: viewOfScene(elements),
    clearTreeMarks: options.undoable,
    isDownRoot: isManagerNode,
  };
}

/**
 * Whether an Arrange of `only` (as the palette's Arrange asks it: the selection when it holds several elements or lies in
 * one group, else the canvas) takes the whole canvas of this workspace, whether or not anything would move. False without a scene.
 */
export function arrangeCoversCanvas(workspaceId: string, only?: readonly string[]): boolean {
  const scene = sceneAccess(workspaceId);
  return scene !== null && arrangesWholeCanvas(arrangeInput(scene.elements(), { only, undoable: true }));
}

/** `elements` arranged, the wires of what moved routed again; null when nothing moves. */
function arranged(elements: readonly ExcalidrawElement[], options: { only?: readonly string[]; scope?: ArrangeScope; layout?: ArrangeLayout; undoable: boolean }): readonly ExcalidrawElement[] | null {
  const result = arrangedElements(arrangeInput(elements, options));
  if (!result) return null;
  // A group its own Arrange lays out has no strip any more: its folded agents are laid out with the others, each its card.
  const out = withStripsOutFor(elements, result.elements);
  const again = out === elements ? null : arrangedElements(arrangeInput(out, options));
  if (!again) return rerouteWires(result.elements, result.movedNodeIds);
  const came = out.filter((e, i) => e !== elements[i]).map((e) => e.id);
  return rerouteWires(again.elements, new Set([...again.movedNodeIds, ...came]));
}

/**
 * Arranges a workspace's canvas (see ./arrange.ts) in the chosen layout (the
 * "Arrange layout" setting): the selection `only` when it holds several elements
 * (never the whole canvas then, even for one block), else everything (or as `scope` asks: the whole canvas, or the selection
 * alone), attached items with their anchors (./attachments.ts), in `layout`
 * when one is asked for (the group's "Arrange as a tree"); the wires of
 * whatever moved routed again. Asked for by the user, one undoable step; by Auto-arrange,
 * outside the undo history (an undo must take back what the user did, not
 * the tidying after it). The user's Arrange in another layout than the tree
 * lays a tree it laid out downward back into its flowchart, its mark taken
 * off, in that step; Auto-arrange leaves it downward. A group that one family fills is back in its family's layout when
 * arranged as a tree. False when nothing moved.
 */
export function arrangeWorkspace(workspaceId: string, options: { only?: readonly string[]; scope?: ArrangeScope; layout?: ArrangeLayout; undoable: boolean }): boolean {
  const scene = sceneAccess(workspaceId);
  if (!scene) return false;
  const before = scene.elements();
  // A group one family fills, arranged as a tree, is its family's layout (./familyLayout.ts): the way back to it.
  const layout = options.layout ?? arrangeLayoutStore.getState().layout;
  const group = options.undoable && layout === "tree" && options.only?.length === 1 ? options.only[0] : null;
  const family = group ? withFamilyTree(before, group) : null;
  const next = family ?? arranged(before, options);
  if (!next || next === before) return false;
  if (!scene.shown) {
    scene.write(next);
    return true;
  }
  const api = canvasStore.getState().api;
  if (!api) return false;
  api.updateScene({ elements: next, captureUpdate: options.undoable ? CaptureUpdateAction.IMMEDIATELY : CaptureUpdateAction.NEVER });
  return true;
}
