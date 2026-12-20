import { useMemo } from "react";
import { useStore } from "zustand";
import { subagentNodesStore, type SubagentsState } from "@/nodes/subagent/store";
import { subagentTitle } from "@/nodes/subagent/title";

/** A sub-agent a Claude session runs itself (its Agent tool): no terminal of its own, listed under the agent that runs it. */
export interface SubagentRow {
  id: string;
  name: string;
  state: "working" | "idle";
  /** Its card on the canvas. */
  elementId?: string;
}

export type SubagentRows = Readonly<Record<string, SubagentRow[]>>;

/** Those of each agent's node, in the order they came; a finished one whose card was closed is left out. */
export function subagentsByNode({ agents, dismissed }: Pick<SubagentsState, "agents" | "dismissed">): Record<string, SubagentRow[]> {
  const byNode: Record<string, SubagentRow[]> = {};
  for (const entry of Object.values(agents)) {
    const done = entry.state === "done";
    if (done && dismissed[entry.agentId]) continue;
    (byNode[entry.nodeId] ??= []).push({
      id: entry.agentId,
      name: subagentTitle(entry),
      state: done ? "idle" : "working",
      ...(entry.elementId ? { elementId: entry.elementId } : {}),
    });
  }
  return byNode;
}

/** `subagentsByNode`, the same object while nothing a row shows changes: a sub-agent's output alone redraws no list. */
export function useSubagentsByNode(): SubagentRows {
  const key = useStore(subagentNodesStore, (s) => JSON.stringify(subagentsByNode(s)));
  return useMemo(() => JSON.parse(key) as SubagentRows, [key]);
}
