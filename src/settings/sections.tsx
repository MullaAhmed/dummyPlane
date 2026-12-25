import type { ComponentType } from "react";
import { Bot, FolderGit2, Globe, Library, Menu, Network, Palette, Plug, ScrollText, Settings, SlidersHorizontal, type LucideIcon } from "lucide-react";
import { FUNCTIONS_SHORTCUT } from "@/commands/shortcuts";
import { keyLabel } from "@/i18n/format";
import { lazyAhead } from "@/lib/lazyAhead";
import type { settingsMessages } from "./messages";
import type { SettingsSectionId } from "./sectionIds";
import { AgentsSection } from "./sections/AgentsSection";
import { GeneralSection } from "./sections/GeneralSection";
import { ThemesSection } from "./sections/ThemesSection";

/*
 * The Settings page's sections, in the order of its list: the one place a section is registered. The page
 * (`SettingsPage.tsx`) draws the list from it and shows the chosen section's component; nothing else names them.
 *
 * To add a section, add an entry: a new `id` (what `openSettings(id)` takes), its name in `settingsMessages.sections`,
 * a lucide icon, its component and, if it helps, a `description` (one line under its name). The page draws every
 * section's head (`SectionHeader`, `parts.tsx`): its name and that line, at one place; no section names itself.
 * `layout` says who lays out what stands under the head:
 * - "form": the page does. The section's component returns its groups (`SettingsGroup`, `parts.tsx`) and the page
 *   sets them one under the other on its edge, scrolling under the head.
 * - "full": the section does, on the whole right side under the head (a list beside tabs, say). The page gives it a
 *   flex column with no padding and no scroll: the section scrolls what it needs to.
 * `width` says how far the page reaches: "form", or "list" where a list stands beside what its chosen row shows.
 * A component may be loaded on its own (`lazyAhead(() => import(…))`, `@/lib/lazyAhead`): the page waits behind a quiet
 * frame only for an opening that comes before its code.
 */

type SettingsText = typeof settingsMessages;

export interface SettingsSection {
  readonly id: string;
  readonly label: (t: SettingsText) => string;
  readonly icon: LucideIcon;
  /** One line under the section's name, in the page's header: what it holds. */
  readonly description?: (t: SettingsText) => string;
  readonly component: ComponentType;
  readonly layout: "form" | "full";
  readonly width: "form" | "list";
}

// Agent presets' own module (card 3 owns `src/agentPresets/`): loaded on its own.
const AgentPresetsSection = lazyAhead(() => import("@/agentPresets/AgentPresetsSection"));
// Fleet types' too (`src/fleetTypes/`): it reads the agent presets, so it comes after them.
const FleetTypesSection = lazyAhead(() => import("@/fleetTypes/FleetTypesSection"));
// Skills' too (`src/skills/`): the project's skills, dummyPlane's own and the CLIs' folders'.
const SkillsSection = lazyAhead(() => import("@/skills/SkillsSection"));
// Plugins' too (`src/plugins/`): the CLIs' plugins and the marketplaces they come from.
const PluginsSection = lazyAhead(() => import("@/plugins/PluginsSection"));
// The Library's (`src/library/`): what the project's people share. Loaded on its own, so nothing an agent reaches holds it.
const LibrarySection = lazyAhead(() => import("@/library/LibrarySection"));
// Worktrees' too (`src/worktrees/page/`): which may be removed, and what a new one starts from.
const WorktreesSection = lazyAhead(() => import("@/worktrees/page/WorktreesSection"));
// Web access's too (`src/webAccess/`): the chats in the person's own browser.
const WebAccessSection = lazyAhead(() => import("@/webAccess/WebAccessSection"));
// Menus' too: the editor of the menus' layouts (`src/menus/`).
const MenusSection = lazyAhead(() => import("./sections/MenusSection"));

export const SETTINGS_SECTIONS = [
  { id: "general", label: (t) => t.sections.general, icon: Settings, description: (t) => t.descriptions.general, component: GeneralSection, layout: "form", width: "form" },
  { id: "themes", label: (t) => t.sections.themes, icon: Palette, description: (t) => t.descriptions.themes, component: ThemesSection, layout: "form", width: "form" },
  { id: "agents", label: (t) => t.sections.agents, icon: Bot, description: (t) => t.descriptions.agents, component: AgentsSection, layout: "form", width: "form" },
  { id: "agent-presets", label: (t) => t.sections.agentPresets, icon: SlidersHorizontal, description: (t) => t.descriptions.agentPresets, component: AgentPresetsSection, layout: "full", width: "list" },
  { id: "fleets", label: (t) => t.sections.fleets, icon: Network, description: (t) => t.descriptions.fleets, component: FleetTypesSection, layout: "full", width: "list" },
  { id: "skills", label: (t) => t.sections.skills, icon: ScrollText, description: (t) => t.descriptions.skills, component: SkillsSection, layout: "full", width: "list" },
  { id: "plugins", label: (t) => t.sections.plugins, icon: Plug, description: (t) => t.descriptions.plugins, component: PluginsSection, layout: "full", width: "list" },
  { id: "library", label: (t) => t.sections.library, icon: Library, description: (t) => t.descriptions.library, component: LibrarySection, layout: "full", width: "list" },
  { id: "worktrees", label: (t) => t.sections.worktrees, icon: FolderGit2, description: (t) => t.descriptions.worktrees, component: WorktreesSection, layout: "full", width: "form" },
  { id: "web-access", label: (t) => t.sections.webAccess, icon: Globe, description: (t) => t.descriptions.webAccess, component: WebAccessSection, layout: "form", width: "form" },
  { id: "menus", label: (t) => t.sections.menus, icon: Menu, description: (t) => t.descriptions.menus(keyLabel(FUNCTIONS_SHORTCUT)), component: MenusSection, layout: "full", width: "list" },
] as const satisfies readonly (SettingsSection & { id: SettingsSectionId })[];

export type { SettingsSectionId };

/** A section by its id; an unknown one (a saved id since removed) is the first. */
export function settingsSection(id: SettingsSectionId | null): SettingsSection & { id: SettingsSectionId } {
  return SETTINGS_SECTIONS.find((section) => section.id === id) ?? SETTINGS_SECTIONS[0];
}
