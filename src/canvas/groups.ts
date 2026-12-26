import type { ExcalidrawElement, ExcalidrawFrameElement } from "@excalidraw/excalidraw/element/types";
import { ARRANGE_LAYOUTS, type ArrangeLayout } from "@/agents/arrangeLayout";
import { isRoleId, type RoleId } from "@/agents/roles";
import { cutWhole } from "@/lib/cut";
import { oneLine } from "@/lib/oneLine";
import { nodesStore, terminalOf } from "@/store/nodes";
import { nodeKindOf } from "./nodeElement";
import { stripsByFrame, type Strip } from "./strips";

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** What a group frame carries in `customData.dummyplane`. */
export interface GroupInfo {
  role: RoleId;
  pantheon: string;
  /** What the group is for, told to its fleet. */
  speciality?: string;
  /** Folded onto its label: its terminals are not shown, nothing stops. */
  folded?: boolean;
}

export const MAX_SPECIALITY = 40;

const readSpeciality = (raw: unknown) => (typeof raw === "string" ? cutWhole(raw.replace(/\s+/g, " ").trim(), MAX_SPECIALITY).trim() : "");

/** A frame of the scene: a group, or a plain frame drawn by hand (`group` null). */
export interface SceneFrame extends Rect {
  id: string;
  name: string;
  group: GroupInfo | null;
  /**
   * Terminal nodes whose frameId is this frame, in scene order: its workers, what it counts, reaches, pauses, resumes
   * and closes. Never a Decider (`deciderIds`).
   */
  memberIds: string[];
  /**
   * The Decider standing in this frame (`@/autonomy/deciderHome`): shown, folded and arranged with the group, never one
   * of its workers. Absent when none.
   */
  deciderIds?: string[];
  /** The finished sub-agents folded in it, a strip per family (./strips.ts). Absent when none. */
  strips?: Strip[];
  /** A group of groups (./nests.ts): it holds groups, no agent of its own, and nothing lands in it. */
  nest?: true;
  /** The group of groups this group stands in, both agreeing (./nests.ts). */
  nestOf?: string;
}

export type SceneGroup = SceneFrame & { group: GroupInfo };

export function groupInfoOf(element: ExcalidrawElement): GroupInfo | null {
  const data = element.customData?.dummyplane as Record<string, unknown> | undefined;
  if (element.type !== "frame" || data?.kind !== "group") return null;
  if (!isRoleId(data.role) || typeof data.pantheon !== "string") return null;
  const speciality = readSpeciality(data.speciality);
  return { role: data.role, pantheon: data.pantheon, ...(speciality ? { speciality } : {}), ...(data.folded === true ? { folded: true } : {}) };
}

/** A group frame's `customData` with `speciality`, or without one when it is blank. */
export function withGroupSpeciality(customData: ExcalidrawElement["customData"], speciality: string): Record<string, unknown> {
  const { speciality: _previous, ...dummyplane } = (customData?.dummyplane ?? {}) as Record<string, unknown>;
  const next = readSpeciality(speciality);
  return { ...customData, dummyplane: next ? { ...dummyplane, speciality: next } : dummyplane };
}

/** A group frame's `customData` with another set of names for the agents it gets from now on. */
export function withGroupPantheon(customData: ExcalidrawElement["customData"], pantheon: string): Record<string, unknown> {
  return { ...customData, dummyplane: { ...((customData?.dummyplane ?? {}) as Record<string, unknown>), pantheon } };
}

/** A group frame's `customData` folded, or unfolded without a trace. */
export function withGroupFolded(customData: ExcalidrawElement["customData"], folded: boolean): Record<string, unknown> {
  const { folded: _previous, ...dummyplane } = (customData?.dummyplane ?? {}) as Record<string, unknown>;
  return { ...customData, dummyplane: folded ? { ...dummyplane, folded: true } : dummyplane };
}

