/**
 * A browser's changes to a canvas, written where the window's own go: on its screen or in the stored scene, where the layout
 * rules answer them as they answer an agent's. Each names what it changes, and all else of the scene stays as it stands:
 * a node is moved, resized and grouped, never deleted, and its record is not touched, but for what a card grown for a
 * question goes back to: a browser sees and changes its own size (`changedAtOwnSize`).
 */
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { ungrouped } from "@/agents/groups";
import { pantheonForNewGroup } from "@/agents/naming";
import { withWiresListed } from "@/agents/nodeRemoval";
import { sceneAccess, type SceneAccess } from "@/agents/sceneAccess";
import { canGroup, groupingOf, withNewGroup } from "@/agents/selectionGroup";
import { withNewNest } from "@/agents/nests";
import { isWire } from "@/agents/wires";
import { groupInfoOf } from "@/canvas/groups";
import { canvasTopic } from "@/follower/doc";
import { isDrawable, NODE_LEAST, type Drawing, type EditArgs, type Hold, type Spot } from "@/follower/editWire";
import { oneLine } from "@/lib/oneLine";
import { atOwnSize, changedAtOwnSize } from "@/nodes/terminal/askRoom";
import { nodesStore } from "@/store/nodes";
import { projectIdOf, workspaceOf } from "@/store/places";
import { Refused, type Browser } from "../acts/run";
import { editMessages as t } from "./messages";
import type { Done, Editing } from "./run";
import { same, tellGone, tellOver, type Part, type Parts } from "./tell";

const random = () => Math.floor(Math.random() * 2 ** 31);
/** `element` with `fields`, as a change of its own. */
const changed = (element: ExcalidrawElement, fields: object): ExcalidrawElement => ({ ...element, ...fields, version: element.version + 1, versionNonce: random(), updated: Date.now() }) as ExcalidrawElement;

/** What a browser draws and erases: no node, no frame, and no wire, which the window routes. */
const isDrawing = (element: ExcalidrawElement) => element.type !== "embeddable" && element.type !== "iframe" && element.type !== "frame" && element.type !== "magicframe" && element.type !== "image" && !isWire(element);

/** The canvas an edit is of, as it stands, once its run and its canvas are known to be those the page saw. */
function sceneOf({ canvasId, run }: { canvasId: string; run: string }, editing: Editing): SceneAccess {
  if (run !== editing.run) throw new Refused(t.restarted);
  const scene = projectIdOf(canvasId) ? sceneAccess(canvasId) : null;
  if (!scene) throw new Refused(t.canvasGone);
  return scene;
}

/** Refuses an edit of what somebody else changed since the page saw it. */
function hold({ canvasId, seq }: { canvasId: string; seq: number }, ids: readonly string[], part: "place" | "look" | "all", { page, unchanged }: Editing) {
  if (!unchanged(page, canvasId, seq, ids, part)) throw new Refused(t.differs);
}

const write = (scene: SceneAccess, elements: readonly ExcalidrawElement[]) => scene.write(elements, { undoable: false });

/** Writes what `change` makes of the canvas, each card at its own size there. */
function writeAtOwnSize(scene: SceneAccess, change: (own: readonly ExcalidrawElement[]) => readonly ExcalidrawElement[]) {
  const { elements, rooms } = changedAtOwnSize(scene.elements(), change);
  // Kept first: a scene saved grown always says what it goes back to.
  for (const [id, askRoom] of rooms) nodesStore.getState().update(id, { askRoom });
  write(scene, elements);
}

/** A group a member may be put in: one that stands, and holds agents rather than groups. */
const takesMembers = (frame: ExcalidrawElement | undefined) => frame !== undefined && !frame.isDeleted && frame.type === "frame" && !Array.isArray((frame.customData?.dummyplane as { holds?: unknown } | undefined)?.holds);

/** A drawing as it looks and where it stands, as a copy: what the window counts for itself is left out. */
type Look = Record<string, unknown>;
function lookOf(element: ExcalidrawElement | undefined): Look | null {
  if (!element || element.isDeleted) return null;
  const { version: _v, versionNonce: _n, updated: _u, index: _i, boundElements: _b, isDeleted: _d, ...look } = element;
  return JSON.parse(JSON.stringify({ ...look, boundElements: element.boundElements ?? null })) as Look;
}
/** Without what is bound to it: an arrow drawn to it since is no change of it. */
const bare = (look: Look | null) => look && { ...look, boundElements: null };

