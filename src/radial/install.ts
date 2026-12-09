import { canvasStore } from "@/canvas/canvasStore";
import { isGroup } from "@/canvas/groups";
import type { CommandContext } from "@/commands/command";
import { closeOpenMenus } from "@/commands/openMenus";
import { commandContext } from "@/commands/registry";
import { sceneOf } from "@/agents/placement";
import type { Point } from "@/agents/terminals";
import { cancelArcIntent, closeArc, openArc, opensArc, pointItemByKeyboard, pointTo } from "./arc";
import { isNativeMenu } from "./bridges";
import { chooseItem, chooseSlot } from "./choose";
import { isSlide, ringArea, ringCenter, slidePointing } from "./gesture";
import { closeRadial, openRadial, radialStore, updateRadial } from "./radialState";
import { lineOf, RINGS, wedgeCountOf, type RingKind } from "./rings";
import { domTarget, frameNameTarget, isTextField, sceneTarget, type RadialTarget } from "./target";

/** The arrows turn the wedge pointed at: clockwise right and down, the other way left and up. */
const TURNS: Record<string, 1 | -1> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

/** The canvas, a node or the name of a frame: where a right click is the ring's. */
function onCanvas(element: Element): boolean {
  return (
    element.closest('.excalidraw__embeddable-container, .excalidraw [id*="-frame-name-"]') !== null ||
    (element instanceof HTMLCanvasElement && element.classList.contains("interactive"))
  );
}

/** The ring a right press opens, and its context; null where it opens none. */
export function ringAt(element: Element, client: Point): { kind: RingKind; context: CommandContext } | null {
  const { api, view, frames } = canvasStore.getState();
  if (!api || !onCanvas(element) || isTextField(element)) return null;
  const at = sceneOf(client, view);
  const selection = api.getAppState().selectedElementIds;
  const selectedIds = Object.keys(selection).filter((id) => selection[id]);
  const groupIds = new Set(frames.filter(isGroup).map((f) => f.id));
  const node = domTarget(element);
  const nodeId = node && "id" in node ? node.id : null;
  // A node of a multi-selection is pointed at as part of it, as sceneTarget does for a press on the canvas:
  // the selection's ring (Group, Delete…) acts on all of them, the node's own ring on one.
  const target: RadialTarget =
    nodeId && selectedIds.length > 1 && selectedIds.includes(nodeId)
      ? { kind: "selection", ids: selectedIds }
      : (node ?? frameNameTarget(element, groupIds) ?? sceneTarget({ point: at, zoom: view.zoom, elements: api.getSceneElements(), selectedIds, groupIds }));
  const context: CommandContext = { ...commandContext(), at };
  switch (target.kind) {
    case "terminal":
      return { kind: "terminal", context: { ...context, terminalId: target.id } };
    case "fleet":
      return { kind: "fleet", context: { ...context, fleetId: target.id } };
    case "group":
      return { kind: "group", context: { ...context, groupId: target.id } };
    case "selection": {
      // As Excalidraw does: a drawing outside the selection becomes the selection; the keys go to the canvas.
      const same = target.ids.length === selectedIds.length && target.ids.every((id) => selection[id]);
      if (same) api.updateScene({ appState: { activeEmbeddable: null } });
      else {
        const selectedGroupIds = target.groupId ? { [target.groupId]: true } : {};
        api.updateScene({ appState: { selectedElementIds: Object.fromEntries(target.ids.map((id) => [id, true])), selectedGroupIds, activeEmbeddable: null } });
      }
      return { kind: "selection", context: { ...context, selectionIds: target.ids } };
    }
    default:
      return { kind: "canvas", context };
  }
}

