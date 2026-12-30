import { asLaunchedChat, launchesChat } from "@/engine/launchChat";
import { CaptureUpdateAction, newElementWith } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { revealNode } from "@/canvas/arrive";
import { canvasStore } from "@/canvas/canvasStore";
import { groupInfoOf, groupOf, insertIntoFrame, withFoldedDrawingsShown, withGroupFolded, type Rect } from "@/canvas/groups";
import { allowRemoval } from "@/canvas/removalGuard";
import { createNodeElement, nodeKindOf, nodeLink } from "@/canvas/nodeElement";
import { foldedInOf, stripMarkOf, stripPlaceOf, withFoldedIn, withStripMark, withStripPlace } from "@/canvas/strips";
import { fleetTypeIdFor } from "@/fleetTypes/choice";
import { expandedSize } from "@/nodes/terminal/minimize";
import { disposeTerminal, markForAutostart, startUnseen } from "@/nodes/terminal/registry";
import { browsersLeavingWith, withBrowsersLeft } from "@/nodes/browser/link";
import { notesLeavingWith, remapCopiedNotes, withNotesLeft } from "@/nodes/note/link";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore, terminalOf } from "@/store/nodes";
import { uiStore } from "@/store/ui";
import { workspaceOf } from "@/store/places";
import { announceArrival, IN_VIEW, type Arrival } from "./arrivals";
import { chatModeOf, nextChatModeOf } from "@/engine/chatMode";
import { cloneTerminalPayload } from "./clone";
import { closingNeedsAsk } from "./closeAsk";
import { laneCovers } from "./laneCover";
import { watchLaunched } from "./firstQuestion";
import { groupBoxesOf } from "./frameFit";
import { arrangeInFrame, freeCellClear, freeSpotClear, NODE_GAP } from "./groupLayout";
import { heldOf } from "@/canvas/nests";
import { withRoomForGroups } from "./groupRoom";
import { nameForNewAgent, pantheonsForCopiedGroups } from "./naming";
import { personMayStart } from "./personStart";
import { sceneAccess } from "./sceneAccess";
import { withSpawnedChildren } from "./spawnFamily";
import { reflowSpawnTreesOf } from "./spawnTree";

export interface Point {
  x: number;
  y: number;
}

/** How long Excalidraw is given to mount what is in sight: it starts those itself, sized by their host. */
export const MOUNT_WAIT_MS = 100;

/**
 * Starts a terminal that arrived on its own. Out of sight, or in another workspace, nothing will mount it. In sight, it is
 * mounted within a render, and that first mount starts it at its size: only one still waiting after `MOUNT_WAIT_MS` starts here
 * (a timer, since frames stop while the window is minimized).
 */
export function startArrival(nodeId: string, payload: TerminalPayload, shown: boolean) {
  if (shown) setTimeout(() => startUnseen(nodeId, payload), MOUNT_WAIT_MS);
  else startUnseen(nodeId, payload);
}

/** How a new terminal goes into the scene, as it stands once the node exists: the scene written, in one step. */
export type PlaceTerminal = (elements: readonly ExcalidrawElement[], element: ExcalidrawElement) => readonly ExcalidrawElement[];

/**
 * `elements` with `element` in the first free cell of the group `groupId` (grown if it was full, what the frame then
 * covers moved out of its way: ./groupRoom.ts), or, in none, at the nearest spot clear of the nodes and group frames,
 * and of `avoid` (an occupied lane, `laneCovers`): where a new terminal goes. `near`, the scene point the user asked
 * for it at (a right click, the placement ghost): in a group, the free cell nearest it rather than the first one.
 */
export function placeTerminal(
  elements: readonly ExcalidrawElement[],
  element: ExcalidrawElement,
  groupId: string | null,
  avoid: readonly Rect[] = [],
  near?: Point,
): ExcalidrawElement[] {
  // A group of groups takes no agent of its own (./nests.ts): one asked into it opens free, clear of its frame.
  const frame = groupId ? elements.find((e) => e.id === groupId && !e.isDeleted && groupInfoOf(e) && heldOf(e).length === 0) : undefined;
  return frame ? withRoomForGroups(elements, joinGroup(elements, element, frame, avoid, near)) : [...elements, placeFree(elements, element, avoid)];
}

