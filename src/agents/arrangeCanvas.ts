import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { arrangeLayoutStore } from "@/app/arrangeLayoutSetting";
import { canvasStore } from "@/canvas/canvasStore";
import { keptActive } from "@/canvas/keptActive";
import { isMinimized } from "@/nodes/terminal/minimize";
import { isManagerNode } from "@/store/nodes";
import { linkGroupOptions } from "./agentLinks";
import { agentsArranged, arrangedElements, arrangesWholeCanvas, type ArrangeInput, type ArrangeScope } from "./arrange";
import type { ArrangeLayout } from "./arrangeLayout";
import { anchorsOf } from "./attachments";
import { isMissionBoard } from "./boardLinks";
import { sceneAccess } from "./sceneAccess";
import { viewOfScene } from "./sceneView";
import { withFamilyTree, withStripsOutFor } from "./families";
import { withRoomForGroups } from "./groupRoom";
import { spawnedBy } from "./spawnTree";
import { rerouteWires } from "./wires";
import { withWorkGathered } from "./workGather";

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
  // A family laid out downward as a tree has no strip any more: its folded agents are laid out with the others, each its
  // card. In every other layout the strip stays one thing, under the rest (./arrange.ts).
  const out = withStripsOutFor(elements, result.elements);
  const again = out === elements ? null : arrangedElements(arrangeInput(out, options));
  if (!again) return rerouteWires(result.elements, result.movedNodeIds);
  const came = out.filter((e, i) => e !== elements[i]).map((e) => e.id);
  return rerouteWires(again.elements, new Set([...again.movedNodeIds, ...came]));
}

type ArrangeOptions = { only?: readonly string[]; scope?: ArrangeScope; layout?: ArrangeLayout; undoable: boolean };

/**
 * `before` with what its agents made gathered in their groups (./workGather.ts: the drawings, outputs and boards that stand
 * loose, an agent in no group getting one), for the user's Arrange alone: Auto-arrange, which no undo takes back, makes no
 * group. With what is asked of the arrange then: the whole canvas stays the whole canvas, though the one terminal selected
 * stands in a group now.
 */
function gathered(workspaceId: string, before: readonly ExcalidrawElement[], options: ArrangeOptions): { elements: readonly ExcalidrawElement[]; options: ArrangeOptions } {
  if (!options.undoable) return { elements: before, options };
  const input = arrangeInput(before, options);
  // In a layout but the tree, what is in a group already is the layout's to place (./arrange.ts `laidApart`): only what comes in is lined up.
  const work = withWorkGathered(before, agentsArranged(input), { ...linkGroupOptions(workspaceId), isMissionBoard, lineUp: input.layout === "tree" });
  if (!work) return { elements: before, options };
  return { elements: rerouteWires(work.elements, new Set([...work.moved, ...work.frames])), options: arrangesWholeCanvas(input) ? { ...options, only: undefined, scope: "canvas" } : options };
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
 * arranged as a tree; in any other layout its finished agents stay in their strip. The user's Arrange gathers what each agent made first (`gathered`), in the same step: in its group,
 * in one column beside it for the tree, and in a layout but the tree each thing a node of its own that the layout places
 * (./arrange.ts `laidApart`). False when nothing moved.
 */
export function arrangeWorkspace(workspaceId: string, options: ArrangeOptions): boolean {
  const scene = sceneAccess(workspaceId);
  if (!scene) return false;
  const before = scene.elements();
  // A group one family fills, arranged as a tree, is its family's layout (./familyLayout.ts): the way back to it.
  const layout = options.layout ?? arrangeLayoutStore.getState().layout;
  const group = options.undoable && layout === "tree" && options.only?.length === 1 ? options.only[0] : null;
  const work = gathered(workspaceId, before, options);
  const family = group ? withFamilyTree(work.elements, group) : null;
  const laid = family ?? arranged(work.elements, work.options) ?? work.elements;
  // A group just made stood nowhere: what it covers of the blocks left out moves out of its way, as for one that grows.
  const next = work.elements === before ? laid : withRoomForGroups(before, laid);
  if (next === before) return false;
  if (!scene.shown) {
    scene.write(next);
    return true;
  }
  const api = canvasStore.getState().api;
  if (!api) return false;
  api.updateScene({ elements: next, ...keptActive(api.getAppState?.(), next), captureUpdate: options.undoable ? CaptureUpdateAction.IMMEDIATELY : CaptureUpdateAction.NEVER });
  return true;
}
