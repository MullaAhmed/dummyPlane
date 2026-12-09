import { defineMessages } from "@/i18n";

/**
 * The Settings page's own words: its frame, its sections' names and what each setting does. The settings' labels
 * are the gear menu's (`shellMessages.settings`), so a setting reads the same in both places.
 */
export const settingsMessages = defineMessages({
  title: "Settings",
  close: "Close settings",
  /** The list of sections, for a screen reader. */
  sectionList: "Sections",
  /** The gear menu's way to the page. */
  allSettings: "All settings…",
  sections: {
    appearance: "Appearance",
    agents: "Agents",
    agentPresets: "Agent presets",
    fleets: "Fleets",
    alerts: "Alerts",
    canvas: "Canvas",
    menus: "Menus",
    updates: "Updates",
    help: "Help",
  },
  /** A section's error, in the crash notice's words: what failed. */
  sectionScope: (section: string) => `the ${section} settings`,
  groups: {
    launch: "Launch",
    fleet: "Fleet",
    subagents: "Sub-agents",
    modelRouter: "Model router",
    layout: "Layout",
  },
  fleetAgent: "Fleet agent",
  defaultAgent: "Default agent",
  /** The first choice, and the one a fresh install has: no CLI is fixed. */
  defaultLast: "The one you launched last",
  /** On the row of a CLI that is not on this PC: greyed, and why. */
  defaultNotInstalled: "Not installed",
  hints: {
    defaultAgent: "What New console, the ring's first wedge, the ＋ menu's tick and Compose's slots start",
    theme: "The canvas, the panels and the terminals follow it",
    fleetAgent: "The Fleet runs on this CLI, and so does every agent it starts",
    change: "Change…",
    subagentTerminals: "Sub-agents open as terminals you can type into. Off: read-only mirrors",
    maxSpawned: "Sub-agents opened with spawn_agent that may run at once, all trees together",
    stopFinished: "A finished sub-agent stops after a minute; its screen is kept",
    modelRouter: "Each task's level picks its model",
    nativeNotifications: "When an agent asks or finishes while dummyPlane is in the background",
    followWaiting: "The view moves to an agent that starts waiting for you",
    finishAlerts: "A main agent that reports or ends its turn says so",
    cornerWidget: "While minimized, a corner window lists who waits and what is unread",
    autoArrange: "The canvas tidies itself whenever a node opens or closes. It moves what you placed by hand.",
    arrangeLayout: "The shape Arrange, a group's Arrange and Auto-arrange give the canvas",
    autoUpdates: "Looks for a new version shortly after the start, then every 6 hours",
    help: "What dummyPlane sees here, and logs for a report",
  },
});
