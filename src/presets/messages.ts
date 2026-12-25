import { defineMessages, plural } from "@/i18n";
import { clip } from "@/agents/taskSummary";
import type { DeployResult } from "./deploy";

/** Texts of the team presets. */
export const presetsMessages = defineMessages({
  section: "Teams",
  notRead: "The list of presets could not be read: nothing changed",
  save: "Save the team as a preset…",
  saveKeywords: ["team", "preset", "save", "topology"],
  deploy: (name: string, agents: number) => `Deploy team: ${name} (${plural(agents, "agent", "agents")})`,
  deployKeywords: (name: string) => ["team", "preset", "deploy", "place", "launch", name],
  remove: (name: string) => `Delete saved team: ${name}`,
  removeKeywords: (name: string) => ["team", "preset", "delete", "remove", name],
  dialog: {
    title: "Save the team as a preset",
    description: "The groups, their agents and the linked fleets are kept; no instructions and no missions",
    nameLabel: "Preset name",
    placeholder: "Dev HQ",
    save: "Save",
    cancel: "Cancel",
    replaces: (name: string) => `Replaces the preset “${name}”`,
  },
  toast: {
    saved: (name: string) => `Saved team “${clip(name, 30)}” saved`,
    nothing: "No group with agents to save",
    noCanvas: "No workspace on screen",
    noCanvasNext: "Open a project to save its team",
    full: "Too many presets",
    fullNext: "Delete one first: 50 at most",
    removed: (name: string) => `Saved team “${clip(name, 30)}” deleted`,
    undo: "Undo",
    restoredAs: (name: string) => `Preset restored as “${clip(name, 24)}”`,
    restoredAsNext: "Its old name is taken",
    deployed: (name: string) => `Team “${clip(name, 30)}” deployed`,
    deployedCounts: (r: DeployResult) => `${plural(r.groups, "group", "groups")}, ${plural(r.agents, "agent", "agents")}, ${plural(r.fleets, "fleet", "fleets")}`,
    substituted: (count: number) => `${plural(count, "agent uses", "agents use")} the default instead`,
    substitutedNext: (count: number) => (count === 1 ? "Its own is not on this computer" : "Theirs are not on this computer"),
    fleetsSkipped: (count: number) => `${plural(count, "fleet", "fleets")} not placed`,
    fleetsSkippedNext: (clis: string) => `Fleets need ${clis}`,
    failed: "Could not change the presets",
  },
});
