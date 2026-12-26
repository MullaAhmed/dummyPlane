import { reachAgentOn } from "@/agents/closeAnywhere";
import { knownNodes } from "@/agents/canvasAgents";
import { readEveryProject } from "@/engine/cardsAnywhere";
import { ready } from "@/engine/chatSession";
import type { TerminalPayload } from "@/nodes/types";
import { nodeNameOf, nodesStore, sessionOf, type NodeRecord } from "@/store/nodes";
import { projectIdOf } from "@/store/places";
import { actMessages } from "./messages";
import { Refused, type Asking } from "./run";

export interface AgentThere {
  record: NodeRecord;
  name: string;
  payload: TerminalPayload;
  /** Its thread, when it is a chat: it can be talked to. */
  engine: TerminalPayload["engine"];
}

/**
 * The agent an act is for, on whichever canvas it stands, read and followed as if it were on screen. Refused when it is
 * no agent, was closed, or is a chat the engine cannot be asked about (`away`: that one too, as it needs no answer of its).
 */
export async function agentAt(nodeId: string, asking: Asking, { away = false } = {}): Promise<AgentThere> {
  await readEveryProject();
  const workspaceId = knownNodes()[nodeId]?.workspaceId;
  if (!workspaceId || !projectIdOf(workspaceId) || !(await reachAgentOn(workspaceId, nodeId))) throw new Refused(actMessages.gone);
  const record = nodesStore.getState().nodes[nodeId];
  const payload = sessionOf(record);
  if (!payload) throw new Refused(actMessages.gone);
  if (payload.engine && !away && !ready(nodeId)) throw new Refused(actMessages.away);
  asking.about(projectIdOf(workspaceId));
  return { record, name: nodeNameOf(record), payload, engine: payload.engine };
}
