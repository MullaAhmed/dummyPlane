import { CaptureUpdateAction, newElementWith } from "@excalidraw/excalidraw";
import type { ExcalidrawElement, NonDeletedExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { AppState, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { useEffect, useState, type CSSProperties, type RefObject } from "react";
import { canvasStore } from "@/canvas/canvasStore";
import { NODE_SIZE } from "@/canvas/nodeElement";
import { NODE_HEADER_HEIGHT } from "@/nodes/terminal/NodeHeader";
import { nodesStore } from "@/store/nodes";

/**
 * An output node's height follows its content (F-54): as tall as what it shows, between a floor, under which a short
 * answer floats in a box that reads as failed to load, and a ceiling, over which it scrolls under a fade. The width
 * stays what it was made at, or what its agent asked for; a height its agent asked for (`heightFixed`) is kept, and
 * nothing is fitted (`./size.ts`). Whoever drags the node's edge keeps the height they chose: the node remembers the
 * height it last set itself (`OutputPayload.autoHeight`), and a node whose element is another height than that was
 * sized by a person, and is left alone for good. An output shown before this (no `autoHeight`) is left as it is.
 */

/** Under this a node is a header and a line; 200 px (two auditors' 160 and 200: the taller, so a callout and a table row show whole). */
export const OUTPUT_FLOOR = 200;

/** Over this the body scrolls: 640 px, the auditors' own figure (E and T), a chart and a table's first rows whole. */
export const OUTPUT_CEILING = 640;

/**
 * In a group the node keeps to its cell, the height it was made at: the group's frame was sized for that (`@/agents/placeBeside`),
 * and a node that outgrew it would hang out of the frame.
 */
export const OUTPUT_CELL = NODE_SIZE.output.height;

/** The body's own padding (`p-4`), top and bottom. */
export const BODY_PADDING = 32;

/** What is in the node's height besides its content: the header, the frame's hairline each side, the body's padding. */
export const OUTPUT_CHROME = NODE_HEADER_HEIGHT + 2 + BODY_PADDING;

/** Wait this long after the content last changed (an accordion opening, a picture arriving) before the node follows it. */
export const SETTLE_MS = 120;

/**
 * The height the element should have for `content` pixels of output, or null to leave it: it is not auto-sized
 * (`autoHeight` is missing), a person sized it (it is not the height the app last set), or it already fits.
 */
export function planFit(element: { height: number; frameId?: string | null }, autoHeight: number | undefined, content: number): number | null {
  if (autoHeight === undefined || element.height !== autoHeight) return null;
  const ceiling = element.frameId ? OUTPUT_CELL : OUTPUT_CEILING;
  const wanted = Math.min(Math.max(Math.ceil(OUTPUT_CHROME + content), OUTPUT_FLOOR), ceiling);
  return wanted === element.height ? null : wanted;
}

/**
 * The app state that keeps node `nodeId` active once `elements` holds a resized copy of it; null when it is not the active one.
 * Excalidraw knows its active node by the element object: the node being worked in (a tab switched, rows shown) that changes
 * size would stop being active, and the next click on its content would land on the canvas. The selection is by id and needs
 * no care.
 */
export function activeKept(api: ExcalidrawImperativeAPI, elements: readonly ExcalidrawElement[], nodeId: string): Pick<AppState, "activeEmbeddable"> | null {
  const active = api.getAppState().activeEmbeddable;
  const resized = elements.find((e) => e.id === nodeId) as NonDeletedExcalidrawElement | undefined;
  return active && resized && active.element.id === nodeId ? { activeEmbeddable: { element: resized as typeof active.element, state: active.state } } : null;
}

/** Sets the element of node `nodeId` to follow `content` pixels, and remembers the height it set; false when nothing was done. */
export function fitNode(nodeId: string, content: number): boolean {
  const api = canvasStore.getState().api;
  const record = nodesStore.getState().nodes[nodeId];
  if (!api || record?.kind !== "output" || record.payload.heightFixed) return false;
  const element = api.getSceneElements().find((e) => e.id === nodeId);
  if (!element) return false;
  const height = planFit(element, record.payload.autoHeight, content);
  if (height === null) return false;
  const elements = api.getSceneElementsIncludingDeleted().map((e) => (e.id === nodeId ? newElementWith(e, { height }) : e));
  const keepActive = activeKept(api, elements, nodeId);
  // Not in the undo history: a layout the app does, not an edit the person made.
  api.updateScene({ elements, ...(keepActive ? { appState: keepActive } : {}), captureUpdate: CaptureUpdateAction.NEVER });
  nodesStore.getState().update(nodeId, { autoHeight: height });
  return true;
}

/**
 * Follows the height of `content` (the output, in its body, as tall as it needs) while `on`: the node is fitted once the content
 * has settled, and again whenever it changes size. Nothing without a ResizeObserver.
 */
export function useFitHeight(nodeId: string, content: RefObject<HTMLElement | null>, on: boolean) {
  useEffect(() => {
    const element = content.current;
    if (!on || !element || typeof ResizeObserver === "undefined") return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const observer = new ResizeObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(() => fitNode(nodeId, element.offsetHeight), SETTLE_MS);
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      clearTimeout(timer);
    };
  }, [nodeId, content, on]);
}

/**
 * How far the fade reaches into the body at a cut. The top one is short: it sits under the header's line, where a sticky table
 * head stands. The bottom one is long enough to read as a fade on a tall bright mark (a bar of a chart cut at the edge looked
 * like a hard clip at 12 px).
 */
export const FADE_TOP_PX = 12;
export const FADE_BOTTOM_PX = 28;

export interface Edges {
  /** The body is scrolled: content lies above its top edge. */
  top: boolean;
  /** More lies below its bottom edge. */
  bottom: boolean;
}

/** The mask that fades the body at the edges where content is cut; none when nothing is cut. */
export function fadeStyle({ top, bottom }: Edges): CSSProperties | undefined {
  if (!top && !bottom) return undefined;
  const image = `linear-gradient(to bottom, ${top ? `transparent 0, #000 ${FADE_TOP_PX}px` : "#000 0"}, ${bottom ? `#000 calc(100% - ${FADE_BOTTOM_PX}px), transparent 100%` : "#000 100%"})`;
  return { maskImage: image, WebkitMaskImage: image };
}

/** Which edges of the scroller `body` cut content, read as it scrolls and as it, or what is in it (`inside`), changes size. */
export function useEdges(body: RefObject<HTMLElement | null>, inside: RefObject<HTMLElement | null>, watch: unknown): Edges {
  const [edges, setEdges] = useState<Edges>({ top: false, bottom: false });
  useEffect(() => {
    const element = body.current;
    if (!element) return;
    const read = () => {
      const next = { top: element.scrollTop > 1, bottom: element.scrollTop + element.clientHeight < element.scrollHeight - 1 };
      setEdges((was) => (was.top === next.top && was.bottom === next.bottom ? was : next));
    };
    read();
    element.addEventListener("scroll", read, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(read);
    observer?.observe(element);
    if (inside.current) observer?.observe(inside.current);
    return () => {
      element.removeEventListener("scroll", read);
      observer?.disconnect();
    };
  }, [body, inside, watch]);
  return edges;
}