/**
 * Adds a terminal centered on `center` (scene coordinates), or in the first
 * free cell of the group `groupId`, and starts it. It comes
 * into view unless `arrival` says it arrives on its own: then the view stays,
 * the keyboard too, and a notice tells of it. `place` writes it into the
 * scene with what goes with it, one undo step (spawn_agent's group and wire);
 * `placeTerminal` by default. `id`, for the card of a chat that had one (`@/engine/goneCards`): a new one's own by default.
 */
export async function addTerminal(
  workspaceId: string,
  payload: TerminalPayload,
  center: Point,
  groupId: string | null = null,
  arrival: Arrival = IN_VIEW,
  // One that arrives without moving the view (a mission's member while the person types) keeps out from under an occupied lane.
  place: PlaceTerminal = (elements, element) => placeTerminal(elements, element, groupId, arrival.reveal ? [] : laneCovers(workspaceId)),
  id?: string,
): Promise<string | null> {
  if (!sceneAccess(workspaceId)) return null;
  const element = createNodeElement("terminal", center, id);
  // The node row must exist before the process can save its scrollback.
  await nodesStore.getState().create(element.id, { workspaceId, kind: "terminal", payload });
  markForAutostart(element.id);
  // Read after the wait: the scene may have changed meanwhile, and the user may have left it.
  const scene = sceneAccess(workspaceId);
  if (!scene) return null;
  scene.write(place(scene.elements(), element));
  // Out of sight, Excalidraw would neither show it nor start its agent; in another workspace nothing mounts it at all.
  if (scene.shown && arrival.reveal) {
    if (arrival.alongside) revealNode(element.id, { alongside: arrival.alongside });
    else revealNode(element.id);
    return element.id;
  }
  startArrival(element.id, payload, scene.shown);
  if (!arrival.reveal) announceArrival(workspaceId, arrival.source, [{ nodeId: element.id, name: payload.name }]);
  return element.id;
}

/**
 * `element` moved to the nearest spot that covers no node nor group frame of
 * `elements` (NODE_GAP apart), so two terminals never end up one on top of the other.
 */
function placeFree(elements: readonly ExcalidrawElement[], element: ExcalidrawElement, avoid: readonly Rect[]): ExcalidrawElement {
  const obstacles = elements
    .filter((e) => !e.isDeleted && (nodeKindOf(e) !== null || e.type === "frame"))
    .map(({ x, y, width, height }) => ({ x, y, width, height }));
  const spot = freeSpotClear(element, obstacles, avoid);
  return spot.x === element.x && spot.y === element.y ? element : newElementWith(element, { x: spot.x, y: spot.y });
}

/**
 * `elements` with `element` in the first free cell of `frame` (the one nearest `near`, when given), grown if it was full,
 * left of `avoid` (an occupied lane) when it can.
 */
function joinGroup(elements: readonly ExcalidrawElement[], element: ExcalidrawElement, frame: ExcalidrawElement, avoid: readonly Rect[] = [], near?: Point) {
  // Its members and their quick notes, which stand in the frame beside them (./frameFit.ts): a cell clear of both.
  const placed = freeCellClear(frame, groupBoxesOf(elements, frame.id), avoid, near);
  // Joining unfolds the group: its drawings show again with it.
  return [
    ...withFoldedDrawingsShown(
      insertIntoFrame(
        elements,
        newElementWith(element, { x: placed.cell.x, y: placed.cell.y, frameId: frame.id }),
        newElementWith(frame, { width: placed.frame.width, height: placed.frame.height, customData: withGroupFolded(frame.customData, false) }),
      ),
    ),
  ];
}

/**
 * The copy of agent `sourceId`'s payload `source`, named `name`: a chat's in the mode it runs in; a Claude terminal's is
 * a new chat too, as every agent the person starts (Batman, 2026-12-21; `@/engine/launchChat`), but those that stay
 * terminals (another account, Ollama). Any other CLI's is that CLI's terminal.
 */
