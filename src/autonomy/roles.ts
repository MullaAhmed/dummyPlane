import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { isAgentCli } from "@/agents/capabilities";
import { nodeKindOf } from "@/canvas/nodeElement";
import { terminalOf, type NodeRecord } from "@/store/nodes";

/**
 * Who is who in autonomous mode, read from a node's record alone: light enough for the canvas's wire upkeep
 * (`@/agents/wireUpkeep`) as well as the Decider's own module (`./decider`).
 */

/** A Decider: recognised by its payload's mark, never by its name. */
export const isDeciderRecord = (record: NodeRecord | undefined): boolean => terminalOf(record)?.decider === true;

/**
 * An autonomous agent: switched on in its Edit tab, an agent's CLI (no plain shell nor command), neither a Decider nor
 * a mission's Manager, which its Fleet answers for.
 */
export function isAutonomousRecord(record: NodeRecord | undefined): boolean {
  const payload = terminalOf(record);
  return payload?.autonomous === true && !payload.decider && !payload.role && isAgentCli(payload.agent);
}

/** A scene's Decider and the autonomous agents it answers for: what its Decider's wires show. */
export interface DeciderWiring {
  deciderId: string | null;
  agentIds: string[];
}

/**
 * The Decider of a workspace's scene and its autonomous agents, as `nodes` mark the live terminals of `elements`: a
 * closed node's element is deleted, so a closed Decider answers for nobody and a closed agent is answered for by none.
 */
export function deciderWiring(elements: readonly ExcalidrawElement[], nodes: Readonly<Record<string, NodeRecord>>): DeciderWiring {
  let deciderId: string | null = null;
  const agentIds: string[] = [];
  for (const e of elements) {
    if (e.isDeleted || nodeKindOf(e) !== "terminal") continue;
    const record = nodes[e.id];
    if (isDeciderRecord(record)) deciderId ??= e.id;
    else if (isAutonomousRecord(record)) agentIds.push(e.id);
  }
  return { deciderId, agentIds: deciderId ? agentIds : [] };
}
