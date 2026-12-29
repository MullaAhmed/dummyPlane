
import { createStore, useStore } from "zustand";
import { knownNode } from "@/agents/canvasAgents";
import type { OpenAgent } from "@/agents/waitingAgents";
import { canvasStore } from "@/canvas/canvasStore";
import { isEnginePayload } from "@/engine/nodes";
import { goToAgent } from "@/commands/goToRun";
import { goToPlane } from "@/notifications/go";
import { nodeNameOf, nodesStore, terminalOf, useNodes, type NodeRecord } from "@/store/nodes";
import { projectIdOf } from "@/store/places";
import { screenProjectId } from "@/store/screen";
import { useWorkspaces } from "@/store/workspaces";
import { listedTerminal } from "./list/terminalRows";

/**
 * The chat view: one agent's chat, full size, beside the list of the project's chats, over the canvas of the workspace on
 * screen. The canvas and the chat are two views of the same agents, so the canvas stays as it was under it
 * (`ChatWorkspace`). Not saved: the app opens on the canvas.
 */
interface ChatViewState {
  open: boolean;
  /** The chat shown last, by its node id: the view opens on it again. */
  nodeId: string | null;
  /** A chat with no card, asked for by its thread (an archived one, `./client/show.ts`): the page shows it in the place of `nodeId`. */
  thread: string | null;
  /** The project on screen when that chat was asked for: one of another project is shown only while it stays. */
  askedIn: string | null;
  /** Counts the times a chat was asked for: its field takes the keyboard each time, the chat shown already included. */
  asked: number;
  /** Opened with no chat asked for, none selected on the canvas since it was left: the page stands where it was (`./client/place.ts`). */
  again: boolean;
  /** A screen of the page's own asked for (its pull requests, its issues), gone to once. Null when a chat was asked for. */
  screen: PageScreen | null;
  /** Where the page says it stands, its address's path: what the activity rail lights. */
  path: string | null;
  /** Whether the list stands at the left of the chat. The Agents panel keeps the right lane: both can be open. */
  list: boolean;
}

/** Narrower than this (CSS px) the list would leave the chat too little: the view starts without it. */
const ROOM_FOR_LIST = 1100;

/** The page's screens that are no chat, which dummyPlane's rail leads to. */
export type PageScreen = "/pull-requests" | "/issues";

export const chatViewStore = createStore<ChatViewState>()(() => ({ open: false, nodeId: null, thread: null, askedIn: null, asked: 0, again: false, screen: null, path: null, list: typeof window === "undefined" || window.innerWidth >= ROOM_FOR_LIST }));

export const useChatView = <T,>(selector: (state: ChatViewState) => T): T => useStore(chatViewStore, selector);

/** The chats of a workspace, by node id, in the order they came to it. */
export const chatsOf = (nodes: Readonly<Record<string, NodeRecord>>, workspaceId: string | null): string[] =>
  Object.entries(nodes).flatMap(([id, record]) => (record.workspaceId === workspaceId && isEnginePayload(terminalOf(record)) ? [id] : []));

interface Known {
  nodes: Readonly<Record<string, NodeRecord>>;
  isClosed: (id: string) => boolean;
  /** The open project's workspaces, and the one on screen. */
  workspaces: readonly { id: string }[];
  activeId: string | null;
  /** The chat was asked for while the project on screen was: it may be of any project. */
  askedHere?: boolean;
}

/**
 * The chat the view shows: the one asked for while it has a card, on whatever canvas of the project, or of another one
 * when it was asked for from here; else the first of the canvas on screen. Null for none: the view then shows its list alone.
 */
export function shownChat(nodeId: string | null, { nodes, isClosed, workspaces, activeId, askedHere }: Known): string | null {
  const record = nodeId === null ? undefined : nodes[nodeId];
  // A chat in terminal view, asked for (its list row): shown with its banner, never picked by itself.
  // So is an agent that runs in a terminal, from its list row (`./list/terminalRows.ts`).
  const chat = isEnginePayload(terminalOf(record)) || terminalOf(record)?.chatAside !== undefined || listedTerminal(terminalOf(record));
  if (nodeId !== null && record && chat && !isClosed(nodeId) && (askedHere || workspaces.some(({ id }) => id === record.workspaceId))) return nodeId;
  return chatsOf(nodes, activeId).find((id) => !isClosed(id)) ?? null;
}

/** What was selected on the canvas when the view was left: still so, it asks for nothing. Null before the first time. */
let left: { selected: string | undefined } | null = null;

const selectedChat = () => {
  const { nodes } = nodesStore.getState();
  return canvasStore.getState().view.selectedIds.find((id) => isEnginePayload(terminalOf(nodes[id])));
};

/** Opens the chat view: on this chat, else on the one selected on the canvas, else on the last one shown. */
export function openChatView(nodeId?: string) {
  const selected = selectedChat();
  const asked = nodeId ?? selected;
  const again = left !== null && nodeId === undefined && (selected === undefined || selected === left.selected);
  chatViewStore.setState((s) => ({ open: true, again, thread: null, screen: null, ...(asked ? { nodeId: asked, askedIn: screenProjectId() } : {}), asked: s.asked + 1 }));
}

/** Opens the chat view on a chat with no card, which it gets none for: only the page shows one. */
export const openThreadView = (threadId: string) => chatViewStore.setState((s) => ({ open: true, again: false, thread: threadId, screen: null, asked: s.asked + 1 }));

/** Opens the chat view on a screen of the page's own. The chat on screen before is not asked for again. */
export const openPageScreen = (screen: PageScreen) => chatViewStore.setState((s) => ({ open: true, again: false, thread: null, screen, asked: s.asked + 1 }));

/** The view follows to chat `nodeId`, of any project, without being opened or asked for (the chat page went there). */
export const followChat = (nodeId: string) => chatViewStore.setState({ nodeId, thread: null, screen: null, askedIn: screenProjectId() });

export function closeChatView() {
  if (chatViewStore.getState().open) left = { selected: selectedChat() };
  chatViewStore.setState({ open: false });
}

/** From the view to an agent that waits: its chat here when it is one, else its card, where its question is answered. */
export function answerAgent(agent: OpenAgent) {
  if (isEnginePayload(terminalOf(nodesStore.getState().nodes[agent.id]))) return openChatView(agent.id);
  closeChatView();
  goToAgent(agent);
}

/** Whether the chat view is on screen, and the chat it shows. Over a canvas only: the other tabs have no chat to show. */
export function useChatOnScreen(): { open: boolean; nodeId: string | null } {
  const open = useChatView((s) => s.open);
  const asked = useChatView((s) => s.nodeId);
  const askedIn = useChatView((s) => s.askedIn);
  const projectId = useWorkspaces((s) => s.projectId);
  const workspaces = useWorkspaces((s) => s.workspaces);
  const activeId = useWorkspaces((s) => s.activeId);
  const canvas = (workspaces.find((w) => w.id === activeId)?.kind ?? "canvas") === "canvas";
  // The chat alone, never the nodes: the whole project's view reads this, and was drawn again at each change of any node.
  const nodeId = useNodes(({ nodes, isClosed }) => shownChat(asked, { nodes, isClosed, workspaces, activeId, askedHere: askedIn !== null && askedIn === projectId }));
  return { open: open && canvas, nodeId };
}

/** Back to the canvas the chat's card is on, at the card. */
export function showOnCanvas(nodeId: string) {
  const record = knownNode(nodeId);
  if (!record) return;
  closeChatView();
  void goToPlane({ projectId: projectIdOf(record.workspaceId) ?? screenProjectId(), workspaceId: record.workspaceId, nodeId }, nodeNameOf(record));
}