async function agentCopyOf(source: TerminalPayload, name: string, sourceId: string): Promise<TerminalPayload> {
  const copy = cloneTerminalPayload(source, name, source.engine ? (nextChatModeOf(sourceId) ?? chatModeOf(sourceId)) : undefined);
  if (copy.engine || copy.agent !== "claude") return copy;
  return launchesChat(copy.agent, copy) ? asLaunchedChat(copy) : copy;
}

/** "Duplicate" of the header: a copy of the agent to the right of the node, or in its group's grid. */
export async function duplicateTerminal(workspaceId: string, nodeId: string) {
  const element = canvasStore.getState().api?.getSceneElements().find((e) => e.id === nodeId);
  const source = terminalOf(nodesStore.getState().nodes[nodeId]);
  if (!element || !source) return;
  if (!(await personMayStart(workspaceId, [source.agent], source.cwd))) return;
  const group = groupOf(canvasStore.getState().frames, nodeId);
  // Right of the source, NODE_GAP apart; addTerminal then moves it clear of any neighbour.
  const center = { x: element.x + element.width * 1.5 + NODE_GAP, y: element.y + element.height / 2 };
  const name = await nameForNewAgent(workspaceId, group?.group.pantheon);
  // A copy the user asked for: its first question (trust this folder?) is theirs, and waits as any question does.
  const copy = await agentCopyOf(source, name, nodeId);
  const added = await addTerminal(workspaceId, copy, center, group?.id ?? null);
  // A chat has no CLI screen whose first question there is to watch.
  if (!copy.engine) watchLaunched([added]);
}

/**
 * Gives terminal elements copied by Excalidraw (Ctrl+D, copy-paste) a node of
 * their own, then points their link at it. They start like any new agent.
 */
