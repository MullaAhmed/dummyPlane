import { startShownStore } from "@/agents/startQuestion";
import { keepRunningShow } from "@/ipc/keepRunning";
import { webAccessStore } from "@/webAccess/store";
import { onUnshown } from "./osNotify";

const back = () => void keepRunningShow(true).catch((error: unknown) => console.warn("the window did not come back", error));

/**
 * For the app's life: what only the person at the PC can answer brings a closed window back, where no Windows notification
 * says it. Never both. A question a browser may answer too leaves the window closed while browsers are let in. What others
 * wrote in a project's setup is asked about in the window alone, and no notification says so.
 */
export function installBringBack(): () => void {
  const offNotices = onUnshown(({ onlyHere }) => {
    if (onlyHere === true || webAccessStore.getState().access.url === null) back();
  });
  const offSetup = startShownStore.subscribe(({ shown }, before) => {
    if (shown !== null && before.shown === null) back();
  });
  return () => {
    offNotices();
    offSetup();
  };
}
