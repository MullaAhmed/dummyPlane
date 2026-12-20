import { isEnginePayload } from "@/engine/nodes";
import { attachFile } from "@/engine/chatFiles";
import { chatStore } from "@/engine/chatStore";
import { chatChanges } from "@/engine/manage/live";
import { messages } from "@/i18n";
import { terminalOf, type NodeRecord } from "@/store/nodes";
import { chatTerminalMessages } from "./messages";

/** A chat the text of a terminal can go to: one with a card, as what is being written is kept by card. */
export interface ChatChoice {
  nodeId: string;
  name: string;
  /** What it is about, as the list has it. */
  title?: string;
}

interface Known {
  nodes: Readonly<Record<string, NodeRecord>>;
  isClosed: (id: string) => boolean;
  workspaces: readonly { id: string }[];
  activeId: string | null;
}

/** The project's chats, those of the canvas on screen first; not one whose conversation was deleted. */
export function chatsToAddTo({ nodes, isClosed, workspaces, activeId }: Known): ChatChoice[] {
  const { links } = chatStore.getState();
  const known = chatChanges.view();
  const order = [...workspaces.filter(({ id }) => id === activeId), ...workspaces.filter(({ id }) => id !== activeId)];
  return order.flatMap((workspace) =>
    Object.entries(nodes).flatMap(([nodeId, record]) => {
      const payload = terminalOf(record);
      if (record.workspaceId !== workspace.id || !payload?.engine || !isEnginePayload(payload) || isClosed(nodeId) || links[nodeId]?.state === "gone") return [];
      const title = known[payload.engine.threadId]?.title;
      return [{ nodeId, name: payload.name, ...(title ? { title } : {}) }];
    }),
  );
}

/** How many lines a selection has, its last line break aside. */
export const linesOf = (text: string): number => text.replace(/\r\n/g, "\n").replace(/\n+$/, "").split("\n").length;

/**
 * The selection, whole, as a file of the message being written: pasted into the words it would bury them, and a fence
 * would break on the fences it may hold. The agent opens it as any file it is given.
 */
export function addToChat(nodeId: string, text: string): void {
  const t = messages(chatTerminalMessages);
  const there = new Set((chatStore.getState().files[nodeId] ?? []).map((file) => file.name));
  // The agent is told each file by its name: two of one length in a message must not read as the same one.
  let name = t.file(linesOf(text));
  for (let n = 2; there.has(name); n++) name = t.file(linesOf(text), n);
  attachFile(nodeId, new File([text.replace(/\r\n/g, "\n")], name, { type: "text/plain" }));
}