export async function adoptCopies(workspaceId: string, copies: readonly { id: string; sourceId: string }[]) {
  const api = canvasStore.getState().api;
  if (!api) return;
  const refused = new Set<string>();
  // A group copied whole takes a pantheon of its own: its agents are named from it.
  const workspacePantheon = workspaceOf(workspaceId)?.pantheon;
  const pantheons = pantheonsForCopiedGroups(api.getSceneElementsIncludingDeleted(), new Set(copies.map((copy) => copy.id)), workspacePantheon);
  for (const { id, sourceId } of copies) {
    const source = nodesStore.getState().nodes[sourceId];
    if (!source) continue;
    if (source.kind === "fleet") {
      // A fleet runs on the Fleet's CLI: without it, the copy is taken back.
      // Imported late: the fleet module reaches this one through the canvas.
      const { fleetMayStart } = await import("@/fleet/fleets");
      if (!(await fleetMayStart(workspaceId))) {
        refused.add(id);
        continue;
      }
      // A copied fleet keeps its name and its type (when the project still has it: a type is only ever stored as one it has);
      // its session, created when shown, and its wires are its own.
      const fleetTypeId = source.payload.fleetTypeId ? await fleetTypeIdFor(workspaceId, source.payload.fleetTypeId) : undefined;
      await nodesStore.getState().create(id, { workspaceId, kind: "fleet", payload: { name: source.payload.name, ...(fleetTypeId ? { fleetTypeId } : {}) } });
      continue;
    }
    if (source.kind === "file") {
      await nodesStore.getState().create(id, { workspaceId, kind: "file", payload: { ...source.payload } });
      continue;
    }
    // A copy of a chat's browser shows the same chat's tabs: it opens none.
    if (source.kind === "browser") {
      await nodesStore.getState().create(id, { workspaceId, kind: "browser", payload: { ...source.payload } });
      continue;
    }
    if (source.kind === "output") {
      // A copied output shows the same content; its agent can only update the one it made.
      await nodesStore.getState().create(id, { workspaceId, kind: "output", payload: { ...source.payload } });
      continue;
    }
    if (source.kind === "note") {
      // A copied note keeps its text, then lives on its own.
      await nodesStore.getState().create(id, { workspaceId, kind: "note", payload: { ...source.payload } });
      continue;
    }
    if (source.kind === "kanban") {
      // A copied board starts with the same columns and cards, then lives on its own.
      await nodesStore.getState().create(id, { workspaceId, kind: "kanban", payload: structuredClone(source.payload) });
      continue;
    }
    if (!(await personMayStart(workspaceId, [source.payload.agent], source.payload.cwd))) {
      refused.add(id);
      continue;
    }
    const frameId = api.getSceneElementsIncludingDeleted().find((e) => e.id === id)?.frameId;
    const group = canvasStore.getState().frames.find((f) => f.id === frameId);
    const name = await nameForNewAgent(workspaceId, (frameId ? pantheons.get(frameId) : undefined) ?? group?.group?.pantheon);
    const copy = await agentCopyOf(source.payload, name, sourceId);
    // Called before the copy's node row exists, so the registry's own chat guard cannot see it: read the copy's payload here.
    if (!copy.engine) markForAutostart(id);
    await nodesStore.getState().create(id, { workspaceId, kind: "terminal", payload: copy });
  }
  if (refused.size) removeNodes([...refused]);
  const ids = new Set(copies.map((copy) => copy.id).filter((id) => !refused.has(id)));
  // A minimized terminal's copy starts open: its element takes the size the card stood for.
  const fullSizes = new Map(
    copies.flatMap(({ id, sourceId }) => {
      const source = terminalOf(nodesStore.getState().nodes[sourceId]);
      return ids.has(id) && source?.minimized ? [[id, expandedSize(source)] as const] : [];
    }),
  );
  const scene = api.getSceneElementsIncludingDeleted();
  const homes = new Set(scene.filter((e) => ids.has(e.id)).map((e) => e.frameId));
  const linked = scene
    .map((e) => (homes.has(e.id) && groupInfoOf(e)?.folded ? newElementWith(e, { customData: withGroupFolded(e.customData, false) }) : e))
    .map((e) => {
      const pantheon = pantheons.get(e.id);
      if (pantheon) return newElementWith(e, { customData: { ...e.customData, dummyplane: { ...(e.customData?.dummyplane as object), pantheon } } });
      const size = fullSizes.get(e.id);
      if (!ids.has(e.id)) return e;
      // A copy of an agent folded in its group's strip, or of its note, is in none: the strip is the original's.
      const folded = foldedInOf(e);
      const out = folded ? { locked: false, ...(folded.size ?? {}) } : {};
      const customData = folded || stripMarkOf(e) || stripPlaceOf(e) ? { customData: withStripPlace(withStripMark(withFoldedIn(e.customData, null), null), null) } : {};
      return newElementWith(e, { link: nodeLink(nodeKindOf(e) ?? "terminal", e.id), ...customData, ...out, ...(size ?? {}) });
    });
  // A note copied with its terminal stands beside the terminal's copy.
  const copyOf = new Map(copies.filter(({ id }) => ids.has(id)).map(({ id, sourceId }) => [sourceId, id]));
  const notes = new Set(copies.filter(({ id, sourceId }) => ids.has(id) && nodesStore.getState().nodes[sourceId]?.kind === "note").map(({ id }) => id));
  api.updateScene({
    elements: [...remapCopiedNotes(withFoldedDrawingsShown(withRoomForGroups(linked, alignCopies(linked, ids))), copyOf, notes)],
    captureUpdate: CaptureUpdateAction.NEVER,
  });
}