/** The right click opens the ring; the native menu never opens unasked. */
export function installRadial(win: Window): () => void {
  // The contextmenu that follows a right release the ring handled: closed by a
  // slide, the ring no longer covers it, and over the UI WebView2 would show its own.
  let swallowMenu = false;
  const onPointerDown = (event: PointerEvent) => {
    swallowMenu = false;
    const { ring } = radialStore.getState();
    const element = event.target instanceof Element ? event.target : null;
    if (event.button === 2 && element) {
      const client = { x: event.clientX, y: event.clientY };
      const opened = ringAt(element, client);
      if (!opened) {
        if (ring) closeRadial();
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      // The press is stopped here: the other menus' click-outside listeners never see it.
      closeOpenMenus(win.document);
      canvasStore.getState().api?.updateScene({ appState: { contextMenu: null } });
      // Under the title bar: at 960x600 a click near the top no longer lifts the ring over it.
      const center = ringCenter(client, ringArea(win));
      cancelArcIntent();
      openRadial({ ...opened, client, center, pressed: true, sliding: false, hovered: null });
      return;
    }
    if (ring && !element?.closest("[data-radial]")) closeRadial();
  };
  /** Where a slide points: a wedge of the ring, or of the open arc. */
  const slidingTo = (event: PointerEvent) => {
    const { ring } = radialStore.getState();
    const pointer = { x: event.clientX, y: event.clientY };
    return ring ? slidePointing(ring.center, ring.client, pointer, wedgeCountOf(ring.kind), ring.arc ?? null) : { slot: null, item: null };
  };
  const onPointerMove = (event: PointerEvent) => {
    const { ring } = radialStore.getState();
    if (!ring?.pressed) return;
    const pointer = { x: event.clientX, y: event.clientY };
    if (!ring.sliding && !isSlide(ring.client, pointer)) return;
    if (!ring.sliding) updateRadial({ sliding: true });
    // Resting on a wedge with an arc (More, Arrange, Other agent) opens it, as with the mouse after a click; the slide goes on into it.
    const { slot, item } = slidingTo(event);
    pointTo(slot, item, pointer);
  };
  const onPointerUp = (event: PointerEvent) => {
    const { ring } = radialStore.getState();
    if (event.button !== 2 || !ring?.pressed) return;
    event.preventDefault();
    event.stopPropagation();
    swallowMenu = true;
    if (!ring.sliding) {
      updateRadial({ pressed: false });
      return;
    }
    // Released on a wedge with an arc, its arc opens and the ring stays, for a click; on nothing, it closes.
    const { slot, item } = slidingTo(event);
    if (item !== null) chooseItem(item, { at: { x: event.clientX, y: event.clientY } });
    else if (slot !== null) chooseSlot(slot);
    else closeRadial();
  };
  const onContextMenu = (event: MouseEvent) => {
    if (isNativeMenu(event)) return;
    const element = event.target instanceof Element ? event.target : null;
    const swallow = swallowMenu;
    swallowMenu = false;
    if (swallow || radialStore.getState().ring || (element && onCanvas(element) && !isTextField(element))) {
      event.preventDefault();
      event.stopPropagation();
    }
  };
  // While the ring is open its keys are its own, ahead of the terminal or the canvas that keeps the
  // keyboard: Escape closes it, the arrows turn the wedge pointed at, Enter runs it (on More, Arrange or
  // Other agent, opens its arc). In an arc: Left or Escape goes back a step (to the arc it took the place
  // of, else to the ring), the other arrows move along it, Enter runs (or opens the wedge's own arc).
  const onKeyDown = (event: KeyboardEvent) => {
    const { ring } = radialStore.getState();
    if (!ring) return;
    // Tab never leaves the open ring for the rail behind it: it closes the ring and does nothing else.
    if (event.key === "Tab") {
      closeRadial();
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (ring.arc) {
      const arc = ring.arc;
      const count = arc.count;
      const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
      const item = ring.item ?? null;
      if (event.key === "Escape" || event.key === "ArrowLeft") closeArc({ keyboard: true });
      else if (step) {
        cancelArcIntent();
        pointItemByKeyboard(item === null ? (step > 0 ? 0 : count - 1) : (item + step + count) % count);
      } else if (event.key === "Enter" && item !== null) {
        const slot = arc.slots[item];
        if (slot && lineOf(slot, arc.context)?.enabled) chooseItem(item, { keyboard: true });
      } else return;
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const count = wedgeCountOf(ring.kind);
    const turn = TURNS[event.key];
    if (event.key === "Escape") closeRadial();
    else if (turn) {
      cancelArcIntent();
      updateRadial({ hovered: ring.hovered === null ? (turn > 0 ? 0 : count - 1) : (ring.hovered + turn + count) % count, keyboard: true });
    } else if (event.key === "Enter" && ring.hovered !== null) {
      if (opensArc({ slot: ring.hovered })) {
        openArc({ from: { slot: ring.hovered }, keyboard: true });
      } else {
        // A greyed one does nothing, and the Enter goes nowhere else either.
        const slot = RINGS[ring.kind][ring.hovered];
        if (slot && lineOf(slot, ring.context)?.enabled) chooseSlot(ring.hovered);
      }
    } else return;
    event.preventDefault();
    event.stopPropagation();
  };
  const onWheel = () => {
    if (radialStore.getState().ring) closeRadial();
  };
  // A gesture the system took away (a pointercancel, the window losing focus mid-press) never sees its
  // pointerup: the ring stays open, as after a click, instead of waiting on a press that has ended.
  const onCancel = (event: Event) => {
    // An element's blur reaches this capture listener too: only the window's own (no node) counts.
    if (event.type === "blur" && event.target instanceof Node) return;
    const { ring } = radialStore.getState();
    if (ring?.pressed || ring?.sliding) updateRadial({ pressed: false, sliding: false });
  };
  const listeners: [string, EventListener][] = [
    ["pointerdown", onPointerDown as EventListener],
    ["pointermove", onPointerMove as EventListener],
    ["pointerup", onPointerUp as EventListener],
    ["pointercancel", onCancel],
    ["blur", onCancel],
    ["contextmenu", onContextMenu as EventListener],
    ["keydown", onKeyDown as EventListener],
    ["wheel", onWheel],
  ];
  for (const [type, listener] of listeners) win.addEventListener(type, listener, true);
  return () => {
    for (const [type, listener] of listeners) win.removeEventListener(type, listener, true);
  };
}
