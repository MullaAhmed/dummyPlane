import { CaptureUpdateAction, newElementWith } from "@excalidraw/excalidraw";
import { projectOfWorkspace, withDefaultPreset } from "@/agentPresets/launch";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { canvasStore } from "@/canvas/canvasStore";
import { returnKeyboardToCanvas } from "@/canvas/keyboardFocus";
import { createGroupFrame, groupInfoOf, isGroup, withGroupFolded, withGroupPantheon, withGroupSpeciality } from "@/canvas/groups";
import { allowRemoval } from "@/canvas/removalGuard";
import { zoneOffsets } from "@/canvas/canvasFocus";
import { cameraMotion } from "@/canvas/viewActions";
import { createNodeElement, nodeKindOf } from "@/canvas/nodeElement";
import type { AgentId, Permission } from "@/ipc/pty";
import { newTerminalPayload } from "@/nodes/terminal/launch";
import { markForAutostart } from "@/nodes/terminal/registry";
import type { ExtensionChoice } from "@/ipc/claudeExtensions";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore, terminalOf } from "@/store/nodes";
import { messages } from "@/i18n";
import { agentsMessages } from "./messages";
import { watchLaunched } from "./firstQuestion";
import { isAlive, statusOf } from "@/store/terminalStatus";
import { toastError } from "@/lib/errorToast";
import { uiStore } from "@/store/ui";
import { workspacesStore } from "@/store/workspaces";
import { announceArrival, arriveLaunched, IN_VIEW, type Arrival } from "./arrivals";
import { readableTargets } from "./groupView";
import { anchorsOf, isGroupItem } from "./attachments";
import { clearSpot, frameAround, groupGrid } from "./groupLayout";
import { fullRect } from "./selectionGroup";
import { defaultLaunchOptions, type LaunchOptions } from "./launchAgent";
import { nextName } from "./names";
import { nameForNewAgent, namesInWorkspace, pantheonForNewGroup } from "./naming";
import { currentWorkArea } from "@/shell/lane";
import { viewportCenter } from "./placement";
import { ROLES, type RoleId } from "./roles";
import { sceneAccess } from "./sceneAccess";
import { addTerminal, placeTerminal, removeFromStoredScene, startArrival, type Point } from "./terminals";
import { isWire, rerouteWires } from "./wires";

export interface GroupPlan {
  name: string;
  role: RoleId;
  agents: AgentId[];
  /** The set its agents' names come from; the first one no group uses, when absent. */
  pantheon?: string;
}

/** Who staffs a mission's group: its pantheon, its agents' names and folders. */
export interface GroupStaffing {
  pantheon: string;
  names: readonly string[];
  cwds: readonly string[];
  /** Claude's model of each agent, chosen by a mission's router. */
  models?: readonly (string | undefined)[];
  /** What its mission lets them do unasked. */
  permission?: Permission;
  /** The skills, plugins, servers and subagents its Fleet turned off: they start without them too. */
  extensions?: ExtensionChoice;
  /** The agent preset each agent starts from, its sub-task's (`@/mission/presets`): that kit instead of the Fleet's offs. */
  presetIds?: readonly (string | undefined)[];
  /** Folders its Claude agents may read and write beyond their own (`--add-dir`): a typed mission's scratch folder. */
  addDirs?: readonly string[];
  /** The fleet's workspace, on screen or not. */
  workspaceId?: string;
}

const withModel = (payload: TerminalPayload, model: string | undefined): TerminalPayload => (model ? { ...payload, model } : payload);
const withPermission = (payload: TerminalPayload, permission: Permission | undefined): TerminalPayload => (permission ? { ...payload, permission } : payload);
const withExtensions = (payload: TerminalPayload, extensions: ExtensionChoice | undefined): TerminalPayload => (extensions && payload.agent === "claude" ? { ...payload, extensions } : payload);
const withPreset = (payload: TerminalPayload, presetId: string | undefined): TerminalPayload => (presetId && payload.agent === "claude" ? { ...payload, presetId } : payload);
const withAddDirs = (payload: TerminalPayload, addDirs: readonly string[] | undefined): TerminalPayload => (addDirs?.length && payload.agent === "claude" ? { ...payload, addDirs: [...addDirs] } : payload);

