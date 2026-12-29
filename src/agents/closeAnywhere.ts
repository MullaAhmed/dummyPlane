import { loadScene } from "@/canvas/sceneCache";
import { chatStore } from "@/engine/chatStore";
import { openChat, ready } from "@/engine/chatSession";
import { releaseTeamPermission, setFleetClosed } from "@/mission/store";
import { nodesStore, sessionOf } from "@/store/nodes";
import { removeNodes, type NodeRemoval } from "./nodeRemoval";
import { sceneAccess } from "./sceneAccess";
import { reflowSpawnTreesOf } from "./spawnTree";
import { removeFromStoredScene, requestClose } from "./terminals";

/*
 * Acting on an agent whose canvas is not on screen, another project's included, without going there. The canvas on screen
 * does a closing's work itself (it frees what left, its notes go along, its trees close up); off screen that is done here.
 */

/**
 * Takes `ids` off the canvas `workspaceId`, on screen or not, and ends what ran in them. `restore` brings them back,
 * stopped. Null when the canvas was never read, or none of them stands on it. `how`: as for `removeNodes`.
 */
export function takeOff(workspaceId: string, ids: readonly string[], how?: { undoable?: boolean }): NodeRemoval | null {
  const removal = removeNodes(workspaceId, ids, how);
  if (!removal || sceneAccess(workspaceId)?.shown !== false) return removal;
  const fleets = removal.ids.filter((id) => nodesStore.getState().nodes[id]?.kind === "fleet");
  // As the canvas does as a Fleet leaves it: its mission starts nobody more, and its team's permission ends.
  for (const id of fleets) {
    setFleetClosed(id, true);
    releaseTeamPermission(id);
  }
  removeFromStoredScene(workspaceId, new Set(removal.ids));
  return {
    ids: removal.ids,
    restore: () => {
      const restored = removal.restore();
      if (restored !== "back" || sceneAccess(workspaceId)?.shown !== false) return restored;
      for (const id of fleets) setFleetClosed(id, false);
      reflowSpawnTreesOf(workspaceId, removal.ids);
      return restored;
    },
  };
}

/** How long a chat whose canvas was not read this run has to be heard from the engine. */
const HEARD_MS = 10_000;

/**
 * Reads the canvas `workspaceId` and, for a chat, its thread, so that agent `nodeId` can be acted on: one of a project not
 * opened this run runs in the engine while nothing here follows it yet. False when it is not on that canvas any more.
 */
export async function reachAgentOn(workspaceId: string, nodeId: string): Promise<boolean> {
  await loadScene(workspaceId);
  const record = nodesStore.getState().nodes[nodeId];
  if (!record || nodesStore.getState().isClosed(nodeId)) return false;
  const payload = sessionOf(record);
  if (!payload?.engine || ready(nodeId)) return true;
  openChat(nodeId, payload);
  const connecting = () => chatStore.getState().links[nodeId]?.state === "connecting";
  for (let waited = 0; !ready(nodeId) && connecting() && waited < HEARD_MS; waited += 200) await new Promise((resolve) => setTimeout(resolve, 200));
  return true;
}

/** "Close" of an agent of any canvas: asked first as on its own (`requestClose`), its canvas read first. */
export async function requestCloseOn(workspaceId: string, nodeId: string): Promise<void> {
  await loadScene(workspaceId);
  if (sceneAccess(workspaceId)?.shown !== false) return requestClose(nodeId);
  requestClose(nodeId, () => void takeOff(workspaceId, [nodeId]));
}
