import { createStore, useStore } from "zustand";
import { messages } from "@/i18n";
import { getSetting, setSetting } from "@/ipc/db";
import { toastError } from "@/lib/errorToast";
import { copySelection, watchSelectCopy } from "@/lib/selectCopy";
import { appMessages } from "./messages";

const KEY = "ui.copyOnSelect";

/**
 * "Copy selected text": text selected with the mouse in a chat (a canvas card, the Chat view, its client) or a terminal
 * is copied when the mouse is let go (`@/lib/selectCopy`). On until turned off; one switch for every place.
 */
export const selectCopyStore = createStore<{ enabled: boolean }>()(() => ({ enabled: true }));
export const useSelectCopy = () => useStore(selectCopyStore, (s) => s.enabled);
export const copiesOnSelect = () => selectCopyStore.getState().enabled;

/** At boot. An unreadable setting keeps it on. */
export async function loadSelectCopy() {
  try {
    selectCopyStore.setState({ enabled: (await getSetting<unknown>(KEY)) !== false });
  } catch (error) {
    console.warn("copy on select setting not read", error);
  }
}

export async function setSelectCopy(enabled: boolean) {
  selectCopyStore.setState({ enabled });
  await setSetting(KEY, enabled).catch((error: unknown) => toastError(messages(appMessages).settingNotSaved, { error, next: messages(appMessages).settingForNow }));
}

/** Where a press can start a copy in the app's own page: a chat's card on the canvas, the Chat view's own pane. */
export const COPY_SCOPE = "[data-chat], [data-chat-view]";

/** The clipboard's text, written; the clipboard is never read. */
export const writeClipboard = (text: string): Promise<void> => navigator.clipboard.writeText(text);

/**
 * What the Chat view's client is told (src/chat/client/bridge.ts): the switch and its word. The page writes the clipboard
 * itself, in its own frame (allowed `clipboard-write`), and nothing of what it copies comes back to the app.
 */
export const copyMessage = () => ({ dp: "copySelect", on: copiesOnSelect(), word: messages(appMessages).copied }) as const;

/** For the app's life: selections made with the mouse in a chat are copied (terminals: `@/nodes/terminal/selectCopy`). */
export function installSelectCopy(win: Window = window): () => void {
  return watchSelectCopy(win, { ...APP_HOST, inScope: (element) => element.closest(COPY_SCOPE) !== null });
}

/** The app's clipboard, switch and word, for a selection made for the person's press (`copySelection`). */
export const APP_HOST = { enabled: copiesOnSelect, write: writeClipboard, word: () => messages(appMessages).copied };

/** Copies the selection made for the person's own press at (x, y): a chat card not active yet (`@/canvas/selectInCard`). */
export const copyAppSelection = (x: number, y: number, win: Window = window) => copySelection(win, APP_HOST, x, y);
