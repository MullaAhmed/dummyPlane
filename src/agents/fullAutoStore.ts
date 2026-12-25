/**
 * Full auto, as the window shows it: what Rust says, and nothing else. The window never sets it on by itself: it asks
 * Rust, which asks the person in a native dialog, and shows the answer. Off at every start, as Rust holds it; but until
 * Rust has said so once (`known`), the window knows neither on nor off, and says that: agents may run under it.
 */
import { listen } from "@tauri-apps/api/event";
import { createStore, useStore } from "zustand";
import { FULL_AUTO_CHANGED, FULL_AUTO_PASSED, fullAutoState, fullAutoTurnOff, fullAutoTurnOn, type FullAutoPassed, type FullAutoState } from "@/ipc/fullAuto";
import { messages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import { addFullAutoLine } from "./fullAutoLines";
import { fullAutoMessages } from "./fullAutoMessages";

interface Shown extends FullAutoState {
  busy: boolean;
  /** Rust has answered since the window opened: until then `on` says nothing. */
  known: boolean;
  /** It was asked and did not answer, or not in time: while not `known`, what the person is told. */
  unread: boolean;
}

export const fullAutoStore = createStore<Shown>()(() => ({ on: false, since: null, passed: [], busy: false, known: false, unread: false }));
export const useFullAuto = <T,>(selector: (state: Shown) => T) => useStore(fullAutoStore, selector);

/** How long the first answer may take before the window says it has none. */
export const ANSWER_MS = 3_000;
/** How soon a read that failed is tried again, until one is answered. */
export const AGAIN_MS = 5_000;

const take = (state: FullAutoState) => fullAutoStore.setState({ known: true, unread: false, on: state.on === true, since: state.since ?? null, passed: Array.isArray(state.passed) ? state.passed : [] });

/** Asked, and no answer: said while nothing is known yet. */
function noAnswer() {
  if (!fullAutoStore.getState().known) fullAutoStore.setState({ unread: true });
}

/** Reads the state, then follows Rust's word on it. */
export async function installFullAuto(): Promise<void> {
  const late = setTimeout(noAnswer, ANSWER_MS);
  try {
    // An event only says something changed: what is shown is what Rust says when asked, never what the event carries.
    await Promise.all([listen<FullAutoState>(FULL_AUTO_CHANGED, () => void reread()), listen<FullAutoPassed>(FULL_AUTO_PASSED, () => void reread())]);
    await reread();
  } finally {
    clearTimeout(late);
    noAnswer();
  }
}

let again: ReturnType<typeof setTimeout> | undefined;

/** What Rust holds now; the calls new since the last read become the chats' quiet lines. */
async function reread(): Promise<void> {
  try {
    const state = await fullAutoState();
    const known = new Set(fullAutoStore.getState().passed.map(keyOf));
    take(state);
    for (const passed of state.passed ?? []) if (!known.has(keyOf(passed))) addFullAutoLine(passed);
  } catch {
    // Unreadable: what Rust said last stands. The window never says off on its own word: agents may still run under it.
    if (fullAutoStore.getState().known) return;
    // It has said nothing yet: neither on nor off is shown, and it is asked again.
    noAnswer();
    clearTimeout(again);
    again = setTimeout(() => void reread(), AGAIN_MS);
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
  // Shown off only once Rust says it is.
  try {
    take(await fullAutoTurnOff());
  } catch (error) {
    toastError(messages(fullAutoMessages).notChanged, { error });
    await reread();
  }
}