/** Puts back the drawings that stand as a browser left them; answers how many somebody changed since. */
function putBackDrawings(canvasId: string, parts: Parts<Look>): number {
  const scene = projectIdOf(canvasId) ? sceneAccess(canvasId) : null;
  if (!scene) return parts.size;
  const elements = scene.elements();
  const byId = new Map(elements.map((e) => [e.id, e]));
  const back = new Map<string, ExcalidrawElement>();
  for (const [id, { before, after }] of parts) {
    const now = byId.get(id);
    if (!before || !same(bare(lookOf(now)), bare(after))) continue;
    const { frameId, containerId } = before as { frameId?: string | null; containerId?: string | null };
    const holder = containerId ? byId.get(containerId) : undefined;
    const holderStands = containerId && ((holder && !holder.isDeleted) || parts.has(containerId));
    back.set(id, {
      ...before,
      index: now?.index ?? null,
      frameId: frameId && takesMembers(byId.get(frameId)) ? frameId : null,
      ...("containerId" in before ? { containerId: holderStands ? containerId : null } : {}),
      // What was bound to it since is kept beside what was before.
      boundElements: boundOf(before.boundElements, now?.boundElements),
      isDeleted: false,
      version: (now?.version ?? (before.version as number | undefined) ?? 0) + 1,
      versionNonce: random(),
      updated: Date.now(),
    } as unknown as ExcalidrawElement);
  }
  if (back.size > 0) {
    const next = [...elements.map((e) => back.get(e.id) ?? e), ...[...back.values()].filter((e) => !byId.has(e.id))];
    write(scene, withWiresListed(next, [...back.values()].flatMap((e) => (e.type === "arrow" ? [e.id] : []))));
  }
  return parts.size - back.size;
}

type Bound = ExcalidrawElement["boundElements"];
function boundOf(before: unknown, now: Bound | undefined): Bound {
  const all = new Map([...((before as Bound) ?? []), ...(now ?? [])].map((one) => [one.id, one]));
  return all.size > 0 ? [...all.values()] : null;
}

/** Says at the PC which drawings a browser changed or erased. */
const tellDrawings = (browser: Browser, canvasId: string, parts: Map<string, Part<Look>>) =>
  tellOver(browser, {
    thing: `drawings:${canvasId}`,
    parts,
    deed: (all) => {
      const erased = [...all.values()].filter(({ after }) => after === null).length;
      const redrawn = all.size - erased;
      return { workspaceId: canvasId, what: workspaceOf(canvasId)?.name || t.canvas, did: erased === 0 ? t.told.redrawn(redrawn) : redrawn === 0 ? t.told.erased(erased) : t.told.redrawnErased(redrawn, erased) };
    },
    putBack: (all) => putBackDrawings(canvasId, all),
  });

export function place(args: EditArgs["place"], editing: Editing): Done {
  const scene = sceneOf(args, editing);
  const ids = args.spots.map((spot) => spot.id);
  hold(args, ids, "place", editing);
  const byId = new Map(atOwnSize(scene.elements()).map((e) => [e.id, e]));
  const spots = new Map<string, Spot>();
  for (const spot of args.spots) {
    const element = byId.get(spot.id);
    if (!element || element.isDeleted) throw new Refused(t.gone);
    if (isWire(element)) continue;
    if (element.locked) throw new Refused(t.locked);
    // A drawing's size is in its points or its letters: `draw` changes it.
    if (isDrawing(element) && (element.width !== spot.width || element.height !== spot.height)) throw new Refused(t.notYours);
    // One that is as small already is still moved.
    if ((spot.width < NODE_LEAST && spot.width !== element.width) || (spot.height < NODE_LEAST && spot.height !== element.height)) throw new Refused(t.tooSmall);
    if (spot.frame !== null && spot.frame !== element.frameId && !takesMembers(byId.get(spot.frame))) throw new Refused(t.gone);
    spots.set(spot.id, spot);
  }
  writeAtOwnSize(scene, (own) =>
    own.map((e) => {
      const spot = spots.get(e.id);
      return spot ? changed(e, { x: spot.x, y: spot.y, width: spot.width, height: spot.height, frameId: e.type === "frame" ? null : spot.frame }) : e;
    }),
  );
  return { topic: canvasTopic(args.canvasId), named: ids };
}

