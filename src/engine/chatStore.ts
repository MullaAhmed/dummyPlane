import { createStore, useStore } from "zustand";
import { emptyChat, type ChatState } from "./reducer";

/** How a chat's link to the engine stands, apart from what the chat says (`ChatState`). */
export type ChatLink =
  | { state: "connecting" }
  | { state: "ready" }
  /** The engine was lost and is being reached again: the chat's words stay, and nothing can be sent for that moment. */
  | { state: "reconnecting" }
  /** The engine is not where dummyPlane looks for it: `path`, from `engine_start`'s `engine-missing:` error. */
  | { state: "missing"; path: string }
  | { state: "error"; message: string };

interface ChatsState {
  /** Each chat by its node id, fed by the engine's stream (`./reducer.ts`). */
  chats: Record<string, ChatState>;
  links: Record<string, ChatLink>;
  /** What is written in each chat's field and not sent: kept while the node is off screen (a workspace switch unmounts it). */
  drafts: Record<string, string>;
  update: (nodeId: string, change: (chat: ChatState) => ChatState) => void;
  setLink: (nodeId: string, link: ChatLink) => void;
  setDraft: (nodeId: string, text: string) => void;
  drop: (nodeId: string) => void;
}

const CONNECTING: ChatLink = { state: "connecting" };
const without = <T>(record: Record<string, T>, id: string) => Object.fromEntries(Object.entries(record).filter(([key]) => key !== id));

export const chatStore = createStore<ChatsState>()((set) => ({
  chats: {},
  links: {},
  drafts: {},
  update: (nodeId, change) =>
    set((s) => {
      const before = s.chats[nodeId] ?? emptyChat;
      const after = change(before);
      return after === before ? s : { chats: { ...s.chats, [nodeId]: after } };
    }),
  setLink: (nodeId, link) => set((s) => ({ links: { ...s.links, [nodeId]: link } })),
  setDraft: (nodeId, text) => set((s) => ({ drafts: text ? { ...s.drafts, [nodeId]: text } : without(s.drafts, nodeId) })),
  drop: (nodeId) => set((s) => ({ chats: without(s.chats, nodeId), links: without(s.links, nodeId), drafts: without(s.drafts, nodeId) })),
}));

export const chatOf = (nodeId: string): ChatState => chatStore.getState().chats[nodeId] ?? emptyChat;

export function useChat(nodeId: string): ChatState {
  return useStore(chatStore, (s) => s.chats[nodeId] ?? emptyChat);
}

export function useChatLink(nodeId: string): ChatLink {
  return useStore(chatStore, (s) => s.links[nodeId] ?? CONNECTING);
}

export function useChatDraft(nodeId: string): string {
  return useStore(chatStore, (s) => s.drafts[nodeId] ?? "");
}
