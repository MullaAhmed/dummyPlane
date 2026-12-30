import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { drawingIdOf, drawingMarkOf } from "@/canvas/drawings";
import { groupInfoOf } from "@/canvas/groups";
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
 *   a link that groups agents, an agent dropped into a frame, and the group a
 *   family gets at its first sub-agent (./spawnGroup.ts) take them in with their
 *   agents (`isGroupItem`), each placed beside its agent as above when it stood
 *   elsewhere, the frame grown to hold it;
 * - Arrange makes an output or a board of a terminal in a group (`isGroupItem`)
 *   that stands outside every frame a member of that group, beside its agent
 *   (`strandedItems`, ./arrange.ts `strandedTakenIn`), but for one the user
 *   dragged out of the frame, which is marked (`withKeptOutMarked`, watched in
 *   ./groupItemsWatch.ts) and left out. Any other item outside the frame of its
 *   anchor's group is no member of it (closing, ungrouping and the grid's free
 *   cells go by the frame): it stays outside the frame and goes with the side
 *   of the frame it stands by, as the frame fits its members again; or,
 *   `beside`, it keeps its place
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

/** A chat's browser (src/nodes/browser): attached to that chat's card. */
export const browserChat: AnchorRule = (element) => {
  if (nodeKindOf(element) !== "browser") return null;
  const record = nodesStore.getState().nodes[element.id];
  return record?.kind === "browser" ? record.payload.chatId : null;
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
 * What agent `agentId` made that stands in `elements`, whether the agent does or not: the boards it opened, the outputs it
 * showed, its drawings and its sub-agents, each of which keeps its id.
 */
export function madeBy(elements: readonly ExcalidrawElement[], agentId: string): Set<string> {
  const { nodes } = nodesStore.getState();
  const spawned = (e: ExcalidrawElement) => {
    const record = nodeKindOf(e) === "terminal" ? nodes[e.id] : undefined;
    return record?.kind === "terminal" && record.payload.spawnedBy === agentId;
  };
  const none = new Map<string, ExcalidrawElement>();
  const its = (e: ExcalidrawElement) => markedAnchor(e, none) === agentId || outputSource(e, none) === agentId || (drawingIdOf(e) !== null && drawingMarkOf(e)!.drawnBy === agentId) || spawned(e);
  return new Set(elements.filter((e) => !e.isDeleted && e.id !== agentId && its(e)).map((e) => e.id));
}

/**
 * An item that goes into its anchor's group with it, a member of the frame: an output an agent showed, a board it
 * opened (open_board marks it `attachedTo` its caller), a chat's browser. A quick note stays in no frame, beside its
 * host (`beside`).
 */
export function isGroupItem(element: ExcalidrawElement): boolean {
  const kind = nodeKindOf(element);
  return kind === "output" || kind === "kanban" || kind === "browser";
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

/** Every rule; the first that names a live element wins: a board a Fleet's mission runs on is the Fleet's, whichever agent opened it. */
export const ANCHOR_RULES: readonly AnchorRule[] = [missionAnchor, markedAnchor, outputSource, browserChat, noteHost];

/** `customData` key of an output, a board or a drawing the user took out of its agent's group frame (`withKeptOutMarked`). */
const KEPT_OUT = "keptOut";

/** Whether the user took `element` out of its agent's group frame: no grouping pulls it back in (`strandedItems`). */
export function isKeptOut(element: ExcalidrawElement): boolean {
  return element.customData?.[KEPT_OUT] === true;
}

/**
 * `customData` key of what the user's Arrange took into a group that stood already (./workGather.ts). An undo takes it out
 * of the frame again, the mark with it, where a drag out of the frame leaves the mark on: the one is not the user's
 * wish to keep it out, the other is (`withKeptOutMarked`).
 */
const GATHERED = "gathered";

const isGathered = (element: ExcalidrawElement | undefined): boolean => element?.customData?.[GATHERED] === true;

/** `customData` of an element Arrange takes into its agent's group. */
export const gatheredData = (customData: ExcalidrawElement["customData"]): Record<string, unknown> => ({ ...customData, [GATHERED]: true });

/** `element` with `fields`, its version bumped as Excalidraw's newElementWith does (tests cannot load Excalidraw). */
function bumped<T extends ExcalidrawElement>(element: T, fields: Partial<T>): T {
  return { ...element, ...fields, version: element.version + 1, versionNonce: Math.floor(Math.random() * 2 ** 31), updated: Date.now() };
}

/**
 * `element` marked as kept out of its group (itself when it is): the user took it out ("Remove from group", an agent's
 * update_group), and it may still stand under the frame, which fits what is left: no rule that takes in what stands in a
 * frame pulls it back (./groupGather.ts). A drop in the frame, an add or a new group take the mark off.
 */
export function withKeptOut<T extends ExcalidrawElement>(element: T): T {
  if (isKeptOut(element)) return element;
  return bumped(element, { customData: { ...element.customData, [KEPT_OUT]: true } } as unknown as Partial<T>);
}

/** `element` no longer marked as kept out (itself when it is not): it joins a group because the frame covers it, or the user picked it. */
export function withoutKeptOut<T extends ExcalidrawElement>(element: T): T {
  if (!isKeptOut(element)) return element;
  const { [KEPT_OUT]: _gone, ...rest } = element.customData ?? {};
  return bumped(element, { customData: rest } as Partial<T>);
}

/**
 * The outputs and boards of the agents `anchorIds` that belong in their group but stand in no frame: shown or opened
 * before their agent was grouped, or placed outside it. Not the ones the user took out of the frame (`isKeptOut`), nor
 * a quick note (`beside`: it stays in no frame). `elements` is scanned once; `anchorOf` is `anchorsOf(elements)` by default.
 */
export function strandedItems(
  elements: readonly ExcalidrawElement[],
  anchorIds: ReadonlySet<string>,
  anchorOf: (element: ExcalidrawElement) => Attachment | null = anchorsOf(elements),
): ExcalidrawElement[] {
  return elements.filter((e) => {
    if (e.isDeleted || e.frameId || !isGroupItem(e) || isKeptOut(e)) return false;
    const attachment = anchorOf(e);
    return attachment !== null && !attachment.beside && anchorIds.has(attachment.anchor);
  });
}

/**
 * `after`, a change of `before` made by the user, with what that change says about the outputs, boards and agents' drawings in a group:
 * - one the user took out of its agent's group frame, the agent staying in it, is marked kept out: a regrouping
 *   (Group, a link, the family's group) leaves it where it is, as the user put it. An item that leaves with its agent
 *   (Remove from group, Ungroup, closing the group) is not: the agent left too; nor one an undo of the Arrange that
 *   gathered it takes out again (`GATHERED`);
 * - one back in its agent's frame is no longer marked.
 * `after` itself when nothing changed.
 */
export function withKeptOutMarked(before: readonly ExcalidrawElement[], after: readonly ExcalidrawElement[]): readonly ExcalidrawElement[] {
  const was = new Map(before.filter((e) => !e.isDeleted).map((e) => [e.id, e]));
  const live = new Map(after.filter((e) => !e.isDeleted).map((e) => [e.id, e]));
  const anchorOf = anchorsOf(after);
  let changed = false;
  const next = after.map((e) => {
    const author = e.isDeleted ? null : drawingMarkOf(e)?.drawnBy;
    if (e.isDeleted || !(isGroupItem(e) || author)) return e;
    const attachment = author ? { anchor: author } : anchorOf(e);
    const anchor = attachment && !attachment.beside ? live.get(attachment.anchor) : undefined;
    const home = anchor?.frameId ? live.get(anchor.frameId) : undefined;
    if (!anchor || !home || groupInfoOf(home) === null) return e;
    if (isKeptOut(e)) {
      if (e.frameId !== home.id) return e;
      changed = true;
      return withoutKeptOut(e);
    }
    const left = was.get(e.id)?.frameId;
    if (left !== home.id || e.frameId === home.id || was.get(anchor.id)?.frameId !== home.id) return e;
    if (isGathered(was.get(e.id)) && !isGathered(e)) return e;
    changed = true;
    return bumped(e, { customData: { ...e.customData, [KEPT_OUT]: true } });
  });
  return changed ? next : after;
}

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
