import { createStore, useStore } from "zustand";
import type { Getting } from "./getting";
import type { Attachment } from "./attachments";
import { emptyChat, holdsMessage, withSent, withUnsent, type ChatState } from "./reducer";
import type { Sending, SentMessage } from "./sentMessages";

/** How a chat's link to the engine stands, apart from what the chat says (`ChatState`). */
export type ChatLink =
  | { state: "connecting" }
  | { state: "ready" }
  /** The engine was lost and is being reached again: the chat's words stay, and nothing can be sent for that moment. */
  | { state: "reconnecting" }
  /** The engine is not where dummyPlane looks for it: `path`, from `engine_start`'s `engine-missing:` error. */
  | { state: "missing"; path: string }
  /** This PC gets the engine, once for each version: downloaded, then checked and put in place. `share` is 0 to 1. */
  | ({ state: "getting" } & Getting)
  /** It could not be got: `reason`, in words. Nothing goes on until the person tries again (`retryChat`). */
  | { state: "getFailed"; reason: string }
  /** The engine no longer has the chat: it was deleted, and its card was left or came back with an undo. Nothing can be sent. */
  | { state: "gone" }
  /** `told`: the message is the app's own and says what to do. */
  | { state: "error"; message: string; told?: true };

interface ChatsState {
  /** Each chat by its node id, fed by the engine's stream (`./reducer.ts`). */
  chats: Record<string, ChatState>;
  links: Record<string, ChatLink>;
  /** What is written in each chat's field and not sent: kept while the node is off screen (a workspace switch unmounts it). */
  drafts: Record<string, string>;
  /** What was sent from each field and the engine does not hold yet, with what came back from there (`./sentMessages.ts`). */
  outbox: Record<string, { returned?: SentMessage; sent: readonly SentMessage[] }>;
  /** The files attached to what is written in each field (`./chatFiles.ts`). */
  files: Record<string, readonly Attachment[]>;
  /** What the Chat view's field holds for the same message that a card's cannot (`@/chat/client/drafts`): it stays there. */
  elsewhere: Record<string, readonly string[]>;
  update: (nodeId: string, change: (chat: ChatState) => ChatState) => void;
  setLink: (nodeId: string, link: ChatLink) => void;
  setDraft: (nodeId: string, text: string) => void;
  setSending: (nodeId: string, sending: Sending) => void;
  setFiles: (nodeId: string, files: readonly Attachment[]) => void;
  setElsewhere: (nodeId: string, kinds: readonly string[]) => void;
  drop: (nodeId: string) => void;
  /** The card left the canvas: what the engine said of it goes, what was written and not sent stays for an Undo. */
  close: (nodeId: string) => void;
}

const CONNECTING: ChatLink = { state: "connecting" };
const without = <T>(record: Record<string, T>, id: string) => Object.fromEntries(Object.entries(record).filter(([key]) => key !== id));

const withText = (drafts: Record<string, string>, nodeId: string, text: string) => (text ? { ...drafts, [nodeId]: text } : without(drafts, nodeId));

export const chatStore = createStore<ChatsState>()((set) => ({
  chats: {},
  links: {},
  drafts: {},
  outbox: {},
  files: {},
  elsewhere: {},
  update: (nodeId, change) =>
    set((s) => {
      const before = s.chats[nodeId] ?? emptyChat;
      const after = change(before);
      return after === before ? s : { chats: { ...s.chats, [nodeId]: after } };
    }),
  setLink: (nodeId, link) => set((s) => ({ links: { ...s.links, [nodeId]: link } })),
  setDraft: (nodeId, text) => set((s) => ({ drafts: withText(s.drafts, nodeId, text) })),
  setSending: (nodeId, { field, sent }) =>
    set((s) => ({
      drafts: withText(s.drafts, nodeId, field.text),
      outbox: field.returned || sent.length > 0 ? { ...s.outbox, [nodeId]: { returned: field.returned, sent } } : without(s.outbox, nodeId),
    })),
  setFiles: (nodeId, files) => set((s) => ({ files: files.length > 0 ? { ...s.files, [nodeId]: files } : without(s.files, nodeId) })),
  setElsewhere: (nodeId, kinds) =>
    set((s) => ((s.elsewhere[nodeId] ?? []).join() === kinds.join() ? s : { elsewhere: kinds.length > 0 ? { ...s.elsewhere, [nodeId]: kinds } : without(s.elsewhere, nodeId) })),
  close: (nodeId) => set((s) => ({ chats: without(s.chats, nodeId), links: without(s.links, nodeId) })),
  drop: (nodeId) => set((s) => ({ files: without(s.files, nodeId), chats: without(s.chats, nodeId), links: without(s.links, nodeId), drafts: without(s.drafts, nodeId), outbox: without(s.outbox, nodeId), elsewhere: without(s.elsewhere, nodeId) })),
}));

export const chatOf = (nodeId: string): ChatState => chatStore.getState().chats[nodeId] ?? emptyChat;

/** A message that stayed as not sent, drawn in its chat with Send again and Remove, when its chat does not hold it. */
export function drawUnsent(nodeId: string, { messageId, text, files }: SentMessage): void {
  chatStore.getState().update(nodeId, (chat) => (holdsMessage(chat, messageId) ? chat : withUnsent(withSent(chat, messageId, text, files), messageId)));
}

/** A chat's field and what was sent from it, as `./sentMessages.ts` takes them. */
export function sendingOf(nodeId: string): Sending {
  const { drafts, outbox } = chatStore.getState();
  const { returned, sent } = outbox[nodeId] ?? { sent: [] };
  return { field: { text: drafts[nodeId] ?? "", ...(returned ? { returned } : {}) }, sent };
}

export function useChat(nodeId: string): ChatState {
  return useStore(chatStore, (s) => s.chats[nodeId] ?? emptyChat);
}

export function useChatLink(nodeId: string): ChatLink {
  return useStore(chatStore, (s) => s.links[nodeId] ?? CONNECTING);
}

export function useChatDraft(nodeId: string): string {
  return useStore(chatStore, (s) => s.drafts[nodeId] ?? "");
}

const NO_FILES: readonly Attachment[] = [];

export function useChatFiles(nodeId: string): readonly Attachment[] {
  return useStore(chatStore, (s) => s.files[nodeId] ?? NO_FILES);
}

const NOWHERE: readonly string[] = [];

export function useElsewhere(nodeId: string): readonly string[] {
  return useStore(chatStore, (s) => s.elsewhere[nodeId] ?? NOWHERE);
}
