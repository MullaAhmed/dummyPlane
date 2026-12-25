import { toStoredKind, type NodeKind, type StoredNodeKind } from "@/canvas/nodeElement";
import { onFlushAll } from "@/lib/flush";
import { createQueue } from "@/lib/queue";
import { call } from "./invoke";

export interface Project {
  id: string;
  name: string;
  path: string;
  position: number;
  lastOpenedAt: number;
  workspaceCount: number;
  /** Its folder no longer exists. */
  missing: boolean;
  /** Terminals of its workspaces whose process runs. */
  liveAgents: number;
  /** Their node ids: the home card reads what each is doing from the app's activity (absent in an older backend). */
  liveAgentIds?: string[];
}

/** A workspace is a canvas, the project's code workspace (an IDE), its notes, or its settings. */
export type WorkspaceKind = "canvas" | "code" | "notes" | "settings";

export interface Workspace {
  id: string;
  projectId: string;
  name: string;
  position: number;
  /** Pantheon of the agents outside any group. */
  pantheon: string | null;
  kind: WorkspaceKind;
  /** The folder its terminals start in; null is the project's own, so a moved project is followed. */
  folder: string | null;
}

/** An Excalidraw image, stored as its data URL. */
export interface StoredFile {
  id: string;
  mimeType: string;
  dataUrl: string;
  created: number;
}

export interface StoredNode {
  id: string;
  /** As saved in `nodes.kind`: a fleet is "orchestrator" there (`fromStoredKind` reads it, `saveNode` writes it). */
  kind: StoredNodeKind;
  payloadJson: string;
}

export interface WorkspaceData {
  elementsJson: string | null;
  appStateJson: string | null;
  files: StoredFile[];
  nodes: StoredNode[];
}

// Writes go through one queue: a scene save that purges nodes must never overtake
// the save of a node created just before it.
const write = createQueue();

// Closing the window waits for writes already queued (a save fired just before the
// close may sit behind a large image save), not only for the ones still pending.
onFlushAll(() => write(() => Promise.resolve()));

export const loadWorkspace = (id: string) => call<WorkspaceData>("load_workspace", { id });
/** The rows of the agents (terminals and Fleets) of a project, without reading its scenes. */
export const agentNodes = (projectId: string) => call<(StoredNode & { workspaceId: string })[]>("agent_nodes", { projectId });
export const getSetting = <T>(key: string) => call<T | null>("get_setting", { key });
/** The project of each node still saved, on screen or not, by node id; a node gone is left out. */
export const projectsOfNodes = (nodeIds: string[]) => call<Record<string, string>>("projects_of_nodes", { nodeIds });

export const listProjects = () => call<Project[]>("list_projects");
export const createProject = (path: string) => write(() => call<Project>("create_project", { path }));
export const renameProject = (id: string, name: string) => write(() => call<void>("rename_project", { id, name }));
export const relocateProject = (id: string, path: string) =>
  write(() => call<void>("relocate_project", { id, path }));
export const openProject = (id: string) => write(() => call<void>("open_project", { id }));
/** Resolves with the ids of the deleted workspaces. */
export const deleteProject = (id: string) => write(() => call<string[]>("delete_project", { id }));

export const listWorkspaces = (projectId: string) => call<Workspace[]>("list_workspaces", { projectId });
export const createWorkspace = (projectId: string, name: string, kind: WorkspaceKind = "canvas") =>
  write(() => call<Workspace>("create_workspace", { projectId, name, kind }));
export const setWorkspacePantheon = (id: string, pantheon: string) =>
  write(() => call<void>("set_workspace_pantheon", { id, pantheon }));
/** `folder` null goes back to the project's folder. */
export const setWorkspaceFolder = (id: string, folder: string | null) =>
  write(() => call<void>("set_workspace_folder", { id, folder }));
export const renameWorkspace = (id: string, name: string) =>
  write(() => call<void>("rename_workspace", { id, name }));
/** A closed canvas and the rows of its agents, Fleets, boards and quick notes: what its line in a list says. */
export interface ClosedCanvasRow {
  id: string;
  name: string;
  closedAt: number;
  nodes: StoredNode[];
}
/** Closes a canvas and stops its terminals: every row of it stays. Refused on the last open canvas. */
export const closeWorkspace = (id: string) => write(() => call<void>("close_workspace", { id }));
export const reopenWorkspace = (id: string) => write(() => call<Workspace>("reopen_workspace", { id }));
/** The last closed first. */
export const listClosedWorkspaces = (projectId: string) => call<ClosedCanvasRow[]>("list_closed_workspaces", { projectId });
export const deleteWorkspace = (id: string) => write(() => call<void>("delete_workspace", { id }));
export const saveScene = (workspaceId: string, elementsJson: string, appStateJson: string, nodeIds: string[]) =>
  write(() => call<void>("save_scene", { workspaceId, elementsJson, appStateJson, nodeIds }));
export const saveFiles = (workspaceId: string, files: StoredFile[]) =>
  write(() => call<void>("save_files", { workspaceId, files }));
/** Writes the node under its stored kind (`toStoredKind`): the database keeps the name a fleet always had. */
export const saveNode = (id: string, workspaceId: string, kind: NodeKind, payloadJson: string) =>
  write(() => call<void>("save_node", { id, workspaceId, kind: toStoredKind(kind), payloadJson }));
type KeptHandler = (key: string, aside: string, some: boolean) => void;
const keptHandlers = new Set<KeptHandler>();

/**
 * Told when the text of a saved value was kept under `aside` (Rust's `settings::set`, `settings::keep`): a write
 * replaced a value that did not parse, or `keepSettingAside` was asked to keep one read only in part (`some`: only
 * some of its list was left out). Once for each text, never for a value that read. Returns the way to stop listening.
 */
export function onSettingKept(handler: KeptHandler): () => void {
  keptHandlers.add(handler);
  return () => void keptHandlers.delete(handler);
}

const told = (key: string, aside: string | null, some: boolean) => {
  if (aside) for (const handler of keptHandlers) handler(key, aside, some);
};

export const setSetting = (key: string, value: unknown): Promise<void> =>
  write(() => call<string | null>("set_setting", { key, value })).then((aside) => told(key, aside, false));

/**
 * Has the text stored under `key` kept aside, whatever it parses as, before a write replaces it: for a list a
 * store read only in part, a newer version or a damaged entry (`some`: only the entries were left out, not all of
 * it). Queued with the writes, so that none can overtake it.
 */
export const keepSettingAside = (key: string, some: boolean): Promise<void> =>
  write(() => call<string | null>("keep_setting", { key })).then((aside) => told(key, aside, some));
