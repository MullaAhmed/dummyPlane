import { accountsKnown, asLaunchedChat, launchesChat } from "@/engine/launchChat";
import { asMissionChat, chatModel, missionMode, opensChat } from "@/mission/chats";
import { can } from "@/agents/capabilities";
import { CaptureUpdateAction, newElementWith } from "@excalidraw/excalidraw";
import { projectOfWorkspace, withDefaultPreset } from "@/agentPresets/launch";
import { withPutByHand } from "@/autonomy/deciderHome";
import { isDeciderRecord } from "@/autonomy/roles";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { canvasStore } from "@/canvas/canvasStore";
import { returnKeyboardToCanvas } from "@/canvas/keyboardFocus";
import { createGroupFrame, foldedAway, groupInfoOf, isGroup, shownAgain, withGroupFolded, withGroupPantheon, withGroupSpeciality } from "@/canvas/groups";
import { heldOf, nestLinkOf, nestsOf, withNestLink } from "@/canvas/nests";
import { allowRemoval } from "@/canvas/removalGuard";
import { zoneOffsets } from "@/canvas/canvasFocus";
import { cameraMotion } from "@/canvas/viewActions";
import { createNodeElement, nodeKindOf } from "@/canvas/nodeElement";
import { isFoldedIn } from "@/canvas/strips";
import type { AgentId, Permission } from "@/ipc/pty";
import { newTerminalPayload } from "@/nodes/terminal/launch";
import { markForAutostart } from "@/nodes/terminal/registry";
import type { ExtensionChoice } from "@/ipc/claudeExtensions";
import type { TerminalPayload } from "@/nodes/types";
import { notesByHost } from "@/nodes/note/link";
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
import { anchorsOf, withKeptOut, withKeptOutMarked, withoutKeptOut } from "./attachments";
import { nestedMemberIds, withNestsKept } from "./nests";
import { withTheirNotes } from "./frameFit";
import { clearSpot, frameAround, groupGrid } from "./groupLayout";
import { fullRect } from "./selectionGroup";
import { defaultLaunchOptions, type LaunchOptions } from "./launchAgent";
import { joinedGroup } from "./linkGroup";
import { nextName } from "./names";
import { nameForNewAgent, namesInWorkspace, pantheonForNewGroup } from "./naming";
import { currentWorkArea } from "@/shell/lane";
import { personMayStart } from "./personStart";
import { placeBeside } from "./placeBeside";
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
const withAddDirs = (payload: TerminalPayload, addDirs: readonly string[] | undefined): TerminalPayload => (addDirs?.length && can(payload.agent, "addDirs") ? { ...payload, addDirs: [...addDirs] } : payload);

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
  // A mission's agents (`staffing`) never stop to ask.
  if (!staffing && !(await personMayStart(workspaceId, plan.agents, options.cwd))) return null;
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
    const terminal = await withDefaultPreset(
      withAddDirs(
        withPreset(
          withExtensions(withPermission(withModel(newTerminalPayload({ ...options, cwd: staffing?.cwds[i] ?? options.cwd, agent }, agentName), staffing?.models?.[i]), staffing?.permission), staffing?.extensions),
          staffing?.presetIds?.[i],
        ),
        staffing?.addDirs,
      ),
      presetProject,
    );
    // A group of the user's opens chats (`@/engine/launchChat`); so does a mission's (`staffing`, a mission saved before
    // Managers), on the mission's mode and model, as its team's members do (`@/mission/chats`).
    if (!staffing && agent === "claude") await accountsKnown();
    const chat = !staffing && launchesChat(agent, options);
    const missionChat = staffing !== undefined && opensChat(terminal);
    const payload = chat
      ? await asLaunchedChat(terminal)
      : missionChat
        ? asMissionChat(terminal, await chatModel(staffing.models?.[i], terminal.cwd), missionMode(staffing.permission))
        : terminal;
    await nodesStore.getState().create(node.id, { workspaceId, kind: "terminal", payload });
    // A chat has no process of its own to start: the engine runs it at its first message.
    if (!chat && !missionChat) markForAutostart(node.id, i * LAUNCH_STAGGER_MS);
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
 * "Add an agent" of a group (its ring's wedge, the palette, its menu): the group's first free cell, or, asked for at `at`
 * (the scene point the group ring was opened at), the free cell nearest it; in the folder the user
 * chose for launches (a group has none of its own, the workspace's is its folder). The agent, the unfolding of a folded
 * group (a hidden agent would never start) and the cell it takes go into the scene in one write: one undo. The user asked
 * for it: it takes the keyboard.
 */
export async function addAgentToGroup(groupId: string, agent: AgentId, at?: Point) {
  const workspaceId = workspacesStore.getState().activeId;
  const group = canvasStore.getState().frames.find((f) => f.id === groupId);
  if (!workspaceId || !group || !isGroup(group) || !(await personMayStart(workspaceId, [agent]))) return;
  const name = await nameForNewAgent(workspaceId, group.group.pantheon);
  // A group of groups takes no agent: one asked into it opens free, around this point.
  const center = at ?? { x: group.x + group.width / 2, y: group.y + group.height / 2 };
  // A new agent of the user's starts from its repo's Default preset, if it has one.
  const options = defaultLaunchOptions();
  const terminal = await withDefaultPreset(newTerminalPayload({ ...options, agent }, name), projectOfWorkspace(workspaceId));
  // Every Claude agent of the person's is a chat (`@/engine/launchChat`).
  if (agent === "claude") await accountsKnown();
  const chat = launchesChat(agent, options);
  const payload = chat ? await asLaunchedChat(terminal) : terminal;
  const nodeId = await addTerminal(workspaceId, payload, center, groupId, IN_VIEW, (elements, element) =>
    placeTerminal(isFolded(elements, groupId) ? withFolded(elements, groupId, false) : elements, element, groupId, [], at),
  );
  arriveLaunched(nodeId);
  // A chat runs no CLI whose first screen there is to watch.
  if (!chat) watchLaunched([nodeId]);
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
    const t = messages(agentsMessages);
    toastError(t.foldWaiting, { next: t.foldWaitingNext });
    return;
  }
  api.updateScene({ elements: withFolded(api.getSceneElementsIncludingDeleted(), groupId, folded), captureUpdate: CaptureUpdateAction.IMMEDIATELY });
}

const isFolded = (elements: readonly ExcalidrawElement[], groupId: string) => {
  const frame = elements.find((e) => e.id === groupId && !e.isDeleted);
  return frame ? groupInfoOf(frame)?.folded === true : false;
};

/**
 * `elements` with the group folded or unfolded: its terminals locked while it is folded, a click on a hidden agent's
 * empty cell can neither select, move nor delete it; its drawings (a text, a shape grouped with its agents) hidden and
 * locked too, shown again as they were when it unfolds (`foldedAway`, `shownAgain`).
 */
function withFolded(elements: readonly ExcalidrawElement[], groupId: string, folded: boolean): ExcalidrawElement[] {
  return elements.map((e) => {
    if (e.id === groupId && groupInfoOf(e)) return newElementWith(e, { customData: withGroupFolded(e.customData, folded) });
    // An agent folded in its family's strip stays locked there, whatever the group does (@/canvas/strips).
    if (e.frameId === groupId && nodeKindOf(e) === "terminal") return newElementWith(e, { locked: folded || isFoldedIn(e) });
    if (e.frameId === groupId && !e.isDeleted && nodeKindOf(e) === null && e.type !== "frame") {
      const fields = folded ? foldedAway(e) : shownAgain(e);
      return fields ? newElementWith(e, fields) : e;
    }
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
  // A drawing the fold hid shows again, as it was.
  return newElementWith(element, { ...(shownAgain(element) ?? {}), ...(unlock ? { frameId: null, locked: false } : { frameId: null }) });
}

/** "Ungroup": the frame goes, its terminals stay where they are. */
export function ungroup(groupId: string) {
  const api = canvasStore.getState().api;
  if (!api) return;
  const elements = api.getSceneElementsIncludingDeleted();
  const frame = elements.find((e) => e.id === groupId);
  const folded = frame ? groupInfoOf(frame)?.folded === true : false;
  api.updateScene({ elements: [...ungroupedElements(elements, groupId, folded)], captureUpdate: CaptureUpdateAction.IMMEDIATELY });
  returnKeyboardToCanvas();
}

/**
 * The scene once the group `groupId` (folded or not) is ungrouped: its frame deleted, its children set free where they
 * stand. A nest's Ungroup takes the nest alone: its groups stay, each whole, out of it. An inner group's leaves its nest
 * fitted, or gone with fewer than two left: in this step, so one undo brings all of it back.
 */
function ungroupedElements(elements: readonly ExcalidrawElement[], groupId: string, folded: boolean): readonly ExcalidrawElement[] {
  return withNestsKept(
    elements.map((e) => {
      if (e.id === groupId) return newElementWith(e, { isDeleted: true });
      if (e.frameId === groupId) return released(e, folded);
      if (nestLinkOf(e) === groupId) return newElementWith(e, { customData: withNestLink(e.customData, null) });
      return e;
    }),
  );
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
  // Around what stays and the quick notes standing with it (./frameFit.ts): the watch then lays the group out again (./groupFit.ts).
  const fit = empty ? null : frameAround(withTheirNotes(staying.map((e) => ({ ...fullRect(e), id: e.id })), notesByHost(elements)));
  const next = elements.map((e) => {
    // The node taken out of a group that stays is marked kept out: it may still stand under the frame, which nothing then
    // takes back in. What hangs on it leaves with it, unmarked (its agent left too).
    if (e.id === nodeId && !empty) return withKeptOut(released(e, folded));
    if (leaving.has(e.id) || (empty && !e.isDeleted && e.frameId === frame.id)) return released(e, folded);
    if (e.id === frame.id) return newElementWith(e, fit ?? { isDeleted: true });
    return e;
  });
  return fit ? rerouteWires(next, new Set([frame.id])) : next;
}

/** "Remove from group" of a terminal or a Fleet: see `leftGroup`. One undoable step. */
export function leaveGroup(nodeId: string) {
  const api = canvasStore.getState().api;
  const left = api ? leftGroup(api.getSceneElementsIncludingDeleted(), nodeId) : null;
  if (!api || !left) return;
  // A Decider taken out by hand stays out, wherever its agents' group goes (@/autonomy/deciderHome).
  const next = isDeciderRecord(nodesStore.getState().nodes[nodeId]) ? left.map((e) => (e.id === nodeId ? newElementWith(e, { customData: withPutByHand(e) }) : e)) : left;
  // A group that went with its last agent leaves its nest fitted, or gone, in this step (./nests.ts).
  api.updateScene({ elements: [...withNestsKept(next)], captureUpdate: CaptureUpdateAction.IMMEDIATELY });
  returnKeyboardToCanvas();
}

/*
 * Pure forms of the group gestures, `(elements) => elements` with no Excalidraw API nor view: for a scene on screen or
 * stored alike (`sceneAccess`). An agent's group tools (`@/mcp/nodeEdits`: create_group, update_group, arrange_group,
 * ungroup and delete_group) write them in one write each, with an Undo. The on-screen gestures above and below keep
 * their own behaviour (one undoable step of the user's, the keyboard handed back). Making a group is `groupingOf` then
 * `withNewGroup` (./selectionGroup.ts); a member taken out is `leftGroup`, above, through `withMemberLeft`; Ungroup is
 * `ungrouped` and a group's Close is `closedGroup`, below.
 */

/**
 * `elements` with the group `groupId` named `name` (trimmed), as its label's Rename does (`renameGroup`). Null when no
 * live group frame has that id, or the name is blank or the one it has already: nothing to write.
 */
export function renamedGroup(elements: readonly ExcalidrawElement[], groupId: string, name: string): ExcalidrawElement[] | null {
  const trimmed = name.trim();
  const frame = elements.find((e) => e.id === groupId && !e.isDeleted && groupInfoOf(e) !== null);
  if (!frame || frame.type !== "frame" || !trimmed || frame.name === trimmed) return null;
  return elements.map((e) => (e === frame ? newElementWith(frame, { name: trimmed }) : e));
}

/**
 * `elements` with node `nodeId`, live and in no frame (a link left to a frame deleted since counts as none), made a
 * member of the group `groupId`, as a link or "Add an agent" puts one there:
 * - a terminal takes the first free cell of the group's grid, the frame grown and unfolded, what it then covers moved
 *   out of its way; the outputs it showed and the boards it opened come with it (`joinedGroup`, ./linkGroup.ts);
 * - an item (an output, a board, a file, a git node, a sub-agent's card) goes beside the member it belongs to, else
 *   beside the group's last agent, else its last node (a group of items alone), the frame grown to hold it
 *   (./placeBeside.ts); one the user took out of its agent's frame is no longer marked so (`withoutKeptOut`): it was
 *   put back on purpose.
 * The wires of what moved are routed again. Null when `groupId` is no live group, or a group of groups (it holds
 * groups, never a node: ./nests.ts), or when `nodeId` is no live node that a group takes (a Fleet is wired to its
 * groups, a quick note stays beside its host), or it stands in a frame already, or the group holds no node to stand beside.
 */
export function withMemberJoined(elements: readonly ExcalidrawElement[], groupId: string, nodeId: string): readonly ExcalidrawElement[] | null {
  const live = elements.filter((e) => !e.isDeleted);
  const frame = live.find((e) => e.id === groupId && groupInfoOf(e) !== null);
  const node = live.find((e) => e.id === nodeId);
  const kind = node ? nodeKindOf(node) : null;
  const inFrame = node?.frameId ? live.some((e) => e.id === node.frameId) : false;
  if (!frame || heldOf(frame).length > 0 || !node || !kind || kind === "fleet" || kind === "note" || inFrame) return null;
  if (kind === "terminal") return joinedGroup(elements, node, groupId)?.elements ?? null;
  const children = live.filter((e) => e.frameId === groupId && nodeKindOf(e) !== null);
  const agents = children.filter((e) => nodeKindOf(e) === "terminal");
  const anchor = anchorsOf(elements)(node)?.anchor;
  const beside = agents.find((agent) => agent.id === anchor) ?? agents[agents.length - 1] ?? children[children.length - 1];
  if (!beside) return null;
  return placeBeside(
    elements.filter((e) => e.id !== nodeId),
    withoutKeptOut(node),
    beside.id,
  );
}

/**
 * `elements` once node `nodeId` (a terminal, a Fleet, an output, any child of a group's frame) has left its group, as
 * "Remove from group" does (`leftGroup`): it stays where it stands with what hangs on it, the frame fits what is left
 * and goes with its last agent, its other children set free; a group gone leaves its nest fitted, or gone
 * (./nests.ts). An output or a board that leaves while its agent stays is marked kept out, as when the user drags it
 * out (`withKeptOutMarked`): no regrouping pulls it back in. Null when it stands in no group.
 */
export function withMemberLeft(elements: readonly ExcalidrawElement[], nodeId: string): readonly ExcalidrawElement[] | null {
  const next = leftGroup(elements, nodeId);
  return next ? withNestsKept(withKeptOutMarked(elements, next)) : null;
}

/**
 * "Close the group", confirmed: the frame, its terminals and the wires that
 * led to them go (no arrow left bound to nothing, final review H2); one undo
 * brings them back, stopped. The outputs its agents showed in it, the boards,
 * texts, drawings and files in it stay, in no frame, as when an agent alone is
 * closed (`withGroupItemsFreed`).
 */
export function closeGroup(groupId: string) {
  const api = canvasStore.getState().api;
  if (!api) return;
  const closed = closedElements(api.getSceneElementsIncludingDeleted(), groupId);
  allowRemoval(closed.going);
  api.updateScene({ elements: [...closed.elements], captureUpdate: CaptureUpdateAction.IMMEDIATELY });
  returnKeyboardToCanvas();
}

/** What closing a group comes to: the scene once it is closed, and the ids that went (its frames, terminals, Fleets, sub-agents' cards and their wires). */
export interface ClosedGroup {
  elements: readonly ExcalidrawElement[];
  going: ReadonlySet<string>;
}

/**
 * The scene once the group `groupId` is closed (`closeGroup`): its items freed where they stand, then its frame, its
 * terminals and the wires that led to them deleted. A nest closes its groups, each as its own Close does, and goes with
 * them; an inner group closed leaves its nest fitted, or gone, in this step (./nests.ts).
 */
function closedElements(scene: readonly ExcalidrawElement[], groupId: string): ClosedGroup {
  const groups = [...(nestsOf(scene).get(groupId)?.map((c) => c.id) ?? []), groupId];
  const elements = groups.reduce<readonly ExcalidrawElement[]>((current, id) => withGroupItemsFreed(current, id), scene);
  const going = new Set(groups.flatMap((id) => [...goingWithGroup(elements, id)]));
  return { elements: withNestsKept(elements.map((e) => (going.has(e.id) ? newElementWith(e, { isDeleted: true }) : e))), going };
}

/**
 * `elements` once the group `groupId` is ungrouped, as its menu's Ungroup does (`ungroup`): its frame goes, what it held
 * stays where it stands, in no group, a folded group's agents unlocked and its drawings shown again; a group of groups
 * goes alone, its groups staying whole. No wire is touched: one to the frame is the wire upkeep's, as after the user's
 * Ungroup. Null when no live group frame has that id.
 */
export function ungrouped(elements: readonly ExcalidrawElement[], groupId: string): readonly ExcalidrawElement[] | null {
  const frame = elements.find((e) => e.id === groupId && !e.isDeleted && groupInfoOf(e) !== null);
  return frame ? ungroupedElements(elements, groupId, groupInfoOf(frame)?.folded === true) : null;
}

/**
 * The group `groupId` closed, as its menu's "Close the group" does once confirmed (`closeGroup`): `elements` with its
 * frame, its terminals, a Fleet or a sub-agent's card in it and the wires that led to them deleted, its outputs, boards,
 * files and drawings freed where they stand; `going`, the ids deleted. A group of groups closes each of its groups. The
 * wires that went leave the lists of the live elements they were bound to (an output is wired to its agent), as
 * Excalidraw's own delete takes them off: the wire upkeep then has nothing to strip, so no freed item changes after the
 * close and an Undo of it (`sceneUndo`) finds each as the close left it. The caller stops the terminals first, and lets
 * the removal guard know (`allowRemoval(going)`). Null when no live group frame has that id.
 */
export function closedGroup(elements: readonly ExcalidrawElement[], groupId: string): ClosedGroup | null {
  if (!elements.some((e) => e.id === groupId && !e.isDeleted && groupInfoOf(e) !== null)) return null;
  const { elements: closed, going } = closedElements(elements, groupId);
  const listsGone = (e: ExcalidrawElement) => !e.isDeleted && e.boundElements?.some((b) => b.type === "arrow" && going.has(b.id)) === true;
  return {
    elements: closed.map((e) => (listsGone(e) ? newElementWith(e, { boundElements: e.boundElements!.filter((b) => !(b.type === "arrow" && going.has(b.id))) }) : e)),
    going,
  };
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
 * `elements` with what the group `groupId` holds besides its agents out of its frame, where it stands: the outputs and
 * boards its agents made (an agent in a group shows its output and opens its board in it), a text, a drawing, a file
 * grouped with them. A result shown, cards written or what the user wrote stay on the canvas when the group closes, as
 * when its agent alone does. A Fleet dragged into it goes with it, as before, and so does a sub-agent's card, whose
 * session ends with its terminal. A Decider standing in it is set free too: it answers for agents elsewhere as well.
 */
function withGroupItemsFreed(elements: readonly ExcalidrawElement[], groupId: string): readonly ExcalidrawElement[] {
  // A Decider standing in it is no worker of the group (`@/autonomy/deciderHome`): it stays, free, for its other agents.
  const going = (e: ExcalidrawElement) => ["terminal", "fleet", "subagent"].includes(nodeKindOf(e) ?? "") && terminalOf(nodesStore.getState().nodes[e.id])?.decider !== true;
  const freed = (e: ExcalidrawElement) => !e.isDeleted && e.frameId === groupId && !going(e);
  return elements.some(freed) ? elements.map((e) => (freed(e) ? newElementWith(e, { ...(shownAgain(e) ?? {}), frameId: null }) : e)) : elements;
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
  if (groupMembers(groupId).some(isAlive)) uiStore.getState().setClosingGroup(groupId);
  else closeGroup(groupId);
}

/** The terminals of a group, for its menu's pause and resume: a nest's are those of its groups (./nests.ts). */
export function groupMembers(groupId: string): string[] {
  const { api, frames } = canvasStore.getState();
  return nestedMemberIds(api?.getSceneElements() ?? [], frames, groupId);
}

/** Whether the group `groupId` is a nest, a group of groups (./nests.ts): its menu offers what acts on its groups only. */
export function isNest(groupId: string): boolean {
  return nestsOf(canvasStore.getState().api?.getSceneElements() ?? []).has(groupId);
}
