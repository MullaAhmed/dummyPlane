import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { nodeKindOf } from "@/canvas/nodeElement";
import { noteLinkOf } from "@/nodes/note/link";
import { isManagerRecord, nodesStore } from "@/store/nodes";

/**
 * Items attached to an anchor: a quick note beside its terminal, the output an
 * agent showed beside itself, the board it opened (open_board). Arrange
 * (./arrange.ts) moves an item with its anchor as one block:
 *
 * - inside a group, an item in its anchor's frame shares the anchor's place in
 *   the grid, where it stood beside it. An agent in a group shows its output
 *   and opens its board there, members of the frame (./placeBeside.ts); "Group",
 *   a link that groups agents, and the group a family gets at its first
 *   sub-agent (./spawnGroup.ts) take them in with their agents (`isGroupItem`);
 * - Arrange never makes an item outside the frame of its anchor's group a
 *   member of it (closing, ungrouping and the grid's free cells go by the
 *   frame): one the user dragged out, or shown before outputs went in. It
 *   stays outside the frame and goes with the side of the frame it stands by,
 *   as the frame fits its members again; or, `beside`, it keeps its place
 *   beside its anchor wherever that goes in the grid, and the grid makes room
 *   for it there (a quick note, which its own watch keeps beside its host);
 * - on the canvas, the item and its anchor's block (a group, a spawn tree, a
 *   node alone) move together: a mission's board with its Fleet, its Manager
 *   with the board, the Manager's team with it as its spawn tree, the whole
 *   as one block whose shape Arrange keeps.
 *
 * A feature plugs in one of two ways: its element names its anchor in
 * `customData.attachedTo` (nothing else to do), or it adds a rule to
 * ANCHOR_RULES, which may read the scene or a store (an output's source agent
 * is in its node's payload).
 */

/** An item's anchor, and how it goes with it in a group (see above). */
export interface Attachment {
  anchor: string;
  beside?: boolean;
}

/** What `element` is attached to, read from `scene` (the live elements by id) or elsewhere: an anchor's id, or an Attachment; null for none. */
export type AnchorRule = (element: ExcalidrawElement, scene: ReadonlyMap<string, ExcalidrawElement>) => string | Attachment | null | undefined;

/** The plainest plug: the item's element names its anchor's id in `customData.attachedTo`. */
export const markedAnchor: AnchorRule = (element) => {
  const id = element.customData?.attachedTo;
  return typeof id === "string" ? id : null;
};

/** What an agent showed with show_output (src/nodes/output): attached to that agent, its payload's source. */
export const outputSource: AnchorRule = (element) => {
  if (nodeKindOf(element) !== "output") return null;
  const record = nodesStore.getState().nodes[element.id];
  return record?.kind === "output" ? record.payload.source : null;
};

/**
 * A quick note (src/nodes/note): kept beside the terminal or Fleet it was
 * written for, its host, whose id its element keeps in `customData.note.of`.
 */
export const noteHost: AnchorRule = (element) => {
  const of = noteLinkOf(element)?.of;
  return of ? { anchor: of, beside: true } : null;
};

/**
 * A Fleet's mission (src/mission): its Kanban board (`mission.board`) is
 * attached to the Fleet, its Manager terminal to that board, or to the Fleet
 * when the board is gone.
 */
export const missionAnchor: AnchorRule = (element, scene) => {
  const nodes = nodesStore.getState().nodes;
  const kind = nodeKindOf(element);
  if (kind === "kanban") {
    const fleet = Object.entries(nodes).find(([, record]) => record.kind === "fleet" && record.payload.mission?.board === element.id);
    return fleet?.[0] ?? null;
  }
  if (kind !== "terminal") return null;
  const record = nodes[element.id];
  if (!isManagerRecord(record) || record?.kind !== "terminal" || !record.payload.fleet) return null;
  const fleet = nodes[record.payload.fleet];
  const board = fleet?.kind === "fleet" ? fleet.payload.mission?.board : undefined;
  return board && scene.has(board) ? board : record.payload.fleet;
};

/**
 * An item that goes into its anchor's group with it, a member of the frame: an output an agent showed, a board it
 * opened (open_board marks it `attachedTo` its caller). A quick note stays in no frame, beside its host (`beside`).
 */
export function isGroupItem(element: ExcalidrawElement): boolean {
  const kind = nodeKindOf(element);
  return kind === "output" || kind === "kanban";
}

/**
 * For a group made around agents (./spawnGroup.ts): the agent each output or board of `elements` goes in with
 * (`isGroupItem`); null for anything else, a quick note included.
 */
export function groupItemAnchors(elements: readonly ExcalidrawElement[]): (element: ExcalidrawElement) => string | null {
  const anchorOf = anchorsOf(elements);
  return (element) => {
    const attachment = isGroupItem(element) ? anchorOf(element) : null;
    return attachment && !attachment.beside ? attachment.anchor : null;
  };
}

/** Every rule; the first that names a live element wins. */
export const ANCHOR_RULES: readonly AnchorRule[] = [markedAnchor, outputSource, noteHost, missionAnchor];

/**
 * For Arrange: what each element of `elements` is attached to, by `rules`.
 * Only a live element other than the item itself counts as an anchor.
 */
export function anchorsOf(elements: readonly ExcalidrawElement[], rules: readonly AnchorRule[] = ANCHOR_RULES): (element: ExcalidrawElement) => Attachment | null {
  const scene = new Map(elements.filter((e) => !e.isDeleted).map((e) => [e.id, e]));
  return (element) => {
    for (const rule of rules) {
      const found = rule(element, scene);
      const attachment = typeof found === "string" ? { anchor: found } : found;
      if (attachment && attachment.anchor !== element.id && scene.has(attachment.anchor)) return attachment;
    }
    return null;
  };
}
