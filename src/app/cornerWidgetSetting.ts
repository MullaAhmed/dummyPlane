import { toastError } from "@/lib/errorToast";
import { createStore, useStore } from "zustand";
import { messages } from "@/i18n";
import { getSetting, setSetting } from "@/ipc/db";
import { widgetSetEnabled } from "@/ipc/widget";
import { appMessages } from "./messages";

const KEY = "notifications.cornerWidget";

/** "Corner widget while minimized": the small window that lists who waits and what is unread while dummyPlane is minimized. */
export const cornerWidgetStore = createStore<{ enabled: boolean }>()(() => ({ enabled: true }));
export const useCornerWidget = () => useStore(cornerWidgetStore, (s) => s.enabled);

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Rust shows the widget: it is told the setting. A failure only goes to the log: the widget is an extra. */
const tellRust = (enabled: boolean) => widgetSetEnabled(enabled).catch((error: unknown) => console.warn(`corner widget setting: ${message(error)}`));

/** At boot. An unreadable setting keeps it on. */
export async function loadCornerWidget() {
  try {
    cornerWidgetStore.setState({ enabled: (await getSetting<unknown>(KEY)) !== false });
  } catch (error) {
    console.warn(`notification settings: ${message(error)}`);
  }
  await tellRust(cornerWidgetStore.getState().enabled);
}

export async function setCornerWidget(enabled: boolean) {
  cornerWidgetStore.setState({ enabled });
  await tellRust(enabled);
  await setSetting(KEY, enabled).catch((error: unknown) => toastError(messages(appMessages).settingNotSaved, { error, next: messages(appMessages).settingForNow }));
}
