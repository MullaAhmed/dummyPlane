import { useMemo } from "react";
import { createStore, useStore } from "zustand";
import { canvasStore } from "@/canvas/canvasStore";
import { focusNode } from "@/canvas/focusNode";
import { isEnginePayload } from "@/engine/nodes";
import { nodesStore, terminalOf, useNodes, type NodeRecord } from "@/store/nodes";
import { useWorkspaces, workspacesStore } from "@/store/workspaces";

/**
 * The chat view: one agent's chat, full size, over the canvas of the workspace on screen. The canvas and the chat are two
 * views of the same agents, so the canvas stays as it was under it (`ChatWorkspace`). Not saved: the app opens on the canvas.
 */
interface ChatViewState {
  open: boolean;
  /** The chat shown last, by its node id: the view opens on it again. */
  nodeId: string | null;
  /** Counts the times a chat was asked for: its field takes the keyboard each time, the chat shown already included. */
  asked: number;
}

export const chatViewStore = createStore<ChatViewState>()(() => ({ open: false, nodeId: null, asked: 0 }));

export const useChatView = <T,>(selector: (state: ChatViewState) => T): T => useStore(chatViewStore, selector);

/** The chats of a workspace, by node id, in the order they came to it. */
export const chatsOf = (nodes: Readonly<Record<string, NodeRecord>>, workspaceId: string | null): string[] =>
  Object.entries(nodes).flatMap(([id, record]) => (record.workspaceId === workspaceId && isEnginePayload(terminalOf(record)) ? [id] : []));

/** The chat the view shows: the one asked for, while it is there, else the first of the workspace. Null for none. */
export function shownChat(nodeId: string | null, chats: readonly string[]): string | null {
  return nodeId !== null && chats.includes(nodeId) ? nodeId : (chats[0] ?? null);
}

/** Opens the chat view: on this chat, else on the one selected on the canvas, else on the last one shown. */
export function openChatView(nodeId?: string) {
  const { nodes, isClosed } = nodesStore.getState();
  const chats = chatsOf(nodes, workspacesStore.getState().activeId).filter((id) => !isClosed(id));
  const selected = canvasStore.getState().view.selectedIds.find((id) => chats.includes(id));
  const chosen = shownChat(nodeId ?? selected ?? chatViewStore.getState().nodeId, chats);
  if (chosen !== null) chatViewStore.setState((s) => ({ open: true, nodeId: chosen, asked: s.asked + 1 }));
}

export const closeChatView = () => chatViewStore.setState({ open: false });

/**
 * The chat on screen in the chat view, null while the canvas shows: without a chat left in the workspace (the last one
 * closed, another workspace opened) the canvas comes back by itself.
 */
export function useChatOnScreen(): string | null {
  const open = useChatView((s) => s.open);
  const asked = useChatView((s) => s.nodeId);
  const workspaceId = useWorkspaces((s) => s.activeId);
  const canvas = useWorkspaces((s) => (s.workspaces.find((w) => w.id === s.activeId)?.kind ?? "canvas") === "canvas");
  const nodes = useNodes((s) => s.nodes);
  const isClosed = useNodes((s) => s.isClosed);
  return useMemo(() => (open && canvas ? shownChat(asked, chatsOf(nodes, workspaceId).filter((id) => !isClosed(id))) : null), [open, canvas, asked, nodes, workspaceId, isClosed]);
}

/** Back to the canvas, on the chat's own card. */
export function showOnCanvas(nodeId: string) {
  closeChatView();
  focusNode(nodeId);
}