/** Long enough for a render: a timer, since frames stop while the window is minimized. */
const MOUNT_MS = 100;

/** Time between two agents of a new group starting. */
export const LAUNCH_STAGGER_MS = 300;

/**
 * Creates a group around `at`, else the view's center — its frame and terminals in one
 * scene update, so one undo removes it — then shows it whole and starts its
 * agents one by one. Without `options` they start in the active
 * workspace's folder (a mission's groups bring their own, in `staffing`).
 * A group that arrives on its own (`arrival`) is not shown: the view and the keyboard stay, and a notice tells of it.
 */
export async function launchGroup(
  plan: GroupPlan,
  options: LaunchOptions = defaultLaunchOptions(),
  at?: Point,
  staffing?: GroupStaffing,
  arrival: Arrival = IN_VIEW,
): Promise<{ frameId: string; nodeIds: string[] } | null> {
  const { api, view } = canvasStore.getState();
  const workspaceId = staffing?.workspaceId ?? workspacesStore.getState().activeId;
  const first = workspaceId ? sceneAccess(workspaceId) : null;
  if (!first || !workspaceId || plan.agents.length === 0) return null;
  const pantheon = staffing?.pantheon ?? plan.pantheon ?? pantheonForNewGroup(workspaceId);
  const grid = groupGrid(plan.agents.length);
  const center = at ?? viewportCenter(view, currentWorkArea());
  const obstacles = first.elements().filter((e) => !e.isDeleted).map(({ x, y, width, height }) => ({ x, y, width, height }));
  const origin = clearSpot(
    { x: center.x - grid.width / 2, y: center.y - grid.height / 2, width: grid.width, height: grid.height },
    obstacles,
  );
  const name = plan.name.trim() || ROLES[plan.role].label;
  const frame = createGroupFrame({ ...origin, width: grid.width, height: grid.height }, name, { role: plan.role, pantheon });
  const taken = namesInWorkspace(workspaceId);
  // A group of the user's starts from its repo's Default preset; a mission's agents (`staffing`) keep their own setups.
  const presetProject = staffing ? null : projectOfWorkspace(workspaceId);
  const terminals: ExcalidrawElement[] = [];
  const nodeIds: string[] = [];
  const names: string[] = [];
  for (const [i, agent] of plan.agents.entries()) {
    const cell = grid.cells[i];
    const node = createNodeElement("terminal", { x: origin.x + cell.x + cell.width / 2, y: origin.y + cell.y + cell.height / 2 });
    const agentName = staffing?.names[i] ?? nextName(pantheon, taken);
    taken.push(agentName);
    names.push(agentName);
    await nodesStore.getState().create(node.id, {
      workspaceId,
      kind: "terminal",
      payload: await withDefaultPreset(
        withAddDirs(
          withPreset(
            withExtensions(withPermission(withModel(newTerminalPayload({ ...options, cwd: staffing?.cwds[i] ?? options.cwd, agent }, agentName), staffing?.models?.[i]), staffing?.permission), staffing?.extensions),
            staffing?.presetIds?.[i],
          ),
          staffing?.addDirs,
        ),
        presetProject,
      ),
    });
    markForAutostart(node.id, i * LAUNCH_STAGGER_MS);
    terminals.push({ ...node, frameId: frame.id });
    nodeIds.push(node.id);
  }
  // Read after the waits: the user may have left the workspace or come back to it.
  const scene = sceneAccess(workspaceId);
  if (!scene) return null;
  scene.write([...scene.elements(), ...terminals, frame]);
  if (!scene.shown || !api || !arrival.reveal) {
    // Nothing mounts a terminal out of sight, and one that arrives on its own must not scroll the view to get mounted.
    for (const id of nodeIds) {
      const payload = terminalOf(nodesStore.getState().nodes[id]);
      if (payload) startArrival(id, payload, scene.shown && api !== null);
    }
    if (!arrival.reveal) announceArrival(workspaceId, arrival.source, nodeIds.map((nodeId, i) => ({ nodeId, name: names[i] })));
    return { frameId: frame.id, nodeIds };
  }
  const { width, height } = api.getAppState();
  // Readable in the work area: the bars, the rails and an occupied lane take their part of the view.
  const offsets = zoneOffsets();
  const targets = readableTargets(frame, terminals, { width: width - offsets.left - offsets.right, height: height - offsets.top - offsets.bottom });
  // Excalidraw mounts a terminal once it was in view, and it starts there: the
  // whole group first. Read before the caller frames anything of its own.
  if (!targets.includes(frame)) {
    api.scrollToContent([frame], { fitToViewport: true, viewportZoomFactor: 0.9, animate: false, maxZoom: 1, canvasOffsets: offsets });
    await new Promise((resolve) => setTimeout(resolve, MOUNT_MS));
  }
  // 4 terminals fitted at once end up at 40 %, unreadable: the first ones are enough.
  api.scrollToContent(targets, {
    fitToViewport: true,
    viewportZoomFactor: 0.9,
    ...cameraMotion("app"),
    maxZoom: 1,
    canvasOffsets: offsets,
  });
  return { frameId: frame.id, nodeIds };
}

