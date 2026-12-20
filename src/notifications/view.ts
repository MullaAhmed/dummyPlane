import type { AgentActivity } from "@/store/agentActivity";
import { deciderHas, type DeciderWaitsState } from "@/store/deciderWaits";
import { nodeNameOf, sessionOf, type NodeRecord } from "@/store/nodes";
import type { TerminalStatus } from "@/store/terminalStatus";
import type { NotificationEntry } from "./store";

/** What the panel shows: the news by what the person must do, or the changes agents made, each with its Undo. */
export type NotificationFilter = "all" | "changes";

/**
 * The news by what the person must do (the changes are not news: they are their own view).
 * - `needs`: a question not answered yet, a failure or a blocked report not seen yet;
 * - `finished`: what was done and not seen yet (reports, boards);
 * - `earlier`: what was read.
 */
export type NewsSection = "needs" | "finished" | "earlier";

export const NEWS_SECTIONS: readonly NewsSection[] = ["needs", "finished", "earlier"];

/** `waits`: whether this agent waits for the person now, whatever was read of its question meanwhile. */
export function sectionOf(entry: NotificationEntry, waits: (nodeId: string) => boolean): NewsSection {
  // A question stays until it is answered: a click on it reads it, and the agent may still wait. News that stands by
  // itself (a preset proposed) is no question of its agent's.
  if (entry.type === "question" && (!entry.read || (!entry.standalone && entry.plane.nodeId !== null && waits(entry.plane.nodeId)))) return "needs";
  if (entry.read) return "earlier";
  return entry.type === "finished" && (entry.kind === "error" || entry.kind === "warning") ? "needs" : "finished";
}

/** A wait the Decider holds now. Live, never stored: it asks nothing of the person until it is handed back. */
export interface DeciderRow {
  nodeId: string;
  name: string;
  message: string | undefined;
  since: number;
  workspaceId: string;
  projectId: string | null;
}

/** The agents whose wait the Decider has (`deciderHas`), the newest first. `activities`: the agents' own, not the person's. */
export function withTheDecider(
  nodes: Readonly<Record<string, NodeRecord>>,
  statuses: Readonly<Record<string, TerminalStatus | undefined>>,
  activities: Readonly<Record<string, AgentActivity | undefined>>,
  waits: DeciderWaitsState,
  projectOf: Readonly<Record<string, string>>,
): DeciderRow[] {
  const rows: DeciderRow[] = [];
  for (const [nodeId, activity] of Object.entries(activities)) {
    const record = nodes[nodeId];
    if (!record || statuses[nodeId]?.state !== "running" || !activity || !deciderHas(nodeId, activity, waits)) continue;
    rows.push({
      nodeId,
      name: nodeNameOf(record) || sessionOf(record)?.name || nodeId,
      message: activity.message,
      since: activity.since,
      workspaceId: record.workspaceId,
      projectId: projectOf[record.workspaceId] ?? null,
    });
  }
  return rows.sort((a, b) => b.since - a.since || a.nodeId.localeCompare(b.nodeId));
}
