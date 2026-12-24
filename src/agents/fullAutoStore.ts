/**
 * Full auto, as the window shows it: what Rust says, and nothing else. The window never sets it on by itself: it asks
 * Rust, which asks the person in a native dialog, and shows the answer. Off at every start, as Rust holds it.
 */
import { listen } from "@tauri-apps/api/event";
import { createStore, useStore } from "zustand";
import { FULL_AUTO_CHANGED, FULL_AUTO_PASSED, fullAutoState, fullAutoTurnOff, fullAutoTurnOn, type FullAutoPassed, type FullAutoState } from "@/ipc/fullAuto";
import { messages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import { addFullAutoLine } from "./fullAutoLines";
import { fullAutoMessages } from "./fullAutoMessages";

export const fullAutoStore = createStore<FullAutoState & { busy: boolean }>()(() => ({ on: false, since: null, passed: [], busy: false }));
export const useFullAuto = <T,>(selector: (state: FullAutoState & { busy: boolean }) => T) => useStore(fullAutoStore, selector);

const take = (state: FullAutoState) => fullAutoStore.setState({ on: state.on === true, since: state.since ?? null, passed: Array.isArray(state.passed) ? state.passed : [] });

/** Reads the state, then follows Rust's word on it. */
export async function installFullAuto(): Promise<void> {
  // An event only says something changed: what is shown is what Rust says when asked, never what the event carries.
  await Promise.all([listen<FullAutoState>(FULL_AUTO_CHANGED, () => void reread()), listen<FullAutoPassed>(FULL_AUTO_PASSED, () => void reread())]);
  await reread();
}

/** What Rust holds now; the calls new since the last read become the chats' quiet lines. */
async function reread(): Promise<void> {
  try {
    const state = await fullAutoState();
    const known = new Set(fullAutoStore.getState().passed.map(keyOf));
    take(state);
    for (const passed of state.passed ?? []) if (!known.has(keyOf(passed))) addFullAutoLine(passed);
  } catch {
    // Unreadable is off: that is what the window shows.
    take({ on: false, since: null, passed: [] });
  }
}

const keyOf = (passed: FullAutoPassed) => `${passed.at}:${passed.node}:${passed.tool}:${passed.what}`;

/** The person's click on the setting: Rust asks them, and what they chose is shown. */
export async function askToTurnOn(): Promise<void> {
  if (fullAutoStore.getState().busy) return;
  fullAutoStore.setState({ busy: true });
  try {
    take(await fullAutoTurnOn());
  } catch (error) {
    toastError(messages(fullAutoMessages).notChanged, { error });
  } finally {
    fullAutoStore.setState({ busy: false });
  }
}

export async function turnOff(): Promise<void> {
  // Shown off at once: off is always safe, and Rust says so again with its event.
  fullAutoStore.setState({ on: false, since: null });
  try {
    take(await fullAutoTurnOff());
  } catch (error) {
    toastError(messages(fullAutoMessages).notChanged, { error });
  }
}
