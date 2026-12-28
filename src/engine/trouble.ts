import { createStore } from "zustand";
import type { ChatLink } from "./chatStore";
import { failedLink } from "./failedLink";
import { engineLink } from "./link";

/**
 * Why the engine cannot be reached, for what waits on it and is no chat of its own (the Chat view's page). As on a card, a
 * failure stays in view through the next tries, until one succeeds. `trying`: the person asked for the try under way.
 */
export const engineTrouble = createStore<{ failed: ChatLink | null; trying: boolean }>()(() => ({ failed: null, trying: false }));

const read = () => {
  const { link } = engineLink;
  if (link.phase === "connected" || link.phase === "off") engineTrouble.setState({ failed: null, trying: false });
  else if (link.phase === "blocked" || (link.phase === "waiting" && link.error !== null)) engineTrouble.setState({ failed: failedLink(link.error), trying: false });
  // Only lost: nothing failed yet.
  else if (link.phase === "waiting") engineTrouble.setState({ trying: false });
};
engineLink.onChange(read);
read();

/** Try again: the engine is tried now, for the page and for every card, a wait or a block notwithstanding. */
export function retryEngine() {
  if (engineLink.link.phase === "connected") return;
  engineTrouble.setState({ trying: true });
  engineLink.want();
  engineLink.retryNow();
}
