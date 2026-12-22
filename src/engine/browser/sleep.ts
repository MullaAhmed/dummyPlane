/**
 * The app's side of the browser's sleep: the rule (`./sleepRule.ts`, shared with the Chat view's client) closing tabs
 * through the app's engine link.
 */
import { engineLink } from "../link";
import { createTabSleep } from "./sleepRule";

export * from "./sleepRule";

/** The app's tabs asleep: closed through the engine link of the moment. */
export const tabSleep = createTabSleep((threadId, tabId) => {
  const on = engineLink.connection;
  return on ? on.call("preview.close", { threadId, tabId }) : Promise.reject(new Error("The engine is not connected"));
});
