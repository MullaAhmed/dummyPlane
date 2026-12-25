import type { ClosedCanvasRow } from "@/ipc/db";
import { readStoredNode, sessionOf } from "./nodes";

/** An agent (or a Fleet) of a closed canvas, from its row. */
export interface ClosedAgent {
  id: string;
  name: string;
  /** Its engine thread, a chat's or one kept aside in terminal view: a chat has one card, closed or not. */
  threadId?: string;
  /** The Claude session its terminal holds. */
  sessionId?: string;
  fleet?: true;
  /** A mission of this Fleet was under way when the canvas closed. */
  mission?: true;
}

/** A closed canvas as the lists show it. Everything on it is in the database, its scene left unread. */
export interface ClosedCanvas {
  id: string;
  name: string;
  closedAt: number;
  agents: ClosedAgent[];
  consoles: number;
  boards: { title: string; cards: number }[];
  notes: number;
  /** Every node listed above, by id, and its name when it has one. */
  nodes: Readonly<Record<string, string>>;
}

export function readClosedCanvas({ id, name, closedAt, nodes }: ClosedCanvasRow): ClosedCanvas {
  const canvas = { id, name, closedAt, agents: [] as ClosedAgent[], consoles: 0, boards: [] as ClosedCanvas["boards"], notes: 0, nodes: {} as Record<string, string> };
  for (const node of nodes) {
    const record = readStoredNode(id, node);
    if (!record) continue;
    canvas.nodes[node.id] = "";
    if (record.kind === "note") canvas.notes += 1;
    if (record.kind === "kanban") {
      canvas.nodes[node.id] = record.payload.title ?? "";
      canvas.boards.push({ title: record.payload.title ?? "", cards: Object.keys(record.payload.cards).length });
    }
    if (record.kind !== "terminal" && record.kind !== "fleet") continue;
    canvas.nodes[node.id] = record.payload.name;
    const session = sessionOf(record);
    if (record.kind === "terminal" && session?.agent === "shell") {
      canvas.consoles += 1;
      continue;
    }
    const threadId = session?.engine?.threadId ?? session?.chatAside?.threadId;
    const mission = record.kind === "fleet" ? record.payload.mission?.state : undefined;
    canvas.agents.push({
      id: node.id,
      name: record.payload.name,
      ...(threadId ? { threadId } : {}),
      ...(!threadId && session?.sessionId ? { sessionId: session.sessionId } : {}),
      ...(record.kind === "fleet" ? { fleet: true as const } : {}),
      ...(mission === "en_cours" || mission === "lancement" ? { mission: true as const } : {}),
    });
  }
  return canvas;
}

/** The closed canvas that holds an agent `is` answers to, and that agent. */
export function closedHolding(closed: readonly ClosedCanvas[], is: (agent: ClosedAgent) => boolean): { canvas: ClosedCanvas; agent: ClosedAgent } | null {
  for (const canvas of closed) {
    const agent = canvas.agents.find(is);
    if (agent) return { canvas, agent };
  }
  return null;
}
