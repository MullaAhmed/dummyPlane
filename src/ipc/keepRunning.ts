import { call } from "./invoke";

/** dummyPlane with its window closed (src-tauri/src/background): Rust alone says what a close does. */

/** The start at sign-in: turned off in Windows' own list, or another copy of the app's, or not on this system. */
export type SignIn = "off" | "on" | "offInWindows" | "otherCopy" | "unavailable";
export interface KeepRunningState {
  on: boolean;
  signIn: SignIn;
}
/** What the close under way does: ends the app, waits for the first words to be read, or has hidden the window. */
export type CloseDoes = "quit" | "tell" | "hidden";

/** Asked at boot too: from then on Rust counts on this page to say and to ask. */
export const keepRunningState = () => call<KeepRunningState>("keep_running_state");
export const keepRunningSet = (on: boolean) => call<KeepRunningState>("keep_running_set", { on });
export const signInSet = (on: boolean) => call<KeepRunningState>("sign_in_set", { on });
export const keepRunningClose = () => call<CloseDoes>("keep_running_close");
export const keepRunningHide = () => call<void>("keep_running_hide");
export const keepRunningShow = (onlyIfAway: boolean) => call<void>("keep_running_show", { onlyIfAway });
export const keepRunningQuit = () => call<void>("keep_running_quit");
