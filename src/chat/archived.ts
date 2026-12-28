import { useStore } from "zustand";
import { takeOutOfArchive } from "@/engine/archivedCards";
import { chatStore } from "@/engine/chatStore";
import type { ChatState } from "@/engine/reducer";
import { messages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import { chatMessages } from "./messages";

/** Whether the engine says the chat is archived. Its card outlives that when it was archived out of the app's sight. */
export const isArchivedChat = (chat: ChatState | undefined): boolean => typeof chat?.records.thread?.archivedAt === "string";

export const useArchivedChat = (nodeId: string): boolean => useStore(chatStore, (s) => isArchivedChat(s.chats[nodeId]));

/** Takes the chat out of the archive; false, and said, when the engine did not. */
export const takeOut = (threadId: string): Promise<boolean> =>
  takeOutOfArchive(threadId).then(
    () => true,
    (error: unknown) => {
      toastError(messages(chatMessages).archived.failed, { error });
      return false;
    },
  );
