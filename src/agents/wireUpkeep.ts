import { CaptureUpdateAction, newElementWith } from "@excalidraw/excalidraw";
import type { ExcalidrawArrowElement, ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { AppState, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { currentPalette, type ThemeChoice } from "@/app/theme";
import { deciderWiring } from "@/autonomy/roles";
import { withWiresAtRest } from "./families";
import { sameInputs, sceneStamp, type SceneStamp } from "@/canvas/sceneChanges";
import { nodesStore, terminalOf, type NodeRecord } from "@/store/nodes";
import {
  faceWires,
  framedWires,
  isWire,
  misfacedWires,
  missingSpawnWires,
  orphanReason,
  orphanWires,
  outdatedWires,
  rejoinableWires,
  revivableWires,
  staleWireBindings,
  unmarkedWires,
  wireColor,
  wireFlagsOf,
  wireMark as markWith,
  withDeciderWires,
  withSpawnWires,
  withTalkWire,
  withWireBetween,
  type SpawnerOf,
} from "./wires";

/** A wire's mark without the orphan flag: a spawn wire keeps `spawn`, a talk wire `talk`, a vertical tree's its route (`down`, `riser`). */
const wireMark = (e: ExcalidrawElement) => markWith(wireFlagsOf(e));

/** The agent that spawned a terminal, as its node keeps it. */
const spawnedBy: SpawnerOf = (nodeId) => terminalOf(nodesStore.getState().nodes[nodeId])?.spawnedBy;

/**
 * `element`'s bound elements without the deleted wires `gone`, and with the
 * wires `back` (revived, bound to it) listed again: Excalidraw moves only the
 * arrows an element lists. The element itself when its list is right.
 */
function relisted(element: ExcalidrawElement, gone: ReadonlySet<string>, back: readonly string[]): ExcalidrawElement {
  const before = element.boundElements ?? [];
  const kept = before.filter((b) => !gone.has(b.id));
  const added = back.filter((id) => !kept.some((b) => b.id === id)).map((id) => ({ id, type: "arrow" as const }));
  if (kept.length === before.length && added.length === 0) return element;
  return newElementWith(element, { boundElements: [...kept, ...added] });
}

/** Whether the Decider's wires in `elements` are as `nodes` say (`withDeciderWires` would change nothing). */
function deciderWiresAsSaid(elements: readonly ExcalidrawElement[], nodes: Readonly<Record<string, NodeRecord>>): boolean {
  const { deciderId, agentIds } = deciderWiring(elements, nodes);
  return withDeciderWires(elements, deciderId, agentIds) === elements;
}

/** An upkeep is already programmed for the next frame: further changes wait for it, not queue behind it. */
let pending = false;

/** What the user is in the middle of: no wire changes sides under the pointer, only once it lets go. */
type Gesture = Pick<AppState, "selectedElementsAreBeingDragged" | "isResizing" | "isRotating" | "newElement" | "editingFrame">;
const busy = ({ selectedElementsAreBeingDragged, isResizing, isRotating, newElement, editingFrame }: Gesture) =>
  Boolean(selectedElementsAreBeingDragged || isResizing || isRotating || newElement || editingFrame);

/** Everything the scans read: the scene, the gesture, the palette, and who spawned whom and who is autonomous (the nodes). */
interface ScanInputs extends SceneStamp {
  api: ExcalidrawImperativeAPI;
  busy: boolean;
  palette: ThemeChoice;
  spawnerOf: SpawnerOf;
  nodes: Record<string, NodeRecord>;
}

/**
 * The inputs of the last check that found nothing to do. Excalidraw calls
 * onChange on every frame of a pan or a zoom with the same scene, and the same
 * inputs would find nothing again: those frames scan nothing. Only a clean
 * check is kept: one that found work checks again, as before.
 */
let clean: ScanInputs | null = null;

/**
 * Hand-drawn wires get their mark, wires left without an end go and wires in
 * another palette's color take the current palette's accent; a deleted wire leaves its ends' lists and a revived one is listed
 * again; then each sub-agent whose spawner is in the scene gets its spawn wire
 * back when none joins them (`missingSpawnWires`), a wire just deleted as
 * orphaned included: a fresh one, bound to both; the Decider's wires are as
 * the nodes say (`withDeciderWires`: one to each autonomous agent, none to an
 * agent switched off); a wire a frame took in (a
 * resize of the frame) is taken out of it, so the frame never clips it
 * (`framedWires`); the wires of a family's group that repeat another line are not drawn (./wireRest.ts: they still link
 * what they join); and each wire not drawn as the scene's wire layout says (a
 * node dragged past its neighbour, a wire Excalidraw routed again through what
 * stands between, a wire added beside it) drawn again as it says (`faceWires`),
 * once the user lets go.
 * Outside the undo history, a
 * frame after the change: changing the scene from inside `onChange` would
 * re-enter it. One upkeep at a time, each reading the scene (and the palette)
 * as it is then.
 */
export function scheduleWireUpkeep(api: ExcalidrawImperativeAPI, elements: readonly ExcalidrawElement[], spawnerOf: SpawnerOf = spawnedBy) {
  if (pending) return;
  const inputs: ScanInputs = {
    ...sceneStamp(elements),
    api,
    busy: busy(api.getAppState()),
    palette: currentPalette(),
    spawnerOf,
    nodes: nodesStore.getState().nodes,
  };
  if (sameInputs(clean, inputs)) return;
  const nothingToDo =
    (inputs.busy || misfacedWires(elements).length === 0) &&
    unmarkedWires(elements).length === 0 &&
    framedWires(elements).length === 0 &&
    orphanWires(elements).length === 0 &&
    revivableWires(elements).length === 0 &&
    outdatedWires(elements, inputs.palette).length === 0 &&
    staleWireBindings(elements).length === 0 &&
    missingSpawnWires(elements, spawnerOf).length === 0 &&
    deciderWiresAsSaid(elements, inputs.nodes) &&
    withWiresAtRest(elements, spawnerOf) === elements;
  clean = nothingToDo ? inputs : null;
  if (nothingToDo) return;
  pending = true;
  requestAnimationFrame(() => {
    pending = false;
    const current = api.getSceneElementsIncludingDeleted();
    const marked = new Set(unmarkedWires(current));
    const orphans = new Set(orphanWires(current));
    const rejoins = rejoinableWires(current);
    const revived = new Set(revivableWires(current));
    const palette = currentPalette();
    const outdated = new Set(outdatedWires(current, palette));
    // A wire is no frame's child: a frame would clip it at its edge (`framedWires`).
    const framed = new Set(framedWires(current));
    // Evidence in the log file (app/log.ts) when a wire goes: which one, which end failed, and what the canvas was doing.
    if (orphans.size > 0) {
      const byId = new Map(current.map((e) => [e.id, e]));
      const { selectedElementIds, selectedElementsAreBeingDragged, activeTool } = api.getAppState();
      const moment = { selectedIds: Object.keys(selectedElementIds).filter((id) => selectedElementIds[id]), dragging: selectedElementsAreBeingDragged, tool: activeTool.type };
      for (const e of current) if (orphans.has(e.id)) console.warn(orphanReason(e, byId, moment));
    }
    // The wires deleted once this pass is done, and the ends each revived wire is listed on again.
    const gone = new Set([...current.filter((e) => e.isDeleted && e.type === "arrow" && isWire(e) && !revived.has(e.id)).map((e) => e.id), ...orphans]);
    const back = new Map<string, string[]>();
    for (const e of current) {
      if (!revived.has(e.id)) continue;
      const { startBinding, endBinding } = e as ExcalidrawArrowElement;
      for (const end of [startBinding?.elementId, endBinding?.elementId]) if (end) back.set(end, [...(back.get(end) ?? []), e.id]);
    }
    const kept = current.map((e) => {
      // Marked, so that an undo bringing its ends back brings the wire back too; a spawn wire stays one.
      if (orphans.has(e.id)) return newElementWith(e, { isDeleted: true, customData: { ...e.customData, dummyplane: { ...wireMark(e), orphaned: true } } });
      if (revived.has(e.id)) return newElementWith(e, { isDeleted: false, customData: { ...e.customData, dummyplane: wireMark(e) } });
      if (marked.has(e.id)) return newElementWith(e, { customData: { ...e.customData, dummyplane: { kind: "wire" } } });
      if (outdated.has(e.id)) return newElementWith(e, { strokeColor: wireColor(palette), ...(framed.has(e.id) ? { frameId: null } : {}) });
      if (framed.has(e.id)) return newElementWith(e, { frameId: null });
      return e.isDeleted || e.type === "arrow" ? e : relisted(e, gone, back.get(e.id) ?? []);
    });
    // After the orphans went: one of them that joined an agent to its sub-agent gives way to a fresh wire.
    const healed = withSpawnWires(kept, spawnerOf, palette);
    // The trigger that leaves a spawn wire without an end is still unknown: each one re-created is logged.
    for (const { parentId, childId } of healed.added) console.warn(`spawn wire re-created: child ${childId}, parent ${parentId}`);
    // The Decider's wires as the nodes say: a closed end's went with the orphans, and comes back with Ctrl+Z.
    const wiring = deciderWiring(healed.elements, nodesStore.getState().nodes);
    const decided = withDeciderWires(healed.elements, wiring.deciderId, wiring.agentIds, palette);
    // A link whose end lost its binding, the node there still listing it, joins its two ends again (`rejoinableWires`).
    let joined: readonly ExcalidrawElement[] = decided;
    for (const { wireId, fromId, toId, talk } of rejoins) {
      const after = talk ? withTalkWire(joined, fromId, toId, palette) : withWireBetween(joined, fromId, toId, palette);
      if (after.length === joined.length) continue;
      joined = after;
      console.warn(`wire ${wireId} re-joined: ${fromId} to ${toId}`);
    }
    // A node moved past its neighbour: its wires leave and enter by the sides that now face each other.
    // The wires that repeat another line first: one that is not drawn takes no place from the others.
    const rested = withWiresAtRest(joined, spawnerOf);
    const faced = busy(api.getAppState()) ? rested : faceWires(rested);
    if (healed.added.length === 0 && decided === healed.elements && joined === decided && faced === joined && kept.every((e, i) => e === current[i])) return;
    api.updateScene({ elements: faced, captureUpdate: CaptureUpdateAction.NEVER });
  });
}
