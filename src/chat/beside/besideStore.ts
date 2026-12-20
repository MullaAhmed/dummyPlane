import { createStore, useStore } from "zustand";
import { openChatView } from "../chatViewStore";

/** What can stand beside the conversation in the chat view (`panes.ts` draws each). */
export type PaneId = "changes" | "pulls" | "browser";

/**
 * What stands beside the chat shown, one thing at a time, and kept from one chat to the next: who reviews changes goes
 * through several chats. Not saved: the view opens on the conversation.
 */
interface BesideState {
  pane: PaneId | null;
  /** The turn the changes are asked for, from its line in the conversation; null for everything the chat changed. */
  turn: number | null;
}

export const besideStore = createStore<BesideState>()(() => ({ pane: null, turn: null }));

export const useBeside = <T,>(selector: (state: BesideState) => T): T => useStore(besideStore, selector);

/** The chat view on this chat, with this beside it: what a line of the conversation or a card on the canvas opens. */
export function openBeside(nodeId: string, pane: PaneId, turn: number | null = null) {
  besideStore.setState({ pane, turn });
  openChatView(nodeId);
}

export const closeBeside = () => besideStore.setState({ pane: null });

/** Opens it, or closes it when it is the one open. */
export const toggleBeside = (pane: PaneId) => besideStore.setState((s) => (s.pane === pane ? { pane: null } : { pane, turn: null }));
