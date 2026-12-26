import { flushAll } from "@/lib/flush";
import { holdQuit } from "@/studio/studioStore";
import { closeDoes, keepRunningStore, showWindow } from "./keepRunning";

/**
 * Runs when the window is asked to close, before it is destroyed. A field being
 * edited (a terminal or workspace title) saves on blur, but WebView2 does not
 * blur it when the window closes, so it is blurred here first. The code
 * studio's unsaved changes are the user's to decide on: the window waits, and comes back for that when Quit was picked
 * by the clock. A close that only hides the window saves too, and asks nothing: what is unsaved stays in the page.
 */
export async function saveBeforeClose(event?: { preventDefault: () => void }): Promise<void> {
  const does = await closeDoes();
  if (does !== "quit") {
    event?.preventDefault();
    if (does === "tell") keepRunningStore.setState({ telling: true });
    else await saveEverything();
    return;
  }
  if (holdQuit()) {
    event?.preventDefault();
    void showWindow();
    return;
  }
  await saveEverything();
}

/** The scene, the nodes and the field being edited, whoever asks. */
export async function saveEverything(): Promise<void> {
  const active = document.activeElement;
  if (active instanceof HTMLElement) active.blur();
  await flushAll();
}
