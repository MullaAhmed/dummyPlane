import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { toastError } from "@/lib/errorToast";
import { canvasStore, useCanvas, type CanvasView } from "@/canvas/canvasStore";
import { groupAt } from "@/canvas/groups";
import { messages, useMessages } from "@/i18n";
import { recentPress } from "@/lib/nearPress";
import { currentWorkArea, useLaneOccupied } from "@/shell/lane";
import { FLOAT_INSET, TOP_ROW_HEIGHT, workArea, type Insets } from "@/shell/layout";
import { uiStore, useUi, type Placement } from "@/store/ui";
import { workspacesStore } from "@/store/workspaces";
import { agentsMessages } from "./messages";
import { arriveLaunched } from "./arrivals";
import { freeCellNear } from "./groupLayout";
import { launchAgent } from "./launchAgent";
import { addFleet } from "@/fleet/fleets";
import { forwardWheel } from "./linkOverlay";
import { areaMiddle, clientRectOf, ghostRect, sceneOf } from "./placement";
import type { Point } from "./terminals";

/** Where a key typed into goes: Enter there is the field's (or the terminal's), not the placement's. */
const TYPED_INTO = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), .xterm';

/**
 * The middle of the work area (shell/layout.ts), in window coordinates: where the ghost waits until the pointer moves
 * over the canvas, clear of the rails and of an occupied lane.
 */
function canvasMiddle(view: CanvasView, area: Insets): Point | null {
  if (view.width === 0 || view.height === 0) return null;
  return areaMiddle(view, area);
}

/** Places what is being placed at a window point, as a click there does. A terminal placed takes the keyboard. */
function placeAt(placing: Placement, client: Point) {
  uiStore.getState().setPlacing(null);
  const center = sceneOf(client, canvasStore.getState().view);
  const workspaceId = workspacesStore.getState().activeId;
  const placed =
    "fleet" in placing
      ? workspaceId
        ? addFleet(workspaceId, center, placing.fleetTypeId)
        : Promise.resolve()
      : launchAgent(placing.agent, placing.options, center).then(arriveLaunched);
  void placed.catch((error: unknown) => toastError(messages(agentsMessages).launchFailed, { error, next: messages(agentsMessages).launchNext }));
}

/**
 * Dashed outline that follows the pointer until a click places the agent.
 * Enter places it where the ghost is: under the pointer, or, before the pointer has moved
 * over the canvas (a launch from the keyboard), in its middle. Escape cancels.
 */
export function PlacementGhost() {
  const t = useMessages(agentsMessages);
  const placing = useUi((s) => s.placing);
  const view = useCanvas((s) => s.view);
  const frames = useCanvas((s) => s.frames);
  const occupied = useLaneOccupied();
  const [pointer, setPointer] = useState<Point | null>(null);
  // The pointer as Enter reads it, between renders.
  const pointerRef = useRef<Point | null>(null);
  const movePointer = (point: Point | null) => {
    pointerRef.current = point;
    setPointer(point);
  };

  useEffect(() => {
    if (!placing) return;
    // Picked with the pointer: the ghost and its hint start where the pointer is, not across the window.
    const point = recentPress()?.point;
    if (point) movePointer(point);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") uiStore.getState().setPlacing(null);
    };
    // Captured before anything else hears it: Enter on the button the menu gave the focus back to would open the menu again,
    // and Excalidraw would act on the selection.
    const onEnter = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || e.repeat || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      if (e.target instanceof Element && e.target.closest(TYPED_INTO)) return;
      const at = pointerRef.current ?? canvasMiddle(canvasStore.getState().view, currentWorkArea());
      if (!at) return;
      e.preventDefault();
      e.stopPropagation();
      placeAt(placing, at);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keydown", onEnter, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keydown", onEnter, true);
      // The next placement starts from the middle again, wherever this one ended.
      movePointer(null);
    };
  }, [placing]);

  const hint = useRef<HTMLDivElement>(null);
  // Never past the window's right edge, however long the group's name.
  useLayoutEffect(() => {
    const box = hint.current;
    if (!box) return;
    const over = box.getBoundingClientRect().right - (window.innerWidth - FLOAT_INSET);
    if (over > 0) box.style.left = `${Math.max(FLOAT_INSET, parseFloat(box.style.left) - over)}px`;
  });

  if (!placing) return null;
  // Over a group the ghost shows the cell the agent will take.
  const fleet = "fleet" in placing;
  const at = pointer ?? canvasMiddle(view, workArea(occupied));
  // A fleet is placed freely; an agent over a group takes the group's free cell nearest the pointer, as launchAgent places it.
  const scenePoint = at ? sceneOf(at, view) : null;
  const group = scenePoint && !fleet ? groupAt(frames, scenePoint) : null;
  const members = group ? (canvasStore.getState().api?.getSceneElements().filter((e) => e.frameId === group.id) ?? []) : [];
  const rect = group && scenePoint ? clientRectOf(freeCellNear(group, members, scenePoint).cell, view) : at ? ghostRect(at, view.zoom, fleet ? "fleet" : "terminal") : null;

  return (
    <div
      // Starts under the bars: the title bar's buttons and drag area keep working while placing or linking.
      className="fixed inset-x-0 bottom-0 z-40 cursor-crosshair"
      style={{ top: TOP_ROW_HEIGHT }}
      onPointerMove={(e) => movePointer({ x: e.clientX, y: e.clientY })}
      // The layer covers the canvas, not the gesture: the wheel still pans and zooms it, as in link mode.
      onWheel={forwardWheel}
      onContextMenu={(e) => {
        e.preventDefault();
        uiStore.getState().setPlacing(null);
      }}
      onClick={(e) => placeAt(placing, { x: e.clientX, y: e.clientY })}
    >
      {rect && (
        <div data-ghost className="pointer-events-none fixed rounded-lg border-2 border-dashed border-dp-accent/80 bg-dp-accent/5" style={rect} />
      )}
      {/* Said, not only shown: a launch from the keyboard lands here with nothing under the pointer to look at. */}
      <div
        ref={hint}
        role="status"
        className="dp-glass-strong pointer-events-none fixed rounded-md px-3 py-1 text-xs whitespace-nowrap text-dp-text-2"
        // On the ghost it speaks of, over its top; under the tabs at the highest.
        style={{ left: Math.max(FLOAT_INSET, rect?.left ?? FLOAT_INSET), top: Math.max(TOP_ROW_HEIGHT + FLOAT_INSET, (rect?.top ?? 0) - 32) }}
      >
        {group ? t.placement.addToGroup(group.name) : fleet ? t.placement.placeFleet : t.placement.placeAgent}
      </div>
    </div>
  );
}
