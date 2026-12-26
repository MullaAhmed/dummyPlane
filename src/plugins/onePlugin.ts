import type { AvailablePlugin, InstalledPlugin, Marketplace, PluginsList, Where } from "./ipc";

/*
 * One plugin, whichever tools have it: a person knows "design-kit", not Claude Code's and Codex's copies of it. What each
 * tool lists is joined here, and only when it is the same plugin: the same name out of the same marketplace. Two plugins
 * that share a name and come from different places are other people's different code, and stay two rows.
 */

/** A tool that has the plugin, and how. */
export interface Held {
  where: Where;
  plugin: InstalledPlugin;
  marketplace?: Marketplace;
}

/** A tool that could have it. */
export interface Offered {
  where: Where;
  plugin: AvailablePlugin;
  marketplace?: Marketplace;
}

/** What each tool lists, as far as it is read. */
export interface Listed {
  where: Where;
  list: PluginsList | undefined;
}

type Named = { plugin: { name: string; marketplace: string }; marketplace?: Marketplace };

/** A marketplace's address, however its tool writes it: `owner/repo`, the whole address, with or without `.git`. */
const addressOf = (marketplace: Marketplace | undefined): string | undefined =>
  (marketplace?.url ?? marketplace?.source)
    ?.trim()
    .toLowerCase()
    .replace(/^(https?:\/\/|git@)?(www\.)?github\.com[/:]/, "")
    .replace(/\/+$/, "")
    .replace(/\.git$/, "");

/** Whether two tools list the same plugin. Where an address is not known, the marketplaces' names decide. */
export function isSame(a: Named, b: Named): boolean {
  if (a.plugin.name.toLowerCase() !== b.plugin.name.toLowerCase()) return false;
  const [from, to] = [addressOf(a.marketplace), addressOf(b.marketplace)];
  return from !== undefined && to !== undefined ? from === to : a.plugin.marketplace === b.plugin.marketplace;
}

/** The entries of one plugin together, in the order the first of each was listed; one tool never gives it twice. */
function join<T extends Named & { where: Where }>(entries: readonly T[]): T[][] {
  const joined: T[][] = [];
  for (const entry of entries) {
    const its = joined.find((group) => isSame(group[0], entry) && !group.some((other) => other.where.cli === entry.where.cli));
    if (its) its.push(entry);
    else joined.push([entry]);
  }
  return joined;
}

const marketplaceOf = (list: PluginsList, name: string) => list.marketplaces.find((marketplace) => marketplace.name === name);

export const joinInstalled = (listed: readonly Listed[]): Held[][] =>
  join(listed.flatMap(({ where, list }) => (list?.plugins ?? []).map((plugin): Held => ({ where, plugin, marketplace: marketplaceOf(list!, plugin.marketplace) }))));

/** `found`: what each tool's search answered. What a tool has already is no offer: its row says so. */
export function joinOffered(listed: readonly Listed[], found: (where: Where) => readonly AvailablePlugin[], held: readonly Held[][]): Offered[][] {
  const offers = listed.flatMap(({ where, list }) => (list ? found(where).map((plugin): Offered => ({ where, plugin, marketplace: marketplaceOf(list, plugin.marketplace) })) : []));
  return join(offers.filter((offer) => !held.some((one) => isSame(one[0], offer))));
}

/**
 * The tool whose state is the plugin's: one that has it here and can switch it, else one that has it here, else the first.
 * A tool with no command to switch follows nothing: its page says where it differs.
 */
export const leadOf = (one: readonly Held[]): Held =>
  one.find(({ plugin }) => plugin.group === "here" && (plugin.can.switchHere || plugin.can.switchEverywhere)) ?? one.find(({ plugin }) => plugin.group === "here") ?? one[0];

/** The tools that have it here though it is off by its switch, or lack it though it is on. */
export const differing = (one: readonly Held[]): Held[] => {
  const lead = leadOf(one);
  return lead.plugin.group === "here" ? one.filter((held) => held !== lead && held.plugin.group === "here" && held.plugin.on !== lead.plugin.on) : [];
};

/** What names an entry in the list of its tool: a row is found again by any of its own, one tool's gone or come. */
export const memberOf = ({ where, plugin }: { where: Where; plugin: { id: string } }) => `${where.cli}:${plugin.id}`;
