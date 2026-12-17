import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { arrangedLayoutOf, arrangedOrderOf, groupInfoOf, withArrangedLayout, type Rect } from "@/canvas/groups";
import { heldOf, nestIdsOf } from "@/canvas/nests";
import { nodeKindOf } from "@/canvas/nodeElement";
import { settleNotes } from "@/nodes/note/link";
import { isManagerNode, nodesStore, terminalOf } from "@/store/nodes";
import { arrangedElements } from "./arrange";
import { anchorsOf } from "./attachments";
import { isDownTree, layoutSpawnTree, spawnTreeOf } from "./spawnLayout";
import { rerouteWires } from "./wires";

/**
 * A group shrinks when an agent leaves it (the user's report, 2026-12-17: "if agents close then the groups should
 * resize"). A frame only ever grew (./frameFit.ts, the spawn layout's `frameHolding`): when a member closed (its
 * header's Close, Delete, close_agent, a sub-agent's close) or left the group (dragged out, "Remove from group", moved
 * into another group), the frame kept its size around a hole. Now the group is laid out again where it stands, its
 * frame fitted to what remains (its members, their quick notes, outputs and boards): in the layout its own Arrange gave
 * it (`arrangedLayoutOf`), else as the canvas's Arrange tidies a group (its grid, a spawn tree whole, no mark written).
 * What stands around it keeps its place: a frame that shrinks frees room, it pulls nothing back.
 *
 * The undo that brings the member back brings the group back as it stood: the fit is written outside the undo history,
 * so the frame keeps on it what stood before (`FIT_FROM`); a member that comes back (an undo of its close, of its drag
 * out) into a group whose other members still stand where the fit put them takes the frame and every member back to
 * those places. Pure: the scene goes in, the scene comes out.
 */

/** The mark a fitted frame keeps, in its element's `customData`: where it and its members stood before (`Fitted`). */
export const FIT_FROM = "fitFrom";

interface Fitted {
  /** The frame and each of its members (the ones that left too) before the fit. */
  rects: Record<string, Rect>;
  /** Where the fit put the members that stayed: still there, nothing has moved them since. */
  fit: Record<string, Rect>;
  /** The members that left. */
  left: string[];
  /** The layout its own Arrange gave the group, and the order of its agents in it, before the fit (`arrangedLayoutOf`). */
  layout?: ReturnType<typeof arrangedLayoutOf>;
  order?: string[];
}

const rectOf = (e: Rect): Rect => ({ x: e.x, y: e.y, width: e.width, height: e.height });
const same = (a: Rect, b: Rect) => Math.abs(a.x - b.x) <= 0.5 && Math.abs(a.y - b.y) <= 0.5 && Math.abs(a.width - b.width) <= 0.5 && Math.abs(a.height - b.height) <= 0.5;
const random = () => Math.floor(Math.random() * 2 ** 31);
const changed = <T extends ExcalidrawElement>(e: T, fields: Partial<T>): T => ({ ...e, ...fields, version: e.version + 1, versionNonce: random(), updated: Date.now() });

function fittedOf(frame: ExcalidrawElement): Fitted | null {
  const raw = frame.customData?.[FIT_FROM] as Partial<Fitted> | undefined;
  if (!raw || typeof raw !== "object" || !raw.rects || !raw.fit || !Array.isArray(raw.left)) return null;
  return raw as Fitted;
}

function withoutFit(customData: ExcalidrawElement["customData"]): Record<string, unknown> {
  const { [FIT_FROM]: _gone, ...rest } = customData ?? {};
  return rest;
}

/** Who spawned a terminal, as its node keeps it. */
function spawnerOf(nodeId: string): string | null {
  const record = nodesStore.getState().nodes[nodeId];
  return record?.kind === "terminal" ? (record.payload.spawnedBy ?? null) : null;
}

const isMinimized = (id: string) => terminalOf(nodesStore.getState().nodes[id])?.minimized === true;

/** The groups that fit: unfolded, not a group of groups (it follows its groups, ./nests.ts). */
function fits(frame: ExcalidrawElement, nests: ReadonlySet<string>): boolean {
  const info = groupInfoOf(frame);
  return !frame.isDeleted && info !== null && !info.folded && !nests.has(frame.id) && heldOf(frame).length === 0;
}

/** The live nodes whose frame is `frameId`: its members (its wires and drawings aside). */
const membersOf = (elements: readonly ExcalidrawElement[], frameId: string) => elements.filter((e) => !e.isDeleted && e.frameId === frameId && nodeKindOf(e) !== null);

/**
 * `elements` with each spawn tree of the group `frameId` laid out again (its flowchart, or downward from a Manager), as
 * the spawn reflow does once one of its agents closed: the group's tidy moves a tree whole, as it stands, and would
 * fit the frame around the hole the agent left in it. On a canvas not shown the reflow comes after this fit.
 */
function treesClosedUp(elements: readonly ExcalidrawElement[], frameId: string): readonly ExcalidrawElement[] {
  let next = elements;
  const done = new Set<string>();
  for (const member of membersOf(elements, frameId)) {
    if (done.has(member.id) || nodeKindOf(member) !== "terminal") continue;
    const tree = spawnTreeOf(next, spawnerOf, member.id);
    if (!tree) continue;
    for (const id of tree.ids) done.add(id);
    if (tree.ids.size < 2) continue;
    const byId = new Map(next.map((e) => [e.id, e]));
    next = layoutSpawnTree(next, spawnerOf, member.id, (id) => isManagerNode(id) || isDownTree(byId.get(id))) ?? next;
  }
  return next;
}

