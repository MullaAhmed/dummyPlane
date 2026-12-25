import { CaptureUpdateAction, newElementWith } from "@excalidraw/excalidraw";
import { toastError } from "@/lib/errorToast";
import { canvasStore } from "@/canvas/canvasStore";
import { isGroup } from "@/canvas/groups";
import { createNodeElement, NODE_SIZE } from "@/canvas/nodeElement";
import { allowRemoval } from "@/canvas/removalGuard";
import { fleetSession } from "@/nodes/terminal/launch";
import { markForAutostart } from "@/nodes/terminal/registry";
import { messages } from "@/i18n";
import { nodesMessages } from "@/nodes/messages";
import { nodesStore } from "@/store/nodes";
import { isAlive } from "@/store/terminalStatus";
import { uiStore } from "@/store/ui";
import { workspacesStore } from "@/store/workspaces";
import { fleetTypeIdFor } from "@/fleetTypes/choice";
import { personMayStart } from "@/agents/personStart";
import { sceneAccess } from "@/agents/sceneAccess";
import { agentInstalled } from "@/agents/agentsStore";
import { AGENTS } from "@/agents/catalog";
import { clearSpot, fleetSpot } from "@/agents/groupLayout";
import { defaultLaunchOptions } from "@/agents/launchAgent";
import type { Point } from "@/agents/terminals";
import { withWire } from "@/agents/wires";
import { tellFleetLinked } from "@/agents/linkNotices";
import { asChat, launchModel } from "@/engine/launchChat";
import type { TerminalPayload } from "@/nodes/types";
import { fleetCliNames } from "./cliNames";
import { wantGoalFocus } from "@/mission/goalStore";
import { ensureFleetAgent, FLEET_CAPABLE, fleetAgent } from "./fleetAgent";
import { fleetMessages } from "./messages";

/**
 * A new fleet with its session on the Fleet's CLI, which starts when it is shown. It remembers its type (`fleetTypeId`)
 * when the workspace's project has it; without one, or with an id the project no longer has or could not read, it is
 * Generic and stores none (`fleetTypeIdFor`).
 */
async function createFleet(id: string, workspaceId: string, fleetTypeId?: string) {
  // A new fleet is named in the interface's language.
  const name = messages(nodesMessages).fleet.defaultName;
  const session = await newFleetSession(name, workspaceId);
  const typeId = fleetTypeId ? await fleetTypeIdFor(workspaceId, fleetTypeId) : undefined;
  await nodesStore.getState().create(id, { workspaceId, kind: "fleet", payload: { name, session, ...(typeId ? { fleetTypeId: typeId } : {}) } });
  // A chat has no process of its own to start: the engine runs it at its first message.
  if (!session.engine) markForAutostart(id);
}

/**
 * A new Fleet's session, in the workspace's folder: on Claude a chat of the engine (its kit's role Fleet reads and edits
 * nothing, as a terminal Fleet; it asks, as the person watches it), on Codex that CLI's terminal.
 */
export async function newFleetSession(name: string, workspaceId: string | null): Promise<TerminalPayload> {
  const agent = fleetAgent();
  const options = defaultLaunchOptions(workspaceId);
  const terminal = fleetSession(name, options, agent);
  if (agent !== "claude") return terminal;
  const chat = asChat(terminal, await launchModel(options.cwd));
  return { ...chat, engine: { ...chat.engine!, mode: "asks" } };
}

/**
 * A fleet runs on the CLI the user chose for it (asked before the first one, when there is a choice):
 * without it installed, nothing is created. The toast names that CLI when another that can carry a Fleet is
 * installed; with none installed it says so, since `fleetAgent` then falls back to Claude, which would send a
 * machine that has only Gemini to install Claude as if nothing else could do.
 */
export async function refusedWithoutItsCli(): Promise<boolean> {
  const agent = await ensureFleetAgent();
  if (agent === null) return true;
  if (await agentInstalled(agent)) return false;
  const t = messages(fleetMessages).agent;
  const capable = await Promise.all(FLEET_CAPABLE.map((id) => agentInstalled(id)));
  if (capable.some(Boolean)) toastError(t.notInstalledTitle(AGENTS[agent].label), { next: t.notInstalledNext });
  else toastError(t.noneInstalled, { next: t.noneInstalledNext(fleetCliNames()) });
  return true;
}

/** Whether a fleet the person makes in a workspace may start: its CLI is there, and they did not give up at the project's question. */
export async function fleetMayStart(workspaceId: string): Promise<boolean> {
  if (await refusedWithoutItsCli()) return false;
  return personMayStart(workspaceId, [fleetAgent()]);
}

