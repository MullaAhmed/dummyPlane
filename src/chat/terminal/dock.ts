import { createStore, useStore } from "zustand";
import { groupHolding } from "@/agents/groupHolding";
import { defaultLaunchOptions } from "@/agents/launchAgent";
import { nameForNewAgent } from "@/agents/naming";
import { viewportCenter } from "@/agents/placement";
import { IN_VIEW } from "@/agents/arrivals";
import { sceneAccess } from "@/agents/sceneAccess";
import { addTerminal, placeTerminal } from "@/agents/terminals";
import { canvasStore } from "@/canvas/canvasStore";
import { messages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import { sameFolder } from "@/nodes/terminal/folder";
import { newTerminalPayload } from "@/nodes/terminal/launch";
import type { TerminalPayload } from "@/nodes/types";
import { currentWorkArea } from "@/shell/lane";
import { nodesStore, terminalOf, type NodeRecord } from "@/store/nodes";
import { chatTerminalMessages } from "./messages";

/** The terminals under the chat view. Not saved. */
interface DockState {
  open: boolean;
  /** The one last shown. */
  nodeId: string | null;
  /** One was asked for: it takes the keyboard as it shows, where the arrows moving over the tabs leave it on them. */
  asked: boolean;
  /** The folder's first one is being made: its record is listed before it can start, and is not shown until then. */
  making: boolean;
}
export const dockStore = createStore<DockState>()(() => ({ open: false, nodeId: null, asked: false, making: false }));
export const useDock = <T,>(selector: (state: DockState) => T): T => useStore(dockStore, selector);

/** A plain terminal, or one whose person started an agent in it: it is still that terminal. */
const isPlain = (payload: TerminalPayload) => !payload.engine && !payload.oneShot && (payload.agent === "shell" || payload.fromShell === true);

/** The plain terminals of the project that work in this folder, on whichever of its canvases, in the order they came. */
export const terminalsIn = (
  folder: string,
  { nodes, isClosed, workspaces }: { nodes: Readonly<Record<string, NodeRecord>>; isClosed: (id: string) => boolean; workspaces: readonly { id: string }[] },
): { nodeId: string; payload: TerminalPayload }[] =>
  Object.entries(nodes).flatMap(([nodeId, record]) => {
    const payload = terminalOf(record);
    return payload && isPlain(payload) && !isClosed(nodeId) && workspaces.some(({ id }) => id === record.workspaceId) && sameFolder(payload.cwd, folder) ? [{ nodeId, payload }] : [];
  });

/** A plain terminal in the chat's folder: a node beside the chat's card, in its group if it has one, shown under the chat. */
export async function openTerminalFor(chatId: string): Promise<void> {
  const record = nodesStore.getState().nodes[chatId];
  const chat = terminalOf(record);
  if (!record || !chat) return;
  const { workspaceId } = record;
  try {
    const payload = newTerminalPayload({ ...defaultLaunchOptions(workspaceId), agent: "shell", cwd: chat.cwd }, await nameForNewAgent(workspaceId));
    // The chat's own canvas, on screen or not: the page shows chats of every project.
    const card = sceneAccess(workspaceId)?.elements().find((element) => element.id === chatId && !element.isDeleted);
    const center = card ? { x: card.x + card.width / 2, y: card.y + card.height / 2 } : viewportCenter(canvasStore.getState().view, currentWorkArea());
    const groupId = card ? groupHolding(chatId) : null;
    const nodeId = await addTerminal(workspaceId, payload, center, groupId, IN_VIEW, (elements, element) => placeTerminal(elements, element, groupId, [], center));
    if (nodeId) dockStore.setState({ open: true, nodeId, asked: true });
  } catch (error) {
    toastError(messages(chatTerminalMessages).failed, { error });
  }
}

/** Shows the terminals under the chat, with a first one made for it when its folder has none; or hides them. */
export function toggleDock(chatId: string, none: boolean) {
  const open = !dockStore.getState().open;
  dockStore.setState({ open, asked: open });
  if (open && none) void openFirstFor(chatId);
}

/** The folder's first terminal (`openTerminalFor`), one at a time: pressed again while it is made, it makes no second. */
export async function openFirstFor(chatId: string): Promise<void> {
  if (dockStore.getState().making) return;
  dockStore.setState({ making: true });
  await openTerminalFor(chatId);
  dockStore.setState({ making: false });
}