/** `elements` with the group `frameId` laid out again where it stands, its frame fitted (see the top of this file). */
function laidOut(before: readonly ExcalidrawElement[], frameId: string, layout: ReturnType<typeof arrangedLayoutOf>): ExcalidrawElement[] | null {
  const elements = layout ? before : treesClosedUp(before, frameId);
  const input = { elements, parentOf: spawnerOf, isMinimized, attachedTo: anchorsOf(elements), only: [frameId], scope: "selection" as const };
  // In the layout and the order it kept, as the spawn reflow lays it out (./spawnTree.ts `laidOutInGroup`); else tidied
  // as the canvas's Arrange tidies a group, no layout written on it.
  const result = layout ? arrangedElements({ ...input, layout, clearTreeMarks: true, isDownRoot: isManagerNode, keepOrder: true }) : arrangedElements(input);
  if (result) return [...rerouteWires(result.elements, result.movedNodeIds)];
  return elements === before ? null : [...elements];
}

/**
 * `after`, a change of `before`, with each group a member left laid out again and its frame fitted to what remains, the
 * frame marked with where all stood (`FIT_FROM`); and each group a member came back to as it stood before that fit, when
 * its other members stand where the fit put them. Not a folded group, a group of groups, nor one left with no member
 * (it goes, or stays empty, as before). Null when no group changes.
 */
export function withGroupsFitted(before: readonly ExcalidrawElement[], after: readonly ExcalidrawElement[]): ExcalidrawElement[] | null {
  const nests = nestIdsOf(after);
  const was = new Map(before.filter((e) => !e.isDeleted).map((e) => [e.id, e]));
  let next: ExcalidrawElement[] | null = null;
  const scene = () => next ?? after;
  for (const frame of after) {
    if (!fits(frame, nests)) continue;
    const current = scene().find((e) => e.id === frame.id)!;
    const members = membersOf(scene(), frame.id);
    const ids = new Set(members.map((m) => m.id));
    const then = membersOf(before, frame.id);

    // Back: a member the fit saw leave stands again, the others where the fit put them.
    const fitted = fittedOf(current);
    if (fitted) {
      // Closed and brought back (an undo of its close), or back in this frame (an undo of its drag out).
      const back = scene().filter((e) => !e.isDeleted && fitted.left.includes(e.id) && (!was.has(e.id) || (e.frameId === frame.id && was.get(e.id)!.frameId !== frame.id)));
      if (back.length > 0) {
        const stayed = members.filter((m) => !fitted.left.includes(m.id));
        const untouched = stayed.every((m) => fitted.fit[m.id] !== undefined && same(fitted.fit[m.id], m));
        const whole = Object.keys(fitted.fit).every((id) => ids.has(id));
        const backIds = new Set(back.map((e) => e.id));
        next = scene().map((e) => {
          if (e.id !== frame.id) return e;
          if (!untouched || !whole) return changed(e, { customData: withoutFit(e.customData) });
          // Its layout's order with the agent back in its place, as it was.
          const data = fitted.layout ? withArrangedLayout(withoutFit(e.customData), fitted.layout, fitted.order ?? []) : withoutFit(e.customData);
          return changed(e, { ...fitted.rects[e.id], customData: data });
        });
        if (untouched && whole) next = next.map((e) => {
          if (e.id === frame.id) return e;
          const rect = fitted.rects[e.id];
          if (!rect || (!ids.has(e.id) && !backIds.has(e.id))) return e;
          return changed(e, { ...rect, ...(backIds.has(e.id) ? { frameId: frame.id } : {}) });
        });
        continue;
      }
    }

    // Left: an agent it held before is gone, or in no frame of its own any more. Not an output or a board: one the user
    // dragged out stays where it was let go, and one a closing group frees is no reason to lay the group out.
    const left = then.filter((m) => nodeKindOf(m) === "terminal" && !ids.has(m.id)).map((m) => m.id);
    if (left.length === 0 || !members.some((m) => nodeKindOf(m) === "terminal")) continue;
    const laid = laidOut(scene(), frame.id, arrangedLayoutOf(current));
    const base = laid ?? scene();
    const rects: Record<string, Rect> = { [frame.id]: rectOf(was.get(frame.id) ?? current) };
    for (const m of then) rects[m.id] = rectOf(m);
    const fit: Record<string, Rect> = {};
    for (const m of membersOf(base, frame.id)) fit[m.id] = rectOf(m);
    const stood = was.get(frame.id) ?? current;
    const mark: Fitted = { rects, fit, left, ...(arrangedLayoutOf(stood) ? { layout: arrangedLayoutOf(stood), order: arrangedOrderOf(stood) } : {}) };
    next = base.map((e) => (e.id === frame.id ? changed(e, { customData: { ...e.customData, [FIT_FROM]: mark } }) : e));
  }
  // Their quick notes beside them where they now stand (src/nodes/note).
  return next ? [...settleNotes(next)] : null;
}
