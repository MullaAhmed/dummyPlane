import { lazy, type ComponentType } from "react";
import { Bell, Bot, LayoutGrid, LifeBuoy, Menu, Network, Palette, RefreshCw, SlidersHorizontal, type LucideIcon } from "lucide-react";
import { FUNCTIONS_SHORTCUT } from "@/commands/shortcuts";
import { keyLabel } from "@/i18n/format";
import type { settingsMessages } from "./messages";
import { AgentsSection } from "./sections/AgentsSection";
import { AlertsSection } from "./sections/AlertsSection";
import { AppearanceSection } from "./sections/AppearanceSection";
import { CanvasSection } from "./sections/CanvasSection";
import { HelpSection } from "./sections/HelpSection";
import { UpdatesSection } from "./sections/UpdatesSection";

/*
 * The Settings page's sections, in the order of its list: the one place a section is registered. The page
 * (`SettingsPage.tsx`) draws the list from it and shows the chosen section's component; nothing else names them.
 *
 * To add a section, add an entry: a new `id` (what `openSettings(id)` takes), its name in `settingsMessages.sections`,
 * a lucide icon, its component and, if it helps, a `description` (one line under its name). The page draws every
 * section's head (`SectionHeader`, `parts.tsx`): its name and that line, at one place; no section names itself.
 * `layout` says who lays out what stands under the head:
 * - "form": the page does. The section's component returns its groups (`SettingsGroup`, `parts.tsx`) and the page
 *   sets them in a padded column, scrolling under the head.
 * - "full": the section does, on the whole right side under the head (a list beside tabs, say). The page gives it a
 *   flex column with no padding and no scroll: the section scrolls what it needs to.
 * A component may be lazy (`lazy(() => import(…))`): the page waits for it behind a quiet frame.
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
}

// Agent presets' own module (card 3 owns `src/agentPresets/`): loaded when the section is first shown.
const AgentPresetsSection = lazy(() => import("@/agentPresets/AgentPresetsSection"));
// Fleet types' too (`src/fleetTypes/`): it reads the agent presets, so it comes after them.
const FleetTypesSection = lazy(() => import("@/fleetTypes/FleetTypesSection"));
// Menus' too: the editor of the menus' layouts (`src/menus/`).
const MenusSection = lazy(() => import("./sections/MenusSection"));

export const SETTINGS_SECTIONS = [
  { id: "appearance", label: (t) => t.sections.appearance, icon: Palette, component: AppearanceSection, layout: "form" },
  { id: "agents", label: (t) => t.sections.agents, icon: Bot, component: AgentsSection, layout: "form" },
  { id: "agent-presets", label: (t) => t.sections.agentPresets, icon: SlidersHorizontal, description: (t) => t.descriptions.agentPresets, component: AgentPresetsSection, layout: "full" },
  { id: "fleets", label: (t) => t.sections.fleets, icon: Network, description: (t) => t.descriptions.fleets, component: FleetTypesSection, layout: "full" },
  { id: "alerts", label: (t) => t.sections.alerts, icon: Bell, component: AlertsSection, layout: "form" },
  { id: "canvas", label: (t) => t.sections.canvas, icon: LayoutGrid, component: CanvasSection, layout: "form" },
  { id: "menus", label: (t) => t.sections.menus, icon: Menu, description: (t) => t.descriptions.menus(keyLabel(FUNCTIONS_SHORTCUT)), component: MenusSection, layout: "full" },
  { id: "updates", label: (t) => t.sections.updates, icon: RefreshCw, component: UpdatesSection, layout: "form" },
  { id: "help", label: (t) => t.sections.help, icon: LifeBuoy, component: HelpSection, layout: "form" },
] as const satisfies readonly SettingsSection[];

export type SettingsSectionId = (typeof SETTINGS_SECTIONS)[number]["id"];

/** A section by its id; an unknown one (a saved id since removed) is the first. */
export function settingsSection(id: SettingsSectionId | null): SettingsSection & { id: SettingsSectionId } {
  return SETTINGS_SECTIONS.find((section) => section.id === id) ?? SETTINGS_SECTIONS[0];
}
