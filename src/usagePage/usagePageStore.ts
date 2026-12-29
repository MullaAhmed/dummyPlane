import { focusOpener } from "@/lib/focusReturn";
import { closeSettings, keyboardFree, whenDrawn } from "@/settings/settingsStore";
import { projectsStore } from "@/store/projects";
import { isUsage, useWorkspaces, workspacesStore, type WorkspacesState } from "@/store/workspaces";

/*
 * Where the Usage page is: a tab of the open project, as Settings is one. The title bar's meter, the ＋ menu, the palette
 * and the Chat view's own ways there all open this one. Light on purpose: what opens it does not load it.
 */

const tabOnScreen = (s: Pick<WorkspacesState, "workspaces" | "activeId">) => isUsage(s.workspaces.find((w) => w.id === s.activeId));

/** Whether Usage is the tab on screen (the meter's "you are here"). */
export const useUsageTabOnScreen = (): boolean => useWorkspaces(tabOnScreen);

/** Shows the project's Usage tab, opened the first time, selected after; it takes the keyboard unless something else did meanwhile. */
export function openUsage() {
  if (projectsStore.getState().view !== "project") return;
  const opener = focusOpener();
  closeSettings();
  if (!workspacesStore.getState().openUsage()) return;
  whenDrawn("[data-usage-page]", null, (page) => {
    if (keyboardFree(opener)) page.focus({ preventScroll: true });
  });
}
