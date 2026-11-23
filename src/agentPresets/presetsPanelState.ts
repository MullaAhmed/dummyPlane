import { createStore, useStore } from "zustand";
import { agentsPanelStore, holdAgentsPanel, releaseAgentsPanel } from "@/agents/agentsPanelState";
import { openWorkWindows } from "@/agents/panelFold";
import { gitWindowStore } from "@/git/gitWindowStore";
import { reviewStore } from "@/review/reviewStore";
import { openSettings, settingsPageStore } from "@/settings/settingsStore";
import { workspacesStore } from "@/store/workspaces";

/*
 * The right rail's Presets panel. It stands in the right lane (shell/layout.ts), which has one occupant at a time: the
 * Agents panel or this one. Opening it folds an open Agents panel, which comes back when it closes; the Agents button
 * closes it; a work window that opens (review, git, Code Studio, Notes, the Settings page) closes it, as it folds the
 * Agents panel. Not saved: it opens when asked, never by itself.
 */

interface PresetsPanelState {
  open: boolean;
  /** It folded an open Agents panel: that one comes back when it closes, unless a work window holds it meanwhile. */
  heldAgents: boolean;
}

export const presetsPanelStore = createStore<PresetsPanelState>()(() => ({ open: false, heldAgents: false }));

export const usePresetsPanel = <T,>(selector: (state: PresetsPanelState) => T): T => useStore(presetsPanelStore, selector);

export function openPresetsPanel() {
  if (presetsPanelStore.getState().open) return;
  const agentsOpen = agentsPanelStore.getState().open;
  if (agentsOpen) holdAgentsPanel();
  presetsPanelStore.setState({ open: true, heldAgents: agentsOpen });
}

/** Its Close, or its rail button again: the Agents panel it folded comes back, unless a work window now holds it. */
export function closePresetsPanel() {
  const { open, heldAgents } = presetsPanelStore.getState();
  if (!open) return;
  presetsPanelStore.setState({ open: false, heldAgents: false });
  if (heldAgents && !Object.values(openWorkWindows()).some(Boolean)) releaseAgentsPanel();
}

export function togglePresetsPanel() {
  if (presetsPanelStore.getState().open) closePresetsPanel();
  else openPresetsPanel();
}

/** Closed by what takes the lane or the work area: the Agents panel held stays held, for the window to give it back. */
function giveWay() {
  if (presetsPanelStore.getState().open) presetsPanelStore.setState({ open: false, heldAgents: false });
}

/**
 * The panel gives way to the Agents panel opening and to a work window opening. Installed once by its host; returns
 * the stop.
 */
export function installPresetsPanelFold(): () => void {
  let windows = openWorkWindows();
  const checkWindows = () => {
    const now = openWorkWindows();
    const opened = (Object.keys(now) as (keyof typeof now)[]).some((w) => now[w] && !windows[w]);
    windows = now;
    if (opened) giveWay();
  };
  const stops = [
    agentsPanelStore.subscribe((s, before) => {
      if (s.open && !before.open) giveWay();
    }),
    reviewStore.subscribe(checkWindows),
    gitWindowStore.subscribe(checkWindows),
    workspacesStore.subscribe(checkWindows),
    settingsPageStore.subscribe(checkWindows),
  ];
  return () => stops.forEach((stop) => stop());
}

/** Opens Settings on the Agent presets section, where presets are made and edited. */
export const editPresets = () => openSettings("agent-presets");
