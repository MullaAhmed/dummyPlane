import { expect, it } from "vitest";
import { readSource, sourceFiles } from "@/theme/cssBlocks";

/*
 * Every Settings page is one column on one left edge, and reaches as far as its kind says (docs/design-system.md,
 * Settings). The edge, the widths and the columns are `parts.tsx`'s: a page that sets its own drifts from the others, as
 * five did (the UI audit of 2026-12-25, R-09 and R-19). The Library's lists are one layout the same way, and theirs is
 * `libraryPage/kitParts.tsx`'s.
 */

/** What draws the pages' own frame: the sections and the pages beside their lists. */
const PAGES = [
  /^settings\/sections\/(?!.*\.(test|stories)\.)/,
  /^settings\/SettingsPage\.tsx$/,
  /^worktrees\/page\/(WorktreesSection|NewWorktrees|AgentsFolder|ScratchList)\.tsx$/,
  /^worktrees\/cleanup\/CleanupParts\.tsx$/,
  /^webAccess\/WebAccessSection\.tsx$/,
];

/** The Library's: every list, and every page a chosen row shows. */
const LIBRARY = [
  /^libraryPage\/(?!kitParts\.)(?!.*\.(test|stories)\.).*\.tsx$/,
  /^skills\/(SkillsSection|InstalledSkillPage)\.tsx$/,
  /^fleetTypes\/(FleetTypesSection|FleetTypeEditor|WorkflowTab|FleetTemplatePage)\.tsx$/,
  /^plugins\/(PluginsSection|PluginPage|FoundPlugin|MarketplacesPage|McpServerLine|parts)\.tsx$/,
  /^library\/(LibrarySection|ItemPage)\.tsx$/,
  /^library\/setup\/WaitingPage\.tsx$/,
  /^agentPresets\/(AgentPresetsSection|PresetEditor|PresetKit|TemplatePage|ProposalCard|SavedFooter|AddToPreset)\.tsx$/,
];

const pages = Object.entries(sourceFiles()).filter(([file]) => [...PAGES, ...LIBRARY].some((page) => page.test(file)));

it("finds the pages it holds", () => {
  for (const page of [...PAGES, ...LIBRARY]) expect(pages.some(([file]) => page.test(file)), String(page)).toBe(true);
});

it("leaves the page's edge, its width and its columns to the shared parts", () => {
  for (const [file, text] of pages) {
    expect(text.match(/(?<![\w-])max-w-(xl|[2-7]xl|screen)/g), `${file}: how far a page reaches is the shared parts', a line's length PROSE's`).toBeNull();
    expect(text.match(/(?<![\w-])p[xl]-6(?![\w.])/g), `${file}: the page's edge is PAGE_EDGE, or the Library's KIT_*`).toBeNull();
    expect(text.match(/(?<![\w-])columns-[[\d]/g), `${file}: one column, read from top to bottom`).toBeNull();
  }
});

it("gives a page one of two widths: a form's, or a list's with its detail", () => {
  const parts = readSource("settings/parts.tsx");
  const widths = /export const PAGE_WIDTH = \{(.*)\}/.exec(parts)![1];
  expect([...widths.matchAll(/(\w+): "\[--settings-end:/g)].map(([, name]) => name)).toEqual(["form", "list"]);
  expect(/export const PAGE_EDGE = "([^"]*)"/.exec(parts)![1]).toContain("var(--settings-end");
  const sections = [...readSource("settings/sections.tsx").matchAll(/\{ id: "([\w-]+)".*? width: "(\w+)" \}/g)].map(([, id, width]) => [id, width]);
  expect(sections).toHaveLength(8);
  expect(sections.filter(([, width]) => width === "list").map(([id]) => id)).toEqual(["menus"]);
});

it("draws each of the Library's lists with the same side, groups, rows and head", () => {
  for (const file of ["agentPresets/AgentPresetsSection.tsx", "fleetTypes/FleetTypesSection.tsx", "skills/SkillsSection.tsx", "plugins/PluginsSection.tsx", "library/LibrarySection.tsx"]) {
    const text = readSource(file);
    for (const part of ["<KitSide", "<KitGroup", "KIT_PAGE", "useKitSearch"]) expect(text, `${file}: ${part}`).toContain(part);
  }
  for (const file of ["agentPresets/PresetEditor.tsx", "agentPresets/TemplatePage.tsx", "agentPresets/ProposalCard.tsx", "fleetTypes/FleetTypeEditor.tsx", "fleetTypes/FleetTemplatePage.tsx", "skills/SkillsSection.tsx", "skills/InstalledSkillPage.tsx", "plugins/parts.tsx"]) {
    expect(readSource(file), `${file}: its head`).toContain("<KitHead");
  }
  // The plugins' and the shared items' pages take it through the plugins' own `Head`.
  for (const file of ["plugins/PluginPage.tsx", "plugins/FoundPlugin.tsx", "library/ItemPage.tsx", "library/setup/WaitingPage.tsx"]) expect(readSource(file), `${file}: its head`).toContain("<Head");
});
