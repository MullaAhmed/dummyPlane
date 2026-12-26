import { createStore, useStore } from "zustand";
import { focusOpener } from "@/lib/focusReturn";
import { closeSettings, keyboardFree, whenDrawn } from "@/settings/settingsStore";
import { projectsStore } from "@/store/projects";
import { isLibrary, useWorkspaces, workspacesStore, type WorkspacesState } from "@/store/workspaces";
import type { LibrarySectionId } from "./sectionIds";

/*
 * Where the Library page is, and on which section: the one place to browse and edit agent presets, fleet types, skills
 * and plugins, and what the project shares. In a project it is a tab, as Settings is; with none open, a page over Home.
 */

interface LibraryPageState {
  /** Whether the page over Home is open. */
  open: boolean;
  /** The section asked for, or shown last. */
  section: LibrarySectionId;
}

export const libraryPageStore = createStore<LibraryPageState>()(() => ({ open: false, section: "presets" }));

export const useLibraryPage = <T,>(selector: (state: LibraryPageState) => T): T => useStore(libraryPageStore, selector);

const tabOnScreen = (s: Pick<WorkspacesState, "workspaces" | "activeId">) => isLibrary(s.workspaces.find((w) => w.id === s.activeId));

/** Whether the Library is the tab on screen (the rail's "you are here"). */
export const useLibraryTabOnScreen = (): boolean => useWorkspaces(tabOnScreen);

export function showLibrarySection(section: LibrarySectionId) {
  libraryPageStore.setState({ section });
}

/** Closes the page over Home. The project's tab closes from the tab strip. */
export function closeLibrary() {
  if (libraryPageStore.getState().open) libraryPageStore.setState({ open: false });
}

/** Opens the Library on `section`, or on the one shown last. Any code may call it: `openLibrary("skills")`. */
export function openLibrary(section?: LibrarySectionId) {
  if (section) showLibrarySection(section);
  const opener = focusOpener();
  closeSettings();
  if (projectsStore.getState().view !== "project" || !workspacesStore.getState().openLibrary()) {
    libraryPageStore.setState({ open: true });
    return;
  }
  closeLibrary();
  whenDrawn("[data-library-page]", null, (page) => {
    if (keyboardFree(opener)) enterLibrary(page);
  });
}

/** Gives the page the keyboard: the chosen section's tab. */
export function enterLibrary(root: ParentNode | null = document.querySelector("[data-library-page]")) {
  root?.querySelector<HTMLElement>('[data-library-tabs] [role="tab"][data-state="active"]')?.focus({ preventScroll: true });
}
