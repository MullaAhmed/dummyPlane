import { defineMessages } from "@/i18n";

/** The Library page's own words: its frame, and what its four lists say alike. */
export const libraryPageMessages = defineMessages({
  title: "Library",
  close: "Close the Library",
  /** In Settings, over the way there. */
  settingsHint: "Presets, skills, plugins",
  sections: { presets: "Presets", fleets: "Fleet types", skills: "Skills", plugins: "Plugins", shared: "Shared" },
  /** A section's error, in the crash notice's words: what failed. */
  scope: (section: string) => `the Library's ${section}`,
  search: { presets: "Search presets", fleets: "Search fleet types", skills: "Search skills", plugins: "Search plugins", shared: "Search what is shared" },
  /** The filter over a list, the same in all of them. */
  filter: "Show",
  all: "All",
  inProject: "In this project",
  templates: "Templates",
  onThisPc: "On this PC",
  installed: "Installed",
  available: "Available",
  add: "Add",
  /** A template, or a plugin found, that the project has already. */
  here: "In this project",
  noMatch: (query: string) => `Nothing matches “${query}”`,
  clearSearch: "Clear the search",
  noneYet: "None yet",
  inPresets: "In presets",
  inNoPreset: "No preset names it",
  addToPreset: "Add to a preset",
  addToPresetLabel: (name: string) => `Add ${name} to a preset`,
  noPresets: "No preset here can take it",
  sideWidth: "Resize the list",
  readingPresets: "Reading what the presets can take…",
});
