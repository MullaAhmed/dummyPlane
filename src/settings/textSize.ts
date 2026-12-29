import { createStore, useStore } from "zustand";
import { setZoom } from "@/host";
import { getSetting, setSetting } from "@/ipc/db";
import { messages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import { appMessages } from "@/app/messages";

/*
 * Settings > Themes > "Text size": the window's own zoom, so it rules everything drawn in it alike, the canvas's cards, the
 * panels and the Chat view's frame. The person's Ctrl+wheel and Ctrl+plus stay off the page (`@/app/pageZoom`). A browser
 * of the person's has its own zoom, and no row.
 */

const KEY = "ui.textSize";

export const TEXT_SIZES = [0.9, 1, 1.15, 1.3, 1.5] as const;
const readSize = (value: unknown): number => (TEXT_SIZES as readonly number[]).find((size) => size === value) ?? 1;

export const textSizeStore = createStore<{ size: number }>()(() => ({ size: 1 }));
export const useTextSize = () => useStore(textSizeStore, (s) => s.size);

async function wear(size: number) {
  textSizeStore.setState({ size });
  await setZoom(size).catch((error: unknown) => console.warn("text size not applied", error));
}

/** At boot. An unreadable setting leaves the window as it is. */
export async function loadTextSize() {
  try {
    const kept = readSize(await getSetting<unknown>(KEY));
    if (kept !== 1) await wear(kept);
  } catch (error) {
    console.warn("text size setting not read", error);
  }
}

export async function setTextSize(value: number) {
  const size = readSize(value);
  await wear(size);
  await setSetting(KEY, size).catch((error: unknown) => toastError(messages(appMessages).settingNotSaved, { error, next: messages(appMessages).settingForNow }));
}
