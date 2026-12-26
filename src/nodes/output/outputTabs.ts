import { messages } from "@/i18n";
import type { OutputPayload } from "@/nodes/types";
import { nodesStore } from "@/store/nodes";
import { screenTabId, screenWorkspaces } from "@/store/screen";
import { workspacesStore } from "@/store/workspaces";
import { outputMessages } from "./messages";

/**
 * An output shown large, in a workspace tab of its own (the user, 2026-12-17: "when an output node is clicked to full
 * screen it should open up in a tab"), in place of the dialog it was. The tab is the session's (`@/store/workspaces`
 * `openOutput`): the output stays the node of its canvas it was, and the tab shows that node's payload as it changes.
 */

const titleOf = (payload: OutputPayload) => payload.title || messages(outputMessages).untitled;

/** Shows output `nodeId` in its tab: opened beside its canvas's the first time, selected after. */
export function openOutputTab(nodeId: string) {
  const record = nodesStore.getState().nodes[nodeId];
  if (record?.kind === "output") workspacesStore.getState().openOutput(nodeId, record.workspaceId, titleOf(record.payload));
}

/**
 * Keeps the tabs true to their outputs: a tab reads its output's title as an agent changes it, and goes with an output
 * taken off its canvas, but for the one on screen: what the user is reading stays until they leave it. Returns the stop.
 */
export function installOutputTabs(): () => void {
  const close = (tabId: string) => void workspacesStore.getState().remove(tabId);
  const stops = [
    nodesStore.subscribe((now, before) => {
      for (const { output } of screenWorkspaces()) {
        const record = output && now.nodes[output.nodeId];
        if (record?.kind === "output" && record !== before.nodes[output!.nodeId]) workspacesStore.getState().titleOutput(output!.nodeId, titleOf(record.payload));
      }
    }),
    nodesStore.getState().onClose((id) => {
      const workspaces = screenWorkspaces();
      const activeId = screenTabId();
      const tab = workspaces.find((w) => w.output?.nodeId === id);
      if (tab && tab.id !== activeId) close(tab.id);
    }),
    workspacesStore.subscribe((now, before) => {
      if (now.activeId === before.activeId) return;
      const left = now.workspaces.find((w) => w.id === before.activeId);
      if (left?.output && nodesStore.getState().isClosed(left.output.nodeId)) close(left.id);
    }),
  ];
  return () => stops.forEach((stop) => stop());
}