/**
 * The layout the group's own Arrange laid its family out in (`customData.dummyplane.arranged`, src/agents/arrange.ts):
 * the spawn reflow lays the group out in it again as its agents open, close, expand and minimize, as a tree arranged
 * as a tree stays one. Null for a group no Arrange of its own laid out, or one whose family is a flowchart or a tree.
 */
export function arrangedLayoutOf(element: ExcalidrawElement | undefined): ArrangeLayout | null {
  const raw = (element?.customData?.dummyplane as Record<string, unknown> | undefined)?.arranged;
  return ARRANGE_LAYOUTS.find((layout) => layout === raw) ?? null;
}

/**
 * The order the group's own Arrange laid its agents out in (a node of each piece, `customData.dummyplane.arrangedOrder`),
 * kept with its layout: the spawn reflow lays them out in it again, a new agent last, so one that expands and
 * minimizes again goes back to its place.
 */
export function arrangedOrderOf(element: ExcalidrawElement | undefined): string[] {
  const raw = (element?.customData?.dummyplane as Record<string, unknown> | undefined)?.arrangedOrder;
  return Array.isArray(raw) ? raw.filter((id): id is string => typeof id === "string") : [];
}

/** A group frame's `customData` with the layout its own Arrange laid it out in and the order of its agents, or without them. */
export function withArrangedLayout(customData: ExcalidrawElement["customData"], layout: ArrangeLayout | null, order: readonly string[] = []): Record<string, unknown> {
  const { arranged: _previous, arrangedOrder: _order, ...dummyplane } = (customData?.dummyplane ?? {}) as Record<string, unknown>;
  return { ...customData, dummyplane: layout ? { ...dummyplane, arranged: layout, ...(order.length > 0 ? { arrangedOrder: [...order] } : {}) } : dummyplane };
}

/** What a drawing in a folded group kept to show again (`customData.foldedAway`): its opacity and its lock. */
interface FoldedAway {
  opacity: number;
  locked: boolean;
}

function foldedAwayOf(element: ExcalidrawElement): FoldedAway | null {
  const kept = element.customData?.foldedAway as Partial<FoldedAway> | undefined;
  return kept && typeof kept.opacity === "number" && typeof kept.locked === "boolean" ? { opacity: kept.opacity, locked: kept.locked } : null;
}

/** The fields a fold changes on a drawing, and gives back. */
export interface FoldFields {
  opacity: number;
  locked: boolean;
  customData: Record<string, unknown>;
}

/**
 * A drawing of a group being folded (a text, a shape grouped with its agents): Excalidraw paints it, so no node host
 * can hide it as it hides the group's nodes. It goes clear and locked, neither seen nor picked, what it was kept to
 * show it again (`shownAgain`). The fields to change; null when it is hidden already.
 */
export function foldedAway(element: ExcalidrawElement): FoldFields | null {
  if (foldedAwayOf(element)) return null;
  return { opacity: 0, locked: true, customData: { ...element.customData, foldedAway: { opacity: element.opacity, locked: element.locked } } };
}

/** A drawing a folded group hid (`foldedAway`), shown again as it was: the fields to change; null when it was not hidden. */
export function shownAgain(element: ExcalidrawElement): FoldFields | null {
  const kept = foldedAwayOf(element);
  if (!kept) return null;
  const { foldedAway: _kept, ...customData } = element.customData ?? {};
  return { opacity: kept.opacity, locked: kept.locked, customData };
}

/**
 * `elements` with every drawing a folded group hid shown again when it no longer stands in a folded group: for what
 * unfolds a group by the way (an agent added to it, copies pasted in it), or takes a drawing out of it. The scene itself
 * when there is none.
 */
export function withFoldedDrawingsShown<T extends ExcalidrawElement>(elements: readonly T[]): readonly T[] {
  const folded = new Set(elements.filter((e) => !e.isDeleted && groupInfoOf(e)?.folded).map((e) => e.id));
  let any = false;
  const next = elements.map((e) => {
    const fields = !e.isDeleted && !(e.frameId && folded.has(e.frameId)) ? shownAgain(e) : null;
    if (!fields) return e;
    any = true;
    return { ...e, ...fields, version: e.version + 1, versionNonce: Math.floor(Math.random() * 2 ** 31), updated: Date.now() } as T;
  });
  return any ? next : elements;
}

