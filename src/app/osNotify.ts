import { invoke, listen, getCurrentWindow, UserAttentionType } from "@/host";
import { createStore, useStore } from "zustand";
import { nativeNotificationsStore } from "./nativeNotifications";

/**
 * The Windows notifications of dummyPlane, through its own Rust side (`src-tauri/src/toasts.rs`): under the build's own
 * app id, registered for the user, since Windows shows nothing for a loose exe's unregistered one and says no word of
 * it. Each carries a tag: the one of a question answered meanwhile is taken away, and a click says which it was. The
 * taskbar button flashes with each that calls the person back, until the window is in front.
 */

/** What Windows says of them for this app (`toast_state`). */
export interface ToastState {
  appId: string;
  registered: boolean;
  /** enabled, disabledForApplication, disabledForUser, disabledByGroupPolicy, disabledByManifest, notYet or unknown. */
  setting: string;
  error?: string | null;
}

interface OsNotifyState {
  /** Null until read. */
  state: ToastState | null;
  /** Why the last one did not go out, in Windows' or the app's words; null once one went. */
  refused: string | null;
}

export const osNotifyStore = createStore<OsNotifyState>()(() => ({ state: null, refused: null }));
export const useOsNotify = () => useStore(osNotifyStore);

/** The event a click sends from Rust (`toasts::ACTIVATED`), with the notification's tag. */
export const ACTIVATED = "toast-activated";

/** What a notification shown is about: where its click goes. */
export interface Shown {
  nodeId: string;
  /** A finish's: its agent is reached even when it no longer waits. */
  finished?: boolean;
}

const shown = new Map<string, Shown>();

const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));
const warn = (error: unknown) => console.warn("Windows notification failed", error);

export interface PersonNotice {
  /** Unique to this question: the same tag again replaces it on screen. */
  tag: string;
  nodeId: string;
  title: string;
  body: string;
  /** It calls the person back: the taskbar flashes too. A finish only tells. */
  calls?: boolean;
  finished?: boolean;
  /** Only the person at this PC can answer it, no paired browser: a hidden window comes back if this cannot be shown. */
  onlyHere?: boolean;
}

let unshown: ((notice: PersonNotice) => void) | null = null;
/** Hears of each notice that calls the person and that Windows did not show (`./bringBack`). */
export function onUnshown(hear: (notice: PersonNotice) => void): () => void {
  unshown = hear;
  return () => void (unshown = null);
}

/** The window is in front: nothing is sent, the notices in it say it. An unreadable window counts as in front. */
export async function windowInFront(): Promise<boolean> {
  return getCurrentWindow()
    .isFocused()
    .catch(() => true);
}

/**
 * Sends one if the "Windows notifications" switch is on and the window is not in front (minimised, behind another,
 * on another desktop, closed while it keeps running). Answers whether it went. One that calls the person and did not go
 * is handed to `onUnshown`: a closed window comes back instead.
 */
export async function notifyPerson(notice: PersonNotice): Promise<boolean> {
  if (await windowInFront()) return false;
  const instead = () => void (notice.calls && unshown?.(notice));
  if (!nativeNotificationsStore.getState().enabled) {
    instead();
    return false;
  }
  shown.set(notice.tag, { nodeId: notice.nodeId, ...(notice.finished ? { finished: true } : {}) });
  if (notice.calls) void getCurrentWindow().requestUserAttention(UserAttentionType.Critical).catch(warn);
  try {
    await invoke("toast_show", { tag: notice.tag, title: notice.title, body: notice.body });
    if (osNotifyStore.getState().refused !== null) osNotifyStore.setState({ refused: null });
    return true;
  } catch (error) {
    shown.delete(notice.tag);
    osNotifyStore.setState({ refused: reason(error) });
    warn(error);
    instead();
    return false;
  }
}

/** Takes one away from the screen and the notification centre: its question was answered. */
export function withdraw(tag: string) {
  if (!shown.delete(tag)) return;
  void invoke("toast_remove", { tag }).catch(warn);
}

/** Takes away every one of `nodeId` whose tag starts with `prefix`. */
export function withdrawFor(nodeId: string, prefix: string) {
  for (const [tag, about] of [...shown]) if (about.nodeId === nodeId && tag.startsWith(prefix)) withdraw(tag);
}

/** Listens for clicks: `onClick` gets what the notification was about, if the app showed it. */
export function onNotificationClick(onClick: (about: Shown) => void): () => void {
  const unlisten = listen<string>(ACTIVATED, ({ payload }) => {
    const about = shown.get(payload);
    shown.delete(payload);
    if (about) onClick(about);
  }).catch((error: unknown) => {
    warn(error);
    return undefined;
  });
  return () => void unlisten.then((stop) => stop?.());
}

/** Reads Windows' state for the app, for Settings. */
export async function readToastState(): Promise<ToastState | null> {
  try {
    const state = await invoke<ToastState>("toast_state");
    osNotifyStore.setState({ state });
    return state;
  } catch (error) {
    warn(error);
    return null;
  }
}

/** Registers the build's app id for the user, so its notifications show: at load and when the switch goes on. */
export async function registerToasts() {
  try {
    osNotifyStore.setState({ state: await invoke<ToastState>("toast_register") });
  } catch (error) {
    osNotifyStore.setState({ refused: reason(error) });
    warn(error);
  }
}

/** Takes the registration back when the switch goes off: nothing of it stays on the PC. */
export async function unregisterToasts() {
  shown.clear();
  await invoke("toast_unregister").catch(warn);
  await readToastState();
}

/**
 * "Send a test", from Settings: one goes out whatever the window, so the person sees what an agent's would look like.
 * Answers null when it went, else why not.
 */
export async function sendTestNotification(title: string, body: string): Promise<string | null> {
  try {
    await invoke("toast_show", { tag: `test:${Date.now()}`, title, body });
    osNotifyStore.setState({ refused: null });
    await readToastState();
    return null;
  } catch (error) {
    osNotifyStore.setState({ refused: reason(error) });
    await readToastState();
    return reason(error);
  }
}

/** For tests: forgets what was shown. */
export function resetShown() {
  shown.clear();
}
