import { toastError } from "@/lib/errorToast";
import { goToNode, nodeTarget } from "@/commands/goToRun";
import { cancelArrival, requestArrival } from "@/commands/pendingArrival";
import { messages } from "@/i18n";
import { nodeNameOf, nodesStore } from "@/store/nodes";
import { screenProjectId, screenView, screenWorkspaces } from "@/store/screen";
import { projectsStore } from "@/store/projects";
import { workspacesStore } from "@/store/workspaces";
import { notificationsMessages } from "./messages";
import { notificationsStore, type NotificationEntry, type Plane } from "./store";

/**
 * A click on a notification: it is read, and the view goes to its plane (`goToPlane`). A popup about a workspace or
 * project that is gone only becomes read: there is nowhere to go.
 */
export async function openNotification(entry: NotificationEntry) {
  notificationsStore.getState().markRead(entry.id);
  await goToPlane(entry.plane, entry.title);
}

/**
 * The view goes to a plane, whatever is on screen: its project opens if another one (or the home screen) is shown,
 * its workspace is selected, and the node it is about is centred when it is still there, without a word when it is
 * not. `label` names a node not in memory. A notification's click, and a row of the agents waiting in other projects.
 */
export async function goToPlane(plane: Pick<Plane, "projectId" | "workspaceId" | "nodeId">, label: string) {
  const { projectId, workspaceId, nodeId } = plane;
  if (!workspaceId) return;
  const t = messages(notificationsMessages);

  const shown = screenView() === "project";
  const open = screenProjectId();
  // The node it is about. Its workspace's scene is read on the first visit, so a node of a tab not opened yet (or
  // after a restart) is not known here: it is reached once its canvas is on screen, quietly if it is closed since.
  const record = nodeId ? nodesStore.getState().nodes[nodeId] : undefined;
  const target = nodeId ? { nodeId, label: nodeNameOf(record) || label } : null;

  const elsewhere = projectId !== null && (!shown || open !== projectId);
  if (elsewhere) {
    const project = projectsStore.getState().projects.find((p) => p.id === projectId);
    if (!project) return;
    // The canvas of the project opens a moment later: the node is reached once its scene is on screen.
    const arrival = target ? nodeTarget(workspaceId, target.nodeId, target.label, true) : null;
    if (arrival) requestArrival(arrival);
    try {
      await projectsStore.getState().open(projectId);
    } catch (error) {
      // The project did not open: its canvas will not come on screen for this click, and a later visit must not be taken for it.
      if (arrival) cancelArrival(arrival);
      toastError(t.openFailed(project.name), { error });
      return;
    }
  } else if (!shown) {
    return;
  }

  if (!screenWorkspaces().some((w) => w.id === workspaceId)) {
    // Its canvas was closed since: the click opens it again, on the node.
    const { reopenCanvas, reopenFailed } = await import("@/shell/workspaceActions");
    await reopenCanvas(workspaceId, nodeId ? { nodeId } : {}).catch(reopenFailed);
    return;
  }
  if (target) goToNode(workspaceId, target.nodeId, target.label, true);
  else workspacesStore.getState().select(workspaceId);
}
