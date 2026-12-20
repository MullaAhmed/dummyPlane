import { forgetScene } from "@/canvas/sceneCache";
import { forgetWritten } from "@/engine/chatSession";
import { disposeTerminal } from "@/nodes/terminal/registry";
import { nodesStore } from "@/store/nodes";

/** Drops everything the front keeps about deleted workspaces (their rows are gone). */
export function forgetWorkspaces(ids: string[]) {
  for (const id of ids) {
    // Disposed of while their records are there: by its record a chat is told from a terminal, and its agent stopped.
    for (const [nodeId, node] of Object.entries(nodesStore.getState().nodes)) {
      if (node.workspaceId !== id) continue;
      disposeTerminal(nodeId);
      // No Undo brings these cards back: what was written in them goes too.
      forgetWritten(nodeId);
    }
    nodesStore.getState().forgetWorkspace(id);
    forgetScene(id);
  }
}
