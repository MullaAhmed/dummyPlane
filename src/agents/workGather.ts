import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { agentDrawings, boxOfElements, drawingMarkOf } from "@/canvas/drawings";
import { lockedForGood } from "@/canvas/eraserLock";
import { groupInfoOf, type Rect } from "@/canvas/groups";
import { nodeKindOf } from "@/canvas/nodeElement";
import { notesByHost, notesStandingWith } from "@/nodes/note/link";
import { anchorsOf, gatheredData, isGroupItem, isKeptOut } from "./attachments";
import { isByHand, printOf, type Work } from "./familyLayout";
import { takesIn, withJoined, withNotesBack } from "./groupGather";
import { boundsOf, freeSpotClear } from "./groupLayout";
import { besideAgentWhole, splitFamily, type LinkGroupOptions } from "./linkGroup";
import { drawnObstacles } from "./placeBeside";
import { newGroupFrame, wholeDrawings } from "./selectionGroup";
import { changed, spawnTreeOf } from "./spawnLayout";

/**
 * What agents made, gathered: each agent's outputs, boards and drawings in its group with it, in one straight column
 * beside it (the user, 2026-12-18, on an agent with its output and four drawings around it, made before an agent's work
 * went in its group: "the diagram are all over the place and not arranged"). For the user's Arrange (./arrangeCanvas.ts),
 * which laid out nodes and left every loose drawing where it was, and for the group an agent gets as it makes its next
 * thing (./agentWork.ts), where a drawing the new frame happened to cover stayed out of the column.
 *
 * - An agent in no group gets one around it and what it made, as it does for the next thing it makes; with the same
 *   refusals as a link (./linkGroup.ts): a mission's Manager, one in a frame drawn by hand, one whose spawn tree the group
 *   would split. Those are left as they stand.
 * - An agent in a group: what it made that stands loose joins it. In a family's group the drawings go where that layout
 *   puts them (./familyLayout.ts). Not a folded group, a group of groups, nor a mission's.
 * - The column: right of the agent, under a quick note that stands there, a frieze and air apart (`printOf`, as the family's
 *   layout has it beside a sub-agent). One that stands straight already keeps its order; else the boards and outputs come
 *   first, then the drawings, each in the order they came. It goes clear, whole, of the loose drawings that stay: the
 *   user's sketches, other agents'.
 * - Never moved: what the user locked, took out of the group or dragged in it by hand, or put in another frame; nor a board
 *   a Fleet's mission runs on, which stays beside its Fleet.
 *
 * Pure: elements in, elements out. Nothing else makes room here, nor is a group that stood fitted around what came in:
 * the caller lays the scene out next.
 */

/**
 * A link's options, and whether a board is one a Fleet's mission runs on (`@/agents/boardLinks`), never taken from it.
 * `lineUp` false: what stands in the agent's group already stays where it is, and only what comes in is put in the column,
 * as a place to start from: the user's Arrange in a layout but the tree, which then lays out each thing an agent made as
 * a node of its own (./arrange.ts `laidApart`). True when absent.
 */
export type GatherOptions = LinkGroupOptions & { isMissionBoard?: (boardId: string) => boolean; lineUp?: boolean };

/** What the gathering did: the scene, the groups it made or added to, and the nodes that moved, for their wires to be routed again. */
export interface Gathered {
  elements: readonly ExcalidrawElement[];
  frames: ReadonlySet<string>;
  moved: ReadonlySet<string>;
}

/** Two things stand in one column: their left sides, within rounding. */
const IN_LINE = 1;

/**
 * What `agentId` made that stands in the frame `home`, or loose: its outputs and boards, then its drawings, each whole with
 * the labels the user typed in its shapes. Not what the user pinned, took out or placed by hand, nor a mission's board (see above).
 */
export function workAround(elements: readonly ExcalidrawElement[], agentId: string, home: string | null, isMissionBoard: GatherOptions["isMissionBoard"] = undefined): Work[] {
  const live = elements.filter((e) => !e.isDeleted);
  const here = (e: ExcalidrawElement) => (e.frameId === null || e.frameId === home) && !lockedForGood(e) && !isKeptOut(e) && !isByHand(e);
  const anchorOf = anchorsOf(elements);
  const made: Work[] = [];
  for (const e of live) {
    if (!isGroupItem(e) || !here(e) || (nodeKindOf(e) === "kanban" && isMissionBoard?.(e.id))) continue;
    const attachment = anchorOf(e);
    if (attachment && !attachment.beside && attachment.anchor === agentId) made.push({ elements: [e], box: { x: e.x, y: e.y, width: e.width, height: e.height } });
  }
  for (const members of agentDrawings(elements).values()) {
    if (drawingMarkOf(members[0])?.drawnBy !== agentId) continue;
    const ids = wholeDrawings(live, new Set(members.map((m) => m.id)));
    const whole = live.filter((e) => ids.has(e.id));
    // All of it in the group, or all of it loose: one the user pulled apart is theirs.
    if (whole.some((m) => !here(m) || m.frameId !== whole[0].frameId)) continue;
    made.push({ elements: whole, box: boxOfElements(members) });
  }
  return made;
}

/** `work` in the order of its column: top to bottom when it stands in one, else as it is given. */
function inColumnOrder(work: readonly Work[]): Work[] {
  const down = [...work].sort((a, b) => a.box.y - b.box.y);
  const straight = down.every((w, i) => Math.abs(w.box.x - down[0].box.x) <= IN_LINE && (i === 0 || w.box.y >= down[i - 1].box.y + down[i - 1].box.height - IN_LINE));
  return straight ? down : [...work];
}

