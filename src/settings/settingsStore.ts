import { createStore, useStore } from "zustand";
import { focusOpener } from "@/lib/focusReturn";
import { projectsStore } from "@/store/projects";
import { isSettings, useWorkspaces, workspacesStore, type WorkspacesState } from "@/store/workspaces";
import type { SettingsSectionId } from "./sectionIds";
import { REVEAL } from "./reveal";

/*
 * Where Settings is, and on which section. In an open project it is the project's Settings tab, a workspace tab as
 * Notes is (`SettingsWorkspace`): created the first time, selected after. With no project open, it is the floating
 * page (`SettingsHost`). Light on purpose: the gear menu, the palette and the Agents panel import it, the page and its
 * sections stay out of their modules. The section ids stand apart from the registry (`sectionIds.ts`).
 */

interface SettingsPageState {
  /** Whether the floating page is open: Settings with no project open, or when the project's tab could not open. */
  open: boolean;
  /**
   * The section asked for, or shown last: the page opens on it again when none is asked. Null until one was, and
   * the page then shows the registry's first.
   */
  section: SettingsSectionId | null;
}

export const settingsPageStore = createStore<SettingsPageState>()(() => ({ open: false, section: null }));

export const useSettingsPage = <T,>(selector: (state: SettingsPageState) => T): T => useStore(settingsPageStore, selector);

const tabOnScreen = (s: Pick<WorkspacesState, "workspaces" | "activeId">) => isSettings(s.workspaces.find((w) => w.id === s.activeId));

/** Whether the project's Settings tab is the workspace on screen, read outside React. */
export const settingsTabOnScreen = (): boolean => tabOnScreen(workspacesStore.getState());

/** Whether the project's Settings tab is the workspace on screen (the gear's "you are here"). */
export const useSettingsTabOnScreen = (): boolean => useWorkspaces(tabOnScreen);

/** Whether Settings is what shows: the floating page, or the project's tab with its project on screen. */
export const settingsShows = (): boolean => settingsPageStore.getState().open || (projectsStore.getState().view === "project" && settingsTabOnScreen());

/** The tab left for another, the last one that was not Settings: where `leaveSettings` goes back. */
let cameFrom: string | null = null;
workspacesStore.subscribe((s, before) => {
  if (s.activeId !== before.activeId && !tabOnScreen(before)) cameFrom = before.activeId;
});

/** Back from Settings: the floating page closes; the project's tab gives way to the tab shown before it, else a canvas. */
export function leaveSettings() {
  stopWaitingForSettings();
  if (settingsPageStore.getState().open) return closeSettings();
  const { workspaces, lastCanvasId, select } = workspacesStore.getState();
  const back = [cameFrom, lastCanvasId].find((id) => workspaces.some((w) => w.id === id && !isSettings(w))) ?? workspaces.find((w) => !isSettings(w))?.id;
  if (back) select(back);
}

/** How long a request waits for the page, or what it names inside it, to be drawn: a tab created, a section loaded. */
const WAIT_MS = 5000;

/** The last request's wait for the page: a newer request ends it. */
let stopWaiting: (() => void) | null = null;

/** Ends the wait of the last request, if it still waits (a newer request; a test's teardown). */
export function stopWaitingForSettings() {
  stopWaiting?.();
  stopWaiting = null;
}

/**
 * Calls `then` with the page `pageSelector` names, and what `selector` names inside it, once both are drawn: looked for after the
 * next frame (a section asked for has replaced the one shown by then), then as soon as it appears, for `WAIT_MS` at
 * most. The last request alone waits.
 */
export function whenDrawn(pageSelector: string, selector: string | null, then: (page: HTMLElement, target: HTMLElement) => void) {
  stopWaitingForSettings();
  const find = () => {
    const page = document.querySelector<HTMLElement>(pageSelector);
    const target = page && selector ? page.querySelector<HTMLElement>(selector) : page;
    return page && target ? { page, target } : null;
  };
  let observer: MutationObserver | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const look = () => {
    const found = find();
    if (!found) return false;
    stopWaitingForSettings();
    then(found.page, found.target);
    return true;
  };
  const frame = requestAnimationFrame(() => {
    if (look()) return;
    observer = new MutationObserver(look);
    observer.observe(document.body, { childList: true, subtree: true });
    timer = setTimeout(stopWaitingForSettings, WAIT_MS);
  });
  stopWaiting = () => {
    cancelAnimationFrame(frame);
    observer?.disconnect();
    clearTimeout(timer);
  };
}

