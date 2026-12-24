import { useMemo, useSyncExternalStore } from "react";
import { wiredBoardsOf } from "@/agents/boardLinks";
import { sceneAccess } from "@/agents/sceneAccess";
import { canvasStore } from "@/canvas/canvasStore";
import { onScenesChanged } from "@/canvas/sceneCache";
import { heldBy } from "@/kanban/carriedCards";
import { isAgentNote } from "@/nodes/note/agentNote";
import { notesOf } from "@/nodes/note/link";
import { settledSteps, type Step } from "@/nodes/steps";
import { nodesStore, terminalOf } from "@/store/nodes";
import { workspacesStore } from "@/store/workspaces";

/*
 * What the canvas shows around an agent, for the Chat view: its quick notes, its steps, the boards wired to it. Read
 * from where the canvas reads them (the scene, on screen or of another canvas of the project, and the nodes' records),
 * never copied: the canvas and the Chat view are two views of one thing.
 */

export interface NoteAround {
  id: string;
  /** The agent's own (quick_note), else the person's. */
  agent: boolean;
}

/** The notes beside `nodeId`, the agent's own first, then as the canvas holds them. */
export function notesAround(nodeId: string): NoteAround[] {
  const { nodes, isClosed } = nodesStore.getState();
  const host = isClosed(nodeId) ? undefined : nodes[nodeId];
  if (!host) return [];
  const notes = notesOf(sceneAccess(host.workspaceId)?.elements() ?? [], nodeId)
    .filter(({ id }) => nodes[id]?.kind === "note")
    .map((element) => ({ id: element.id, agent: isAgentNote(element) }));
  return [...notes.filter((note) => note.agent), ...notes.filter((note) => !note.agent)];
}

export interface BoardAround {
  id: string;
  title: string;
}

/** The boards wired to `nodeId`, as its own tools read them (`linked_boards`). */
export const boardsAround = (nodeId: string): BoardAround[] => (wiredBoardsOf(nodeId) ?? []).map(({ nodeId: id, board }) => ({ id, title: board.title ?? "" }));

/** The steps `nodeId` declared, as its frieze on the canvas draws them. */
export function stepsAround(nodeId: string): Step[] {
  const payload = terminalOf(nodesStore.getState().nodes[nodeId]);
  return settledSteps(payload?.steps ?? [], payload?.lastReport?.status);
}

/** The cards `nodeId` carries or holds in progress: those handed to it and not settled by a report, and those it put there itself. */
export function cardsAround(nodeId: string): { boardId: string; cardId: string }[] {
  const { nodes } = nodesStore.getState();
  const carried = (terminalOf(nodes[nodeId])?.forCards ?? []).filter((one) => !one.settled).map((one) => ({ boardId: one.board, cardId: one.card }));
  const held = heldBy(nodeId).map(({ boardId, card }) => ({ boardId, cardId: card.id }));
  return [...carried, ...held.filter((one) => !carried.some((other) => other.cardId === one.cardId))].filter(({ boardId, cardId }) => {
    const board = nodes[boardId];
    return board?.kind === "kanban" && board.payload.cards[cardId] !== undefined;
  });
}

function subscribe(listener: () => void): () => void {
  const stops = [canvasStore.subscribe(listener), onScenesChanged(listener), nodesStore.subscribe(listener), workspacesStore.subscribe(listener)];
  return () => stops.forEach((stop) => stop());
}

/** One of the reads above, live. Compared by what it says, so that a change elsewhere on the canvas draws nothing again. */
export function useAround<T>(read: (nodeId: string) => T[], nodeId: string | null): T[] {
  const said = useSyncExternalStore(subscribe, () => (nodeId === null ? "[]" : JSON.stringify(read(nodeId))));
  return useMemo(() => JSON.parse(said) as T[], [said]);
}
