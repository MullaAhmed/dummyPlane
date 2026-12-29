import { foldEditPanel } from "@/canvas/editPanel";
import { chatViewStore } from "@/chat/chatViewStore";
import { gitWindowStore } from "@/git/gitWindowStore";
import { libraryPageStore } from "@/libraryPage/libraryPageStore";
import { reviewStore } from "@/review/reviewStore";
import { settingsOpen, settingsPageStore } from "@/settings/settingsStore";
import { screenTabId, screenWorkspaces } from "@/store/screen";
import { isCanvas, isCode, isLibrary, isNotes, isOutput, isUsage, workspacesStore } from "@/store/workspaces";
import { holdAgentsPanel, releaseAgentsPanel } from "./agentsPanelState";

const WINDOWS = ["review", "git", "code", "notes", "library", "usage", "settings", "output", "chat"] as const;

/** Which work windows are on screen: the review panel, the git window, the Code Studio, Notes, Library and Usage workspaces, Settings (its tab or its floating page), an output shown large in its tab, and the chat view (its list stands at its left: the panel can be opened again beside it). */
export function openWorkWindows(): Record<(typeof WINDOWS)[number], boolean> {
  const workspaces = screenWorkspaces();
  const activeId = screenTabId();
  const active = workspaces.find((w) => w.id === activeId);
  return {
    review: reviewStore.getState().nodeId !== null,
    git: gitWindowStore.getState().path !== null,
    code: isCode(active),
    notes: isNotes(active),
    library: isLibrary(active) || libraryPageStore.getState().open,
    usage: isUsage(active),
    settings: settingsOpen(),
    output: isOutput(active),
    chat: chatViewStore.getState().open && isCanvas(active),
  };
}

/**
 * What a work window that opens folds: the right lane's occupant (shell/layout.ts), the Agents panel, and an open Edit panel.
 * - A work window that opens folds the Agents panel, and it comes back when the last one goes if it
 *   was open before. A panel the person reopened over a window is folded again by the next one that opens (a review to
 *   the git window, Code Studio to Notes): their choice holds until the window it was made over closes. So the
 *   occupant is always newer than any open window, and stands above it where the window cannot start beside it.
 * - The window folds an open Edit panel too, back to the pencil in its node's header: the panel stands on the canvas,
 *   under the windows, and the window would hide it. The Edit panel stands beside its node, not in the lane: it and the
 *   Agents panel never fold each other.
 * Returns the stop.
 */
export function installPanelFold(): () => void {
  let was = openWorkWindows();
  if (WINDOWS.some((w) => was[w])) holdAgentsPanel();
  const check = () => {
    const now = openWorkWindows();
    const opened = WINDOWS.some((w) => now[w] && !was[w]);
    const anyBefore = WINDOWS.some((w) => was[w]);
    const anyNow = WINDOWS.some((w) => now[w]);
    was = now;
    if (opened) {
      holdAgentsPanel();
      foldEditPanel();
    } else if (anyBefore && !anyNow) releaseAgentsPanel();
  };
  const stops = [reviewStore.subscribe(check), gitWindowStore.subscribe(check), workspacesStore.subscribe(check), settingsPageStore.subscribe(check), chatViewStore.subscribe(check)];
  return () => stops.forEach((stop) => stop());
}
