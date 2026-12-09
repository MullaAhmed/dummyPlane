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
    subagentTerminals: "An agent delegates with spawn_agent and its sub-agents open as terminals. Off, Claude's own sub-agents and workflows run and show as read-only mirrors.",
    maxSpawned: "Sub-agents opened with spawn_agent that may run at once, all trees together",
    stopFinished: "A sub-agent that reported done and shrank to its card stops a minute later, its screen and conversation kept",
    modelRouter: "The level of a sub-agent's or a mission agent's task picks its model, unless a terminal's or a Fleet's own switch is off",
    nativeNotifications: "When an agent asks or finishes while dummyPlane is in the background. The notice in the window shows either way.",
    followWaiting: "The view moves to an agent that starts waiting for you",
    finishAlerts: "A main agent that reports or ends its turn says so",
    cornerWidget: "While dummyPlane is minimized, a small window in the corner of the screen lists the agents waiting for you and the unread notifications. A click brings dummyPlane back on that agent.",
    autoArrange: "The canvas tidies itself whenever a node opens or closes. It moves what you placed by hand.",
    arrangeLayout: "The shape Arrange, a group's Arrange and Auto-arrange give the canvas",
    autoUpdates: "Looks for a new version shortly after the start, then every 6 hours",
    help: "What dummyPlane sees on this PC, and its logs to attach to a problem report",
  },
});
