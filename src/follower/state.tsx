import type { ReactNode } from "react";
import { Network } from "lucide-react";
import { missionWorks } from "@/agents/agentState";
import { AGENTS, INDIGO } from "@/agents/catalog";
import { AgentMark } from "@/agents/marks/AgentMark";
import { workLine } from "@/agents/workLine";
import { cn } from "@/lib/utils";
import { isAsleep, type FleetPayload, type TerminalPayload } from "@/nodes/types";
import { pillActivity, pillOf, wordInk, type Pill } from "@/nodes/terminal/pill";
import { DOT_OF_TONE, StatusDot } from "@/nodes/terminal/StatusDot";
import { useActivity, type AgentActivity } from "@/store/agentActivity";
import { useNodes, type NodeRecord } from "@/store/nodes";
import { useTerminalStatus, type TerminalStatus } from "@/store/terminalStatus";
import { go } from "./route";

/** An agent or a Fleet as its card and its rows read it. */
export interface Stand {
  name: string;
  work: string;
  pill: Pill;
  payload: TerminalPayload | undefined;
  fleet: FleetPayload | undefined;
  status: TerminalStatus;
  activity: AgentActivity | undefined;
  threadId: string | undefined;
}

export function standOf(record: NodeRecord | undefined, status: TerminalStatus, activity: AgentActivity | undefined): Stand | null {
  if (record?.kind !== "terminal" && record?.kind !== "fleet") return null;
  const fleet = record.kind === "fleet" ? record.payload : undefined;
  const payload = record.kind === "fleet" ? record.payload.session : record.payload;
  const agent = AGENTS[payload?.agent ?? "claude"];
  const own = pillOf(status, pillActivity(status, activity, payload?.agent === "shell"), agent.tint === INDIGO, payload?.lastReport?.status, isAsleep(payload));
  const resting = status.state === "running" && (own.tone === "ready" || own.tone === "live");
  const pill = resting && missionWorks(record) ? pillOf({ state: "running" }, "working") : own;
  const work = fleet ? (fleet.mission?.name || fleet.mission?.task?.split(/\r?\n/)[0] || "") : payload ? workLine(payload) : "";
  return { name: fleet?.name || payload?.name || agent.label, work, pill, payload, fleet, status, activity, threadId: payload?.engine?.threadId };
}

export function useStand(nodeId: string): Stand | null {
  const record = useNodes((s) => s.nodes[nodeId]);
  return standOf(record, useTerminalStatus(nodeId), useActivity(nodeId));
}

export const openChat = (threadId: string) => go({ page: "chats", threadId });

export const StandMark = ({ stand, className }: { stand: Stand; className?: string }) =>
  stand.fleet ? <Network aria-hidden className={cn("size-4 shrink-0 text-dp-accent", className)} /> : <AgentMark agent={stand.payload?.agent ?? "claude"} className={cn("size-4 shrink-0", className)} />;

/** An agent in a list: where it stands, its name, what it works on. A press goes to it. */
export function StateRow({ nodeId, onOpen, end }: { nodeId: string; onOpen?: () => void; end?: ReactNode }) {
  const stand = useStand(nodeId);
  if (!stand) return null;
  const open = onOpen ?? (stand.threadId ? () => openChat(stand.threadId!) : undefined);
  const inside = (
    <>
      <StatusDot state={DOT_OF_TONE[stand.pill.tone]} />
      <StandMark stand={stand} className="size-3.5" />
      <span className={cn("truncate text-dp-text", stand.work ? "max-w-[60%] shrink-0" : "min-w-0")}>{stand.name}</span>
      {stand.work && <span className="min-w-0 truncate text-dp-text-2">{stand.work}</span>}
      <span className={cn("ml-auto shrink-0 pl-2 text-xs text-dp-text-2", wordInk(stand.pill.tone))}>{stand.pill.label}</span>
      {end}
    </>
  );
  const look = "flex h-8 w-full min-w-0 items-center gap-2 rounded-md px-2 text-left text-(length:--text-ui)";
  return open ? (
    <button type="button" onClick={open} className={cn(look, "outline-none hover:bg-dp-hover focus-visible:ring-2 focus-visible:ring-dp-accent/70")}>
      {inside}
    </button>
  ) : (
    <div className={look}>{inside}</div>
  );
}
