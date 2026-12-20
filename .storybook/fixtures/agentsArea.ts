import { useEffect } from "react";
import { userEvent, waitFor } from "storybook/test";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { agentsStore } from "@/agents/agentsStore";
import { canvasStore, EMPTY_VIEW, type CanvasView } from "@/canvas/canvasStore";
import { nodeLink, toStoredKind, type NodeKind } from "@/canvas/nodeElement";
import { requestUi, type UiRequest } from "@/commands/uiRequests";
import { fleetTypesKey, GENERIC_SWITCHES, type FleetType, type ProjectFleetTypes } from "@/fleetTypes/types";
import { AGENT_IDS, type AgentId, type AgentInfo, type ShellKind } from "@/ipc/pty";
import type { TerminalPayload } from "@/nodes/types";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { seedAgents, type AgentSeed } from "./agents";
import { PROJECT_ID, WORKSPACE_ID } from "./names";
import { EXAMPLE_WORKSPACES } from "./projects";
import { workspaceProjectsStore } from "@/store/workspaceProjects";
import type { Workspace } from "@/store/workspaces";

/* What the agents, autonomy, notifications and accounts stories stand on, past the shared fixtures. */

/** The shells a Windows machine lists. */
export const EXAMPLE_SHELLS: ShellKind[] = ["powershell", "pwsh", "cmd", "gitbash", "wsl"];

/** Every agent's CLI found, but for `missing`. */
export const agentInfos = (missing: readonly AgentId[] = []): AgentInfo[] => AGENT_IDS.map((id) => ({ id, available: !missing.includes(id) }));

/** The agents and shells found on this machine, already looked for: the answers and the store (`apply`). */
export function machine(missing: readonly AgentId[] = [], shells: ShellKind[] = EXAMPLE_SHELLS) {
  const agents = agentInfos(missing);
  return {
    ipc: { list_agents: agents, list_shells: shells },
    apply: () => agentsStore.setState({ agents, shells, loaded: true }),
  };
}

const role = (name: string, description: string) => ({ name, description, presetId: null, level: null, maxAtOnce: null, isolation: "own" as const });

const fleetType = (id: string, name: string, description: string, roles: string[], phases: string[]): FleetType => ({
  id,
  name,
  description,
  playbook: "",
  roles: roles.map((r) => role(r, `The ${r.toLowerCase()} of the team.`)),
  phases: phases.map((title) => ({ title, goal: `${title} the work.`, roles: [roles[0]], gate: "" })),
  switches: GENERIC_SWITCHES,
  maxActive: null,
  reportsFolder: "",
  scratchFolder: "",
  templateId: null,
});

/** Three fleet types of the open project: with a line, without one (its counts stand in), and a long one. */
export const EXAMPLE_FLEET_TYPES: ProjectFleetTypes = {
  types: [
    fleetType("ft-audit", "Design audit", "Capture every screen, judge it, then fix what was agreed.", ["Capturer", "Auditor", "Fixer"], ["Capture", "Audit", "Fix"]),
    fleetType("ft-sweep", "Bug sweep", "", ["Finder", "Fixer"], ["Find", "Fix"]),
    fleetType(
      "ft-release",
      "Release train",
      "Freeze the branch, run every check, write the notes, ask before the tag, then publish and watch the pipeline until it is green.",
      ["Releaser", "Checker"],
      ["Freeze", "Check", "Publish"],
    ),
  ],
};

/** `parameters.fixtures.settings` that gives the open project its fleet types. */
export const fleetTypeSettings = (value: ProjectFleetTypes = EXAMPLE_FLEET_TYPES) => ({ [fleetTypesKey(PROJECT_ID)]: value });

/** A Fleet on the canvas on screen, its session running or not. */
export function seedFleet(id: string, name: string, options: { running?: boolean; working?: boolean } = {}) {
  const { running = true, working = false } = options;
  const session: TerminalPayload = { title: name, name, agent: "claude", cwd: "D:/Projects/example-project", shell: "default", command: "" };
  nodesStore.setState((s) => ({ nodes: { ...s.nodes, [id]: { workspaceId: WORKSPACE_ID, kind: "fleet", payload: { name, session } } } }));
  canvasStore.setState((s) => ({ nodeIds: [...s.nodeIds, id] }));
  terminalStatusStore.setState((s) => ({ statuses: { ...s.statuses, [id]: running ? { state: "running" } : { state: "stopped" } } }));
  if (running) {
    agentActivityStore.setState((s) => ({
      activities: { ...s.activities, [id]: { activity: working ? "working" : "idle", since: Date.now() - 4 * 60_000 } },
    }));
  }
}

