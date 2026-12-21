import type { AgentPreset } from "@/agentPresets/types";
import type { FleetType } from "@/fleetTypes/types";
import type { InstalledPlugin, Marketplace, PluginsList } from "@/plugins/ipc";
import { libraryMessages } from "./messages";
import { keyOf, ownFleet, ownPlugin, ownPreset, sharedAs, standingOf } from "./own";
import { STARTS_HOLD_BACK } from "./setup/holds";
import type { Chosen, ItemRef, LibraryItem, Note, Own, Part, PartWhat } from "./types";

/* What the Library's screen reads out of its items: no store, no call. */

/** Where the person stands on an item; nothing, as long as no start asks for their approval. */
export const approvalOf = (item: LibraryItem): LibraryItem["approval"] => (STARTS_HOLD_BACK ? item.approval : null);

/** A row's one line: where the item stands when that is news, else what it is for. */
export function rowLine(item: LibraryItem): string | undefined {
  const standing = standingOf(item);
  const approval = approvalOf(item);
  if (standing === "complete") return (approval && approval !== "approved" ? libraryMessages.approval[approval] : item.description.trim()) || undefined;
  return libraryMessages.standing[standing];
}

/** What an item lacks, one line each: what `standingOf` counts, said. A held item says why instead. */
export function missingLines(item: LibraryItem): string[] {
  const t = libraryMessages;
  return [
    ...(item.kind === "plugin" && item.installed === null && !item.held ? [t.notInstalled] : []),
    ...item.missingItems.map((missing) => t.missingItem(missing.key)),
    ...item.missingValues.map(({ server, name }) => t.missingValue(server, name)),
    ...item.needs.filter((need) => need.here === false).map((need) => t.need(need)),
  ];
}

const PART_ORDER: readonly PartWhat[] = ["item", "library", "skill", "command", "subagent", "plugin", "server", "program", "config"];

/** What an item would run or read, kind by kind, in one order. */
export const partGroups = (parts: readonly Part[]): { what: PartWhat; parts: Part[] }[] =>
  PART_ORDER.map((what) => ({ what, parts: parts.filter((part) => part.what === what) })).filter((group) => group.parts.length > 0);

/** Whether this PC has what an item needs, in a word's worth. */
export const hereOf = (here: boolean | null): "here" | "missing" | "unknown" => (here === null ? "unknown" : here ? "here" : "missing");

/** The notes of one list, each said once. */
export const noteLines = (notes: readonly Note[]): string[] => [...new Set(notes.map((note) => libraryMessages.note(note)))];

/**
 * Whether `text`, what sharing would write, is the file an item was read from (`digest`, a SHA-256 of its bytes). Git may
 * have checked it out with Windows' line ends.
 */
export async function sameFile(text: string, digest: string): Promise<boolean> {
  const hash = async (value: string) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return (await hash(text)) === digest || (await hash(text.replace(/\n/g, "\r\n"))) === digest;
}

/** The installed plugins as far as they are read: not asked for yet, being read, not readable, or here. */
export type PluginsRead = PluginsList | "reading" | "error" | null;

/** The user's own presets and fleet types of a project, and the plugins installed for it. */
export interface Yours {
  presets: readonly AgentPreset[];
  fleets: readonly FleetType[];
  plugins: readonly InstalledPlugin[];
  marketplaces: readonly Marketplace[];
}

/** One of the user's own as a list shows it. `id` tells it from every other, shared ones included. */
export interface Mine {
  id: string;
  name: string;
  /** `along`: the presets exported with it, which a fleet type's roles may then name. */
  own: (along: readonly AgentPreset[]) => Own;
}

export const myPresets = ({ presets }: Yours): Mine[] => presets.map((preset) => ({ id: `own:preset:${preset.id}`, name: preset.name, own: () => ownPreset(preset) }));

export const myFleets = ({ fleets, presets }: Yours, items: readonly LibraryItem[]): Mine[] =>
  fleets.map((type) => ({ id: `own:fleet:${type.id}`, name: type.name, own: (along) => ownFleet(type, presets, items, along) }));

/** Those that are installed for this project: what comes with the CLI is nobody's to share. */
export const myPlugins = ({ plugins, marketplaces }: Pick<Yours, "plugins" | "marketplaces">): Mine[] =>
  plugins.filter((plugin) => plugin.group === "here").map((plugin) => ({ id: `own:plugin:${keyOf(plugin.id)}`, name: plugin.name, own: () => ownPlugin(plugin, marketplaces) }));

/** A shared item's place among the ticked ones. */
export const tickOf = ({ kind, key }: ItemRef) => `shared:${kind}:${key}`;

/** What an export is asked for: the ticked shared items, and the ticked own ones, a fleet type naming the own presets ticked with it. */
export function chosenOf(ticked: ReadonlySet<string>, items: readonly LibraryItem[], mine: readonly Mine[], presets: readonly AgentPreset[]): Chosen {
  const along = presets.filter((preset) => ticked.has(`own:preset:${preset.id}`));
  return {
    shared: items.filter((item) => ticked.has(tickOf(item))).map(({ kind, key }) => ({ kind, key })),
    own: mine.filter((one) => ticked.has(one.id)).map((one) => one.own(along)),
  };
}

/** Of one's own, those there is something to share of: not shared yet, or shared as another file than sharing would write. */
export async function toShare(mine: readonly Mine[], items: readonly LibraryItem[], preview: (own: Own) => Promise<{ text: string | null }>): Promise<(Mine & { differs: boolean })[]> {
  const read = await Promise.all(
    mine.map(async (one) => {
      const own = one.own([]);
      const shared = sharedAs(own, items);
      if (!shared) return { ...one, differs: false };
      // Where it cannot tell (no file text, a read that fails), it offers it: sharing shows both before it writes.
      const same = await preview(own)
        .then(({ text }) => text !== null && shared.fileDigest !== null && sameFile(text, shared.fileDigest))
        .catch(() => false);
      return same ? null : { ...one, differs: true };
    }),
  );
  return read.filter((one) => one !== null);
}
