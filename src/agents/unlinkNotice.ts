import type { ExcalidrawArrowElement, ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { toast } from "sonner";
import { groupInfoOf } from "@/canvas/groups";
import { canvasMessages } from "@/canvas/messages";
import { nodeKindOf } from "@/canvas/nodeElement";
import { messages } from "@/i18n";
import { nodesStore, terminalOf } from "@/store/nodes";
import { linkableAgent, missionGroups } from "./agentLinks";
import { ungroup } from "./groups";
import { isAgentLink } from "./wires";

/**
 * What the user is told once the wire between two agents is deleted: the wire was the link, but two agents of one group
 * still reach each other (`groupMatesOf`), and the toast says so. "Ungroup" only when the group holds those two alone.
 * A mission's group is never offered or named: its team reaches its own through the mission.
 */

/** Each live wire between two agents, by id: its two ends. */
function agentWires(elements: readonly ExcalidrawElement[]): Map<string, [string, string]> {
  const byId = new Map(elements.map((e) => [e.id, e]));
  const wires = new Map<string, [string, string]>();
  for (const element of elements) {
    if (!isAgentLink(element, byId)) continue;
    const { startBinding, endBinding } = element as ExcalidrawArrowElement;
    wires.set(element.id, [startBinding!.elementId, endBinding!.elementId]);
  }
  return wires;
}

function tell(elements: readonly ExcalidrawElement[], from: string, to: string): void {
  const t = messages(canvasMessages).selection;
  const byId = new Map(elements.filter((e) => !e.isDeleted).map((e) => [e.id, e]));
  const id = `unlinked:${[from, to].sort().join(":")}`;
  const frameId = byId.get(from)!.frameId;
  const frame = frameId && frameId === byId.get(to)!.frameId ? byId.get(frameId) : undefined;
  if (!frame || frame.type !== "frame" || !groupInfoOf(frame) || missionGroups(nodesStore.getState().nodes).has(frame.id)) {
    toast.success(t.wireGone, { id });
    return;
  }
  const alone = [...byId.values()].every((e) => e.frameId !== frame.id || e.id === from || e.id === to || nodeKindOf(e) === null);
  toast.success(t.wireGone, {
    id,
    description: t.stillGrouped(frame.name ?? ""),
    ...(alone ? { action: { label: t.ungroup, onClick: () => ungroup(frame.id) } } : {}),
  });
}

/** Watches one canvas's scene, from how it was loaded: give it each changed scene, deleted elements and all. */
export function createUnlinkWatch(initial: readonly ExcalidrawElement[]): (elements: readonly ExcalidrawElement[]) => void {
  let known = agentWires(initial);
  return (elements) => {
    const now = agentWires(elements);
    const gone = [...known].filter(([wireId]) => !now.has(wireId));
    known = now;
    if (gone.length === 0) return;
    const byId = new Map(elements.map((e) => [e.id, e]));
    for (const [wireId, [from, to]] of gone) {
      // Deleted, its two agents still here: an end dragged elsewhere, or an agent closed, is no unlinking of this kind.
      if (byId.get(wireId)?.isDeleted !== true) continue;
      if ([from, to].some((end) => byId.get(end)?.isDeleted !== false || !linkableAgent(end))) continue;
      // An agent and its own sub-agent: that wire is drawn again at once (`withSpawnWires`), so nothing was unlinked.
      const { nodes } = nodesStore.getState();
      if (terminalOf(nodes[from])?.spawnedBy === to || terminalOf(nodes[to])?.spawnedBy === from) continue;
      // Another wire still joins them: still linked.
      if ([...now.values()].some((ends) => ends.includes(from) && ends.includes(to))) continue;
      tell(elements, from, to);
    }
  };
}