/** A node's element on the scene: what the link mode, the menus and the resume offer read. */
export function nodeElement(id: string, kind: NodeKind, x: number, y: number, width = 720, height = 440): ExcalidrawElement {
  return {
    id,
    type: "embeddable",
    x,
    y,
    width,
    height,
    angle: 0,
    isDeleted: false,
    locked: false,
    frameId: null,
    groupIds: [],
    boundElements: null,
    version: 1,
    customData: { kind: toStoredKind(kind) },
    link: nodeLink(kind, id),
  } as unknown as ExcalidrawElement;
}

/** A group's frame on the scene. `holds` makes it a group of groups, `nest` puts it in one. */
export function frameElement(id: string, name: string, x: number, y: number, extra: { holds?: string[]; nest?: string } = {}): ExcalidrawElement {
  return {
    id,
    type: "frame",
    name,
    x,
    y,
    width: 800,
    height: 520,
    angle: 0,
    isDeleted: false,
    locked: false,
    frameId: null,
    groupIds: [],
    boundElements: null,
    version: 1,
    customData: { dummyplane: { kind: "group", role: "general", pantheon: "marvel", ...extra } },
  } as unknown as ExcalidrawElement;
}

/** The canvas on screen with these elements, a window-sized view: enough of Excalidraw's API for what reads it. */
export function seedScene(elements: readonly ExcalidrawElement[], view: Partial<CanvasView> = {}) {
  const api = {
    getSceneElements: () => elements,
    getSceneElementsIncludingDeleted: () => elements,
    getAppState: () => ({ selectedElementIds: {} }),
    updateScene: () => undefined,
  } as unknown as ExcalidrawImperativeAPI;
  canvasStore.setState({ api, view: { ...EMPTY_VIEW, width: window.innerWidth, height: window.innerHeight, ...view } });
}

/** Asks a mounted component to open its menu, as a command does: render it after the component. */
export function AskUi({ request }: { request: UiRequest }) {
  useEffect(() => requestUi(request), []);
  return null;
}

/** For a play function: the element, once it is on screen (menus and dialogs portal to the body). */
export async function found(selector: string): Promise<HTMLElement> {
  return waitFor(() => {
    const element = document.querySelector<HTMLElement>(selector);
    if (!element) throw new Error(`Nothing matches ${selector}`);
    return element;
  });
}

/** For a play function: a click as a person makes it (Radix opens on the pointer's press, which `click()` does not send). */
export async function press(selector: string) {
  await userEvent.click(await found(selector));
}

/** For a play function: the keyboard on the element, then the keys. Submenus open this way, where hover is flaky. */
export async function type(selector: string, keys: string) {
  (await found(selector)).focus();
  await userEvent.keyboard(keys);
}

/* ---------- The sessions sidebar: agents outside the canvas on screen ---------- */

/** The one canvas of each project not on screen, by name: the sidebar's rows of that project say it. */
export const OTHER_CANVASES: Record<string, string> = { "p-dummyplane": "Planning", "p-dummyindex": "Parsers" };

export const canvasOfProject = (projectId: string) => `w-of-${projectId}`;

/**
 * `list_workspaces` for a sidebar: the open project's tabs, another project's canvas. The sidebar reads another
 * project's tabs once a page, so every story answers it the same.
 */
export const tabsByProject = (open: readonly Workspace[] = EXAMPLE_WORKSPACES) => ({
  list_workspaces: ({ projectId }: Record<string, unknown>) =>
    projectId === PROJECT_ID
      ? open
      : [{ id: canvasOfProject(projectId as string), projectId, name: OTHER_CANVASES[projectId as string], position: 0, pantheon: null, kind: "canvas", folder: null }],
});

/**
 * Agents on a canvas not on screen: another canvas of the open project (its id), or another project's
 * (`canvasOfProject`, with the project's id). Only those whose process runs show for another project.
 */
export function seedSessions(agents: readonly AgentSeed[], workspaceId: string, projectId?: string) {
  const onScreen = canvasStore.getState().nodeIds;
  seedAgents(agents);
  canvasStore.setState({ nodeIds: onScreen });
  nodesStore.setState((s) => ({ nodes: { ...s.nodes, ...Object.fromEntries(agents.map((a) => [a.id, { ...s.nodes[a.id]!, workspaceId }])) } }));
  if (projectId) workspaceProjectsStore.setState((s) => ({ projectOf: { ...s.projectOf, [workspaceId]: projectId } }));
}