const holdOf = (hold: Hold | null | undefined) => (hold ? { elementId: hold.elementId, focus: hold.focus, gap: hold.gap, ...(hold.fixed ? { fixedPoint: hold.fixed } : {}) } : null);

/** A drawing as Excalidraw keeps it, over the one it changes: what a browser does not say of it stays. */
function drawn(drawing: Drawing, was: ExcalidrawElement | undefined, points: { points: Drawing["points"]; pressures: number[] }): ExcalidrawElement {
  const { id, type, x, y, width, height, angle, strokeColor, backgroundColor, fillStyle, strokeWidth, strokeStyle, roughness, opacity, seed, groupIds } = drawing;
  const base = {
    link: null,
    locked: false,
    index: null,
    ...was,
    id,
    type,
    x,
    y,
    width,
    height,
    angle,
    strokeColor,
    backgroundColor,
    fillStyle,
    strokeWidth,
    strokeStyle,
    roughness,
    opacity,
    seed,
    groupIds,
    frameId: drawing.frame,
    roundness: drawing.roundness === null ? null : { type: drawing.roundness },
    boundElements: drawing.bound.length > 0 ? drawing.bound : null,
    isDeleted: false,
    version: (was?.version ?? 0) + 1,
    versionNonce: random(),
    updated: Date.now(),
  };
  if (type === "text")
    return {
      ...base,
      text: drawing.text ?? "",
      originalText: drawing.original ?? drawing.text ?? "",
      fontSize: drawing.fontSize ?? 20,
      fontFamily: drawing.fontFamily ?? 5,
      textAlign: drawing.textAlign ?? "left",
      verticalAlign: drawing.verticalAlign ?? "top",
      lineHeight: drawing.lineHeight ?? 1.25,
      autoResize: drawing.autoResize ?? true,
      containerId: drawing.container ?? null,
    } as unknown as ExcalidrawElement;
  if (type === "freedraw") return { ...base, points: points.points, pressures: points.pressures, simulatePressure: points.pressures.length === 0, lastCommittedPoint: null } as unknown as ExcalidrawElement;
  if (type === "arrow" || type === "line")
    return {
      ...base,
      points: points.points,
      lastCommittedPoint: null,
      startBinding: holdOf(drawing.start),
      endBinding: holdOf(drawing.end),
      startArrowhead: drawing.startHead ?? null,
      endArrowhead: drawing.endHead ?? null,
      // Its bends are those the browser says: none is held where a hand on the PC had put it.
      ...(type === "arrow" ? (drawing.elbow ? { elbowed: true, fixedSegments: null, startIsSpecial: null, endIsSpecial: null } : { elbowed: false }) : {}),
    } as unknown as ExcalidrawElement;
  return base as unknown as ExcalidrawElement;
}

const ofPoints = new Set<Drawing["type"]>(["arrow", "line", "freedraw"]);

export function draw(args: EditArgs["draw"], editing: Editing): Done {
  const scene = sceneOf(args, editing);
  const ids = args.drawings.map((one) => one.id);
  hold(args, ids, "all", editing);
  const elements = scene.elements();
  const byId = new Map(elements.map((e) => [e.id, e]));
  const made = new Map<string, ExcalidrawElement>();
  for (const drawing of args.drawings) {
    const was = byId.get(drawing.id);
    if (was && (!isDrawing(was) || was.type !== drawing.type)) throw new Refused(t.notYours);
    if (was?.locked) throw new Refused(t.locked);
    const points = drawing.pieces ? editing.points(drawing.id, drawing.pieces) : { points: drawing.points ?? [], pressures: drawing.pressures ?? [] };
    if (!points || (ofPoints.has(drawing.type) && points.points.length < 1)) throw new Refused(t.tooLong);
    if (!isDrawable({ ...drawing, points: points.points })) throw new Refused(t.tooLarge);
    // A group that went meanwhile: it stands where it was drawn, in none.
    const frame = drawing.frame !== null && takesMembers(byId.get(drawing.frame)) ? drawing.frame : null;
    made.set(drawing.id, drawn({ ...drawing, frame }, was, points));
  }
  const next = [...elements.map((e) => made.get(e.id) ?? e), ...[...made.values()].filter((e) => !byId.has(e.id))];
  // An arrow drawn to a node: the node lists it, or it would not follow. Its own fields are the window's to write.
  const arrows = args.drawings.flatMap((one) => (one.type === "arrow" ? [one.id] : []));
  write(scene, withWiresListed(next, arrows));
  tellDrawings(editing.browser, args.canvasId, new Map([...made].map(([id, e]) => [id, { before: lookOf(byId.get(id)), after: lookOf(e) }])));
  return { topic: canvasTopic(args.canvasId), named: ids };
}