/** "Link a Fleet" of the group menu: a new fleet left of the group, wired to it, in one undo step. `fleetTypeId`: the type the user picked, none for Generic. */
export async function addFleetToGroup(groupId: string, fleetTypeId?: string): Promise<string | null> {
  const api = canvasStore.getState().api;
  const workspaceId = workspacesStore.getState().activeId;
  const group = canvasStore.getState().frames.find((f) => f.id === groupId);
  if (!api || !workspaceId || !group || !isGroup(group) || !(await fleetMayStart(workspaceId))) return null;
  // A second fleet of the same group must not land on the first: moved past what it would cover.
  const { width, height } = NODE_SIZE.fleet;
  const spot = fleetSpot(group);
  const obstacles = api
    .getSceneElements()
    .filter((e) => e.type !== "arrow")
    .map(({ x, y, width, height }) => ({ x, y, width, height }));
  const clear = clearSpot({ x: spot.x - width / 2, y: spot.y - height / 2, width, height }, obstacles);
  const element = createNodeElement("fleet", { x: clear.x + width / 2, y: clear.y + height / 2 });
  wantGoalFocus(element.id);
  await createFleet(element.id, workspaceId, fleetTypeId);
  api.updateScene({
    elements: withWire([...api.getSceneElementsIncludingDeleted(), element], element.id, groupId),
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
  return element.id;
}

/** The menu's "Fleet", placed with a click like an agent. `fleetTypeId`: the type the user picked, none for Generic. Its id, null when none was made. */
export async function addFleet(workspaceId: string, center: Point, fleetTypeId?: string): Promise<string | null> {
  const api = canvasStore.getState().api;
  if (!api || !(await fleetMayStart(workspaceId))) return null;
  const element = createNodeElement("fleet", center);
  wantGoalFocus(element.id);
  await createFleet(element.id, workspaceId, fleetTypeId);
  api.updateScene({
    elements: [...api.getSceneElementsIncludingDeleted(), element],
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
  return element.id;
}

/** One click of "Link". False when nothing was written: its canvas was never read, or no wire could be added (the caller says why). */
export function linkFleet(fleetId: string, targetId: string): boolean {
  const workspaceId = nodesStore.getState().nodes[fleetId]?.workspaceId ?? workspacesStore.getState().activeId;
  const scene = workspaceId ? sceneAccess(workspaceId) : null;
  if (!scene) return false;
  const before = scene.elements();
  const after = withWire(before, fleetId, targetId);
  // Already wired, or an end gone: no empty undo step.
  if (after.length === before.length && after.every((e, i) => e === before[i])) return false;
  scene.write(after);
  // The agents it commands now, and the Fleet, are told in a line (src/agents/linkNotices.ts).
  tellFleetLinked(fleetId, targetId, after);
  return true;
}

type Bound = { id: string; type: string; isDeleted?: boolean; startBinding?: { elementId: string } | null; endBinding?: { elementId: string } | null };

/** The wires of a fleet still on the canvas: they go with it. */
function fleetWires(elements: readonly Bound[], fleetId: string): string[] {
  return elements
    .filter((e) => !e.isDeleted && e.type === "arrow" && (e.startBinding?.elementId === fleetId || e.endBinding?.elementId === fleetId))
    .map((e) => e.id);
}

/** The × of a fleet: it and its wires go, in one undo step. */
export function removeFleet(fleetId: string) {
  const api = canvasStore.getState().api;
  if (!api) return;
  allowRemoval([fleetId]);
  const going = new Set([fleetId, ...fleetWires(api.getSceneElementsIncludingDeleted(), fleetId)]);
  api.updateScene({
    elements: api
      .getSceneElementsIncludingDeleted()
      .map((e) => (!e.isDeleted && going.has(e.id) ? newElementWith(e, { isDeleted: true }) : e)),
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
}

/** The × and "Close the fleet": a working fleet asks first. */
export function requestCloseFleet(fleetId: string) {
  const api = canvasStore.getState().api;
  if (!api || !isAlive(fleetId)) return removeFleet(fleetId);
  const wires = fleetWires(api.getSceneElementsIncludingDeleted(), fleetId);
  uiStore.getState().setClosing({ agents: [fleetId], remove: [fleetId, ...wires] });
}

export function renameFleet(fleetId: string, name: string) {
  nodesStore.getState().update(fleetId, { name: name.trim() || messages(nodesMessages).fleet.defaultName });
}