/** Copies made inside a group (Ctrl+D, copy-paste) take its first free cells too. */
function alignCopies(elements: readonly ExcalidrawElement[], copyIds: ReadonlySet<string>): ExcalidrawElement[] {
  const byFrame = new Map<string, string[]>();
  for (const e of elements) {
    if (copyIds.has(e.id) && e.frameId && nodeKindOf(e) === "terminal") byFrame.set(e.frameId, [...(byFrame.get(e.frameId) ?? []), e.id]);
  }
  let result = [...elements];
  for (const [frameId, ids] of byFrame) {
    const frame = result.find((e) => e.id === frameId && !e.isDeleted);
    if (!frame || !groupInfoOf(frame)) continue;
    const members = result.filter((e) => !e.isDeleted && e.frameId === frameId && !copyIds.has(e.id));
    const placed = arrangeInFrame(frame, members, ids.length);
    const cells = new Map(ids.map((id, i) => [id, placed.cells[i]]));
    result = result.map((e) => {
      const cell = cells.get(e.id);
      if (cell) return newElementWith(e, { x: cell.x, y: cell.y });
      if (e.id === frameId) return newElementWith(e, { width: placed.frame.width, height: placed.frame.height });
      return e;
    });
  }
  return result;
}

/**
 * Deletes elements in one step, their closing confirmed or needing none: the
 * removal guard lets them go. Undo brings them back, stopped. `release` are
 * nodes taken out of a group deleted with them, in that step: they stay.
 */
export function removeNodes(ids: readonly string[], release: readonly string[] = []) {
  const api = canvasStore.getState().api;
  if (!api) return;
  const elements = api.getSceneElementsIncludingDeleted();
  // Only those really leaving: the guard forgets a pass when a node goes, so one already gone would keep its pass for later.
  const removed = new Set(elements.filter((e) => ids.includes(e.id) && !e.isDeleted).map((e) => e.id));
  // Taken out of a group that goes with them, in the same step: they stay, in no group.
  const freed = new Set(elements.filter((e) => release.includes(e.id) && !e.isDeleted && !removed.has(e.id) && e.frameId !== null && removed.has(e.frameId)).map((e) => e.id));
  allowRemoval(removed);
  api.updateScene({
    elements: elements.map((e) => (removed.has(e.id) ? newElementWith(e, { isDeleted: true }) : freed.has(e.id) ? newElementWith(e, { frameId: null }) : e)),
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
}

/**
 * Removes `ids` from a scene not on screen: no canvas will free their terminals, nor take their notes along. Every note of
 * a host that goes, written or empty, goes with it, marked as gone with it, so that an undo that brings the host back
 * brings the note back (`withNotesLeft`, `withNotesRevived`: src/nodes/note); on screen `onNodesGone` does the same.
 */
export function removeFromStoredScene(workspaceId: string, ids: ReadonlySet<string>) {
  const scene = sceneAccess(workspaceId);
  if (!scene || scene.shown) return;
  const elements = scene.elements();
  const terminals = elements.filter((e) => ids.has(e.id) && nodeKindOf(e) === "terminal").map((e) => e.id);
  const leaving = new Set(notesLeavingWith(elements, ids));
  const { nodes } = nodesStore.getState();
  const browsers = new Set(browsersLeavingWith(elements, ids, nodes));
  scene.write(withBrowsersLeft(withNotesLeft(elements, leaving), browsers, nodes).map((e) => (ids.has(e.id) && !e.isDeleted ? newElementWith(e, { isDeleted: true }) : e)));
  // Their rows closed, as a closed terminal's: no late save of a note's text writes one again once the scene's save has purged it.
  for (const id of [...leaving, ...browsers]) nodesStore.getState().close(id);
  for (const id of terminals) disposeTerminal(id);
  reflowSpawnTreesOf(workspaceId, terminals);
}

export function removeNode(nodeId: string) {
  removeNodes([nodeId]);
}

/**
 * "Close" of the header: a running agent asks for confirmation first, as does one being started again (its old process gone, its
 * new one on its way), and one whose sub-agents (spawn_agent) are still on the canvas: they may close with it. A finished
 * install closes without a question (`closingNeedsAsk`). `remove`: how one that needs no question goes, off screen
 * (`./closeAnywhere.ts`).
 */
export function requestClose(nodeId: string, remove: () => void = () => removeNode(nodeId)) {
  const closing = withSpawnedChildren({ agents: [nodeId], remove: [nodeId] });
  if (closingNeedsAsk(nodeId) || closing.children) uiStore.getState().setClosing(closing);
  else remove();
}