/** Every terminal that stands in `frame`, its Decider included: what is shown, hidden and found with it. */
export function nodesShownIn(frame: SceneFrame): string[] {
  return frame.deciderIds ? [...frame.memberIds, ...frame.deciderIds] : frame.memberIds;
}

/** The node kinds a folded group does not draw: its terminals (NodeHost) and what hides with them (`@/nodes/foldedGroup`). */
const FOLDS_AWAY: ReadonlySet<string> = new Set(["terminal", "kanban", "output", "browser"]);

/** The nodes of `elements` that a folded group keeps off the screen, so that nothing drawn for one floats without it. */
export function foldedAwayNodeIds(elements: readonly ExcalidrawElement[]): Set<string> {
  const folded = new Set(elements.filter((e) => !e.isDeleted && groupInfoOf(e)?.folded).map((e) => e.id));
  if (folded.size === 0) return new Set();
  return new Set(elements.filter((e) => !e.isDeleted && e.frameId && folded.has(e.frameId) && FOLDS_AWAY.has(nodeKindOf(e) ?? "")).map((e) => e.id));
}

/** The terminals that folded groups keep off the screen, and those folded in a strip (./strips.ts). */
export function hiddenNodeIds(frames: readonly SceneFrame[]): Set<string> {
  return new Set(frames.flatMap((f) => (f.group?.folded ? nodesShownIn(f) : (f.strips ?? []).flatMap((strip) => strip.ids))));
}

/** Whether `nodeId` is one of `hiddenNodeIds`. */
export function isNodeHidden(frames: readonly SceneFrame[], nodeId: string): boolean {
  return frames.some((f) => (f.group?.folded && nodesShownIn(f).includes(nodeId)) || f.strips?.some((strip) => strip.ids.includes(nodeId)));
}

/** Whether the terminal `id` is a Decider (`@/autonomy/roles`), as the nodes say. */
const isDeciderNode = (id: string) => terminalOf(nodesStore.getState().nodes[id])?.decider === true;

/** The frames of the scene and their terminals, derived on every change. */
export function framesFromScene(elements: readonly ExcalidrawElement[], isDecider: (id: string) => boolean = isDeciderNode): SceneFrame[] {
  const frames = new Map<string, SceneFrame>();
  for (const element of elements) {
    if (element.isDeleted || element.type !== "frame") continue;
    const { id, x, y, width, height } = element;
    const holds = (element.customData?.dummyplane as Record<string, unknown> | undefined)?.holds;
    const nest = Array.isArray(holds) && holds.length > 0;
    frames.set(id, { id, name: oneLine(element.name ?? ""), x, y, width, height, group: groupInfoOf(element), memberIds: [], ...(nest ? { nest: true as const } : {}) });
  }
  for (const element of elements) {
    if (element.isDeleted || !element.frameId || nodeKindOf(element) !== "terminal") continue;
    const frame = frames.get(element.frameId);
    if (!frame) continue;
    if (isDecider(element.id)) (frame.deciderIds ??= []).push(element.id);
    else frame.memberIds.push(element.id);
  }
  for (const [frameId, strips] of stripsByFrame(elements)) {
    const frame = frames.get(frameId);
    if (frame) frame.strips = strips;
  }
  // A group in a nest, the nest listing it (./nests.ts): a link kept to a nest deleted, for an undo, is none.
  const byId = new Map(elements.filter((e) => !e.isDeleted).map((e) => [e.id, e]));
  for (const frame of frames.values()) {
    const link = (byId.get(frame.id)?.customData?.dummyplane as Record<string, unknown> | undefined)?.nest;
    const parent = typeof link === "string" ? frames.get(link) : undefined;
    const holds = (byId.get(link as string)?.customData?.dummyplane as Record<string, unknown> | undefined)?.holds;
    if (parent?.nest && !frame.nest && Array.isArray(holds) && holds.includes(frame.id)) frame.nestOf = parent.id;
  }
  return [...frames.values()];
}

