import { createStore, useStore } from "zustand";
import type { SettingsSectionId } from "./sections";

/*
 * Whether the Settings page is open, and on which section. Light on purpose: the gear menu, the palette and the
 * Agents panel import it, the page and its sections stay out of their modules. The section ids are the registry's
 * (`sections.tsx`), read here as a type only.
 */

interface SettingsPageState {
  open: boolean;
  /**
   * The section asked for, or shown last: the page opens on it again when none is asked. Null until one was, and
   * the page then shows the registry's first.
   */
  section: SettingsSectionId | null;
}

export const settingsPageStore = createStore<SettingsPageState>()(() => ({ open: false, section: null }));

export const useSettingsPage = <T,>(selector: (state: SettingsPageState) => T): T => useStore(settingsPageStore, selector);

/**
 * Opens the Settings page on `section`, or on the one shown last. Open already, it shows that section. Any code may
 * call it, a section's id being the registry's: `openSettings("agent-presets")`.
 */
export function openSettings(section?: SettingsSectionId) {
  settingsPageStore.setState((s) => ({ open: true, section: section ?? s.section }));
}

/** Shows another section of the open page (its list's choice). */
export function showSettingsSection(section: SettingsSectionId) {
  settingsPageStore.setState({ section });
}

export function closeSettings() {
  if (settingsPageStore.getState().open) settingsPageStore.setState({ open: false });
}

/** Whether the page is open, read outside React (the work windows' fold, the palette). */
export const settingsOpen = (): boolean => settingsPageStore.getState().open;

/** Gives the page the keyboard: the chosen section's row of its list. False when the page is not on screen. */
export function enterSettings(root: ParentNode | null = document.querySelector("[data-settings-page]")): boolean {
  const row = root?.querySelector<HTMLElement>('[role="tab"][data-state="active"]');
  row?.focus({ preventScroll: true });
  return row != null;
}
