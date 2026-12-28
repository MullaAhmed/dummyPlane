import { useEffect, useLayoutEffect, useState } from "react";
import { canvasStore } from "@/canvas/canvasStore";
import { repeatWhileSeen } from "@/lib/windowSeen";
import { xtermOf } from "@/nodes/terminal/registry";

/**
 * Whether what an agent asks can be read and answered where it stands, on the canvas. Read from the screen, since many
 * things put a question out of sight and few of them say so: a card folded, minimized or zoomed out to its card from
 * afar, one partly past the window's edge, a panel, a window or another node over it, a terminal scrolled up.
 */

/** How far inside its box a question is looked at, in px: its border and its shadow may touch something. */
const INSET = 6;
/** How often it is read again while somebody waits: a pan, a panel that opens, a scroll. */
const EVERY_MS = 300;
/** A question that just came is drawn within this: it is not said to be out of sight before. */
const DRAWN_MS = 350;

/** What lies over the page without hiding what stands there: a dialog's veil, a hint. */
const VEILS = '[data-slot="dialog-overlay"], [data-slot="tooltip-content"], [role="tooltip"]';

type Box = Pick<DOMRect, "left" | "top" | "right" | "bottom">;

const pointsOf = (box: Box) => {
  const [l, t, r, b] = [box.left + INSET, box.top + INSET, box.right - INSET, box.bottom - INSET];
  return [[l, t], [r, t], [l, b], [r, b], [(l + r) / 2, (t + b) / 2]] as const;
};

/** Another node drawn above `nodeId` over `box`: the canvas's nodes let the pointer through, so the page does not tell. */
function underNode(nodeId: string, box: Box): boolean {
  const { api, nodeRects, view } = canvasStore.getState();
  const own = nodeRects[nodeId];
  const root = document.querySelector("[data-canvas-view]")?.getBoundingClientRect();
  if (!api || !own || !root) return false;
  const order = api.getSceneElements().map((e) => e.id);
  return order.slice(order.indexOf(nodeId) + 1).some((id) => {
    const rect = nodeRects[id];
    if (!rect || document.querySelector(`[data-node-id="${CSS.escape(id)}"]`)?.childElementCount === 0) return false;
    const left = root.left + (rect.x + view.scrollX) * view.zoom;
    const top = root.top + (rect.y + view.scrollY) * view.zoom;
    return left < box.right - INSET && left + rect.width * view.zoom > box.left + INSET && top < box.bottom - INSET && top + rect.height * view.zoom > box.top + INSET;
  });
}

/**
 * Whether `element`, of the node `nodeId`, shows whole. The notice itself counts as over it only when `noticeCounts`:
 * else a notice up for that very agent would keep itself up.
 */