/**
 * The terminals a group counts and reaches: its own; a group of groups', those of its groups (./nests.ts), so its
 * label, `@` and the command bar never take it for a group with no agent.
 */
export function groupMemberIds(frame: SceneFrame, frames: readonly SceneFrame[]): string[] {
  return frame.nest ? frames.filter((f) => f.nestOf === frame.id).flatMap((f) => f.memberIds) : frame.memberIds;
}

export function isGroup(frame: SceneFrame): frame is SceneGroup {
  return frame.group !== null;
}

/** The group whose frame contains `point`, the topmost when frames overlap. */
export function groupAt(frames: readonly SceneFrame[], point: { x: number; y: number }): SceneGroup | null {
  for (let i = frames.length - 1; i >= 0; i--) {
    const f = frames[i];
    // A group of groups takes nothing in: a point in its padding stands in no group.
    if (isGroup(f) && !f.nest && point.x >= f.x && point.x <= f.x + f.width && point.y >= f.y && point.y <= f.y + f.height) return f;
  }
  return null;
}

export function groupOf(frames: readonly SceneFrame[], nodeId: string): SceneGroup | null {
  return frames.find((f): f is SceneGroup => isGroup(f) && f.memberIds.includes(nodeId)) ?? null;
}

/**
 * The group whose name Excalidraw's own editor just opened on. That editor
 * changes the name outside Excalidraw's undo store, after which an undo of
 * Ungroup or Close the group no longer brings the frame back: groups are
 * renamed in their label instead (plain frames keep the native editor).
 */
export function groupBeingRenamed(editingFrame: string | null, frames: readonly SceneFrame[]): string | null {
  return frames.some((f) => f.id === editingFrame && isGroup(f)) ? editingFrame : null;
}

/** The pantheons the groups of the scene draw their names from. */
export function groupPantheons(frames: readonly SceneFrame[]): string[] {
  return frames.filter(isGroup).map((f) => f.group.pantheon);
}

export function sameFrames(a: readonly SceneFrame[], b: readonly SceneFrame[]): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * A group frame element. Every base field is set by hand, like the nodes:
 * tests cannot load Excalidraw's element factories. `index: null` lets
 * Excalidraw order it.
 */
export function createGroupFrame(rect: Rect, name: string, info: GroupInfo): ExcalidrawFrameElement {
  const random = () => Math.floor(Math.random() * 2 ** 31);
  return {
    id: crypto.randomUUID(),
    type: "frame",
    name,
    x: rect.x,
    y: rect.y,
    width: rect.width,
    height: rect.height,
    angle: 0 as ExcalidrawFrameElement["angle"],
    strokeColor: "#bbb",
    backgroundColor: "transparent",
    fillStyle: "solid",
    strokeWidth: 2,
    strokeStyle: "solid",
    roundness: null,
    roughness: 0,
    opacity: 100,
    seed: random(),
    version: 1,
    versionNonce: random(),
    index: null,
    isDeleted: false,
    groupIds: [],
    frameId: null,
    boundElements: null,
    updated: Date.now(),
    link: null,
    locked: false,
    customData: withGroupSpeciality({ dummyplane: { kind: "group", role: info.role, pantheon: info.pantheon } }, info.speciality ?? ""),
  };
}

/**
 * `elements` with `element` (a new child) right under its frame — Excalidraw
 * keeps a frame above its children — and the frame replaced by `frame`, its
 * possibly grown copy. Without the frame in the scene, both are appended.
 */
export function insertIntoFrame<T extends { id: string }>(elements: readonly T[], element: T, frame: T): T[] {
  const index = elements.findIndex((e) => e.id === frame.id);
  if (index === -1) return [...elements, element, frame];
  return [...elements.slice(0, index), element, frame, ...elements.slice(index + 1)];
}