/**
 * "Add an agent" of a group (its ring's wedge, the palette, its menu): the group's first free cell, in the folder the user
 * chose for launches (a group has none of its own, the workspace's is its folder). The agent, the unfolding of a folded
 * group (a hidden agent would never start) and the cell it takes go into the scene in one write: one undo. The user asked
 * for it: it takes the keyboard.
 */
export async function addAgentToGroup(groupId: string, agent: AgentId) {
  const workspaceId = workspacesStore.getState().activeId;
  const group = canvasStore.getState().frames.find((f) => f.id === groupId);
  if (!workspaceId || !group || !isGroup(group)) return;
  const name = await nameForNewAgent(workspaceId, group.group.pantheon);
  const center = { x: group.x + group.width / 2, y: group.y + group.height / 2 };
  // A new agent of the user's starts from its repo's Default preset, if it has one.
  const payload = await withDefaultPreset(newTerminalPayload({ ...defaultLaunchOptions(), agent }, name), projectOfWorkspace(workspaceId));
  const nodeId = await addTerminal(workspaceId, payload, center, groupId, IN_VIEW, (elements, element) =>
    placeTerminal(isFolded(elements, groupId) ? withFolded(elements, groupId, false) : elements, element, groupId),
  );
  arriveLaunched(nodeId);
  watchLaunched([nodeId]);
}

/**
 * Renames a group as one undoable step (see `groupBeingRenamed` for why the
 * label's editor is used rather than Excalidraw's). An empty name is ignored.
 */