export function erase(args: EditArgs["erase"], editing: Editing): Done {
  const scene = sceneOf(args, editing);
  hold(args, args.ids, "all", editing);
  const elements = scene.elements();
  const byId = new Map(elements.map((e) => [e.id, e]));
  for (const id of args.ids) {
    const element = byId.get(id);
    if (!element) throw new Refused(t.gone);
    if (!isDrawing(element)) throw new Refused(t.notYours);
    if (element.locked) throw new Refused(t.locked);
  }
  const gone = new Set(args.ids);
  write(scene, elements.map((e) => (gone.has(e.id) && !e.isDeleted ? changed(e, { isDeleted: true }) : e)));
  tellDrawings(editing.browser, args.canvasId, new Map(args.ids.map((id) => [id, { before: lookOf(byId.get(id)), after: null }])));
  return { topic: canvasTopic(args.canvasId), named: args.ids };
}

export function group(args: EditArgs["group"], editing: Editing): Done {
  const scene = sceneOf(args, editing);
  hold(args, args.ids, "place", editing);
  let frameId = "";
  writeAtOwnSize(scene, (elements) => {
    if (!args.ids.every((id) => elements.some((e) => e.id === id && !e.isDeleted))) throw new Refused(t.gone);
    const grouping = groupingOf(elements, args.ids);
    if (grouping.blocked || !canGroup(grouping)) throw new Refused(t.notGrouped);
    const made = grouping.nest
      ? withNewNest(elements, grouping.nest, pantheonForNewGroup(args.canvasId))
      : withNewGroup(elements, grouping.members, pantheonForNewGroup(args.canvasId, undefined, grouping.members.map((one) => one.id)));
    if (!made) throw new Refused(t.notGrouped);
    frameId = made.frame.id;
    return made.elements;
  });
  return { topic: canvasTopic(args.canvasId), named: args.ids, made: frameId };
}

const groupOf = (elements: readonly ExcalidrawElement[], groupId: string) => {
  const frame = elements.find((e) => e.id === groupId && !e.isDeleted && groupInfoOf(e) !== null);
  if (!frame) throw new Refused(t.gone);
  return frame as ExcalidrawElement & { name: string | null };
};

export function ungroup(args: EditArgs["ungroup"], editing: Editing): Done {
  const scene = sceneOf(args, editing);
  const elements = scene.elements();
  const frame = groupOf(elements, args.groupId);
  const free = ungrouped(elements, args.groupId);
  if (!free) throw new Refused(t.gone);
  write(scene, free);
  tellGone(editing.browser, { workspaceId: args.canvasId, nodeId: args.groupId, what: frame.name ?? "", did: t.told.ungrouped });
  return { topic: canvasTopic(args.canvasId), named: [args.groupId] };
}

export function nameGroup(args: EditArgs["nameGroup"], editing: Editing): Done {
  const scene = sceneOf(args, editing);
  const elements = scene.elements();
  const frame = groupOf(elements, args.groupId);
  // It is typed to agents, in a line of the app's. The page has the name as one line too (`framesFromScene`).
  const name = oneLine(args.name);
  const now = oneLine(frame.name ?? "");
  if (!name || (now !== oneLine(args.was) && now !== name)) throw new Refused(t.differs);
  write(scene, elements.map((e) => (e.id === args.groupId ? changed(e, { name }) : e)));
  return { topic: canvasTopic(args.canvasId), named: [args.groupId] };
}
