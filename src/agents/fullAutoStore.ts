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

/** The most calls let through kept here, as Rust keeps them. */
const MOST = 500;

export const fullAutoStore = createStore<FullAutoState & { busy: boolean }>()(() => ({ on: false, since: null, passed: [], busy: false }));
export const useFullAuto = <T,>(selector: (state: FullAutoState & { busy: boolean }) => T) => useStore(fullAutoStore, selector);

const take = (state: FullAutoState) => fullAutoStore.setState({ on: state.on === true, since: state.since ?? null, passed: Array.isArray(state.passed) ? state.passed : [] });

/** A call let through: kept, the oldest dropped past the limit. */
export function addPassed(passed: FullAutoPassed): void {
  const list = [...fullAutoStore.getState().passed, passed];
  fullAutoStore.setState({ passed: list.length > MOST ? list.slice(list.length - MOST) : list });
}

/** Reads the state, then follows Rust's word on it. */
export async function installFullAuto(): Promise<void> {
  await listen<FullAutoState>(FULL_AUTO_CHANGED, (event) => take(event.payload));
  await listen<FullAutoPassed>(FULL_AUTO_PASSED, (event) => {
    addPassed(event.payload);
    addFullAutoLine(event.payload);
  });
  try {
    take(await fullAutoState());
  } catch {
    // Unreadable is off: that is what the window shows.
    take({ on: false, since: null, passed: [] });
  }
}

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
