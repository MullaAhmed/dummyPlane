/**
 * The chats' cards in every project, whichever the window shows. A project left this run keeps its nodes in memory; of one
 * not opened yet only its agents' rows are read (`@/agents/canvasAgents`), which say what canvas a chat stands on, and that
 * canvas alone is read when the chat is acted on: every canvas of every project would hold all their pictures in memory.
 */
import { canvasAgentsStore, readCanvasAgents } from "@/agents/canvasAgents";
import { cachedElements, loadScene } from "@/canvas/sceneCache";
import { canvasStore } from "@/canvas/canvasStore";
import { nodeKindOf } from "@/canvas/nodeElement";
import type { Point } from "@/agents/terminals";
import { viewportCenter } from "@/agents/placement";
import { currentWorkArea } from "@/shell/lane";
import { nodesStore, sessionOf, type NodeRecord } from "@/store/nodes";
import { canvasesOfProject, everyWorkspace, holdProject, lastCanvasOf } from "@/store/places";
import { projectsStore } from "@/store/projects";
import { isOnScreen } from "@/store/screen";
import { ownFolder } from "@/store/workspaceFolder";
import { folderKey, stepsOut } from "./clientRoots";
import { threadOfPayload } from "./nodes";

const reading = new Map<string, Promise<void>>();

/** Reads the canvases' names and the agents' rows of project `projectId`, once a run; tried again after a failure. */
function readProject(projectId: string): Promise<void> {
  const under = reading.get(projectId);
  if (under) return under;
  const read = Promise.all([holdProject(projectId), readCanvasAgents(projectId)]).then(
    () => undefined,
    (error: unknown) => {
      reading.delete(projectId);
      throw error;
    },
  );
  reading.set(projectId, read);
  return read;
}

/** Reads every project (`readProject`). Throws when one cannot be read: where its chats stand is then a guess. */
export const readEveryProject = (): Promise<void> => Promise.all(projectsStore.getState().projects.map(({ id }) => readProject(id))).then(() => undefined);

/** For the tests: the next read is a first one. */
export const forgetReadProjects = () => reading.clear();

/** The canvases not read this run that hold an agent `is` answers to. */
function unreadHolding(is: (record: NodeRecord) => boolean): string[] {
  const rows = Object.values(canvasAgentsStore.getState().byProject).flatMap((agents) => Object.values(agents));
  return [...new Set(rows.filter((record) => cachedElements(record.workspaceId) === undefined && is(record)).map((record) => record.workspaceId))];
}

/** Reads the canvases of other projects that hold the chats `threadIds`, so that their cards are found and acted on. Throws when one cannot be read. */
export async function readCardsOf(threadIds: readonly string[]): Promise<void> {
  await readEveryProject();
  await Promise.all(unreadHolding((record) => threadIds.includes(threadOfPayload(sessionOf(record)) ?? "")).map((id) => loadScene(id)));
}

/** Reads the canvas of the terminal that holds Claude session `sessionId`, of any project. Throws when it cannot be read. */
export async function readTerminalOf(sessionId: string): Promise<void> {
  await readEveryProject();
  await Promise.all(unreadHolding((record) => sessionOf(record)?.sessionId === sessionId).map((id) => loadScene(id)));
}

/** The project folder `cwd` is of: the longest of the projects' folders, their canvases' own, their worktrees' and their agents' that holds it. */
export function projectOfPlace(cwd: string): string | null {
  const at = folderKey(cwd);
  if (stepsOut(at)) return null;
  const projects = projectsStore.getState().projects;
  const canvases = everyWorkspace();
  const projectOf = new Map(canvases.map((canvas) => [canvas.id, canvas.projectId]));
  const { nodes, isClosed } = nodesStore.getState();
  const candidates: [folder: string | null | undefined, projectId: string | undefined][] = [
    ...projects.flatMap(({ id, path }): [string, string][] => [[path, id], [`${path}.worktrees`, id]]),
    ...canvases.map((canvas): [string | null, string] => [ownFolder(canvas), canvas.projectId]),
    ...Object.entries(nodes).map(([id, record]): [string | undefined, string | undefined] => [isClosed(id) ? undefined : sessionOf(record)?.cwd, projectOf.get(record.workspaceId)]),
  ];
  let best: { length: number; projectId: string } | null = null;
  for (const [folder, projectId] of candidates) {
    const key = folder ? folderKey(folder) : "";
    if (!projectId || key.length <= 3 || (at !== key && !at.startsWith(`${key}/`)) || key.length <= (best?.length ?? 0)) continue;
    best = { length: key.length, projectId };
  }
  return best?.projectId ?? null;
}

/** Where a new card goes on canvas `workspaceId`: the middle of the view on screen, else beside what the canvas holds. */
export function centerOf(workspaceId: string): Point {
  if (isOnScreen(workspaceId)) return viewportCenter(canvasStore.getState().view, currentWorkArea());
  const nodes = (cachedElements(workspaceId) ?? []).filter((e) => !e.isDeleted && nodeKindOf(e) !== null);
  if (nodes.length === 0) return { x: 0, y: 0 };
  const last = nodes[nodes.length - 1];
  return { x: last.x + last.width / 2, y: last.y + last.height / 2 };
}

/**
 * The canvas a chat of folder `cwd` belongs on, read and ready to take its card: of the project that folder is of, the one
 * on screen when it is that project's, else its last one. Null for a folder of no project: no project's rules could judge it.
 */
export async function canvasFor(cwd: string): Promise<{ workspaceId: string; center: Point } | null> {
  await readEveryProject();
  const projectId = projectOfPlace(cwd);
  const canvases = canvasesOfProject(projectId);
  const workspaceId = (canvases.find((canvas) => isOnScreen(canvas.id)) ?? canvases.find((canvas) => canvas.id === lastCanvasOf(projectId)) ?? canvases[0])?.id;
  if (!workspaceId) return null;
  await loadScene(workspaceId);
  return { workspaceId, center: centerOf(workspaceId) };
}