/** `elements` with `work` in a column beside `agent`, clear of `obstacles` and of `avoid` as one block; itself when it stands so. */
function inColumn(elements: readonly ExcalidrawElement[], agent: ExcalidrawElement, work: readonly Work[], obstacles: readonly Rect[], avoid: readonly Rect[]): readonly ExcalidrawElement[] {
  const print = printOf(agent, false, inColumnOrder(work), notesByHost(elements).get(agent.id) ?? []);
  const spots = print.work.map(({ item, at }) => ({ item, x: agent.x + at.x, y: agent.y + at.y, width: item.box.width, height: item.box.height }));
  const block = boundsOf(spots);
  const clear = freeSpotClear(block, obstacles, avoid);
  const shifts = new Map<string, { dx: number; dy: number }>();
  for (const { item, x, y } of spots) {
    const dx = x + clear.x - block.x - item.box.x;
    const dy = y + clear.y - block.y - item.box.y;
    if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) for (const e of item.elements) shifts.set(e.id, { dx, dy });
  }
  if (shifts.size === 0) return elements;
  return elements.map((e) => {
    const by = shifts.get(e.id);
    return by ? changed(e, { x: e.x + by.dx, y: e.y + by.dy }) : e;
  });
}

/**
 * `elements` with what each of `agentIds` made gathered into its group (see above); null when all of it stands so already.
 * `avoid`: what a column keeps clear of besides (an occupied lane).
 */
export function withWorkGathered(elements: readonly ExcalidrawElement[], agentIds: readonly string[], options: GatherOptions, avoid: readonly Rect[] = []): Gathered | null {
  const byId = new Map(elements.filter((e) => !e.isDeleted).map((e) => [e.id, e]));
  const madeBy = (scene: readonly ExcalidrawElement[], id: string, home: string | null) => workAround(scene, id, home, options.isMissionBoard);
  // Who is gathered, and the group each stands in (null: it gets one).
  const homes = new Map<string, string | null>();
  for (const id of agentIds) {
    const agent = byId.get(id);
    if (!agent || nodeKindOf(agent) !== "terminal" || options.isManager(id)) continue;
    const frame = agent.frameId ? byId.get(agent.frameId) : undefined;
    if (frame) {
      if (groupInfoOf(frame) && takesIn(frame) && !options.missionGroups.has(frame.id)) homes.set(id, frame.id);
    } else if (splitFamily(elements, [id], new Set(), options.parentOf) === null) homes.set(id, null);
  }
  // The loose drawings that stay: a column goes clear of them.
  const gathering = new Set<string>([...homes].flatMap(([id, home]) => madeBy(elements, id, home).flatMap((w) => w.elements.map((e) => e.id))));
  const staying = elements.filter((e) => !e.isDeleted && e.frameId === null && nodeKindOf(e) === null && !gathering.has(e.id));

  let next = elements;
  const frames = new Set<string>();
  for (const [id, home] of homes) {
    const work = madeBy(next, id, home);
    const loose = work.filter((w) => w.elements[0].frameId === null);
    if (work.length === 0) continue;
    // One with sub-agents, or one of them: its group's layout has its work where it goes; only what is loose comes in.
    if (home && (spawnTreeOf(next, options.parentOf, id)?.ids.size ?? 0) > 1) {
      for (const drawing of loose) {
        if (nodeKindOf(drawing.elements[0]) !== null) continue;
        next = besideAgentWhole(next, new Set(drawing.elements.map((e) => e.id)), id, avoid);
        frames.add(home);
      }
      continue;
    }
    // Laid out by the layout after: only what comes in is lined up, where it starts from.
    const lined = home && options.lineUp === false ? loose : work;
    if (lined.length === 0) continue;
    const before = next;
    // As it stands now: the group of one gathered before it may have grown, and moved it out of its way.
    const agent = next.find((e) => e.id === id)!;
    // Its quick notes first: one left far off goes back beside it, where the column starts.
    const noted = home ? next : withNotesBack(next, new Set([id])).elements;
    const beside = { x: agent.x + agent.width, y: agent.y, width: agent.width, height: agent.height };
    next = inColumn(noted, agent, lined, drawnObstacles(staying, beside), avoid);
    if (home) {
      next = loose.length > 0 ? withJoined(next, new Map(loose.flatMap((w) => w.elements.map((e) => [e.id, home] as const)))) : next;
      if (next !== before) frames.add(home);
      continue;
    }
    const members = new Set([id, ...work.flatMap((w) => w.elements.map((e) => e.id))]);
    const now = madeBy(next, id, null);
    const notes = notesStandingWith(agent, notesByHost(next).get(id) ?? []);
    const frame = newGroupFrame(next, boundsOf([agent, ...notes, ...now.map((w) => w.box)]), options.pantheon([id]), [id]);
    next = withJoined([...next, frame], new Map([...members].map((member) => [member, frame.id] as const)));
    frames.add(frame.id);
  }
  if (next === elements) return null;
  const stood = new Map(elements.map((e) => [e.id, e]));
  // What came into a group that stood already is marked so, for an undo not to read as the user taking it out.
  const cameIn = (e: ExcalidrawElement) => e.frameId !== null && stood.has(e.frameId) && stood.get(e.id)?.frameId === null && (isGroupItem(e) || drawingMarkOf(e) !== null);
  next = next.map((e) => (cameIn(e) ? changed(e, { customData: gatheredData(e.customData) }) : e));
  const moved = new Set(next.filter((e) => nodeKindOf(e) !== null && stood.get(e.id) !== e).map((e) => e.id));
  return { elements: next, frames, moved };
}
