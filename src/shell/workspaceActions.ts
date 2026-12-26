import { toast } from "sonner";
import { forgetWorkspaces } from "@/app/forget";
import { cachedElements, forgetScene, imagesSaved, loadScene } from "@/canvas/sceneCache";
import { nodeTarget } from "@/commands/goToRun";
import { requestArrival } from "@/commands/pendingArrival";
import { confirmAction } from "@/components/confirm";
import { flushAll } from "@/lib/flush";
import { messages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import type { ClosedCanvas } from "@/store/closedCanvases";
import { notSaved } from "@/store/keepSaving";
import { everyClosedCanvas, projectOfClosed } from "@/store/places";
import { screenProjectId } from "@/store/screen";
import { nodesStore } from "@/store/nodes";
import { canRemove, isCanvas, workspacesStore, type Workspace } from "@/store/workspaces";
import { shellMessages } from "./messages";

const store = () => workspacesStore.getState();

/** What closing reads and holds (the engine, the missions, the loops): loaded at the first close, not with the tabs. */
const parts = () => Promise.all([import("@/agents/stopsWith"), import("@/mission/restore"), import("@/mission/events"), import("@/loops/live")]);

/**
 * The tab's ×: a canvas closes and can be opened again (`closeCanvas`). The code, notes and settings tabs just close:
 * their files are on disk, and what was being edited stays in memory until the window closes, which asks about it
 * (studio/QuitPrompt.tsx); the settings are saved as they change. An output's tab leaves the output on its canvas.
 */
export async function closeTab(workspace: Workspace): Promise<void> {
  if (isCanvas(workspace)) {
    await closeCanvas(workspace);
    return;
  }
  await store().remove(workspace.id);
  forgetWorkspaces([workspace.id]);
}

const closing = new Set<string>();

/**
 * Closes a canvas: its agents stop and leave the memory, and everything on it stays in the database until it is opened
 * again (`reopenCanvas`) or deleted. It asks only when something would stop. False when it stays open.
 */
export async function closeCanvas(workspace: Workspace): Promise<boolean> {
  const { id, name } = workspace;
  // A second press while the first one still looks at what would stop.
  if (closing.has(id) || !canRemove(store().workspaces, workspace)) return false;
  closing.add(id);
  try {
    const t = messages(shellMessages).closeCanvas;
    const [{ stopsWith, nothingStops, nodesOn, loopsInto }, { pauseMission, unpauseMission }, { forgetEvents }, { loopsStore }] = await parts();
    // A canvas not read since the app started has agents all the same, alive after a reload of the page.
    await loadScene(id);
    const stopping = await stopsWith(id);
    if (!nothingStops(stopping) && !(await confirmAction({ title: t.title(name), description: t.description(stopping), confirm: t.ok, cancel: t.cancel }))) return false;
    // What is not in the database is lost with the memory: with anything of it unsaved, the canvas stays.
    await flushAll();
    const nodeIds = nodesOn(id);
    if (notSaved(`scene:${id}`) || nodeIds.some((nodeId) => notSaved(`node:${nodeId}`)) || !(await imagesSaved(id))) {
      toastError(t.notSaved, { next: t.notSavedNext });
      return false;
    }
    const at = store().workspaces.findIndex((w) => w.id === id);
    // Held before the first agent stops: each one that leaves frees a seat, and the mission's queue would start another.
    const fleets = nodeIds.filter((nodeId) => nodesStore.getState().nodes[nodeId]?.kind === "fleet");
    fleets.forEach(pauseMission);
    try {
      if (!(await store().close(id))) {
        fleets.forEach(unpauseMission);
        return false;
      }
    } catch (error) {
      fleets.forEach(unpauseMission);
      throw error;
    }
    for (const loop of loopsInto(nodeIds)) loopsStore.getState().stop(loop.id);
    forgetWorkspaces([id], { kept: true });
    forgetEvents(nodeIds);
    // The Undo keeps an id and a place, never the scene: one kept would hold the whole canvas in memory.
    toast.success(t.closed(name), { id: closedToast(id), action: { label: t.undo, onClick: () => void reopenCanvas(id, { at }).catch(reopenFailed) } });
    return true;
  } finally {
    closing.delete(id);
  }
}

/** The message that a canvas is closed: gone once it is open again, however that was, since its Undo has nothing left to do. */
const closedToast = (id: string) => `canvas-closed:${id}`;

export const reopenFailed = (error: unknown) => void toastError(messages(shellMessages).tabs.reopenFailed, { error });

const reopening = new Map<string, Promise<boolean>>();

/**
 * Opens a closed canvas again, as after a restart of dummyPlane: everything is where it was, and no agent starts. `at`:
 * its place among the tabs, else the last; `nodeId`: the card to go to. False when it is no closed canvas any more.
 */
export function reopenCanvas(id: string, where: { at?: number; nodeId?: string } = {}): Promise<boolean> {
  const under = reopening.get(id);
  if (under) return under;
  const opened = reopen(id, where).finally(() => reopening.delete(id));
  reopening.set(id, opened);
  return opened;
}

async function reopen(id: string, { at, nodeId }: { at?: number; nodeId?: string }): Promise<boolean> {
  const canvas = everyClosedCanvas().find((c) => c.id === id);
  if (!canvas) return false;
  // Of a project not on screen: it opens there, and the view stays where it is.
  const here = projectOfClosed(id) === screenProjectId();
  const [, { pauseMission }, { forgetEvents }] = await parts();
  // Before its nodes are read: the first sign of life of a Fleet or a Manager would take its mission up again.
  for (const agent of canvas.agents) if (agent.mission) pauseMission(agent.id);
  forgetEvents(canvas.agents.map((agent) => agent.id));
  // Whatever wrote to it since it closed is older than its rows.
  if (cachedElements(id)) forgetScene(id);
  nodesStore.getState().forgetWorkspace(id);
  if (nodeId && here) requestArrival(nodeTarget(id, nodeId, "", true));
  const opened = (await store().reopen(id, at)) !== null;
  if (opened) toast.dismiss(closedToast(id));
  return opened;
}

/** The last closed canvas (Ctrl+Shift+T). */
export async function reopenLast(): Promise<void> {
  const last = store().closed[0];
  if (last) await reopenCanvas(last.id);
}

/** What a canvas holds, for the question before it is deleted: read from its nodes. */
function holds(workspaceId: string) {
  const { nodes, isClosed } = nodesStore.getState();
  const records = Object.entries(nodes).flatMap(([id, node]) => (node.workspaceId === workspaceId && !isClosed(id) ? [node] : []));
  return {
    boards: records.flatMap((node) => (node.kind === "kanban" ? [{ title: node.payload.title ?? "", cards: Object.keys(node.payload.cards).length }] : [])),
    notes: records.filter((node) => node.kind === "note").length,
    chats: records.filter((node) => node.kind === "fleet" || (node.kind === "terminal" && node.payload.agent !== "shell")).length,
  };
}

const askDelete = (name: string, lost: ReturnType<typeof holds>, stopped: readonly string[], closed: boolean) => {
  const t = messages(shellMessages).removeWorkspace;
  return confirmAction({ title: t.title(name), description: t.description(lost, stopped, closed), confirm: t.ok, cancel: t.cancel, destructive: true });
};

/** Deletes a canvas for good after a question that says what is lost, stopping its agents: the tab's menu and the palette. */
export async function deleteCanvas(workspace: Workspace): Promise<void> {
  const { id, name } = workspace;
  const [{ stopsWith }] = await parts();
  await loadScene(id);
  const { working, waiting, consoles } = await stopsWith(id);
  if (!(await askDelete(name, holds(id), [...working, ...waiting, ...consoles], false))) return;
  // Pending saves are written first: once the row is gone they would fail.
  await flushAll();
  await store().remove(id);
  forgetWorkspaces([id]);
}

/** Deletes a closed canvas for good, after the same question. False when it stays. */
export async function deleteClosed(canvas: ClosedCanvas): Promise<boolean> {
  const lost = { boards: canvas.boards, notes: canvas.notes, chats: canvas.agents.length };
  if (!(await askDelete(canvas.name, lost, [], true))) return false;
  await store().removeClosed(canvas.id);
  toast.dismiss(closedToast(canvas.id));
  const { forgetWritten } = await import("@/engine/chatSession");
  // No card comes back to these words any more.
  for (const agent of canvas.agents) forgetWritten(agent.id);
  return true;
}
