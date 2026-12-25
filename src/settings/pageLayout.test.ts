import { expect, it } from "vitest";
import { sourceFiles } from "@/theme/cssBlocks";
import { PAGE_EDGE, PAGE_WIDTH } from "./parts";
import { SETTINGS_SECTIONS } from "./sections";

/*
 * Every Settings page is one column on one left edge, and reaches as far as its kind says (docs/design-system.md,
 * Settings). The edge, the widths and the columns are `parts.tsx`'s: a page that sets its own drifts from the others, as
 * five did (the UI audit of 2026-12-25, R-09 and R-19).
 */

/** What draws the pages' own frame: the sections and the pages beside their lists. */
const PAGES = [
  /^settings\/sections\/(?!.*\.(test|stories)\.)/,
  /^settings\/SettingsPage\.tsx$/,
  /^skills\/SkillsSection\.tsx$/,
  /^fleetTypes\/(FleetTypesSection|FleetTypeEditor|WorkflowTab|FleetTemplateGallery)\.tsx$/,
  /^plugins\/(PluginsSection|PluginPage|FindPlugins|MarketplacesPage|parts)\.tsx$/,
  /^library\/(LibrarySection|ItemPage)\.tsx$/,
  /^library\/setup\/WaitingPage\.tsx$/,
  /^agentPresets\/(AgentPresetsSection|PresetEditor|PresetKit|SavedFooter)\.tsx$/,
  /^worktrees\/page\/(WorktreesSection|NewWorktrees|AgentsFolder|ScratchList)\.tsx$/,
  /^worktrees\/cleanup\/CleanupParts\.tsx$/,
  /^webAccess\/WebAccessSection\.tsx$/,
];

/** Files another branch holds until it lands: they move to the parts then. */
const PENDING = new Set<string>([]);

const pages = Object.entries(sourceFiles()).filter(([file]) => PAGES.some((page) => page.test(file)) && !PENDING.has(file));

it("finds the pages it holds", () => {
  for (const page of PAGES) expect(pages.some(([file]) => page.test(file)) || PENDING.size > 0, String(page)).toBe(true);
});

it("leaves the page's edge, its width and its columns to the shared parts", () => {
  for (const [file, text] of pages) {
    expect(text.match(/(?<![\w-])max-w-(xl|[2-7]xl|screen)/g), `${file}: how far a page reaches is PAGE_WIDTH's, a line's length PROSE's`).toBeNull();
    expect(text.match(/(?<![\w-])p[xl]-6(?![\w.])/g), `${file}: the page's edge is PAGE_EDGE`).toBeNull();
    expect(text.match(/(?<![\w-])columns-[[\d]/g), `${file}: one column, read from top to bottom`).toBeNull();
  }
});

it("gives a page one of two widths: a form's, or a list's with its detail", () => {
  expect(Object.keys(PAGE_WIDTH)).toEqual(["form", "list"]);
  const lists = SETTINGS_SECTIONS.filter((section) => section.width === "list").map((section) => section.id);
  expect(lists).toEqual(["agent-presets", "fleets", "skills", "plugins", "library", "menus"]);
  expect(PAGE_EDGE).toContain("var(--settings-end");
});
