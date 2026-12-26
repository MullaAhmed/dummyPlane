import type { ComponentType } from "react";
import { Network, Plug, ScrollText, Share2, SlidersHorizontal, type LucideIcon } from "lucide-react";
import { lazyAhead } from "@/lib/lazyAhead";
import type { LibrarySectionId } from "./sectionIds";

/*
 * The Library page's sections, in the order of its tabs. Each lays its list and its detail out with `kitParts.tsx`, and
 * draws its one action in the page's head (`SectionActions`). Loaded each on its own, so nothing an agent reaches holds
 * the screens where the person approves and shares.
 */
export interface LibrarySection {
  readonly id: LibrarySectionId;
  readonly icon: LucideIcon;
  readonly component: ComponentType;
}

export const LIBRARY_SECTIONS: readonly LibrarySection[] = [
  { id: "presets", icon: SlidersHorizontal, component: lazyAhead(() => import("@/agentPresets/AgentPresetsSection")) },
  { id: "fleets", icon: Network, component: lazyAhead(() => import("@/fleetTypes/FleetTypesSection")) },
  { id: "skills", icon: ScrollText, component: lazyAhead(() => import("@/skills/SkillsSection")) },
  { id: "plugins", icon: Plug, component: lazyAhead(() => import("@/plugins/PluginsSection")) },
  { id: "shared", icon: Share2, component: lazyAhead(() => import("@/library/LibrarySection")) },
];
