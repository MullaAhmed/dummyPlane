import type { ExcalidrawArrowElement, ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { madeBy } from "@/agents/attachments";
import { knownNode } from "@/agents/canvasAgents";
import { familyRoots, withFamilyLaidOut, withGroupAsArranged } from "@/agents/families";
import { withGroupsFitted } from "@/agents/groupFit";
import { overlap, PADDING, PADDING_TOP } from "@/agents/groupLayout";
import { withRoomForGroups } from "@/agents/groupRoom";
import { sceneAccess } from "@/agents/sceneAccess";
import { changed } from "@/agents/spawnLayout";
import { placeTerminal, type PlaceTerminal, type Point } from "@/agents/terminals";
import { isWire, wireFlagsOf, wireMark, withSpawnWires, withWire } from "@/agents/wires";
import { arrangedLayoutOf, groupInfoOf, insertIntoFrame, type Rect } from "@/canvas/groups";
import { heldOf } from "@/canvas/nests";
import { nodeKindOf } from "@/canvas/nodeElement";
import { isFoldedIn, withFoldedIn } from "@/canvas/strips";
import { getSetting, setSetting } from "@/ipc/db";
import { withBrowsersRevived } from "@/nodes/browser/link";
import { withNotesRevived } from "@/nodes/note/link";
import { expandedSize } from "@/nodes/terminal/minimize";
import { readSteps } from "@/nodes/steps";
import type { TerminalPayload } from "@/nodes/types";
import { closedHolding } from "@/store/closedCanvases";
import { nodesStore, terminalOf } from "@/store/nodes";
import { everyClosedCanvas } from "@/store/places";
import { threadOfPayload } from "./nodes";

/**
 * The card a closed chat had, for when the chat is opened again. What a chat made (its boards, outputs, drawings and
 * sub-agents) stays on the canvas as its card closes, and names that card by its id: on a card with another id nothing
 * is the chat's any more, and its group splits. So the chat opened again on that canvas gets its card's id back, with
 * its name, its title and steps, its place in its group and the lines to what it made, as an undo of its close would.
 *
 * Only while that card stands nowhere and something it made still stands there; else a chat opened is a new card, as
 * before. Not the links the person drew from it to anything else, nor its place under the agent that opened it: a link is
 * a permission. Nor on a mission under way: its Fleet keeps its own team.
 *
 * Kept in the settings, as a closed card's row is purged: the chat may be opened again after a restart.
 */
export interface GoneCard {
  nodeId: string;
  workspaceId: string;
  name: string;
  /** What it said under its name: the engine knows a chat by its agent's name alone. */
  shown: Pick<TerminalPayload, "title" | "autoTitle" | "steps">;
  /** Where it stood, at the size it has open. */
  at: Rect;
  frameId: string | null;
  /** What a line joined it to, of what it made: one the person took off stays off. */
  wired: string[];
}

export const GONE_CARDS_KEY = "chats.closedCards";
/** The latest closed are kept. */
const MOST = 200;

/** By thread, the last closed last. */
const kept = new Map<string, GoneCard>();
let reading: Promise<void> | undefined;

/** For the tests: as the app starts. */
export function forgetGoneCards() {
  kept.clear();
  reading = undefined;
}

const shownOf = ({ title, autoTitle, steps }: GoneCard["shown"]): GoneCard["shown"] => ({ title, ...(autoTitle !== undefined ? { autoTitle } : {}), ...(steps ? { steps } : {}) });

function readCard(raw: unknown): GoneCard | null {
  const { nodeId, workspaceId, name, shown, at, frameId, wired } = (raw ?? {}) as Partial<Record<keyof GoneCard, unknown>>;
  const { title, autoTitle, steps } = (shown ?? {}) as Partial<Record<"title" | "autoTitle" | "steps", unknown>>;
  const { x, y, width, height } = (at ?? {}) as Partial<Rect>;
  if (typeof nodeId !== "string" || !/^[\w-]+$/.test(nodeId) || typeof workspaceId !== "string" || ![x, y, width, height].every(Number.isFinite)) return null;
  return {
    nodeId,
    workspaceId,
    name: typeof name === "string" ? name : "",
    shown: shownOf({ title: typeof title === "string" ? title : "", autoTitle: typeof autoTitle === "string" ? autoTitle : undefined, steps: readSteps(steps) }),
    at: { x, y, width, height } as Rect,
    frameId: typeof frameId === "string" ? frameId : null,
    wired: Array.isArray(wired) ? wired.filter((id) => typeof id === "string") : [],
  };
}

/** Reads the saved ones, once a run; one closed meanwhile is newer than what was saved of its chat. */
function read(): Promise<void> {
  reading ??= getSetting<Record<string, unknown>>(GONE_CARDS_KEY).then(
    (saved) => {
      const since = [...kept];
      kept.clear();
      for (const [threadId, raw] of Object.entries(saved ?? {})) {
        const card = readCard(raw);
        if (card) kept.set(threadId, card);
      }
      for (const [threadId, card] of since) keep(threadId, card);
    },
    (error: unknown) => {
      reading = undefined;
      throw error;
    },
  );
  return reading;
}

function keep(threadId: string, card: GoneCard) {
  kept.delete(threadId);
  kept.set(threadId, card);
  for (const oldest of [...kept.keys()].slice(0, Math.max(0, kept.size - MOST))) kept.delete(oldest);
}

/** Saved over what was read alone: a list that could not be read is not written over. */
const save = () =>
  read()
    .then(() => setSetting(GONE_CARDS_KEY, Object.fromEntries(kept)))
    .catch((error: unknown) => console.warn("the cards of closed chats are not saved", error));

const endsOf = (wire: ExcalidrawElement) => {
  const { startBinding, endBinding } = wire as ExcalidrawArrowElement;
  return [startBinding?.elementId, endBinding?.elementId].filter((id): id is string => typeof id === "string");
};

/** A Fleet's session, a mission's Manager, a Decider: whoever has that place next is not the chat's to choose. */
const hasPost = ({ role, fleet, decider }: TerminalPayload) => Boolean(role ?? fleet ?? decider);

/** Whether `nodeId` is of the team of a mission under way, which would take it back into its team. */
const isOnMission = (nodeId: string) =>
  Object.values(nodesStore.getState().nodes).some(
    (record) => record.kind === "fleet" && (record.payload.mission?.state === "lancement" || record.payload.mission?.state === "en_cours") && record.payload.mission.members.some((member) => member.nodeId === nodeId),
  );

/** What is kept of card `nodeId`, just closed, and the chat it was; null when nothing it made stands without it, or for no such card. */
function goneFrom(nodeId: string): { threadId: string; card: GoneCard | null } | null {
  const record = nodesStore.getState().nodes[nodeId];
  const payload = terminalOf(record);
  const threadId = threadOfPayload(payload);
  if (!record || !payload || !threadId || hasPost(payload)) return null;
  const elements = sceneAccess(record.workspaceId)?.elements() ?? [];
  const element = elements.find((e) => e.id === nodeId);
  const made = madeBy(elements, nodeId);
  if (!element || made.size === 0) return { threadId, card: null };
  const size = payload.minimized ? expandedSize(payload) : (payload.askRoom?.from ?? element);
  // Its own list of lines: the lines themselves may be deleted with it already, or loose at its end.
  const lines = new Set(element.boundElements?.map((bound) => bound.id));
  const wired = elements.flatMap((e) => (lines.has(e.id) && e.type === "arrow" && isWire(e) ? endsOf(e) : [])).filter((id) => made.has(id));
  return {
    threadId,
    card: { nodeId, workspaceId: record.workspaceId, name: payload.name, shown: shownOf(payload), at: { x: element.x, y: element.y, width: size.width, height: size.height }, frameId: element.frameId, wired: [...new Set(wired)] },
  };
}

/** Keeps the card of each chat closed from now on. Returns the stop. */
export function installGoneCards(): () => void {
  void read().catch((error: unknown) => console.warn("the cards of closed chats are not known", error));
  return nodesStore.getState().onClose((nodeId) => {
    const gone = goneFrom(nodeId);
    if (!gone) return;
    // One that made nothing takes the place of none: what the chat made on the card before it is still that one's.
    if (gone.card) keep(gone.threadId, gone.card);
    else if (kept.get(gone.threadId)?.nodeId === nodeId) kept.delete(gone.threadId);
    else return;
    void save();
  });
}

/** Whether a card with this id stands on any canvas, open, closed or not read this run. */
function stands(nodeId: string, workspaceId: string): boolean {
  if (sceneAccess(workspaceId)?.elements().some((e) => e.id === nodeId && !e.isDeleted)) return true;
  if (closedHolding(everyClosedCanvas(), (agent) => agent.id === nodeId)) return true;
  return knownNode(nodeId) !== undefined && !nodesStore.getState().isClosed(nodeId);
}

/** The card chat `threadId` had on canvas `workspaceId` and gets back there; null when it is to be a new one. */
export async function goneCardOf(threadId: string, workspaceId: string): Promise<GoneCard | null> {
  await read().catch(() => undefined);
  const gone = kept.get(threadId);
  if (!gone || gone.workspaceId !== workspaceId || stands(gone.nodeId, workspaceId) || isOnMission(gone.nodeId)) return null;
  return madeBy(sceneAccess(workspaceId)?.elements() ?? [], gone.nodeId).size > 0 ? gone : null;
}

const spawnerOf = (nodeId: string) => terminalOf(nodesStore.getState().nodes[nodeId])?.spawnedBy;
const within = (inner: Rect, outer: Rect) => inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;
const find = (elements: readonly ExcalidrawElement[], id: string | null) => elements.find((e) => e.id === id && !e.isDeleted);
const isClear = (elements: readonly ExcalidrawElement[], card: ExcalidrawElement) =>
  !elements.some((e) => !e.isDeleted && e.id !== card.id && nodeKindOf(e) !== null && !isFoldedIn(e) && overlap(e, card) > 0);

/** `elements` with the lines of card `gone` to what it made that stands, its sub-agents too. */
function withItsLines(elements: readonly ExcalidrawElement[], gone: GoneCard): readonly ExcalidrawElement[] {
  const made = madeBy(elements, gone.nodeId);
  const lined = gone.wired.filter((id) => made.has(id) && spawnerOf(id) !== gone.nodeId).reduce<readonly ExcalidrawElement[]>((next, id) => withWire(next, gone.nodeId, id), elements);
  return withSpawnWires(lined, spawnerOf).elements;
}

/** `elements` with the families of the group `frameId` laid out round who came back to it, or the group as its own Arrange left it. */
function settledIn(elements: readonly ExcalidrawElement[], frameId: string): readonly ExcalidrawElement[] {
  if (arrangedLayoutOf(find(elements, frameId))) return withGroupAsArranged(elements, frameId) ?? elements;
  let next = elements;
  for (const root of familyRoots(elements)) if (find(next, root)?.frameId === frameId) next = withFamilyLaidOut(next, root) ?? next;
  return next;
}

/**
 * `elements` with `element`, the card of a chat opened again, as the card `gone` it had. In its group where that stands: at
 * its place, the others back where they stood with it (`@/agents/groupFit`); once they were moved, at the head of its
 * sub-agents, else in the free cell nearest its place. In no group: at its place, or the nearest one free. What it made is
 * on its lines again, its quick note and its browser beside it. The scene itself when that card stands: an undo was quicker.
 */
export function withCardBack(elements: readonly ExcalidrawElement[], element: ExcalidrawElement, gone: GoneCard): readonly ExcalidrawElement[] {
  const was = elements.find((e) => e.id === gone.nodeId);
  if (was && !was.isDeleted) return elements;
  // Its old lines stay off, but for the ones drawn here: the upkeep would bring each back with it, the links of the person too.
  const rest = elements
    .filter((e) => e !== was)
    .map((e) => (e.isDeleted && e.type === "arrow" && isWire(e) && endsOf(e).includes(gone.nodeId) ? changed(e, { customData: { ...e.customData, dummyplane: wireMark(wireFlagsOf(e)) } }) : e));
  // What the layouts keep on a card, the order of its sub-agents say, but for a strip it was folded in.
  const customData = was ? withFoldedIn(was.customData, null) : element.customData;
  const card = { ...element, ...gone.at, customData, version: (was?.version ?? 0) + element.version } as ExcalidrawElement;
  const dressed = (scene: readonly ExcalidrawElement[]) => withItsLines(withBrowsersRevived(withNotesRevived(scene)), gone);

  const frame = find(rest, gone.frameId);
  const info = frame ? groupInfoOf(frame) : null;
  if (!frame || !info || heldOf(frame).length > 0) return dressed(placeTerminal(rest, card, null));
  const { width, height } = gone.at;
  /** The card at `at`, or where the group's fit puts it back, its group laid out round it; null when it would stand on something, or out of its group. */
  const standing = (at: Point, ownPlace: boolean) => {
    const back = insertIntoFrame(rest, { ...card, x: at.x, y: at.y, frameId: frame.id } as ExcalidrawElement, frame);
    const whole = withGroupsFitted(rest, back) ?? back;
    const itself = find(whole, card.id)!;
    if (ownPlace && !(within(itself, find(whole, frame.id)!) && isClear(whole, itself))) return null;
    const open = itself.width === width && itself.height === height ? whole : whole.map((e) => (e === itself ? changed(e, { width, height }) : e));
    const laid = settledIn(dressed(open), frame.id);
    return isClear(laid, find(laid, card.id)!) ? withRoomForGroups(rest, laid) : null;
  };
  // The head of a family is where its group starts from: its agents make room for it, as they stood without it.
  const heads = [...madeBy(rest, card.id)].some((id) => find(rest, id)?.frameId === frame.id && nodeKindOf(find(rest, id)!) === "terminal");
  const corner = { x: frame.x + PADDING, y: frame.y + PADDING_TOP };
  const stood = info.folded ? null : (standing(gone.at, true) ?? (heads ? standing(within(gone.at, frame) ? gone.at : corner, false) : null));
  if (stood) return stood;
  const center = { x: gone.at.x + width / 2, y: gone.at.y + height / 2 };
  return withRoomForGroups(rest, settledIn(dressed(placeTerminal(rest, card, frame.id, [], center)), frame.id));
}

/** How `addTerminal` places the card of a chat opened again as the one it had. */
export const inPlaceOf = (gone: GoneCard): PlaceTerminal => (elements, element) => withCardBack(elements, element, gone);

/**
 * Saves the rows of card `gone`, which a save of the scene may have dropped while it was still off it, and of what came back
 * with it: its quick note, its browser. The canvas on screen does so by itself.
 */
export function persistBack({ nodeId, workspaceId }: GoneCard) {
  const { nodes, isClosed, persist } = nodesStore.getState();
  void persist(nodeId);
  for (const e of sceneAccess(workspaceId)?.elements() ?? []) if (!e.isDeleted && nodes[e.id] && isClosed(e.id)) void persist(e.id);
}
