import { forgetCanvasAgents } from "@/agents/canvasAgents";
import { forgetScene } from "@/canvas/sceneCache";
import { forgetWritten } from "@/engine/chatSession";
import { engineLink } from "@/engine/link";
import { closeTabsOf } from "@/engine/browser/leftTabs";
import { disposeTerminal } from "@/nodes/terminal/registry";
import { nodesStore, terminalOf } from "@/store/nodes";

/**
 * Drops everything the front keeps about workspaces that were deleted (their rows are gone), or closed: `kept`. A closed
 * canvas's rows stay, and so do the words not sent in its chats, which come back with it.
 */
export function forgetWorkspaces(ids: string[], { kept = false }: { kept?: boolean } = {}) {
  for (const id of ids) {
    // Before its nodes: without them the roster would take these rows for a canvas not read yet, and its chats for live ones.
    forgetCanvasAgents(id);
    // First for a kept one: no watcher of the nodes that go can write to its scene, which is saved as it stood.
    if (kept) forgetScene(id);
    // Disposed of while their records are there: by its record a chat is told from a terminal, and its agent stopped.
    for (const [nodeId, node] of Object.entries(nodesStore.getState().nodes)) {
      if (node.workspaceId !== id) continue;
      if (kept) closeBrowser(terminalOf(node)?.engine?.threadId);
      disposeTerminal(nodeId);
      // No Undo brings a deleted card back: what was written in it goes too.
      if (!kept) forgetWritten(nodeId);
    }
    nodesStore.getState().forgetWorkspace(id);
    forgetScene(id);
  }
}

/** A stopped chat's browser tabs would go on drawing their pages, with nothing left to show them. */
function closeBrowser(threadId: string | undefined) {
  const { connection } = engineLink;
  if (!threadId || !connection) return;
  void closeTabsOf(connection, threadId).catch((error: unknown) => console.warn("a closed canvas's browser tabs were not closed", error));
}