export function showsWhole(nodeId: string, element: Element, noticeCounts: boolean): boolean {
  if (!element.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return false;
  const box = element.getBoundingClientRect();
  if (box.width === 0 || box.height === 0) return false;
  if (box.left < 0 || box.top < 0 || box.right > window.innerWidth || box.bottom > window.innerHeight) return false;
  const node = element.closest("[data-node-id]");
  const clear = pointsOf(box).every(([x, y]) => {
    for (const over of document.elementsFromPoint(x, y)) {
      // The canvas's own surface: under it there are only nodes. What holds the question too: it is a layer, not a cover.
      if (over.tagName === "CANVAS" || node?.contains(over) || over.contains(element)) return true;
      if (over.closest(VEILS) || (!noticeCounts && over.closest("[data-waiting-notice]"))) continue;
      return false;
    }
    return true;
  });
  return clear && !underNode(nodeId, box);
}

const nodeOf = (nodeId: string) => document.querySelector(`[data-node-id="${CSS.escape(nodeId)}"]`);

/** What `nodeId` asks, as its card draws it: a chat's question over its field; a terminal's screen, at its end, where its CLI asks. */
function askOf(nodeId: string): Element | null {
  const node = nodeOf(nodeId);
  const ask = node?.querySelector("[data-ask]");
  if (ask) return ask;
  const buffer = xtermOf(nodeId)?.buffer.active;
  return buffer && buffer.viewportY >= buffer.baseY ? (node?.querySelector(".xterm-screen") ?? null) : null;
}

/** Whether the question of `nodeId` stands in sight, whole. */
export function askInSight(nodeId: string, noticeCounts = false): boolean {
  const ask = askOf(nodeId);
  return ask !== null && showsWhole(nodeId, ask, noticeCounts);
}

/** Whether something lies over the foot of the Fleet `fleetId`'s panel, where it asks its decisions. */
function footCovered(fleetId: string): boolean {
  const foot = document.querySelector(`[data-mission="${CSS.escape(fleetId)}"] [data-mission-foot]`);
  return foot !== null && foot.getBoundingClientRect().height > 0 && !showsWhole(fleetId, foot, false);
}

/**
 * Those of `wanted` whose question shows whole. While some other wait keeps the notice up, one the notice itself lies
 * over is not: it is listed in it too.
 */
function seenOf(wanted: readonly string[]): readonly string[] {
  const seen = wanted.filter((id) => askInSight(id));
  return seen.length === wanted.length ? seen : seen.filter((id) => askInSight(id, true));
}

const onCanvas = (nodeId: string) => nodeOf(nodeId) !== null;

/** Those of `ids` whose question the canvas shows whole, read again as things move. One that just came counts as shown until it had time to be drawn. */
export const useAsksInSight = (ids: readonly string[]): readonly string[] => useRead(ids, seenOf, onCanvas);

/** The most the notice takes: its padding, then a row of one agent (its name, two lines of its question, its tab). */
const NOTICE_PAD = 8;
const NOTICE_ROW = 76;

/**
 * Whether the notice, with the `said` in it, would lie over what it must leave in sight: the card of an agent it speaks
 * of, or any answers on the canvas, those of `waiting` and of the Fleets among them. Read from its place, which stays
 * on the page (`data-notice-place`, WaitingNotice), and from the most it may take, so the answer is the same whether it is up or not.
 */
function noticeLiesOver(said: readonly string[], waiting: readonly string[]): boolean {
  const place = document.querySelector("[data-notice-place]")?.getBoundingClientRect();
  if (!place || place.width === 0 || said.length === 0) return false;
  const top = place.bottom - NOTICE_PAD - NOTICE_ROW * Math.min(said.length, 4);
  const kept = [...said.map(nodeOf), ...waiting.map(askOf), ...document.querySelectorAll("[data-node-id] [data-ask], [data-mission-foot]")];
  return kept.some((element) => {
    if (!element?.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return false;
    const box = element.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && box.left < place.right && box.right > place.left && box.top < place.bottom && box.bottom > top;
  });
}

/** `noticeLiesOver`, read again as things move. */
export function useNoticeLiesOver(said: readonly string[], waiting: readonly string[]): boolean {
  const [lies, setLies] = useState(false);
  const ids = `${said.join(" ")}|${waiting.join(" ")}`;
  const look = () => setLies(noticeLiesOver(said, waiting));
  useLayoutEffect(look, [ids]);
  const speaks = said.length > 0;
  useEffect(() => (speaks ? repeatWhileSeen(look, EVERY_MS, { first: "later" }) : undefined), [ids, speaks]);
  return lies && speaks;
}

const coveredOf = (wanted: readonly string[]) => wanted.filter(footCovered);
const never = () => false;

/** Those of the Fleets `ids`, in sight (`useFleetsInSight`), whose question something covers. */
export const useFeetCovered = (ids: readonly string[]): readonly string[] => useRead(ids, coveredOf, never);

/** `read` of `ids`, now and every EVERY_MS while there are any; one new to it that `mayCome` is in the answer until it had time to be drawn. */
function useRead(ids: readonly string[], read: (ids: readonly string[]) => readonly string[], mayCome: (id: string) => boolean): readonly string[] {
  const wanted = ids.join(" ");
  const [found, setFound] = useState("");
  const [came] = useState(() => new Map<string, number>());
  const look = () => {
    const now = Date.now();
    const all = wanted ? wanted.split(" ") : [];
    for (const id of [...came.keys()]) if (!all.includes(id)) came.delete(id);
    for (const id of all) if (!came.has(id)) came.set(id, now);
    const drawn = read(all);
    setFound(all.filter((id) => drawn.includes(id) || (now - came.get(id)! < DRAWN_MS && mayCome(id))).join(" "));
  };
  // Before the paint, so what stands down never flashes.
  useLayoutEffect(look, [wanted]);
  useEffect(() => (wanted ? repeatWhileSeen(look, EVERY_MS, { first: "later" }) : undefined), [wanted]);
  return found ? found.split(" ") : [];
}
