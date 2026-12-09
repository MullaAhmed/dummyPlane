import { canvasStore } from "@/canvas/canvasStore";
import { isGroup } from "@/canvas/groups";
import type { CommandContext } from "@/commands/command";
import { closeOpenMenus } from "@/commands/openMenus";
import { commandContext } from "@/commands/registry";
import { sceneOf } from "@/agents/placement";
import type { Point } from "@/agents/terminals";
import { backOrClose, cancelArcIntent, closeArc, lineAt, pointItemByKeyboard, pointTo, viewOf, type View } from "./arc";
import { isNativeMenu } from "./bridges";
import { chooseSlot } from "./choose";
import { aimAt, isSlide, ringArea, ringCenter, slideAim } from "./gesture";
import { closeRadial, openRadial, radialStore, updateRadial } from "./radialState";
import type { RingKind } from "./rings";
import { domTarget, frameNameTarget, isTextField, sceneTarget, type RadialTarget } from "./target";

/** The arrows turn the place pointed at: clockwise right and down, the other way left and up. */
const TURNS: Record<string, 1 | -1> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

/** The place `direction` steps round from `from` (the first or the last when nothing is pointed at), skipping empty places. */
function turned(view: View, from: number | null, direction: 1 | -1): number | null {
  const count = view.count;
  if (count === 0) return null;
  let at = from ?? (direction > 0 ? -1 : count);
  for (let step = 0; step < count; step++) {
    at = (at + direction + count) % count;
    if (lineAt(view, at)) return at;
  }
  return from;
}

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
  /**
   * What a slide is over, on the dial on screen: the ring's chips, or the open level's. The press's dead zone (a jitter at
   * the start of a slide points at nothing) is the ring's alone: a level opened after the slide left the press, and on a
   * ring pushed off a window edge the press lies over one of its places.
   */
  const slidingOver = (event: PointerEvent) => {
    const { ring } = radialStore.getState();
    if (!ring) return null;
    const pointer = { x: event.clientX, y: event.clientY };
    return ring.arc ? aimAt(ring.center, pointer, viewOf(ring).count) : slideAim(ring.center, ring.client, pointer, viewOf(ring).count);
  };
  const onPointerMove = (event: PointerEvent) => {
    const { ring } = radialStore.getState();
    if (!ring?.pressed) return;
    // The right button is no longer down though its release never came (lost outside the window, taken by another handler): the press is over.
    if (event.pointerType === "mouse" && (event.buttons & 2) === 0) {
      onCancel(event);
      return;
    }
    const pointer = { x: event.clientX, y: event.clientY };
    if (!ring.sliding && !isSlide(ring.client, pointer)) return;
    if (!ring.sliding) updateRadial({ sliding: true });
    // Resting on a chip with a level (More, Arrange, Other agent) opens it, the slide going on into it.
    const aim = slidingOver(event);
    pointTo(aim?.zone === "place" ? aim.place : null, pointer);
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
    // Released on a chip, it runs, or opens its level and the ring stays for a click. On the hub of a level, back (the
    // ring stays); on an empty place, nothing; on the hub of the ring, or past the dial, it closes.
    const aim = slidingOver(event);
    const done = () => updateRadial({ pressed: false, sliding: false });
    if (aim?.zone === "place") {
      if (lineAt(viewOf(ring), aim.place)) chooseSlot(aim.place, { at: { x: event.clientX, y: event.clientY } });
      else done();
    } else if (aim?.zone === "hub" && ring.arc) {
      closeArc();
      done();
    } else closeRadial();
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
  // While the ring is open its keys are its own, ahead of the terminal or the canvas that keeps the keyboard, and it
  // consumes every key of its model, acting or not: the arrows turn the place pointed at (Right and Down clockwise, Left
  // and Up the other way, empty places skipped), Home goes to the top, Enter and Space run it or open its level, Escape
  // goes back one step (from the ring itself, it closes), Backspace goes back one step (it never closes), Tab closes.
  // A key held down acts once: Escape and Backspace go back one step only, Enter and Space act once; their repeats are consumed.
  const onKeyDown = (event: KeyboardEvent) => {
    const { ring } = radialStore.getState();
    if (!ring) return;
    const view = viewOf(ring);
    const place = ring.arc ? (ring.item ?? null) : ring.hovered;
    const point = (to: number | null) => (ring.arc ? pointItemByKeyboard(to) : updateRadial({ hovered: to, keyboard: true }));
    const turn = TURNS[event.key];
    if (event.key === "Tab") closeRadial();
    else if (event.key === "Escape") {
      if (!event.repeat) backOrClose({ keyboard: true });
    } else if (event.key === "Backspace") {
      if (!event.repeat && ring.arc) closeArc({ keyboard: true });
    } else if (turn) {
      cancelArcIntent();
      point(turned(view, place, turn));
    } else if (event.key === "Home") {
      cancelArcIntent();
      point(turned(view, null, 1));
    } else if (event.key === "Enter" || event.key === " ") {
      // Nothing pointed at, or a greyed one: nothing runs, and the key goes nowhere else either. Held down, it acts once: the
      // repeats of the key that opened a level would run its first entry.
      if (!event.repeat && place !== null && lineAt(view, place)?.enabled) chooseSlot(place, { keyboard: true });
    } else return;
    event.preventDefault();
    event.stopPropagation();
  };
  const onWheel = () => {
    if (radialStore.getState().ring) closeRadial();
  };
  // A gesture the system took away (a pointercancel, a pointer capture lost, the window losing focus mid-press) never sees its
  // pointerup: the ring stays open, as after a click, instead of waiting on a press that has ended.
  const onCancel = (event: Event) => {
    // An element's blur reaches this capture listener too: only the window's own (no node) counts.
    if (event.type === "blur" && event.target instanceof Node) return;
    const { ring } = radialStore.getState();
    cancelArcIntent();
    if (ring?.pressed || ring?.sliding) updateRadial({ pressed: false, sliding: false });
  };
  const listeners: [string, EventListener][] = [
    ["pointerdown", onPointerDown as EventListener],
    ["pointermove", onPointerMove as EventListener],
    ["pointerup", onPointerUp as EventListener],
    ["pointercancel", onCancel],
    ["lostpointercapture", onCancel],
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
