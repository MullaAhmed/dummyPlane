import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { arrangedLayoutOf, arrangedOrderOf, groupInfoOf, withArrangedLayout, type Rect } from "@/canvas/groups";
import { heldOf, nestIdsOf } from "@/canvas/nests";
import { nodeKindOf } from "@/canvas/nodeElement";
import { settleNotes } from "@/nodes/note/link";
import { isManagerNode, nodesStore, terminalOf } from "@/store/nodes";
import { arrangedElements } from "./arrange";
import { anchorsOf } from "./attachments";
import { familyLaidOut, inFamilyGroup } from "./families";
import { isDownTree, layoutSpawnTree, spawnTreeOf } from "./spawnLayout";
import { viewOfScene } from "./sceneView";
import { isWire, rerouteWires } from "./wires";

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
 * out) into a group whose other members still stand as the fit put them takes the frame, every member and the drawings
 * the fit moved back to those places, where the group now stands: one pushed or dragged since goes back whole there,
 * the member with it. The scene goes in, the scene comes out; who spawned whom and the view are read from the stores.
 */

/** The mark a fitted frame keeps, in its element's `customData`: where it and its members stood before (`Fitted`). */
export const FIT_FROM = "fitFrom";

interface Fitted {
  /** The frame, each of its members (the ones that left too) and the drawings the fit moved, before it. */
  rects: Record<string, Rect>;
  /** Where the fit put the members that stayed, and those drawings: all still there, or all as far from it, nothing has moved one alone since. */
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

/** The live drawn elements whose frame is `frameId`, which a fit moves as it does its members; its wires follow their ends. */
const drawnIn = (elements: readonly ExcalidrawElement[], frameId: string) => elements.filter((e) => !e.isDeleted && e.frameId === frameId && nodeKindOf(e) === null && !isWire(e));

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
    if (inFamilyGroup(next, member.id)) {
      next = familyLaidOut(next, member.id) ?? next;
      continue;
    }
    const byId = new Map(next.map((e) => [e.id, e]));
    next = layoutSpawnTree(next, spawnerOf, member.id, (id) => isManagerNode(id) || isDownTree(byId.get(id))) ?? next;
  }
  return next;
}

/** Whether one family laid out as one is all the agents the group `frameId` holds. */
function familyAlone(elements: readonly ExcalidrawElement[], frameId: string): boolean {
  const agents = membersOf(elements, frameId).filter((m) => nodeKindOf(m) === "terminal" && terminalOf(nodesStore.getState().nodes[m.id])?.decider !== true);
  const roots = new Set(agents.map((m) => spawnTreeOf(elements, spawnerOf, m.id)?.rootId));
  return agents.length > 1 && roots.size === 1 && inFamilyGroup(elements, agents[0].id);
}

/** `elements` with the group `frameId` laid out again where it stands, its frame fitted (see the top of this file). */
function laidOut(before: readonly ExcalidrawElement[], frameId: string, layout: ReturnType<typeof arrangedLayoutOf>, view: Rect | null): ExcalidrawElement[] | null {
  const elements = layout ? before : treesClosedUp(before, frameId);
  // A family and nothing else: its own layout fits the frame to it, nothing more to tidy (./familyLayout.ts).
  if (!layout && familyAlone(elements, frameId)) return elements === before ? null : [...elements];
  const input = { elements, parentOf: spawnerOf, isMinimized, attachedTo: anchorsOf(elements), only: [frameId], scope: "selection" as const, view };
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
 * (it goes, or stays empty, as before); one left with its Decider alone (@/autonomy/deciderHome) fits it. A layout that
 * grew the frame leaves what stands in `view` where it is (./groupRoom.ts). Null when no group changes.
 */
export function withGroupsFitted(before: readonly ExcalidrawElement[], after: readonly ExcalidrawElement[], view: Rect | null = viewOfScene(after)): ExcalidrawElement[] | null {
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
        // How far the group went since the fit: all of it, or someone moved one of them and the places mean nothing now.
        const anchor = stayed.find((m) => fitted.fit[m.id] !== undefined);
        const dx = anchor ? anchor.x - fitted.fit[anchor.id].x : 0;
        const dy = anchor ? anchor.y - fitted.fit[anchor.id].y : 0;
        const at = (r: Rect): Rect => ({ ...r, x: r.x + dx, y: r.y + dy });
        const asFitted = (e: ExcalidrawElement) => fitted.fit[e.id] !== undefined && same(at(fitted.fit[e.id]), e);
        const untouched = stayed.every(asFitted);
        const drawn = new Set(drawnIn(scene(), frame.id).map((e) => e.id));
        // A drawing erased or redrawn since is no member gone: the rest goes back all the same.
        const isNode = new Map(scene().map((e) => [e.id, nodeKindOf(e) !== null]));
        const whole = Object.keys(fitted.fit).every((id) => ids.has(id) || isNode.get(id) !== true);
        const backIds = new Set(back.map((e) => e.id));
        next = scene().map((e) => {
          if (e.id !== frame.id) return e;
          if (!untouched || !whole) return changed(e, { customData: withoutFit(e.customData) });
          // Its layout's order with the agent back in its place, as it was.
          const data = fitted.layout ? withArrangedLayout(withoutFit(e.customData), fitted.layout, fitted.order ?? []) : withoutFit(e.customData);
          return changed(e, { ...at(fitted.rects[e.id]), customData: data });
        });
        if (untouched && whole) {
          const placed = next.map((e) => {
            const rect = e.id === frame.id ? undefined : fitted.rects[e.id];
            if (!rect || !(ids.has(e.id) || backIds.has(e.id) || (drawn.has(e.id) && asFitted(e)))) return e;
            return changed(e, { ...at(rect), ...(backIds.has(e.id) ? { frameId: frame.id } : {}) });
          });
          next = [...rerouteWires(placed, new Set([frame.id, ...ids, ...backIds]))];
        }
        continue;
      }
    }

    // Left: an agent it held before is gone, or in no frame of its own any more. Not an output or a board: one the user
    // dragged out stays where it was let go, and one a closing group frees is no reason to lay the group out.
    const left = then.filter((m) => nodeKindOf(m) === "terminal" && !ids.has(m.id)).map((m) => m.id);
    if (left.length === 0 || !members.some((m) => nodeKindOf(m) === "terminal")) continue;
    const laid = laidOut(scene(), frame.id, arrangedLayoutOf(current), view);
    const base = laid ?? scene();
    const rects: Record<string, Rect> = { [frame.id]: rectOf(was.get(frame.id) ?? current) };
    for (const m of then) rects[m.id] = rectOf(m);
    const fit: Record<string, Rect> = {};
    for (const m of membersOf(base, frame.id)) fit[m.id] = rectOf(m);
    // The drawings the layout moved, for the undo to take back with the rest.
    const drew = new Map(drawnIn(before, frame.id).map((e) => [e.id, rectOf(e)]));
    for (const e of drawnIn(base, frame.id)) {
      const stoodAt = drew.get(e.id);
      if (!stoodAt || same(stoodAt, e)) continue;
      rects[e.id] = stoodAt;
      fit[e.id] = rectOf(e);
    }
    const stood = was.get(frame.id) ?? current;
    const mark: Fitted = { rects, fit, left, ...(arrangedLayoutOf(stood) ? { layout: arrangedLayoutOf(stood), order: arrangedOrderOf(stood) } : {}) };
    next = base.map((e) => (e.id === frame.id ? changed(e, { customData: { ...e.customData, [FIT_FROM]: mark } }) : e));
  }
  // Their quick notes beside them where they now stand (src/nodes/note).
  return next ? [...settleNotes(next)] : null;
}
