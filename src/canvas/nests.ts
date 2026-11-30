import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { frameAround } from "@/agents/groupLayout";
import { groupInfoOf, type Rect } from "./groups";

/**
 * A nest: a group made around groups ("Group" on two groups or more, src/agents/selectionGroup.ts). Excalidraw frames
 * never nest, so the parent is a group frame dummyPlane keeps around its inner groups itself (src/agents/nests.ts):
 * it holds no element of its own, and each inner group keeps its frame, its name and its members.
 *
 * The link is kept on both sides, in `customData.dummyplane`: the parent names its inner groups (`holds`), each inner
 * group its parent (`nest`). An inner group counts only while both agree, so a copy of either (Excalidraw's duplicate
 * or a paste keeps the customData, under a new id) is never taken for one: a copied inner group comes out on its own,
 * a copied parent holds nothing and goes. One level only: a nest is never an inner group.
 */

const dataOf = (element: ExcalidrawElement | undefined) => (element?.customData?.dummyplane ?? {}) as Record<string, unknown>;

/** The parent `frame` says it stands in, whether or not the parent agrees. */
export function nestLinkOf(frame: ExcalidrawElement | undefined): string | null {
  const nest = dataOf(frame).nest;
  return typeof nest === "string" ? nest : null;
}

/** The inner groups `frame` says it holds, whether or not they agree. */
export function heldOf(frame: ExcalidrawElement | undefined): string[] {
  const holds = dataOf(frame).holds;
  return Array.isArray(holds) ? holds.filter((id): id is string => typeof id === "string") : [];
}

/** A group frame's `customData` standing in the nest `nestId`, or in none. */
export function withNestLink(customData: ExcalidrawElement["customData"], nestId: string | null): Record<string, unknown> {
  const { nest: _previous, ...dummyplane } = (customData?.dummyplane ?? {}) as Record<string, unknown>;
  return { ...customData, dummyplane: nestId ? { ...dummyplane, nest: nestId } : dummyplane };
}

/**
 * Whether the nest rule dissolved this parent (fewer than two of its groups left, src/agents/nests.ts), rather than the
 * user deleting it: it then comes back when two of its groups stand again, as an undo of the delete brings one back.
 */
export function isDissolved(frame: ExcalidrawElement | undefined): boolean {
  return dataOf(frame).dissolved === true;
}

/** A parent's `customData` marked as dissolved by the nest rule, or not. */
export function withDissolved(customData: ExcalidrawElement["customData"], dissolved: boolean): Record<string, unknown> {
  const { dissolved: _previous, ...dummyplane } = (customData?.dummyplane ?? {}) as Record<string, unknown>;
  return { ...customData, dummyplane: dissolved ? { ...dummyplane, dissolved: true } : dummyplane };
}

/** A group frame's `customData` holding the inner groups `ids`, or none. */
export function withHeld(customData: ExcalidrawElement["customData"], ids: readonly string[] | null): Record<string, unknown> {
  const { holds: _previous, ...dummyplane } = (customData?.dummyplane ?? {}) as Record<string, unknown>;
  return { ...customData, dummyplane: ids && ids.length > 0 ? { ...dummyplane, holds: [...ids] } : dummyplane };
}

/**
 * The nests of `elements`: each live parent's id and its live inner groups that agree, in scene order. A parent with
 * fewer than two of them is listed all the same (it is about to go: src/agents/nests.ts `withNestsKept`).
 */
export function nestsOf(elements: readonly ExcalidrawElement[]): Map<string, ExcalidrawElement[]> {
  const live = elements.filter((e) => !e.isDeleted && groupInfoOf(e) !== null);
  const byId = new Map(live.map((e) => [e.id, e]));
  const nests = new Map<string, ExcalidrawElement[]>();
  for (const parent of live) {
    const held = heldOf(parent);
    if (held.length === 0 || nestLinkOf(parent) !== null) continue;
    nests.set(
      parent.id,
      live.filter((child) => held.includes(child.id) && nestLinkOf(child) === parent.id && heldOf(child).length === 0 && byId.has(child.id)),
    );
  }
  return nests;
}

/** The parent group frame ids of `elements` (`nestsOf`'s keys): frames that hold groups, never a group of agents themselves. */
export function nestIdsOf(elements: readonly ExcalidrawElement[]): Set<string> {
  return new Set(nestsOf(elements).keys());
}

/** The frame a nest takes around its inner groups: the grid's padding on every side, the label's room on top. */
export function nestFrameAround(children: readonly Rect[]): Rect {
  return frameAround(children.map((c) => ({ x: c.x, y: c.y, width: c.width, height: c.height })));
}

/** The nest the group frame `frameId` stands in, both agreeing; null for one in none. */
export function nestOfGroup(elements: readonly ExcalidrawElement[], frameId: string): string | null {
  for (const [nestId, children] of nestsOf(elements)) if (children.some((c) => c.id === frameId)) return nestId;
  return null;
}
