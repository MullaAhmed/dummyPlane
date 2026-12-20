import { createStore, useStore } from "zustand";

/**
 * The terminal shown under a chat instead of in its node (`@/chat/terminal`). A terminal has one screen: while it is
 * there its node on the canvas, unseen under the chat view, lets go of it, and takes it back after (`useTerminalHost`).
 */
export const dockedStore = createStore<{ nodeId: string | null }>()(() => ({ nodeId: null }));

export const useIsDocked = (nodeId: string): boolean => useStore(dockedStore, (s) => s.nodeId === nodeId);
