import { createStore, useStore } from "zustand";
import { messages } from "@/i18n";
import { keepRunningClose, keepRunningHide, keepRunningQuit, keepRunningSet, keepRunningShow, keepRunningState, signInSet, type CloseDoes, type KeepRunningState } from "@/ipc/keepRunning";
import { toastError } from "@/lib/errorToast";
import { appMessages } from "./messages";

/**
 * "Keep running when closed": closing the window hides it, and everything goes on. Rust holds the setting and hides the
 * window (src-tauri/src/background); this page saves, says so the first time, and asks for the window back when something
 * only the person at the PC can answer comes up (`./bringBack`).
 */
interface State extends KeepRunningState {
  /** The first close: the window stays until its words are read. */
  telling: boolean;
}

export const keepRunningStore = createStore<State>()(() => ({ on: false, signIn: "off", telling: false }));
export const useKeepRunning = <T>(pick: (state: State) => T): T => useStore(keepRunningStore, pick);

/** A page with no app behind it (a test's, a story's) is told nothing. */
const show = (state?: KeepRunningState) => state && keepRunningStore.setState({ on: state.on, signIn: state.signIn });
const warn = (error: unknown) => console.warn("keep running", error);

/** At boot. Unread, a close ends the app as it did: `closeDoes` asks Rust again each time. */
export async function loadKeepRunning(): Promise<void> {
  await keepRunningState().then(show, warn);
}

/** Settings reads it again as it opens: Windows has a list of its own for what starts at sign-in. */
export const refreshKeepRunning = loadKeepRunning;

const change = (asked: Promise<KeepRunningState>) =>
  asked.then(show, (error: unknown) => void toastError(messages(appMessages).settingNotSaved, { error }));
export const setKeepRunning = (on: boolean) => change(keepRunningSet(on));
export const setSignIn = (on: boolean) => change(signInSet(on));

/** What the close under way does. Not answered, a window that was to be kept is not ended by mistake. */
export const closeDoes = (): Promise<CloseDoes> =>
  keepRunningClose().catch((error: unknown) => {
    warn(error);
    return keepRunningStore.getState().on ? "hidden" : "quit";
  });

/** The first words were read: the window goes, and they are not said again. */
export async function closeAfterTelling(): Promise<void> {
  keepRunningStore.setState({ telling: false });
  await keepRunningHide().catch((error: unknown) => toastError(messages(appMessages).keepRunning.notHidden, { error }));
}

/** Ends the app, setting on or off, with what a close asks first. */
export async function quitApp(): Promise<void> {
  keepRunningStore.setState({ telling: false });
  await keepRunningQuit().catch((error: unknown) => toastError(messages(appMessages).keepRunning.notQuit, { error }));
}

/** Something is asked in the window: it comes back from wherever it is. */
export const showWindow = () => keepRunningShow(false).catch(warn);
