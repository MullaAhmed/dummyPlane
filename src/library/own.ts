import type { AgentPreset } from "@/agentPresets/types";
import type { FleetType } from "@/fleetTypes/types";
import type { InstalledPlugin, Marketplace } from "@/plugins/ipc";
import { skillNameFrom } from "@/skills/types";
import type { LibraryItem, LibraryKind, Own, SharedPlugin } from "./types";

/*
 * The user's own presets, fleet types and plugins as the Library takes them. What may not travel (a key, a server's
 * values, a folder of this PC) is left out or refused by Rust, never here.
 */

/** The key one of the user's own is shared under: from its name, so that sharing it again replaces its own file. */
export const keyOf = (name: string): string => skillNameFrom(name);

export const ownPreset = (preset: AgentPreset): Own => ({ kind: "preset", key: keyOf(preset.name), content: preset });

/**
 * A fleet type, its presets named by the key each is shared under: those the Library has (`library`), and those exported
 * with it (`along`). A role whose preset is neither is refused (`presetNotShared`).
 */
export function ownFleet(type: FleetType, presets: readonly AgentPreset[], library: readonly LibraryItem[], along: readonly AgentPreset[] = []): Own {
  const known = new Set([...library.filter((item) => item.kind === "preset").map((item) => item.key), ...along.map((preset) => keyOf(preset.name))]);
  const named = presets.map((preset) => [preset.id, keyOf(preset.name)] as const).filter(([, key]) => known.has(key));
  return { kind: "fleet", key: keyOf(type.name), content: type, presets: Object.fromEntries(named) };
}

/** A plugin installed here. One that comes with the CLI, or from a folder of this PC, is refused (`format`, "marketplace"). */
export function ownPlugin(plugin: InstalledPlugin, marketplaces: readonly Marketplace[]): Own {
  const content: SharedPlugin = {
    plugin: plugin.id,
    marketplace: marketplaces.find((one) => one.name === plugin.marketplace)?.source ?? "",
    release: plugin.version ?? "",
    description: plugin.description ?? "",
  };
  return { kind: "plugin", key: keyOf(plugin.id), content };
}

/** The shared item that one of the user's own would replace. */
export const sharedAs = (own: Own, library: readonly LibraryItem[]): LibraryItem | undefined => library.find((item) => item.kind === own.kind && item.key === own.key);

/**
 * Where an item stands. `held`: it cannot be checked (`item.held`). `incomplete`: something it names is not here, or a
 * value is to fill in. `complete`: nothing is missing. None of them may be used yet: approval is not built.
 */
export type Standing = "held" | "incomplete" | "complete";

export function standingOf(item: LibraryItem): Standing {
  if (item.held) return "held";
  const absent = item.kind === "plugin" && item.installed === null;
  const lacks = item.missingItems.length > 0 || item.missingValues.length > 0 || item.needs.some((need) => need.here === false);
  return absent || lacks ? "incomplete" : "complete";
}

/** A plugin whose version here is not the one its author shared. */
export const otherVersion = (item: LibraryItem): boolean => item.kind === "plugin" && item.installed !== null && item.content !== null && item.installed !== item.content.release;

/** The items of one kind, in the order listed. */
export const ofKind = <K extends LibraryKind>(items: readonly LibraryItem[], kind: K): Extract<LibraryItem, { kind: K }>[] =>
  items.filter((item): item is Extract<LibraryItem, { kind: K }> => item.kind === kind);
