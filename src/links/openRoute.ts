import { setThreadOpener } from "./route";

/** In dummyPlane's window: the engine's side is loaded on the first thread link pressed. */
export function installThreadLinks() {
  setThreadOpener((_ref, url) => void import("./openLink").then(({ openLinkText }) => openLinkText(url, "outside")));
}