/**
 * Nothing took the keyboard since Settings was asked for: it is where it was then, or nowhere. What took it keeps it, a
 * field of the page included (a fresh preset's name, ready to type) and a dialog a section opened (a template's).
 */
export function keyboardFree(opener: HTMLElement | null): boolean {
  const active = document.activeElement;
  return !active || active === document.body || !active.isConnected || active === opener;
}

/**
 * Shows Settings on `section`, or on the one shown last, and brings what `reveal` names into view once it is drawn.
 * In a project, its tab is selected (created the first time) and takes the keyboard once drawn, unless something else
 * took it meanwhile; with none open, or when the tab could not open, the floating page opens, and takes it as it mounts.
 */
async function showSettings(section: SettingsSectionId | undefined, reveal: string | null): Promise<void> {
  settingsPageStore.setState((s) => ({ section: section ?? s.section }));
  const opener = focusOpener();
  let tab: string | null = null;
  if (projectsStore.getState().view === "project") {
    tab = await workspacesStore
      .getState()
      .openSettings()
      .catch((error: unknown) => {
        console.warn("settings tab not opened, the floating page opens", error);
        return null;
      });
  }
  if (tab === null) settingsPageStore.setState({ open: true });
  else closeSettings();
  if (tab === null && reveal === null) return;
  whenDrawn("[data-settings-page]", reveal, (page, target) => {
    if (tab !== null && keyboardFree(opener)) enterSettings(page);
    if (reveal === null) return;
    target.dispatchEvent(new CustomEvent(REVEAL, { bubbles: true }));
    target.scrollIntoView({ block: "start" });
  });
}

/**
 * Opens Settings on `section`, or on the one shown last: the project's tab, or the floating page with no project open.
 * Open already, it shows that section. Any code may call it, a section's id being the registry's:
 * `openSettings("agents")`.
 */
export function openSettings(section?: SettingsSectionId): Promise<void> {
  return showSettings(section, null);
}

/** Shows another section of the open page (its list's choice). */
export function showSettingsSection(section: SettingsSectionId) {
  settingsPageStore.setState({ section });
}

/** Closes the floating page. The project's tab closes as every tab does, from the tab strip. */
export function closeSettings() {
  if (settingsPageStore.getState().open) settingsPageStore.setState({ open: false });
}

/** Whether Settings is on screen, the project's tab or the floating page, read outside React (the work windows' fold, the palette). */
export const settingsOpen = (): boolean => settingsPageStore.getState().open || settingsTabOnScreen();

/**
 * Opens Settings on `section` and brings what `selector` names inside it into view once it is drawn, the tab created
 * and the section loaded included (the palette's deep links: "Models by level" stands below the fold at the window's
 * smallest size).
 */
export function openSettingsAt(section: SettingsSectionId, selector: string): Promise<void> {
  return showSettings(section, selector);
}

/** Takes the search's mark off the row it went to. */
export function unmarkSettings() {
  for (const marked of document.querySelectorAll("[data-found]")) marked.removeAttribute("data-found");
}

/**
 * Brings what `at` names in `section` of the page on screen into view and marks it, once drawn, leaving the keyboard where
 * it is. A row not always drawn names in `or` what is, and is shown in its place; `group` marks the group around it.
 */
export function markInSettings(section: SettingsSectionId, at: string, or?: string, group = false) {
  const inside = `[data-section-content="${section}"] `;
  whenDrawn("[data-settings-page]", inside + (or ?? at), (page, anchor) => {
    const target = page.querySelector<HTMLElement>(inside + at) ?? anchor;
    // A folded group opens first.
    target.dispatchEvent(new CustomEvent(REVEAL, { bubbles: true }));
    const marked = (group ? target.closest<HTMLElement>("[data-settings-group]") : null) ?? target;
    marked.setAttribute("data-found", "");
    marked.scrollIntoView?.({ block: "center" });
  });
}

/** Gives the page the keyboard: the chosen section's row of its list. False when the page is not on screen. */
export function enterSettings(root: ParentNode | null = document.querySelector("[data-settings-page]")): boolean {
  const row = root?.querySelector<HTMLElement>('[role="tab"][data-state="active"]');
  row?.focus({ preventScroll: true });
  return row != null;
}
