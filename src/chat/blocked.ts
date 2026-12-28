import type { ChatPhase } from "@/engine/reducer";
import type { TerminalPayload } from "@/nodes/types";
import { nodeNameOf, useNodes } from "@/store/nodes";

/** An agent stopped on something it cannot settle itself, as its last `report` says it. */
export interface BlockedReport {
  /** What it needs, in its own words, whole. */
  summary: string;
  /** The agent it reported to, which may answer in the person's place: a sub-agent's parent, still on its canvas. */
  to?: string;
}

/** At work again it is blocked no more, though its report leaves it a moment later (`chatWork`); a run that failed since is the news. */
const PASSED: ReadonlySet<ChatPhase> = new Set<ChatPhase>(["running", "stopping", "queued", "failed"]);

/** Whether a chat stands blocked on its last report. */
export const standsBlocked = ({ lastReport }: Pick<TerminalPayload, "lastReport">, phase: ChatPhase): boolean => lastReport?.status === "blocked" && !PASSED.has(phase);

/** The report a chat stands blocked on, as its status word reads it (`pillOf`); undefined when it does not. */
export function useBlockedReport(payload: Pick<TerminalPayload, "lastReport" | "spawnedBy">, phase: ChatPhase): BlockedReport | undefined {
  const { lastReport: report, spawnedBy } = payload;
  const to = useNodes((s) => (spawnedBy !== undefined && !s.isClosed(spawnedBy) ? nodeNameOf(s.nodes[spawnedBy]) : ""));
  if (!report || !standsBlocked(payload, phase)) return undefined;
  return { summary: report.summary, ...(to ? { to } : {}) };
}