export function renameGroup(groupId: string, name: string) {
  const api = canvasStore.getState().api;
  const trimmed = name.trim();
  if (!api || !trimmed) return;
  api.updateScene({
    elements: api
      .getSceneElementsIncludingDeleted()
      .map((e) => (e.id === groupId && e.type === "frame" && e.name !== trimmed ? newElementWith(e, { name: trimmed }) : e)),
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
}

/** Gives a group its speciality, or takes it away when blank, as one undoable step. */
export function setGroupSpeciality(groupId: string, speciality: string) {
  const api = canvasStore.getState().api;
  if (!api) return;
  api.updateScene({
    elements: api
      .getSceneElementsIncludingDeleted()
      .map((e) => (e.id === groupId && groupInfoOf(e) ? newElementWith(e, { customData: withGroupSpeciality(e.customData, speciality) }) : e)),
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
}

/** Another set of names for the agents a group gets from now on: the ones it has keep theirs. One undoable step. */
export function setGroupPantheon(groupId: string, pantheon: string) {
  const api = canvasStore.getState().api;
  if (!api) return;
  api.updateScene({
    elements: api
      .getSceneElementsIncludingDeleted()
      .map((e) => (e.id === groupId && groupInfoOf(e) ? newElementWith(e, { customData: withGroupPantheon(e.customData, pantheon) }) : e)),
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
}

/** Folds a group onto its label, or unfolds it: one undoable step, nothing stops. */
export function setGroupFolded(groupId: string, folded: boolean) {
  const api = canvasStore.getState().api;
  if (!api) return;
  // A hidden agent is not mounted, so it never starts: wait for the ones still waiting for their turn.
  const waiting = canvasStore.getState().frames.find((f) => f.id === groupId)?.memberIds.some((id) => statusOf(id).state === "starting");
  if (folded && waiting) {
    toastError(messages(agentsMessages).foldWaiting);
    return;
  }
  api.updateScene({ elements: withFolded(api.getSceneElementsIncludingDeleted(), groupId, folded), captureUpdate: CaptureUpdateAction.IMMEDIATELY });
}

const isFolded = (elements: readonly ExcalidrawElement[], groupId: string) => {
  const frame = elements.find((e) => e.id === groupId && !e.isDeleted);
  return frame ? groupInfoOf(frame)?.folded === true : false;
};

/** `elements` with the group folded or unfolded: its terminals locked while it is folded, a click on a hidden agent's empty cell can neither select, move nor delete it. */
function withFolded(elements: readonly ExcalidrawElement[], groupId: string, folded: boolean): ExcalidrawElement[] {
  return elements.map((e) => {
    if (e.id === groupId && groupInfoOf(e)) return newElementWith(e, { customData: withGroupFolded(e.customData, folded) });
    if (e.frameId === groupId && nodeKindOf(e) === "terminal") return newElementWith(e, { locked: folded });
    return e;
  });
}

/** Frames these groups whole: an agent out of sight does not start. */
export function showGroups(groupIds: readonly string[]) {
  const api = canvasStore.getState().api;
  const frames = api?.getSceneElements().filter((e) => groupIds.includes(e.id)) ?? [];
  if (frames.length > 0) api?.scrollToContent(frames, { fitToViewport: true, viewportZoomFactor: 0.9, ...cameraMotion("app"), maxZoom: 1, canvasOffsets: zoneOffsets() });
}

/** A child of a group's frame, set free: a folded group's terminals were locked (setGroupFolded), and are no longer. */
function released(element: ExcalidrawElement, folded: boolean): ExcalidrawElement {
  const unlock = folded && element.locked && nodeKindOf(element) === "terminal";
  return newElementWith(element, unlock ? { frameId: null, locked: false } : { frameId: null });
}

/** "Ungroup": the frame goes, its terminals stay where they are. */
export function ungroup(groupId: string) {
  const api = canvasStore.getState().api;
  if (!api) return;
  const elements = api.getSceneElementsIncludingDeleted();
  const frame = elements.find((e) => e.id === groupId);
  const folded = frame ? groupInfoOf(frame)?.folded === true : false;
  api.updateScene({
    elements: elements.map((e) => {
      if (e.id === groupId) return newElementWith(e, { isDeleted: true });
      if (e.frameId === groupId) return released(e, folded);
      return e;
    }),
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
  returnKeyboardToCanvas();
}

/**
 * The scene once node `nodeId` (a terminal or a Fleet) has left its group: it stays where it
 * stands, with what is attached to it in the frame (its quick note, an output it showed); the
 * frame fits what is left (frameAround: the grid's padding around it), and goes when no
 * terminal is left in it, its other children set free, as Ungroup does. The wires of a frame
 * that moved are routed again; those of a frame that went are the wire upkeep's (orphans).
 * Null when the node stands in no group.
 */
export function leftGroup(elements: readonly ExcalidrawElement[], nodeId: string, attachedTo = anchorsOf(elements)): readonly ExcalidrawElement[] | null {
  const live = elements.filter((e) => !e.isDeleted);
  const node = live.find((e) => e.id === nodeId);
  const frame = node?.frameId ? live.find((e) => e.id === node.frameId && groupInfoOf(e) !== null) : undefined;
  if (!node || !frame) return null;
  const children = live.filter((e) => e.frameId === frame.id);
  // What hangs on the node, step by step (a board on its Fleet, then its Manager's note…); another terminal stays a member.
  const leaving = new Set([nodeId]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const child of children) {
      if (leaving.has(child.id) || nodeKindOf(child) === "terminal") continue;
      const anchor = attachedTo(child)?.anchor;
      if (anchor && leaving.has(anchor)) {
        leaving.add(child.id);
        grew = true;
      }
    }
  }
  const staying = children.filter((e) => !leaving.has(e.id));
  const folded = groupInfoOf(frame)?.folded === true;
  const empty = !staying.some((e) => nodeKindOf(e) === "terminal");
  const fit = empty ? null : frameAround(staying.map(fullRect));
  const next = elements.map((e) => {
    if (leaving.has(e.id) || (empty && !e.isDeleted && e.frameId === frame.id)) return released(e, folded);
    if (e.id === frame.id) return newElementWith(e, fit ?? { isDeleted: true });
    return e;
  });
  return fit ? rerouteWires(next, new Set([frame.id])) : next;
}

/** "Remove from group" of a terminal or a Fleet: see `leftGroup`. One undoable step. */
export function leaveGroup(nodeId: string) {
  const api = canvasStore.getState().api;
  const next = api ? leftGroup(api.getSceneElementsIncludingDeleted(), nodeId) : null;
  if (!api || !next) return;
  api.updateScene({ elements: next, captureUpdate: CaptureUpdateAction.IMMEDIATELY });
  returnKeyboardToCanvas();
}

/**
 * "Close the group", confirmed: the frame, its terminals and the wires that
 * led to them go (no arrow left bound to nothing, final review H2); one undo
 * brings them back, stopped. The outputs its agents showed in it and the boards
 * in it stay, in no frame, as when an agent alone is closed (`withGroupItemsFreed`).
 */
export function closeGroup(groupId: string) {
  const api = canvasStore.getState().api;
  if (!api) return;
  const elements = withGroupItemsFreed(api.getSceneElementsIncludingDeleted(), groupId);
  const going = goingWithGroup(elements, groupId);
  allowRemoval(going);
  api.updateScene({
    elements: elements.map((e) => (going.has(e.id) ? newElementWith(e, { isDeleted: true }) : e)),
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
  returnKeyboardToCanvas();
}

/** A group, what its frame holds and the wires that led to them. */
function goingWithGroup(elements: readonly ExcalidrawElement[], groupId: string): Set<string> {
  const group = new Set(elements.filter((e) => !e.isDeleted && (e.id === groupId || e.frameId === groupId)).map((e) => e.id));
  const ends = (e: ExcalidrawElement) => (e.type === "arrow" ? [e.startBinding?.elementId, e.endBinding?.elementId] : []);
  return new Set(
    elements.filter((e) => !e.isDeleted && (group.has(e.id) || (isWire(e) && ends(e).some((id) => id !== undefined && group.has(id))))).map((e) => e.id),
  );
}

/**
 * `elements` with the outputs and boards in the group `groupId` (`isGroupItem`: an agent in a group shows its output and
 * opens its board in it, a board placed in it joins it) out of its frame, where they stand: a result shown, or cards
 * written, stay on the canvas when the group closes, as when its agent alone does.
 */
function withGroupItemsFreed(elements: readonly ExcalidrawElement[], groupId: string): readonly ExcalidrawElement[] {
  const freed = (e: ExcalidrawElement) => !e.isDeleted && e.frameId === groupId && isGroupItem(e);
  return elements.some(freed) ? elements.map((e) => (freed(e) ? newElementWith(e, { frameId: null }) : e)) : elements;
}

/** Closes a group in a scene not on screen; its outputs and boards stay, as on screen. */
export function closeStoredGroup(workspaceId: string, groupId: string) {
  const scene = sceneAccess(workspaceId);
  if (!scene || scene.shown) return;
  const elements = scene.elements();
  const freed = withGroupItemsFreed(elements, groupId);
  if (freed !== elements) scene.write(freed);
  removeFromStoredScene(workspaceId, goingWithGroup(freed, groupId));
}

/** Asks first when agents of the group are still running. */
export function requestCloseGroup(groupId: string) {
  const group = canvasStore.getState().frames.find((f) => f.id === groupId);
  if (group?.memberIds.some(isAlive)) uiStore.getState().setClosingGroup(groupId);
  else closeGroup(groupId);
}

/** The terminals of a group, for its menu's pause and resume. */
export function groupMembers(groupId: string): string[] {
  return canvasStore.getState().frames.find((f) => f.id === groupId)?.memberIds ?? [];
}
